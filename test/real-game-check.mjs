#!/usr/bin/env node
/*
 * 可选的真实游戏冒烟检查（不参与 npm test，不会打包）。
 *
 * 使用无头 Chromium + CDP 加载真实的 Course of Temptation ModLoader 页面，
 * 在页面导航前注入本 Mod 的 zip，然后通过真实 DOM 交互验证：
 *   - Mod 被 ModLoader 加载，window.COTPrngCheat 可用；
 *   - 真实 State.prng.isEnabled() / peek / pull 与 Mod 的联动；
 *   - 真实 #checkbox-cheatsenabled 事件驱动侧边栏块出现 / 消失；
 *   - 真实 Options → Cheat 页的 PRNG 开关行注入、写回与显隐；
 *   - 真实点击 +5、自定义 7 步与回车、非法输入提示、真实 peek 预览；
 *   - 真实 Engine.play 段落事件重置 passageConsumed；
 *   - 页面无未捕获异常。
 *
 * 前置：
 *   1. 已运行 `npm run package` 生成 dist/CoT-PRNG_Cheat-v<version>.zip；
 *   2. 已安装 Chromium（命令名 chromium，或用 CHROMIUM 指定）；
 *   3. 游戏 HTML 默认位于仓库上两级目录的 CoT 目录（或用 COT_GAME_DIR 指定）。
 *
 * 用法：
 *   node test/real-game-check.mjs
 *   COT_GAME_DIR=/path/to/CoT CHROMIUM=/usr/bin/chromium node test/real-game-check.mjs
 *   COT_CHECK_SCREENSHOT_DIR=/tmp/cot-shots node test/real-game-check.mjs
 *
 * 可选环境变量：
 *   COT_GAME_DIR / COT_GAME_FILE / COT_ZIP / CHROMIUM /
 *   COT_CHECK_PORT（默认 8877）/ COT_CDP_PORT（默认 9333）/
 *   COT_CHECK_SCREENSHOT_DIR（设置后保存折叠/展开状态截图）
 */
import { spawn } from 'node:child_process';
import { readFile, readdir, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GAME_DIR = process.env.COT_GAME_DIR || path.resolve(ROOT, '..', '..');
const CHROMIUM = process.env.CHROMIUM || 'chromium';
const HTTP_PORT = Number(process.env.COT_CHECK_PORT || 8877);
const CDP_PORT = Number(process.env.COT_CDP_PORT || 9333);
const SCREENSHOT_DIR = process.env.COT_CHECK_SCREENSHOT_DIR || '';

const boot = JSON.parse(await readFile(path.join(ROOT, 'boot.json'), 'utf8'));
const ZIP = process.env.COT_ZIP || path.join(ROOT, 'dist', `CoT-PRNG_Cheat-v${boot.version}.zip`);

async function findGameFile() {
	if (process.env.COT_GAME_FILE) return path.join(GAME_DIR, process.env.COT_GAME_FILE);
	const entries = await readdir(GAME_DIR);
	const matches = entries.filter((name) => /^CourseOfTemptation-ModLoader-.*\.html$/i.test(name)).sort();
	if (!matches.length) throw new Error('在 ' + GAME_DIR + ' 中找不到 CourseOfTemptation-ModLoader-*.html');
	return path.join(GAME_DIR, matches[matches.length - 1]);
}

if (!existsSync(ZIP)) {
	console.error('找不到 Mod 压缩包：' + ZIP + '\n请先运行：npm run package');
	process.exit(1);
}
const gameFile = await findGameFile();
const html = await readFile(gameFile);
const zipBase64 = (await readFile(ZIP)).toString('base64');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = http.createServer((req, res) => {
	const url = decodeURIComponent((req.url || '/').split('?')[0]);
	if (url === '/' || url.endsWith('.html')) {
		res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
		res.end(html);
		return;
	}
	res.writeHead(404, { 'Content-Type': 'text/plain' });
	res.end('not found');
});
await new Promise((resolve, reject) => {
	server.once('error', reject);
	server.listen(HTTP_PORT, '127.0.0.1', resolve);
});

const profile = path.join(await (async () => {
	const dir = path.join(os.tmpdir(), 'cot-prng-check-');
	await mkdir(dir, { recursive: true });
	return dir;
})(), 'profile-' + process.pid);
await rm(profile, { recursive: true, force: true });

const chrome = spawn(CHROMIUM, [
	'--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
	'--remote-debugging-port=' + CDP_PORT,
	'--user-data-dir=' + profile,
	'--window-size=1280,900',
	'about:blank'
], { stdio: ['ignore', 'pipe', 'pipe'] });
let chromeErr = '';
chrome.stderr.on('data', (d) => { chromeErr += d.toString(); });
let chromeSpawnError = null;
chrome.on('error', (e) => { chromeSpawnError = e; });

let ws = null;
let nextId = 0;
const pending = new Map();
const pageErrors = [];
const consoleErrors = [];
const checks = [];

function check(name, condition, detail) {
	checks.push({ name, ok: !!condition });
	console.log((condition ? '  ok   ' : '  FAIL ') + name + (detail !== undefined && !condition ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
}

let send;
let evaluate;
let closed = false;

async function cleanup(code) {
	if (closed) return;
	closed = true;
	try { if (ws) await Promise.race([send('Browser.close'), sleep(1000)]); } catch (ignore) {}
	try { chrome.kill('SIGKILL'); } catch (ignore) {}
	await new Promise((resolve) => server.close(resolve));
	await rm(profile, { recursive: true, force: true });
	process.exit(code);
}

async function main() {
	// 等待 CDP 就绪
	let ready = false;
	for (let i = 0; i < 100; i++) {
		if (chromeSpawnError) throw chromeSpawnError;
		try {
			const r = await fetch('http://127.0.0.1:' + CDP_PORT + '/json/version');
			if (r.ok) { ready = true; break; }
		} catch (ignore) {}
		await sleep(200);
	}
	if (!ready) throw new Error('CDP 未就绪。Chromium stderr: ' + chromeErr.slice(-1500));

	const targets = await (await fetch('http://127.0.0.1:' + CDP_PORT + '/json/list')).json();
	const page = targets.find((t) => t.type === 'page');
	if (!page) throw new Error('没有可用的 page target');
	ws = new WebSocket(page.webSocketDebuggerUrl);
	await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
	ws.onmessage = (evt) => {
		const msg = JSON.parse(evt.data);
		if (msg.id) {
			const p = pending.get(msg.id);
			if (p) {
				pending.delete(msg.id);
				msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
			}
			return;
		}
		if (msg.method === 'Runtime.exceptionThrown') {
			const d = msg.params.exceptionDetails;
			pageErrors.push((d.exception && (d.exception.description || d.exception.value)) || d.text);
		}
		if (msg.method === 'Runtime.consoleAPICalled' && (msg.params.type === 'error' || msg.params.type === 'warning')) {
			consoleErrors.push(msg.params.type + ': ' + msg.params.args.map((a) => a.value || a.description || a.type).join(' '));
		}
	};
	send = (method, params = {}) => new Promise((resolve, reject) => {
		const id = ++nextId;
		pending.set(id, { resolve, reject });
		ws.send(JSON.stringify({ id, method, params }));
	});
	evaluate = async (expression) => {
		const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
		if (r.exceptionDetails) throw new Error('evaluate 异常：' + JSON.stringify(r.exceptionDetails).slice(0, 2000));
		return r.result.value;
	};
	const waitExpr = async (expression, timeoutMs = 90000) => {
		const start = Date.now();
		while (Date.now() - start < timeoutMs) {
			try { if (await evaluate(expression)) return true; } catch (ignore) {}
			await sleep(300);
		}
		return false;
	};
	const json = async (expression) => JSON.parse(await evaluate(expression));

	async function screenshot(name) {
		if (!SCREENSHOT_DIR) return;
		await mkdir(SCREENSHOT_DIR, { recursive: true });
		const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
		const file = path.join(SCREENSHOT_DIR, name);
		await writeFile(file, Buffer.from(shot.data, 'base64'));
		console.log('  screenshot -> ' + file);
	}

	await send('Runtime.enable');
	await send('Page.enable');
	await send('Log.enable');
	await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

	// 在页面导航前注入 zip，让 ModLoader 载入本 Mod
	const inject = '(' + function (b64) {
		var value = [];
		Object.defineProperty(window, 'modDataValueZipList', {
			configurable: true,
			get: function () { return value; },
			set: function (v) { value = Array.isArray(v) ? v : []; value.push(b64); }
		});
	}.toString() + ')(' + JSON.stringify(zipBase64) + ');';
	await send('Page.addScriptToEvaluateOnNewDocument', { source: inject });
	await send('Page.navigate', { url: 'http://127.0.0.1:' + HTTP_PORT + '/game.html' });
	const readyOk = await waitExpr("document.readyState === 'complete' && !!document.querySelector('#passages .passage')");
	if (!readyOk) throw new Error('游戏页面在 90 秒内未就绪');
	await sleep(1500);

	console.log('\n[1] 加载与标题画面');
	const base = await json(`JSON.stringify({
		hasApi: !!window.COTPrngCheat,
		version: window.COTPrngCheat && window.COTPrngCheat.version,
		prngEnabled: SugarCube.State.prng.isEnabled(),
		hasPeek: typeof SugarCube.State.prng.peek === 'function',
		cheats: SugarCube.State.variables.cheatsenabled === true,
		blocks: document.querySelectorAll('.cot-prngcheat-block').length,
		menus: document.querySelectorAll('#story-caption .storymenu-button-container').length
	})`);
	check('Mod 被真实 ModLoader 加载并暴露 window.COTPrngCheat v' + base.version, base.hasApi && base.version === boot.version);
	check('真实 CoT 的 State.prng 已启用且提供 peek', base.prngEnabled && base.hasPeek);
	check('标题画面存在侧边栏菜单容器', base.menus === 1);
	check('默认未开启作弊时不渲染 PRNG 块', base.cheats === false && base.blocks === 0);

	console.log('\n[2] 真实 Options → Difficulty → Enable Cheats');
	await evaluate(`(function () {
		var buttons = Array.prototype.slice.call(document.querySelectorAll('#story-caption button'));
		var target = buttons.filter(function (b) { return b.textContent.trim() === 'Options'; })[0];
		if (target) target.click();
	})()`);
	await sleep(900);
	const tabsBefore = await json(`JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#ui-dialog-body .tabgroup-button'), function (b) { return b.textContent.trim(); }))`);
	check('初始 Options 有 Difficulty 标签且没有 Cheat 标签', tabsBefore.includes('Difficulty') && !tabsBefore.includes('Cheat'), tabsBefore);
	await evaluate(`(function () {
		var tabs = Array.prototype.slice.call(document.querySelectorAll('#ui-dialog-body .tabgroup-button'));
		var t = tabs.filter(function (b) { return b.textContent.trim() === 'Difficulty'; })[0];
		if (t) t.click();
	})()`);
	await sleep(600);
	const hasCheatCheckbox = await evaluate("!!document.getElementById('checkbox-cheatsenabled')");
	check('Options → Difficulty 中可找到 #checkbox-cheatsenabled', hasCheatCheckbox);
	await evaluate("document.getElementById('checkbox-cheatsenabled').click()");
	await sleep(1100);
	const afterEnable = await json(`JSON.stringify({
		cheats: SugarCube.State.variables.cheatsenabled === true,
		shouldShow: window.COTPrngCheat.shouldShowBar(),
		blockCount: document.querySelectorAll('.cot-prngcheat-block').length,
		blockInMenu: !!document.querySelector('#story-caption .storymenu-button-container .cot-prngcheat-block'),
		statusHidden: (function () { var el = document.querySelector('.cot-prngcheat-status'); return el ? el.hidden : null; })(),
		plus5Disabled: (function () { var el = document.querySelector('.cot-prngcheat-advance[data-cot-prngcheat-steps="5"]'); return el ? el.disabled : null; })(),
		pullText: (function () { var el = document.querySelector('.cot-prngcheat-pull'); return el ? el.textContent : null; })(),
		tabs: Array.prototype.map.call(document.querySelectorAll('#ui-dialog-body .tabgroup-button'), function (b) { return b.textContent.trim(); })
	})`);
	check('真实 #checkbox-cheatsenabled 处理器将 V.cheatsenabled 置为 true', afterEnable.cheats === true);
	check('开启作弊后侧边栏块立即出现且位于原生菜单内', afterEnable.shouldShow && afterEnable.blockCount === 1 && afterEnable.blockInMenu, afterEnable);
	check('PRNG 可用时按钮可用且禁用提示隐藏', afterEnable.statusHidden === true && afterEnable.plus5Disabled === false, afterEnable);
	check('开启作弊后 Options 出现 Cheat 标签', afterEnable.tabs.includes('Cheat'), afterEnable.tabs);

	console.log('\n[3] 真实 Options → Cheat 页的 PRNG 开关');
	await evaluate(`(function () {
		var tabs = Array.prototype.slice.call(document.querySelectorAll('#ui-dialog-body .tabgroup-button'));
		var t = tabs.filter(function (b) { return b.textContent.trim() === 'Cheat'; })[0];
		if (t) t.click();
	})()`);
	await sleep(900);
	const cheatTab = await json(`JSON.stringify({
		row: !!document.querySelector('.cot-prngcheat-toggle-row'),
		label: (function () { var el = document.querySelector('.cot-prngcheat-toggle-row .options-col-label'); return el ? el.textContent.trim() : null; })(),
		checked: (function () { var el = document.querySelector('.cot-prngcheat-toggle'); return el ? el.checked : null; })(),
		sameParentAsAnchor: (function () {
			var row = document.querySelector('.cot-prngcheat-toggle-row');
			if (!row) return false;
			var anchor = row.previousElementSibling;
			return !!(anchor && anchor.textContent.indexOf('Cheat Toggles') !== -1 && anchor.parentNode === row.parentNode);
		})(),
		anchorParentTag: (function () {
			var row = document.querySelector('.cot-prngcheat-toggle-row');
			return row && row.parentNode ? row.parentNode.tagName : null;
		})()
	})`);
	check('真实 Options → Cheat 页注入了 PRNG Control 开关行', cheatTab.row && cheatTab.label === 'PRNG Control' && cheatTab.checked === true, cheatTab);
	check('开关行紧跟 Cheat Toggles 且处于同一父级', cheatTab.sameParentAsAnchor, cheatTab);

	await evaluate(`(function () {
		var cb = document.querySelector('.cot-prngcheat-toggle');
		cb.checked = false;
		cb.dispatchEvent(new Event('change', { bubbles: true }));
	})()`);
	await sleep(500);
	const afterOptOff = await json(`JSON.stringify({
		opt: SugarCube.State.variables.optprngcheatbar === false,
		blocks: document.querySelectorAll('.cot-prngcheat-block').length,
		shouldShow: window.COTPrngCheat.shouldShowBar()
	})`);
	check('取消开关写回 $optprngcheatbar=false 并立即移除侧边栏块', afterOptOff.opt && afterOptOff.blocks === 0 && afterOptOff.shouldShow === false, afterOptOff);

	await evaluate(`(function () {
		var cb = document.querySelector('.cot-prngcheat-toggle');
		cb.checked = true;
		cb.dispatchEvent(new Event('change', { bubbles: true }));
	})()`);
	await sleep(500);
	const afterOptOn = await json(`JSON.stringify({
		opt: SugarCube.State.variables.optprngcheatbar === true,
		blocks: document.querySelectorAll('.cot-prngcheat-block').length
	})`);
	check('重新勾选写回 true 并立即恢复侧边栏块', afterOptOn.opt && afterOptOn.blocks === 1, afterOptOn);

	// 关闭 Options 对话框
	await evaluate(`(function () {
		try { SugarCube.Dialog.close(); } catch (e) { var c = document.querySelector('#ui-dialog-close'); if (c) c.click(); }
	})()`);
	await sleep(500);

	console.log('\n[4] 真实点击 +5、自定义 7 步（回车）、非法输入');
	const plus5 = await json(`(function () {
		var btn = document.querySelector('.cot-prngcheat-advance[data-cot-prngcheat-steps="5"]');
		var before = SugarCube.State.prng.pull;
		var expected = SugarCube.State.prng.peek(5);
		btn.click();
		var after = SugarCube.State.prng.pull;
		return JSON.stringify({
			before: before, after: after, consumed: after - before,
			lastMatch: window.COTPrngCheat.state.lastRoll === expected[4],
			pullText: document.querySelector('.cot-prngcheat-pull').textContent,
			deltaText: document.querySelector('.cot-prngcheat-delta').textContent,
			deltaHidden: document.querySelector('.cot-prngcheat-delta').hidden,
			lastHidden: document.querySelector('.cot-prngcheat-last').hidden,
			previewText: document.querySelector('.cot-prngcheat-info-preview').textContent,
			previewExpected: SugarCube.State.prng.peek(3).map(function (v) { return v.toFixed(4); }).join(' '),
			previewHidden: document.querySelector('.cot-prngcheat-preview-row').hidden,
			flash: document.querySelector('.cot-prngcheat-pull').classList.contains('cot-prngcheat-flash')
		});
	})()`);
	check('真实点击 +5 推进真实 State.prng.pull 5 步', plus5.consumed === 5, plus5);
	check('+5 的末位骰值与真实 State.prng.peek 预测一致', plus5.lastMatch === true);
	check('点击后真实 DOM 同步显示 pull / delta / 末位骰值 / 预览', plus5.pullText === '#' + plus5.after && plus5.deltaText === '(+5)' && !plus5.deltaHidden && !plus5.lastHidden && plus5.previewText === plus5.previewExpected && !plus5.previewHidden, plus5);
	check('点击后数字带 flash 动效类', plus5.flash === true);

	const custom = await json(`(function () {
		document.querySelector('.cot-prngcheat-drawer-toggle').click();
		var input = document.querySelector('.cot-prngcheat-input');
		input.value = '7';
		input.dispatchEvent(new Event('input', { bubbles: true }));
		var before = SugarCube.State.prng.pull;
		var expected = SugarCube.State.prng.peek(7);
		input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
		var after = SugarCube.State.prng.pull;
		var drawer = document.querySelector('.cot-prngcheat-drawer');
		return JSON.stringify({
			expanded: window.COTPrngCheat.state.expanded,
			drawerHidden: drawer.hidden,
			toggleText: document.querySelector('.cot-prngcheat-drawer-toggle').textContent,
			consumed: after - before,
			lastMatch: window.COTPrngCheat.state.lastRoll === expected[6],
			errorHidden: document.querySelector('.cot-prngcheat-error').hidden
		});
	})()`);
	check('真实展开抽屉并回车提交自定义 7 步', custom.expanded === true && custom.drawerHidden === false && custom.toggleText === '+N ▴' && custom.consumed === 7 && custom.lastMatch === true && custom.errorHidden === true, custom);

	const invalid = await json(`(function () {
		var input = document.querySelector('.cot-prngcheat-input');
		var before = SugarCube.State.prng.pull;
		input.value = '10001';
		input.dispatchEvent(new Event('input', { bubbles: true }));
		document.querySelector('.cot-prngcheat-roll').click();
		var err = document.querySelector('.cot-prngcheat-error');
		return JSON.stringify({
			pullUnchanged: SugarCube.State.prng.pull === before,
			errorShown: !err.hidden,
			errorText: err.textContent,
			invalidClass: input.classList.contains('cot-prngcheat-invalid')
		});
	})()`);
	check('真实非法输入 10001 被拒绝并显示内联提示', invalid.pullUnchanged && invalid.errorShown && invalid.invalidClass && invalid.errorText === 'Steps must be between 1 and 10,000.', invalid);
	await screenshot('expanded-error.png');

	// 截图：折叠状态（先清掉错误并收起抽屉）
	await evaluate(`(function () {
		var input = document.querySelector('.cot-prngcheat-input');
		input.value = '25';
		input.dispatchEvent(new Event('input', { bubbles: true }));
		document.querySelector('.cot-prngcheat-drawer-toggle').click();
	})()`);
	await sleep(250);
	await screenshot('collapsed.png');

	console.log('\n[5] 真实段落事件（Engine.play）重置 passageConsumed');
	const resetInfo = await json(`(function () {
		var beforeConsumed = window.COTPrngCheat.state.passageConsumed;
		var beforePull = SugarCube.State.prng.pull;
		SugarCube.Engine.play(SugarCube.State.passage);
		return JSON.stringify({
			beforeConsumed: beforeConsumed,
			afterConsumed: window.COTPrngCheat.state.passageConsumed,
			samePull: SugarCube.State.prng.pull === beforePull,
			deltaHidden: (function () { var el = document.querySelector('.cot-prngcheat-delta'); return el ? el.hidden : null; })(),
			blocks: document.querySelectorAll('.cot-prngcheat-block').length,
			blockInMenu: !!document.querySelector('#story-caption .storymenu-button-container .cot-prngcheat-block')
		});
	})()`);
	check('真实 :passageend / :historyupdate 后 passageConsumed 重置为 0', resetInfo.beforeConsumed > 0 && resetInfo.afterConsumed === 0 && resetInfo.samePull === true, resetInfo);
	check('段落重渲染后侧边栏块仍在菜单内且不重复', resetInfo.blockInMenu === true && resetInfo.blocks === 1 && resetInfo.deltaHidden === true, resetInfo);

	console.log('\n[6] 真实 Options → Difficulty 关闭作弊');
	await sleep(500);
	await evaluate(`(function () {
		var buttons = Array.prototype.slice.call(document.querySelectorAll('#story-caption button'));
		var target = buttons.filter(function (b) { return b.textContent.trim() === 'Options'; })[0];
		if (target) target.click();
	})()`);
	await sleep(900);
	await evaluate(`(function () {
		var tabs = Array.prototype.slice.call(document.querySelectorAll('#ui-dialog-body .tabgroup-button'));
		var t = tabs.filter(function (b) { return b.textContent.trim() === 'Difficulty'; })[0];
		if (t) t.click();
	})()`);
	await sleep(600);
	await evaluate("document.getElementById('checkbox-cheatsenabled').click()");
	await sleep(1000);
	const afterDisable = await json(`JSON.stringify({
		cheats: SugarCube.State.variables.cheatsenabled === true,
		blocks: document.querySelectorAll('.cot-prngcheat-block').length,
		shouldShow: window.COTPrngCheat.shouldShowBar(),
		tabs: Array.prototype.map.call(document.querySelectorAll('#ui-dialog-body .tabgroup-button'), function (b) { return b.textContent.trim(); })
	})`);
	check('真实取消 Enable Cheats 后侧边栏块立即移除', afterDisable.cheats === false && afterDisable.blocks === 0 && afterDisable.shouldShow === false, afterDisable);
	check('取消作弊后 Options 不再有 Cheat 标签', !afterDisable.tabs.includes('Cheat'), afterDisable.tabs);

	await sleep(600);
	const unexpectedLogs = consoleErrors.filter((line) => line.indexOf('favicon') === -1 && line.indexOf('not found') === -1 && line.indexOf('404') === -1);
	check('页面无未捕获异常', pageErrors.length === 0, pageErrors.slice(0, 5));
	check('无与本 Mod 相关的控制台错误', unexpectedLogs.length === 0, unexpectedLogs.slice(0, 5));
}

try {
	await main();
} catch (e) {
	console.error('\nFAILED:', e && (e.stack || e.message) || e);
	if (pageErrors.length) console.error('PAGE_ERRORS:', pageErrors.slice(0, 10));
	if (consoleErrors.length) console.error('CONSOLE_ERRORS:', consoleErrors.slice(0, 10));
}

const failed = checks.filter((c) => !c.ok);
console.log('\n' + (failed.length === 0 ? 'ALL PASSED' : failed.length + ' FAILED') + ' (' + checks.length + ' checks)');
await cleanup(failed.length === 0 ? 0 : 1);
