---
name: bwh-blueweight
description: BWH 健康卡片（BlueWeight）的技能。用户发来 BWH 卡片的照片，或者提到卡片编号（BWH-BLUEWEIGHT-00、BWH-BLUEWEIGHT-01 等）、卡名（启动卡、身份卡、营养卡、深蓝卡、浅蓝卡）、BlueWeight 卡片时使用。
allowed-tools: Read(${CLAUDE_PLUGIN_ROOT}/**), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js" *), Bash(node ${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js *), Bash(node '${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js' *), PowerShell(node "${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js" *), PowerShell(node ${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js *), PowerShell(node '${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js' *)
---

# bwh-blueweight

BWH 健康卡片（BlueWeight）的技能，子项目代码 BLUEWEIGHT，适用于所有人。用户拍卡片，本技能按卡片执行记录、评估和反馈。

## 开发状态

本技能按《BlueWeight 首期开发说明》第 13.1 节分 8 步开发（另有 1a 卡面样图，不涉及本技能），**目前完成第 1 步（仓库与安装）和第 2 步（数据层）**。

- 已经可用：识别卡片（下一节）、数据层脚本（`scripts/bw.js`，见「数据层调用」一节）。
- 还没有开发：启动卡的档案判断和版本比较、身份卡建档对话、营养卡、深蓝卡、浅蓝卡、药物卡的对话流程。
- 遇到还没有开发的卡片流程，一律回答：「这项功能还在开发中，暂未覆盖。」不写入任何用户数据，也不用模型自己的知识给健康建议或数值。

## 第一步：识别卡片

1. 读卡面右上角的卡片编号，不区分大小写。读不到编号时看标题区的字。
2. 打开同目录的 `config/cards.json`，按编号、卡名或卡面标题（`title_on_card`）找到这张卡。
3. 都对不上：请用户重拍，或者直接说出卡名。不要猜是哪张卡。

## 通用规则

- **回复结构**（所有卡片一致；可以省略某一节，不可以打乱顺序）：结论 → 依据 → 建议 → 提醒（需要时才有）→ 免责声明。免责声明固定写：本内容为健康科普，不构成诊疗建议。
- **数据只存本地**，任何外发都由用户自己操作。**读写用户数据只通过 scripts/ 命令**，不用 Read、Edit、Write 碰用户数据目录，照片也由脚本复制进去。数据目录默认在用户主目录下的 `BWH健康记录/`，定位顺序由 `scripts/lib/datadir.js` 决定（见 `config/README.md`），不要改插件里的 `config/settings.json`。
- **参数一律是占位**：本技能现在不含任何健康数值。轮到用参数的地方，回答「暂未覆盖」。

## 数据层调用

所有对用户数据的读写、计算、查看页生成和校验，一律走统一入口脚本：

```bash
node "${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js" <子命令> [参数]
```

调用约定（基于 Windows + Claude Code 实测）：

1. 固定用 **Bash 工具**执行，写成**单行命令**且直接以 `node` 开头——不要在前面加 `cd ... &&` 或环境变量赋值，不要在后面用 `;` 拼别的语句，不要用 heredoc（`<<EOF`）、多行命令、管道或重定向（这些写法都会触发重新授权）。
2. 参数一律写成 `--参数名 值`，值里有空格或特殊字符时用单引号包住；不要在命令行里传 JSON。
3. 每条命令输出一行 JSON：成功 `{"ok": true, "data": ...}`，失败 `{"ok": false, "error": {"code": "...", "message": "..."}}`（退出码 0 / 非 0）。
4. 全部子命令和参数见同目录的 `scripts/README.md`（或运行 `help` 子命令）。
5. 数据目录在 `data/` 下只追加、不改写旧行；写入前由脚本按 `config/schema.json` 校验，不符合即拒绝写入。

## 启动卡

本技能在运行，说明 bwh-blueweight 已经安装。下表是开发说明 5.2 节为「已安装」定的三种回应：

| 情况 | 回应 |
|---|---|
| 没有档案 | 直接引导拍身份卡 |
| 有档案 | 用昵称打招呼，简单说一句今天可以拍哪些卡 |
| 版本比卡面旧 | 提示可以更新 |

启动卡的对话与建档流程在第 3 步开发。在那之前，拍到启动卡统一回复：

> bwh-blueweight 已经安装。建档功能还在开发中，暂未覆盖。

## 文件读取指引

技能的文件都在本文件所在目录下，按需读取：

| 路径 | 内容 | 状态 |
|---|---|---|
| `config/cards.json` | 卡片编号、卡名、卡面标题；整盒卡统一编号 `BWH-BLUEWEIGHT-00～06` | 可用 |
| `config/settings.json` | 数据目录的默认值（不要改） | 可用 |
| `config/schema.json` | 原始记录的字段、类型和枚举，写入前校验依据 | 可用 |
| `config/params.json` | 占位健康参数（值全为 `null`） | 可用（全占位） |
| `config/ul.json` | UL 营养素清单（值全为 `null`，列明 5 项未制定 UL） | 可用（全占位） |
| `core/` | 内核规范拷贝和 `VERSION` | 空，等内核修订后放入 |
| `project/` | 子项目说明、卡片规则、评估与推荐规则 | 待开发 |
| `knowledge/` | 知识条目包和 `MANIFEST.md` | 空，等知识条目审核后放入 |
| `templates/查看记录.html` | 离线查看页模板，由 `scripts/bw.js view` 嵌入数据生成查看页 | 可用 |
| `scripts/bw.js`、`scripts/lib/` | 数据层读写、当日账本、UL 核对、周报/月报、查看页生成与校验脚本（用法见 `scripts/README.md`） | 可用 |
