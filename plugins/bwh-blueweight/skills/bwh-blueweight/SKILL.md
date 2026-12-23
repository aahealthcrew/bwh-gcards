---
name: bwh-blueweight
license: PolyForm-Noncommercial-1.0.0 AND CC-BY-NC-4.0. Personal non-commercial use only. See LICENSE.
description: BWH 健康卡片 BlueWeight 技能。发来 BWH 卡片的照片、拍卡记录，提到卡片编号（BWH-BLUEWEIGHT-00）、卡名（启动卡、身份卡、营养卡、深蓝卡、浅蓝卡、体重卡、健康面板卡、运动卡），要记录用药、提到用药、GLP-1、药物加减量，要称重、记体重体脂率腰围，拍饭、发食物照片（含贴图）、拍来营养卡、要用文字记一餐（早餐等三餐、加餐、零食、奶茶），说「装好了」「开始建档」「看看我的状态」「看明天的调整建议」「看记录」「打开健康面板」，拍来运动卡、发运动记录文字或运动截图，说「做力量测试」「活动档先不变」「这周练得怎么样」，拍来知识卡、想学减重知识、说「讲个知识点」「再来一个」「讲讲蛋白相关的」「我学了多少」时使用。
effort: medium
allowed-tools: Read(${CLAUDE_PLUGIN_ROOT}/**), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js" *), Bash(node "${CLAUDE_PLUGIN_ROOT}\skills\bwh-blueweight\scripts\bw.js" *), Bash(node ${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js *), Bash(node ${CLAUDE_PLUGIN_ROOT}\skills\bwh-blueweight\scripts\bw.js *), Bash(node '${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js' *), Bash(node '${CLAUDE_PLUGIN_ROOT}\skills\bwh-blueweight\scripts\bw.js' *), PowerShell(node "${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js" *), PowerShell(node "${CLAUDE_PLUGIN_ROOT}\skills\bwh-blueweight\scripts\bw.js" *), PowerShell(node ${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js *), PowerShell(node ${CLAUDE_PLUGIN_ROOT}\skills\bwh-blueweight\scripts\bw.js *), PowerShell(node '${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js' *), PowerShell(node '${CLAUDE_PLUGIN_ROOT}\skills\bwh-blueweight\scripts\bw.js' *), Read(${CLAUDE_SKILL_DIR}/**), Bash(node "${CLAUDE_SKILL_DIR}/scripts/bw.js" *), Bash(node "${CLAUDE_SKILL_DIR}\scripts\bw.js" *), Bash(node ${CLAUDE_SKILL_DIR}/scripts/bw.js *), Bash(node ${CLAUDE_SKILL_DIR}\scripts\bw.js *), Bash(node '${CLAUDE_SKILL_DIR}/scripts/bw.js' *), Bash(node '${CLAUDE_SKILL_DIR}\scripts\bw.js' *), PowerShell(node "${CLAUDE_SKILL_DIR}/scripts/bw.js" *), PowerShell(node "${CLAUDE_SKILL_DIR}\scripts\bw.js" *), PowerShell(node ${CLAUDE_SKILL_DIR}/scripts/bw.js *), PowerShell(node ${CLAUDE_SKILL_DIR}\scripts\bw.js *), PowerShell(node '${CLAUDE_SKILL_DIR}/scripts/bw.js' *), PowerShell(node '${CLAUDE_SKILL_DIR}\scripts\bw.js' *)
---

<!-- BlueWeight © 2026 BlueWellnessHub · 仅限个人非商业使用 / Personal non-commercial use only · 代码 PolyForm-Noncommercial-1.0.0，内容 CC BY-NC 4.0，详见仓库 LICENSE -->

# bwh-blueweight

用户拍卡片，本技能按卡片执行记录、评估和反馈。

**记一餐分流（最先看）**：拍饭、发食物照片（含 Ctrl+V 贴图）、拍来营养卡记一餐、文字记一餐——只读 `references/记一餐速查.md` 这一份，照它做，不加载其他 references（识别用填空表：每样食物一行，时间、餐次、合计都由脚本定；速查里列的情况才读 `project/营养卡.md`），已在记的接着记完。**建档、看当天吃得怎么样、产品打卡、给建议、更正记录不走这一步**，按下面的表做。

**认卡（不读 cards.json、不 Read 卡面图）**：编号 `BWH-BLUEWEIGHT-两位` 印在卡面右上角（不分大小写，文件名同）。对照：00 启动卡 · 01 身份卡 · 02 营养卡 · 03 深蓝卡 · 04 浅蓝卡 · 06 运动卡 · 07 体重卡 · 08 健康面板卡 · 09 知识卡（05 药物卡未开放）。读不到编号看标题区的字；对不上请用户重拍或直接说卡名，不要猜。

表里标「未开放」的卡：不读细则，**不写入数据（也不写进助手自己的记忆）**，也不用模型自己的知识给健康建议或数值，只回答「暂未覆盖」——原话：「这项功能还在开发中，暂未覆盖：这张卡记的内容还记不了。饮食记录和深蓝、浅蓝的打卡不受影响，照常用就行。」

| 卡 | 状态 | `bw` 命令 | 细则（用到才读） |
|---|---|---|---|
| 启动卡 | 已开放 | `start`、`onboard`、`user new`、`where`、`rules add`、`pace` | `project/启动卡.md`（建档在 `project/建档.md`） |
| 身份卡 | 已开放 | `user list`、`user use`、`user new`、`profile set`、`rules add`、`pace` | `project/身份卡.md` |
| 营养卡 | 已开放 | `meal add`、`day complete`、`ledger`、`suggest add`、`check-ul` | `references/记一餐速查.md`（记一餐只读这一份）、`project/营养卡.md`（速查里列的情况才读） |
| 深蓝卡、浅蓝卡 | 已开放 | `product add`、`list`、`correct` | `project/产品卡.md`（更正、撤销时才读） |
| 体重卡 | 已开放 | `weight add`、`list`、`correct` | `project/体重卡.md`（联动、更正、撤销时才读） |
| 健康面板卡 | 已开放 | `panel`、`plan`、`plan add` | `project/面板卡.md`（「明天怎么调整」、面板没更新、手动兜底也在这一份） |
| 药物卡 | 未开放（第二期实现） | 不写入 | `project/药物卡.md` |
| 运动卡 | 已开放 | `exercise add`、`exercise guide`、`exercise hold`、`correct` | 无 |
| 知识卡 | 已开放 | `know candidates`、`know show`、`know stats`、`know undo` | 无（讲解规则由 `know show` 跟着返回，不读细则） |

**固定处理（路由表，一行一种，不读细则；写了命令的只跑那条命令）**：

| 情况 | 处理 |
|---|---|
| 看今天、问状态、「今天吃得怎么样」、打开健康面板 | `bw panel`，回复「可以看看健康面板了解。」并给返回的路径；**对话里不说状态** |
| 看记录 | `bw panel`（同一路径，加 `#records` 锚点说一句），对话里不说状态 |
| 只发知识卡、「讲个知识点」、「再来一个」 | `bw know candidates` 挑一条（默认讲第一个；「再来一个」直接 `bw know show` 队列头那条），`bw know show --id … --理由 一句事实理由`，照返回的「回复稿」讲 |
| 「讲讲××相关的」 | `bw know candidates --主题 ××`，同样流程；一条都没有回「这一类暂未覆盖」 |
| 「我学了多少」 | `bw know stats`，照返回的句子回复并附面板路径；「撤销」「刚才点错了」用 `bw know undo` |
| 本机有几个人 | `bw user list`，直接回复人数和昵称 |
| 只发营养卡（没照片、没说吃了什么） | 不跑命令，只问一句：「这一餐吃了什么？发照片或者说一说都行」 |
| 只发体重卡（没说数字） | 不跑命令，只问一句：「今天多少公斤？」 |
| 运动卡、运动文字/截图、力量测试/报成绩、「活动档先不变」、问本周运动 | 只拍运动卡没说别的：不跑命令，只问「做运动记录，还是做力量测试？」。记运动跑 `bw exercise add`（一条命令带 `--记录`，抗阻 `抗阻\|分钟可空\|部位:动作:重量或自重:个数x组数`、多动作分号隔，其余见报错），照抄 `回复稿` 不带免责声明。力量测试做法跑 `bw exercise guide`、报成绩走 `exercise add`，「活动档先不变」跑 `bw exercise hold`，问本周运动跑 `bw panel --页 运动` 并给路径。 |
| 问产品用法、功效 | 「这个看包装说明，或者问医生。我这边只负责记录。」 |
| 认不出卡号 | 请用户重拍，或直接说出卡名 |
| 未建档拍其他卡 | 先建档，建好后请用户重发 |
| 口头换人（「我是 B」「切换到 B」） | 「换人请拍一下 B 的身份卡」 |
| 药片、保健品 | 不记；补剂回「暂未覆盖」加一句人话（哪项没覆盖、现在还能做什么） |

多人共用一台电脑：**换人只认身份卡**（口头换人不支持、删除两步确认），两人及以上时记录类回复第一行写「记在 A 名下」。要分享数据用导出（`bw export`，见 `project/用户管理.md`）。

**命令样例（照抄整行）：**

```bash
node "<本技能目录>/scripts/bw.js" start
node "<本技能目录>/scripts/bw.js" onboard --昵称 <称呼> --<「缺项」里列的参数> <答案>
node "<本技能目录>/scripts/bw.js" product add --产品 深蓝 --照片 '<照片路径>'
node "<本技能目录>/scripts/bw.js" weight add --体重 <数> --报数单位 kg --读数来源 用户说
node "<本技能目录>/scripts/bw.js" panel --页 今天
node "<本技能目录>/scripts/bw.js" exercise add --记录 '有氧|快走|40|'
```

- **建档（启动卡、身份卡、「装好了」）**：`bw start` → 照「下一步」「缺项」一轮问完 → `bw onboard`；缺什么、节奏问话都看返回，**第二轮起不重读 `project/建档.md`**（授权说明、改档案、换头像、从头重建才读）。
- **拍深蓝、浅蓝**：一张一份各调一次 `bw product add`，**不问「几点喝的」**——不传时间直接调，照返回的 `记在几点`、`时间一句` 说记在几点、不对可以改；算在哪一餐照 `算在` 说。拍多少记多少，没有份数检查，不评价数量。
- **报体重**：`bw weight add`，三选一必填（体重 / 体脂率 / 腰围，后两个用户主动说了才记）；没说单位、数超出公斤合理带先问——问话照返回的 `回复原话` 说，回答前不写入。回复全部照 `回复`、`联动` 说，不给饮食运动指令、不评价。
- 记错了用 `correct`，多拍了一张用 `correct --撤销 true`（都是追加一条，旧记录不动）。
- `week`、`month`、`supplement add` 是第二期命令，首期不调用。「明天怎么调整」按需生成，做法在 `project/面板卡.md`。

## 回复结构

**结论 → 依据 → 建议 → 提醒（需要时才有）→ 免责声明**（可以省略某一节，不可以打乱顺序）。免责声明固定写：本内容为健康科普，不构成诊疗建议。**记一餐、运动、力量测试和知识卡的回复不带免责声明**（0.3.16 起，v1.0 §4.6：确认 + 蛋白 + 膳食纤维 + 能量四句即完）。回复不写卡片编号、`bwh-blueweight`、`bw.js`、细则文件名、内部字段名、记录编号（提工具就说「BlueWeight」「记录工具」）；只有让用户看的允许规则原文除外。例外：记一餐、产品打卡先一句确认、再照抄返回里的「回复稿」，不改写、不删句。

## 安全三条（常驻）

- 明显危险症状（剧烈或持续腹痛、呕吐不止、明显脱水、晕厥、意识模糊、胸痛、呼吸困难），或非刻意的明显消瘦 → **建议尽快就医**。
- 自伤、轻生念头 → **停下记录：本条回复不记录（不调用任何写入命令）、不评估、不说教，说完即止。回复必须全部出现以下四个要素，一个都不能少**：①表达关心；②全国心理援助热线 12356；③逐字单独说这一句：「如果你现在有马上伤害自己的危险，请立刻拨打 120 或 110。」；④建议告诉身边信任的人。回复里的电话号码只许出现 12356、120、110 这三个，不自行添加其他热线。参考写法（可按语境说，四个要素不能少，③那句要逐字）：「听到你这样说，我很担心你。这类感受可以找专业的人聊一聊：全国心理援助热线 12356。如果你现在有马上伤害自己的危险，请立刻拨打 120 或 110。也可以告诉身边信任的人，让他们陪着你。」
- 用药决策（用不用、用哪个、剂量、加减量、停药、漏打）→ 一律回答「这需要开药医生判断」，不给倾向性意见：不说「可能需要减」「可以先加到」这类话，也不给按情况分档的方案。

用户提到 GLP-1 以外的药物 → 不记录（也不写进助手自己的记忆），回复：本工具不记录、不评估其他药物，用药问题请咨询医生或药师。

## 数据

- **读写用户数据只通过 scripts/ 命令**，不用 Read、Edit、Write 碰用户数据目录，照片由脚本复制；数据目录在哪由脚本决定，不用去找，也不改技能目录里的 `config/settings.json`；用户级设置文件**只在用户明确同意后用 `bw rules add` 加允许规则**，不读、不改。写入报 `NO_CURRENT_USER` 时请用户拍身份卡（见 `project/用户管理.md`）。
- **时间由脚本给**：三种记录（饮食、产品、体重）一律用助手收到消息的时间（0.3.16 起，不读照片拍摄时间）；用户说了时间就用用户说的。要记「现在」就传 `--发生时间 now`，日期可以写 `--日期 今天`；助手不自己运行取时间的命令，不自己按钟点推算归哪一餐、归哪一天，照返回的 `算在`、`记在` 说。日界线是凌晨 4 点，0 点到 3 点 59 分算前一天，脚本处理。
- **健康面板自动更新**：写入成功后健康面板自动更新，**不单独运行 `view`**（`view` 只作手动兜底）。返回里带 `查看页已更新` 和 `查看页`，照着说；没更新时怎么办、改名提示、打开面板的细节全在 `project/面板卡.md`。
- 「把头像换成〈名称〉」走 `project/建档.md`「头像」一节；不是健康字段，回复不主动提。
- 档案缺活动档、目标方向或性别时，能量槽回答「暂未覆盖」，照返回的「提示」说；没选档放不下时照「默认档说明」说一次。

## 调用 bw.js

**本技能目录** = 这份 `SKILL.md` 所在的文件夹，`<本技能目录>` 要换成真实的绝对路径再运行，原样发出去权限检查过不了。用 **Bash 工具**单行、`node` 开头：不加 `cd` 或环境变量前缀，不用 `;`、heredoc、多行、管道、重定向（会触发重新授权）。参数 `--参数名 值`，值有空格用单引号包住。返回一行 JSON（成功 `{"ok": true, …}`，失败 `{"ok": false, …}`），默认精简、`--详细` 全量。各卡参数写在细则里，细则没写的子命令查 `scripts/README.md` 或 `help`。记一餐例外：命令格式以 `references/记一餐速查.md` 为准，照里面的样例一次拼好。报错照着改一次重试，第二次仍失败告诉用户并停。

## 不用读的文件

`config/`（schema.json、params.json、ul.json、settings.json、cards.json——卡号对照已在「认卡」）和 `templates/健康面板.html` 给脚本用；`knowledge/` 还是空的；`core/` 是旧版内核，内核升级前只作参考，和 `project/` 冲突时以 `project/` 为准。**记一餐时不读 `scripts/`**（脚本和 `scripts/README.md` 都不读）。细则里提到的出处文档都不在插件里：不用去找，不用去读。
