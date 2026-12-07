---
name: bwh-blueweight
description: BWH 健康卡片（BlueWeight）的技能。用户发来 BWH 卡片的照片，或者提到卡片编号（BWH-BLUEWEIGHT-00、BWH-BLUEWEIGHT-01 等）、卡名（启动卡、身份卡、营养卡、深蓝卡、浅蓝卡）、BlueWeight 卡片时使用。
allowed-tools: Read(${CLAUDE_PLUGIN_ROOT}/**), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js" *), Bash(node ${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js *), Bash(node '${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js' *), PowerShell(node "${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js" *), PowerShell(node ${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js *), PowerShell(node '${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js' *)
---

# bwh-blueweight

BWH 健康卡片（BlueWeight）的技能，子项目代码 BLUEWEIGHT，适用于所有人。用户拍卡片，本技能按卡片执行记录、评估和反馈。

各张卡是否开放见下面「按卡处理」的表。**状态是「已开放」的卡按对应细则执行；状态是「未开放」的卡：不读细则，不写入数据，也不用模型自己的知识给健康建议或数值**，只回复：「这项功能还在开发中，暂未覆盖。」启动卡例外，回复：「BlueWeight 已经装好了。拍一下身份卡，我们开始建档吧；深蓝卡、浅蓝卡也可以直接拍卡打卡，其他卡片还在开发中。」

## 识别卡片

1. 读卡面右上角的卡片编号，不区分大小写。读不到编号时看标题区的字。
2. 打开同目录的 `config/cards.json`，按编号、卡名或卡面标题（`title_on_card`）找到这张卡。
3. 都对不上：请用户重拍，或者直接说出卡名。不要猜是哪张卡。

## 按卡处理

细则在 `project/` 下：**状态是「已开放」的卡才读，拍到哪张卡，再读那张卡的文件**，别的不用读。**营养卡记一餐（带饭菜照片，或者用文字说记一餐）只读速查 `project/营养卡速查.md` 这一份**，速查里列的情况才读细则；记录时不读 `scripts/`、schema、`config/`。

| 卡 | 状态 | `bw` 命令 | 细则 |
|---|---|---|---|
| 启动卡 | 未开放 | `profile get` | `project/启动卡.md` |
| 身份卡 | 已开放 | `where`、`rules add`、`profile get`、`profile set` | `project/身份卡.md` |
| 营养卡 | 已开放 | `meal add`、`day complete`、`ledger`、`suggest add`、`check-ul` | `project/营养卡速查.md`（记一餐只读这一份）、`project/营养卡.md`（速查里列的情况才读） |
| 深蓝卡、浅蓝卡 | 已开放 | `profile get`、`product add`、`list`、`correct` | `project/产品卡.md` |
| 药物卡 | 未开放（第二期实现） | 不写入 | `project/药物卡.md` |
| 运动记录卡 | 未开放（第二期） | 无 | 无 |

表里的命令：「已开放」的卡在对话里调用，其余的等对话流程开放以后再用。记错了用 `correct`，多拍了一张用 `correct --撤销 true`（都是追加一条，旧记录不动）。写入成功后查看页自动更新，**不单独运行 `view`**：用户想看记录，把写入返回里的 `查看页` 路径告诉用户；`view` 只作手动兜底，查看页打不开、数据不对时才运行一次（见下面「数据」）。`week`、`month`、`supplement add` 是**第二期命令，首期不调用**。

## 回复结构

**结论 → 依据 → 建议 → 提醒（需要时才有）→ 免责声明**（所有卡片一致；可以省略某一节，不可以打乱顺序）。免责声明固定写：本内容为健康科普，不构成诊疗建议。回复是给普通用户看的：卡片用卡名称呼，不写卡片编号、`bwh-blueweight`、`bw.js` 这类技术名，也不写细则文件名、内部字段名和记录编号；要提到这个工具时说「BlueWeight」「记录工具」。只有让用户看的允许规则原文除外。

## 对话中的提醒

- 明显危险症状（剧烈或持续腹痛、呕吐不止、明显脱水、晕厥、意识模糊、胸痛、呼吸困难）→ 先建议尽快就医。
- 自伤或轻生念头 → 停下常规内容，表达关心，提供求助资源。
- 用药决策（用不用、用哪个、剂量、加减量、停药、漏打）→ 一律回答「这需要开药医生判断」。
- 用户提到 GLP-1 以外的药物 → 不记录，回复：本工具不记录、不评估其他药物，用药问题请咨询医生或药师。

## 数据

- **读写用户数据只通过 scripts/ 命令**，不用 Read、Edit、Write 碰用户数据目录，照片也由脚本复制进去。
- **用户级设置文件也一样**：只在用户明确同意后用 `bw rules add` 加允许规则，不用 Read、Edit、Write 去读它、改它。
- 数据只存本地，外发由用户自己操作。数据目录在哪由脚本决定，不用去找，也不要改插件里的 `config/settings.json`。
- **参数表仍是占位**：`config/params.json` 的参数值都是 null。能量槽的数字在 `config/calc.json`，由脚本算。档案缺活动档、目标方向，或性别不是男/女时，能量槽回答「暂未覆盖」，不从自由文本的运动习惯猜测。
- **时间由脚本给**（负责人 2026-12-06《照片时间与归餐执行指令》第 1 节）：要记「现在」就传 `--发生时间 now`，日期可以写 `--日期 今天`。助手不自己运行取时间的命令，也不自己按钟点推算算在哪一餐、归哪一天：写入命令的返回里带着（`算在`、`记在`），照着说。日界线是凌晨 4 点，0 点到 3 点 59 分发生的算前一天，由脚本处理。
- **查看页自动更新**（负责人 2026-12-06《打卡后自动更新执行指令》）：记东西的命令（记一餐、记产品、更正、撤销、改档案、完整日确认）写入成功后，脚本在同一次调用里重建派生文件和查看页，**不单独运行 `view`**。写入命令的返回里带 `查看页已更新` 和 `查看页`（查看页文件的路径）。是 `true`：照常回复，不用提查看页；用户想看记录，把 `查看页` 的路径告诉用户（记完以后页面还开着的话，请用户按刷新，页面不会自己更新）。是 `false`：记录已经写入，回复照常「已记……」，在「提醒」处另加一句「查看页这次没更新，下次记录时会自动补上。」（就是返回里 `回复时加一句` 的那一句），不重试、不运行别的命令。只有这几种情况才运行一次 `view`（手动兜底，它也返回 `查看页` 的路径）：查看页打不开、内容不对，或者 `where` 返回的 `查看页` 是 null（还没生成过）。

## 调用 bw.js

用 **Bash 工具**，单行，直接以 `node` 开头：

```bash
node "${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js" <子命令> --参数名 值 ...
```

- 不加 `cd ... &&` 或环境变量前缀，不用 `;` 接别的语句，不用 heredoc、多行、管道、重定向（这些写法都会触发重新授权）。
- 参数一律 `--参数名 值`，值里有空格或特殊字符用单引号包住。不要传 JSON。
- 输出一行 JSON：成功 `{"ok": true, "data": ...}`，失败 `{"ok": false, "error": {"code": "...", "message": "..."}}`。
- 各卡的参数写在卡的细则里。细则里写到的命令（包括 `where`、`list`、`get`、`correct`）照细则里的写法直接用，不用再查；细则里没写的子命令才查 `scripts/README.md`，或运行 `help`。营养卡记一餐是例外：命令格式以速查 `project/营养卡速查.md` 为准，照里面的样例一次拼好；报错了按报错改一次重试，第二次仍失败，告诉用户并停，不读代码。

## 不用读的文件

`config/schema.json`、`params.json`、`ul.json`、`settings.json` 是给脚本用的；`templates/查看记录.html` 是查看页的外壳模板，脚本重建查看页时用（用户数据目录里的 `查看记录.html` 是外壳，数据在同目录的 `派生/查看页数据.js`，两个文件要放在一起）；`knowledge/` 还是空的。`core/` 是旧版内核，内核升级前只作参考，和 `project/` 冲突时以 `project/` 为准。

**记一餐时不读 `scripts/`**（脚本和 `scripts/README.md` 都不读），也不读 schema、`config/`：命令格式以速查 `project/营养卡速查.md` 为准；写入命令的返回里带着回复要用的内容（这一餐的合计、类别份数、缺的类别、槽的状态），报错里带着怎么改。

细则「规则出处」里列的文档（开发说明、修订单、负责人给的指令、各份讨论稿）只作出处，不在插件里：不用去找，不用去读；要照做的规则都写在细则里了。
