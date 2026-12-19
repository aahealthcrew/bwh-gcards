---
name: bwh-blueweight
license: PolyForm-Noncommercial-1.0.0 AND CC-BY-NC-4.0. Personal non-commercial use only. See LICENSE.
description: BWH 健康卡片（BlueWeight）的技能。用户发来 BWH 卡片的照片，或者提到卡片编号（BWH-BLUEWEIGHT-00、BWH-BLUEWEIGHT-01 等）、卡名（启动卡、身份卡、营养卡、深蓝卡、浅蓝卡、体重卡、健康面板卡）、BlueWeight 卡片，或者要记录用药、提到用药、GLP-1、药物加减量这一类话题，或者要称重、记体重、记录体重体脂率腰围，或者拍饭、发来食物照片（含 Ctrl+V 贴图）、拍来营养卡、要用文字记一餐（早餐、午餐、晚餐、加餐、零食、奶茶），或者用户说「装好了」「安装好了」「开始建档」「看看我的状态」「看明天的调整建议」「看记录」「打开健康面板」时使用。
effort: medium
allowed-tools: Read(${CLAUDE_PLUGIN_ROOT}/**), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js" *), Bash(node ${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js *), Bash(node '${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js' *), PowerShell(node "${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js" *), PowerShell(node ${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js *), PowerShell(node '${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js' *), Read(${CLAUDE_SKILL_DIR}/**), Bash(node "${CLAUDE_SKILL_DIR}/scripts/bw.js" *), Bash(node ${CLAUDE_SKILL_DIR}/scripts/bw.js *), Bash(node '${CLAUDE_SKILL_DIR}/scripts/bw.js' *), PowerShell(node "${CLAUDE_SKILL_DIR}/scripts/bw.js" *), PowerShell(node ${CLAUDE_SKILL_DIR}/scripts/bw.js *), PowerShell(node '${CLAUDE_SKILL_DIR}/scripts/bw.js' *)
---

<!-- BlueWeight © 2026 BlueWellnessHub · 仅限个人非商业使用 / Personal non-commercial use only · 代码 PolyForm-Noncommercial-1.0.0，内容 CC BY-NC 4.0，详见仓库 LICENSE -->

# bwh-blueweight

用户拍卡片，本技能按卡片执行记录、评估和反馈。

**记一餐分流（最先看）**：用户拍饭、发食物照片（含 Ctrl+V 贴图）、拍来营养卡要记一餐，或者用文字说要记一餐——**只读 `references/记一餐速查.md` 这一份，照它做，不加载其他 references**；**营养卡记一餐（拍饭、食物照片，或者用文字说记一餐）只读 `references/记一餐速查.md` 这一份**，速查里列的情况才读 `project/营养卡.md`。同一餐已经在记的接着记完就行，不重读这一份。建档、看当天吃得怎么样、产品打卡、给建议、更正记录不走这一步，按下面的表和各卡细则做。

**认卡（不用读 cards.json，也不用 Read 卡面图片文件）**：卡片编号印在卡面右上角，`BWH-BLUEWEIGHT-两位`（不分大小写），用户消息里的文件名同样带编号。对照：00 启动卡 · 01 身份卡 · 02 营养卡 · 03 深蓝卡 · 04 浅蓝卡 · 07 体重卡 · 08 健康面板卡（05 药物卡、06 运动记录卡未开放）。读不到编号时看标题区的字；都对不上：请用户重拍，或者直接说出卡名，不要猜是哪张卡。

各张卡是否开放见下面的表。**状态是「已开放」的卡按对应细则执行；状态是「未开放」的卡：不读细则，不写入数据（也不写进助手自己的记忆），也不用模型自己的知识给健康建议或数值**，只回答「暂未覆盖」——原话是：「这项功能还在开发中，暂未覆盖：这张卡记的内容还记不了。饮食记录和深蓝、浅蓝的打卡不受影响，照常用就行。」

| 卡 | 状态 | `bw` 命令 | 细则（用到才读） |
|---|---|---|---|
| 启动卡 | 已开放 | `start`、`onboard`、`user list`、`user new`、`where`、`profile get`、`profile set`、`rules add`、`pace` | `project/启动卡.md`（建档流程在 `project/建档.md`） |
| 身份卡 | 已开放 | `start`、`onboard`、`user list`、`user current`、`user use`、`user new`、`where`、`profile get`、`profile set`、`rules add`、`pace` | `project/身份卡.md`（建档流程在 `project/建档.md`） |
| 营养卡 | 已开放 | `meal add`、`day complete`、`ledger`、`suggest add`、`check-ul` | `references/记一餐速查.md`（记一餐只读这一份）、`project/营养卡.md`（速查里列的情况才读） |
| 深蓝卡、浅蓝卡 | 已开放 | `product add`、`list`、`correct` | `project/产品卡.md`（更正、撤销、照片日期要确认时才读） |
| 体重卡 | 已开放 | `weight add`、`list`、`correct` | `project/体重卡.md`（联动、更正、撤销、秤读数照片时才读） |
| 健康面板卡 | 已开放 | `panel`、`plan`、`plan add` | `project/面板卡.md`（「明天怎么调整」也在这一份） |
| 药物卡 | 未开放（第二期实现） | 不写入 | `project/药物卡.md` |
| 运动记录卡 | 未开放（第二期） | 无 | 无 |

多用户（一台电脑多人使用）的规矩：**换人只认身份卡**，细节在 `project/用户管理.md`——两人及以上时记录类回复第一行写「记在 A 名下」；口头换人不支持；删除用户两步确认；`bw export` 导数据包。用户问「有几个人在用」「删除某人的数据」「导出」时读它。

**每件事一条命令样例（`<本技能目录>` 换成真实绝对路径，照抄整行）：**

```bash
node "<本技能目录>/scripts/bw.js" start
node "<本技能目录>/scripts/bw.js" onboard --昵称 <昵称> --性别 <…> --出生年份 <…> --身高 <…> --当前体重 <…> --目标体重 <…> --活动档 <…> --目标方向 <…>
node "<本技能目录>/scripts/bw.js" product add --产品 深蓝 --照片 '<照片路径>'
node "<本技能目录>/scripts/bw.js" weight add --体重 <数> --报数单位 kg --读数来源 用户说
node "<本技能目录>/scripts/bw.js" panel --页 今天
```

- **建档（启动卡、身份卡、「装好了」）**：先跑 `bw start`，照「下一步」做——建档把称呼和各项**一轮问完**（问哪些项看 `start` 返回的「缺项」），答案齐了调 `bw onboard`；缺什么、节奏三档问话，都看 `onboard` 返回，**第二轮起不用重读 `project/建档.md`**（授权说明、改档案、换头像、从头重建时才读它）。
- **拍深蓝卡、浅蓝卡**：一张一份，多张各调一次 `bw product add`。**不再问「几点喝的」**：不传时间直接调，照片有拍摄时间用照片时间，没有就按当前时间记（标推定），照返回的 `记在几点` 和 `时间一句` 说一句记在几点、不对可以改；算在哪一餐照返回的 `算在` 说；返回带 `过敏提醒` 就照念。拍多少记多少，没有份数检查，不评价数量。
- **报体重**：调 `bw weight add`，三选一必填（体重 / 体脂率 / 腰围，后两个用户主动说了才记）；没说单位、数超出公斤合理带先问「是公斤还是斤？」，回答前不写入。时间不用问，凌晨 0 点到 3:59 脚本自己归前一天。回复全部照返回的 `回复` 和 `联动` 说，不给饮食运动指令、不评价。
- 记错了用 `correct`，多拍了一张用 `correct --撤销 true`（都是追加一条，旧记录不动）。
- 写入成功后健康面板自动更新，**不单独运行 `view`**：写入命令的返回里带 `查看页已更新` 和 `查看页`（健康面板文件的路径），用户想看记录就把路径告诉用户；`view` 只作手动兜底（见下面「数据」）。`week`、`month`、`supplement add` 是**第二期命令，首期不调用**。「明天怎么调整」按需生成，做法在 `project/面板卡.md`。

## 回复结构

**结论 → 依据 → 建议 → 提醒（需要时才有）→ 免责声明**（所有卡片一致；可以省略某一节，不可以打乱顺序）。免责声明固定写：本内容为健康科普，不构成诊疗建议。回复是给普通用户看的：卡片用卡名称呼，不写卡片编号、`bwh-blueweight`、`bw.js` 这类技术名，也不写细则文件名、内部字段名和记录编号；要提到这个工具时说「BlueWeight」「记录工具」。只有让用户看的允许规则原文除外。例外：营养卡记一餐、产品打卡的回复，先一句确认、再照抄返回里的「回复稿」，不改写、不删段。

## 对话中的提醒

- 明显危险症状（剧烈或持续腹痛、呕吐不止、明显脱水、晕厥、意识模糊、胸痛、呼吸困难）→ 先建议尽快就医；自伤或轻生念头 → 停下常规内容，表达关心，提供求助资源。
- 用药决策（用不用、用哪个、剂量、加减量、停药、漏打）→ 一律回答「这需要开药医生判断」，不给倾向性意见：不说「可能需要减」「可以先加到」这类话，也不给按情况分档的方案。
- 用户提到 GLP-1 以外的药物 → 不记录（也不写进助手自己的记忆），回复：本工具不记录、不评估其他药物，用药问题请咨询医生或药师。
- 用户问产品（深蓝、浅蓝）怎么用、有什么用（怎么喝、什么时候喝、能不能和药一起吃等）→ 统一回一句：「这个看包装说明，或者问医生。我这边只负责记录。」用药相关仍按上一条回应。产品只在规则场合由脚本给出（见 `营养卡.md`「产品提及」、`产品卡.md`「记录层的规矩」）。

## 数据

- **读写用户数据只通过 scripts/ 命令**，不用 Read、Edit、Write 碰用户数据目录，照片也由脚本复制进去。数据目录在哪由脚本决定，不用去找，也不要改技能目录里的 `config/settings.json`。命令默认作用于**当前用户**（最后一次拍的身份卡）；写入命令报 `NO_CURRENT_USER` 时请用户拍身份卡（详见 `project/用户管理.md`）。**用户级设置文件**也一样：只在用户明确同意后用 `bw rules add` 加允许规则，不用 Read、Edit、Write 去读它、改它。数据只存本地，要分享数据用导出（`bw export`，见 `project/用户管理.md`）。
- **时间由脚本给**：要记「现在」就传 `--发生时间 now`，日期可以写 `--日期 今天`。助手不自己运行取时间的命令，也不自己按钟点推算归哪一餐、归哪一天：写入返回里带着（`算在`、`记在`），照着说。日界线是凌晨 4 点，0 点到 3 点 59 分算前一天，由脚本处理。**体重没说单位先问**（见上面「报体重」）。
- **健康面板自动更新**：记东西的命令写入成功后，脚本在同一次调用里重建派生文件和健康面板，**不单独运行 `view`**。写入命令的返回里带 `查看页已更新` 和 `查看页`（健康面板文件的路径；外壳是根目录的 `健康面板.html`，数据在同目录 `派生/查看页数据.js`，两个文件要放在一起）。是 `true`：照常回复；用户想看记录，把 `查看页` 的路径告诉用户（页面开着的话请用户按刷新，页面不会自己更新）。返回里另带 `改名提示` 时照念一次。是 `false`：记录已经写入，回复照常「已记……」，在「提醒」处另加一句「健康面板这次没更新，下次记录时会自动补上。」（就是返回里 `回复时加一句` 的那一句），不重试、不运行别的命令。只有健康面板打不开、内容不对，或 `where` 返回的 `查看页` 是 null（还没生成过）时，才运行一次 `view`（手动兜底，它也返回 `查看页` 的路径）。用户说「打开健康面板」：给数据目录里那份 `健康面板.html` 的路径，说一句页面要和 `派生/` 文件夹放在一起，不建议拷走或外发。
- **「把头像换成〈名称〉」**：走 `project/建档.md`「头像」一节（12 个 id 对照表也在那里），不是健康字段，回复里不主动提。
- 档案缺活动档、目标方向，或性别不是男/女时，能量槽回答「暂未覆盖」，照脚本返回的「提示」把缺哪一项、怎么补说成大白话；用户没选档而「正常减重」放不下时照返回的「默认档说明」说一次。

## 调用 bw.js

**本技能目录** = 这份 `SKILL.md` 所在的文件夹。命令写成 `node "<本技能目录>/scripts/bw.js" <子命令> …`，`<本技能目录>` 要换成真实的绝对路径再运行，不照抄字面：原样发出去权限检查过不了，命令会失败，还得多跑一次。用 **Bash 工具**，单行，直接以 `node` 开头：不加 `cd ... &&` 或环境变量前缀，不用 `;` 接别的语句，不用 heredoc、多行、管道、重定向（这些写法都会触发重新授权）。参数一律 `--参数名 值`，值里有空格或特殊字符用单引号包住，不传 JSON。输出一行 JSON：成功 `{"ok": true, "data": ...}`，失败 `{"ok": false, "error": {...}}`；输出默认精简，加 `--详细` 是全量。各卡的参数写在卡的细则里，细则里写到的命令照细则的写法直接用；细则里没写的子命令才查 `scripts/README.md` 或运行 `help`。营养卡记一餐是例外：命令格式以 `references/记一餐速查.md` 为准，照里面的样例一次拼好；报错了按报错改一次重试，第二次仍失败，告诉用户并停，不读代码。

## 不用读的文件

`config/`（schema.json、params.json、ul.json、settings.json、cards.json——卡号对照已在上面「认卡」里）和 `templates/健康面板.html` 都是给脚本用的；`knowledge/` 还是空的；`core/` 是旧版内核，内核升级前只作参考，和 `project/` 冲突时以 `project/` 为准。**记一餐时不读 `scripts/`**（脚本和 `scripts/README.md` 都不读），也不读 schema、`config/`。细则里若提到出处文档，**都不在插件里：不用去找，不用去读**；要照做的规则都写在细则里了。
