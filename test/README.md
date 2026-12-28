# 测试说明

本目录仅用于开发期自测，不会被打包进 Mod 压缩包（`boot.json` 的 `additionFile` 中不包含 `test/`）。

## 单元测试（jsdom）

需要 Node.js `22.22.2+`、`24.15+` 或 `26+`（jsdom 31 的 engines 要求），以及 `jsdom`、`jQuery`（3.x）。

在项目根目录安装依赖并运行：

```bash
npm ci
npm test
```

也可以复用其它目录里已经安装好的依赖，避免重复下载：

```bash
COT_TEST_DEPS=/path/to/node_modules npm test
# 例如：
COT_TEST_DEPS=/home/xlwz/Games/CoT/mods/CoT-PregnancyCheat/node_modules npm test
```

`test/run-tests.mjs` 会优先从 `COT_TEST_DEPS` 指定的目录 `require('jsdom')` 与 `require('jquery')`；未设置时从本仓库的 `node_modules` 解析。

当前测试共 **331** 项断言（`ALL PASSED (331 checks)`）。

## 覆盖内容

1. **防御性前置分号 / 拼接兼容**
   - 检查源文件没有 BOM、首个可执行 token 为 `;(function () {`、包含 `'use strict';`、以 `})();` 结尾；
   - 将「末尾漏分号的 WhoIsHere 形态脚本」与 `src/prng-cheat.js` 拼接后在同一上下文中执行，确认两者都能正常工作；
   - 前一条语句为无分号 IIFE 调用表达式的 ASI 陷阱用例；
   - 脚本重复执行时的幂等保护（不重复监听、不重复注入、不重复消耗）；
   - 完全没有 SugarCube 全局对象（无 `State` / `V` / jQuery）时的安全加载。

2. **核心 PRNG 消耗**
   - 使用与 CoT 一致的 PRNG 算法（`pull`、`seed`、`limiter`、`factor`、`primes`）模拟 `State.prng`；
   - 验证 `consume(n)` 的返回对象、最后一个骰值、`pull` 前进量、`State.random()` 调用次数、`passageConsumed`、DOM 更新；
   - 验证 `1`、`5`、`10`、字符串步数、`10000` 边界；字符串种子。

3. **步数校验**
   - `0`、负数、小数、`10001`、空字符串、纯空格、科学计数法、十六进制、`null`、`undefined`、`NaN`、`Infinity`、布尔值、对象、数组、带空格数字等；
   - 非法输入必须返回 `invalid-steps` 且不调用 `State.random()`、不改变 `pull` 与 `passageConsumed`。

4. **peek 预览与降级**
   - 有 `State.prng.peek` 时显示 `下 3 步`，展示 3 个 4 位小数；连续刷新不改变 `pull` 与 `State.random()` 调用次数；
   - 无 `peek`（标准 SugarCube 2）时预览行隐藏但仍可消耗；
   - `peek` 抛错时安全隐藏预览，不影响消耗与错误状态。

5. **PRNG 不可用**
   - `State.prng.isEnabled()` 为 false；`State.prng` 完全缺失；
   - 全部按钮与输入框 `disabled`、显示 `PRNG 未启用` / `PRNG disabled`、`consume` 返回 `prng-disabled`、不调用 `State.random()`；
   - 重新启用后 `syncSidebar()` 恢复按钮与提示；
   - `State.random()` 抛错时返回 `random-failed` 且不错误推进累计消耗。

6. **SL 与历史同步**
   - 消耗后模拟游戏恢复旧 `pull` 并触发 `:historyupdate`：`passageConsumed` 清零、`(+N)` 隐藏、`#<pull>` 与预览恢复旧值、不额外消耗随机数；
   - `:passagedisplay` 不重置累计；`:passageend` 重置累计但不改变 `pull`；
   - 段落内链接消耗随机数后，点击触发柔和刷新并更新 `#<pull>`；
   - `:dialogclosed` 与 `resetPassage()`。

7. **侧边栏注入**
   - 挂载于 `#story-caption .storymenu-button-container` 末尾，紧邻 Help / Save 块，同时具有 `storymenu-button-block` 与 `cot-prngcheat-block` 类；
   - 顶栏、徽章、pull、delta、抽屉、输入框属性（`type=number`、`min=1`、`max=10000`、`step=1`、默认 `25`）、5 个按钮与 tooltip；
   - 重复 `syncSidebar()` / `init()` / `scan()` 幂等且复用同一块、不产生额外随机消耗；
   - `#story-caption` 重渲染后由 `MutationObserver` 重新注入；
   - 无容器时安全不渲染，容器稍后出现时由 `#ui-bar-body` 观察器补挂；
   - `#ui-dialog` 重渲染后自动重新注入 Options 开关行且不重复。

8. **自定义抽屉**
   - 展开/收起、`S.expanded`、`aria-expanded`、`+N ▾` / `+N ▴`、高亮激活态；
   - 自定义输入、`input` 事件记录、`Roll` 点击、回车提交、Escape 收起；
   - 非法输入内联提示、输入框标红、`S.lastError`，以及重新输入/成功后清除错误；
   - `<input type="number">` 的 `validity.badInput`（例如浏览器中键入 `1e+`）归类为“非整数”提示而不是“空值”；
   - 展开状态与输入值在段落事件、侧边栏重渲染后保持。

9. **作弊开关与选项开关**
   - 模拟游戏原生处理器在 `#checkbox-cheatsenabled` 的 `input` 时更新 `V.cheatsenabled`，验证本 Mod 的 `document` 委托监听在之后立即显示/移除侧边栏块；
   - `change` 事件路径；初始关闭作弊时；直接从状态调用 `syncSidebar()`；
   - Options 行插入位置（紧跟 `Cheat Toggles` 行、同一 `tbody`）、标签与文案；
   - 默认开启（变量未设置）；取消/勾选时 `State.setVar('$optprngcheatbar', checked)` 写回并立即隐藏/显示侧边栏块；
   - 初始 `$optprngcheatbar=false`；中文「作弊开关」锚点；幂等注入与重渲染后重注入。

10. **双语**
    - 未加载 ModI18N 时为英文（徽章 `Cheat`、`PRNG disabled`、`Pull` / `Seed` / `Last roll` / `Next 3`、`Roll`、英文错误提示），且不含中文；
    - `window.modI18N`、ModLoader `getModByNameOne('ModI18N')`、`getModZip('ModI18N')` 三条检测路径均显示中文（徽章 `作弊`、`PRNG 未启用`、`步数` / `种子` / `上次结果` / `下 3 步`、`消耗`、中文错误提示、中文 Options 文案）。

11. **安全与样式隔离**
    - 恶意种子字符串（`<img ... onerror=...>`）不会生成元素或执行脚本，文本显示、截断与 `title` 都安全；
    - CSS 中无 `position: fixed`；所有选择器类名、自定义属性和动画名均带 `cot-prngcheat-` 前缀；不使用 ID 选择器；支持 `prefers-reduced-motion`；`.cot-prngcheat-error` 显式 `text-align: left`。

12. **移动端触控与 Android 键盘**
    - 自定义输入框具备 `inputmode="numeric"`、`enterkeyhint="done"`、`pattern="[0-9]*"`（保留原有 `type=number` 手动校验）；
    - 顶栏与按钮具备 `touch-action: manipulation`、`user-select: none`、`-webkit-user-select: none`、`-webkit-tap-highlight-color: rgba(217, 131, 176, 0.22)`；Options 开关标签具备 `touch-action: manipulation`；输入框与信息区不禁用文本选择/输入；
    - `@media (pointer: coarse), (max-width: 700px)` 下按钮与输入框的最小高度为 `2.35em` / `max(2.35em, 36px)`，按钮内容垂直居中且保持 4 列网格；侧边栏块增加 `margin-bottom: 2.4em` 底部留白，避免被左下角 Mod 管理器遮住；这些规则仅在触控/窄屏媒体查询中生效，桌面端不受影响。

13. **元数据**
    - `boot.json` 的 `name`、`nickName`、`version`、`styleFileList`、`scriptFileList`、空的 `tweeFileList` / `imgFileList`、`additionFile`；
    - `package.json` 脚本与 devDependencies；`LICENSE`；`.gitignore`；打包脚本输出名称与 `--expect-version`。

## 真实游戏集成检查（可选，独立脚本）

`npm test` 只运行 jsdom 单元测试（331 项断言），不启动浏览器。

`test/real-game-check.mjs` 是单独运行的真实游戏冒烟检查：使用无头 Chromium + CDP 加载 CoT 的 ModLoader 页面，在页面导航前把 `dist/CoT-PRNG_Cheat-v<version>.zip` 追加进 `window.modDataValueZipList`，让 ModLoader 真实加载本 Mod，再通过真实 DOM 交互验证 26 项：

- Mod 被真实 ModLoader 加载，`window.COTPrngCheat` 可用，真实 `State.prng.isEnabled()` 为 true 且提供 `peek`；
- 默认未开启作弊时不渲染侧边栏块；在真实 Options → Difficulty 点击 `#checkbox-cheatsenabled` 后，块立即出现在原生菜单内、按钮可用；
- 真实 Options → Cheat 页自动注入 `PRNG Control` 行，紧跟 `Cheat Toggles` 且同一父级；取消/勾选写回 `$optprngcheatbar` 并立即隐藏/恢复侧边栏块；
- 真实点击 `+5`：真实 `State.prng.pull` 前进 5，末位骰值与真实 `State.prng.peek` 预测一致，DOM 的 `#pull`、`(+N)`、末位骰值与 `Next 3` 预览同步更新；
- 真实展开抽屉、自定义 `7` 步回车提交、非法值 `10001` 被拒绝并显示内联提示；
- 真实 `SugarCube.Engine.play` 触发 `:passageend` / `:historyupdate` 后 `passageConsumed` 重置为 0，侧边栏块在 StoryCaption 重渲染后仍存在且不重复；
- 真实取消 Enable Cheats 后侧边栏块立即移除、Cheat 标签消失；页面无未捕获异常、无与本 Mod 相关的控制台错误。

运行方式（需要本机有 Chromium、游戏 HTML，并先构建压缩包）：

```bash
npm run package
node test/real-game-check.mjs

# 按需指定路径、端口与截图输出目录：
COT_GAME_DIR=/path/to/CoT COT_GAME_FILE=CourseOfTemptation-ModLoader-v0.8.5e-2.101.1.html COT_ZIP=/path/to/CoT-PRNG_Cheat-v1.0.0.zip CHROMIUM=/usr/bin/chromium COT_CHECK_PORT=8877 COT_CDP_PORT=9333 COT_CHECK_SCREENSHOT_DIR=/tmp/cot-prng-shots node test/real-game-check.mjs
```

默认约定：

- 游戏目录：`COT_GAME_DIR`；未设置时为仓库上两级目录（本仓库位于 `<CoT>/mods/CoT-PRNG_Cheat`），并自动查找其中最新的 `CourseOfTemptation-ModLoader-*.html`；
- 压缩包：`COT_ZIP`；未设置时为 `dist/CoT-PRNG_Cheat-v<boot.json version>.zip`；
- 浏览器命令：`CHROMIUM`；默认 `chromium`；
- 截图：设置 `COT_CHECK_SCREENSHOT_DIR` 后保存 `collapsed.png`（折叠态）与 `expanded-error.png`（展开 + 非法输入提示态）；
- 本脚本使用真实游戏的临时浏览器配置（`os.tmpdir()` 下独立目录），不会读写玩家存档。

开发时在 Chromium + `CourseOfTemptation-ModLoader-v0.8.5e-2.101.1.html` 上的实际运行结果为 `ALL PASSED (26 checks)`。该脚本依赖真实游戏与浏览器，不包含在 `npm test` 中，也不会打包进 Mod（`boot.json` 未列出 `test/`）。

此外，开发时还同时加载 `ModI18N-0.8.5e-chs-1.0.0.mod.zip` 做了中文场景的真实游戏冒烟（未脚本化）：`window.modI18N` 存在且 `window.COTPrngCheat.hasModI18N()` 为 `true`；侧边栏徽章显示「作弊」、按钮显示「消耗」、信息区标签为「步数 / 种子 / 上次结果 / 下 3 步」；真实 Options 出现「作弊」标签页，其 Cheat 页注入「PRNG 序列」行并识别「作弊开关」锚点，行文案与说明均为中文；页面无未捕获异常。
