#!/usr/bin/env node
'use strict';
// BWH BlueWeight 数据层的唯一入口。
// 用法：node bw.js <子命令> [--参数名 值 ...]
// 每个命令输出一行 JSON：成功 {ok: true, data: …}，失败 {ok: false, error: {code, message, 详情}}。
// 读写用户数据只通过本脚本；数据目录在哪，只由 lib/datadir.js 决定。
// 分期：下面 COMMANDS 里的「期」一栏，首期 = 对话直接用的命令，首期辅助 = 不对应卡片、
// 首期随时可用的命令，第二期 = 已经写好、测试能过、留着不删的命令，标「第二期，首期不调用」。
// 第二期命令：week、month、supplement add。ledger、check-ul、suggest add / status / list（营养卡）归首期。

const path = require('path');
const SKILL_DIR = path.resolve(__dirname, '..');
const a = require('./lib/args');
const datadir = require('./lib/datadir');
const schemaMod = require('./lib/schema');
const write = require('./lib/write');
const compute = require('./lib/compute');
const rebuild = require('./lib/rebuild');

// 写入成功以后自动重建：所有写数据的命令，写入成功后在同一次调用里
// 全量重建派生文件和健康面板数据。按权限一栏判断：权限是「写」的命令都带，以后新增的写命令不用另外写代码。
// 不带的只有下面两个，它们不记东西：init（只建目录）、view（自己就是重建）。
const NO_AUTO_REBUILD = new Set(['init', 'view']);

// 子命令一经发布就不再改名。权限一栏：「写」的命令会在数据目录不存在时建立它；
// 「写设置」的命令不碰数据目录，只改用户级设置文件（rules add：用户同意后追加两条允许规则，写前备份）。
const COMMANDS = {
  help: { run: helpCmd, 权限: '无', 期: '首期辅助', 说明: '列出全部命令' },
  where: { run: compute.whereCmd, 权限: '只读', 期: '首期辅助', 说明: '数据目录在哪、在不在、版本对不对' },
  'rules add': { run: compute.rulesAddCmd, 权限: '写设置', 期: '首期辅助', 说明: '用户同意后，把两条允许规则追加进用户级设置（只追加这两条，写前备份，不输出设置文件的内容）' },
  init: { run: compute.initCmd, 权限: '写', 期: '首期辅助', 说明: '建立数据目录（已存在就只核对版本）' },
  'photo time': { run: compute.photoTimeCmd, 权限: '只读', 期: '首期辅助', 说明: '读一张照片的拍摄时间（EXIF），只读不复制' },
  'profile set': { run: write.profileSet, 权限: '写', 期: '首期', 说明: '建档或修改档案：追加一条完整的档案。脚本管头像：档案还没有「头像」时按首条档案 id 稳定散列自动补一个（第一次建档还没有首条档案，用这条快照自己的 id 当种子），传了 --头像 用传的；补头像不算「改动」。换头像也是这条命令：--头像 <id>（12 个 id 见 schema「头像id」，id 和名称的对照在 project/身份卡.md「头像」一节）' },
  'profile get': { run: compute.profileGet, 权限: '只读', 期: '首期', 说明: '当前档案' },
  'meal add': { run: write.mealAdd, 权限: '写', 期: '首期', 说明: '记一餐（可以带照片）。发生时间不传时取照片的拍摄时间，取不到就拒绝写入、返回「需要问时间」和读到的情况；要取当前时间传 --发生时间 now。--餐次 按钟点 时由脚本按发生时间的钟点定餐次。返回里带「记在」（记在今天午餐），和回复要用的「这一餐」（合计、类别份数、缺的类别、这一餐的槽的状态）、「当日」（当天各槽的状态），回复以前不用再查账本。报错里带「怎么改」。--自检-触发第二次 每次必传（自检做了就传结果：没触发传 false；触发了传 true，并带第一次、第二次评估的能量和蛋白四个数），缺了报 schema_invalid。--自检-… 参数记识别自检的结果，只存不算。写入后脚本还判两条单餐线（蛋白低于蛋白节点下限 × 计算体重、纤维低于单餐纤维线，数在 config/calc.json；只对早餐、午餐判，晚餐记完按全天算、不判单餐线，加餐、睡前不判，条件句不看今天喝没喝过；补发不是当天的餐不判；算不出计算体重时蛋白不判、纤维照判），触发且过了 suggest add 同一套核对（单日上限、所选档上沿、UL、乳过敏）就直接把建议写进当日账本：返回里多一块「建议」，触发了给产品、份数、时间节点（「不限」，不再指向睡前）和一句可以直接说的条件句；被挡的在「挡下的」里写明被什么挡住（给助手看，不给用户念），没触发或没判的「结果」是「无」并带原因。判断全在脚本里，助手不自己判断要不要推荐产品、不说触发线的数。多人同桌按人数平分可传 --进食比例（0～1）和 --份量依据（如 按人数平分（推定）），「分类」「估算」传平分以后的数；更正改了蛋白或纤维时脚本重判这一餐，返回里带「建议复查」。可以带多样性的克数：--多样性-绿叶克数 --多样性-水果克数 --折干豆克数 --折算来源（膳食指南互换 / 食物成分表 / 蛋白折算 / 模型估计），格数由脚本算。晚餐后窗口（钟点表的晚餐、睡前两段）记今天的餐，返回里还多一块「全天建议」：「接下来怎么吃」的逐字行（蛋白没到目标 → 深蓝、纤维没到推荐量 → 浅蓝、都到位 → 「今天都到位了。」），回复里照念，不给明天的建议。另有两处收紧：当天要有晚餐记录才做全天计算（只有睡前、没有晚餐不触发）；全天建议写入时，当天还没兑付的单餐建议自动标「已被替换」（返回里「已被替换」一栏），单日上限的名额跟着让出来。返回里还带「回复稿」：逐行的回复文字，段落固定（【这一餐】四行 →【今天的能量】一行，晚餐为【今天到现在】三行 →【深蓝 / 浅蓝】→【接下来怎么吃】），开头一句确认留给助手，其余照抄、不改写不删段；「接下来怎么吃」由脚本随本命令写进 data/饮食建议.jsonl（同一天取最新一条，最多 2 行，只说食物类别和份数），不再需要别的命令' },
  'meal precheck': { run: compute.mealPrecheckCmd, 权限: '只读', 期: '首期辅助', 说明: '记一餐预检（只读）：识别以前先拿照片拍摄时间和归餐结果，读不到时间好把「时间」并进那一轮追问。参数：--照片（可多次），或 --发生时间 + --时间来源（用户说了时间时）；可选 --确认日期。返回「结果」三选一：有时间（带发生时间、时间来源、记在、归属日期、归到）/ 需要确认日期（照片早于前天，带「回复原话」）/ 需要问时间（带原因、读到的情况、默认记在这一天）。判断和 meal add 写入是同一份；不建目录、不写文件' },
  'day complete': { run: write.dayComplete, 权限: '写', 期: '首期', 说明: '记下用户对某一天「记全了没有」的确认' },
  'product add': { run: write.productAdd, 权限: '写', 期: '首期', 说明: '记一份产品服用（拍一张产品卡 = 一份）。写入前查两道，拒绝都不写入：先查档案标了乳过敏而拍的是深蓝（在问时间之前，直接拒）；时间定下来以后查这一天已记到单日上限。发生时间不传时取照片的拍摄时间（晚于现在的当作没有；早于前天的先返回 photo_date_confirm，要用户确认）；要取当前时间传 --发生时间 now。深蓝、浅蓝都返回算在哪一餐（归到）。晚餐后窗口记今天的产品，返回里还带「全天建议」：「接下来怎么吃」的逐字行，按写入后的全天重算，回复里照念（当天要有晚餐记录，没有晚餐不写）。全天建议写入时返回里另带「回复稿」：重算后的全天状态两三行（不含能量、不出段标题），照抄不改写' },
  'supplement add': { run: write.supplementAdd, 权限: '写', 期: '第二期', 说明: '记一种用户自己在吃的补剂' },
  'suggest add': { run: write.suggestAdd, 权限: '写', 期: '首期', 说明: '记一条建议。同日同款可以叠加；已记加已建议会超过单日上限就拒绝，拒绝话是单独的一句，说清已记、已建议各几份' },
  'suggest status': { run: write.suggestStatus, 权限: '写', 期: '首期', 说明: '改一条建议的状态（已服用 / 已取消 / 被替代。「已被替换」只由写入命令在全天建议落账时自动追加，人工入口不收：传了报 invalid_arg）' },
  'suggest list': { run: suggestList, 权限: '只读', 期: '首期', 说明: '列出建议和各自的当前状态' },
  'weight add': { run: write.weightAdd, 权限: '写', 期: '首期', 说明: '记一次称重（体重卡）：体重、体脂率、腰围三选一必填，体脂率、腰围只在用户主动说时传。--体重 按用户报的单位传（--报数单位 kg / 斤，报斤的脚本按 ÷2 存 kg）；没传单位时脚本按 kg 理解，数字明显像斤的报 unit_confirm，让助手问一句再记。时间照饮食、产品那一套判断，但没有拍摄时间不问：取当前时间、标推定；要记现在传 --发生时间 now。写入后脚本判体重联动：参考体重的 BMI 和基准差 ≥ 1、或跨过 BMI 24 / 28 时自动追加档案快照，返回的「联动」带新旧能量档和蛋白区间（回复里照说，不说人群名称）；用户说「目标先不变」传 --目标不变 true（可不带数），恢复原基准并压住自动更新；用户要求更新传 --更新目标 true。参考体重到达目标体重时返回「到目标了」带要问的原话，两周内问过不再问。更正、撤销复用 correct' },
  correct: { run: write.correctRecord, 权限: '写', 期: '首期', 说明: '更正一条记录：追加新的一条，旧的不动。产品服用的记录每次更正都查单日上限（只改时间也查）；乳过敏只拦把别的产品改成深蓝，深蓝的记录只改时间放行。体重记录更正后返回「联动复查」。饮食的多样性克数（--多样性-绿叶克数 --多样性-水果克数 --折干豆克数 --折算来源）也可以更正，没传的原样保留。饮食、产品服用的更正落在晚餐后窗口时，返回里还带「全天建议」（按更正后的数据重写的「接下来怎么吃」；当天要有晚餐记录才重写）。饮食更正的返回里带「回复稿」（照记一餐的格式：这一餐 / 今天的能量 / 深蓝浅蓝 / 接下来怎么吃，照抄）；晚餐后窗口重算写入的产品更正带「回复稿」（全天状态两三行）。不过就不更正。带 --撤销 true 时是撤销：追加一条撤销记录，旧的不动，读取时不再计入（产品服用、体重可以撤销）' },
  list: { run: compute.listCmd, 权限: '只读', 期: '首期辅助', 说明: '列出记录' },
  get: { run: compute.getCmd, 权限: '只读', 期: '首期辅助', 说明: '按编号看一条记录' },
  ledger: { run: compute.ledgerCmd, 权限: '只读', 期: '首期', 说明: '某一天的当日账本（只算不写）' },
  'check-ul': { run: compute.checkUlCmd, 权限: '只读', 期: '首期', 说明: '某一天的 UL 核对（只算不写；未制定 UL 的项不比较）' },
  plan: { run: compute.planCmd, 权限: '只读', 期: '首期', 说明: '前 6 天（不含今天）的逐日材料（只算不写）：每天是否够两餐（完整日 = 至少两次正餐打卡，加餐、深蓝浅蓝不算）、正餐数、三条的段、每餐蛋白 / 膳食纤维估算与时间、深蓝浅蓝打卡时间和份数、多样性格数。只给材料，不下结论；写「明天怎么调整」先跑它。示例名 bw week 已被第二期周报占用，所以叫 plan' },
  pace: { run: compute.paceCmd, 权限: '只读', 期: '首期', 说明: '建档「节奏」一问的三档问话（只算不写，不读 data/）。参数：--性别 --身高 --当前体重 --活动档 --目标体重。按现有三档规则现算每档「每天少吃约 X 千卡」（平衡热量 − 档位中点取整），问话逐字在返回的「问话」里（A/B/C 按少吃从小到大，末行「之后随时可以改。」），字母 → 档名的对照在「档」里，选完映射成 --所选档；不写周数、不写每周减重量。目标体重 ≥ 当前体重时不出三档（「方向」是 维持或增重，由助手问想维持还是增重）；没有减重空间时「没有减重空间」是 true，说明在「说明」里' },
  'plan add': { run: write.planAdd, 权限: '写', 期: '首期', 说明: '落盘「明天怎么调整」：六块各一行一个 --参数（--能量 --蛋白 --膳食纤维 --明天的深蓝浅蓝 --吃得多样吗 --打卡），一行传一次、可重复，先写的在上；行首可带色标 [hp] / [rg] / [hb] / [mute] / [dim]。依据日期脚本自己算（前 6 天，bw plan 同一份材料）。写入前两道检查：逐行查数值单位词（克 / 千卡 / kcal / 大卡 / 卡路里，命中拒绝）；前 6 天没有完整日时只收「打卡」一块，有完整日时六块每块至少一行。用户确认全天（「今天就这些了」）或主动问「这几天吃得怎么样 / 明天怎么吃」时调用；框架见 references/近7天分析框架.md', },
  week: { run: compute.weekCmd, 权限: '只读', 期: '第二期', 说明: '周报（只算不写）' },
  month: { run: compute.monthCmd, 权限: '只读', 期: '第二期', 说明: '月报（只算不写）' },
  view: { run: compute.viewCmd, 权限: '写', 期: '首期', 说明: '手动兜底：重新生成派生文件和健康面板数据。平时写入命令成功后已经自动重建，不必运行；健康面板打不开、数据文件丢了或内容不对时运行一次，结果和自动重建一样' },
  validate: { run: compute.validateCmd, 权限: '只读', 期: '首期', 说明: '校验 data/ 里的全部记录' }
};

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
  'supplement-add': 'supplement add',
  'suggest-add': 'suggest add',
  'suggest-status': 'suggest status',
  'suggest-list': 'suggest list',
  'rules-add': 'rules add'
};

function suggestList(ctx, opts) {
  return compute.listCmd(ctx, Object.assign({}, opts, { 类型: ['建议'] }));
}

function helpCmd() {
  // 第二期命令：已经写好，但第二期才启用。列出来是让人知道有这些命令，首期的对话不调用。
  const second = Object.keys(COMMANDS).filter((name) => COMMANDS[name].期 === '第二期');
  return {
    说明: '每个命令输出一行 JSON：成功 {ok: true, data: …}，失败 {ok: false, error: {code, message, 详情}}。参数都写成 --参数名 值；值里有空格或特殊符号时用单引号包住。不要走标准输入传数据。用户数据只由本脚本读写。权限为「写」的命令（init、view 除外）写入成功后自动重建派生文件和健康面板，返回里带「查看页已更新」和「查看页」（健康面板文件的路径，键名沿用旧名）；「查看页已更新」是 false 时记录已经写入，回复照常，另加一句返回里「回复时加一句」的那句话。',
    分期: '「期」为第二期的命令已经写好，但第二期才启用，首期不调用：' + second.join('、'),
    数据目录: '数据目录的位置由 lib/datadir.js 决定：--data-dir（只给测试用）→ 环境变量 BWH_DATA_DIR → ~/.bwh/settings.json 的 data_dir → 插件里的默认值 ~/BWH健康记录',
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
  process.stdout.write(JSON.stringify(obj) + '\n');
  process.exitCode = code;
}

function main() {
  const parsed = a.parseArgv(process.argv.slice(2));
  const opts = parsed.opts;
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
  let dataDir = null;
  let dataDirSource = null;
  if (def.权限 === '只读' || def.权限 === '写') {
    const resolved = datadir.resolveDataDir(opts, SKILL_DIR);
    dataDir = resolved.dir;
    dataDirSource = resolved.来源;
  }
  const ctx = { skillDir: SKILL_DIR, schema, dataDir, dataDirSource };
  const data = def.run(ctx, opts);
  // 写入成功才走到这里（写入失败在 def.run 里抛错）。重建失败不往外抛，只在返回里标出来：记录已经写进 data/。
  emit({ ok: true, data: def.权限 === '写' && !NO_AUTO_REBUILD.has(cmd.name) ? Object.assign({}, data, rebuild.afterWrite(ctx)) : data }, 0);
}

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
