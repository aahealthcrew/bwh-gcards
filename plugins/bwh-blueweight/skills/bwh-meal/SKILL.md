---
name: bwh-meal
description: BlueWeight 记一餐专用的技能。用户发来饭菜、饮品照片（含 Ctrl+V 贴图），或者要用文字记一餐、记录吃过喝过的东西（早餐、午餐、晚餐、加餐、零食、奶茶），或者拍来营养卡要记一餐时使用。建档、看当天吃得怎么样、产品打卡、给建议、更正记录这些事不归这个技能，用 bwh-blueweight 主技能。
effort: medium
allowed-tools: Read(${CLAUDE_PLUGIN_ROOT}/**), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js" *), Bash(node ${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js *), Bash(node '${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js' *), PowerShell(node "${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js" *), PowerShell(node ${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js *), PowerShell(node '${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js' *)
---

# bwh-meal（记一餐）

记一餐只读速查 `${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/project/营养卡速查.md`，照它做。速查里写的 `project/…` 都在 `${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/` 下面（比如速查说的细则就是 `${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/project/营养卡.md`，只在速查列的情况才读）。

- 本技能的推理强度是 medium（负责人 2026-12-07《记一餐提速执行指令》第 1 节）：照速查 4 步一遍做完就写入，不因为觉得「想得不够」把强度调回去，也不重复推理、不重读已经读过的文件。
- 命令用 Bash 工具运行：单行、直接以 `node` 开头；写法以速查为准，不读 `scripts/` 的代码。速查样例里的 `${CLAUDE_PLUGIN_ROOT}` 是占位：换成这份正文里显示的真实插件路径（`skills/` 前面的那一段）再跑，不照抄字面，原样发出去权限检查过不了。
- 回复是给普通用户看的：不出现技能名、脚本、参数名、文件名这些技术名。
