# CoT PRNG Cheat / CoT PRNG 序列作弊

面向 **Course of Temptation**（SugarCube 2 + ModLoader）的 PRNG 序列消耗作弊 Mod。

开启作弊（Options → Difficulty → Enable Cheats）后，左侧栏会提供一个原生风格的 PRNG 块：
可以 `+1 / +5 / +10` 或自定义 `1 ~ 10000` 步消耗随机序列，查看当前 `pull`、本段落累计消耗、
最近一次骰值与（CoT 定制 PRNG 下的）未来 3 步预览，便于通过 SL（读档 / 后退）改变随机结果。
Options → Cheat 页提供一个开关（`$optprngcheatbar`，默认开启）控制是否显示该块。

## 安装

通过游戏内 Mod 管理器加载 `dist/CoT-PRNG_Cheat-v1.0.0.zip` 并重新载入。

## 开发

```bash
npm ci
npm test
npm run package
```

## 许可证

MIT License，详见 [LICENSE](LICENSE)。

> 完整的功能说明、SL 用法、兼容性、双语界面与开发者接口将在后续文档提交中补齐。
