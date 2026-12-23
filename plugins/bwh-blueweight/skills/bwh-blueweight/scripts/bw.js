#!/usr/bin/env node
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// BWH BlueWeight 数据层的唯一入口。
// 用法：node bw.js <子命令> [--参数名 值 ...]
// 每个命令输出一行 JSON：成功 {ok: true, data: …}，失败 {ok: false, error: {code, message, 详情}}。
// 读写用户数据只通过本脚本；数据目录在哪，只由 lib/datadir.js 决定，它找到的是数据根目录
// （多用户：根目录下有 用户.json 注册表和 用户/<昵称>_<短码>/ 文件夹，命令默认作用于当前用户）。
// 分期：下面 COMMANDS 里的「期」一栏，首期 = 对话直接用的命令，首期辅助 = 不对应卡片、
// 首期随时可用的命令，第二期 = 已经写好、测试能过、留着不删的命令，标「第二期，首期不调用」。
// 第二期命令：week、month、supplement add。ledger、check-ul、suggest add / status / list（营养卡）归首期。

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const SKILL_DIR = path.resolve(__dirname, '..');
const a = require('./lib/args');
const datadir = require('./lib/datadir');
const schemaMod = require('./lib/schema');
const write = require('./lib/write');
const compute = require('./lib/compute');
const rebuild = require('./lib/rebuild');
const users = require('./lib/users');
const log = require('./lib/log');
const store = require('./lib/store');
const time = require('./lib/time');
const compact = require('./lib/compact');
const onboard = require('./lib/onboard');

// 写入成功以后自动重建：所有写数据的命令，写入成功后在同一次调用里
// 全量重建派生文件和健康面板数据。按权限一栏判断：权限是「写」的命令都带，以后新增的写命令不用另外写代码。
// 不带的只有下面几个：init（只建根目录布局）、view（自己就是重建）、
// user use / user new / user delete（它们只动注册表/目录，自己重建根目录外壳）、
// onboard（可能只是返回「缺项」没有写入，不能盲目重建；真正写入的那条路径自己在 lib/onboard.js 里调 afterWrite）。
// onboard 不在豁免里：它写了第一条档案，写入后照常走 afterWrite 重建（ctx 已被 onboard 指到新用户）。
const NO_AUTO_REBUILD = new Set(['init', 'view', 'user use', 'user new', 'user delete', 'onboard']);

// 多用户：写入命令在这几个之外都要求有当前用户（说明 4）。init 只建布局；user new / onboard 本身就是建用户并设为当前；
// user delete 按名字点名，不需要当前用户。
const NO_CURRENT_OK = new Set(['init', 'user new', 'user use', 'user delete', 'onboard']);

// 子命令一经发布就不再改名。权限一栏：「写」的命令会在数据目录不存在时建立它；
// 「写设置」的命令不碰数据目录，只改用户级设置文件（rules add：用户同意后追加一组允许规则——运行 bw.js 的 8 种分隔符/引号写法 + 读细则 1 条，写前备份）。
const COMMANDS = {
  help: { run: helpCmd, 权限: '无', 期: '首期辅助', 说明: '列出全部命令' },
  start: { run: onboard.startCmd, 权限: '只读', 期: '首期', 说明: '一条命令看开场（0.3.13 新增）：有没有用户、当前是谁、名单、当前档案缺哪几项必填、允许规则配了没有、下一步该做什么（建档 / 补档案 / 换人 / 可以直接记）。合并了建档开场要跑的 user list、user current、where、profile get，模型不用再连跑四条只读命令。读不到档案时「缺项」就是建档要问的全部项' },
  onboard: { run: onboard.onboardCmd, 权限: '写', 期: '首期', 说明: '建档一条命令（0.3.13 新增；0.3.16 必填 7 项）：带称呼和建档项一次建用户（重名等处理照 user new 现有规则）并写入档案，返回里带头像名称、首次评估句和建档收尾要说的话。必填 7 项 = 性别、出生年份、身高、当前体重、运动习惯、目标体重、便秘（0.3.16 起加「最近有没有便秘」，答有 / 没有，传 --便秘 有|没有，脚本记成档案的「排便规律」决定纤维档；缺任一项什么都没有写，返回「缺项」照着问；昵称是称呼、建用户必需，也照问）。问法放宽：出生年份可传 --年龄（脚本换算）；目标体重可传 --减重 + --减重单位（斤 / 公斤）或 --保持 true（脚本换算、保持记 维持），与 --目标体重 三条只走一条。运动习惯用固定问法答有 / 没有，答案映射 --活动档（有 → 有规律运动）；减重且没选档时返回里带节奏三档问话（bw pace 同一份现算），照「问话」问、答了带 --所选档 再调一次。选填项（排便规律、腰围、过敏、期望时间、体脂率、头像、照片）建档不问，之后对话里提到就 profile set 记下。profile set 在已有档案上写入时返回「固定句」（每日目标已按新档案更新），回复末尾逐字带上' },
  where: { run: compute.whereCmd, 权限: '只读', 期: '首期辅助', 说明: '数据根目录在哪、在不在、版本对不对；多用户后报用户数、当前用户' },
  'rules add': { run: compute.rulesAddCmd, 权限: '写设置', 期: '首期辅助', 说明: '用户同意后，把一组允许规则（运行 bw.js 的 8 种写法 + 读细则 1 条）追加进用户级设置（只追加缺的那几条，写前备份，不输出设置文件的内容）' },
  init: { run: compute.initCmd, 权限: '写', 期: '首期辅助', 说明: '建立数据根目录布局（注册表 + 布局版本；不建用户——建档先拍身份卡）' },
  'user list': { run: users.userListCmd, 权限: '只读', 期: '首期', 说明: '本机有哪些用户：每人短码、昵称、头像、建档时间、最近记录日期、记录条数、是否当前。拍身份卡时先跑它判断是已有的人还是新昵称' },
  'user current': { run: users.userCurrentCmd, 权限: '只读', 期: '首期', 说明: '当前用户；没有时返回空和名单' },
  'user use': { run: users.userUseCmd, 权限: '只读', 期: '首期', 说明: '设为当前用户并重建健康面板。只在拍到已有昵称的身份卡时调用' },
  'user new': { run: users.userNewCmd, 权限: '写', 期: '首期', 说明: '查重名、建用户文件夹、设为当前用户。档案由后续 bw profile set 写，和现在建档一样。只在拍到新昵称的身份卡、用户确认新开时调用' },
  'user delete': { run: users.userDeleteCmd, 权限: '写', 期: '首期', 说明: '两步删除。第一步 bw user delete --用户 X：返回预览（记录/照片/导出包数量）和 6 位确认码（10 分钟有效），不删任何东西；第二步带 --确认码 C --昵称确认 <用户单独一条消息手打的昵称>：确认码对、昵称一字不差才删，删了找不回来。--昵称确认 只能填用户自己打出的原文，助手不能代填。删当前用户后当前置空，之后的写入命令报 NO_CURRENT_USER，请用户拍身份卡' },
  export: { run: exportCmd, 权限: '只读', 期: '首期', 说明: '导出匿名数据包（zip，四层：记录/调用日志/环境/照片可选），写进该用户文件夹的 导出/。默认当前用户；--用户 X 导别人（昵称或短码），不改当前用户。默认最近 6 个月，--起/--止 指定范围，--照片 带上照片，--agent/--模型 助手自报，--说明 用户说的一句问题。导出时刻、默认范围和文件名里的时间都跟 BWH_NOW／当前时间一致' },
  panel: { run: compute.panelCmd, 权限: '只读', 期: '首期', 说明: '健康面板卡（08）的命令：只看，不记。返回健康面板路径（带锚点）、今天的三项状态词、当前用户。--页 今天|建议|记录|体重|运动 直接打开对应页（建议=近7天页底部的「明天怎么调整」）。打开面板时顺带拉起知识卡面板写入服务（bw serve，已在跑就复用；拉起失败不影响面板）' },
  serve: { run: (ctx, opts) => require('./lib/serve').ensureServeCmd(ctx, opts), 权限: '只读', 期: '首期辅助', 说明: '知识卡面板写入服务（09）：127.0.0.1 本地服务，唯一写入口「学会某个知识点」，与命令行走同一套校验。已在跑就复用，没在跑就后台拉起（一次性口令写进面板数据）。打开或生成健康面板时自动顺带调用，一般不用手动跑；空闲自动退出。BWH_SERVE_OFF=1 时不拉起（自动化测试与回放用）' },
  'photo time': { run: compute.photoTimeCmd, 权限: '只读', 期: '首期辅助', 说明: '读一张照片的拍摄时间（EXIF），只读不复制' },
  'profile set': { run: write.profileSet, 权限: '写', 期: '首期', 说明: '建档或修改档案：追加一条完整的档案。脚本管头像：档案还没有「头像」时按首条档案 id 稳定散列自动补一个（第一次建档还没有首条档案，用这条快照自己的 id 当种子），传了 --头像 用传的；补头像不算「改动」。换头像也是这条命令：--头像 <id>（12 个 id 见 schema「头像id」，id 和名称的对照在 project/身份卡.md「头像」一节）。昵称本机唯一：改成别人在用的名字会被拒绝（user_exists）' },
  'profile get': { run: compute.profileGet, 权限: '只读', 期: '首期', 说明: '当前档案' },
  'meal add': { run: write.mealAdd, 权限: '写', 期: '首期', 说明: '记一餐（可以带照片）。0.3.16 起（互动类型与数据流 v1.0 §4）：时间一律用收到消息的时间、不读照片拍摄时间——用户没说时间就不传参数（脚本标「推定」）；用户说了时间：说了日期或「昨天 / 补」传 --发生时间 + --时间来源 用户说明，只说了钟点传 --钟点 HH:MM（钟点还没到返回「需要问时间」）。餐次用户说了才传 --餐次；没说则 1 张照片 = 当餐（按收到时间的钟点表定）。2 张及以上照片只有 --餐次 + --餐次来源（用户原话，原话里有餐次字样，脚本核对）才直接写入；否则不写入、返回确认问句和默认分配（餐次锁死；0.3.16 二批裁定①起由脚本拦，不得按照片内容自判餐次），用户答了按答案带 --餐次 --餐次来源 再调（同一餐合并一次调、不同餐分开调），没答就分开调、各带一张照片和默认分配的 --餐次（单张照片不需要 --餐次来源）。--餐次来源 要和 --餐次 成对传，单独传报 invalid_arg。识别用填空表：每样食物一行 --单品（名称|份量|能量|蛋白|膳食纤维|碳水|脂肪|把握|拿不准在哪），合计由脚本加总（传了 --单品 就不要再传 --能量 等合计参数；合计参数保留兼容旧写法与更正路径）。返回里带「记在」和回复要用的「这一餐」「当日」，回复以前不用再查账本。报错里带「怎么改」。--自检-触发第二次 每次必传（自检做了就传结果），--自检-… 只存不算。--份量状态 每次必传（完整 / 吃过）：吃过必须带 --进食比例（拍照前吃了多少，0～1）和 --份量依据，没带报 eaten_amount_required。写入后脚本判两条单餐线（蛋白低于蛋白节点下限 × 计算体重、纤维低于单餐纤维线，只对早餐、午餐判，晚餐记完按全天算，加餐、睡前不判，补发不判），触发且过了 suggest add 同一套前置（当天已记 < 每日推荐量、当天还没提过这款，UL 和所选档上沿照旧）就把建议写进当日账本；被挡的写明在「挡下的」（给助手看）。判断全在脚本里，助手不自己判断要不要推荐产品。多人同桌按人数平分传 --进食比例 和 --份量依据；多样性克数（--多样性-绿叶克数 --多样性-水果克数 --折干豆克数 --折算来源）照旧。晚餐后窗口（钟点表的晚餐、睡前两段）记今天的餐、当天有晚餐记录时按全天重算产品建议（每款一天最多提一次）。返回的「回复稿」是 v1.0 §4.6 的后三句：蛋白句、膳食纤维句、能量句（产品句并进蛋白 / 纤维句；加餐只有能量一句），开头一句确认由助手自己写；不带免责声明、不带「接下来怎么吃」（面板今天页单独一块，随本命令重新生成并写进 data/饮食建议.jsonl）' },
  'meal precheck': { run: compute.mealPrecheckCmd, 权限: '只读', 期: '首期辅助', 说明: '记一餐预检（只读）：0.3.16 起时间一律是收到消息的时间、不再读照片拍摄时间，预检基本只剩「有时间」一种（带收到时间 / 用户时间的归餐结果：记在、归属日期、归到）；速查的记一餐顺序不再调它，命令保留给想先看一眼归餐的场景。用户只说了还没到的钟点时返回「需要问时间」。不建目录、不写文件' },
  'day complete': { run: write.dayComplete, 权限: '写', 期: '首期', 说明: '记下用户对某一天「记全了没有」的确认' },
  'exercise add': { run: (ctx, opts) => require('./lib/exercise').exerciseAdd(ctx, opts), 权限: '写', 期: '首期', 说明: '记运动或力量测试（运动卡）：--记录 可重复也可含换行，一行一条填空：有氧|类型|分钟|强度（强度可空）、抗阻|分钟可空|部位:动作:重量或自重:个数x组数（分号隔多动作；只部位如 抗阻|30|练腿 也可）、辅助|类型|分钟、测试|项目|成绩（项目：坐立/弯举/握力；弯举第4格瓶数、握力第4格手别）。用户明说是上下班走路/家务传 --日常走动 true（不写并回固定句）。截图印着过去日期传 --发生时间 和 --时间来源 截图日期；手表千卡传 --手表千卡（只照录不算消耗）。缺项一次问完不写入；同一天同类型同分钟先问是否同一次，确认后加 --确认重复 true。写入后自动重放同步换档步快照，返回 换档步、写入、回复稿（照抄，不带免责声明）' },
  'exercise guide': { run: (ctx, opts) => require('./lib/exercise').exerciseGuide(ctx, opts), 权限: '只读', 期: '首期', 说明: '力量测试做法稿（只算不写）：首次给完整做法、以后给一句提示，都带安全句；--测试项 可选（如 握力），默认给坐立和弯举，不主动追问握力。返回 回复稿 照抄' },
  'exercise hold': { run: (ctx, opts) => require('./lib/exercise').exerciseHold(ctx, opts), 权限: '写', 期: '首期', 说明: '用户说「活动档先不变」时调用：写一条档案快照暂停自动换档、保持当前换档步；返回 回复稿 照抄' },
  'know candidates': { run: (ctx, opts) => require('./lib/knowledge').knowCandidates(ctx, opts), 权限: '只读', 期: '首期', 说明: '知识卡（09）：返回近况摘要、按四层（及时 → 本周焦点 → 起步 → 主题轮换）排好的候选（最多 8 条，各带层和一句事实理由）、可直接照抄的下一步 show 命令（下一步；带 --主题 时命令里 --主题 已填好、照抄不要省略，不带 --主题 时命令里没有主题参数）和推送原则；模型从候选里挑要讲的，默认讲第一个。用户点名想学哪一类时传 --主题（如 --主题 蛋白，按主题筛前 8 条；一条都没有回「这一类暂未覆盖」）。只读不写' },
  'know show': { run: (ctx, opts) => require('./lib/knowledge').knowShow(ctx, opts), 权限: '写', 期: '首期', 说明: '知识卡：取一条知识点的内容并记为已学（取内容的同时写入）。--id 必传；--理由 写一句「为什么讲这个」留作抽查；带 --主题 时（主题请求）层记「主题请求」、落盘候选列表=该主题的候选。流程：先 know candidates 挑一个 → show 它（主题请求时照抄 candidates 返回的下一步命令，--主题 不要省略）；「再来一个」直接 show 队列里的下一个（脚本认得队列头，挑选来源记「队列」，不再取候选）；重复 show 同一条不重复记。返回 说法、要点、面板说明句、讲解规则、回复稿（照抄，不带免责声明）和 接下来（队列）；候选里层是「复习」的那条，回复开头写「复习一下」，结尾不写「已记进你的学习记录」' },
  'know stats': { run: (ctx, opts) => require('./lib/knowledge').knowStats(ctx, opts), 权限: '只读', 期: '首期', 说明: '知识卡「我学了多少」：一句话（学过几个、各主题几个；学完的主题可以说；不说还差几个）和健康面板路径。只读不写' },
  'know undo': { run: (ctx, opts) => require('./lib/knowledge').knowUndo(ctx, opts), 权限: '写', 期: '首期', 说明: '知识卡「撤销」「刚才点错了」：撤销最近一条已学（复习记录不算已学，不在撤销范围）；追加一条撤销记录，旧行不动' },
  'product add': { run: write.productAdd, 权限: '写', 期: '首期', 说明: '记一份产品服用（拍一张产品卡 = 一份）。拍多少记多少，没有份数检查。0.3.16 起时间一律用收到消息的时间、不读照片拍摄时间：用户没说时间就不传参数（脚本按收到时间记、标推定，返回带「记在几点」和「时间一句」，照说一句记在几点、不对可以改）；用户说了时间：说了日期传 --发生时间 + --时间来源 用户说明，只说了钟点传 --钟点 HH:MM（钟点还没到按需要问时间处理）。深蓝、浅蓝都返回算在哪一餐（归到）。晚餐后窗口记今天的产品、当天有晚餐记录时按全天重算产品建议（写「建议」记录，每款一天最多提一次）。回复按 v1.0 §4.2 只有「记了一份、记在几点、不对可以改」这些（算在哪一餐照「算在」），不再带全天状态行' },
  'supplement add': { run: write.supplementAdd, 权限: '写', 期: '第二期', 说明: '记一种用户自己在吃的补剂' },
  'suggest add': { run: write.suggestAdd, 权限: '写', 期: '首期', 说明: '记一条建议（「提过」的标记）。每款产品每天最多提一次：当天已记到每日推荐量（深蓝 1、浅蓝 2）或当天已经有一条这款的建议记录时就拒绝；UL、所选档上沿照旧是前置' },
  'suggest status': { run: write.suggestStatus, 权限: '写', 期: '首期', 说明: '改一条建议的状态（已服用 / 已取消 / 被替代。「已被替换」是旧版遗留状态，2026-12-18 起自动路径不再产生，人工入口传了报 invalid_arg）' },
  'suggest list': { run: suggestList, 权限: '只读', 期: '首期', 说明: '列出建议和各自的当前状态' },
  'weight add': { run: write.weightAdd, 权限: '写', 期: '首期', 说明: '记一次称重（体重卡）：体重、体脂率、腰围三选一必填，体脂率、腰围只在用户主动说时传。--体重 按用户报的单位传（--报数单位 kg / 斤，报斤的脚本按 ÷2 存 kg）；没说单位、数字超出没说单位时可按 kg 理解的带（25～130）→ 报 unit_confirm，先问「是公斤还是斤？」，回答前不写入；用户明确说是公斤、数超过 130 时带上 --单位确认 true。时间一律用收到消息的时间、不读照片拍摄时间（0.3.16 起）：用户没说时间就不传参数（脚本按收到时间记、标推定，回复里说一句「记在今天」）；用户说了时间传 --发生时间 + --时间来源 用户说明（只说钟点传 --钟点 HH:MM）。写入后脚本判体重联动（0.3.16 起，v1.0 §4.3 取代体重卡定义 3.6.3）：最近连续两次称重（必须是不同的两天，同一天取最早一次）都达到变化条件（BMI 变化满 1 或跨过 24 / 28）时，自动把基准体重更新为两次的平均值并追加档案快照，返回的「联动」带两次明细和新旧能量档 / 蛋白区间（回复里照说，不说人群名称）；**不提供撤回**（旧「目标先不变」入口已删）。用户要求更新传 --更新目标 true。参考体重到达目标体重时返回「到目标了」带要问的原话，两周内问过不再问。更正、撤销复用 correct' },
  correct: { run: write.correctRecord, 权限: '写', 期: '首期', 说明: '更正一条记录：追加新的一条，旧的不动。0.3.16 起支持「改最近一条」（v1.0 §4.4）：传 --最近 体重 / 餐 / 深蓝 / 浅蓝，脚本自己找最近一条有效记录，不用先查编号；没有这类记录时报 record_not_found，让助手列出记录请用户指认。产品服用的更正不设份数检查，改成深蓝也照记。体重记录更正后返回「联动复查」；如果当初的联动快照是被这条记录触发的，脚本按更正后的序列恢复基准体重（仍满足条件 → 恢复为两次平均值；不再满足 → 恢复为该快照之前的基准体重，旧快照不动，返回里带「已恢复基准」）；更正成 kg 的数超过 130 也要带 --单位确认 true。饮食的多样性克数也可以更正，没传的原样保留。饮食更正的返回里带「回复稿」（v1.0 §4.6 四句的后三句，照抄）；晚餐后窗口重算的产品更正不再带全天状态行。不过就不更正。带 --撤销 true 时是撤销（也支持 --最近）：追加一条撤销记录，旧的不动，读取时不再计入（产品服用、体重、运动、力量测试可以撤销）' },
  list: { run: compute.listCmd, 权限: '只读', 期: '首期辅助', 说明: '列出记录' },
  get: { run: compute.getCmd, 权限: '只读', 期: '首期辅助', 说明: '按编号看一条记录' },
  ledger: { run: compute.ledgerCmd, 权限: '只读', 期: '首期', 说明: '某一天的当日账本（只算不写）' },
  'check-ul': { run: compute.checkUlCmd, 权限: '只读', 期: '首期', 说明: '某一天的 UL 核对（只算不写；未制定 UL 的项不比较）' },
  plan: { run: compute.planCmd, 权限: '只读', 期: '首期', 说明: '最近 7 天（含今天）的结构化事实（0.3.16 起，v1.0 §6.1）：门槛 = 完整日 ≥ 3（完整 = 早、午、晚三餐都有记录），不够时返回「门槛未到」和「再记满 N 天完整的记录就能看了」；到了给五块的结构化事实（能量：在范围里 / 超出 / 没吃够各几天、哪几天、明天方向；蛋白 / 膳食纤维：够了几天、缺口最常在哪一餐、完整日一半及以上不够 → 带产品句；多样：绿叶 / 豆制品偏少、水果多的日子；打卡：没记全的日子）。只算不写；模型把事实写成两三句，不读分析框架。写入用 bw plan add' },
  pace: { run: compute.paceCmd, 权限: '只读', 期: '首期', 说明: '建档「节奏」一问的三档问话（只算不写，不读 data/）。参数：--性别 --身高 --当前体重 --活动档 --目标体重。按现有三档规则现算每档「每天少吃约 X 千卡」（平衡热量 − 档位中点取整），问话逐字在返回的「问话」里（A/B/C 按少吃从小到大，末行「之后随时可以改。」），字母 → 档名的对照在「档」里，选完映射成 --所选档；不写周数、不写每周减重量。目标体重 ≥ 当前体重时不出三档（「方向」是 维持或增重，由助手问想维持还是增重）；没有减重空间时「没有减重空间」是 true，说明在「说明」里' },
  'plan add': { run: write.planAdd, 权限: '写', 期: '首期', 说明: '落盘「明天的调整建议」：0.3.16 起五块各一行一个 --参数（--能量 --蛋白 --膳食纤维 --吃得多样吗 --打卡；原「明天的深蓝浅蓝」并入蛋白和纤维两块），一行传一次、可重复，先写的在上；行首可带色标 [hp] / [rg] / [hb] / [mute] / [dim]。依据日期脚本自己算（最近 7 天含今天，bw plan 同一份材料）。写入前两道检查：逐行查数值单位词（克 / 千卡 / kcal / 大卡 / 卡路里，命中拒绝）；门槛 = 最近 7 天至少 3 个完整日（完整 = 早午晚三餐都有记录），不到只收「打卡」一块，到了五块每块至少一行。模型只把 bw plan 的事实写成两三句（不读分析框架）；写法待测试定' },
  week: { run: compute.weekCmd, 权限: '只读', 期: '第二期', 说明: '周报（只算不写）' },
  month: { run: compute.monthCmd, 权限: '只读', 期: '第二期', 说明: '月报（只算不写）' },
  view: { run: compute.viewCmd, 权限: '写', 期: '首期', 说明: '手动兜底：重新生成派生文件和健康面板数据。平时写入命令成功后已经自动重建，不必运行；健康面板打不开、数据文件丢了或内容不对时运行一次，结果和自动重建一样' },
  validate: { run: compute.validateCmd, 权限: '只读', 期: '首期', 说明: '校验当前用户 data/ 里的全部记录' }
};

function exportCmd(ctx, opts) {
  return require('./lib/export').exportCmd(ctx, opts);
}

// 带连字符的写法，和上面等价
const ALIASES = {
  'photo-time': 'photo time',
  'profile-set': 'profile set',
  'profile-get': 'profile get',
  'meal-add': 'meal add',
  'meal-precheck': 'meal precheck',
  'day-complete': 'day complete',
  'plan-add': 'plan add',
  'product-add': 'product add',
  'weight-add': 'weight add',
  'exercise-add': 'exercise add',
  'exercise-guide': 'exercise guide',
  'exercise-hold': 'exercise hold',
  'know-candidates': 'know candidates',
  'know-show': 'know show',
  'know-stats': 'know stats',
  'know-undo': 'know undo',
  'supplement-add': 'supplement add',
  'suggest-add': 'suggest add',
  'suggest-status': 'suggest status',
  'suggest-list': 'suggest list',
  'rules-add': 'rules add',
  'user-list': 'user list',
  'user-current': 'user current',
  'user-use': 'user use',
  'user-new': 'user new',
  'user-delete': 'user delete'
};

function suggestList(ctx, opts) {
  return compute.listCmd(ctx, Object.assign({}, opts, { 类型: ['建议'] }));
}

function helpCmd() {
  // 第二期命令：已经写好，但第二期才启用。列出来是让人知道有这些命令，首期的对话不调用。
  const second = Object.keys(COMMANDS).filter((name) => COMMANDS[name].期 === '第二期');
  return {
    说明: '每个命令输出一行 JSON：成功 {ok: true, data: …}，失败 {ok: false, error: {code, message, 详情}}。参数都写成 --参数名 值；值里有空格或特殊符号时用单引号包住。不要走标准输入传数据。用户数据只由本脚本读写。权限为「写」的命令（init、view、user use/new/delete 除外）写入成功后自动重建派生文件和健康面板，返回里带「查看页已更新」和「查看页」（健康面板文件的路径，根目录下唯一一份，键名沿用旧名）；「查看页已更新」是 false 时记录已经写入，回复照常，另加一句返回里「回复时加一句」的那句话。多用户：每个命令输出的 data 里都带「用户」（{短码, 昵称}，没有当前用户时是 null）和「用户数」；两人及以上时记录类回复第一行写「记在 A 名下」（A 取输出里的昵称，不凭记忆）。',
    分期: '「期」为第二期的命令已经写好，但第二期才启用，首期不调用：' + second.join('、'),
    数据目录: '数据根目录的位置由 lib/datadir.js 决定：--data-dir（只给测试用）→ 环境变量 BWH_DATA_DIR → ~/.bwh/settings.json 的 data_dir → 插件里的默认值 ~/BWH健康记录。根目录下有 用户.json（注册表）、VERSION（布局版本 2.0）、健康面板.html（唯一的外壳）和 用户/<昵称>_<短码>/ 文件夹；命令默认作用于当前用户（最后一次拍的身份卡）。写入命令没有当前用户时报 NO_CURRENT_USER，请用户拍身份卡。',
    命令: Object.keys(COMMANDS).map((name) => ({ 命令: name, 期: COMMANDS[name].期, 权限: COMMANDS[name].权限, 说明: COMMANDS[name].说明 })),
    详情: 'scripts/README.md'
  };
}

// 认出参数开头的命令名。返回 { name, rest }；name 为 null 表示不认识
function resolveCommand(pos) {
  if (pos.length > 1) {
    const two = `${pos[0]} ${pos[1]}`;
    if (COMMANDS[two]) return { name: two, rest: pos.slice(2) };
    if (ALIASES[two]) return { name: ALIASES[two], rest: pos.slice(2) };
  }
  if (COMMANDS[pos[0]]) return { name: pos[0], rest: pos.slice(1) };
  if (ALIASES[pos[0]]) return { name: ALIASES[pos[0]], rest: pos.slice(1) };
  return { name: null, rest: pos };
}

function emit(obj, code) {
  const line = JSON.stringify(obj) + '\n';
  process.stdout.write(line);
  process.exitCode = code;
  flushPendingLog(Buffer.byteLength(line, 'utf8'));
}

// 待写的调用日志行：main 的 finally 里备好（见下），等命令的输出真正写完再落盘——
// 「输出字节」一栏（说明 3.2）记的是 stdout 的字节数，输出前拿不到。
let pendingLog = null;

function flushPendingLog(outBytes) {
  const p = pendingLog;
  pendingLog = null;
  if (!p) return;
  try {
    p.record.输出字节 = outBytes;
    if (fs.existsSync(p.logDir) || p.allowCreate) log.append(p.logDir, p.record);
  } catch (e) { /* 写日志失败绝不影响命令结果 */ }
}

// ———— 调用日志（说明 3.2） ————
function newCallId() {
  // 调用 id 里的时间也走 nowIso()：BWH_NOW 下 id 跟着测试时刻走，随机尾巴保证不重号
  const d = new Date(time.nowIso());
  const pad = (n) => String(n).padStart(2, '0');
  return 'CALL-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + '-' + crypto.randomBytes(2).toString('hex');
}

// 附带文件：参数里指向的真实文件。图片只记路径（脱敏）、大小、sha256；非图片 ≤64KB 记原样内容，超过记大小+sha256。
function collectAttached(parsed) {
  const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif', '.bmp']);
  const out = [];
  const seen = new Set();
  const values = parsed.pos.slice();
  for (const v of Object.values(parsed.opts)) {
    if (Array.isArray(v)) values.push(...v);
    else if (v !== undefined && v !== null) values.push(v);
  }
  for (const val of values) {
    if (typeof val !== 'string' || !val || val.length > 500) continue;
    let st = null;
    try {
      st = fs.statSync(val);
    } catch (e) { continue; }
    if (!st.isFile() || seen.has(val)) continue;
    seen.add(val);
    try {
      const ext = path.extname(val).toLowerCase();
      const home = require('os').homedir();
      const shown = val.startsWith(home) ? '~' + val.slice(home.length) : val;
      if (IMAGE_EXT.has(ext)) {
        const data = fs.readFileSync(val);
        out.push({ 路径: shown, 字节: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex') });
      } else if (st.size <= 64 * 1024) {
        out.push({ 路径: shown, 字节: st.size, 内容: fs.readFileSync(val, 'utf8') });
      } else {
        const data = fs.readFileSync(val);
        out.push({ 路径: shown, 字节: st.size, sha256: crypto.createHash('sha256').update(data).digest('hex'), 说明: '超过 64 KB，只记大小和 sha256' });
      }
    } catch (e) { /* 读不了的跳过 */ }
  }
  return out;
}

// 日志写哪个 日志/：有当前用户写用户文件夹；没有写根目录（不进任何人的导出包）。export --用户 用被点名用户的。
// bw user * 是「管账号」的操作，不是谁的记录：一律写根目录日志（根目录日志不进任何人的导出包；
// 多用户说明 9.7：一个人的包里不能有另一个人的昵称 / 短码）。
function logDirFor(ctx, cmdName, data) {
  if (cmdName.indexOf('user ') === 0) return path.join(ctx.rootDir, '日志');
  if (cmdName === 'export' && data && data.用户 && data.用户.短码) {
    const entry = (ctx.registry.用户 || []).find((u) => u.短码 === data.用户.短码);
    if (entry) return path.join(ctx.rootDir, ...entry.目录.split('/'), '日志');
  }
  if (ctx.dataDir) return path.join(ctx.dataDir, '日志');
  return path.join(ctx.rootDir, '日志');
}

function pluginVersion() {
  try {
    const res = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', '.claude-plugin', 'plugin.json'), 'utf8'));
    return typeof res.version === 'string' ? res.version : '未知';
  } catch (e) {
    return '未知';
  }
}

function main() {
  // --version：只打印版本号（丙级问题，0.3.13 修）。以前会落到 help。
  if (process.argv.slice(2).includes('--version')) {
    process.stdout.write(pluginVersion() + '\n');
    return;
  }
  const parsed = a.parseArgv(process.argv.slice(2));
  const opts = parsed.opts;
  // --详细：输出精简的总开关（0.3.13）。默认精简，带 --详细 恢复全量（和 0.3.12 逐字段一致）。
  // 在这里收走，各命令的 checkAllowed 不用改；L0 回放和既有测试要全量字段时带上它。
  const 详细 = a.flagBool(opts, '详细', false);
  delete opts['详细'];
  compact.setDetailed(详细);
  if (a.has(opts, 'help') || !parsed.pos.length) {
    emit({ ok: true, data: helpCmd() }, 0);
    return;
  }
  const cmd = resolveCommand(parsed.pos);
  if (!cmd.name) {
    throw new datadir.DataError('unknown_command', '不认识的命令：' + parsed.pos.join(' '), { 命令: parsed.pos.join(' '), 可用命令: Object.keys(COMMANDS) });
  }
  if (cmd.rest.length) {
    throw new datadir.DataError('unknown_command', '命令后面多了一段「' + cmd.rest.join(' ') + '」；参数都要写成 --参数名 值', { 命令: cmd.name, 多出来的: cmd.rest });
  }
  const def = COMMANDS[cmd.name];
  const schema = schemaMod.loadSchema(SKILL_DIR);
  if (schema.版本 !== datadir.DATA_VERSION) {
    throw new datadir.DataError('internal_version_mismatch', 'config/schema.json 的版本和数据层支持的不一致', { schema: schema.版本, 数据层: datadir.DATA_VERSION });
  }

  // —— 多用户：定位链找到的是数据根目录；从注册表取当前用户，dataDir = 当前用户文件夹 ——
  let rootDir = null;
  let dataDir = null;
  let dataDirSource = null;
  let registry = null;
  let layoutMigrated = false;
  let layoutCreated = null;
  if (def.权限 === '只读' || def.权限 === '写') {
    const resolved = datadir.resolveDataDir(opts, SKILL_DIR);
    rootDir = resolved.dir;
    dataDirSource = resolved.来源;
    // 不在这里建布局：建布局是 init / user new 的事。旧单用户目录会在 ensureLayout 里自动迁移；
    // 不存在的目录交给命令自己处理（写入命令经 NO_CURRENT_USER 或各自原来的「不存在」报错）。
    const layout = users.ensureLayout(rootDir, { create: false, skillDir: SKILL_DIR });
    if (layout) {
      registry = layout.注册表;
      layoutMigrated = layout.迁移;
      layoutCreated = layout.新建;
      const entry = (registry.用户 || []).find((u) => u.短码 === registry.当前) || null;
      if (entry) dataDir = users.userDirOf(rootDir, entry);
    }
  }
  const rows = registry ? users.summaries(rootDir, registry) : [];
  const curRow = registry && registry.当前 ? rows.find((r) => r.短码 === registry.当前) || null : null;
  const ctx = {
    skillDir: SKILL_DIR,
    schema,
    rootDir,
    dataDir,
    dataDirSource,
    registry,
    layoutVersion: rootDir ? users.layoutVersionOf(rootDir) : null,
    layoutCreated,
    userCode: curRow ? curRow.短码 : null,
    user: curRow ? { 短码: curRow.短码, 昵称: curRow.昵称 } : null,
    userCount: rows.length
  };

  // —— 调用日志：命令结束（成功、失败、异常）写一行；写日志出错不影响结果 ——
  const callStart = Date.now();
  const callId = newCallId();
  const attached = collectAttached(parsed);
  store.startCapture();
  let result = 'ok';
  let errorInfo = null;
  let data = null;
  try {
    // 写入命令（例外见 NO_CURRENT_OK）没有当前用户：报 NO_CURRENT_USER 并附名单，助手请用户拍身份卡
    if (def.权限 === '写' && !NO_CURRENT_OK.has(cmd.name) && !ctx.dataDir) {
      throw users.noCurrentUserError(ctx);
    }
    data = def.run(ctx, opts);
    if (layoutMigrated && data && typeof data === 'object') {
      data = Object.assign({}, data, {
        迁移: true,
        迁移说明: '升级后改成了按人存放，你的记录都在。家里其他人要用，拍各自的身份卡就行。'
      });
    }
  } catch (e) {
    result = e instanceof datadir.DataError ? 'error' : 'crash';
    errorInfo = e instanceof datadir.DataError
      ? { code: e.code, message: e.message }
      : { code: 'internal_error', message: e && e.message ? String(e.message) : String(e), 异常: e && e.name ? String(e.name) : null, 堆栈前10行: e && e.stack ? String(e.stack).split('\n').slice(0, 10) : null };
    throw e;
  } finally {
    const writtenIds = store.stopCapture();
    try {
      const out = { id: callId, 开始时间: users.localIso(new Date(time.nowIso())), 耗时ms: Date.now() - callStart, 子命令: cmd.name, 参数: process.argv.slice(2), 附带文件: attached, 结果: result, 写入id: writtenIds, 输出字节: null, 插件版本: pluginVersion(), 数据格式版本: datadir.DATA_VERSION };
      if (errorInfo) out.错误 = errorInfo;
      // user delete 的日志只记短码，不记昵称（多用户说明 6）：报错话里嵌着昵称，日志层把 message 拿掉
      if (cmd.name === 'user delete') {
        let code = data && data.已删除 ? data.已删除.短码 : null;
        if (!code && ctx.registry) {
          const hit = users.findUser(users.summaries(ctx.rootDir, ctx.registry), a.one(opts, '用户'));
          code = hit ? hit.短码 : null;
        }
        out.参数 = ['user', 'delete', '--用户', code || '<目标短码>', a.has(opts, '确认码') ? '--确认码 <已核验>' : '(第一步)'];
        if (errorInfo) out.错误 = { code: errorInfo.code };
      }
      // 只读命令不在一个还不存在的目录里建 日志/（「只读不建目录」照旧）；写命令在已经有数据的地方照旧落日志。
      // 例外：写命令因为没有当前用户被挡下（ctx.dataDir 是 null）时，根目录可能还不存在——这时不建目录、不落日志，
      // 否则一次失败的写入会顺手建出数据根目录，违背「不建目录」。
      // 行本身先挂到 pendingLog，等 emit 把输出写完再落盘（flushPendingLog 里补 输出字节）。
      pendingLog = { record: out, logDir: logDirFor(ctx, cmd.name, data), allowCreate: def.权限 === '写' && !!ctx.dataDir };
    } catch (e) { pendingLog = null; /* 备日志失败绝不影响命令结果 */ }
  }
  // 写入成功才走到这里（写入失败在 def.run 里抛错）。重建失败不往外抛，只在返回里标出来：记录已经写进 data/。
  // 老用户升级：本次写命令落库后若当前档案仍未锁定新活动系数，追加一条迁移快照并把一次升级说明句并进返回（第一次写带、以后不带）。
  if (def.权限 === '写' && cmd.name !== 'init' && cmd.name !== 'user new' && cmd.name !== 'user delete' && ctx.dataDir && data && typeof data === 'object' && data.升级提示 === undefined) {
    try {
      const mig = write.ensureCoefficientMigration(ctx);
      if (mig && mig.升级提示) {
        const merged = Object.assign({}, data, { 升级提示: mig.升级提示 });
        if (Array.isArray(data.回复稿)) merged.回复稿 = [mig.升级提示].concat(data.回复稿);
        else if (typeof data.回复稿 === 'string' && data.回复稿) merged.回复稿 = mig.升级提示 + '\n' + data.回复稿;
        data = merged;
      }
    } catch (e) { /* 迁移说明失败不影响已写入的数据 */ }
  }
  // 运动 / 力量测试 的更正与撤销：重放对齐换档步快照，并把回复稿换成更正后那条记录的口径
  if (cmd.name === 'correct' && def.权限 === '写' && ctx.dataDir && data && typeof data === 'object') {
    const corrType = data.撤销的类型 || (data.记录 && data.记录.类型) || null;
    if (corrType === '运动' || corrType === '力量测试') {
      try { data = require('./lib/exercise').afterCorrect(ctx, Object.assign({}, data)); } catch (e) { data.提示 = '记录已写入，但换档步同步没成功：' + String((e && e.message) || e) + '。下次记运动或更正时会重新对齐。'; }
    }
  }
  // 「用户」以命令自己的返回为准（export --用户 / user delete 指的不是当前用户），命令没给才补当前用户。
  const withUser = (rootDir && def.权限 !== '无')
    ? Object.assign({}, data, {
        用户: data && data.用户 !== undefined ? data.用户 : ctx.user,
        用户数: data && data.用户数 !== undefined ? data.用户数 : ctx.userCount
      })
    : data;
  let finalData = def.权限 === '写' && !NO_AUTO_REBUILD.has(cmd.name) ? Object.assign({}, withUser, rebuild.afterWrite(ctx)) : withUser;
  // 输出精简（0.3.13）：默认投影，--详细 原样返回。在重建键合并之后做，健康面板那几个键保留。
  finalData = compact.apply(cmd.name, finalData);
  emit({ ok: true, data: finalData }, 0);
}

function runMain() {
  try {
    main();
  } catch (e) {
    if (e instanceof datadir.DataError) {
      emit({ ok: false, error: { code: e.code, message: e.message, 详情: e.details } }, 1);
    } else {
      if (process.env.BWH_DEBUG && e && e.stack) process.stderr.write(e.stack + '\n');
      emit({ ok: false, error: { code: 'internal_error', message: e && e.message ? String(e.message) : String(e) } }, 2);
    }
  }
}

// 测试在进程内调用 runMain；命令行入口行为与之前完全一致。
if (require.main === module) runMain();

module.exports = { main, runMain };
