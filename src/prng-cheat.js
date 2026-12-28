/*!
 * SPDX-License-Identifier: LicenseRef-MITNC-1.1
 * Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
 * CoT PRNG Cheat（CoT PRNG 序列作弊）v1.0.0
 *
 * 为 Course of Temptation（SugarCube 2 + ModLoader）提供开启作弊时的 PRNG 序列消耗控件：
 *   1. 左侧栏（StoryCaption 的 .storymenu-button-container 末尾，Help / Save 按钮块下方）
 *      显示 PRNG 块：当前 pull、本段落累计消耗、+1 / +5 / +10 快捷消耗、
 *      自定义步数（1 ~ 10000，默认 25）、最近一次骰值与下 3 步预览
 *      （仅当 CoT 自定义 PRNG 提供 State.prng.peek 时显示）；
 *   2. Options → Cheat 页新增开关 $optprngcheatbar（未设置时默认开启），
 *      用于随时显示/隐藏侧边栏 PRNG 块；
 *   3. 所有消耗都通过循环调用 State.random() 完成，兼容标准 SugarCube 2 与 CoT 定制 PRNG。
 *      消耗后当前 moment 的 pull 前进；读档 / 后退（Undo）时由游戏自己恢复旧 pull，
 *      本 Mod 只重置当前段落累计消耗并刷新显示，实现丝滑 SL。
 *
 * 依赖：sugarcube-2-ModLoader。无其他 Mod 依赖。
 */
/*
 * 防御性分号：ModLoader 会把所有 scriptFileList 脚本首尾拼接成一个 <script>。
 * 若前一个 Mod 的脚本文件末尾缺少分号（例如 WhoIsHere 1.0.0 的 wihscript.js
 * 以 `window.who_is_here = function(){...}` 结尾），而下一条语句以 `(` 开头，
 * 拼接后会被解析成对前一个函数表达式返回值的调用，抛出
 * "(intermediate value)(...) is not a function"，导致整段剧情脚本中断。
 * 这里以一个前置分号断开上一条语句，避免受其他 Mod 的 ASI 问题影响。
 */
;(function () {
	'use strict';

	var MOD_VERSION = '1.0.0';
	var LOG_PREFIX = '[CoT PRNG Cheat]';
	var MAX_STEPS = 10000;
	var DEFAULT_STEPS = 25;
	var DEFAULT_SHOW_BAR = true;
	var SCAN_DEBOUNCE_MS = 30;
	var FLASH_MS = 700;
	var SYNC_AFTER_EVENT_MS = 80;

	if (window.__cotPrngCheatLoaded) return;
	window.__cotPrngCheatLoaded = true;

	var S = {
		initialized: false,
		listenersInstalled: false,
		eventsInstalled: false,
		observers: {},
		scanTimer: 0,
		syncTimer: 0,
		expanded: false,
		passageConsumed: 0,
		lastRoll: null,
		customSteps: String(DEFAULT_STEPS),
		lastError: '',
		flashTimers: []
	};

	/* ------------------------------------------------------------------ */
	/* 基础工具                                                            */
	/* ------------------------------------------------------------------ */

	function logError(e) {
		try { console.error(LOG_PREFIX, e); } catch (ignore) {}
	}

	function safeCall(fn, fallback) {
		try { return fn(); } catch (e) { logError(e); return fallback; }
	}

	function setTimer(fn, ms) {
		try {
			if (window && typeof window.setTimeout === 'function') {
				return window.setTimeout(fn, ms);
			}
			return setTimeout(fn, ms);
		} catch (e) {
			logError(e);
			return 0;
		}
	}

	function setText(node, text) {
		if (!node) return;
		var next = String(text);
		if (node.textContent !== next) node.textContent = next;
	}

	function setHidden(node, hidden) {
		if (!node) return;
		if (node.hidden !== !!hidden) node.hidden = !!hidden;
	}

	function setAttr(node, name, value) {
		if (!node) return;
		var next = String(value);
		if (node.getAttribute(name) !== next) node.setAttribute(name, next);
	}

	function setClass(node, name, on) {
		if (!node) return;
		var has = node.classList.contains(name);
		if (has === !!on) return;
		if (on) node.classList.add(name);
		else node.classList.remove(name);
	}

	function el(tag, className, text) {
		var node = document.createElement(tag);
		if (className) node.className = className;
		if (text !== undefined && text !== null) node.textContent = String(text);
		return node;
	}

	function currentLang() {
		return isChinese() ? 'zh' : 'en';
	}

	/* ------------------------------------------------------------------ */
	/* 中英文判定（与 CoT-PregnancyCheat 保持一致）                         */
	/* ------------------------------------------------------------------ */

	// 检测 ModI18N 是否已加载：加载时界面用中文，未加载时（英文原版游戏）用英文。
	function hasModI18N() {
		try {
			if (window.modI18N) return true;
		} catch (ignore) {}
		try {
			var manager = window.modSC2DataManager;
			var loader = (manager && typeof manager.getModLoader === 'function') ? manager.getModLoader() : null;
			if (loader) {
				if (typeof loader.getModByNameOne === 'function' && loader.getModByNameOne('ModI18N')) return true;
				if (typeof loader.getModZip === 'function' && loader.getModZip('ModI18N')) return true;
			}
		} catch (ignore) {}
		return false;
	}

	function isChinese() {
		return hasModI18N();
	}

	// 根据 ModI18N 是否加载选择中文或英文字符串
	function L(zh, en) {
		return isChinese() ? zh : en;
	}

	/* ------------------------------------------------------------------ */
	/* 游戏状态与变量                                                      */
	/* ------------------------------------------------------------------ */

	function getState() {
		try {
			if (typeof State !== 'undefined' && State) return State;
		} catch (ignore) {}
		try { return window.State || null; } catch (ignore) { return null; }
	}

	function vars() {
		try {
			if (typeof V !== 'undefined' && V) return V;
		} catch (ignore) {}
		try {
			if (window.V) return window.V;
		} catch (ignore) {}
		var st = getState();
		return (st && st.variables) || null;
	}

	function cheatsOn() {
		var v = vars();
		return !!(v && v.cheatsenabled === true);
	}

	// 侧边栏 PRNG 块开关：$optprngcheatbar，未设置时默认开启
	function barOptionOn() {
		var v = vars();
		var flag = v ? v.optprngcheatbar : undefined;
		return (flag === undefined || flag === null) ? DEFAULT_SHOW_BAR : !!flag;
	}

	function shouldShowBar() {
		return cheatsOn() && barOptionOn();
	}

	function setOptionVar(value) {
		var st = getState();
		if (st && typeof st.setVar === 'function') {
			st.setVar('$optprngcheatbar', value);
			return;
		}
		var v = vars();
		if (v) v.optprngcheatbar = value;
	}

	/* ------------------------------------------------------------------ */
	/* PRNG 信息、步数校验与消耗核心                                       */
	/* ------------------------------------------------------------------ */

	function getPrngInfo() {
		var info = {
			available: false,
			enabled: false,
			pull: null,
			seed: null,
			hasPeek: false,
			randomAvailable: false,
			canConsume: false
		};
		var st = getState();
		if (!st) return info;

		var prng = null;
		try { prng = st.prng || null; } catch (e) { logError(e); }
		if (prng) {
			info.available = true;
			try {
				info.enabled = (typeof prng.isEnabled === 'function') ? !!prng.isEnabled() : false;
			} catch (e) {
				logError(e);
				info.enabled = false;
			}
			try {
				var pull = prng.pull;
				info.pull = (typeof pull === 'number' && isFinite(pull)) ? pull : null;
			} catch (e) { logError(e); }
			try {
				var seed = prng.seed;
				info.seed = (seed === undefined) ? null : seed;
			} catch (e) { logError(e); }
			try {
				info.hasPeek = (typeof prng.peek === 'function');
			} catch (e) { info.hasPeek = false; }
		}
		info.randomAvailable = (typeof st.random === 'function');
		info.canConsume = info.enabled && info.randomAvailable;
		return info;
	}

	function validateSteps(value) {
		var candidate = value;
		if (typeof candidate === 'string') {
			var text = candidate.trim();
			if (text === '') return { ok: false, steps: null, error: 'empty' };
			// 只接受纯十进制整数，拒绝小数、科学计数法、十六进制与正负号
			if (!/^[0-9]+$/.test(text)) return { ok: false, steps: null, error: 'not-integer' };
			candidate = Number(text);
		}
		if (typeof candidate !== 'number' || !isFinite(candidate) || Math.floor(candidate) !== candidate) {
			return { ok: false, steps: null, error: 'not-integer' };
		}
		if (candidate < 1 || candidate > MAX_STEPS) {
			return { ok: false, steps: null, error: 'out-of-range' };
		}
		return { ok: true, steps: candidate, error: null };
	}

	function invalidStepsMessage(reason) {
		if (reason === 'empty') {
			return L('请输入要消耗的步数（1 ~ 10000 的整数）', 'Enter a number of steps to advance (whole number from 1 to 10,000).');
		}
		if (reason === 'out-of-range') {
			return L('步数需在 1 ~ 10000 之间', 'Steps must be between 1 and 10,000.');
		}
		return L('请输入 1 ~ 10000 的整数', 'Enter a whole number from 1 to 10,000.');
	}

	function fmtRoll(value) {
		return (typeof value === 'number' && isFinite(value)) ? value.toFixed(4) : '—';
	}

	function truncateText(text, max) {
		var s = String(text == null ? '' : text);
		if (s.length <= max) return s;
		return s.slice(0, Math.max(0, max - 1)) + '…';
	}

	// 核心消耗：校验步数 → 循环调用 State.random()；不直接操作 DOM。
	function consumeSteps(value) {
		var check = validateSteps(value);
		if (!check.ok) {
			return {
				ok: false,
				error: 'invalid-steps',
				reason: check.error,
				steps: null,
				consumed: 0,
				lastRoll: null,
				pull: null,
				message: invalidStepsMessage(check.error)
			};
		}

		var steps = check.steps;
		var info = getPrngInfo();
		if (!info.canConsume) {
			return {
				ok: false,
				error: 'prng-disabled',
				reason: 'disabled',
				steps: steps,
				consumed: 0,
				lastRoll: null,
				pull: info.pull,
				seed: info.seed,
				passageConsumed: S.passageConsumed,
				message: L('PRNG 未启用', 'PRNG disabled')
			};
		}

		var st = getState();
		var last = null;
		var consumed = 0;
		try {
			for (var i = 0; i < steps; i++) {
				last = st.random();
				consumed++;
			}
		} catch (e) {
			logError(e);
			if (consumed > 0) {
				S.passageConsumed += consumed;
				S.lastRoll = last;
			}
			var failedInfo = getPrngInfo();
			return {
				ok: false,
				error: 'random-failed',
				reason: 'exception',
				steps: steps,
				consumed: consumed,
				lastRoll: last,
				pull: failedInfo.pull,
				seed: failedInfo.seed,
				passageConsumed: S.passageConsumed,
				message: L('消耗 PRNG 时出错，请查看控制台', 'Failed while advancing the PRNG; see the console.')
			};
		}

		S.passageConsumed += steps;
		S.lastRoll = last;
		var after = getPrngInfo();
		return {
			ok: true,
			error: null,
			steps: steps,
			consumed: steps,
			lastRoll: last,
			pull: after.pull,
			seed: after.seed,
			passageConsumed: S.passageConsumed,
			message: ''
		};
	}

	// 消耗并刷新界面（供快捷按钮与调试接口使用）。
	function consumeApi(value) {
		var result = consumeSteps(value);
		try {
			if (result.ok) {
				S.lastError = '';
				clearInputError(findBlock());
				if (!findBlock()) safeCall(syncSidebar);
				refreshBlock(findBlock(), { flash: true });
				scheduleSync(SYNC_AFTER_EVENT_MS);
			}
			else {
				S.lastError = result.message || '';
				if (result.error === 'prng-disabled') safeCall(syncSidebar);
			}
		} catch (e) {
			logError(e);
		}
		return result;
	}

	function resetPassageState() {
		S.passageConsumed = 0;
		S.lastError = '';
		safeCall(function () { clearInputError(findBlock()); });
	}

	/* ------------------------------------------------------------------ */
	/* 输入错误与动效                                                      */
	/* ------------------------------------------------------------------ */

	function setInputError(block, message) {
		S.lastError = message || '';
		if (!block) return;
		var errorEl = block.querySelector('.cot-prngcheat-error');
		var input = block.querySelector('.cot-prngcheat-input');
		if (errorEl) {
			setText(errorEl, message || '');
			setHidden(errorEl, !message);
		}
		if (input) {
			if (message) {
				input.classList.add('cot-prngcheat-invalid');
				setAttr(input, 'aria-invalid', 'true');
			}
			else {
				input.classList.remove('cot-prngcheat-invalid');
				setAttr(input, 'aria-invalid', 'false');
			}
		}
	}

	function clearInputError(block) {
		setInputError(block, '');
	}

	function flashClass(node) {
		if (!node) return;
		try {
			node.classList.remove('cot-prngcheat-flash');
			// 强制 reflow，使连续点击时动画重新开始
			if (typeof node.offsetWidth === 'number') { void node.offsetWidth; }
			node.classList.add('cot-prngcheat-flash');
		} catch (e) {
			logError(e);
			return;
		}
		var timer = setTimer(function () {
			try { node.classList.remove('cot-prngcheat-flash'); } catch (ignore) {}
		}, FLASH_MS);
		if (timer) {
			S.flashTimers.push(timer);
			if (S.flashTimers.length > 32) S.flashTimers.splice(0, S.flashTimers.length - 32);
		}
	}

	/* ------------------------------------------------------------------ */
	/* 侧边栏 PRNG 块                                                      */
	/* ------------------------------------------------------------------ */

	function getMenuContainer() {
		var list = document.querySelectorAll('#story-caption .storymenu-button-container');
		if (list.length) return list[list.length - 1];
		// 兼容 UI 结构调整：只要仍位于 #ui-bar-body 内就继续挂载
		list = document.querySelectorAll('#ui-bar-body .storymenu-button-container');
		if (list.length) return list[list.length - 1];
		return null;
	}

	function findBlock() {
		try { return document.querySelector('.cot-prngcheat-block'); } catch (e) { return null; }
	}

	function removeAllBlocks() {
		try {
			var nodes = document.querySelectorAll('.cot-prngcheat-block');
			for (var i = 0; i < nodes.length; i++) {
				if (nodes[i].parentNode) nodes[i].parentNode.removeChild(nodes[i]);
			}
		} catch (e) { logError(e); }
	}

	function buildBlock() {
		var block = el('div', 'storymenu-button-block cot-prngcheat-block');
		block.setAttribute('data-cot-prngcheat-lang', currentLang());
		block.setAttribute('role', 'group');
		block.setAttribute('aria-label', L('PRNG 序列消耗控件', 'PRNG advance controls'));

		// 顶栏：PRNG + 徽章 | #pull (+delta)
		var head = el('div', 'cot-prngcheat-head');
		var title = el('span', 'cot-prngcheat-title', 'PRNG');
		title.appendChild(el('span', 'cot-prngcheat-badge', L('作弊', 'Cheat')));
		var stat = el('span', 'cot-prngcheat-stat');
		stat.setAttribute('aria-live', 'polite');
		var pull = el('span', 'cot-prngcheat-pull', '#—');
		var delta = el('span', 'cot-prngcheat-delta', '(+0)');
		delta.hidden = true;
		stat.appendChild(pull);
		stat.appendChild(delta);
		head.appendChild(title);
		head.appendChild(stat);
		block.appendChild(head);

		// 快捷按钮行：+1 / +5 / +10 / +N ▾
		var quick = el('div', 'cot-prngcheat-quick');
		quick.setAttribute('role', 'group');
		quick.setAttribute('aria-label', L('快捷消耗步数', 'Quick advance'));
		[1, 5, 10].forEach(function (n) {
			var btn = el('button', 'cot-prngcheat-btn cot-prngcheat-advance', '+' + n);
			btn.type = 'button';
			btn.setAttribute('data-cot-prngcheat-action', 'advance');
			btn.setAttribute('data-cot-prngcheat-steps', String(n));
			btn.setAttribute('aria-label', L('消耗 ' + n + ' 步', 'Advance ' + n + (n === 1 ? ' step' : ' steps')));
			btn.title = L('消耗 ' + n + ' 步 PRNG 序列', 'Advance the PRNG by ' + n + (n === 1 ? ' step' : ' steps'));
			quick.appendChild(btn);
		});
		var toggleBtn = el('button', 'cot-prngcheat-btn cot-prngcheat-drawer-toggle', '+N ▾');
		toggleBtn.type = 'button';
		toggleBtn.setAttribute('data-cot-prngcheat-action', 'toggle-drawer');
		toggleBtn.setAttribute('aria-expanded', 'false');
		toggleBtn.setAttribute('aria-controls', 'cot-prngcheat-drawer');
		toggleBtn.title = L('展开高级设置', 'Show advanced controls');
		quick.appendChild(toggleBtn);
		block.appendChild(quick);

		// PRNG 未启用提示（始终可见，无需展开抽屉）
		var status = el('div', 'cot-prngcheat-status', L('PRNG 未启用', 'PRNG disabled'));
		status.hidden = true;
		block.appendChild(status);

		// 简短反馈区：最近一次消耗的末位骰值
		var last = el('div', 'cot-prngcheat-last');
		last.appendChild(el('span', 'cot-prngcheat-last-label', L('上次', 'Last')));
		last.appendChild(el('span', 'cot-prngcheat-last-val', '—'));
		last.hidden = true;
		block.appendChild(last);

		// 可折叠高级抽屉
		var drawer = el('div', 'cot-prngcheat-drawer');
		drawer.id = 'cot-prngcheat-drawer';
		drawer.hidden = true;

		var custom = el('div', 'cot-prngcheat-custom');
		var input = el('input', 'cot-prngcheat-input');
		input.type = 'number';
		input.id = 'cot-prngcheat-custom-input';
		input.setAttribute('min', '1');
		input.setAttribute('max', String(MAX_STEPS));
		input.setAttribute('step', '1');
		input.setAttribute('inputmode', 'numeric');
		input.setAttribute('enterkeyhint', 'done');
		input.setAttribute('pattern', '[0-9]*');
		input.setAttribute('aria-label', L('自定义步数（1 ~ 10000 的整数）', 'Custom steps (whole number from 1 to 10,000)'));
		input.value = (typeof S.customSteps === 'string' && S.customSteps !== '') ? S.customSteps : String(DEFAULT_STEPS);
		var roll = el('button', 'cot-prngcheat-btn cot-prngcheat-roll', L('消耗', 'Roll'));
		roll.type = 'button';
		roll.setAttribute('data-cot-prngcheat-action', 'custom');
		roll.title = L('按输入步数消耗 PRNG 序列', 'Advance the PRNG by the entered number of steps');
		custom.appendChild(input);
		custom.appendChild(roll);
		drawer.appendChild(custom);

		var error = el('div', 'cot-prngcheat-error');
		error.setAttribute('role', 'alert');
		error.hidden = true;
		drawer.appendChild(error);

		var info = el('div', 'cot-prngcheat-info');
		function addInfoRow(key, valueClass) {
			var row = el('div', 'cot-prngcheat-row');
			row.appendChild(el('span', 'cot-prngcheat-key', key));
			var val = el('span', 'cot-prngcheat-val ' + valueClass, '—');
			row.appendChild(val);
			info.appendChild(row);
		}
		addInfoRow(L('步数', 'Pull'), 'cot-prngcheat-info-pull');
		addInfoRow(L('种子', 'Seed'), 'cot-prngcheat-info-seed');
		addInfoRow(L('上次结果', 'Last roll'), 'cot-prngcheat-info-last');

		var previewRow = el('div', 'cot-prngcheat-row cot-prngcheat-preview-row');
		previewRow.appendChild(el('span', 'cot-prngcheat-key', L('下 3 步', 'Next 3')));
		previewRow.appendChild(el('span', 'cot-prngcheat-val cot-prngcheat-info-preview', '—'));
		previewRow.hidden = true;
		info.appendChild(previewRow);
		drawer.appendChild(info);

		block.appendChild(drawer);
		return block;
	}

	function refreshBlock(block, options) {
		if (!block) return false;
		var flash = !!(options && options.flash);
		var info = getPrngInfo();
		var pullText = info.pull == null ? '—' : '#' + info.pull;
		var pullFull = info.pull == null ? '—' : String(info.pull);
		var seedFull = info.seed == null ? '—' : String(info.seed);
		var lastText = fmtRoll(S.lastRoll);
		var stateLabel = info.enabled ? L('已启用', 'enabled') : L('未启用', 'disabled');
		var tooltip = L('种子', 'Seed') + ': ' + seedFull + ' · ' + L('状态', 'State') + ': ' + stateLabel + ' · ' + L('步数', 'Pull') + ': ' + pullFull;

		var head = block.querySelector('.cot-prngcheat-head');
		var stat = block.querySelector('.cot-prngcheat-stat');
		var pullEl = block.querySelector('.cot-prngcheat-pull');
		var deltaEl = block.querySelector('.cot-prngcheat-delta');
		var statusEl = block.querySelector('.cot-prngcheat-status');
		var lastRow = block.querySelector('.cot-prngcheat-last');
		var lastVal = block.querySelector('.cot-prngcheat-last-val');
		var toggleBtn = block.querySelector('.cot-prngcheat-drawer-toggle');
		var drawer = block.querySelector('.cot-prngcheat-drawer');
		var infoPull = block.querySelector('.cot-prngcheat-info-pull');
		var infoSeed = block.querySelector('.cot-prngcheat-info-seed');
		var infoLast = block.querySelector('.cot-prngcheat-info-last');
		var previewRow = block.querySelector('.cot-prngcheat-preview-row');
		var previewVal = block.querySelector('.cot-prngcheat-info-preview');
		var input = block.querySelector('.cot-prngcheat-input');
		var buttons = block.querySelectorAll('button');

		setText(pullEl, pullText);
		setText(deltaEl, '(+' + S.passageConsumed + ')');
		setHidden(deltaEl, S.passageConsumed <= 0);
		setAttr(head, 'title', tooltip);
		setAttr(stat, 'title', tooltip);

		setText(statusEl, L('PRNG 未启用', 'PRNG disabled'));
		setHidden(statusEl, info.canConsume);
		setClass(block, 'cot-prngcheat-disabled', !info.canConsume);

		var disable = !info.canConsume;
		for (var i = 0; i < buttons.length; i++) {
			if (buttons[i].disabled !== disable) buttons[i].disabled = disable;
		}
		if (input && input.disabled !== disable) input.disabled = disable;

		setText(toggleBtn, S.expanded ? '+N ▴' : '+N ▾');
		setClass(toggleBtn, 'cot-prngcheat-active', S.expanded);
		setAttr(toggleBtn, 'aria-expanded', S.expanded ? 'true' : 'false');
		setAttr(toggleBtn, 'title', S.expanded ? L('收起高级设置', 'Hide advanced controls') : L('展开高级设置', 'Show advanced controls'));
		setHidden(drawer, !S.expanded);

		setHidden(lastRow, S.lastRoll == null);
		setText(lastVal, lastText);

		setText(infoPull, truncateText(pullFull, 12));
		setAttr(infoPull, 'title', pullFull);
		setText(infoSeed, truncateText(seedFull, 14));
		setAttr(infoSeed, 'title', seedFull);
		setText(infoLast, lastText);

		// 非破坏性预览：仅在 State.prng.peek 存在且 PRNG 启用时展示
		var previewText = '';
		if (info.enabled && info.hasPeek) {
			var vals = null;
			try {
				var st = getState();
				vals = (st && st.prng) ? st.prng.peek(3) : null;
			} catch (e) {
				logError(e);
				vals = null;
			}
			if (Array.isArray(vals) && vals.length) {
				var parts = [];
				for (var j = 0; j < vals.length; j++) parts.push(fmtRoll(vals[j]));
				previewText = parts.join(' ');
			}
		}
		if (previewRow) {
			setText(previewVal, previewText || '—');
			setHidden(previewRow, !previewText);
		}

		if (flash) {
			flashClass(pullEl);
			flashClass(deltaEl);
			flashClass(lastVal);
		}
		return true;
	}

	// 将 PRNG 块同步到左侧栏：根据作弊开关与 $optprngcheatbar 增删/更新。
	function syncSidebar() {
		if (typeof document === 'undefined') return false;
		if (!shouldShowBar()) {
			removeAllBlocks();
			return false;
		}
		var container = getMenuContainer();
		if (!container) {
			removeAllBlocks();
			return false;
		}

		// 容器内只保留一个块：否则移除多余的
		var block = null;
		var blocks = container.querySelectorAll('.cot-prngcheat-block');
		for (var i = 0; i < blocks.length; i++) {
			if (!block) block = blocks[i];
			else if (blocks[i].parentNode) blocks[i].parentNode.removeChild(blocks[i]);
		}
		// 清掉容器外的残留块
		var all = document.querySelectorAll('.cot-prngcheat-block');
		for (var j = 0; j < all.length; j++) {
			if (all[j] !== block && all[j].parentNode) all[j].parentNode.removeChild(all[j]);
		}

		var lang = currentLang();
		if (block && block.getAttribute('data-cot-prngcheat-lang') !== lang) {
			if (block.parentNode) block.parentNode.removeChild(block);
			block = null;
		}
		if (!block) {
			block = buildBlock();
			container.appendChild(block);
		}
		else if (container.lastElementChild !== block) {
			// 始终挂在 Help / Save 按钮块之后
			container.appendChild(block);
		}
		refreshBlock(block, { flash: false });
		return true;
	}

	/* ------------------------------------------------------------------ */
	/* Options → Cheat 页开关                                              */
	/* ------------------------------------------------------------------ */

	function buildToggleRow() {
		var row = document.createElement('tr');
		row.className = 'cot-prngcheat-toggle-row';

		var labelCell = el('td', 'options-col-label', L('PRNG 序列', 'PRNG Control'));
		var contentCell = el('td', 'options-col-content');
		contentCell.style.textAlign = 'left';

		var label = el('label', 'cot-prngcheat-toggle-label');
		var input = el('input', 'cot-prngcheat-toggle');
		input.type = 'checkbox';
		input.checked = barOptionOn();
		input.setAttribute('aria-label', L('在侧边栏显示 PRNG 序列消耗控件', 'Show PRNG advance controls in the sidebar'));
		input.addEventListener('change', onBarToggleChange, false);
		label.appendChild(input);
		label.appendChild(document.createTextNode(' ' + L('在侧边栏显示 PRNG 序列消耗控件', 'Show PRNG advance controls in the sidebar')));

		var hint = el('span', 'cot-prngcheat-hint', L(
			'仅在开启作弊时生效；可一键消耗随机序列，便于改变 SL 判定结果。',
			'Only effective while cheats are enabled; advances the PRNG sequence to change save-scummed outcomes.'
		));

		contentCell.appendChild(label);
		contentCell.appendChild(document.createElement('br'));
		contentCell.appendChild(hint);
		row.appendChild(labelCell);
		row.appendChild(contentCell);
		return row;
	}

	function onBarToggleChange(ev) {
		try {
			var checked = !!(ev && ev.target && ev.target.checked);
			setOptionVar(checked);
			safeCall(syncSidebar);
			scheduleScan();
		} catch (e) {
			logError(e);
		}
	}

	function injectCheatToggle(root) {
		if (typeof document === 'undefined') return false;
		var scope = root || document.getElementById('ui-dialog') || document;
		if (!scope || typeof scope.querySelectorAll !== 'function') return false;
		var labels = scope.querySelectorAll('.options-col-label');
		for (var i = 0; i < labels.length; i++) {
			var labelText = (labels[i].textContent || '').trim();
			// ModI18N 会把原版选项标签翻译成中文，这里同时匹配中英文锚点。
			if (labelText !== 'Cheat Toggles' && labelText !== '作弊开关') continue;
			var table = labels[i].closest ? labels[i].closest('table.options-table') : null;
			if (!table) continue;
			if (table.querySelector('.cot-prngcheat-toggle-row')) return true;
			var tr = labels[i].closest ? labels[i].closest('tr') : null;
			var row = buildToggleRow();
			if (tr && tr.parentNode) {
				// 保留在原来的 tbody 中，紧跟「Cheat Toggles」行之后
				tr.parentNode.insertBefore(row, tr.nextSibling);
			}
			else {
				table.appendChild(row);
			}
			return true;
		}
		return false;
	}

	/* ------------------------------------------------------------------ */
	/* 抽屉与交互                                                          */
	/* ------------------------------------------------------------------ */

	function toggleDrawer() {
		S.expanded = !S.expanded;
		refreshBlock(findBlock(), { flash: false });
		return S.expanded;
	}

	function submitCustomSteps() {
		var block = findBlock();
		var input = block ? block.querySelector('.cot-prngcheat-input') : null;
		var raw = input ? input.value : S.customSteps;
		S.customSteps = (typeof raw === 'string') ? raw : String(raw);

		var badInput = !!(input && input.validity && input.validity.badInput);
		// <input type="number"> 对 "1e+" 等无法解析的输入会返回空 value 且标记 validity.badInput；
		// 此时应提示“请输入整数”，而不是误报为“未输入步数”。
		var check = badInput ? { ok: false, steps: null, error: 'not-integer' } : validateSteps(raw);
		if (!check.ok) {
			var message = invalidStepsMessage(check.error);
			setInputError(block, message);
			if (input) {
				try { input.focus(); } catch (ignore) {}
			}
			return {
				ok: false,
				error: 'invalid-steps',
				reason: check.error,
				steps: null,
				consumed: 0,
				lastRoll: null,
				pull: null,
				message: message
			};
		}

		var result = consumeSteps(check.steps);
		if (!result.ok) {
			setInputError(block, result.message || '');
			if (result.error === 'prng-disabled') safeCall(syncSidebar);
			return result;
		}

		clearInputError(block);
		try {
			if (!findBlock()) safeCall(syncSidebar);
			refreshBlock(findBlock(), { flash: true });
			scheduleSync(SYNC_AFTER_EVENT_MS);
		} catch (e) {
			logError(e);
		}
		return result;
	}

	function onDocumentClick(ev) {
		try {
			var target = ev && ev.target;
			if (!target || !target.closest) return;
			var actionEl = target.closest('[data-cot-prngcheat-action]');
			if (actionEl) {
				if (!actionEl.closest('.cot-prngcheat-block')) return;
				if (actionEl.disabled) return;
				var action = actionEl.getAttribute('data-cot-prngcheat-action');
				if (action === 'advance') {
					ev.preventDefault();
					var steps = parseInt(actionEl.getAttribute('data-cot-prngcheat-steps'), 10);
					consumeApi(steps);
				}
				else if (action === 'toggle-drawer') {
					ev.preventDefault();
					toggleDrawer();
				}
				else if (action === 'custom') {
					ev.preventDefault();
					submitCustomSteps();
				}
				return;
			}
			// 段落内 <<link>> 可能在原处消耗随机数而不切换段落：点击后做一次
			// 低成本的延迟刷新，不阻止默认行为，也不干扰游戏原生点击逻辑。
			if (target.closest('#passages')) {
				safeCall(syncSidebar);
				scheduleSync(SYNC_AFTER_EVENT_MS);
			}
		} catch (e) {
			logError(e);
		}
	}

	function onDocumentKeydown(ev) {
		try {
			var target = ev && ev.target;
			if (!target || target.id !== 'cot-prngcheat-custom-input') return;
			if (ev.key === 'Enter' || ev.keyCode === 13) {
				ev.preventDefault();
				submitCustomSteps();
			}
			else if ((ev.key === 'Escape' || ev.keyCode === 27) && S.expanded) {
				ev.preventDefault();
				toggleDrawer();
			}
		} catch (e) {
			logError(e);
		}
	}

	function onDocumentInput(ev) {
		try {
			var target = ev && ev.target;
			if (!target) return;
			if (target.id === 'cot-prngcheat-custom-input') {
				S.customSteps = (typeof target.value === 'string') ? target.value : '';
				clearInputError(findBlock());
				return;
			}
			if (target.id === 'checkbox-cheatsenabled') {
				// 游戏原生处理器会先更新 V.cheatsenabled 并重开 Options 对话框；
				// 这里立即同步一次，再延迟兜底一次，确保侧边栏立即出现/消失。
				safeCall(syncSidebar);
				setTimer(function () { safeCall(scan); }, 0);
				scheduleScan();
			}
		} catch (e) {
			logError(e);
		}
	}

	function installDocumentListeners() {
		if (S.listenersInstalled) return;
		if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
		document.addEventListener('click', onDocumentClick, false);
		document.addEventListener('keydown', onDocumentKeydown, false);
		document.addEventListener('input', onDocumentInput, false);
		document.addEventListener('change', onDocumentInput, false);
		S.listenersInstalled = true;
	}

	/* ------------------------------------------------------------------ */
	/* MutationObserver 与事件同步                                         */
	/* ------------------------------------------------------------------ */

	function isOurDomNode(node) {
		try {
			var n = node;
			while (n && n.nodeType !== 1) n = n.parentNode;
			if (!n || !n.closest) return false;
			return !!n.closest('.cot-prngcheat-block, .cot-prngcheat-toggle-row');
		} catch (e) {
			return false;
		}
	}

	function mutationsTouchForeign(mutations) {
		if (!mutations || !mutations.length) return false;
		for (var i = 0; i < mutations.length; i++) {
			if (!isOurDomNode(mutations[i].target)) return true;
		}
		return false;
	}

	function onSidebarMutations(mutations) {
		if (mutationsTouchForeign(mutations)) scheduleScan();
	}

	function onDialogMutations(mutations) {
		if (mutationsTouchForeign(mutations)) scheduleScan();
	}

	function onBodyMutations(mutations) {
		if (mutationsTouchForeign(mutations)) scheduleScan();
	}

	function disconnectObserver(kind) {
		var current = S.observers[kind];
		if (!current) return;
		try { current.observer.disconnect(); } catch (ignore) {}
		S.observers[kind] = null;
	}

	function ensureObserver(kind, node, handler, options) {
		try {
			var current = S.observers[kind];
			if (current && current.node === node) {
				var connected = (current.node.isConnected !== undefined)
					? current.node.isConnected
					: (document.documentElement && document.documentElement.contains(current.node));
				if (connected) return;
			}
			if (current) {
				try { current.observer.disconnect(); } catch (ignore) {}
				S.observers[kind] = null;
			}
			var MO = (window && window.MutationObserver) || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
			if (!MO || !node) return;
			var observer = new MO(handler);
			observer.observe(node, options);
			S.observers[kind] = { node: node, observer: observer };
		} catch (e) {
			logError(e);
		}
	}

	function installObservers() {
		if (typeof document === 'undefined') return;
		var sidebarRoot = document.getElementById('ui-bar-body') || document.getElementById('ui-bar') || document.getElementById('story-caption');
		if (sidebarRoot) {
			ensureObserver('sidebar', sidebarRoot, onSidebarMutations, { childList: true, subtree: true });
			disconnectObserver('body');
		}
		else {
			var body = document.body || document.documentElement;
			if (body) ensureObserver('body', body, onBodyMutations, { childList: true, subtree: true });
		}
		var dialog = document.getElementById('ui-dialog');
		if (dialog) {
			ensureObserver('dialog', dialog, onDialogMutations, { childList: true, subtree: true });
		}
	}

	function scheduleScan() {
		if (S.scanTimer) return;
		S.scanTimer = setTimer(function () {
			S.scanTimer = 0;
			safeCall(scan);
		}, SCAN_DEBOUNCE_MS);
	}

	function scheduleSync(delay) {
		var ms = (delay === undefined || delay === null) ? SCAN_DEBOUNCE_MS : delay;
		if (ms <= 0) {
			safeCall(syncSidebar);
			return;
		}
		if (S.syncTimer) return;
		S.syncTimer = setTimer(function () {
			S.syncTimer = 0;
			safeCall(syncSidebar);
		}, ms);
	}

	function scan() {
		installObservers();
		safeCall(syncSidebar);
		var root = document.getElementById('ui-dialog') || document;
		safeCall(function () { injectCheatToggle(root); });
	}

	/* ------------------------------------------------------------------ */
	/* SugarCube 事件                                                      */
	/* ------------------------------------------------------------------ */

	function onPassageEvent(kind) {
		if (kind === 'end' || kind === 'history') resetPassageState();
		safeCall(syncSidebar);
		scheduleSync(SYNC_AFTER_EVENT_MS);
	}

	function onDialogClosed() {
		safeCall(scan);
		scheduleSync(SYNC_AFTER_EVENT_MS);
	}

	function bindGameEvents() {
		if (S.eventsInstalled) return true;
		var jq = window.jQuery;
		if (!jq || typeof jq !== 'function') return false;
		try {
			var doc = jq(document);
			if (!doc || typeof doc.on !== 'function') return false;
			doc.on(':passagedisplay.cotprngcheat', function () { safeCall(function () { onPassageEvent('display'); }); });
			doc.on(':passageend.cotprngcheat', function () { safeCall(function () { onPassageEvent('end'); }); });
			doc.on(':historyupdate.cotprngcheat', function () { safeCall(function () { onPassageEvent('history'); }); });
			doc.on(':dialogclosed.cotprngcheat', function () { safeCall(onDialogClosed); });
			S.eventsInstalled = true;
			return true;
		} catch (e) {
			logError(e);
			return false;
		}
	}

	/* ------------------------------------------------------------------ */
	/* 初始化与接口                                                        */
	/* ------------------------------------------------------------------ */

	function init() {
		installDocumentListeners();
		if (!S.eventsInstalled) bindGameEvents();
		installObservers();
		safeCall(scan);
		S.initialized = true;
		return true;
	}

	window.COTPrngCheat = {
		version: MOD_VERSION,
		maxSteps: MAX_STEPS,
		state: S,
		consume: function (steps) {
			return safeCall(function () { return consumeApi(steps); }, {
				ok: false,
				error: 'internal-error',
				steps: null,
				consumed: 0,
				lastRoll: null,
				pull: null,
				message: L('内部错误', 'Internal error')
			});
		},
		getPrngInfo: function () { return safeCall(getPrngInfo, null); },
		shouldShowBar: function () { return safeCall(shouldShowBar, false); },
		syncSidebar: function () { return safeCall(syncSidebar, false); },
		injectCheatToggle: function (root) {
			return safeCall(function () {
				return injectCheatToggle(root || document.getElementById('ui-dialog') || document);
			}, false);
		},
		init: function () { return safeCall(init, false); },
		scan: function () { safeCall(scan); },
		validateSteps: function (value) { return safeCall(function () { return validateSteps(value); }, { ok: false, steps: null, error: 'internal-error' }); },
		resetPassage: function () { safeCall(resetPassageState); safeCall(syncSidebar); },
		hasModI18N: function () { return safeCall(hasModI18N, false); },
		isChinese: function () { return safeCall(isChinese, false); }
	};

	try {
		init();
	} catch (e) {
		logError(e);
	}

	// 延迟初始化兜底：SugarCube 的 UI 栏 / :storyready 可能在脚本执行后才就绪
	try {
		var jq = window.jQuery;
		if (jq && typeof jq === 'function') {
			jq(document).one(':storyready.cotprngcheat', function () { safeCall(init); });
		}
	} catch (e) { logError(e); }
	try {
		if (typeof document !== 'undefined' && document.readyState === 'loading') {
			document.addEventListener('DOMContentLoaded', function () { safeCall(init); }, false);
		}
		window.addEventListener('load', function () { safeCall(init); }, false);
	} catch (e) { logError(e); }
	setTimer(function () { safeCall(init); }, 0);
})();
