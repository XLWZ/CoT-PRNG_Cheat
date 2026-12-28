# CoT PRNG Cheat / CoT PRNG 序列作弊

[![CI](https://github.com/XLWZ/CoT-PRNG_Cheat/actions/workflows/ci.yml/badge.svg)](https://github.com/XLWZ/CoT-PRNG_Cheat/actions/workflows/ci.yml)

**语言 / Language:** [中文](#中文) | [English](#english)

面向 **Course of Temptation**（SugarCube 2 + ModLoader）的轻量作弊向 Mod，为开启作弊的玩家提供一个顺手、美观的 **PRNG 序列消耗面板**，方便通过 SL（读档 / 后退）改变随机事件结果。

---

<a id="中文"></a>
## 中文

### 功能

开启作弊（Options → Difficulty → **Enable Cheats**）后：

#### 1. 左侧栏 PRNG 块

在左侧栏原生菜单的 **Help / Save 按钮块正下方**自动追加一个原生风格的 PRNG 块。它只在**开启作弊**且选项 `$optprngcheatbar`（默认开启）打开时渲染；关闭时整个块被移除，不留占位、不改动其它界面。

收起时：

```
PRNG 作弊                    #42 (+3)
+1   +5   +10   +N ▾
上次 0.2731
```

- **顶栏**：`PRNG` + `作弊` / `Cheat` 徽章；右侧显示当前 `#<pull>`，以及当前段落通过本 Mod 累计消耗的 `(+N)`（未消耗时隐藏）。悬停可看种子、状态与 pull 的完整 tooltip。
- **快捷按钮**：`+1`、`+5`、`+10`，以及展开/收起按钮 `+N ▾`（展开后变为 `+N ▴` 并高亮）。点击快捷按钮立即消耗，`#<pull>` 与 `(+N)` 实时更新并触发柔和的数字高亮反馈。
- **简短反馈区**：显示最近一次消耗得到的末位骰值（4 位小数，如 `0.2731`）。
- **可折叠高级抽屉**（默认收起，展开状态保存在内存中，切换段落仍保持）：
  - 自定义步数输入框（默认 `25`，范围 `1 ~ 10000` 的整数）+ `消耗` / `Roll` 按钮，支持回车提交；非法输入给出温和的内联提示并拒绝执行，不会推进序列；
  - `步数 / Pull`、`种子 / Seed`（过长会截断，悬停或 `title` 可见完整值）；
  - `上次结果 / Last roll`；
  - `下 3 步 / Next 3` 预览（仅在 CoT 定制 PRNG 提供 `State.prng.peek` 时显示，调用是非破坏性的，不会推进 pull；标准 SugarCube 2 下自动隐藏）。
- **PRNG 未启用时**：若 `State.prng` 不存在或 `State.prng.isEnabled()` 为 false，所有按钮与输入框变为 `disabled`，并显示 `PRNG 未启用` / `PRNG disabled` 提示。

所有消耗都通过**循环调用 `State.random()`** 完成（单次 1 ~ 10000 步），因此同时兼容 CoT 定制 PRNG 与标准 SugarCube 2，不依赖任何私有方法（除了可选的 `peek` 预览）。

#### 2. Options → Cheat 开关

在 Options → **Cheat** 页的 `Cheat Toggles`（中文界面为 `作弊开关`）行之后新增一行：

- 左侧标签：`PRNG 序列` / `PRNG Control`
- 复选框：`在侧边栏显示 PRNG 序列消耗控件` / `Show PRNG advance controls in the sidebar`
- 说明：仅在开启作弊时生效，便于改变 SL 判定结果。

该开关绑定存档变量 `$optprngcheatbar`（未设置时默认 `true`）。勾选/取消后通过 `State.setVar('$optprngcheatbar', checked)` 立即写回，并立即显示/移除侧边栏块。

#### 3. 实时同步

- 监听 SugarCube 的 `:passagedisplay`、`:passageend`、`:historyupdate`、`:dialogclosed` 事件；
- 通过 `MutationObserver` 监听 `#ui-bar-body`（包含 `#story-caption`）与 `#ui-dialog`，侧边栏或 Options 对话框重渲染后自动恢复；
- 委托监听 `document` 上 `#checkbox-cheatsenabled` 的 `input` / `change` 事件：在 Options → Difficulty 勾选或取消「Enable Cheats」时，左侧 PRNG 块立即出现或消失；
- 在 `:passageend` / `:historyupdate`（段落切换、后退、读档）时重置当前段落累计消耗 `(+N)` 并刷新 pull 与预览；
- 点击段落内 `<<link>>` 等不换页但可能消耗随机数的链接后，会在不干扰原生点击的前提下柔和刷新 pull 显示。

### SL 用法

1. 打开 **Options → Difficulty → Enable Cheats**，并确认 **Options → Cheat → PRNG 序列** 已勾选（默认勾选）。
2. 进行到目标事件之前（或先触发一次事件看看结果）。
3. 若结果不满意，用游戏自带的 **Back（Undo）** 或读取目标事件之前的存档回到该节点。此时 PRNG 的 pull 会被游戏恢复为那个节点的值，侧边栏的 `(+N)` 也会归零。
4. 在侧边栏点击 `+1` / `+5` / `+10`，或展开 `+N` 输入自定义步数并按回车 / 点击 `消耗`。
5. 观察 `#<pull>` 前进，再在段落内做出选择或进入事件节点。此时后续的 `State.random()` 会从新的位置继续，随机结果随之改变。
6. 如果还不满意，再次 Back / 读档，换一个消耗步数重试。同一个 pull 对应的序列是确定且可复现的。

说明：

- 消耗立即生效；若事件在**进入段落时**就已经掷骰，需要先读档/后退，再在进入之前或之后反推到合适位置（通常是：读档到事件前的选择点 → 消耗若干步 → 再做选择）。
- 若事件在**段落内点击链接时**才掷骰，可以先停留在该段落，消耗若干步后再点击。
- 进入新段落 / 新建历史节点后，推进后的 pull 会被游戏记入新的 moment；保存存档也会保存该节点状态。而 **Undo / 读档会恢复旧节点的 pull**，由游戏原生的历史机制完成，所以本 Mod 不需要也不应该去修改存档。
- 预览 `下 3 步` 只是「偷看」，不会消耗序列；真正的推进只发生在点击 `+1 / +5 / +10 / 消耗` 时。
- 消耗的步数只影响使用 `State.random()`（以及基于它的 SugarCube 随机函数）的判定；直接使用 `Math.random()` 的逻辑不受影响。CoT 的随机检定走的是 `State.random()`。
- 不是每个步数都会改变某个具体结果；可以多试几个不同的 `N`。

### 安装

1. 打开游戏（本 Mod 基于 `CourseOfTemptation-ModLoader-v0.8.5e-2.101.1` 开发与测试）。
2. 打开 **Mod 管理器**（界面左下角的按钮；也可尝试 Ctrl+M / Alt+M）。
3. 选择压缩包 `dist/CoT-PRNG_Cheat-v1.0.0.zip`，点击 **添加旁加载Mod**，确认提示成功。
4. 点击 **重新载入** 刷新页面，使 Mod 生效。

卸载：在 Mod 管理器中移除该旁加载 Mod，然后重新载入。

如果希望直接用命令打包，见下方「开发与测试」。

### 兼容性与说明

- **依赖**：仅 Sugarcube-2-ModLoader，无其它 Mod 依赖；不依赖 `TweeReplacer` 等改写插件，不改写任何 Passage。
- **双语**：检测到 **ModI18N**（`window.modI18N`，或 ModLoader 中的 `ModI18N`）时显示中文；否则显示英文。
- **不改变游戏概率**：本 Mod 只推进 `State.prng.pull`，不修改任何事件、判定公式、阈值或存档结构。
- **与 WhoIsHere 等 ASI 隐患兼容**：脚本以防御性前置分号 `;(function () { ... })();` 开头，避免与前一个脚本末尾漏写分号时拼接成函数调用而报错。
- **UI 结构**：侧边栏块挂在 `#story-caption .storymenu-button-container` 末尾；若该结构不存在，会回退查找 `#ui-bar-body .storymenu-button-container`。Options 开关依赖 `.options-table` 中的 `Cheat Toggles` / `作弊开关` 行。若未来游戏版本改动这些结构，Mod 会安静地不渲染对应控件，而不会报错或影响游戏。
- **不遮挡界面**：不使用 `position: fixed` 悬浮层，不会与左下角 Mod 管理器或正文重叠；侧边栏收起时 PRNG 块随原生栏一起隐藏。
- **样式隔离**：所有自定义类名、ID、CSS 变量与动画名均带 `cot-prngcheat-` 前缀，不污染全局样式。
- **安全**：`consume` 校验步数为 `1 ~ 10000` 的整数；输入框拒绝小数、负数、空值与超限值；所有 DOM 文本使用 `textContent` / 文本节点插入，不解析为 HTML；所有回调包裹在 `try/catch` 中。
- **旧版 / 标准 SugarCube 2**：`State.prng` 不存在或未启用时显示 `PRNG 未启用` 并禁用按钮；`State.prng.peek` 不存在时隐藏预览行，其余功能照常工作。

### 文件结构

```
.github/workflows/ci.yml      # CI：运行单元测试并构建 Mod 压缩包
.github/workflows/release.yml # CD：校验标签版本、测试、打包并发布 GitHub Release
boot.json                     # ModLoader 清单（无额外插件依赖）
README.md                     # 本双语说明
LICENSE                       # MIT + No Capture License (MITNC-1.1)
package.json                  # 测试依赖与 npm 脚本（不打包）
package-lock.json             # 锁定测试依赖版本
scripts/package.py            # 按 boot.json 生成 dist/CoT-PRNG_Cheat-v<版本>.zip
src/prng-cheat.js             # Mod 主逻辑（前置防御性分号）
style/prng-cheat.css          # 侧边栏块与选项行样式
test/run-tests.mjs            # jsdom 单元测试
test/real-game-check.mjs      # 可选：无头 Chromium 真实游戏冒烟检查
test/README.md                # 测试说明
```

### 开发与 CI/CD

要求：Node.js 22.22.2+、24.15+ 或 26+（jsdom 31 的要求）、Python 3（仅打包需要）。

```bash
npm ci                 # 安装测试依赖（jquery、jsdom）
npm test               # 运行 test/run-tests.mjs
npm run package        # 等同 python3 scripts/package.py，输出 dist/CoT-PRNG_Cheat-v1.0.0.zip
```

如果本机已经有一份装了 `jquery` 与 `jsdom` 的 `node_modules`，可以复用它而不必重新安装：

```bash
COT_TEST_DEPS=/path/to/node_modules npm test
# 或
COT_TEST_DEPS=/path/to/node_modules node test/run-tests.mjs
```

打包脚本还支持版本校验：

```bash
python3 scripts/package.py --expect-version v1.0.0
```

GitHub Actions 工作流（位于 `.github/workflows/`）：

- **CI**（`ci.yml`）：推送到 `master` / `dev`、提交 Pull Request 或手动触发时，在 Node 22/24 上运行单元测试，并按 `boot.json` 声明的文件列表构建 Mod 压缩包，作为构建产物上传。
- **Release**（`release.yml`）：推送形如 `v1.0.0` 的标签（或手动指定标签）时，先运行测试，校验标签与 `boot.json` 中的 `version` 一致，再打包并创建 GitHub Release，附带 `CoT-PRNG_Cheat-v<版本>.zip`。

发布新版本时，先同步更新 `boot.json`（以及 `package.json`、`README.md` 中的版本号），提交后创建并推送标签，例如：`git tag -s v1.0.0 -m "Release v1.0.0" && git push origin v1.0.0`。

单元测试覆盖：

- 以与 CoT 一致的 PRNG 算法验证 `consume(n)` 的返回值、`pull` 前进、`State.random()` 调用次数、`passageConsumed` 与 DOM 更新；
- `1` / `10000` 边界与非法输入（空值、负数、小数、超限、科学计数法、非数字等）的校验与拒绝；
- `State.prng.peek` 存在时的非破坏性 `下 3 步` 预览，以及缺失 / 抛错时的降级；
- `State.prng` 缺失、`isEnabled()` 为假、`State.random()` 抛错时的禁用与安全降级；
- SL 回退（`:historyupdate`）与段落切换（`:passageend`）对 `S.passageConsumed` 的重置及 pull / 预览刷新，以及段落内链接后的柔和刷新；
- `#checkbox-cheatsenabled` 的 `input` / `change` 实时响应、`$optprngcheatbar` 开关写回与立即生效；
- 侧边栏注入位置、幂等性、`MutationObserver` 重渲染恢复、Options 行幂等注入；
- 自定义步数输入、回车提交、非法输入内联提示、抽屉展开状态跨段落 / 重渲染保持；
- 中文 / 英文界面（含 ModI18N 的三种检测途径与中文 `作弊开关` 锚点）；
- XSS 文本转义、无游戏全局对象时的安全加载；
- 与「漏分号」前序脚本（WhoIsHere 形态）的拼接兼容与重复加载幂等；
- CSS 前缀隔离、无 `position: fixed`、支持 `prefers-reduced-motion`；
- `boot.json` / `package.json` / LICENSE / `.gitignore` 等元数据。

可选的真实游戏冒烟检查（需要本机 Chromium 与游戏 HTML，先打包）：

```bash
npm run package
node test/real-game-check.mjs
```

开发时在 Chromium + `CourseOfTemptation-ModLoader-v0.8.5e-2.101.1.html` 上实际运行通过 26 项真实交互检查（真实 ModLoader 加载、真实 `#checkbox-cheatsenabled` 事件、Options → Cheat 行注入、真实 PRNG 推进与 `peek` 预览、真实 `Engine.play` 段落重置等）。该脚本不包含在 `npm test` 中，也不会打包进 Mod。

更详细的测试说明见 [`test/README.md`](test/README.md)。

### 开发者接口

加载后可在浏览器控制台调试：

```js
window.COTPrngCheat.version        // '1.0.0'
window.COTPrngCheat.maxSteps       // 10000
window.COTPrngCheat.state          // { expanded, passageConsumed, lastRoll, customSteps, lastError, ... }

window.COTPrngCheat.getPrngInfo()
// => { available, enabled, pull, seed, hasPeek, randomAvailable, canConsume }

window.COTPrngCheat.consume(5)
// => { ok: true, error: null, steps: 5, consumed: 5,
//      lastRoll: 0.xxxx, pull: 42, seed: ..., passageConsumed: 5, message: '' }
// 失败时：{ ok: false, error: 'invalid-steps' | 'prng-disabled' | 'random-failed',
//          reason, steps, consumed, lastRoll, pull, ... , message }

window.COTPrngCheat.shouldShowBar()            // 当前是否应显示侧边栏块
window.COTPrngCheat.syncSidebar()              // 立即同步侧边栏（返回是否渲染）
window.COTPrngCheat.injectCheatToggle(root?)   // 在 Options 表格注入开关行
window.COTPrngCheat.scan()                     // 扫描并注入侧边栏与开关行
window.COTPrngCheat.init()                     // 幂等初始化
window.COTPrngCheat.validateSteps(value)       // { ok, steps, error }
window.COTPrngCheat.resetPassage()             // 重置本段落累计消耗并刷新
window.COTPrngCheat.hasModI18N()               // 是否检测到 ModI18N
```

`consume` 只检查 PRNG 是否可用与步数范围；是否需要展示控件由作弊开关与 `$optprngcheatbar` 在界面层控制。

### 更新记录

- **v1.0.0**：首个版本。侧边栏 PRNG 消耗块（+1 / +5 / +10 / 自定义步数、累计消耗、末位骰值、`peek` 预览）、Options → Cheat 开关、`#checkbox-cheatsenabled` 实时同步、SL 回退重置、中英文双语、WhoIsHere 拼接保护、单元测试与打包脚本。

### 许可证

本项目（Mod 的代码、样式、文档与压缩包）采用 **MIT + No Capture License (`MITNC-1.1`)**（`LicenseRef-MITNC-1.1`，源码可用许可证），详见 [LICENSE](LICENSE)。

> 注意：本 Mod 不包含、也不授权《Course of Temptation》游戏本体及其素材；游戏本体版权归其原作者所有。`WhoIsHere`、`ModI18N` 等第三方 Mod 亦不属于本项目。

---

<a id="english"></a>
## English

A lightweight cheat-oriented mod for **Course of Temptation** (SugarCube 2 + ModLoader). When cheats are enabled, it provides a tidy **PRNG advance panel** in the sidebar so you can spend PRNG steps for save-scumming (save/load and Undo) and change random outcomes.

### Features

After enabling cheats (Options → Difficulty → **Enable Cheats**):

#### 1. Sidebar PRNG block

The mod appends a native-looking PRNG block directly below the **Help / Save** button blocks of the story menu in the left sidebar. It is rendered only while **cheats are enabled** and the option `$optprngcheatbar` (default: on) is enabled. When hidden, the block is removed completely with zero footprint.

Collapsed:

```
PRNG Cheat                   #42 (+3)
+1   +5   +10   +N ▾
Last 0.2731
```

- **Header**: `PRNG` + a `Cheat` / `作弊` badge; on the right, the current `#<pull>` and the current passage's cumulative consumed steps `(+N)` from this mod (hidden at zero). Hovering shows a tooltip with the full seed, state and pull.
- **Quick buttons**: `+1`, `+5`, `+10`, and a `+N ▾` toggle (becomes `+N ▴` and highlights when open). Quick clicks advance immediately; `#<pull>` and `(+N)` update in place with a subtle numeric flash animation.
- **Compact feedback line**: shows the last rolled value from the most recent advance (4 decimals, e.g. `0.2731`).
- **Collapsible advanced drawer** (collapsed by default; the open/closed state lives in memory and survives passage changes):
  - A custom-steps number input (default `25`, integer `1`–`10000`) + a `消耗` / `Roll` button; Enter submits. Invalid input shows a gentle inline message and is rejected without advancing.
  - `Pull / 步数`, `Seed / 种子` (truncated when long; full value in the tooltip / `title`);
  - `Last roll / 上次结果`;
  - `Next 3 / 下 3 步` preview (only when CoT's custom PRNG provides `State.prng.peek`; it is non-destructive and does **not** advance the pull. In standard SugarCube 2 the preview row is hidden).
- **When the PRNG is unavailable**: if `State.prng` is missing or `State.prng.isEnabled()` is false, all buttons and the input are `disabled` and the status line reads `PRNG 未启用` / `PRNG disabled`.

Every advance is performed by **calling `State.random()` in a loop** (1–10000 steps per action), so it works with both CoT's custom PRNG and standard SugarCube 2 without relying on any private method (other than the optional `peek` preview).

#### 2. Options → Cheat toggle

A new row is inserted right after the `Cheat Toggles` row (or `作弊开关` in a Chinese UI) on the Options → **Cheat** page:

- Left label: `PRNG Control` / `PRNG 序列`
- Checkbox: `Show PRNG advance controls in the sidebar` / `在侧边栏显示 PRNG 序列消耗控件`
- Hint: effective only while cheats are enabled; helps change save-scummed outcomes.

It is bound to the story variable `$optprngcheatbar` (default `true` when unset). Toggling writes it back immediately via `State.setVar('$optprngcheatbar', checked)` and immediately shows/removes the sidebar block.

#### 3. Live synchronisation

- Listens to SugarCube's `:passagedisplay`, `:passageend`, `:historyupdate`, and `:dialogclosed` events.
- Uses `MutationObserver` on `#ui-bar-body` (which contains `#story-caption`) and `#ui-dialog`, so the block and the options row are restored after re-renders.
- A delegated listener on `document` handles `input` / `change` for `#checkbox-cheatsenabled`, so toggling **Enable Cheats** in Options → Difficulty immediately shows or removes the PRNG block.
- On `:passageend` / `:historyupdate` (passage change, Back/Undo, load) it resets the per-passage `(+N)` and refreshes the pull and preview.
- Clicks on in-passage `<<link>>` links that may consume randomness without changing passages trigger a gentle, non-intrusive pull refresh.

### Save-scumming workflow

1. Turn on **Options → Difficulty → Enable Cheats**, and make sure **Options → Cheat → PRNG Control** is checked (checked by default).
2. Get to the point just before the event you care about (or trigger it once to see the result).
3. If you do not like the result, use the game's **Back (Undo)** or load a save from before the event. The game restores the PRNG pull of that moment, and the sidebar's `(+N)` resets.
4. Click `+1` / `+5` / `+10` in the sidebar, or expand `+N`, enter a custom step count, and press Enter / click `Roll`.
5. Watch `#<pull>` move forward, then make your choice or enter the event. Subsequent `State.random()` calls resume from the new position, changing the random outcome.
6. If you are still unhappy, Back / load again and try a different number of steps. Each pull deterministically maps to a reproducible sequence.

Notes:

- The advance takes effect immediately. If the event rolls **on passage entry**, load/Undo back, spend steps, then trigger the event again (typically: load to the choice before the event → spend N steps → choose).
- If the event rolls when you click a **link inside the passage**, you can stay in that passage, spend steps, then click.
- Once you enter a new passage / a new history moment is created, the advanced pull is recorded in the new moment, and saving stores that moment's state. **Undo / loading a save restores the old moment's pull** using the game's own history mechanics; this mod never edits saves.
- The `Next 3` preview only peeks and never consumes steps. The sequence advances only when you click `+1 / +5 / +10 / Roll`.
- Steps affect checks that use `State.random()` (and SugarCube random helpers built on it); code using raw `Math.random()` is unaffected. CoT's random checks use `State.random()`.
- Not every N changes a given outcome; try a few different values.

### Installation

1. Open the game (developed and tested against `CourseOfTemptation-ModLoader-v0.8.5e-2.101.1`).
2. Open the **Mod Manager** (the button at the bottom-left; Ctrl+M / Alt+M may also work).
3. Select the archive `dist/CoT-PRNG_Cheat-v1.0.0.zip`, click **Add Sideloaded Mod / 添加旁加载Mod**, and confirm success.
4. Click **Reload / 重新载入** to apply the mod.

To uninstall, remove the sideloaded mod in the Mod Manager and reload.

### Compatibility and notes

- **Dependencies**: SugarCube 2 + ModLoader only. No other mods, no `TweeReplacer` or other rewriting plugins, and no passage overrides.
- **Bilingual**: Chinese when **ModI18N** is detected (`window.modI18N`, or `ModI18N` in the ModLoader), English otherwise.
- **No probability changes**: the mod only advances `State.prng.pull`; it does not alter events, formulas, thresholds, or save structure.
- **WhoIsHere / ASI safety**: the script begins with a defensive leading semicolon `;(function () { ... })();`, preventing an ASI failure when a previous mod's script omits its trailing semicolon.
- **UI assumptions**: the sidebar block is mounted at the end of `#story-caption .storymenu-button-container` (falling back to `#ui-bar-body .storymenu-button-container`). The options row relies on the `Cheat Toggles` / `作弊开关` row in `.options-table`. If a future game update changes these structures, the corresponding widget is simply not rendered; nothing throws and the game is unaffected.
- **No overlap**: no `position: fixed` layers, so the block never covers the Mod Manager button or the story text; collapsing the sidebar hides the block with it.
- **CSS isolation**: every custom class, id, CSS variable and animation name carries the `cot-prngcheat-` prefix; global styles are untouched.
- **Safety**: `consume` accepts only integers in `1..10000`; the input rejects decimals, negatives, empty values and out-of-range numbers. All DOM text is inserted with `textContent` / text nodes, never parsed as HTML, and every callback is wrapped in `try/catch`.
- **Older / standard SugarCube 2**: if `State.prng` is missing or disabled, the status line shows `PRNG disabled` and the controls are disabled; if `State.prng.peek` is missing, the preview row is hidden and everything else still works.

### File layout

```
.github/workflows/ci.yml      # CI: runs unit tests and builds the mod archive
.github/workflows/release.yml # CD: verifies tag version, tests, packages and publishes a GitHub Release
boot.json                     # ModLoader manifest (no extra plugin dependencies)
README.md                     # this bilingual document
LICENSE                       # MIT + No Capture License (MITNC-1.1)
package.json                  # test dependencies and npm scripts (not packaged)
package-lock.json             # locked test dependency versions
scripts/package.py            # builds dist/CoT-PRNG_Cheat-v<version>.zip from boot.json
src/prng-cheat.js             # mod logic (defensive leading semicolon)
style/prng-cheat.css          # sidebar block and options row styles
test/run-tests.mjs            # jsdom unit tests
test/real-game-check.mjs      # optional headless Chromium real-game smoke check
test/README.md                # test notes
```

### Development and CI/CD

Requirements: Node.js 22.22.2+, 24.15+, or 26+ (required by jsdom 31), Python 3 (packaging only).

```bash
npm ci                 # install test dependencies (jquery, jsdom)
npm test               # run test/run-tests.mjs
npm run package        # same as python3 scripts/package.py; writes dist/CoT-PRNG_Cheat-v1.0.0.zip
```

If you already have a `node_modules` with `jquery` and `jsdom`, reuse it instead of reinstalling:

```bash
COT_TEST_DEPS=/path/to/node_modules npm test
# or
COT_TEST_DEPS=/path/to/node_modules node test/run-tests.mjs
```

The packaging script also supports version checking:

```bash
python3 scripts/package.py --expect-version v1.0.0
```

GitHub Actions workflows (under `.github/workflows/`):

- **CI** (`ci.yml`): on pushes to `master` / `dev`, pull requests, or manual triggers, runs unit tests on Node 22/24 and builds the mod archive from the file lists declared in `boot.json`, uploading it as a build artifact.
- **Release** (`release.yml`): when a tag such as `v1.0.0` is pushed (or a tag is specified manually), runs tests first, verifies the tag matches `version` in `boot.json`, then packages the mod and creates a GitHub Release with `CoT-PRNG_Cheat-v<version>.zip` attached.

When releasing a new version, update `boot.json` (as well as the version in `package.json` and `README.md`) first, commit, then create and push the tag, for example: `git tag -s v1.0.0 -m "Release v1.0.0" && git push origin v1.0.0`.

The unit tests cover:

- consuming with the same PRNG algorithm as CoT: return values, `pull` advances, `State.random()` call counts, `passageConsumed`, and DOM updates;
- the `1` / `10000` boundaries and rejection of invalid steps (empty, negative, decimal, too large, scientific notation, non-numeric, etc.);
- the non-destructive `Next 3` preview when `State.prng.peek` exists, and degradation when it is missing or throws;
- disabled states and safe fallbacks when `State.prng` is missing, `isEnabled()` is false, or `State.random()` throws;
- resetting `S.passageConsumed` on save-scum rollback (`:historyupdate`) and passage change (`:passageend`), refreshing pull / preview, and refreshing after in-passage links;
- live `input` / `change` handling of `#checkbox-cheatsenabled`, write-back of `$optprngcheatbar`, and immediate show/hide;
- sidebar injection position and idempotence, recovery after `MutationObserver` re-renders, and idempotent Options row injection;
- custom steps, Enter submission, inline invalid-input messages, and drawer state surviving passage changes and re-renders;
- Chinese / English UI (all three ModI18N detection paths and the Chinese `作弊开关` anchor);
- XSS-safe text insertion and safe loading without any game globals;
- concatenation compatibility with a previous script that omits its trailing semicolon (WhoIsHere shape) and idempotent double loading;
- CSS prefix isolation, no `position: fixed`, and `prefers-reduced-motion` support;
- `boot.json` / `package.json` / LICENSE / `.gitignore` metadata.

An optional real-game smoke check (requires Chromium and the game HTML; build first):

```bash
npm run package
node test/real-game-check.mjs
```

During development this passed 26 real-interaction checks on Chromium + `CourseOfTemptation-ModLoader-v0.8.5e-2.101.1.html` (real ModLoader loading, the real `#checkbox-cheatsenabled` event, Options → Cheat row injection, real PRNG advance and `peek` preview, real `Engine.play` reset, and more). It is not part of `npm test` and is not packaged into the mod.

See [`test/README.md`](test/README.md) for more test notes.

### Developer API

After loading, inspect or drive the mod from the browser console:

```js
window.COTPrngCheat.version        // '1.0.0'
window.COTPrngCheat.maxSteps       // 10000
window.COTPrngCheat.state          // { expanded, passageConsumed, lastRoll, customSteps, lastError, ... }

window.COTPrngCheat.getPrngInfo()
// => { available, enabled, pull, seed, hasPeek, randomAvailable, canConsume }

window.COTPrngCheat.consume(5)
// => { ok: true, error: null, steps: 5, consumed: 5,
//      lastRoll: 0.xxxx, pull: 42, seed: ..., passageConsumed: 5, message: '' }
// on failure: { ok: false, error: 'invalid-steps' | 'prng-disabled' | 'random-failed',
//               reason, steps, consumed, lastRoll, pull, ... , message }

window.COTPrngCheat.shouldShowBar()            // whether the sidebar block should be shown
window.COTPrngCheat.syncSidebar()              // synchronise the sidebar immediately (returns rendered)
window.COTPrngCheat.injectCheatToggle(root?)   // inject the options row into root
window.COTPrngCheat.scan()                     // scan and inject sidebar block + options row
window.COTPrngCheat.init()                     // idempotent initialisation
window.COTPrngCheat.validateSteps(value)       // { ok, steps, error }
window.COTPrngCheat.resetPassage()             // reset the per-passage counter and refresh
window.COTPrngCheat.hasModI18N()               // whether ModI18N is detected
```

`consume` only checks PRNG availability and the step range; whether the controls are visible is governed at the UI layer by the cheats flag and `$optprngcheatbar`.

### Changelog

- **v1.0.0**: initial release. Sidebar PRNG advance block (+1 / +5 / +10 / custom steps, cumulative delta, last roll, `peek` preview), Options → Cheat toggle, live `#checkbox-cheatsenabled` sync, reset on save-scum rollback, bilingual UI, WhoIsHere concatenation protection, unit tests and packaging script.

### License

This project (mod code, styles, documentation and archives) is released under the **MIT + No Capture License (`MITNC-1.1`)** (`LicenseRef-MITNC-1.1`, source-available); see [LICENSE](LICENSE).

> Note: this mod does not include or license the *Course of Temptation* game itself or its assets; the game remains the property of its author. Third-party mods such as `WhoIsHere` and `ModI18N` are not part of this project.
