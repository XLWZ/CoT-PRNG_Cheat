import { createRequire } from 'node:module';
import { readFile, stat } from 'node:fs/promises';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DEPS = process.env.COT_TEST_DEPS;
const require = DEPS ? createRequire(path.join(DEPS, 'noop.cjs')) : createRequire(import.meta.url);
const { JSDOM } = require('jsdom');
const jqueryFactory = require('jquery');

const MOD_JS = path.join(ROOT, 'src', 'prng-cheat.js');
const CSS_JS = path.join(ROOT, 'style', 'prng-cheat.css');
const BOOT_JSON = path.join(ROOT, 'boot.json');
const PKG_JSON = path.join(ROOT, 'package.json');
const LICENSE_JS = path.join(ROOT, 'LICENSE');
const IGNORE_JS = path.join(ROOT, '.gitignore');
const PACKAGE_PY = path.join(ROOT, 'scripts', 'package.py');

const modSource = await readFile(MOD_JS, 'utf8');
const cssSource = await readFile(CSS_JS, 'utf8');

let failures = 0;
let checks = 0;

function assert(cond, msg) {
	checks++;
	if (cond) { console.log('  ok  ' + msg); }
	else { failures++; console.error('  FAIL ' + msg); }
}

function section(name) {
	console.log('\n== ' + name + ' ==');
}

const tick = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------------------ */
/* 与 CoT 一致的 PRNG 模拟（用于验证返回值与序列推进）                 */
/* ------------------------------------------------------------------ */

class CotPRNG {
	constructor(seed, pull) {
		this.primes = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29];
		this.limiter = Math.floor(Math.sqrt(Number.MAX_SAFE_INTEGER / this.primes[this.primes.length - 1]));
		this.factor = 12345653;
		this.pull = Number(pull) || 0;
		if (typeof seed === 'number') {
			this.seed = seed;
		}
		else if (typeof seed === 'string') {
			this.seed = seed;
			this.seedInt = this.str2int(seed);
		}
		else {
			this.seed = 0.731;
		}
	}

	str2int(string) {
		let sum = 0;
		let count = 0;
		for (const char of String(string)) {
			const code = char.charCodeAt(0);
			if (code < 32 || code > 127) continue;
			sum += code - 32;
			++count;
		}
		return count ? sum / count / 127 + 0.25 : 0.25;
	}

	random(peek = 0) {
		if (!peek) ++this.pull;
		const limiter = this.limiter;
		const seed = this.seedInt || this.seed;
		const pull = Math.floor((this.pull + peek + seed * 4327) % limiter) + 1;
		const extra = this.primes[pull % (this.primes.length - 1)];
		return pull * seed * extra * this.factor % (limiter - 1) / limiter;
	}

	peek(depth = 1) {
		// 测试用模拟：允许一次预览到 10000 步（Mod 自身只调用 peek(3)）。
		if (!Number.isInteger(depth)) throw new Error('peek depth must be an integer');
		if (depth > 100000) throw new Error('peek depth too large');
		const result = [];
		for (let i = 1; i <= depth; ++i) result.push(this.random(i));
		return result;
	}
}

/* ------------------------------------------------------------------ */
/* DOM / 游戏对象模拟                                                  */
/* ------------------------------------------------------------------ */

function sidebarMenuHtml() {
	return `
		<div class="storymenu-footer">
			<div class="storymenu-button-container">
				<div class="storymenu-button-block" id="native-block-1">
					<button type="button">Inventory</button>
				</div>
				<div class="storymenu-button-block" id="native-block-2">
					<div class="two-column-container">
						<div class="two-column"><button type="button">Help</button></div>
						<div class="two-column"><button type="button">Save</button></div>
					</div>
				</div>
			</div>
			<div class="storymenu-debug-container"></div>
		</div>`;
}

function buildHtml(opts = {}) {
	const caption = opts.noSidebar ? '' : `<div id="story-caption">${sidebarMenuHtml()}</div>`;
	return `<!DOCTYPE html><html><head><title>test</title></head><body>
		<div id="ui-bar">
			<div id="ui-bar-body">${caption}</div>
			<div id="ui-dialog"><div id="ui-dialog-body"></div></div>
		</div>
		<div id="passages">
			<button type="button" class="link-internal" id="passage-link">A passage link</button>
		</div>
	</body></html>`;
}

function optionsTableHtml(label = 'Cheat Toggles') {
	return `<table class="options-table">
		<tr>
			<td class="options-col-label" style="width: 13em;">${label}</td>
			<td class="options-col-content" style="text-align: left;">
				<label><input type="checkbox"> Freeze Adding New Relationships</label>
			</td>
		</tr>
	</table>`;
}

function makeWorld(opts = {}) {
	const dom = new JSDOM(buildHtml(opts), {
		runScripts: 'outside-only',
		pretendToBeVisual: true,
		url: 'http://localhost/'
	});
	const window = dom.window;
	const document = window.document;

	const jQuery = opts.withJQuery === false ? null : jqueryFactory(window);
	if (jQuery) {
		window.jQuery = jQuery;
		window.$ = jQuery;
	}

	if (opts.modI18N === true) {
		window.modI18N = {};
	}
	else if (opts.modI18N === 'loader') {
		window.modSC2DataManager = {
			getModLoader() {
				return {
					getModByNameOne(name) { return name === 'ModI18N' ? {} : null; },
					getModZip() { return null; }
				};
			}
		};
	}
	else if (opts.modI18N === 'zip') {
		window.modSC2DataManager = {
			getModLoader() {
				return {
					getModByNameOne() { return null; },
					getModZip(name) { return name === 'ModI18N' ? {} : null; }
				};
			}
		};
	}

	const prng = opts.noPrng ? null : new CotPRNG(opts.seed === undefined ? 0.731 : opts.seed);
	let prngEnabled = opts.prngEnabled !== false;
	let randomCalls = 0;
	let randomThrows = false;
	const setVarCalls = [];

	const V = { cheatsenabled: opts.cheatsenabled !== false };
	if (opts.optprngcheatbar !== undefined) V.optprngcheatbar = opts.optprngcheatbar;

	const State = {
		variables: V,
		random() {
			randomCalls++;
			if (randomThrows) throw new Error('mock State.random failure');
			return prng ? prng.random() : 0.5;
		},
		setVar(name, value) {
			setVarCalls.push({ name: String(name), value });
			V[String(name).replace(/^\$/, '')] = value;
		}
	};

	let prngApi = null;
	if (prng) {
		prngApi = {
			isEnabled() { return prngEnabled; },
			str2int(s) { return prng.str2int(s); }
		};
		Object.defineProperty(prngApi, 'pull', {
			enumerable: true,
			get() { return prngEnabled ? prng.pull : NaN; }
		});
		Object.defineProperty(prngApi, 'seed', {
			enumerable: true,
			get() { return prngEnabled ? prng.seed : null; }
		});
		if (opts.withPeek !== false) {
			prngApi.peek = function (count) {
				if (opts.peekThrows) throw new Error('mock peek failure');
				return prng.peek(count);
			};
		}
		State.prng = prngApi;
	}

	const sandbox = {
		window,
		document,
		jQuery: jQuery || undefined,
		$: jQuery || undefined,
		console: opts.quiet ? { log() {}, warn() {}, error() {} } : console,
		setTimeout: window.setTimeout.bind(window),
		clearTimeout: window.clearTimeout.bind(window),
		MutationObserver: window.MutationObserver,
		Date, Math, JSON, Object, Array, String, Number, Boolean, Error, RegExp,
		isFinite, isNaN, parseInt, parseFloat, Infinity, NaN, undefined
	};
	if (!opts.noGameGlobals) {
		sandbox.State = State;
		sandbox.V = V;
	}
	sandbox.globalThis = sandbox;
	vm.createContext(sandbox);
	vm.runInContext(opts.source || modSource, sandbox, { filename: opts.filename || 'prng-cheat.js' });

	return {
		dom,
		window,
		document,
		jQuery,
		State,
		V,
		sandbox,
		prng,
		prngApi,
		setVarCalls,
		get randomCalls() { return randomCalls; },
		setPrngEnabled(value) { prngEnabled = !!value; },
		setRandomThrows(value) { randomThrows = !!value; },
		api: window.COTPrngCheat,
		block() { return document.querySelector('.cot-prngcheat-block'); },
		blockQ(selector) {
			const b = this.block();
			return b ? b.querySelector(selector) : null;
		},
		click(target) {
			const el = typeof target === 'string' ? document.querySelector(target) : target;
			if (!el) throw new Error('click target not found: ' + target);
			el.click();
		},
		dispatch(target, type) {
			const el = typeof target === 'string' ? document.querySelector(target) : target;
			if (!el) throw new Error('dispatch target not found: ' + target);
			return el.dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true }));
		},
		keydown(target, key) {
			const el = typeof target === 'string' ? document.querySelector(target) : target;
			if (!el) throw new Error('keydown target not found: ' + target);
			const ev = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
			el.dispatchEvent(ev);
			return ev;
		},
		trigger(name) {
			if (!jQuery) throw new Error('jQuery is not available');
			return jQuery(document).trigger({ type: name });
		}
	};
}

function block(world) {
	return world.document.querySelector('.cot-prngcheat-block');
}

function bq(world, selector) {
	const b = block(world);
	return b ? b.querySelector(selector) : null;
}

function pullTextOf(world) {
	const el = bq(world, '.cot-prngcheat-pull');
	return el ? el.textContent : null;
}

function previewTextOf(world) {
	return world.prng.peek(3).map((v) => v.toFixed(4)).join(' ');
}

/* ------------------------------------------------------------------ */
/* 测试                                                                */
/* ------------------------------------------------------------------ */

async function main() {
	section('防御性前置分号与 WhoIsHere 拼接兼容');
	{
		assert(modSource.charCodeAt(0) !== 0xFEFF, '源文件没有 BOM');
		const stripped = modSource
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/\/\/.*$/gm, '')
			.trimStart();
		assert(stripped.startsWith(';(function () {'), '第一个可执行 token 是 ;(function () {');
		assert(stripped.includes("'use strict';"), 'IIFE 内启用 strict mode');
		assert(/;\s*\(function\s*\(\)\s*\{/.test(modSource), '源码包含防御性 ;(function () {');
		assert(/}\)\(\);\s*$/.test(modSource), '源码以 })(); 结尾');
	}
	{
		// WhoIsHere 1.0.0 的 wihscript.js 末尾形如 `window.who_is_here = function(){...}`（缺少分号）
		const whoIsHere = "window.who_is_here = function () {\n\treturn 'who';\n}\n";
		const world = makeWorld({ source: whoIsHere + '\n' + modSource });
		assert(typeof world.window.who_is_here === 'function' && world.window.who_is_here() === 'who', 'WhoIsHere 漏分号函数仍可调用');
		assert(!!world.api && world.api.version === '1.0.0', 'WhoIsHere 拼接后本 Mod 正常初始化');
		assert(!!block(world), 'WhoIsHere 拼接后侧边栏块仍注入');
	}
	{
		// 前一条语句是以调用表达式结尾的 IIFE 且漏了分号：典型 ASI 陷阱
		const callStub = '(function () { window.__cotTestCallStub = true; })()\n';
		const world = makeWorld({ source: callStub + '\n' + modSource });
		assert(world.window.__cotTestCallStub === true, '无分号 IIFE 语句正常执行');
		assert(!!world.api, '无分号 IIFE 之后本 Mod 正常初始化');
	}
	{
		// 重复执行脚本（模拟脚本被重复注入 / 拼接）
		const world = makeWorld({ quiet: true });
		const api = world.api;
		vm.runInContext(modSource, world.sandbox, { filename: 'prng-cheat.js' });
		assert(world.window.COTPrngCheat === api, '重复执行脚本被幂等保护');
		assert(world.document.querySelectorAll('.cot-prngcheat-block').length === 1, '重复执行后仍只有一个侧边栏块');
		const result = api.consume(1);
		assert(result.ok === true && world.prng.pull === 1 && world.randomCalls === 1, '重复执行后 consume 仍只消耗 1 步');
	}
	{
		// 完全没有 SugarCube 全局对象时也应安全加载
		const world = makeWorld({ noGameGlobals: true, withJQuery: false, quiet: true });
		assert(!!world.window.COTPrngCheat, '无游戏全局对象时脚本仍安全加载');
		const info = world.window.COTPrngCheat.getPrngInfo();
		assert(info && info.available === false && info.canConsume === false, '无 State 时 getPrngInfo 安全降级');
		assert(world.window.COTPrngCheat.shouldShowBar() === false, '无 V 时不应显示侧边栏');
		assert(world.window.COTPrngCheat.consume(1).ok === false, '无 State 时 consume 返回失败而不抛错');
		assert(block(world) === null, '无作弊状态时不渲染侧边栏块');
	}

	section('核心 PRNG 消耗：返回值、pull 与 State.random 调用次数');
	{
		const world = makeWorld({ seed: 0.731 });
		const api = world.api;
		const info0 = api.getPrngInfo();
		assert(info0.available === true, 'State.prng 可用');
		assert(info0.enabled === true, 'State.prng.isEnabled() 为 true');
		assert(info0.hasPeek === true, '检测到 State.prng.peek');
		assert(info0.pull === 0, '初始 pull 为 0');
		assert(info0.seed === 0.731, '种子读取正确');
		assert(info0.randomAvailable === true && info0.canConsume === true, 'State.random 可调用');
		assert(api.version === '1.0.0' && api.maxSteps === 10000, '版本与最大步数常量');
		assert(api.shouldShowBar() === true, '开启作弊且默认开关下显示侧边栏');
		assert(api.state.passageConsumed === 0 && api.state.lastRoll === null, '初始累计消耗与上次骰值为空');

		let expected = world.prng.peek(1)[0];
		let result = api.consume(1);
		assert(result.ok === true, 'consume(1) 成功');
		assert(result.steps === 1 && result.consumed === 1, '返回步数 1');
		assert(Object.is(result.lastRoll, expected), '返回下一次预测值');
		assert(result.pull === 1 && world.prng.pull === 1, 'pull 前进 1');
		assert(world.randomCalls === 1, 'State.random 只被调用 1 次');
		assert(api.state.lastRoll === expected && api.state.passageConsumed === 1, '状态记录 lastRoll 与 passageConsumed');
		assert(pullTextOf(world) === '#1', '顶栏 pull 显示 #1');
		const delta = bq(world, '.cot-prngcheat-delta');
		assert(delta && delta.textContent === '(+1)' && delta.hidden === false, '累计消耗显示 (+1)');
		assert(bq(world, '.cot-prngcheat-last-val').textContent === expected.toFixed(4), '简短反馈区显示 4 位小数');
		assert(bq(world, '.cot-prngcheat-last').hidden === false, '简短反馈区可见');
		assert(bq(world, '.cot-prngcheat-info-last').textContent === expected.toFixed(4), '信息区上次结果显示 4 位小数');
		assert(bq(world, '.cot-prngcheat-pull').classList.contains('cot-prngcheat-flash'), 'pull 数字触发 flash 类');

		expected = world.prng.peek(5);
		result = api.consume(5);
		assert(result.ok && result.consumed === 5 && Object.is(result.lastRoll, expected[4]), 'consume(5) 返回第 5 个预测值');
		assert(world.prng.pull === 6 && world.randomCalls === 6, 'pull 与调用次数增加到 6');
		assert(pullTextOf(world) === '#6' && bq(world, '.cot-prngcheat-delta').textContent === '(+6)', '显示 #6 与 (+6)');

		expected = world.prng.peek(10);
		result = api.consume(10);
		assert(result.ok && Object.is(result.lastRoll, expected[9]), 'consume(10) 返回第 10 个预测值');
		assert(world.prng.pull === 16 && world.randomCalls === 16, 'pull 与调用次数增加到 16');
		assert(pullTextOf(world) === '#16' && bq(world, '.cot-prngcheat-delta').textContent === '(+16)', '显示 #16 与 (+16)');

		const preview = bq(world, '.cot-prngcheat-preview-row');
		assert(preview && preview.hidden === false, 'peek 预览行可见');
		assert(bq(world, '.cot-prngcheat-info-preview').textContent === previewTextOf(world), '预览显示下 3 步 4 位小数');
		assert(world.randomCalls === 16 && world.prng.pull === 16, '预览是非破坏性的（不改变 pull）');
		assert(bq(world, '.cot-prngcheat-info-pull').textContent === '16', '信息区 pull 显示 16');
		assert(bq(world, '.cot-prngcheat-info-pull').title === '16', '信息区 pull title 为完整值');

		result = api.consume('7');
		assert(result.ok && result.steps === 7 && world.prng.pull === 23, '数字字符串步数被接受');

		const bigExpected = world.prng.peek(10000);
		result = api.consume(10000);
		assert(result.ok && result.steps === 10000 && result.consumed === 10000, 'consume(10000) 成功');
		assert(Object.is(result.lastRoll, bigExpected[9999]), 'consume(10000) 返回第 10000 个预测值');
		assert(world.prng.pull === 10023 && world.randomCalls === 10023, '10000 步后 pull 为 10023');
		assert(api.state.passageConsumed === 10023, 'passageConsumed 累计 10023');
		assert(pullTextOf(world) === '#10023', '大 pull 正确显示');
		assert(bq(world, '.cot-prngcheat-delta').textContent === '(+10023)', '大 delta 正确显示');

		result = api.consume(0);
		assert(result.ok === false && result.error === 'invalid-steps', 'consume(0) 被拒绝');
		assert(world.prng.pull === 10023 && world.randomCalls === 10023, '被拒绝的消耗不改变 pull');

		// 字符串种子
		const sw = makeWorld({ seed: 'course of temptation', quiet: true });
		assert(sw.api.getPrngInfo().seed === 'course of temptation', '字符串种子可读取');
		const swNext = sw.prng.peek(1)[0];
		const sr = sw.api.consume(1);
		assert(sr.ok && Object.is(sr.lastRoll, swNext) && sw.prng.pull === 1, '字符串种子下 consume 正常');
	}

	section('步数边界的非法输入校验');
	{
		const world = makeWorld({ quiet: true });
		const api = world.api;
		const validCases = [[1, 1], [10000, 10000], ['25', 25], [' 7 ', 7], ['0008', 8]];
		for (const [input, expected] of validCases) {
			const check = api.validateSteps(input);
			assert(check.ok === true && check.steps === expected, 'validateSteps 接受 ' + JSON.stringify(input));
		}
		const invalidValues = [0, -1, 1.5, 10001, '0', '10001', '-3', '1.5', '', '   ', 'abc', '1e3', '0x10', null, undefined, NaN, Infinity, true, false, {}, [], '1 2'];
		let rejectedValid = 0;
		for (const input of invalidValues) {
			const check = api.validateSteps(input);
			if (check.ok === false) rejectedValid++;
			else console.error('  unexpected valid result for', JSON.stringify(input), check);
		}
		assert(rejectedValid === invalidValues.length, 'validateSteps 拒绝全部 ' + invalidValues.length + ' 个非法值');

		let rejected = 0;
		for (const input of invalidValues) {
			const beforeCalls = world.randomCalls;
			const beforePull = world.prng.pull;
			const result = api.consume(input);
			if (
				result.ok === false &&
				result.error === 'invalid-steps' &&
				world.randomCalls === beforeCalls &&
				world.prng.pull === beforePull
			) rejected++;
			else console.error('  unexpected consume result for', JSON.stringify(input), result);
		}
		assert(rejected === invalidValues.length, 'consume 拒绝全部非法步数且不消耗（' + rejected + '/' + invalidValues.length + '）');
		assert(world.randomCalls === 0 && world.prng.pull === 0 && api.state.passageConsumed === 0, '非法输入后随机序列完全未被消耗');

		const ok1 = api.consume(1);
		assert(ok1.ok && world.prng.pull === 1, '拒绝后仍可正常消耗 1 步');
		const ok2 = api.consume(10000);
		assert(ok2.ok && world.prng.pull === 10001 && world.randomCalls === 10001, '接受 1 与 10000 边界值');
		const over = api.consume(10001);
		assert(over.ok === false && over.error === 'invalid-steps' && over.reason === 'out-of-range', '10001 被拒绝并给出 out-of-range 原因');
		const bad = api.consume('1.5');
		assert(bad.ok === false && bad.reason === 'not-integer', '小数被拒绝并给出 not-integer 原因');
		const empty = api.consume('');
		assert(empty.ok === false && empty.reason === 'empty', '空字符串被拒绝并给出 empty 原因');
	}

	section('peek 预览与降级 / PRNG 未启用');
	{
		// 标准 SugarCube 2（State.prng 无 peek）
		const world = makeWorld({ withPeek: false, quiet: true });
		const api = world.api;
		assert(api.getPrngInfo().hasPeek === false, '无 peek 时 hasPeek 为 false');
		assert(!!block(world) && bq(world, '.cot-prngcheat-preview-row').hidden === true, '无 peek 时隐藏预览行');
		assert(bq(world, '.cot-prngcheat-preview-row') !== null, '预览行仍在 DOM 中（仅隐藏）');
		const expectedSeq = world.prng.peek(3);
		const result = api.consume(3);
		assert(result.ok && world.prng.pull === 3 && world.randomCalls === 3, '无 peek 时仍可消耗');
		assert(Object.is(result.lastRoll, expectedSeq[2]), '无 peek 时仍返回第 3 个骰值');
		assert(api.getPrngInfo().hasPeek === false && bq(world, '.cot-prngcheat-preview-row').hidden === true, '消耗后预览仍隐藏');
		assert(pullTextOf(world) === '#3', '无 peek 时 pull 正常更新');
	}
	{
		// peek 抛错时安全隐藏预览
		const world = makeWorld({ peekThrows: true, quiet: true });
		const api = world.api;
		assert(!!block(world) && bq(world, '.cot-prngcheat-preview-row').hidden === true, 'peek 抛错时预览行隐藏');
		const result = api.consume(2);
		assert(result.ok && world.prng.pull === 2 && world.randomCalls === 2, 'peek 抛错不影响消耗');
		assert(api.state.lastError === '', 'peek 抛错不被误记为输入错误');
		assert(bq(world, '.cot-prngcheat-preview-row').hidden === true, 'peek 抛错后预览保持隐藏');
	}
	{
		// State.prng.isEnabled() 为 false
		const world = makeWorld({ prngEnabled: false, quiet: true });
		const api = world.api;
		assert(!!block(world), 'PRNG 禁用时侧边栏块仍存在以显示提示');
		const status = bq(world, '.cot-prngcheat-status');
		assert(status && status.hidden === false && status.textContent === 'PRNG disabled', '显示 PRNG disabled 提示');
		const info = api.getPrngInfo();
		assert(info.enabled === false && info.canConsume === false, 'getPrngInfo 报告未启用');
		const buttons = [...block(world).querySelectorAll('button')];
		assert(buttons.length === 5 && buttons.every((b) => b.disabled === true), '所有按钮（含 +N 与 Roll）均 disabled');
		assert(bq(world, '.cot-prngcheat-input').disabled === true, '自定义输入框 disabled');
		assert(bq(world, '.cot-prngcheat-pull').textContent === '—', '禁用时 pull 显示 —');
		assert(bq(world, '.cot-prngcheat-info-seed').textContent === '—', '禁用时种子显示 —');
		assert(bq(world, '.cot-prngcheat-preview-row').hidden === true, '禁用时隐藏预览');
		assert(block(world).classList.contains('cot-prngcheat-disabled'), '块带 cot-prngcheat-disabled 状态类');
		const result = api.consume(3);
		assert(result.ok === false && result.error === 'prng-disabled' && result.consumed === 0, '禁用时 consume 返回 prng-disabled');
		assert(world.randomCalls === 0 && world.prng.pull === 0, '禁用时不调用 State.random');
		bq(world, '.cot-prngcheat-advance').dispatchEvent(new world.window.MouseEvent('click', { bubbles: true, cancelable: true }));
		assert(world.randomCalls === 0, '禁用状态下点击按钮不消耗');
	}
	{
		// State.prng 完全缺失
		const world = makeWorld({ noPrng: true, quiet: true });
		const api = world.api;
		assert(api.getPrngInfo().available === false, '缺失 State.prng 时 available 为 false');
		assert(bq(world, '.cot-prngcheat-status').hidden === false && bq(world, '.cot-prngcheat-status').textContent === 'PRNG disabled', '缺失 State.prng 时显示提示');
		assert([...block(world).querySelectorAll('button')].every((b) => b.disabled === true), '缺失 State.prng 时按钮均 disabled');
		const result = api.consume(1);
		assert(result.ok === false && result.error === 'prng-disabled' && world.randomCalls === 0, '缺失 State.prng 时拒绝消耗');
	}
	{
		// State.random 抛错
		const world = makeWorld({ quiet: true });
		world.setRandomThrows(true);
		const result = world.api.consume(3);
		assert(result.ok === false && result.error === 'random-failed' && result.consumed === 0, 'State.random 抛错时返回 random-failed');
		assert(world.api.state.passageConsumed === 0 && world.prng.pull === 0, '抛错时不推进状态');
		assert(bq(world, '.cot-prngcheat-delta').hidden === true, '抛错时 delta 保持隐藏');
	}
	{
		// 重新启用后按钮与状态恢复
		const world = makeWorld({ prngEnabled: false, quiet: true });
		assert(bq(world, '.cot-prngcheat-advance').disabled === true, '禁用时按钮 disabled');
		world.setPrngEnabled(true);
		world.api.syncSidebar();
		assert(bq(world, '.cot-prngcheat-advance').disabled === false, '重新启用后按钮恢复');
		assert(bq(world, '.cot-prngcheat-status').hidden === true, '重新启用后隐藏禁用提示');
		const result = world.api.consume(1);
		assert(result.ok && world.prng.pull === 1, '重新启用后可消耗');
	}

	section('侧边栏快捷按钮点击、预览刷新与动效');
	{
		const world = makeWorld({ seed: 0.2468, quiet: true });
		const api = world.api;
		const buttons = [...block(world).querySelectorAll('.cot-prngcheat-advance')];
		assert(buttons.length === 3 && buttons.map((b) => b.textContent).join(',') === '+1,+5,+10', '快捷按钮依次为 +1 / +5 / +10');
		assert(buttons.every((b) => b.type === 'button' && b.getAttribute('data-cot-prngcheat-steps')), '快捷按钮为 type=button 且带步数属性');

		const e1 = world.prng.peek(1);
		buttons[0].click();
		assert(world.prng.pull === 1 && world.randomCalls === 1, '点击 +1 消耗 1 步');
		assert(pullTextOf(world) === '#1' && bq(world, '.cot-prngcheat-delta').textContent === '(+1)', '点击 +1 更新为 #1 (+1)');
		assert(bq(world, '.cot-prngcheat-last-val').textContent === e1[0].toFixed(4), '点击 +1 记录末位骰值');
		assert(bq(world, '.cot-prngcheat-pull').classList.contains('cot-prngcheat-flash'), '点击 +1 给 pull 添加 flash 类');
		assert(bq(world, '.cot-prngcheat-delta').classList.contains('cot-prngcheat-flash'), '点击 +1 给 delta 添加 flash 类');
		assert(api.state.passageConsumed === 1 && Object.is(api.state.lastRoll, e1[0]), '状态同步更新');

		const e5 = world.prng.peek(5);
		buttons[1].click();
		assert(world.prng.pull === 6 && world.randomCalls === 6, '点击 +5 后 pull 为 6');
		assert(pullTextOf(world) === '#6' && bq(world, '.cot-prngcheat-delta').textContent === '(+6)', '点击 +5 更新为 #6 (+6)');
		assert(bq(world, '.cot-prngcheat-last-val').textContent === e5[4].toFixed(4), '点击 +5 记录第 5 个骰值');
		assert(bq(world, '.cot-prngcheat-info-preview').textContent === previewTextOf(world), '+5 后预览刷新为下 3 步');

		const e10 = world.prng.peek(10);
		buttons[2].click();
		assert(world.prng.pull === 16 && world.randomCalls === 16, '点击 +10 后 pull 为 16');
		assert(pullTextOf(world) === '#16' && bq(world, '.cot-prngcheat-delta').textContent === '(+16)', '点击 +10 更新为 #16 (+16)');
		assert(bq(world, '.cot-prngcheat-last-val').textContent === e10[9].toFixed(4), '点击 +10 记录第 10 个骰值');
		assert(bq(world, '.cot-prngcheat-info-preview').textContent === previewTextOf(world), '+10 后预览刷新为下 3 步');
		assert(bq(world, '.cot-prngcheat-preview-row').hidden === false, '预览行可见');
		assert(api.state.passageConsumed === 16, '当前段落累计 16');

		await tick(780);
		assert(!bq(world, '.cot-prngcheat-pull').classList.contains('cot-prngcheat-flash'), '约 0.7 秒后 flash 类被移除');
	}

	section('SL 回退、段落切换与段落内链接刷新');
	{
		const world = makeWorld({ quiet: true });
		const api = world.api;
		const initialPull = world.prng.pull;

		const r = api.consume(3);
		assert(r.ok && pullTextOf(world) === '#3' && bq(world, '.cot-prngcheat-delta').textContent === '(+3)', '消耗 3 步后显示 #3 (+3)');
		assert(api.state.passageConsumed === 3, 'passageConsumed 为 3');

		// 模拟读档 / 后退：游戏自己恢复旧 moment 的 pull，然后触发 :historyupdate
		world.prng.pull = initialPull;
		world.trigger(':historyupdate');
		assert(api.state.passageConsumed === 0, ':historyupdate 重置 passageConsumed');
		assert(bq(world, '.cot-prngcheat-delta').hidden === true, ':historyupdate 后隐藏 delta');
		assert(pullTextOf(world) === '#0', ':historyupdate 后 pull 恢复到 #0');
		assert(bq(world, '.cot-prngcheat-preview-row').hidden === false, '回退后预览仍可见');
		assert(bq(world, '.cot-prngcheat-info-preview').textContent === previewTextOf(world), '回退后预览恢复为旧序列');
		assert(world.randomCalls === 3, '历史事件不额外消耗随机数');

		// :passagedisplay 不重置；:passageend 重置
		api.consume(2);
		assert(world.prng.pull === 2 && api.state.passageConsumed === 2, '再次 consume 2 后 pull=2');
		world.trigger(':passagedisplay');
		assert(api.state.passageConsumed === 2 && bq(world, '.cot-prngcheat-delta').hidden === false, ':passagedisplay 不重置当前段落累计');
		world.trigger(':passageend');
		assert(api.state.passageConsumed === 0, ':passageend 重置 passageConsumed');
		assert(bq(world, '.cot-prngcheat-delta').hidden === true, ':passageend 隐藏 delta');
		assert(pullTextOf(world) === '#2', ':passageend 不改变当前 pull');
		assert(world.randomCalls === 5, '段落事件不消耗随机数');

		// 段落内 <<link>> 直接消耗随机数（不切换段落）后，侧边栏柔和刷新
		const link = world.document.getElementById('passage-link');
		link.addEventListener('click', function () { world.State.random(); });
		link.click();
		assert(world.randomCalls === 6 && world.prng.pull === 3, '段落内链接消耗 1 步随机数');
		await tick(120);
		assert(pullTextOf(world) === '#3', '点击段落内链接后侧边栏 pull 柔和刷新为 #3');
		assert(api.state.passageConsumed === 0, '链接自身消耗不计入本 Mod 的累计');

		world.trigger(':dialogclosed');
		await tick(100);
		assert(!!block(world) && pullTextOf(world) === '#3', ':dialogclosed 后块与数值保持正常');

		api.consume(1);
		assert(api.state.passageConsumed === 1, '再次 consume 后累计为 1');
		api.resetPassage();
		assert(api.state.passageConsumed === 0 && bq(world, '.cot-prngcheat-delta').hidden === true, 'resetPassage() 重置累计并刷新');
	}

	section('侧边栏 DOM 注入位置、幂等性与观察器重渲染');
	{
		const world = makeWorld({ quiet: true });
		const container = world.document.querySelector('#story-caption .storymenu-button-container');
		const b = block(world);
		assert(!!b, 'PRNG 块已注入');
		assert(b.parentNode === container, '挂在 #story-caption .storymenu-button-container 内');
		assert(container.lastElementChild === b, '位于 Help / Save 块之后（容器末尾）');
		assert(b.previousElementSibling && b.previousElementSibling.id === 'native-block-2', '紧邻原生 Help / Save 按钮块');
		assert(b.classList.contains('storymenu-button-block') && b.classList.contains('cot-prngcheat-block'), '同时使用原生块类与专用类');
		assert(b.querySelector('.cot-prngcheat-title').textContent.includes('PRNG'), '顶栏显示 PRNG');
		assert(b.querySelector('.cot-prngcheat-badge').textContent === 'Cheat', '徽章显示 Cheat');
		assert(b.querySelector('.cot-prngcheat-pull').textContent === '#0', '初始 pull 显示 #0');
		assert(b.querySelector('.cot-prngcheat-delta').hidden === true, '初始 delta 隐藏');
		assert(b.querySelector('.cot-prngcheat-drawer-toggle').textContent === '+N ▾', '抽屉按钮显示 +N ▾');
		assert(b.querySelector('.cot-prngcheat-drawer').hidden === true, '抽屉默认收起');
		const input = b.querySelector('.cot-prngcheat-input');
		assert(input.type === 'number' && input.min === '1' && input.max === '10000' && input.step === '1', '输入框 type/min/max/step 正确');
		assert(input.getAttribute('inputmode') === 'numeric', '输入框 inputmode=numeric（Android 数字键盘）');
		assert(input.getAttribute('enterkeyhint') === 'done', '输入框 enterkeyhint=done（Android 完成键）');
		assert(input.getAttribute('pattern') === '[0-9]*', '输入框 pattern=[0-9]*');
		assert(input.value === '25', '输入框默认 25');
		assert(b.querySelectorAll('button').length === 5, '共有 5 个按钮（3 快捷 + 抽屉 + 消耗）');
		assert(b.querySelectorAll('button').length === [...b.querySelectorAll('button')].filter((x) => x.type === 'button').length, '所有按钮均为 type=button');
		const statTip = b.querySelector('.cot-prngcheat-stat').title;
		assert(statTip.includes('Seed: 0.731') && statTip.includes('State: enabled') && statTip.includes('Pull: 0'), '悬停 tooltip 包含种子、状态与 pull');
		assert(b.querySelector('.cot-prngcheat-info-seed').textContent === '0.731' && b.querySelector('.cot-prngcheat-info-seed').title === '0.731', '种子行显示并带完整 title');

		for (let i = 0; i < 4; i++) world.api.syncSidebar();
		assert(world.document.querySelectorAll('.cot-prngcheat-block').length === 1, '重复 syncSidebar 不重复注入');
		assert(block(world) === b, '重复 syncSidebar 复用同一块');
		world.api.init();
		world.api.init();
		world.api.scan();
		assert(block(world) === b && world.document.querySelectorAll('.cot-prngcheat-block').length === 1, '重复 init/scan 幂等');
		const callsBefore = world.randomCalls;
		await tick(120);
		assert(block(world) === b, '等待观察器去抖后块未被重建');
		assert(world.randomCalls === callsBefore, '观察器扫描不消耗随机数');

		// 模拟 SugarCube 重新渲染 StoryCaption
		const caption = world.document.getElementById('story-caption');
		caption.innerHTML = sidebarMenuHtml();
		await tick(140);
		const b2 = block(world);
		assert(!!b2 && b2 !== b, 'story-caption 重渲染后重新注入新块');
		assert(b2.parentNode === caption.querySelector('.storymenu-button-container'), '新块仍挂在故事菜单容器中');
		assert(b2.parentNode.lastElementChild === b2, '新块仍位于容器末尾');
		assert(world.document.querySelectorAll('.cot-prngcheat-block').length === 1, '重渲染后仅一个块');

		// 观察器监听 #ui-dialog：动态渲染 Options 表格后自动注入开关行
		const dialogBody = world.document.getElementById('ui-dialog-body');
		dialogBody.innerHTML = optionsTableHtml('Cheat Toggles');
		await tick(140);
		const row = dialogBody.querySelector('.cot-prngcheat-toggle-row');
		assert(!!row, '对话框重渲染后自动注入 Cheat 开关行');
		const anchorRow = dialogBody.querySelector('.options-table tr');
		assert(row.previousElementSibling === anchorRow && row.parentNode === anchorRow.parentNode, '开关行紧跟 Cheat Toggles 行且处于同一父级');
		dialogBody.innerHTML = optionsTableHtml('Cheat Toggles');
		await tick(140);
		assert(dialogBody.querySelectorAll('.cot-prngcheat-toggle-row').length === 1, '重新渲染选项表后只注入一行');
	}
	{
		// 初始没有侧边栏容器，随后由 #ui-bar-body 观察器捕获
		const world = makeWorld({ noSidebar: true, quiet: true });
		assert(block(world) === null && world.api.shouldShowBar() === true, '无菜单容器时不报错且不渲染');
		assert(world.api.syncSidebar() === false, '无容器时 syncSidebar 返回 false');
		world.document.getElementById('ui-bar-body').innerHTML = `<div id="story-caption">${sidebarMenuHtml()}</div>`;
		await tick(140);
		const b = block(world);
		assert(!!b && b.parentNode === world.document.querySelector('#story-caption .storymenu-button-container'), '容器出现后由 #ui-bar-body 观察器自动注入');
	}

	section('自定义步数抽屉、回车提交与展开状态保持');
	{
		const world = makeWorld({ quiet: true });
		const api = world.api;
		const b = block(world);
		const toggle = b.querySelector('.cot-prngcheat-drawer-toggle');
		const drawer = b.querySelector('.cot-prngcheat-drawer');
		const input = b.querySelector('.cot-prngcheat-input');
		const roll = b.querySelector('.cot-prngcheat-roll');

		assert(drawer.hidden === true && toggle.getAttribute('aria-expanded') === 'false', '默认收起');
		toggle.click();
		assert(api.state.expanded === true, '点击 +N ▾ 后 S.expanded=true');
		assert(drawer.hidden === false && toggle.getAttribute('aria-expanded') === 'true', '抽屉展开且 aria-expanded=true');
		assert(toggle.textContent === '+N ▴' && toggle.classList.contains('cot-prngcheat-active'), '展开按钮显示 +N ▴ 并高亮');
		assert(toggle.title === 'Hide advanced controls', '展开按钮 tooltip 更新');
		assert(input.value === '25', '默认步数 25');
		assert(b.querySelector('.cot-prngcheat-error').hidden === true, '初始错误提示隐藏');

		input.value = '7';
		input.dispatchEvent(new world.window.Event('input', { bubbles: true }));
		assert(api.state.customSteps === '7', '输入事件记录 S.customSteps');
		const expected7 = world.prng.peek(7);
		roll.click();
		assert(world.prng.pull === 7 && world.randomCalls === 7, '点击消耗按自定义 7 步前进');
		assert(Object.is(api.state.lastRoll, expected7[6]), '自定义消耗记录末位骰值');
		assert(b.querySelector('.cot-prngcheat-last-val').textContent === expected7[6].toFixed(4), '反馈区显示末位骰值');
		assert(drawer.hidden === false && api.state.expanded === true, '消耗后抽屉保持展开');
		assert(b.querySelector('.cot-prngcheat-error').hidden === true, '合法消耗不显示错误');

		// 回车提交
		input.value = '3';
		input.dispatchEvent(new world.window.Event('input', { bubbles: true }));
		const expected3 = world.prng.peek(3);
		const enterEv = world.keydown(input, 'Enter');
		assert(enterEv.defaultPrevented === true, '回车提交阻止默认行为');
		assert(world.prng.pull === 10 && Object.is(api.state.lastRoll, expected3[2]), '回车提交消耗 3 步');

		// 非法输入：内联提示并拒绝执行
		const invalidCases = [
			{ value: '0', message: 'Steps must be between 1 and 10,000.' },
			{ value: '10001', message: 'Steps must be between 1 and 10,000.' },
			{ value: '1.5', message: 'Enter a whole number from 1 to 10,000.' },
			{ value: '', message: 'Enter a number of steps to advance (whole number from 1 to 10,000).' }
		];
		for (const c of invalidCases) {
			input.value = c.value;
			input.dispatchEvent(new world.window.Event('input', { bubbles: true }));
			roll.click();
			const err = b.querySelector('.cot-prngcheat-error');
			assert(world.prng.pull === 10 && world.randomCalls === 10, '非法输入 ' + JSON.stringify(c.value) + ' 不消耗');
			assert(err.hidden === false && err.textContent === c.message, '非法输入 ' + JSON.stringify(c.value) + ' 显示内联提示');
			assert(input.classList.contains('cot-prngcheat-invalid') && input.getAttribute('aria-invalid') === 'true', '非法输入 ' + JSON.stringify(c.value) + ' 标记输入框');
			assert(api.state.lastError === c.message, '非法输入 ' + JSON.stringify(c.value) + ' 记录 lastError');
		}

		// 重新输入清除错误
		input.value = '5';
		input.dispatchEvent(new world.window.Event('input', { bubbles: true }));
		assert(b.querySelector('.cot-prngcheat-error').hidden === true && !input.classList.contains('cot-prngcheat-invalid'), '重新输入后清除错误状态');
		assert(api.state.lastError === '', '重新输入清除 lastError');
		const expected5 = world.prng.peek(5);
		roll.click();
		assert(world.prng.pull === 15 && Object.is(api.state.lastRoll, expected5[4]), '修正输入后按 5 步消耗');
		assert(b.querySelector('.cot-prngcheat-error').hidden === true, '成功后隐藏错误');

		// 展开偏好跨段落保持
		world.trigger(':passagedisplay');
		world.trigger(':passageend');
		assert(api.state.expanded === true && b.querySelector('.cot-prngcheat-drawer').hidden === false, '段落事件不改变展开状态');

		// 重渲染侧边栏后仍保持展开与输入
		const caption = world.document.getElementById('story-caption');
		caption.innerHTML = sidebarMenuHtml();
		await tick(140);
		const b2 = block(world);
		assert(!!b2 && b2 !== b, '重渲染后生成新块');
		assert(api.state.expanded === true, '重渲染后 S.expanded 仍为 true');
		assert(b2.querySelector('.cot-prngcheat-drawer').hidden === false, '重渲染后抽屉保持展开');
		assert(b2.querySelector('.cot-prngcheat-drawer-toggle').textContent === '+N ▴', '重渲染后按钮为 +N ▴');
		assert(b2.querySelector('.cot-prngcheat-input').value === '5', '重渲染后保留上次输入 5');

		// 再次点击收起
		b2.querySelector('.cot-prngcheat-drawer-toggle').click();
		assert(api.state.expanded === false && b2.querySelector('.cot-prngcheat-drawer').hidden === true, '再次点击收起抽屉');
		assert(b2.querySelector('.cot-prngcheat-drawer-toggle').textContent === '+N ▾', '收起后按钮显示 +N ▾');

		// Escape 收起
		b2.querySelector('.cot-prngcheat-drawer-toggle').click();
		assert(api.state.expanded === true, '重新展开');
		const escEv = world.keydown(b2.querySelector('.cot-prngcheat-input'), 'Escape');
		assert(escEv.defaultPrevented === true && api.state.expanded === false, 'Escape 收起抽屉');
	}
	{
		// 浏览器对 <input type="number"> 中无法解析的输入（如 "1e+"）会给出空 value，
		// 但 validity.badInput 为 true；此时应归类为“非整数”，而不是“空值”。
		const world = makeWorld({ quiet: true });
		world.click(world.blockQ('.cot-prngcheat-drawer-toggle'));
		const input = world.blockQ('.cot-prngcheat-input');
		Object.defineProperty(input, 'validity', {
			configurable: true,
			get() { return { badInput: true, valid: false }; }
		});
		input.value = '';
		input.dispatchEvent(new world.window.Event('input', { bubbles: true }));
		world.click(world.blockQ('.cot-prngcheat-roll'));
		const err = world.blockQ('.cot-prngcheat-error');
		assert(err.hidden === false && err.textContent === 'Enter a whole number from 1 to 10,000.', 'number 输入 badInput 归类为整数错误提示');
		assert(world.prng.pull === 0 && world.randomCalls === 0, 'badInput 输入不消耗 PRNG 序列');
		assert(world.api.state.lastError === 'Enter a whole number from 1 to 10,000.', 'badInput 错误写入 lastError');
	}

	section('作弊开关实时响应（#checkbox-cheatsenabled input/change）');
	{
		const world = makeWorld({ quiet: true });
		const doc = world.document;
		const cb = doc.createElement('input');
		cb.type = 'checkbox';
		cb.id = 'checkbox-cheatsenabled';
		cb.checked = true;
		// 模拟游戏原生的直接 input 处理器
		cb.addEventListener('input', function () { world.V.cheatsenabled = cb.checked; });
		doc.getElementById('ui-dialog-body').appendChild(cb);

		assert(!!block(world), '初始开启作弊时块存在');
		cb.checked = false;
		cb.dispatchEvent(new world.window.Event('input', { bubbles: true }));
		assert(world.V.cheatsenabled === false, '模拟游戏处理器更新 V.cheatsenabled');
		assert(block(world) === null, '取消勾选后侧边栏块立即移除');
		assert(world.api.shouldShowBar() === false, 'shouldShowBar 变为 false');
		await tick(80);
		assert(block(world) === null, '延迟扫描后块仍不存在');

		cb.checked = true;
		cb.dispatchEvent(new world.window.Event('input', { bubbles: true }));
		assert(world.V.cheatsenabled === true, '重新勾选更新 V.cheatsenabled');
		assert(!!block(world), '勾选后侧边栏块立即出现');
		await tick(80);
		assert(doc.querySelectorAll('.cot-prngcheat-block').length === 1, '重新开启后只有一个块');

		cb.checked = false;
		world.V.cheatsenabled = false;
		cb.dispatchEvent(new world.window.Event('change', { bubbles: true }));
		assert(block(world) === null, 'change 事件同样移除侧边栏块');

		world.V.cheatsenabled = true;
		assert(world.api.syncSidebar() === true && !!block(world), '直接改状态后 syncSidebar 显示块');
		world.V.cheatsenabled = false;
		assert(world.api.syncSidebar() === false && block(world) === null, '直接改状态后 syncSidebar 隐藏块');
	}
	{
		// 初始关闭作弊
		const world = makeWorld({ cheatsenabled: false, quiet: true });
		assert(block(world) === null && world.api.shouldShowBar() === false, '初始关闭作弊时不渲染侧边栏块');
		const cb = world.document.createElement('input');
		cb.type = 'checkbox';
		cb.id = 'checkbox-cheatsenabled';
		cb.checked = false;
		cb.addEventListener('input', function () { world.V.cheatsenabled = cb.checked; });
		world.document.getElementById('ui-dialog-body').appendChild(cb);
		cb.checked = true;
		cb.dispatchEvent(new world.window.Event('input', { bubbles: true }));
		assert(world.V.cheatsenabled === true && !!block(world), '从关闭状态勾选后块立即出现');
		await tick(80);
		assert(world.document.querySelectorAll('.cot-prngcheat-block').length === 1, '开启后只有一个块');
	}

	section('Options → Cheat 开关 $optprngcheatbar');
	{
		const world = makeWorld({ quiet: true });
		const body = world.document.getElementById('ui-dialog-body');
		body.innerHTML = optionsTableHtml('Cheat Toggles');
		world.api.scan();
		const row = body.querySelector('.cot-prngcheat-toggle-row');
		const anchorRow = body.querySelector('.options-table tr');
		assert(!!row, '开关行已注入');
		assert(row.previousElementSibling === anchorRow, '开关行紧跟在 Cheat Toggles 行之后');
		assert(row.parentNode === anchorRow.parentNode, '开关行插入在同一 tbody 中');
		assert(row.querySelector('.options-col-label').textContent === 'PRNG Control', '左侧标签为 PRNG Control');
		const input = row.querySelector('input.cot-prngcheat-toggle');
		assert(!!input && input.type === 'checkbox' && input.checked === true, '复选框默认勾选（变量未设置）');
		assert(row.querySelector('.cot-prngcheat-toggle-label').textContent.includes('Show PRNG advance controls in the sidebar'), '复选框文案为英文');
		assert(row.querySelector('.cot-prngcheat-hint').textContent.includes('Only effective while cheats are enabled'), '附英文说明');
		assert(!!block(world), '默认开关下侧边栏块存在');

		input.checked = false;
		input.dispatchEvent(new world.window.Event('change', { bubbles: true }));
		assert(world.V.optprngcheatbar === false, '取消勾选写回 $optprngcheatbar=false');
		const lastCall = world.setVarCalls[world.setVarCalls.length - 1];
		assert(lastCall && lastCall.name === '$optprngcheatbar' && lastCall.value === false, 'State.setVar 以 $optprngcheatbar 调用');
		assert(world.api.shouldShowBar() === false && block(world) === null, '关闭开关后侧边栏块立即移除');

		input.checked = true;
		input.dispatchEvent(new world.window.Event('change', { bubbles: true }));
		assert(world.V.optprngcheatbar === true, '重新勾选写回 true');
		assert(world.api.shouldShowBar() === true && !!block(world), '重新勾选后侧边栏块立即出现');

		world.api.injectCheatToggle();
		world.api.injectCheatToggle(body);
		assert(body.querySelectorAll('.cot-prngcheat-toggle-row').length === 1, '重复 injectCheatToggle 不重复注入');

		body.innerHTML = optionsTableHtml('Cheat Toggles');
		await tick(140);
		assert(body.querySelectorAll('.cot-prngcheat-toggle-row').length === 1, '渲染新选项表后自动重新注入一行');

		const world2 = makeWorld({ optprngcheatbar: false, quiet: true });
		assert(block(world2) === null, '$optprngcheatbar=false 初始不渲染侧边栏块');
		world2.document.getElementById('ui-dialog-body').innerHTML = optionsTableHtml('Cheat Toggles');
		world2.api.scan();
		const input2 = world2.document.querySelector('.cot-prngcheat-toggle');
		assert(!!input2 && input2.checked === false, '变量为 false 时复选框未勾选');
	}

	section('中英文双语界面（ModI18N 检测）');
	{
		// 英文（未加载 ModI18N）
		const en = makeWorld({ prngEnabled: false, quiet: true });
		assert(en.api.hasModI18N() === false && en.api.isChinese() === false, '未加载 ModI18N 时为英文');
		const eb = block(en);
		assert(eb.querySelector('.cot-prngcheat-badge').textContent === 'Cheat', '英文徽章 Cheat');
		assert(eb.querySelector('.cot-prngcheat-status').textContent === 'PRNG disabled', '英文禁用提示 PRNG disabled');
		const enText = eb.textContent;
		assert(['Pull', 'Seed', 'Last roll', 'Next 3'].every((s) => enText.includes(s)), '英文信息区标签 Pull / Seed / Last roll / Next 3');
		assert(!enText.includes('作弊') && !enText.includes('步数') && !enText.includes('种子'), '英文块不含中文标签');
		assert(eb.querySelector('.cot-prngcheat-roll').textContent === 'Roll', '英文按钮 Roll');
		const en2 = makeWorld({ quiet: true });
		en2.click(en2.blockQ('.cot-prngcheat-drawer-toggle'));
		const enInput = en2.blockQ('.cot-prngcheat-input');
		enInput.value = '0';
		enInput.dispatchEvent(new en2.window.Event('input', { bubbles: true }));
		en2.click(en2.blockQ('.cot-prngcheat-roll'));
		assert(en2.blockQ('.cot-prngcheat-error').textContent === 'Steps must be between 1 and 10,000.', '英文非法输入提示');
	}
	{
		// 中文（window.modI18N）
		const zh = makeWorld({ modI18N: true, prngEnabled: false, quiet: true });
		assert(zh.api.hasModI18N() === true && zh.api.isChinese() === true, 'window.modI18N 检测为中文');
		const zb = block(zh);
		assert(zb.querySelector('.cot-prngcheat-badge').textContent === '作弊', '中文徽章 作弊');
		assert(zb.querySelector('.cot-prngcheat-status').textContent === 'PRNG 未启用', '中文禁用提示 PRNG 未启用');
		const zhText = zb.textContent;
		assert(['步数', '种子', '上次结果', '下 3 步'].every((s) => zhText.includes(s)), '中文信息区标签 步数 / 种子 / 上次结果 / 下 3 步');
		assert(!zhText.includes('Last roll') && !zhText.includes('Cheat'), '中文块不含英文标签');
		const zh2 = makeWorld({ modI18N: true, quiet: true });
		assert(zh2.blockQ('.cot-prngcheat-drawer-toggle').title === '展开高级设置', '中文抽屉 tooltip');
		zh2.click(zh2.blockQ('.cot-prngcheat-drawer-toggle'));
		assert(zh2.blockQ('.cot-prngcheat-drawer-toggle').title === '收起高级设置', '中文展开后 tooltip');
		const zhInput = zh2.blockQ('.cot-prngcheat-input');
		zhInput.value = '0';
		zhInput.dispatchEvent(new zh2.window.Event('input', { bubbles: true }));
		zh2.click(zh2.blockQ('.cot-prngcheat-roll'));
		assert(zh2.blockQ('.cot-prngcheat-error').textContent === '步数需在 1 ~ 10000 之间', '中文非法输入提示');
		assert(zh2.blockQ('.cot-prngcheat-roll').textContent === '消耗', '中文消耗按钮');
		// 中文 Options 锚点 + 文案
		const body = zh2.document.getElementById('ui-dialog-body');
		body.innerHTML = optionsTableHtml('作弊开关');
		zh2.api.scan();
		const row = body.querySelector('.cot-prngcheat-toggle-row');
		assert(!!row, '中文「作弊开关」锚点行可识别');
		assert(row.querySelector('.options-col-label').textContent === 'PRNG 序列', '中文标签 PRNG 序列');
		assert(row.querySelector('.cot-prngcheat-toggle-label').textContent.includes('在侧边栏显示 PRNG 序列消耗控件'), '中文复选框文案');
		assert(row.querySelector('.cot-prngcheat-hint').textContent.includes('仅在开启作弊时生效'), '中文说明');
	}
	{
		// 通过 ModLoader 检测 ModI18N 的两种方式
		for (const mode of ['loader', 'zip']) {
			const world = makeWorld({ modI18N: mode, quiet: true });
			assert(world.api.hasModI18N() === true, 'ModI18N 可通过 ModLoader ' + mode + ' 检测');
			assert(block(world).querySelector('.cot-prngcheat-badge').textContent === '作弊', mode + ' 检测下显示中文界面');
		}
	}

	section('XSS 防护与文本转义');
	{
		const malicious = '<img src=x onerror="window.__cotXss=1">';
		const world = makeWorld({ seed: malicious, quiet: true });
		const b = block(world);
		assert(!!b, '恶意种子下块正常注入');
		const seedEl = b.querySelector('.cot-prngcheat-info-seed');
		assert(seedEl.textContent.startsWith('<img'), '种子以文本显示而非解析为 HTML');
		assert(seedEl.textContent.includes('…'), '过长种子被截断');
		assert(seedEl.title === malicious, 'title 保留完整种子');
		assert(b.querySelector('img') === null, '块内没有注入 img 元素');
		assert(world.window.__cotXss === undefined, '未执行 onerror 脚本');
		assert(b.querySelector('.cot-prngcheat-head').title.includes(malicious), '顶栏 tooltip 以文本包含完整种子');
		const result = world.api.consume(2);
		assert(result.ok && world.prng.pull === 2, '恶意种子不影响消耗');
		await tick(80);
		assert(world.window.__cotXss === undefined, '刷新后仍未执行脚本');
	}

	section('CSS 隔离与样式约束');
	{
		assert(cssSource.includes('.cot-prngcheat-block') && cssSource.includes('.cot-prngcheat-toggle-row'), '样式覆盖侧边栏块与选项行');
		assert(!/position\s*:\s*fixed/i.test(cssSource), '不使用 position: fixed（不遮挡 Mod 管理器与正文）');
		assert(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/.test(cssSource), '支持 prefers-reduced-motion');
		const withoutComments = cssSource.replace(/\/\*[\s\S]*?\*\//g, '');
		assert(/\.cot-prngcheat-error\s*\{[^}]*text-align\s*:\s*left\s*;/.test(withoutComments), '.cot-prngcheat-error 显式左对齐');

		// 触屏防误选 / 防双击缩放（仅顶栏与按钮，不含输入框与信息区）
		const headRule = withoutComments.match(/\.cot-prngcheat-head\s*\{([^}]*)\}/);
		const btnRule = withoutComments.match(/\.cot-prngcheat-block\s+\.cot-prngcheat-btn\s*\{([^}]*)\}/);
		const inputRule = withoutComments.match(/\.cot-prngcheat-block\s+\.cot-prngcheat-input\s*\{([^}]*)\}/);
		const infoRule = withoutComments.match(/\.cot-prngcheat-info\s*\{([^}]*)\}/);
		const labelRule = withoutComments.match(/\.cot-prngcheat-toggle-row\s+\.cot-prngcheat-toggle-label\s*\{([^}]*)\}/);
		const hasTouchProps = (rule) => !!rule &&
			/touch-action\s*:\s*manipulation\s*;/.test(rule[1]) &&
			/(?:^|[;\s])user-select\s*:\s*none\s*;/.test(rule[1]) &&
			/-webkit-user-select\s*:\s*none\s*;/.test(rule[1]) &&
			/-webkit-tap-highlight-color\s*:\s*rgba\(217,\s*131,\s*176,\s*0\.22\)\s*;/.test(rule[1]);
		assert(hasTouchProps(headRule), '顶栏具备 touch-action / 防误选 / tap 高亮属性');
		assert(hasTouchProps(btnRule), '按钮具备 touch-action / 防误选 / tap 高亮属性');
		assert(!!labelRule && /touch-action\s*:\s*manipulation\s*;/.test(labelRule[1]), 'Options 开关标签具备 touch-action: manipulation');
		assert(
			!!inputRule && !!infoRule &&
			!/user-select\s*:\s*none\s*;/.test(inputRule[1]) &&
			!/user-select\s*:\s*none\s*;/.test(infoRule[1]),
			'输入框与信息区不禁用文本选择/输入'
		);

		// 移动端 / 触控设备：热区高度与底部 Mod 管理器留白
		const mobileMatch = cssSource.match(/@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*,\s*\(\s*max-width\s*:\s*700px\s*\)\s*\{([\s\S]*?)\n\}/);
		assert(!!mobileMatch, '包含 @media (pointer: coarse), (max-width: 700px) 触控媒体查询');
		const mobileCss = mobileMatch ? mobileMatch[1] : '';
		const mobileBlockRule = mobileCss.match(/\.cot-prngcheat-block\s*\{([^}]*)\}/);
		const mobileBtnRule = mobileCss.match(/\.cot-prngcheat-block\s+\.cot-prngcheat-btn\s*\{([^}]*)\}/);
		const mobileInputRule = mobileCss.match(/\.cot-prngcheat-block\s+\.cot-prngcheat-input\s*\{([^}]*)\}/);
		assert(!!mobileBlockRule && /margin-bottom\s*:\s*2\.4em\s*;/.test(mobileBlockRule[1]), '移动端为左下角 Mod 管理器预留 2.4em 底部空间');
		assert(
			!!mobileBtnRule &&
			/min-height\s*:\s*2\.35em\s*;/.test(mobileBtnRule[1]) &&
			/min-height\s*:\s*max\(\s*2\.35em\s*,\s*36px\s*\)\s*;/.test(mobileBtnRule[1]) &&
			/align-items\s*:\s*center\s*;/.test(mobileBtnRule[1]) &&
			/justify-content\s*:\s*center\s*;/.test(mobileBtnRule[1]),
			'移动端按钮高度至少 36px 且内容垂直居中'
		);
		assert(
			!!mobileInputRule &&
			/min-height\s*:\s*2\.35em\s*;/.test(mobileInputRule[1]) &&
			/min-height\s*:\s*max\(\s*2\.35em\s*,\s*36px\s*\)\s*;/.test(mobileInputRule[1]),
			'移动端输入框高度至少 36px'
		);

		const preludes = [...withoutComments.matchAll(/([^{}]+)\{/g)]
			.map((m) => m[1].trim())
			.filter((p) => !p.startsWith('@') && !/^(\d+%|from|to)$/.test(p));
		const classTokens = [];
		const idTokens = [];
		for (const prelude of preludes) {
			for (const m of prelude.matchAll(/\.([A-Za-z_][\w-]*)/g)) classTokens.push(m[1]);
			for (const m of prelude.matchAll(/#([A-Za-z_][\w-]*)/g)) idTokens.push(m[1]);
		}
		assert(classTokens.length > 0 && classTokens.every((c) => c.startsWith('cot-prngcheat-')), '选择器中的类名全部带 cot-prngcheat- 前缀');
		assert(idTokens.length === 0, '样式不使用 ID 选择器');
		const customProps = [...withoutComments.matchAll(/(--[A-Za-z_][\w-]*)\s*:/g)].map((m) => m[1]);
		const definedProps = customProps.filter((p) => p !== '--storymenu-button-border-style');
		assert(definedProps.length > 0 && definedProps.every((p) => p.startsWith('--cot-prngcheat-')), '自定义 CSS 变量全部带 --cot-prngcheat- 前缀');
		assert(/@keyframes\s+cot-prngcheat-flash/.test(withoutComments), '动画名带 cot-prngcheat- 前缀');
	}

	section('Mod 元数据与打包配置');
	{
		const boot = JSON.parse(await readFile(BOOT_JSON, 'utf8'));
		assert(boot.name === 'CoT PRNG Cheat', 'boot.name 为 CoT PRNG Cheat');
		assert(boot.nickName && boot.nickName.cn === 'CoT PRNG 序列作弊' && boot.nickName.en === 'CoT PRNG Cheat', 'boot.nickName 正确');
		assert(boot.version === '1.0.0', 'boot.version 为 1.0.0');
		assert(JSON.stringify(boot.styleFileList) === JSON.stringify(['style/prng-cheat.css']), 'styleFileList 正确');
		assert(JSON.stringify(boot.scriptFileList) === JSON.stringify(['src/prng-cheat.js']), 'scriptFileList 正确');
		assert(Array.isArray(boot.tweeFileList) && boot.tweeFileList.length === 0, 'tweeFileList 为空');
		assert(Array.isArray(boot.imgFileList) && boot.imgFileList.length === 0, 'imgFileList 为空');
		assert(JSON.stringify(boot.additionFile) === JSON.stringify(['README.md', 'LICENSE']), 'additionFile 包含 README.md 与 LICENSE');

		for (const rel of ['src/prng-cheat.js', 'style/prng-cheat.css', 'README.md', 'LICENSE']) {
			const st = await stat(path.join(ROOT, rel));
			assert(st.isFile(), '文件存在：' + rel);
		}

		const pkg = JSON.parse(await readFile(PKG_JSON, 'utf8'));
		assert(pkg.license === 'SEE LICENSE IN LICENSE', 'package.json license 指向 LICENSE（MITNC-1.1）');
		assert(pkg.scripts && pkg.scripts.test === 'node test/run-tests.mjs', 'package.json test 脚本');
		assert(pkg.scripts && pkg.scripts.package === 'python3 scripts/package.py', 'package.json package 脚本');
		assert(pkg.devDependencies && pkg.devDependencies.jquery && pkg.devDependencies.jsdom, 'devDependencies 包含 jquery 与 jsdom');

		const license = await readFile(LICENSE_JS, 'utf8');
		assert(
			license.includes('MIT + No Capture License (MITNC-1.1)') &&
			license.includes('SPDX-License-Identifier: LicenseRef-MITNC-1.1') &&
			license.includes('Copyright (c) 2026 XLWZ <xlwzforever@outlook.com>'),
			'LICENSE 为 MITNC-1.1 且版权信息正确'
		);
		assert(modSource.includes('SPDX-License-Identifier: LicenseRef-MITNC-1.1'), 'prng-cheat.js 包含 MITNC-1.1 SPDX 标识');
		assert(cssSource.includes('SPDX-License-Identifier: LicenseRef-MITNC-1.1'), 'prng-cheat.css 包含 MITNC-1.1 SPDX 标识');
		const ignore = await readFile(IGNORE_JS, 'utf8');
		for (const line of ['node_modules/', 'dist/', '.testdeps/']) {
			assert(ignore.includes(line), '.gitignore 忽略 ' + line);
		}
		const pkgPy = await readFile(PACKAGE_PY, 'utf8');
		assert(pkgPy.includes('CoT-PRNG_Cheat'), '打包脚本输出 CoT-PRNG_Cheat-v<version>.zip');
		assert(pkgPy.includes('--expect-version'), '打包脚本支持 --expect-version 版本校验');
	}

	console.log('\n' + (failures === 0 ? 'ALL PASSED' : failures + ' FAILED') + ' (' + checks + ' checks)');
	if (failures > 0) process.exit(1);
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
