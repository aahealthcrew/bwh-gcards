// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 写入命令：档案、饮食、日确认、产品服用、补剂、建议、建议状态变更、更正、撤销。
// 规则：所有写入先校验 schema.json，通过再复制照片和追加 JSONL；旧行从不改写。
// 分期（以 `bw.js` 每个命令的「期」为准）：只有 supplementAdd 是第二期命令（第二期，首期不调用），代码已经写好、测试能过，留着不删。
// suggestAdd、suggestStatus（营养卡）是首期命令，和其余的写入命令一样。

const fs = require('fs');
const path = require('path');
const { DataError, ensureDataDir } = require('./datadir');
const store = require('./store');
const { validateRecord } = require('./schema');
const photos = require('./photos');
const q = require('./query');
const { nowIso, dayStart, makeId, today, addDays, belongDate, parseDt } = require('./time');
const a = require('./args');
const users = require('./users');
const targets = require('./targets');
const ledger = require('./ledger');
const dayEnergy = require('./day_energy');
const weightLib = require('./weight');
const panel = require('./panel');
const analysis = require('./analysis');
const reply = require('./reply');
const { loadParams, loadUl } = require('./params');

const CATEGORIES = ['蛋白类', '主食', '蔬菜', '水果', '乳制品'];
const NUTRIENTS = ['能量', '蛋白', '碳水', '脂肪', '膳食纤维'];
// 识别自检的参数。
// 自检是助手在识别时自己做的：按产能营养素折算一次能量、和估的能量比，对不上就看第二遍照片、重新评估一次。
// 脚本只把它报上来的结果照存：不折算、不比较、不改「估算」（脚本不算能量、不改营养数）。
const SELF_CHECK_FLAGS = ['自检-触发第二次', '自检-第一次能量', '自检-第一次蛋白', '自检-第二次能量', '自检-第二次蛋白', '自检-第二次仍没对上', '自检-原因'];

const PROFILE_STR = ['昵称', '性别', '运动习惯', '活动档', '目标方向', '所选档', '乳制品', '红肉', '素食', '外食比例', '睡眠', '期望时间', '变更说明', '体重来源', '头像'];
// 「头像」是枚举值（schema「头像id」）：按普通字符串收，枚举合法性由 assertValid 的 schema 校验管。
const PROFILE_INT = ['出生年份', '平时一天几餐'];
const PROFILE_NUM = ['身高', '当前体重', '腰围', '目标体重', '体脂率'];
// 排便规律：建档时问一句、可以跳过。只用于膳食纤维提醒，不和任何产品挂钩。
// 有没有体脂秤、有没有加餐、便秘：2026-12-06 起不再问（原来两轮生活习惯选填题删掉了）。字段留着，旧档案里有这些的照旧有效。
const PROFILE_BOOL = ['有没有体脂秤', '有没有加餐', '便秘', '排便规律'];
const ALLERGY_BOOL = ['乳', '乳糖不耐受', '大豆'];

// 头像默认分配：按首条档案 id 做稳定散列，从 12 个里挑一个。
// 算法与页面头像包的 BWHAvatar.pickDefault 一致（h = h*31 + 码点，无符号 32 位，取模），
// 两边对同一个 id 必须算出同一个头像（测试核对）。id 清单只从 schema 枚举「头像id」拿（单一出处）；
// 枚举缺失时返回 undefined，调用方就不写这个字段（等同老行为，不报错）。
function defaultAvatarId(schema, seed) {
  const ids = schema && schema.枚举 && schema.枚举['头像id'];
  if (!Array.isArray(ids) || !ids.length) return undefined;
  let h = 0;
  for (const ch of String(seed)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return ids[h % ids.length];
}

function fileOf(dataDir, schema, type) {
  return path.join(dataDir, 'data', schema.记录[type].文件);
}

function makeCommon(schema, type, fields) {
  const recTime = fields.记录时间 || nowIso();
  return {
    id: makeId(schema.记录[type].id前缀, recTime),
    类型: type,
    发生时间: fields.发生时间,
    记录时间: recTime,
    时间来源: fields.时间来源 === undefined ? null : fields.时间来源,
    状态: fields.状态,
    更正自: fields.更正自 === undefined ? null : fields.更正自,
    照片: fields.照片 || [],
    子项目: 'BLUEWEIGHT',
    schema: schema.版本
  };
}

function assertValid(schema, type, rec) {
  const errors = validateRecord(schema, type, rec);
  if (errors.length) {
    throw new DataError('schema_invalid', '记录不符合 schema.json，没有写入', { 类型: type, 错误: errors });
  }
}

// 饮食和产品服用记录的发生时间。按顺序取，取到就停：
//   ① 用户说明：传了 --发生时间，必须同时传 --时间来源。--发生时间 可以写 now，由脚本换成当前时间（「刚喝的」「记不清、你估一个」）。
//      助手不自己运行取时间的命令；上传时间、发图的时间不当作发生时间。
//   ② 照片的拍摄时间（没传 --发生时间、带了 --照片 时）：要先过合理性检查。
//      晚于现在：当作没有拍摄时间，走 ③。
//      早于前天（拍的那天在 2 天以前）：写入前先问用户一句「这张照片是 12 月 2 日拍的，记在那天吗？」。用户确认后带 --确认日期 true 再调一次；说不是就走 ③。
//      今天、昨天、前天的直接用。
//      一次传多张照片取第一张的（产品卡一张一记，各取各的）。
//   ③ 都没有就拒绝写入（time_required）：让智能体去问用户一句（每条最多一次）。
//   ④ 用户说记不清、让估一个：产品用 --发生时间 now --时间来源 推定。记一餐不这样：
//      饭菜照片常是事后补发的，不改成 now：用户说了是哪一餐、又说不清几点的，按那一餐常见的钟点记，时间来源「按餐次推定」；
//      哪一餐都没说、照片也读不到时间：问一句（每条最多一次），问了出来也说不出的不推定，这一餐先不记。
// forMeal 为 true（记一餐）时，第 ③ 步的报错换成记一餐专用的一份：
//   话里写明这一餐没有记、需要问时间；「详情」里带「读到的情况」（读的是哪张照片、什么格式、有没有读到拍摄时间）和「怎么接着记」。
//   助手照着改、照着问，不用另外运行 photo time 再看一遍照片。产品服用那一份报错一字不改。
// 发生时间的「决定」：只判断，不抛 time_required / photo_date_confirm。meal precheck（只读预检：
// 识别以前先拿照片拍摄时间和归餐结果，缺时间好并进那一轮追问）
// 和写入路径共用这一份判断，规则一字不差：
//   { kind: 'ok', 发生时间, 时间来源 } —— 时间定下来了
//   0.3.16 起（互动类型与数据流 v1.0 §4.1，负责人 2026-12-21 定稿）：三种记录（饮食、产品服用、体重）
//   一律用「助手收到消息的时间」，不再读照片拍摄时间。用户说了时间（--发生时间 / --钟点）就用用户说的；
//   什么都没说 → 当前时间，时间来源标「推定」。旧的读 EXIF、早于前天先问（photo_date_confirm）的路径不再走：
//   photos.js 的 photoTime 读取代码保留不调用（bw photo time 辅助命令还在，按需显式用）。
//   凌晨 4 点日界线不变（belongDate）。
//   仍会拒绝的两类输入错误：--发生时间 和 --时间来源 不成对；--钟点 写法不对。
//   --钟点 还没到（用户说的钟点晚于现在）仍按「需要问时间」处理：那是用户说明的时间，不能悄悄改掉。
function resolveEventTimeDecision(opts, photoFiles) {
  // --钟点 和 --发生时间 / --时间来源 互斥：放在最前面卡住，不然下面 --发生时间 的分支会把它盖过去（R1 甲-3）
  if (a.has(opts, '钟点')) {
    if (a.has(opts, '发生时间')) {
      throw new DataError('invalid_arg', '--钟点 和 --发生时间 不能同时传：用户只说了钟点传 --钟点 HH:MM；说了日期或「昨天 / 补」才传 --发生时间', { 参数: '钟点' });
    }
    if (a.has(opts, '时间来源')) {
      throw new DataError('invalid_arg', '--钟点 不带 --时间来源：钟点来自用户说明，脚本自动标', { 参数: '钟点' });
    }
  }
  if (a.has(opts, '发生时间')) {
    const dt = a.parseDtArg(a.one(opts, '发生时间'), '--发生时间');
    if (!a.has(opts, '时间来源')) {
      throw new DataError('missing_arg', '传了 --发生时间，必须同时传 --时间来源（用户说明 / 推定）', { 参数: '时间来源' });
    }
    return { kind: 'ok', 发生时间: dt, 时间来源: a.one(opts, '时间来源') };
  }
  if (a.has(opts, '时间来源')) {
    throw new DataError('missing_arg', '只传 --时间来源 没有用：请同时传 --发生时间；不传发生时间时，时间由脚本取收到消息的时间', { 参数: '发生时间' });
  }
  // 用户只说钟点、没说日期：日期由脚本算，不让助手自己推（R1 甲-3）。
  // 取当前归属日（凌晨 4 点日界线）里该钟点的那一时刻：已经过去（不晚于现在）就用它，时间来源标「用户说明」；
  // 还没到（钟点晚于现在）按缺时间处理，照原规则问一句。
  if (a.has(opts, '钟点')) {
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(a.one(opts, '钟点')).trim());
    if (!m) {
      throw new DataError('invalid_arg', '--钟点 写成 HH:MM（24 小时制），例如 08:05', { 参数: '钟点', 值: a.one(opts, '钟点') });
    }
    const hh = String(Number(m[1])).padStart(2, '0');
    const mi = String(Number(m[2])).padStart(2, '0');
    const candidate = parseDt(belongDate(nowIso()) + 'T' + hh + ':' + mi + ':00');
    if (candidate && q.compareTime(candidate, nowIso()) <= 0) {
      return { kind: 'ok', 发生时间: candidate, 时间来源: '用户说明' };
    }
    return { kind: 'need', 原因: '用户说的钟点还没到（' + hh + ':' + mi + '，现在是 ' + nowIso().slice(11, 16) + '）', extra: { 钟点: hh + ':' + mi }, 读到的情况: null, 默认记在这一天: today() };
  }
  // 用户没说时间：一律用收到消息的时间（v1.0 §4.1）。照片不再读拍摄时间——photoFiles 在这里不看了，
  // 照片的复制归档（planPhotos）仍用这个时间。
  return { kind: 'ok', 发生时间: nowIso(), 时间来源: '推定' };
}

// 写入路径：把上面的「决定」翻成报错（time_required，只剩「用户说的钟点还没到」这一种）。
// forMeal 为 true（记一餐）时，报错换成记一餐专用的一份：话里写明这一餐没有记、需要问时间。
function resolveEventTime(opts, photoFiles, forMeal) {
  const d = resolveEventTimeDecision(opts, photoFiles);
  if (d.kind === 'ok') return { 发生时间: d.发生时间, 时间来源: d.时间来源 };
  const details = Object.assign({ 原因: d.原因, 当前时间: nowIso() }, d.extra || null);
  if (!forMeal) {
    throw new DataError(
      'time_required',
      '不知道发生时间：' + d.原因 + '。请先问用户（问到就记「用户说明」）；用户说记不清、同意估时间时，用 --发生时间 now --时间来源 推定',
      details
    );
  }
  throw new DataError('time_required', '这一餐没有记，需要问时间：' + d.原因 + '。问到以后照用户说的传 --发生时间 和 --时间来源 再调一次。', Object.assign(details, {
    怎么接着记: {
      '用户的话里有时间或餐次': '原样再调一次，加上 --发生时间 <时间> --时间来源 用户说明；只有餐次（如「中午的」）、或说的是「刚吃完」，写 --发生时间 now --时间来源 用户说明'
    },
    时间的写法: 'YYYY-MM-DDTHH:mm:ss（本机当地时间，不用写时区），或写 now'
  }));
}

// 产品服用的取时（0.3.13 起不再问「几点喝的」；0.3.16 起一律用收到消息的时间，不读照片拍摄时间）：
//   显式传时间（--发生时间 / --钟点）的行为一字不变——--钟点 还没到照旧返回 time_required 先问一句，
//   那是用户说明的时间，不能悄悄改成当前时间；
//   其余（用户没说时间，有没有照片都一样）→ 记收到消息的时间、标「推定」。
//   返回里带「推定」和「推定原因」，productAdd 据此在返回里给「时间一句」，回复里说一句记在几点、不对可以改。
function resolveProductTime(opts, photoFiles) {
  const d = resolveEventTimeDecision(opts, photoFiles);
  if (d.kind === 'ok') {
    // 收到消息的时间（用户没说时间）也是「推定」：productAdd 据此给「时间一句」，回复里说一句记在几点、不对可以改
    if (d.时间来源 === '推定') return { kind: 'ok', 发生时间: d.发生时间, 时间来源: d.时间来源, 推定: true, 推定原因: '用户没说时间，按收到消息的时间记' };
    return d;
  }
  // 用户只说了钟点但还没到：这是用户说明的时间，照旧返回 time_required 先问，不悄悄改记当前时间
  if (d.extra && d.extra.钟点) return resolveEventTime(opts, photoFiles);
  return { kind: 'ok', 发生时间: nowIso(), 时间来源: '推定', 推定: true, 推定原因: d.原因 };
}

// meal precheck 的返回（只读预检，bw.js 注册为「meal precheck」，compute.js 的 mealPrecheckCmd 调这里）。
// 0.3.16 起（v1.0 §4.1 一律用收到消息的时间）预检基本只剩「有时间」一种：时间不是问题，
// 速查的记一餐顺序里也不再跑预检。命令保留不删（不删旧命令）：带照片跑一次仍返回
// 收到时间 / 用户时间的归餐结果（记在、归属日期、归到），给想先看一眼归餐的场景用；
// 用户只说了还没到的钟点时仍返回「需要问时间」。
function mealPrecheckData(opts, photoFiles, skillDir) {
  const d = resolveEventTimeDecision(opts, photoFiles);
  if (d.kind === 'ok') {
    const out = { 结果: '有时间', 发生时间: d.发生时间, 时间来源: d.时间来源 };
    let slot = null;
    try { slot = targets.clockSlot(d.发生时间, targets.loadCalc(skillDir)); } catch (e) { slot = null; }
    if (slot !== null) Object.assign(out, whereWords(d.发生时间, slot));
    else Object.assign(out, { 归属日期: belongDate(d.发生时间), 说明: '归哪一餐算不出来（钟点表配置读不到）；写入时脚本还会再算一次' });
    return out;
  }
  return {
    结果: '需要问时间',
    原因: d.原因,
    默认记在这一天: d.默认记在这一天,
    怎么接着记: '用户说的钟点还没到：问一句是不是这个钟点、或几点吃的，照用户说的传 --发生时间 和 --时间来源'
  };
}

// 发生时间不能是将来的日子（防止年份或月份写错）
function assertNotFuture(dt) {
  const day = dt.slice(0, 10);
  const t = nowIso().slice(0, 10);
  if (day > t) {
    throw new DataError('future_time', '发生时间在将来：' + dt + '。记录的是已经吃过 / 喝过的，请核对时间', { 发生时间: dt, 今天: t });
  }
}

// 一张照片是什么格式：看文件开头的几个字节，不看扩展名（贴进对话的图、改过名的图，扩展名常对不上）。
// 只给「读到的情况」用，不改变脚本怎么读照片；看不出来时照实说看不出来。
function imageKind(file) {
  const head = Buffer.alloc(12);
  try {
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, head, 0, 12, 0); } finally { fs.closeSync(fd); }
  } catch (e) {
    return '读不出来';
  }
  const text = (from, to) => head.toString('latin1', from, to);
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'JPEG';
  if (text(1, 4) === 'PNG') return 'PNG';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'WebP';
  if (text(0, 4) === 'GIF8') return 'GIF';
  if (head[0] === 0x42 && head[1] === 0x4d) return 'BMP';
  if (text(4, 8) === 'ftyp') return text(8, 12) === 'avif' ? 'AVIF' : 'HEIC / HEIF 一类';
  if ((text(0, 2) === 'II' || text(0, 2) === 'MM') && (head[2] === 42 || head[3] === 42)) return 'TIFF';
  const ext = path.extname(file).toLowerCase();
  return ext ? '认不出的格式（扩展名 ' + ext + '）' : '认不出的格式';
}

// 准备复制照片。byDayBoundary 为 true（饮食、产品服用）时目录按归属日期：0 点到 3 点 59 分的放在前一天的目录里。
// 档案、补剂按发生时间的日期。已经存下的照片不搬。
function planPhotos(dataDir, files, dt, 类别, byDayBoundary) {
  const date = byDayBoundary ? belongDate(dt) : dt.slice(0, 10);
  const hhmm = dt.slice(11, 16).replace(':', '');
  const plans = [];
  files.forEach((f, i) => {
    if (!fs.existsSync(f) || !fs.statSync(f).isFile()) {
      throw new DataError('photo_not_found', '找不到照片文件：' + f, { 文件: f });
    }
    plans.push(photos.planPhoto(dataDir, f, { date, hhmm, 类别 }, i));
  });
  return plans;
}

function commitPhotos(plans) {
  for (const p of plans) photos.commitPhoto(p);
}

function checkMealPhotoDupes(all, plans, excludeId) {
  const seen = new Set();
  for (const p of plans) {
    if (seen.has(p.sha256)) {
      throw new DataError('duplicate_photo', '同一次写入里传了两张一模一样的照片，没有写入', { 文件: p.src, sha256: p.sha256 });
    }
    seen.add(p.sha256);
  }
  const meals = q.effective(all, '饮食');
  for (const p of plans) {
    for (const m of meals) {
      if (excludeId && m.id === excludeId) continue;
      if (Array.isArray(m.照片摘要) && m.照片摘要.includes(p.sha256)) {
        throw new DataError('duplicate_photo', '这张餐食照片已经记过了（不重复记录）', {
          已有记录: m.id, 餐次: m.餐次, 发生时间: m.发生时间, 文件: p.src, sha256: p.sha256
        });
      }
    }
  }
}

function chainIds(all, rec) {
  const ids = new Set();
  const byId = new Map();
  for (const r of all) if (r && r.id) byId.set(r.id, r);
  let cur = rec;
  for (let i = 0; cur && i < 100; i++) {
    ids.add(cur.id);
    cur = typeof cur.更正自 === 'string' ? byId.get(cur.更正自) : null;
  }
  return ids;
}

function applyProfileFlags(target, opts) {
  let changed = false;
  for (const k of PROFILE_STR) {
    if (a.has(opts, k)) { target[k] = a.one(opts, k); changed = true; }
  }
  for (const k of PROFILE_INT) {
    if (a.has(opts, k)) { target[k] = a.parseIntStrict(a.one(opts, k), '--' + k); changed = true; }
  }
  for (const k of PROFILE_NUM) {
    if (a.has(opts, k)) { target[k] = a.parseNum(a.one(opts, k), '--' + k); changed = true; }
  }
  for (const k of PROFILE_BOOL) {
    if (a.has(opts, k)) { target[k] = a.parseBool(a.one(opts, k), '--' + k); changed = true; }
  }
  const hasAllergy = ALLERGY_BOOL.some((k) => a.has(opts, '过敏-' + k)) || a.has(opts, '过敏-其他');
  if (hasAllergy) {
    if (!target.过敏 || typeof target.过敏 !== 'object') target.过敏 = {};
    else target.过敏 = Object.assign({}, target.过敏);
    for (const k of ALLERGY_BOOL) {
      if (a.has(opts, '过敏-' + k)) { target.过敏[k] = a.parseBool(a.one(opts, '过敏-' + k), '--过敏-' + k); changed = true; }
    }
    if (a.has(opts, '过敏-其他')) { target.过敏.其他 = a.one(opts, '过敏-其他'); changed = true; }
  }
  return changed;
}

// 档案快照写「活动系数 / 活动档来源」的统一规则：
// 显式改 --活动档、或快照还没有锁定系数（含从老快照继承来但没继承到系数）时，按当前活动档写现行系数；
// 否则沿用 prev 的锁定系数。老快照升级当天第一次走任意写入时也会锁到新系数。
function lockActivityCoefficient(ctx, body, prev, explicitActivityChanged) {
  if (!body || !body.活动档) return;
  let calc;
  try { calc = targets.loadCalc(ctx.skillDir); } catch (e) { return; }
  const coeff = calc.活动系数[body.活动档];
  if (typeof coeff !== 'number') return;
  const prevLocked = prev && typeof prev.活动系数 === 'number';
  if (explicitActivityChanged || typeof body.活动系数 !== 'number' || !prevLocked) {
    body.活动系数 = coeff;
  }
  if (explicitActivityChanged) {
    body.活动档来源 = prev ? '用户自选' : '建档自选';
    delete body.换档步;
    if (body.自动换档暂停 !== undefined) body.自动换档暂停 = false;
  } else if (!body.活动档来源) {
    body.活动档来源 = '建档自选';
  }
}

// 升级说明句（定义 5.2.2 逐字）：A～B / C～D 取用户当前所选能量档（没有则退回体重维持带）的上下沿，显示取整到十位。
function coefficientUpgradeSentence(oldProfile, newProfile, calc) {
  try {
    const oldSlot = targets.computeTargets(oldProfile, calc);
    const newSlot = targets.computeTargets(newProfile, calc);
    if (!oldSlot.可用 || !newSlot.可用) return null;
    const o = oldSlot.所选 || oldSlot.档位.体重维持;
    const n = newSlot.所选 || newSlot.档位.体重维持;
    if (!o || !n) return null;
    const r10 = (x) => Math.round(x / 10) * 10;
    return '每日目标的算法更新了，你的每日能量从约 ' + r10(o.下沿) + '～' + r10(o.上沿) + ' 千卡调到约 ' + r10(n.下沿) + '～' + r10(n.上沿) + ' 千卡。';
  } catch (e) {
    return null;
  }
}

// 写命令成功落库后（重建派生前）调用：当前档案快照仍没有「活动系数」时，追加一条锁定新系数的迁移快照。
// 快照「记录时间」是现在，profileOn 按生效日期取快照，因此迁移日以前的历史日期仍读旧快照（25 / 30），账本不变。
// 只读命令不调用本函数（守住只读不改 data 红线）。
function ensureCoefficientMigration(ctx) {
  if (!ctx.dataDir || !fs.existsSync(ctx.dataDir)) return null;
  const info = { dir: ctx.dataDir };
  const loaded = q.loadData(info.dir);
  const all = q.withStatus(loaded.records);
  const cur = q.currentProfile(all);
  if (!cur || cur.活动系数 !== undefined || !cur.活动档) return null;
  let calc;
  try { calc = targets.loadCalc(ctx.skillDir); } catch (e) { return null; }
  const coeff = calc.活动系数[cur.活动档];
  if (typeof coeff !== 'number') return null;
  const sentence = coefficientUpgradeSentence(cur, Object.assign({}, cur, { 活动系数: coeff }), calc);
  if (!sentence) return null;
  const now = nowIso();
  const rec = appendWeightSnapshot(ctx, info, all, {
    活动系数: coeff,
    活动档来源: cur.活动档来源 || '建档自选',
    触发: '系数更新',
    变更说明: '活动系数更新为24/28'
  }, now);
  return { 升级提示: sentence, 记录: rec };
}

// ---------- 1. profile set ----------
function profileSet(ctx, opts) {
  a.checkAllowed(opts, [...PROFILE_STR, ...PROFILE_INT, ...PROFILE_NUM, ...PROFILE_BOOL, '过敏-乳', '过敏-乳糖不耐受', '过敏-大豆', '过敏-其他', '发生时间', '照片', '照片类别', '不继承']);
  const info = ensureDataDir(ctx.dataDir);
  const loaded = q.loadData(info.dir);
  const all = q.withStatus(loaded.records);
  const prev = a.flagBool(opts, '不继承', false) ? null : q.currentProfile(all);

  const body = {};
  if (prev) {
    for (const k of Object.keys(ctx.schema.记录.档案.专有字段)) {
      // 「触发」不继承：它是体重联动写快照时的标记，人工改档案没有触发
      if (prev[k] !== undefined && k !== '变更说明' && k !== '触发') {
        body[k] = k === '过敏' ? Object.assign({}, prev[k]) : prev[k];
      }
    }
  }
  const changed = applyProfileFlags(body, opts);
  lockActivityCoefficient(ctx, body, prev, a.has(opts, '活动档'));
  // 多用户：昵称本机唯一（去首尾空格、不分大小写）。改成别人在用的名字拒绝（新建用户在 users.js 里查重）。
  if (a.has(opts, '昵称') && String(a.one(opts, '昵称')).trim() && ctx.registry && ctx.rootDir) {
    const want = String(a.one(opts, '昵称')).trim().toLowerCase();
    const others = users.summaries(ctx.rootDir, ctx.registry).filter((r) => r.短码 !== ctx.userCode);
    const hit = others.find((r) => r.昵称 !== null && String(r.昵称).trim().toLowerCase() === want);
    if (hit) {
      throw new DataError('user_exists', '「' + a.one(opts, '昵称') + '」是本机另一位用户在用的昵称：请换一个。本机已有：' + others.map((r) => r.昵称 || r.短码).join('、'), null);
    }
  }
  if (!a.has(opts, '体重来源')) {
    // 体重来源：脚本自动填，不用调用方传——第一次建档「建档」，以后改档案「身份卡对话」。
    // 体重联动写的快照由 weightAdd 自己写「体重卡」，不走这里
    body.体重来源 = prev ? '身份卡对话' : '建档';
  }
  if (prev && !changed && !a.has(opts, '照片')) {
    throw new DataError('nothing_changed', '没有传任何要改的档案字段', null);
  }
  const now = nowIso();
  const dt = a.has(opts, '发生时间') ? a.parseDtArg(a.one(opts, '发生时间'), '--发生时间') : now;
  const photoFiles = a.many(opts, '照片');
  const plans = planPhotos(info.dir, photoFiles, dt, a.one(opts, '照片类别') || '其他卡');
  const rec = Object.assign(makeCommon(ctx.schema, '档案', { 发生时间: dt, 记录时间: now, 时间来源: null, 状态: '有效', 照片: plans.map((p) => p.相对路径) }), body);
  // 头像默认分配：档案还没有「头像」时按首条档案 id 稳定散列补一个，跟着这份快照一起写入。
  // 种子是「首条档案 id」：目录里已有档案就用首条的（--不继承 从头重建也如此——旧记录还在，同一首条 id 永远同一个头像）；
  // 真正的第一次建档还没有首条档案，用这条快照自己的 id 当种子。建档收尾助手只说一句「给你配了个〈名称〉头像」，不单独问。
  // 调用方显式传了 --头像 时不覆盖。补头像不算一次「改动」（不参与上面 nothing_changed 的判断）：老档案要等有真实修改时才跟着写入。
  if (rec.头像 === undefined) {
    const tl = q.profileTimeline(all);
    const seed = tl.length ? tl[0].r.id : rec.id;
    const av = defaultAvatarId(ctx.schema, seed);
    if (av) rec.头像 = av;
  }
  assertValid(ctx.schema, '档案', rec);
  commitPhotos(plans);
  store.append(fileOf(info.dir, ctx.schema, '档案'), [rec]);
  const out = { 记录: rec, 继承自: prev ? prev.id : null, 文件: 'data/' + ctx.schema.记录.档案.文件 };
  // v1.0 §3.3 口头改档案：写新档案快照后，回复加固定一句「每日目标已按新档案更新」，不出数字。
  // 第一次建档（prev 为 null）不带——建档有自己的收尾和首次评估句。
  if (prev) out.固定句 = '每日目标已按新档案更新';
  // 老快照用户在第一次写命令直接改档案时，这条新快照本身已完成系数迁移，同样给一次升级说明句
  if (prev && prev.活动系数 === undefined && typeof rec.活动系数 === 'number') {
    try {
      const sentence = coefficientUpgradeSentence(prev, rec, targets.loadCalc(ctx.skillDir));
      if (sentence) out.升级提示 = sentence;
    } catch (e) { /* 说明句算不出来不影响档案写入 */ }
  }
  return out;
}

// 一餐在回复里的说法：记成「加餐」的按钟点说成上午加餐 / 下午加餐，别的餐次原样。
// 配置读不出来时还叫「加餐」：记一餐（餐次是用户说的或按食物类型定的）不靠这份配置，不因为配置坏了记不成
function mealSlotName(餐次, iso, skillDir) {
  if (餐次 !== '加餐') return 餐次;
  try { return targets.mealLabel(餐次, iso, targets.loadCalc(skillDir)); } catch (e) { return 餐次; }
}

// 一份产品按钟点表算在哪一餐。配置读不出来时返回 null（回复里就不说「算在」那句）
function productSlotName(iso, skillDir) {
  try { return targets.clockSlot(iso, targets.loadCalc(skillDir)); } catch (e) { return null; }
}

// --自检-… ：meal add 里 --自检-触发第二次 每次必传（速查要求自检结果每次都传，
// 改为脚本强制，检查在 mealAdd 开头、取时间以前）；其余几个传了才存。
// 「自检」字段在 schema 里仍是选填：这条规则生效以前的记录没有它，照常能读、能校验。
// 没触发第二次评估时只传 --自检-触发第二次 false；触发了把第一次、第二次评估的能量和蛋白都传上。
// 「第二次仍没对上」（第二次评估以后仍对不上的标记）和「原因」（回看后分项没问题、能量按折算结果写的原因）
// 只在触发了第二次评估时才有：没触发却传了，由 schema 那一层拒绝（validateRecord）。
// 这里只存不算：不检查传来的数合不合理（比如第二次评估和「估算」是不是一致）。
// 写法不对（不是数字、能量蛋白只传了一半）由 schema 那一层拒绝，和别的字段一样。
function parseSelfCheck(opts) {
  if (!SELF_CHECK_FLAGS.some((k) => a.has(opts, k))) return undefined;
  const out = {};
  if (a.has(opts, '自检-触发第二次')) out.触发第二次 = a.flagBool(opts, '自检-触发第二次', false);
  for (const nth of ['第一次', '第二次']) {
    const 能量 = '自检-' + nth + '能量';
    const 蛋白 = '自检-' + nth + '蛋白';
    if (a.has(opts, 能量) || a.has(opts, 蛋白)) {
      out[nth] = {};
      if (a.has(opts, 能量)) out[nth].能量 = a.parseNum(a.one(opts, 能量), '--' + 能量);
      if (a.has(opts, 蛋白)) out[nth].蛋白 = a.parseNum(a.one(opts, 蛋白), '--' + 蛋白);
    }
  }
  if (a.has(opts, '自检-第二次仍没对上')) out.第二次仍没对上 = a.flagBool(opts, '自检-第二次仍没对上', false);
  // 原因照传的存，不改写。空的由 schema 拒绝（字符串不能是空的）
  if (a.has(opts, '自检-原因')) out.原因 = a.one(opts, '自检-原因');
  return out;
}

// ---------- 记一餐的报错和返回 ----------
// 一条命令记完一餐：助手照 references/记一餐速查.md 拼命令；报错能照着改；写入成功的返回里带回复要用的内容，回复以前不再单独查账本、不读 scripts/。
// 识别规则（自检原文、约 15% 的触发线、最多两次）这里不碰；记录的格式（数据格式 1.0，一餐一行）也不变。
const MEAL_RETRY_RULE = '按报错改一次重试；第二次仍失败，告诉用户并停，不读代码。';
// 回复里要说「缺」的三类（project/营养卡.md「怎么回复」的单餐那一条）：蛋白类、主食、蔬菜里份数是 0 的
const MEAL_STRUCTURE_CATEGORIES = ['蛋白类', '主食', '蔬菜'];
// 记录里的字段名 → 命令行参数名。分类、估算（--蛋白类、--能量 …）的字段名就是参数名，不用列；列的是对不上的那些。
const MEAL_FIELD_FLAGS = {
  餐次: '餐次', 识别: '识别', 来源: '来源', 提交方式: '提交方式', 时间来源: '时间来源', 照片类别: '照片类别', 蛋白节点: '蛋白节点', 点评: '点评',
  份量状态: '份量状态', 进食比例: '进食比例', 份量依据: '份量依据',
  '自检.触发第二次': '自检-触发第二次',
  '自检.第一次.能量': '自检-第一次能量', '自检.第一次.蛋白': '自检-第一次蛋白',
  '自检.第二次.能量': '自检-第二次能量', '自检.第二次.蛋白': '自检-第二次蛋白',
  '自检.第二次仍没对上': '自检-第二次仍没对上', '自检.原因': '自检-原因'
};
function mealFieldFlag(field) {
  if (MEAL_FIELD_FLAGS[field]) return MEAL_FIELD_FLAGS[field];
  const dot = field.indexOf('.');
  return dot < 0 ? field : field.slice(dot + 1);
}

// schema 的一条问题 → 怎么改（一句话，带参数名和允许的值）
function mealFixHint(e) {
  const flag = '--' + mealFieldFlag(e.字段);
  if (e.问题.startsWith('只能是：')) {
    return flag + ' 只能是：' + e.问题.slice('只能是：'.length) + (e.字段 === '餐次' ? '（用户没说餐次、按食物类型也定不了时写 按钟点）' : '');
  }
  let m = /^不能小于 (.+)$/.exec(e.问题);
  if (m) return flag + ' 不能小于 ' + m[1] + '：只写数字，不带单位';
  m = /^不能大于 (.+)$/.exec(e.问题);
  if (m) return flag + ' 不能大于 ' + m[1];
  if (e.问题 === '不能是空的') return flag + ' 不能是空的：写上内容，或者去掉这个参数';
  m = /^自检\.(第一次|第二次)\./.exec(e.字段);
  if (e.问题 === '缺少这个字段' && m) return '--自检-' + m[1] + '能量 和 --自检-' + m[1] + '蛋白 要一起传，各一个数字';
  if (e.字段 === '自检.触发第二次' && e.问题 === '缺少这个字段') {
    return '--自检-触发第二次 每次必传：自检做了就传结果，没触发第二次评估传 --自检-触发第二次 false；触发了传 true，并把 --自检-第一次能量 --自检-第一次蛋白 --自检-第二次能量 --自检-第二次蛋白 四个一起传';
  }
  if (e.字段 === '份量状态' && e.问题 === '缺少这个字段') {
    return '--份量状态 每次必传：先看盘子，是完整的一份传 --份量状态 完整；已经吃过一部分传 --份量状态 吃过，并带 --进食比例（拍照前吃了多少的比例，0～1）和 --份量依据（如 拍照前已吃约一半）';
  }
  if (e.问题 === '缺少这个字段') return flag + ' 缺少：补上';
  if (e.字段 === '自检.第二次仍没对上' || e.字段 === '自检.原因') {
    return flag + ' 说的是第二次评估里的事：没触发第二次评估就去掉它；触发了要先传 --自检-触发第二次 true';
  }
  if (e.问题 === '应当是 true 或 false') return flag + ' 只能是 true / false';
  return flag + '：' + e.问题;
}

// 记一餐没通过 schema：错误码不变（仍是 schema_invalid，「错误」照旧列出字段和问题），话里改成照着能改的，另附「怎么改」「下一步」。
function mealSchemaError(errors) {
  const fixes = errors.map(mealFixHint);
  return new DataError('schema_invalid', '这一餐没有记。' + fixes.join('；'), {
    类型: '饮食',
    错误: errors,
    参数: [...new Set(errors.map((e) => '--' + mealFieldFlag(e.字段)))],
    怎么改: fixes,
    下一步: MEAL_RETRY_RULE
  });
}

// 写入成功以后，回复要用的内容：
//   这一餐：能量、蛋白的合计；类别份数；缺的类别（蛋白类、主食、蔬菜里份数是 0 的）；这一餐的槽的状态（能量、蛋白、纤维，照账本里的字）。
//   当日：这一餐归在哪一天，和那一天的「全天判断」（和 `bw ledger` 返回的是同一个对象：全天和各槽的状态）。
// 槽的状态只从账本取，这里不另算一遍，所以和 `bw ledger --日期 <归属日期>` 说的一定一样。
// 记成「加餐」的不进任何一槽，只计入全天；睡前的饭只看蛋白（能量、纤维只算进全天）；目标算不出来（档案缺项）时槽是 null，说明照账本的。
// 账本算不出来也不影响已经写入的记录：这时不带槽的状态，其余照常。
function mealReplyBlock(ctx, dataDir, rec, date) {
  const out = {
    这一餐: {
      能量: rec.估算.能量,
      蛋白: rec.估算.蛋白,
      类别份数: Object.assign({}, rec.分类),
      缺的类别: MEAL_STRUCTURE_CATEGORIES.filter((c) => !((rec.分类 && rec.分类[c]) > 0)),
      槽: null,
      槽的说明: null
    },
    当日: null,
    体重更新提示: null
  };
  // 体重联动：基准体重恰好在今天更新过、而这一餐是今天第一条记下的餐食时，
  // 回复开头加一句「今天起每日目标已按最新体重更新」。判的是写入时刻的数据，读的是档案时间线
  try {
    const allNow = q.withStatus(q.loadData(dataDir).records);
    const updatedToday = q.profileTimeline(allNow).some((it) => it.day === date && it.r.体重来源 === '体重卡' && it.r.触发 && it.r.触发 !== '撤回');
    if (updatedToday) {
      const earlier = q.effective(allNow, '饮食').filter((m) => q.belongDay(m) === date && q.compareTime(m.记录时间, rec.记录时间) < 0);
      if (!earlier.length) out.体重更新提示 = '今天起每日目标已按最新体重更新';
    }
  } catch (e) { /* 提示这一步出错不影响账本那部分 */ }
  if (rec.餐次 === '加餐') {
    out.这一餐.槽的说明 = '加餐只计入全天，不进任何一槽：这一条不说槽的状态';
  }
  try {
    const day = ledger.buildDay(q.withStatus(q.loadData(dataDir).records), date, loadParams(ctx.skillDir));
    const verdict = day.全天判断 || {};
    out.当日 = { 日期: date, 全天判断: verdict };
    // 默认档放不下、按「体重维持」兜底时的那一句说明：不空就带进回复，说一次
    out.默认档说明 = (day.能量槽 && day.能量槽.默认档说明) || null;
    const mine = rec.餐次 === '加餐' || !rec.蛋白节点 || !verdict.节点 ? null : verdict.节点[rec.蛋白节点];
    if (mine) {
      const slot = {};
      for (const k of ['能量', '蛋白', '纤维']) if (mine[k] !== null && mine[k] !== undefined) slot[k] = mine[k];
      out.这一餐.槽 = slot;
      if (rec.蛋白节点 === '睡前') out.这一餐.槽的说明 = '睡前这一餐只看蛋白；能量、纤维只算进全天';
    } else if (rec.餐次 !== '加餐') {
      out.这一餐.槽的说明 = verdict.说明 || '暂未覆盖';
    }
  } catch (e) {
    out.当日 = null;
    out.这一餐.槽 = null;
    out.这一餐.槽的说明 = '脚本算这一天的账时出错了（' + (e && e.message ? e.message : String(e)) + '）。记录已经写入；这次回复先不说槽的状态，其余照常，不重试、不读代码。';
  }
  return out;
}

// ---------- 单餐产品建议触发 ----------
// meal add 写入这一餐以后，用这一餐的最终估算值判两条线，判断全在这条命令里做：不新增工具调用，不让助手自己算。
//   蛋白线：这一餐估算蛋白 < 蛋白节点系数.下限 × 计算体重（config/calc.json；就是四个蛋白节点下限的那个数，不另起口径）
//           → 深蓝一份。
//   纤维线：这一餐估算膳食纤维 < 单餐触发.纤维下限 → 浅蓝一份。便秘用户的单餐纤维线也按同一个数。
// 只对早餐、午餐判：加餐、睡前不判；晚餐不判单餐线——晚餐记完按全天算，走 writeDinnerAdvice 的「全天建议」。
// 2026-12-18 起（产品提示原则，定稿 v0.2 §3.2）：触发只说明「能不能提」，还有前置——
//   当天这款已记 < 每日推荐量、当天还没提过（有一条款产品的建议记录就是提过，含已取消 / 已被替换的历史）；
//   UL、所选档上沿照旧作前置。都过了才写一条建议记录（「提了就写一条」就是「提过」的标记）。
//   每款产品一天最多提一次；原句只剩 panel.MEAL_ADVICE_SENTENCES 的两种，时间和份数的说法全部删除。
// 档案算不出计算体重：蛋白这一条不判，纤维照判。不是当天的餐（补发）：不给建议。
// 触发之后照 suggest add 同一套前置（assertSuggestionLimits）。被挡的不报错、更不让命令失败——这一餐已经记上了，
//   返回的「建议」块里写明被什么挡住（给助手看，不给用户念）。
// 过了的直接在本命令里把建议写进当日账本（建议记录，结构和 suggest add 的一样）。
// 更正（correct）改了蛋白、纤维、餐次或时间时重判这一餐：这一餐带来的建议按新结果撤回或保留，见 rejudgeMealAdvice。
const MEAL_TRIGGER_MEALS = ['早餐', '午餐'];
// 条件句（逐字原话）：回复里照这句原话说、不改写（速查「怎么回复」）。
// 定义在 panel.js（查看页悬停要用同一句话，单一出处），这里从那里取。
const MEAL_ADVICE_SENTENCES = panel.MEAL_ADVICE_SENTENCES;

// 判两条线。返回 { 触发, 未判, 系数, 计算体重 }：触发是 [{产品, 线, 线值, 摄入, 缺口}]，未判是 [{线, 原因}]。
// 线值先取整到两位再比较：0.4 × 计算体重这类小数系数直接乘会有浮点尾巴（0.4 × 60 = 24.000…4），
// 不取整的话「正好在线上」的一餐会被误判成低于线。配置读不到时触发为空、原因写进未判。
function judgeMealLines(ctx, all, rec, date) {
  const 未判 = [];
  let calc = null;
  try { calc = targets.loadCalc(ctx.skillDir); } catch (e) { calc = null; }
  if (!calc) {
    return { 触发: [], 未判: [{ 线: '蛋白、纤维', 原因: '计算配置读不到，单餐线这一餐没有判' }], 系数: null, 计算体重: null };
  }
  const fiberLine = calc.单餐触发 && typeof calc.单餐触发.纤维下限 === 'number' ? calc.单餐触发.纤维下限 : null;
  if (fiberLine === null) 未判.push({ 线: '纤维', 原因: 'config/calc.json 里没有「单餐触发.纤维下限」，纤维这条线这一餐没有判' });
  let calcWeight = null;
  const slot = targets.computeTargets(q.profileOn(all, date), calc);
  if (slot.可用 && typeof slot.计算体重 === 'number') calcWeight = slot.计算体重;
  let proteinLine = null;
  let 系数 = null;
  if (calcWeight === null) {
    未判.push({ 线: '蛋白', 原因: '档案里算不出计算体重，蛋白这条线这一餐不判；纤维照判' });
  } else {
    系数 = calc.蛋白节点系数 && typeof calc.蛋白节点系数.下限 === 'number' ? calc.蛋白节点系数.下限 : null;
    if (系数 === null) 未判.push({ 线: '蛋白', 原因: 'config/calc.json 里没有「蛋白节点系数.下限」，蛋白这条线这一餐没有判' });
    else proteinLine = Math.round(系数 * calcWeight * 100) / 100;
  }
  const 触发 = [];
  const 蛋白 = rec.估算 && typeof rec.估算.蛋白 === 'number' ? rec.估算.蛋白 : 0;
  const 纤维 = rec.估算 && typeof rec.估算.膳食纤维 === 'number' ? rec.估算.膳食纤维 : 0;
  if (proteinLine !== null && 蛋白 < proteinLine) {
    触发.push({ 产品: '深蓝', 线: '蛋白', 线值: proteinLine, 摄入: 蛋白, 缺口: Math.round((proteinLine - 蛋白) * 100) / 100 });
  }
  if (fiberLine !== null && 纤维 < fiberLine) {
    触发.push({ 产品: '浅蓝', 线: '纤维', 线值: fiberLine, 摄入: 纤维, 缺口: Math.round((fiberLine - 纤维) * 100) / 100 });
  }
  return { 触发, 未判, 系数, 计算体重: calcWeight };
}

// 单餐建议的「依据」怎么指回这一餐：前缀 + 餐记录编号。更正重判时靠它找出这一餐带来的建议（rejudgeMealAdvice）。
function suggestMealBasis(mealId, lines) {
  return '单餐触发：餐记录 ' + mealId + '；' + lines.join('；');
}
const SUGGEST_MEAL_BASIS_RE = /^单餐触发：餐记录 ([^\s；]+)/;

// meal add 返回里的「建议」块：判线 → 逐个过 suggest add 同一套核对 → 过了的写进当日账本 → 返回回复要用的单子。
// 核对和写入都用写入这一餐以后的数据（重新读一遍）：档上沿的检查要看到这一餐自己的能量。
// 返回的形状：{ 结果: '已建议' | '无', 单子: [{产品, 份数, 时间节点, 条件句}], 挡下的: [{产品, 原因}], 未判: [{线, 原因}],
//   记录编号（写了建议才有）, 原因（结果是无的时候才有）}。「挡下的」「未判」的原因是给助手看的，不给用户念。
function singleMealAdvice(ctx, dataDir, rec, date) {
  const out = { 结果: '无', 单子: [], 挡下的: [], 未判: [], 原因: null };
  if (!MEAL_TRIGGER_MEALS.includes(rec.餐次)) {
    out.原因 = rec.餐次 === '晚餐'
      ? '单餐建议只对早餐、午餐判；晚餐记完按全天算（见「全天建议」），这一餐不判单餐线'
      : '单餐建议只对早餐、午餐判，' + rec.餐次 + '不判';
    return out;
  }
  if (date !== today()) {
    out.原因 = '不是当天的餐（补发）：只给分析，不给产品建议';
    return out;
  }
  const judge = judgeMealLines(ctx, q.withStatus(q.loadData(dataDir).records), rec, date);
  out.未判 = judge.未判;
  if (!judge.触发.length) {
    out.原因 = judge.未判.length
      ? '单餐线没有判全：' + judge.未判.map((x) => x.原因).join('；')
      : '这一餐的蛋白、纤维都在单餐线以上，不触发建议';
    return out;
  }
  const allNow = q.withStatus(q.loadData(dataDir).records);
  const advice = [];
  const 缺口 = {};
  const basisLines = [];
  for (const t of judge.触发) {
    const item = { 产品: t.产品, 份数: 1 };
    try {
      assertSuggestionLimits(ctx, allNow, date, [...advice, item]);
      advice.push(item);
      缺口[t.线 === '蛋白' ? '蛋白' : '膳食纤维'] = t.缺口;
      basisLines.push(t.线 === '蛋白'
        ? '蛋白 ' + t.摄入 + ' 低于线 ' + t.线值 + '（' + judge.系数 + ' × 计算体重 ' + judge.计算体重 + '）'
        : '膳食纤维 ' + t.摄入 + ' 低于线 ' + t.线值);
    } catch (e) {
      // 「挡」是错误码（daily_recommended / already_mentioned / ul_exceeded / band_upper）：
      // 回复稿用它区分「不出句」的那几类（被挡一律静默不出句，到顶份数句已删；allergy_conflict 已于 0.3.15 删除）
      out.挡下的.push({ 产品: t.产品, 原因: e && e.message ? e.message : String(e), 挡: (e && e.code) || null });
    }
  }
  if (!advice.length) {
    out.原因 = '触发了单餐线，但建议被挡下了（见「挡下的」），没有写建议';
    return out;
  }
  const now = nowIso();
  const sugRec = Object.assign(
    makeCommon(ctx.schema, '建议', { 发生时间: now, 记录时间: now, 时间来源: null, 状态: '已建议', 照片: [] }),
    // 关联记录：这条建议挂在哪一餐（饮食记录的 id），查看页按它放进那一餐的悬停；
    // 更正 / 撤销重判照旧走「依据」前缀（rejudgeMealAdvice），这个字段只给查看页归位用
    { 归属日期: date, 范围: '单餐', 缺口, 食物建议: null, 产品建议: advice, 依据: suggestMealBasis(rec.id, basisLines), 关联记录: rec.id }
  );
  assertValid(ctx.schema, '建议', sugRec);
  store.append(fileOf(dataDir, ctx.schema, '建议'), [sugRec]);
  out.结果 = '已建议';
  out.记录编号 = sugRec.id;
  out.单子 = advice.map((item) => ({
    产品: item.产品,
    份数: item.份数,
    时间节点: MEAL_ADVICE_SENTENCES[item.产品].时间节点,
    条件句: MEAL_ADVICE_SENTENCES[item.产品].条件句
  }));
  return out;
}

// 更正饮食记录后的重判：这一餐带来的单餐建议（依据指回这一餐的），按更正后的估算值撤回或保留。
//   撤回：更正后这一餐的线都不再触发、餐次改成了加餐、睡前、晚餐（单餐线不判）、或这一餐改成不是当天的了
//     → 追加一条「已取消」的「建议状态变更」；
//   保留：还有线在触发（或状态已经不是「已建议」——已服用、计划、被替代、已被替换的不动，只在返回里说明）。
//   不新加建议：更正只做撤回或保留，不做新增（按新结果更新）。
// 返回里写明做了什么。这一块出错也不影响已经写下的更正：函数自己兜住，返回里说明。
function rejudgeMealAdvice(ctx, dataDir, all, old, rec) {
  try {
    const ids = chainIds(all, old);
    const linked = q.effective(all, '建议').filter((sug) => {
      const m = SUGGEST_MEAL_BASIS_RE.exec(sug.依据 || '');
      return m && ids.has(m[1]);
    });
    if (!linked.length) return { 说明: '这一餐没有带来单餐建议，不用复查' };
    const date = belongDate(rec.发生时间);
    const judge = judgeMealLines(ctx, q.withStatus(q.loadData(dataDir).records), rec, date);
    const stillOn = new Set(judge.触发.map((t) => t.产品));
    const notToday = date !== today();
    const notMeal = !MEAL_TRIGGER_MEALS.includes(rec.餐次); // 餐次改成了加餐、睡前、晚餐：单餐线不判，这一餐带来的建议撤回
    if (notMeal) stillOn.clear();
    const 撤回了 = [];
    const 保留了 = [];
    const 没动 = [];
    const changes = [];
    for (const sug of linked) {
      if (sug.当前状态 !== '已建议') {
        没动.push({ 编号: sug.id, 当前状态: sug.当前状态, 说明: '状态不是「已建议」，不自动撤回，也不改写' });
        continue;
      }
      const products = (sug.产品建议 || []).map((x) => x.产品);
      const kept = products.filter((p) => stillOn.has(p));
      if (!notToday && kept.length > 0) {
        保留了.push({ 编号: sug.id, 说明: '更正后这一餐仍在单餐线上（' + (kept.join('、')) + '），建议保留' });
        continue;
      }
      const why = notToday
        ? '更正后这一餐不是当天的了，单餐建议撤回（补发不给单餐建议）'
        : notMeal
          ? '更正后这一餐的餐次是「' + rec.餐次 + '」，单餐建议只对早餐、午餐判，单餐建议撤回'
          : '更正后这一餐的蛋白、纤维都不在单餐线下了，单餐建议撤回';
      const ch = Object.assign(
        makeCommon(ctx.schema, '建议状态变更', { 发生时间: nowIso(), 记录时间: nowIso(), 时间来源: null, 状态: '有效', 照片: [] }),
        { 建议编号: sug.id, 新状态: '已取消', 替代它的建议编号: null, 原因: why + '（更正重判）' }
      );
      assertValid(ctx.schema, '建议状态变更', ch);
      changes.push(ch);
      撤回了.push({ 编号: sug.id, 原因: why });
    }
    if (changes.length) store.append(fileOf(dataDir, ctx.schema, '建议状态变更'), changes);
    return {
      说明: '按更正后的数重判了这一餐的单餐线' + (judge.未判.length ? '；' + judge.未判.map((x) => x.原因).join('；') : ''),
      撤回了,
      保留了,
      没动
    };
  } catch (e) {
    return { 说明: '复查这一餐的单餐建议时出错（' + (e && e.message ? e.message : String(e)) + '）；更正已经写入，不受影响。不重试。' };
  }
}

// ---------- 「接下来怎么吃」的全天建议 ----------
// 晚餐后窗口（钟点表的晚餐、睡前两段）的写入命令（meal add、product add、correct 改饮食/产品服用、undo 撤产品服用）
// 在写入成功以后按全天重算一次，自动追加两条记录（都只追加，不改旧行）：
//   建议（范围「全天」，依据以「全天建议：<归属日期>」开头）——有产品建议（按新条件能提）才写；
//   饮食建议（新类型，id 前缀 DIET）——每次触发都写一条，同一天取记录时间最新的一条；行可能为空数组（没有要建议的）。
// 行文（lib/panel.js 的 DINNER_ADVICE_LINES，逐字）：全天蛋白还没到目标。／ 全天膳食纤维还没到推荐量。；
//   都到位（能量在减重/维持/达标段 + 蛋白达标或超出 + 纤维达标）→ 只有一句「今天都到位了。」。
//   2026-12-18 起（定稿 v0.2 §3.7）：行只显示状态，不再出现产品行；产品句只在助手的回复里按场合提
//   （panel.MEAL_ADVICE_SENTENCES，每款一天最多提一次）。
//   顺序先蛋白、再纤维；行里不出现千卡和克数。只说今天，不给明天的建议。
// 和 suggest add 的两条不同：
//   ① 不要求「当天已确认完整」——这是晚餐后窗口的自动重算，「确认后」这条不适用于它；
//   ② 没有开放的 bw 命令：全天建议由脚本算、脚本写，助手不手写（避免同一口径两处真相）。
// 产品建议照过 suggest add 同一套前置（assertSuggestionLimits：当天已记 < 每日推荐量、当天还没提过、
//   UL、所选档上沿）；被挡的不报错，原因记在返回的「挡下的」里给助手看，不给用户念。
// 旧的「全天建议」按重算结果处理：产品缺口还在的（提不了只是因为「当天最多提一次」）不动——它还是站着的那次「提过」；
//   缺口已经补上的标「已取消」（原因「缺口已补上」）。用户标了「计划」的不动。
//   单餐建议不再自动标「已被替换」（2026-12-18：每款一天最多提一次之后，全天建议接不住单餐建议的产品，
//   不存在「替代」了；「已被替换」状态保留在 schema 里读旧数据）。
// 触发口径：
//   当天要有一条晚餐记录（餐次「晚餐」、归属今天）才做全天计算；只有睡前时段的记录
//   （加餐、产品打卡、补记）不触发。触发命令自己刚写入的那条晚餐也算数（走到这里时已经落账）。
const ALLDAY_BASIS_RE = /^全天建议：(\d{4}-\d{2}-\d{2})/;
const DINNER_WINDOW_SLOTS = ['晚餐', '睡前'];

// 「行」的取舍已移到 writeNextEatBlock（v1.0 §6.2）；writeDinnerAdvice 只管产品建议的判定与落账。

function dinnerAdviceError(e) {
  return { 结果: '没有写入', 行: [], 建议: null, 挡下的: [], 替代或取消: [], 已被替换: [], 原因: '全天建议这一步出错（' + (e && e.message ? e.message : String(e)) + '）；记录已经写入，不受影响。不重试。' };
}

function writeDinnerAdvice(ctx, dataDir, date) {
  const now = nowIso();
  let calc = null;
  try { calc = targets.loadCalc(ctx.skillDir); } catch (e) { calc = null; }
  const nowSlot = calc ? targets.clockSlot(now, calc) : null;
  const out = { 结果: '没有写入', 时段: nowSlot, 建议: null, 挡下的: [], 替代或取消: [], 已被替换: [], 原因: null, 三条: null, 缺口: null };
  if (date !== today()) {
    out.原因 = '只对今天做晚餐后的全天建议（' + date + ' 不是今天）';
    return out;
  }
  if (!calc || !DINNER_WINDOW_SLOTS.includes(nowSlot)) {
    out.原因 = calc ? '现在不在晚餐后的窗口（' + nowSlot + '），不写全天建议' : '计算配置读不到，不写全天建议';
    return out;
  }
  const all = q.withStatus(q.loadData(dataDir).records);
  // 当天要有晚餐记录才做全天计算。只有睡前时段的记录（加餐、产品打卡、补记）
  // 不触发；触发命令自己刚写入的那条晚餐也算（走到这里时已经落账，重新读过就能看到）。
  if (!q.mealsOn(all, date).some((m) => m.餐次 === '晚餐')) {
    out.原因 = '当天还没有晚餐记录，不做全天计算（只有睡前、没有晚餐不触发）';
    return out;
  }
  const slotNow = dayEnergy.slotWithExercise(all, date, targets.computeTargets(q.profileOn(all, date), calc), calc);
  if (!slotNow.可用) {
    out.原因 = slotNow.提示 || '每日目标算不出来，不写全天建议';
    return out;
  }
  const missingContent = new Set();
  const params = loadParams(ctx.skillDir);
  const content = {};
  let contentKnown = true;
  for (const name of ledger.PRODUCTS) {
    content[name] = targets.productContent(params, calc, name, missingContent);
    if (content[name] === null) contentKnown = false;
  }
  if (!contentKnown) {
    out.原因 = '产品每份含量读不到，不写全天建议';
    return out;
  }
  const meals = q.mealsOn(all, date);
  const products = q.productsOn(all, date);
  const intake = targets.accumulateIntake(meals, products, calc, content);
  const got = intake.全天;
  const gaps = {
    蛋白: Boolean(slotNow.蛋白 && typeof got.蛋白 === 'number' && got.蛋白 < slotNow.蛋白.下限),
    纤维: Boolean(typeof slotNow.纤维下限 === 'number' && typeof got.膳食纤维 === 'number' && got.膳食纤维 < slotNow.纤维下限)
  };
  // 能量「到位」的口径：能量在「减重 / 维持 / 达标」段才算，
  // 下端从所选档下沿放宽到不健康减重线（底线），上端不变；
  // 「过减重线」「超出」都不算到位。触发数（蛋白目标线、纤维推荐量）不变。
  const 三条Now = panel.barStates(slotNow, intake);
  const energyOk = Boolean(三条Now.能量 && (三条Now.能量.段 === '减重' || 三条Now.能量.段 === '维持' || 三条Now.能量.段 === '达标'));
  // 回复稿要用（【今天到现在】三行、「深蓝 / 浅蓝」全天段、「够了」句），把三条状态和缺口一起带回
  out.三条 = 三条Now;
  out.缺口 = gaps;
  // 逐条过 suggest add 同一套前置；先到的先占「提过」，被挡的不报错、静默不出句
  const accepted = [];
  const blocked = [];
  const wanted = [];
  if (gaps.蛋白) wanted.push({ 产品: '深蓝', 份数: 1 });
  if (gaps.纤维) wanted.push({ 产品: '浅蓝', 份数: 1 });
  for (const item of wanted) {
    try {
      assertSuggestionLimits(ctx, all, date, [...accepted, item]);
      accepted.push(item);
    } catch (e) {
      // 「挡」是错误码（daily_recommended / already_mentioned / ul_exceeded / band_upper）
      blocked.push({ 产品: item.产品, 原因: e && e.message ? e.message : String(e), 挡: (e && e.code) || null });
    }
  }
  let sugRec = null;
  const changes = [];
  if (accepted.length) {
    const 缺口 = {};
    const basisLines = [];
    if (gaps.蛋白 && accepted.some((x) => x.产品 === '深蓝')) {
      缺口.蛋白 = Math.round((slotNow.蛋白.下限 - got.蛋白) * 100) / 100;
      // 依据里的数四舍五入到两位：几餐和产品加起来会带出一长串小数尾巴，这条要写到查看页上。
      // 叫法：蛋白说「目标」、纤维说「推荐量」，不再说「底线」
      basisLines.push('全天蛋白 ' + (Math.round(got.蛋白 * 100) / 100) + ' 低于目标 ' + (Math.round(slotNow.蛋白.下限 * 100) / 100));
    }
    if (gaps.纤维 && accepted.some((x) => x.产品 === '浅蓝')) {
      缺口.膳食纤维 = Math.round((slotNow.纤维下限 - got.膳食纤维) * 100) / 100;
      basisLines.push('全天膳食纤维 ' + (Math.round(got.膳食纤维 * 100) / 100) + ' 低于推荐量 ' + (Math.round(slotNow.纤维下限 * 100) / 100));
    }
    sugRec = Object.assign(
      makeCommon(ctx.schema, '建议', { 发生时间: now, 记录时间: now, 时间来源: null, 状态: '已建议', 照片: [] }),
      // 全天建议不挂哪一餐：关联记录是 null（单餐建议才带餐记录的 id）
      { 归属日期: date, 范围: '全天', 缺口, 食物建议: null, 产品建议: accepted, 依据: '全天建议：' + date + '；' + basisLines.join('；') + (blocked.length ? '；另一条建议没能给出（见「挡下的」）' : ''), 关联记录: null }
    );
    assertValid(ctx.schema, '建议', sugRec);
  }
  // 旧的「全天建议」只有「缺口已补上」一种结案：产品缺口还在但这次提不了（当天最多提一次）的，
  // 它还是站着的那次「提过」，不动。用户标了「计划」的不动。
  const oursOld = q.activeSuggestionsOn(all, date).filter((s) => (ALLDAY_BASIS_RE.exec(s.依据 || '') || [])[1] === date);
  const acceptedProds = accepted.map((x) => x.产品);
  for (const old of oursOld) {
    if (old.当前状态 !== '已建议') continue;
    const prods = (old.产品建议 || []).map((x) => x.产品);
    const 缺的 = prods.filter((p) => !acceptedProds.includes(p) && !gaps[p === '深蓝' ? '蛋白' : '纤维']);
    if (!缺的.length) continue;
    const ch = Object.assign(
      makeCommon(ctx.schema, '建议状态变更', { 发生时间: now, 记录时间: now, 时间来源: null, 状态: '有效', 照片: [] }),
      { 建议编号: old.id, 新状态: '已取消', 替代它的建议编号: null, 原因: '全天建议重算：缺口已补上，不再建议' }
    );
    assertValid(ctx.schema, '建议状态变更', ch);
    changes.push(ch);
  }
  const adviceFile = fileOf(dataDir, ctx.schema, '建议');
  const toAppend = [...(sugRec ? [sugRec] : []), ...changes];
  if (toAppend.length) store.append(adviceFile, toAppend);
  // 0.3.16 起：面板的「接下来怎么吃」块不再在这里写——writeNextEatBlock 统一管（每记一餐 / 每次改当天账
  // 的写入都重新生成），晚餐后窗口里它给的是 v1.0 §6.2 的「晚餐后」固定句。
  out.结果 = accepted.length ? '已写入' : '没有写入';
  if (!accepted.length && !out.原因) out.原因 = '触发条件的缺口在，但建议被挡下了（见「挡下的」），没有写建议';
  out.建议 = sugRec ? { 记录编号: sugRec.id, 产品建议: accepted } : null;
  out.挡下的 = blocked;
  // 「替代或取消」只装旧「全天建议」的结案结果（现在只有「缺口已补上」一种）
  out.替代或取消 = changes.map((c) => ({ 建议编号: c.建议编号, 新状态: c.新状态, 原因: c.原因 }));
  out.已被替换 = [];
  out.说明 = '只写产品建议记录；面板的「接下来怎么吃」行由 writeNextEatBlock 出（晚餐后窗口是「晚餐后」固定句）';
  return out;
}

// ---------- 单餐回复稿 ----------
// 三块新增，只读数据、不改账本口径：
//   dayBars：一天的全天三条状态（panel.barStates 的词），给【今天的能量】【今天到现在】和「接下来怎么吃」用。
//   writeDietAdvice：同一天、晚餐后窗口以外的餐食打卡，把「接下来怎么吃」的食物行写进 data/饮食建议.jsonl
//     （类型「饮食建议」，字段和 writeDinnerAdvice 写的同一套；同一天取记录时间最新的一条，页面照旧只显示最新一条）。
//     行合计 ≤ 2：先蛋白、再纤维、再能量、多样性放最后；只说食物类别和份数，不说千卡和克数；
//     晚餐后窗口里、补发、只剩睡前时段的不写。
//   buildMealReply / buildProductReply：把【这一餐】【今天的能量 / 今天到现在】【深蓝 / 浅蓝】【接下来怎么吃】拼成
//     逐行的「回复稿」，字句的单一出处是 lib/reply.js（模型照抄，速查「怎么回复」的规则）。
//     拼不出整段（数据缺、算错）不挡记录：回复稿为 null，说明放返回的「回复稿说明」里给助手看。
// 不新增工具调用：这些都随 meal add / product add / correct 自己那一条命令跑完。
// dayBars：一天的全天材料，给回复稿能量句用（v1.0 §4.6「今天已记约 X 千卡，还剩约 Y 千卡」）。
// 返回 { 三条（panel.barStates 的状态词）, 全天能量（当天已记合计，含产品）, 上沿（所选档上沿）}；算不出返回 null。
function dayBars(ctx, dataDir, date) {
  try {
    const all = q.withStatus(q.loadData(dataDir).records);
    const calc = targets.loadCalc(ctx.skillDir);
    const slotNow = dayEnergy.slotWithExercise(all, date, targets.computeTargets(q.profileOn(all, date), calc), calc);
    if (!slotNow.可用) return null;
    const missingContent = new Set();
    const params = loadParams(ctx.skillDir);
    const content = {};
    for (const name of ledger.PRODUCTS) {
      content[name] = targets.productContent(params, calc, name, missingContent);
      if (content[name] === null) return null;
    }
    const intake = targets.accumulateIntake(q.mealsOn(all, date), q.productsOn(all, date), calc, content);
    return {
      三条: panel.barStates(slotNow, intake),
      全天能量: intake.全天 && typeof intake.全天.能量 === 'number' ? intake.全天.能量 : null,
      上沿: slotNow.所选 && typeof slotNow.所选.上沿 === 'number' ? slotNow.所选.上沿 : null
    };
  } catch (e) {
    return null;
  }
}

// ---------- 面板「接下来怎么吃」块 ----------
// v1.0 §6.2：位置在面板今天页三条下面、单独一块；每记一餐脚本重新生成并覆盖（追加一条新的「饮食建议」
// 记录，同一天取记录时间最新的一条）。回复里不再带这一段（#10 删【接下来怎么吃】）。
// 行（见 panel.NEXT_EAT_LINES 的三种固定句）：
//   都够了（蛋白、纤维缺口都不在、能量在「减重 / 维持 / 达标」段）→ 「今天三项都够了，下一餐照常吃」；
//   晚餐后窗口（钟点表的晚餐、睡前两段）→ 「今天的记录到晚餐了。想看明天怎么调整，记满 3 天以后可以看调整建议」；
//   其余 → 只针对还不够的项，最多 2 行，只写食物类别和份数（reply.nextEatLines 的「午餐有一份蛋白类……」句式），
//     不出产品；蛋白纤维都在、只有能量没到位 → 行给空（面板块隐藏，能量状态在三条里说）。
// 当天还没有任何记录时不写（页面空态句「记完第一餐后这里会给出建议」由模板出）。
// 晚餐后窗口的全天产品建议照旧由 writeDinnerAdvice 写（「建议」记录），这里只管面板的块。
// 出错不影响已经写下的记录。副标题「根据 HH:MM X餐之后的记录」由 view 层按最新一条记录的发生时间拼，不进记录。
function writeNextEatBlock(ctx, dataDir, date) {
  const out = { 结果: '没有写入', 行: [], 今天还剩: [], 原因: null };
  try {
    if (date !== today()) {
      out.原因 = '只对今天写「接下来怎么吃」（' + date + ' 不是今天）';
      return out;
    }
    const calc = targets.loadCalc(ctx.skillDir);
    const now = nowIso();
    const nowSlot = targets.clockSlot(now, calc);
    const remaining = panel.slotsAfter(now, calc);
    const all = q.withStatus(q.loadData(dataDir).records);
    if (!q.mealsOn(all, date).length && !q.productsOn(all, date).length) {
      out.原因 = '当天还没有记录，不写（页面的空态句由模板出）';
      return out;
    }
    const slotNow = dayEnergy.slotWithExercise(all, date, targets.computeTargets(q.profileOn(all, date), calc), calc);
    if (!slotNow.可用) {
      out.原因 = slotNow.提示 || '每日目标算不出来，不写「接下来怎么吃」';
      return out;
    }
    const missingContent = new Set();
    const params = loadParams(ctx.skillDir);
    const content = {};
    for (const name of ledger.PRODUCTS) {
      content[name] = targets.productContent(params, calc, name, missingContent);
      if (content[name] === null) {
        out.原因 = '产品每份含量读不到，不写「接下来怎么吃」';
        return out;
      }
    }
    const meals = q.mealsOn(all, date);
    const products = q.productsOn(all, date);
    const intake = targets.accumulateIntake(meals, products, calc, content);
    const got = intake.全天;
    const gaps = {
      蛋白: Boolean(slotNow.蛋白 && typeof got.蛋白 === 'number' && got.蛋白 < slotNow.蛋白.下限),
      纤维: Boolean(typeof slotNow.纤维下限 === 'number' && typeof got.膳食纤维 === 'number' && got.膳食纤维 < slotNow.纤维下限)
    };
    const 三条 = panel.barStates(slotNow, intake);
    const energyOk = Boolean(三条.能量 && (三条.能量.段 === '减重' || 三条.能量.段 === '维持' || 三条.能量.段 === '达标'));
    let 行;
    if (!gaps.蛋白 && !gaps.纤维 && energyOk) {
      行 = [panel.NEXT_EAT_LINES.都够了];
    } else if (DINNER_WINDOW_SLOTS.includes(nowSlot)) {
      行 = [panel.NEXT_EAT_LINES.晚餐后];
    } else {
      const div = panel.diversityOf(meals, calc);
      const lines = reply.nextEatLines({
        缺蛋白: gaps.蛋白,
        缺纤维: gaps.纤维,
        能量段: 三条.能量 ? 三条.能量.段 : null,
        水果格: div && div.水果 ? div.水果.格 : null,
        剩余正餐: remaining.filter((s) => s === '午餐' || s === '晚餐'),
        剩余加餐: remaining.filter((s) => s.indexOf('加餐') >= 0)
      }) || [];
      // 「今天都到位了。」那句不再用：都够了走 NEXT_EAT_LINES.都够了（要求能量也到位）；能量没到位时不写行
      行 = lines.filter((l) => l !== '今天都到位了。');
    }
    const dietRec = Object.assign(
      makeCommon(ctx.schema, '饮食建议', { 发生时间: now, 记录时间: now, 时间来源: null, 状态: '有效', 照片: [] }),
      { 归属日期: date, 今天还剩: remaining, 行, 关联建议: [] }
    );
    assertValid(ctx.schema, '饮食建议', dietRec);
    store.append(fileOf(dataDir, ctx.schema, '饮食建议'), [dietRec]);
    out.结果 = '已写入';
    out.行 = 行;
    out.今天还剩 = remaining;
    return out;
  } catch (e) {
    out.原因 = '「接下来怎么吃」这一步出错（' + (e && e.message ? e.message : String(e)) + '）；这一餐已经记上，不受影响。不重试。';
    return out;
  }
}

// meal add / correct（饮食）的回复稿（v1.0 §4.6 当餐回复 4 句）。返回 { 回复稿, 说明 }。
//   确认一句由助手自己写（照返回的「记在」说「记为哪天的哪一餐，不对可以改」）；这里拼后三句：
//   蛋白句、膳食纤维句（早餐、午餐按这一餐判；晚餐按全天判；加餐不出这两句）、能量句（所有餐都出）。
// 参数：rec 是（更正后的）饮食记录；date 归属日期；replyBlock 是 mealReplyBlock 的结果（这一餐的槽、当日）；
// advice 是单餐建议块（更正路径传按「还挂着的已建议」拼的等价块）；全天建议是晚餐后重算的结果（可 null）。
function buildMealReply(ctx, dataDir, rec, date, replyBlock, advice, 全天建议) {
  const out = { 回复稿: null, 说明: null };
  try {
    const lines = [];
    const isToday = date === today();
    const 是加餐 = rec.餐次 === '加餐';
    const 是晚餐 = rec.餐次 === '晚餐';
    // 蛋白句 / 膳食纤维句
    if (!是加餐) {
      let 蛋白 = null;
      let 纤维 = null;
      if (是晚餐) {
        // 晚餐按全天判（v1.0 §4.6）：缺口在 → 偏少；不在 → 够。产品句只认这次真的给出了建议
        if (全天建议 && 全天建议.缺口) {
          const given = (产品) => Boolean(全天建议.建议 && (全天建议.建议.产品建议 || []).some((x) => x.产品 === 产品));
          蛋白 = { 状态: 全天建议.缺口.蛋白 ? '偏少' : '够了', 产品: given('深蓝') };
          纤维 = { 状态: 全天建议.缺口.纤维 ? '偏少' : '够了', 产品: given('浅蓝') };
        }
      } else if (MEAL_TRIGGER_MEALS.includes(rec.餐次)) {
        let judge = null;
        try {
          judge = judgeMealLines(ctx, q.withStatus(q.loadData(dataDir).records), rec, date);
        } catch (e) {
          judge = null;
        }
        if (judge) {
          const hit = (线) => judge.触发.some((t) => t.线 === 线);
          const skipped = (线) => judge.未判.some((x) => x.线 === 线 || x.线 === '蛋白、纤维');
          const given = (产品) => Boolean(advice && (advice.单子 || []).some((x) => x.产品 === 产品));
          if (!skipped('蛋白')) 蛋白 = { 状态: hit('蛋白') ? '偏少' : '够了', 产品: given('深蓝') };
          if (!skipped('纤维')) 纤维 = { 状态: hit('纤维') ? '偏少' : '够了', 产品: given('浅蓝') };
        }
      }
      const pLine = reply.nutrientLine({ 营养素: '蛋白', 状态: 蛋白 ? 蛋白.状态 : null, 产品: 蛋白 ? 蛋白.产品 === true : false, 全天: 是晚餐 });
      if (pLine) lines.push(pLine);
      const fLine = reply.nutrientLine({ 营养素: '纤维', 状态: 纤维 ? 纤维.状态 : null, 产品: 纤维 ? 纤维.产品 === true : false, 全天: 是晚餐 });
      if (fLine) lines.push(fLine);
    }
    // 能量句：加餐只出这一句（只说今天已记多少、还剩多少）；晚餐不比「这一餐」、只说全天已记 / 还剩。
    // 补发（不是今天）不出「今天已记」，只有「这一餐」的比较词（有槽状态词时）。
    let facts = null;
    if (isToday) facts = dayBars(ctx, dataDir, date);
    const slotWord = !是加餐 && !是晚餐 && replyBlock && replyBlock.这一餐 && replyBlock.这一餐.槽 ? replyBlock.这一餐.槽.能量 : null;
    const eLine = reply.energySentence({
      槽词: slotWord,
      全天能量: isToday && facts ? facts.全天能量 : null,
      上沿: isToday && facts ? facts.上沿 : null
    });
    if (eLine) lines.push(eLine);
    out.回复稿 = lines;
  } catch (e) {
    out.回复稿 = null;
    out.说明 = '回复稿这一步出错（' + (e && e.message ? e.message : String(e)) + '）；记录已经写入，不受影响。不重试。';
  }
  return out;
}

// 这一次的全天重算和上一次的结果是否一样（睡前、加餐在窗口里的重算，没变化就不出产品段）。
// 「没变化」比的是这条新建议和它前面一条全天建议的产品名单（同一批产品就是同一批句子，缺口数值的微小变化不重复念）；
// 全天建议不满两条（第一次写）、或这次没有新建议落账，都算有变化（要说「够了 / 到位」这类新状态）。
function alldaySameAsPrevious(ctx, dataDir, date, newSugId) {
  const all = q.withStatus(q.loadData(dataDir).records);
  const list = q.effective(all, '建议')
    .filter((s) => s.范围 === '全天' && s.归属日期 === date)
    .sort((x, y) => q.compareTime(x.记录时间, y.记录时间) || (x.id < y.id ? -1 : 1));
  if (list.length < 2) return false;
  const latest = list[list.length - 1];
  if (latest.id !== newSugId) return false;
  const prods = (s) => (s.产品建议 || []).map((x) => x.产品).sort().join(',');
  return prods(latest) === prods(list[list.length - 2]);
}

// —— 填空表（v1.0 §4.6）：--单品 一行一样，竖线分隔 ——
// 格式：名称|份量|能量|蛋白|膳食纤维|碳水|脂肪|把握|拿不准在哪（第 9 格选填）。
// 营养四格+能量可以留空（未识别的食物不估值），留空按 0 加总；把握 = 高 / 中 / 低。
// 这里只解析和加总，不校验「把握」的值（它是模型的自我标注，记录里不存单品明细——数据格式 1.0 一餐一行不变）。
function parse单品Rows(opts) {
  const raws = a.many(opts, '单品');
  const out = [];
  for (const raw of raws) {
    const parts = String(raw).split('|').map((s) => s.trim());
    if (parts.length < 8 || parts.length > 9) {
      throw new DataError('invalid_arg', '--单品 一行写成：名称|份量|能量|蛋白|膳食纤维|碳水|脂肪|把握|拿不准在哪（最后一格选填），现在是：' + raw, { 参数: '单品', 值: raw });
    }
    const num = (s) => {
      if (s === '' || s === '-') return 0;
      const v = a.parseNum(s, '--单品 的营养格');
      return Math.round(v * 100) / 100;
    };
    out.push({
      名称: parts[0],
      份量: parts[1],
      能量: num(parts[2]),
      蛋白: num(parts[3]),
      膳食纤维: num(parts[4]),
      碳水: num(parts[5]),
      脂肪: num(parts[6]),
      把握: parts[7],
      拿不准在哪: parts[8] || null
    });
  }
  if (!out.length) {
    throw new DataError('invalid_arg', '--单品 传了但没有内容：每样食物一行，名称|份量|能量|蛋白|膳食纤维|碳水|脂肪|把握|拿不准在哪', { 参数: '单品' });
  }
  return out;
}

// 餐次字样表（0.3.16 二批裁定①）：--餐次来源 的用户原话里必须出现其中之一，脚本才认「用户说了餐次」。
// 单字「早 / 午 / 晚」不收（「早点发我」会误中）；「零食 / 奶茶」也不收（说的是食物不是餐次）——
// 没说餐次就走确认问句，方向安全（多问一句，不写错）。
const MEAL_WORDS = ['早餐', '早饭', '午餐', '午饭', '晚餐', '晚饭', '中饭', '早午餐', '加餐', '夜宵', '宵夜', '下午茶', '上午茶', '早茶', '睡前', '睡觉前'];

function hasMealWording(text) {
  const v = String(text || '');
  return MEAL_WORDS.some((w) => v.includes(w));
}

// 多张照片、没说餐次：返回带默认答案的确认问句，不写入（v1.0 §4.6 餐次锁死）。
// 默认分配：最后一张是当餐（按收到时间的钟点表），其余往前推，今天已记过的餐跳过；
// 往前推到早餐之前还没有着落的，算「加餐」（只计入全天）。
function multiPhotoConfirm(ctx, all, photoFiles) {
  let calc = null;
  try { calc = targets.loadCalc(ctx.skillDir); } catch (e) { calc = null; }
  const now = nowIso();
  let current = null;
  try { current = calc ? targets.mealOfSlot(targets.clockSlot(now, calc)) : null; } catch (e) { current = null; }
  if (current === null) current = '加餐';
  const today = belongDate(now);
  const recorded = new Set(q.mealsOn(all, today).map((m) => m.餐次));
  // 往前推的顺序：按时间轴从当餐往前走正餐序列（早餐 → 午餐 → 晚餐的逆序：最近的最先）；
  // 已记过的餐跳过；走完了还没有着落的算加餐
  const ORDER = ['早餐', '午餐', '晚餐'];
  const queue = [];
  const ci = ORDER.indexOf(current);
  if (ci > 0) {
    for (let i = ci - 1; i >= 0; i--) queue.push(ORDER[i]);
  }
  const assign = new Array(photoFiles.length).fill(null);
  assign[photoFiles.length - 1] = current;
  for (let i = photoFiles.length - 2; i >= 0; i--) {
    let pick = null;
    while (queue.length) {
      const c = queue.shift();
      if (!recorded.has(c)) { pick = c; break; }
    }
    assign[i] = pick || '加餐';
  }
  // 确认问句：全相同 → 「这 N 张都是X，对吗？」；不同 → 「第 1 张是X、第 2 张是Y，对吗？」（v1.0 §4.6 例句句式）
  const allSame = assign.every((x) => x === assign[0]);
  const 问句 = allSame
    ? '这 ' + photoFiles.length + ' 张都是' + assign[0] + '，对吗？'
    : assign.map((m, i) => '第 ' + (i + 1) + ' 张是' + m).join('、') + '，对吗？';
  return {
    写入: false,
    确认问句: 问句,
    默认分配: assign,
    说明: '收到 ' + photoFiles.length + ' 张照片：只有用户原话里说了餐次（--餐次 + --餐次来源 <用户原话>，原话里要有餐次字样）才直接写入；当前调用不满足，先不写入（餐次锁死）。这一问占追问一轮 3 个名额里的一个，和份量那些问题放同一轮问。',
    下一步: '用户答了：按答案调（--餐次 <餐次> --餐次来源 <用户原话>，原话照抄；同一餐的合并成一次 meal add、照片都带上，不同餐的分开调）。用户没答：分开调，各带一张照片和默认分配的 --餐次（单张照片不需要 --餐次来源）。不要按照片内容自己判餐次'
  };
}

// ---------- 2. meal add ----------
// 0.3.16 起（互动类型与数据流 v1.0 §4.6）：
//   ① 时间、餐次由脚本定：用户没说时间 → 收到消息的时间（推定）；用户没说餐次 → 1 张照片 = 当餐
//      （按收到时间的钟点表定）。--餐次 只在用户说了餐次时传；「按钟点」保留为兼容值，行为同不传。
//   ② 多张照片 + 没说餐次：不写入，返回带默认答案的确认问句（「最后一张是当餐，其余往前推，
//      今天已记过的餐跳过」）。收到确认或用户不答（下一轮直接给参数）再写入：同一餐的合并成一次
//      meal add（--餐次 <餐次>）；不同餐的分开调，各带自己的照片和 --餐次。确认问句占追问一轮
//      3 个名额里的一个（速查的追问轮里问）。
//   ③ 填空表（每样食物一行）代替模型读识别细则：模型传 --单品（一行一样，竖线分隔：
//      名称|份量|能量|蛋白|膳食纤维|碳水|脂肪|把握|拿不准在哪，营养可以留空=未识别），合计由脚本加总；
//      传了 --单品 就不能再传 --能量 等合计参数（避免两处真相）。类别份数（--蛋白类 等）照旧由模型传。
//   自检（心算折算）仍是模型的事，待 v1.0 第 10 节测试 B 再定归属，本批不动。
function mealAdd(ctx, opts) {
  a.checkAllowed(opts, ['餐次', '餐次来源', '单品', '识别', '蛋白节点', ...CATEGORIES, ...NUTRIENTS, '来源', '提交方式', '点评', '照片', '照片类别', '发生时间', '钟点', '时间来源', '份量状态', '进食比例', '份量依据', '多样性-绿叶克数', '多样性-水果克数', '折干豆克数', '折算来源', ...SELF_CHECK_FLAGS]);
  const info = ensureDataDir(ctx.dataDir);
  const loaded = q.loadData(info.dir);
  const all = q.withStatus(loaded.records);

  const 餐次Arg = a.has(opts, '餐次') ? a.one(opts, '餐次') : null;
  const 识别 = a.reqStr(opts, '识别');
  const 来源 = a.reqStr(opts, '来源');
  // 取时间以前先卡住的三类漏传，命令拼错了先改命令，不用先去问用户时间（和餐次的做法一样）：
  // ① 餐次不在枚举里（也不是「按钟点」），话里带允许的值；
  // ② --自检-触发第二次 没传（自检的结果每次必传，速查本来就这么要求，
  //    改为脚本强制——缺了报 schema_invalid，照「怎么改」补上再调）
  // ③ --份量状态 没传或不是「完整 / 吃过」（看盘子：完整的一份，还是已经吃过一部分）
  const earlyErrors = [];
  if (餐次Arg !== null && 餐次Arg !== targets.CLOCK_MEAL && !ctx.schema.枚举.餐次.includes(餐次Arg)) {
    earlyErrors.push({ 字段: '餐次', 问题: '只能是：' + ctx.schema.枚举.餐次.join(' / ') });
  }
  // 填空表：传了 --单品 就不许再传合计（--能量 --蛋白 --碳水 --脂肪 --膳食纤维），合计由脚本加总
  const has单品 = a.has(opts, '单品');
  if (has单品 && NUTRIENTS.some((n) => a.has(opts, n))) {
    earlyErrors.push({ 字段: '能量', 问题: '传了 --单品 就不要再传 --能量 等合计：把每样填进 --单品（一行一样），合计由脚本加出来' });
  }
  if (!a.has(opts, '自检-触发第二次')) {
    earlyErrors.push({ 字段: '自检.触发第二次', 问题: '缺少这个字段' });
  }
  if (!a.has(opts, '份量状态')) {
    earlyErrors.push({ 字段: '份量状态', 问题: '缺少这个字段' });
  } else if (a.one(opts, '份量状态') !== '完整' && a.one(opts, '份量状态') !== '吃过') {
    earlyErrors.push({ 字段: '份量状态', 问题: '只能是：完整 / 吃过' });
  }
  if (earlyErrors.length) throw mealSchemaError(earlyErrors);
  // 声明「已经吃过一部分」却没带「拍照前吃了多少」的比例：拒绝写入，先问用户。
  // 「拍照前吃了多少」存进数据格式 1.0 已有的 进食比例（0～1）和 份量依据，不新增字段。
  const 份量状态 = a.one(opts, '份量状态');
  if (份量状态 === '吃过' && !a.has(opts, '进食比例')) {
    throw new DataError('eaten_amount_required', '这一餐没有记。盘里已经吃过一部分，要先问用户「拍照前吃了多少」，拿到比例再写入', {
      参数: ['--进食比例', '--份量依据'],
      怎么改: '--份量状态 吃过 必须带 --进食比例（拍照前吃了多少的比例，0～1）和 --份量依据（如 拍照前已吃约一半）；用户不答就按推定比例传，并在 --份量依据 里标（推定）',
      回复原话: '盘里的菜看着已经吃过了，拍照前大概吃了多少？（比如一半 / 三分之二）',
      下一步: MEAL_RETRY_RULE
    });
  }
  const photoFiles = a.many(opts, '照片');
  // --餐次来源（0.3.16 二批裁定①）：和 --餐次 成对传（镜像 --发生时间 / --时间来源 的成对校验）；
  // 值是用户原话，脚本核对里面有没有餐次字样。单独传（或和 --餐次 按钟点 一起传）报 invalid_arg。
  const 来源Arg = a.has(opts, '餐次来源') ? a.one(opts, '餐次来源') : null;
  if (来源Arg !== null && (餐次Arg === null || 餐次Arg === targets.CLOCK_MEAL)) {
    throw new DataError('invalid_arg', '--餐次来源 要和 --餐次 一起传：只有用户原话里说了餐次才传这一对（单张照片不需要 --餐次来源）', { 参数: ['--餐次', '--餐次来源'] });
  }
  // 餐次锁死（v1.0 §4.6；0.3.16 二批裁定①写成脚本门）：2 张及以上照片，只有
  // --餐次 + --餐次来源（用户原话、原话里有餐次字样）才直接写入；否则不写入，
  // 返回带默认答案的确认问句——模型不得按照片内容自己判餐次（上一批 L1 抓到的绕路）。
  // 用户不答 = 下一轮分开调：各带一张照片和默认分配的 --餐次（单张照片不需要 --餐次来源）。
  if (photoFiles.length >= 2 && !(餐次Arg !== null && 餐次Arg !== targets.CLOCK_MEAL && 来源Arg !== null && hasMealWording(来源Arg))) {
    return multiPhotoConfirm(ctx, all, photoFiles);
  }
  // 合计：传了 --单品 由脚本按行加总；没传（兼容旧写法、更正路径）用 --能量 等合计参数
  let 估算;
  if (has单品) {
    const rows = parse单品Rows(opts);
    估算 = {};
    for (const n of NUTRIENTS) 估算[n] = Math.round(rows.reduce((s, r) => s + (r[n] || 0), 0) * 100) / 100;
  } else {
    估算 = {};
    for (const n of NUTRIENTS) 估算[n] = a.reqNum(opts, n);
  }

  const timeInfo = resolveEventTime(opts, photoFiles, true);
  assertNotFuture(timeInfo.发生时间);

  // 餐次：用户说了就用用户的（一律以用户为准）；没说（1 张照片、或文字）= 当餐，按收到时间的钟点表定。
  // 存进记录的还是枚举里的值：两段加餐时段都存「加餐」，0 点到 3 点 59 分存「睡前」。配置读不出来就直接报错，不猜。
  let 餐次;
  if (餐次Arg !== null && 餐次Arg !== targets.CLOCK_MEAL) {
    餐次 = 餐次Arg;
  } else {
    餐次 = targets.mealOfSlot(targets.clockSlot(timeInfo.发生时间, targets.loadCalc(ctx.skillDir)));
  }
  const 提交方式 = a.one(opts, '提交方式') || '单餐';
  const 分类 = {};
  for (const c of CATEGORIES) 分类[c] = a.has(opts, c) ? a.parseNum(a.one(opts, c), '--' + c) : 0;
  // 回复和查看页里的说法：记成「加餐」的按钟点说成上午加餐 / 下午加餐
  const slotName = mealSlotName(餐次, timeInfo.发生时间, ctx.skillDir);

  const plans = planPhotos(info.dir, photoFiles, timeInfo.发生时间, a.one(opts, '照片类别') || 餐次, true);
  checkMealPhotoDupes(all, plans, null);

  const rec = Object.assign(
    makeCommon(ctx.schema, '饮食', { 发生时间: timeInfo.发生时间, 时间来源: timeInfo.时间来源, 状态: '有效', 照片: plans.map((p) => p.相对路径) }),
    { 餐次, 识别, 分类, 估算, 估算标注: '估算', 来源, 提交方式, 照片摘要: plans.map((p) => p.sha256) }
  );
  if (a.has(opts, '点评')) rec.点评 = a.one(opts, '点评');
  // 多人同桌按人数平分：比例和份量依据跟着记录走（选填；「分类」「估算」传的已经是按比例折过的数，脚本不再折）
  if (a.has(opts, '进食比例')) rec.进食比例 = a.parseNum(a.one(opts, '进食比例'), '--进食比例');
  if (a.has(opts, '份量依据')) rec.份量依据 = a.one(opts, '份量依据');
  // 多样性格子的原料：克数照传的存（折干豆克数和折算来源不互相校验口径），
  // 格数由 lib/panel.js 统一算（克数 ÷ config/calc.json「面板」的每格克数，保留到半格）
  if (a.has(opts, '多样性-绿叶克数') || a.has(opts, '多样性-水果克数')) {
    rec.多样性 = {
      绿叶克数: a.has(opts, '多样性-绿叶克数') ? a.parseNum(a.one(opts, '多样性-绿叶克数'), '--多样性-绿叶克数') : 0,
      水果克数: a.has(opts, '多样性-水果克数') ? a.parseNum(a.one(opts, '多样性-水果克数'), '--多样性-水果克数') : 0
    };
  }
  if (a.has(opts, '折干豆克数')) rec.折干豆克数 = a.parseNum(a.one(opts, '折干豆克数'), '--折干豆克数');
  if (a.has(opts, '折算来源')) rec.折算来源 = a.one(opts, '折算来源');
  // 识别自检的结果：照传的存，没传就没有这个字段。只存不算，下面算账本、目标都不读它
  const 自检 = parseSelfCheck(opts);
  if (自检 !== undefined) rec.自检 = 自检;
  rec.主营养素 = targets.mainNutrient(分类);
  if (a.has(opts, '蛋白节点')) rec.蛋白节点 = a.one(opts, '蛋白节点');
  else {
    const node = targets.proteinNodeOfMeal(餐次);
    rec.蛋白节点 = node;
  }

  // 没通过 schema：不复制照片、不写入。话里写明怎么改
  const errors = validateRecord(ctx.schema, '饮食', rec);
  if (errors.length) throw mealSchemaError(errors);
  commitPhotos(plans);
  store.append(fileOf(info.dir, ctx.schema, '饮食'), [rec]);
  // 记在哪一天哪一餐（「记在今天午餐」）：是不是今天按归属日期算，由脚本给，助手照着说。
  const words = whereWords(rec.发生时间, slotName);
  // 单餐产品建议：写入这一餐以后判两条线，过了核对的直接写进当日账本。
  // 整块兜住：这一块出任何错都不影响已经记上的这一餐，返回里说明、这次不说产品。
  let advice;
  try {
    advice = singleMealAdvice(ctx, info.dir, rec, words.归属日期);
  } catch (e) {
    advice = { 结果: '无', 单子: [], 挡下的: [], 未判: [], 原因: '单餐建议这一步出错（' + (e && e.message ? e.message : String(e)) + '），这一餐已经记上；这次回复先不提产品，不重试。' };
  }
  // 晚餐后窗口的全天产品建议（写「建议」记录，给「提过」作标记）。同样兜住：出错不影响已经记上的这一餐
  let 全天建议;
  try {
    全天建议 = writeDinnerAdvice(ctx, info.dir, words.归属日期);
  } catch (e) {
    全天建议 = dinnerAdviceError(e);
  }
  // 面板「接下来怎么吃」块（v1.0 §6.2）：每记一餐重新生成并覆盖（写一条新的「饮食建议」），
  // 回复里不再带这一段。兜住：出错不影响已经记上的这一餐
  let 饮食建议;
  try {
    饮食建议 = writeNextEatBlock(ctx, info.dir, words.归属日期);
  } catch (e) {
    饮食建议 = { 结果: '没有写入', 行: [], 今天还剩: [], 原因: '「接下来怎么吃」这一步出错（' + (e && e.message ? e.message : String(e)) + '）；这一餐已经记上，不受影响。不重试。' };
  }
  // 回复要用的内容随成功的返回一起给：助手不用在回复以前再查一次账本
  const block = mealReplyBlock(ctx, info.dir, rec, words.归属日期);
  // 回复稿（v1.0 §4.6 四句：确认由助手写，这里拼蛋白 / 纤维 / 能量句），字句在 lib/reply.js，模型照抄。兜住：出错不挡记录
  const 回复块 = buildMealReply(ctx, info.dir, rec, words.归属日期, block, advice, 全天建议);
  return Object.assign(
    { 记录: rec, 文件: 'data/' + ctx.schema.记录.饮食.文件 },
    words,
    { 只计入全天: 餐次 === '加餐' },
    block,
    { 建议: advice, 全天建议, 饮食建议, 回复稿: 回复块.回复稿 },
    回复块.说明 ? { 回复稿说明: 回复块.说明 } : {}
  );
}

// ---------- 3. day complete ----------
function dayComplete(ctx, opts) {
  a.checkAllowed(opts, ['日期', '完整', '时间来源']);
  const info = ensureDataDir(ctx.dataDir);
  const date = a.reqDate(opts, '日期');
  if (date > nowIso().slice(0, 10)) {
    throw new DataError('future_date', '这一天还没到，不能确认它记全了没有：' + date, { 日期: date });
  }
  const 完整 = a.flagBool(opts, '完整', true);
  const 时间来源 = a.one(opts, '时间来源') || '用户说明';
  const rec = Object.assign(
    makeCommon(ctx.schema, '日确认', { 发生时间: dayStart(date), 时间来源, 状态: '有效', 照片: [] }),
    { 完整 }
  );
  assertValid(ctx.schema, '日确认', rec);
  store.append(fileOf(info.dir, ctx.schema, '日确认'), [rec]);
  return { 记录: rec, 日期: date, 文件: 'data/' + ctx.schema.记录.日确认.文件 };
}

// ---------- 3b. plan add：「明天的调整建议」的落盘 ----------
// 0.3.16 起（互动类型与数据流 v1.0 §6.1）：助手先跑 bw plan 拿最近 7 天的结构化事实（门槛 = 完整日 ≥ 3，
// 完整 = 早午晚三餐都有记录），把事实写成两三句通顺的话（不许加新判断，不读分析框架——写法待测试 C），
// 再用本命令落盘：五块各一行一个 --参数（--能量 --蛋白 --膳食纤维 --吃得多样吗 --打卡），可重复传，先写的在上。
// 原「明天的深蓝浅蓝」一块已并入蛋白和纤维两块（产品句条件由脚本算：完整日一半及以上不够 → 带产品句）。
// 依据日期由脚本算（最近 7 天含今天，和 bw plan 同一份材料、同一个「今天」口径），不接受手工传。
// 「写于」和发生时间、记录时间取同一个当前时刻。写入前两道检查，都不过就不写：
//   ① 单位词（analysis.unitWordHits）：五块逐行查「克 / 千卡 / kcal / 大卡 / 卡路里」——不写克数、千卡，
//     天数、日期、份数可以写；
//   ② 门槛（analysis.materialFor 的「完整日天数」）：完整日 < 3 时只收「打卡」一块（其余四块传了就拒）；
//     门槛到了五块每块都要至少一行。
// 时间来源为空的一类（schema「时间来源为空的类型」），状态固定「有效」；不能更正、不能撤销。
const PLAN_BLOCKS = ['能量', '蛋白', '膳食纤维', '吃得多样吗', '打卡'];

function planAdd(ctx, opts) {
  a.checkAllowed(opts, PLAN_BLOCKS);
  const info = ensureDataDir(ctx.dataDir);
  const blocks = {};
  PLAN_BLOCKS.forEach((k) => { blocks[k] = a.has(opts, k) ? a.many(opts, k) : []; });
  if (!blocks['打卡'].length) {
    throw new DataError('missing_arg', '「打卡」一块不能少：传 --打卡 一行一句（可以重复传几行）', { 参数: '打卡' });
  }
  const hits = analysis.unitWordHits(blocks);
  if (hits.length) {
    throw new DataError('unit_word_found', '分析文字里出现了数值单位词（克 / 千卡 / kcal / 大卡 / 卡路里）。只写天数、日期、份数，不写克数和千卡', { 命中的行: hits });
  }
  const loaded = q.loadData(info.dir);
  const all = q.withStatus(loaded.records);
  const params = loadParams(ctx.skillDir);
  const asOf = q.asOf(all);
  const timeline = q.profileTimeline(all);
  const material = analysis.materialFor(all, params, asOf, timeline);
  const 正文四块 = PLAN_BLOCKS.filter((k) => k !== '打卡');
  if (material.门槛未到) {
    const filled = 正文四块.filter((k) => blocks[k].length);
    if (filled.length) {
      throw new DataError('no_complete_day', material.门槛说明 + '（完整日 = 早、午、晚三餐都有记录；最近 7 天里只有 ' + material.完整日天数 + ' 天）。门槛没到只写「打卡」一块，其余四块不要传', { 依据日期: material.依据日期, 完整日天数: material.完整日天数, 多传的块: filled });
    }
  } else {
    const empty = 正文四块.filter((k) => !blocks[k].length);
    if (empty.length) {
      throw new DataError('missing_arg', '门槛到了（最近 7 天有 ' + material.完整日天数 + ' 个完整日），五块每块都要至少一行；缺了：' + empty.join('、'), { 依据日期: material.依据日期, 缺的块: empty });
    }
  }
  const now = nowIso();
  const rec = Object.assign(
    makeCommon(ctx.schema, '分析', { 发生时间: now, 状态: '有效' }),
    { 写于: now, 依据日期: material.依据日期, 块: blocks }
  );
  assertValid(ctx.schema, '分析', rec);
  store.append(fileOf(info.dir, ctx.schema, '分析'), [rec]);
  return {
    记录: rec,
    依据日期: material.依据日期,
    完整日: material.完整日 || [],
    文件: 'data/' + ctx.schema.记录.分析.文件
  };
}

// ---------- 4. product add ----------
// 「今天」还是具体哪一天。这里的「今天」是按日界线算的：凌晨 4 点以前，前一天还没有过完，还是「今天」。
// 份数与建议都按归属日期算：拍卡记份数看饮用时间归属的日子，给建议看归属日期。
// 补发更早的一天（或建议归属别的日子）时不说「今天」，说清是哪一天，免得用户以为是今天的事。
// 不是今天的，返回值以空格开头，和前面的产品名隔开。
function dayWord(date) {
  const todayDate = today();
  if (date === todayDate) return '今天';
  const year = Number(date.slice(0, 4));
  const prefix = year === Number(todayDate.slice(0, 4)) ? '' : year + ' 年 ';
  return ' ' + prefix + Number(date.slice(5, 7)) + ' 月 ' + Number(date.slice(8, 10)) + ' 日';
}

// 算在哪一餐、记在哪一天哪一餐。给 meal add、product add 的返回值用，助手照着说，不自己按钟点推算、不自己算是不是今天。
//   归属日期：按日界线算的那一天（YYYY-MM-DD）。
//   归到：钟点表的段名（早餐 / 上午加餐 / 午餐 / 下午加餐 / 晚餐 / 睡前），不带日期。
//   算在：今天的只有段名（「午餐」），拼进句子是「已记一份浅蓝，算在午餐」；
//         不是今天的，前面带日期、以空格开头（「 12 月 6 日睡前」），拼进句子是「已记一份浅蓝，算在 12 月 6 日睡前」。
//   记在：今天的写「今天午餐」，不是今天的写「 12 月 6 日睡前」。拼进句子是「记在今天午餐」「记在 12 月 6 日睡前」。
// 这里说的「今天」按日界线算：凌晨 1 点记的一份算在前一天，那前一天的「今天」还没过完，照旧说「算在睡前」，不带日期。
function whereWords(dt, slot) {
  const date = belongDate(dt);
  const day = dayWord(date);
  return { 归属日期: date, 归到: slot, 算在: day === '今天' ? slot : day + slot, 记在: day === '今天' ? '今天' + slot : day + slot };
}

// 0.3.15 起（负责人 2026-12-20 裁定）：乳制品过敏不再做判断——记录层、建议层都不再看过敏，
// 原「产品过敏命中查询」（productAllergyHit）和过敏提醒（「过敏提醒」返回字段）一并删除；
// 过敏仍照常询问、照常入档（schema「过敏」），只是不再据此分支。

function productAdd(ctx, opts) {
  a.checkAllowed(opts, ['产品', '关联建议', '照片', '照片类别', '发生时间', '钟点', '时间来源']);
  const info = ensureDataDir(ctx.dataDir);
  const loaded = q.loadData(info.dir);
  const all = q.withStatus(loaded.records);

  const 产品 = a.reqStr(opts, '产品');
  // 记录层不设上限、不拒过敏（2026-12-18 定稿 v0.2 §3.3：拍多少记多少）。
  const photoFiles = a.many(opts, '照片');
  const timeInfo = resolveProductTime(opts, photoFiles);
  assertNotFuture(timeInfo.发生时间);
  const plans = planPhotos(info.dir, photoFiles, timeInfo.发生时间, a.one(opts, '照片类别') || (产品 + '卡'), true);

  let sug = null;
  let statusChange = null;
  let remaining = null;
  if (a.has(opts, '关联建议')) {
    const sugId = a.one(opts, '关联建议');
    sug = q.findById(all, sugId);
    if (!sug) throw new DataError('suggestion_not_found', '找不到这条建议：' + sugId, { id: sugId });
    if (sug.类型 !== '建议') throw new DataError('invalid_arg', '这条记录不是建议：' + sugId, { id: sugId, 类型: sug.类型 });
    if (sug.当前状态 === '已更正') {
      const latest = q.currentOf(all, sugId);
      throw new DataError('already_corrected', '这条建议已经被更正过了，请关联最新编号', { 旧编号: sugId, 新编号: latest ? latest.id : null });
    }
    if (sug.当前状态 !== '已建议' && sug.当前状态 !== '计划') {
      throw new DataError('suggestion_not_active', '这条建议当前状态是「' + sug.当前状态 + '」，不能再关联打卡', { id: sug.id, 当前状态: sug.当前状态 });
    }
    if (!(sug.产品建议 || []).some((x) => x.产品 === 产品)) {
      throw new DataError('product_mismatch', '这条建议里没有推荐「' + 产品 + '」', { id: sug.id, 产品建议: sug.产品建议 });
    }
  }

  const now = nowIso();
  const rec = Object.assign(
    makeCommon(ctx.schema, '产品服用', { 发生时间: timeInfo.发生时间, 记录时间: now, 时间来源: timeInfo.时间来源, 状态: '有效', 照片: plans.map((p) => p.相对路径) }),
    { 产品, 份数: 1, 关联建议编号: sug ? sug.id : null, 服用方式: sug ? '对上建议' : '自行服用' }
  );
  assertValid(ctx.schema, '产品服用', rec);

  if (sug) {
    const ids = chainIds(all, sug);
    const taken = {};
    for (const p of q.effective(all, '产品服用')) {
      if (typeof p.关联建议编号 === 'string' && ids.has(p.关联建议编号)) taken[p.产品] = (taken[p.产品] || 0) + 1;
    }
    taken[产品] = (taken[产品] || 0) + 1;
    const rem = {};
    let done = true;
    for (const item of sug.产品建议 || []) {
      const left = Math.max(0, item.份数 - (taken[item.产品] || 0));
      if (left > 0) { rem[item.产品] = left; done = false; }
    }
    if (done) {
      statusChange = Object.assign(
        makeCommon(ctx.schema, '建议状态变更', { 发生时间: now, 记录时间: now, 时间来源: null, 状态: '有效', 照片: [] }),
        { 建议编号: sug.id, 新状态: '已服用', 替代它的建议编号: null, 原因: '已按建议打卡（' + rec.id + '）' }
      );
      assertValid(ctx.schema, '建议状态变更', statusChange);
    } else {
      remaining = rem;
    }
  }

  commitPhotos(plans);
  store.append(fileOf(info.dir, ctx.schema, '产品服用'), [rec]);
  if (statusChange) store.append(fileOf(info.dir, ctx.schema, '建议状态变更'), [statusChange]);

  // 晚餐后窗口的产品打卡会改变全天蛋白 / 纤维，按写入后的数据重写全天建议（「接下来怎么吃」）。兜住：出错不影响这条打卡
  let 全天建议;
  try {
    全天建议 = writeDinnerAdvice(ctx, info.dir, belongDate(timeInfo.发生时间));
  } catch (e) {
    全天建议 = dinnerAdviceError(e);
  }

  const res = {
    记录: rec,
    建议状态变更: statusChange,
    该建议尚余份数: remaining,
    全天建议,
    文件: 'data/' + ctx.schema.记录.产品服用.文件
  };
  // 面板「接下来怎么吃」块随这次打卡重新生成（v1.0 §6.2 每记一餐 / 每次改当天账都覆盖；晚餐后窗口给「晚餐后」句）。
  // 兜住：出错不影响这条打卡。回复稿按 v1.0 §4.2 只有「记了一份、记在几点、不对可以改」这些
  // （算在哪一餐照「算在」，记在几点照「记在几点」/「时间一句」），不再带全天状态行。
  try {
    res.饮食建议 = writeNextEatBlock(ctx, info.dir, belongDate(timeInfo.发生时间));
  } catch (e) {
    res.饮食建议 = dinnerAdviceError(e);
  }
  // 算在哪一餐：深蓝、浅蓝按同一张钟点表，回复里都要说出来。
  //   早餐 / 上午加餐 / 午餐 / 下午加餐 / 晚餐 / 睡前。上午加餐、下午加餐那两段只计入全天（只计入全天 = true），睡前那一段不加这句。
  // 和当日账本用同一段配置（calc.json 的「钟点分界」）、同一个函数，所以回复里说的「算在哪一餐」和账本里的节点一定是同一个。
  const slot = productSlotName(timeInfo.发生时间, ctx.skillDir);
  const out2 = Object.assign(res, whereWords(timeInfo.发生时间, slot), { 只计入全天: slot !== null && targets.snackOnly(slot) });
  // 记在几点、时间来源：回复「依据」一栏照这两个说，不自己看钟、不自己推算（0.3.13）。
  // 时间一句：只有没问到时间、按当前时间记的这一种才有——回复里照说，说清记在几点、不对可以改；
  //   措辞是给助手转述用的事实句，不含健康含义。显式传时间（用户说明 / 照片时间）不带这句。
  out2.记在几点 = timeInfo.发生时间.slice(11, 16);
  out2.时间来源 = timeInfo.时间来源;
  if (timeInfo.推定) {
    // v1.0 §4.1：不再读拍摄时间，这句也不再提照片——只说按现在记上了、不对可以改
    out2.时间一句 = '按现在 ' + out2.记在几点 + ' 记上了；记错了几点就说一声，我改。';
    out2.推定原因 = timeInfo.推定原因;
  }
  return out2;
}

// ---------- 4a. weight add（体重卡） ----------
// 体重、体脂率、腰围三选一必填；体脂率、腰围只在用户主动说时写。存 kg：报「斤」的脚本按 ÷2 存，回复两个单位都说。
// 时间照饮食、产品那一套判断（resolveEventTimeDecision），但两处不同：没有拍摄时间不问，取脚本给的当前时间、标「推定」；不进账本、不进节点。
// 写入后判体重联动：满足条件就追加档案快照（自动更新、不先问，说清楚、可撤回），
// 用户带 --目标不变 true 是「目标先不变」：追加一条恢复原基准的快照，下次满足条件前不再自动更新（压制见 lib/weight.js）。
// 参考体重到达目标体重时问一次要不要换目标：14 天以内问过就不重复问（记录上的「问换目标」标记）。

// 数和单位。合理范围是防手误的技术边界，不是健康判断，数写在这里（R1 丙-1 收紧：问清再写）：
//   没说单位：按 kg 理解的带是 25～130；数字超出这个带、按斤理解（÷2 后在 25～300）→ unit_confirm，
//   先问「是公斤还是斤？」，用户回答前不写入（体重卡细则写明了这个顺序）；
//   说了 kg：130 以上的数也要 --单位确认 true 才写入——挡「用户没说单位、助手按 kg 理解就传 --报数单位 kg」的那类
//   （斤 → ÷2，130 以上的斤换算完还在人的范围里，不需要确认）；
//   说了斤：÷2 后超出 schema 的 10～400 拒绝写入。
const WEIGHT_KG_PLAUSIBLE = { 最小: 25, 最大: 130 };
const WEIGHT_CONVERTED_PLAUSIBLE = { 最小: 25, 最大: 300 };

function weightOutOfRange(raw, unit) {
  return new DataError('weight_out_of_range', '这个数换算以后不在合理范围（10～400 kg），没有写入。请和用户核对数字', {
    报的数: raw,
    报数单位: unit || null,
    回复原话: '这个数我想再核对一下：' + raw + (unit === '斤' ? ' 斤' : ' kg') + '，没有记错吧？'
  });
}

// 单位存疑：拒绝写入，让助手先问「是公斤还是斤？」，回答前不写（丙-1 的硬时序，脚本也挡一层）。
function unitConfirm(raw, 情况) {
  return new DataError('unit_confirm', '先问用户这个数是公斤还是斤，回答前不写入：' + 情况, {
    报的数: raw,
    情况,
    回复原话: '这个数是公斤还是斤？说一声我再记。'
  });
}

function resolveWeightValue(opts) {
  const raw = a.has(opts, '体重') ? a.parseNum(a.one(opts, '体重'), '--体重') : null;
  if (raw === null) return { 体重: null, 报数单位: null };
  const unitArg = a.has(opts, '报数单位') ? a.one(opts, '报数单位') : null;
  if (unitArg !== null && unitArg !== 'kg' && unitArg !== '斤') {
    throw new DataError('invalid_arg', '--报数单位 只能是 kg / 斤，现在是：' + unitArg, { 参数: '报数单位', 值: unitArg });
  }
  if (unitArg === '斤') {
    const converted = raw / 2;
    if (converted < 10 || converted > 400) throw weightOutOfRange(raw, '斤');
    return { 体重: Math.round(converted * 100) / 100, 报数单位: '斤' };
  }
  if (unitArg === 'kg') {
    if (raw < 10 || raw > 400) throw weightOutOfRange(raw, 'kg');
    if (raw > WEIGHT_KG_PLAUSIBLE.最大 && !a.flagBool(opts, '单位确认', false)) {
      throw unitConfirm(raw, '传了 --报数单位 kg，数超出了没说单位时可按 kg 理解的带（25～130）：先问用户一句，用户确认是公斤后带上 --单位确认 true 再写入');
    }
    return { 体重: raw, 报数单位: 'kg' };
  }
  // 没说单位：按 kg 理解的带是 25～130；超出、按斤理解（÷2）又落回人的范围 → 先问一句，不猜
  const asKg = raw >= WEIGHT_KG_PLAUSIBLE.最小 && raw <= WEIGHT_KG_PLAUSIBLE.最大;
  const asJin = raw / 2 >= WEIGHT_CONVERTED_PLAUSIBLE.最小 && raw / 2 <= WEIGHT_CONVERTED_PLAUSIBLE.最大;
  if (!asKg && asJin) {
    throw unitConfirm(raw, '这个数按 kg 理解超出了合理范围（25～130）、按斤理解正合适');
  }
  if (!asKg) throw weightOutOfRange(raw, null);
  return { 体重: raw, 报数单位: 'kg' };
}

// 时间照饮食、产品那一套判断（用户说明 → 收到消息的时间），0.3.16 起不读照片拍摄时间：
// 用户说了时间（--发生时间 / --钟点）用用户说的；没说 → 取当前时间、标「推定」，回复里说「记在今天」。
// 「刚称的」= --发生时间 now --时间来源 用户说明。拍摄时间不再读（photos.js 的读取代码保留不调用）。
function resolveWeightTime(opts, photoFiles) {
  const d = resolveEventTimeDecision(opts, photoFiles);
  if (d.kind === 'ok') return { 发生时间: d.发生时间, 时间来源: d.时间来源 };
  return { 发生时间: nowIso(), 时间来源: '推定' };
}

// 追加一条档案快照（体重联动用）。沿用当前档案的全部字段，只换给定的几项；「触发」不沿用（快照自己的）。
function appendWeightSnapshot(ctx, info, all, overrides, now) {
  const prev = q.currentProfile(all);
  const body = {};
  if (prev) {
    for (const k of Object.keys(ctx.schema.记录.档案.专有字段)) {
      if (prev[k] !== undefined && k !== '变更说明' && k !== '触发' && k !== '体重来源') {
        body[k] = k === '过敏' ? Object.assign({}, prev[k]) : prev[k];
      }
    }
  }
  Object.assign(body, overrides);
  lockActivityCoefficient(ctx, body, prev, false);
  // 头像默认分配：体重联动追加快照也是「档案有修改」，老档案还没有「头像」时跟着补一个。
  // 种子同样是首条档案 id；调用方给 overrides 里带了「头像」时不覆盖。没有旧档案（tl 为空）就不写。
  if (body.头像 === undefined) {
    const tl = q.profileTimeline(all);
    if (tl.length) {
      const av = defaultAvatarId(ctx.schema, tl[0].r.id);
      if (av) body.头像 = av;
    }
  }
  const rec = Object.assign(
    makeCommon(ctx.schema, '档案', { 发生时间: now, 记录时间: now, 时间来源: null, 状态: '有效', 照片: [] }),
    body
  );
  assertValid(ctx.schema, '档案', rec);
  store.append(fileOf(info.dir, ctx.schema, '档案'), [rec]);
  return rec;
}

// 联动更新后回复要用的「新旧对照」：能量档、蛋白区间各算一遍（旧基准、新基准），
// 只留变了的项目（四舍五入到两位以后一样的不列）。算不出来（档案缺项、配置读不到）时对应的一块是 null。
function linkage新旧对照(ctx, all, newWeight) {
  let calc = null;
  try { calc = targets.loadCalc(ctx.skillDir); } catch (e) { calc = null; }
  if (!calc) return { 能量档: null, 蛋白: null, 说明: null };
  const cur = q.currentProfile(all);
  if (!cur) return { 能量档: null, 蛋白: null, 说明: null };
  const oldSlot = targets.computeTargets(cur, calc);
  const newProfile = Object.assign({}, cur, { 当前体重: newWeight });
  const newSlot = targets.computeTargets(newProfile, calc);
  const round = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
  const sameBand = (a1, b1) => a1 && b1 && round(a1.下沿) === round(b1.下沿) && round(a1.上沿) === round(b1.上沿);
  const out = { 能量档: null, 蛋白: null, 说明: null };
  if (oldSlot.可用 && newSlot.可用) {
    const 蛋白变了 = round(oldSlot.蛋白.下限) !== round(newSlot.蛋白.下限) || round(oldSlot.蛋白.上限) !== round(newSlot.蛋白.上限);
    if (蛋白变了) {
      out.蛋白 = {
        旧: { 下限: round(oldSlot.蛋白.下限), 上限: round(oldSlot.蛋白.上限) },
        新: { 下限: round(newSlot.蛋白.下限), 上限: round(newSlot.蛋白.上限) }
      };
    }
    const oldBand = oldSlot.所选;
    const newBand = newSlot.所选;
    if (!sameBand(oldBand, newBand)) {
      out.能量档 = {
        档名: newSlot.所选档实际 || newSlot.所选档,
        档名变了: (newSlot.所选档实际 || newSlot.所选档) !== (oldSlot.所选档实际 || oldSlot.所选档),
        旧: oldBand ? { 下沿: round(oldBand.下沿), 上沿: round(oldBand.上沿) } : null,
        新: newBand ? { 下沿: round(newBand.下沿), 上沿: round(newBand.上沿) } : null
      };
    }
    // 档名没变、档不存在了（没有减重空间）：说明一句。合并导致的档名变化也在这里说
    if (!newSlot.所选 && newSlot.所选档) {
      out.说明 = '「' + newSlot.所选档 + '」这一档在新体重下放不下，每日目标暂时算不出来；重新选一档就能算，跟我说一声就行。';
    } else if (out.能量档 && out.能量档.档名变了) {
      out.说明 = '新体重下「' + (oldSlot.所选档实际 || oldSlot.所选档) + '」按计算规则并进了「' + out.能量档.档名 + '」，目标按这一档算。';
    }
  }
  return out;
}

// 「问换目标」的判断：参考体重（7 天每日值平均，联动的两次平均值不是同一个口径）到达（或越过）目标体重时问一次；
// 之前问过、还不满两周的不重复问。问过没问过看体重记录上的「问换目标」标记。
function reachTargetAsk(ctx, all, link, now) {
  const base = weightLib.baselineOf(all);
  const ref7 = link && link.每日值 ? weightLib.referenceWeight(link.每日值) : null;
  if (!base || base.方向 === '维持' || typeof base.目标体重 !== 'number' || !ref7) return { 问: false, 原话: null, 到达: false };
  const ref = ref7.参考体重;
  const 到达 = base.方向 === '减重' ? ref <= base.目标体重 : ref >= base.目标体重;
  if (!到达) return { 问: false, 原话: null, 到达: false };
  const asked = q.effective(all, '体重')
    .filter((r) => r.问换目标 === true)
    .sort((x, y) => q.compareTime(x.记录时间, y.记录时间));
  const last = asked.length ? asked[asked.length - 1] : null;
  if (last && Date.parse(now) - Date.parse(last.记录时间) < 14 * 24 * 60 * 60 * 1000) {
    return { 问: false, 原话: null, 到达: true, 上次问过: last.记录时间 };
  }
  return { 问: true, 原话: '已经到了你设定的目标体重。要不要把目标改成维持，或者设一个新目标？', 到达: true };
}

function weightAdd(ctx, opts) {
  a.checkAllowed(opts, ['体重', '体脂率', '腰围', '报数单位', '单位确认', '读数来源', '发生时间', '时间来源', '照片', '照片类别', '更新目标']);
  const info = ensureDataDir(ctx.dataDir);
  const loaded = q.loadData(info.dir);
  const all = q.withStatus(loaded.records);
  const now = nowIso();

  const 更新目标 = a.flagBool(opts, '更新目标', false);

  const value = resolveWeightValue(opts);
  const 体脂率 = a.has(opts, '体脂率') ? a.parseNum(a.one(opts, '体脂率'), '--体脂率') : null;
  const 腰围 = a.has(opts, '腰围') ? a.parseNum(a.one(opts, '腰围'), '--腰围') : null;
  if (value.体重 === null && 体脂率 === null && 腰围 === null) {
    throw new DataError('missing_arg', '体重、体脂率、腰围至少记一个', { 参数: '体重' });
  }
  let 读数来源 = null;
  if (value.体重 !== null) {
    读数来源 = a.reqStr(opts, '读数来源');
    if (读数来源 !== '用户说' && 读数来源 !== '秤读数照片') {
      throw new DataError('invalid_arg', '--读数来源 只能是 用户说 / 秤读数照片，现在是：' + 读数来源, { 参数: '读数来源', 值: 读数来源 });
    }
  }

  const photoFiles = a.many(opts, '照片');
  const timeInfo = resolveWeightTime(opts, photoFiles);
  assertNotFuture(timeInfo.发生时间);
  const plans = planPhotos(info.dir, photoFiles, timeInfo.发生时间, a.one(opts, '照片类别') || '体重卡', true);

  // 体重记录本体（--目标不变 且一个数都没传时不记体重，只做撤回）
  let rec = null;
  if (value.体重 !== null || 体脂率 !== null || 腰围 !== null) {
    rec = makeCommon(ctx.schema, '体重', { 发生时间: timeInfo.发生时间, 记录时间: now, 时间来源: timeInfo.时间来源, 状态: '有效', 照片: plans.map((p) => p.相对路径) });
    // 读数来源：有体重才有（只记体脂率、腰围的记录不写这个字段；schema 里它是「有体重时必填」，校验在上面）
    if (读数来源 !== null) rec.读数来源 = 读数来源;
    if (value.体重 !== null) {
      rec.体重 = value.体重;
      rec.报数单位 = value.报数单位;
    }
    if (体脂率 !== null) rec.体脂率 = 体脂率;
    if (腰围 !== null) rec.腰围 = 腰围;
    assertValid(ctx.schema, '体重', rec);
  }

  // 联动判定（判的时候把这一条当最新数据）
  const link = weightLib.evaluateLinkage(all, rec);

  // 到达目标要不要问（3.6.5）；问的话写进这条记录的「问换目标」标记
  const ask = rec ? reachTargetAsk(ctx, all, link, now) : { 问: false, 原话: null, 到达: false };
  if (rec && ask.问) rec.问换目标 = true;

  commitPhotos(plans);
  if (rec) store.append(fileOf(info.dir, ctx.schema, '体重'), [rec]);

  const res = { 文件: 'data/' + ctx.schema.记录.体重.文件 };
  if (rec) {
    res.记录 = rec;
    const day = belongDate(rec.发生时间);
    res.记在 = dayWord(day).trim();
    res.归属日期 = day;
    // 回复要用的数：复述、和上次比、距目标。全部照算好的说，不做任何评价。
    // 0.3.16 起时间一律用收到消息的时间：只记体脂率 / 腰围的第一条如果和建档同一天，
    // 当天「最早一条」是它（体重为 null），建档体重点会被遮住——序列里可能没有带体重的每日值，
    // 已记.日期退回这条记录自己的归属日期（老行为靠照片时间错开建档日，掩盖了这条空序列路径）。
    const withWeight = link.每日值.filter((d) => typeof d.体重 === 'number');
    const cur = withWeight.length ? withWeight[withWeight.length - 1] : null;
    const prevDaily = withWeight.length >= 2 ? withWeight[withWeight.length - 2] : null;
    const base = weightLib.baselineOf(all);
    res.回复 = {
      已记: {
        日期: cur ? cur.日期 : day,
        时间来源: rec.时间来源,
        记在今天: rec.时间来源 === '推定',
        体重: typeof rec.体重 === 'number' ? rec.体重 : null,
        体脂率: typeof rec.体脂率 === 'number' ? rec.体脂率 : null,
        腰围: typeof rec.腰围 === 'number' ? rec.腰围 : null,
        单位说明: rec.报数单位 === '斤' ? '用户报的是斤，已按 ÷2 存 kg，回复里两个单位都说' : null
      },
      比上次: prevDaily ? { 差: weightLib.round2(cur.体重 - prevDaily.体重), 上次日期: prevDaily.日期 } : null,
      这是第一条: prevDaily === null,
      距目标: null,
      进度: null
    };
    if (base && base.方向 !== '维持' && typeof base.目标体重 === 'number' && cur && typeof cur.体重 === 'number') {
      res.回复.距目标 = weightLib.round2(Math.abs(base.目标体重 - cur.体重));
      // 起点锚体重序列（R1 甲-2）：extra 传这条刚写的记录，回复里的起点和写入后重建的派生一致
      const start = weightLib.startPoint(all, rec);
      if (start && typeof start.体重 === 'number' && start.体重 !== base.目标体重) {
        const raw = base.方向 === '增重'
          ? (cur.体重 - start.体重) / (base.目标体重 - start.体重)
          : (start.体重 - cur.体重) / (start.体重 - base.目标体重);
        if (Number.isFinite(raw)) res.回复.进度 = Math.round(Math.min(Math.max(raw, 0), 1) * 100);
        res.回复.起点 = { 日期: start.日期, 体重: start.体重, 出处: start.出处 };
      }
    }
    res.回复.到目标了 = ask.到达 ? { 问: ask.问, 原话: ask.原话, 上次问过: ask.上次问过 || null } : null;
  }

  // 体重联动（v1.0 §4.3，取代体重卡定义 3.6.3）：最近连续两次、不同两天都达条件 → 自动更新为两次平均值，不先问。
  // v1.0 明确「不提供撤回」：旧「目标先不变」（--目标不变）入口和它的压制逻辑整个删除。
  res.联动 = { 已更新: false, 原因: null };
  try {
    if (更新目标) {
      // 手动更新（用户要求）：仍按 7 天参考体重更新（「按现在的体重更新」语义不变）
      const ref7 = weightLib.referenceWeight(link.每日值);
      if (!ref7) {
        res.联动.原因 = '还没有可用的体重数据，没法按现在的体重更新目标';
      } else {
        const snap = appendWeightSnapshot(ctx, info, all, {
          当前体重: ref7.参考体重,
          体重来源: '体重卡',
          触发: '用户要求',
          变更说明: '用户要求按现在的体重更新目标：基准体重更新为参考体重 ' + weightLib.round2(ref7.参考体重) + ' kg'
        }, now);
        res.联动 = Object.assign({ 已更新: true, 快照: snap.id, 新基准体重: weightLib.round2(ref7.参考体重), 触发: '用户要求' }, linkage新旧对照(ctx, all, ref7.参考体重));
      }
    } else if (link.满足) {
      const snap = appendWeightSnapshot(ctx, info, all, {
        当前体重: link.参考体重,
        体重来源: '体重卡',
        触发: link.触发,
        变更说明: '体重联动：最近两次称重（' + link.两次[0].日期 + '、' + link.两次[1].日期 + '）都到了更新条件，基准体重更新为两次平均值 ' + weightLib.round2(link.参考体重) + ' kg（' + link.触发 + '）'
      }, now);
      res.联动 = Object.assign({ 已更新: true, 快照: snap.id, 新基准体重: weightLib.round2(link.参考体重), 触发: link.触发, 参考BMI: link.参考BMI, 基准BMI: link.基准BMI, 两次: link.两次 }, linkage新旧对照(ctx, all, link.参考体重));
    } else if (!link.可判) {
      res.联动.原因 = link.原因;
    } else {
      const lastDiff = link.两次 && link.两次.length ? link.两次[link.两次.length - 1].BMI差 : null;
      res.联动.原因 = '最近两次称重还没有都达到更新条件（变化满 1 或跨线、且是不同的两天），目标不变（最近一次 BMI 差 ' + (lastDiff === null ? '算不出来' : lastDiff) + '）';
    }
  } catch (e) {
    // 联动这一块出错不影响已经写入的体重记录
    res.联动 = { 已更新: false, 原因: '体重联动这一步出错（' + (e && e.message ? e.message : String(e)) + '）；体重已经记上，不重试。' };
  }
  return res;
}

// ---------- 5. supplement add（第二期，首期不调用） ----------
function supplementAdd(ctx, opts) {
  a.checkAllowed(opts, ['名称', '成分', '每日用量', '用量单位', '服用时间', '开始日期', '停用日期', '来源', '照片', '照片类别', '时间来源']);
  const info = ensureDataDir(ctx.dataDir);
  const 名称 = a.reqStr(opts, '名称');
  const 主要成分 = a.many(opts, '成分').map((raw) => {
    const [n, amount, unit] = a.parseTriple(raw, '--成分');
    return { 名称: n, 每份含量: amount, 单位: unit };
  });
  const 每日用量 = a.reqNum(opts, '每日用量');
  const 用量单位 = a.reqStr(opts, '用量单位');
  const 开始日期 = a.reqDate(opts, '开始日期');
  const 停用日期 = a.has(opts, '停用日期') ? a.parseDateArg(a.one(opts, '停用日期'), '--停用日期') : null;
  if (停用日期 !== null && 停用日期 < 开始日期) {
    throw new DataError('invalid_arg', '停用日期不能早于开始日期', { 开始日期, 停用日期 });
  }
  const 来源 = a.reqStr(opts, '来源');
  const 时间来源 = a.one(opts, '时间来源') || '用户说明';
  const dt = dayStart(开始日期);
  const photoFiles = a.many(opts, '照片');
  const plans = planPhotos(info.dir, photoFiles, dt, a.one(opts, '照片类别') || '其他卡');

  const rec = Object.assign(
    makeCommon(ctx.schema, '补剂', { 发生时间: dt, 时间来源, 状态: '有效', 照片: plans.map((p) => p.相对路径) }),
    { 名称, 主要成分, 每日用量, 用量单位, 开始日期, 停用日期, 来源 }
  );
  if (a.has(opts, '服用时间')) rec.服用时间 = a.one(opts, '服用时间');

  assertValid(ctx.schema, '补剂', rec);
  commitPhotos(plans);
  store.append(fileOf(info.dir, ctx.schema, '补剂'), [rec]);
  return { 记录: rec, 文件: 'data/' + ctx.schema.记录.补剂.文件 };
}

// ---------- 6. suggest add（营养卡，首期命令） ----------
// 建议前置（2026-12-18 定稿 v0.2 §3.2：提到产品只有三种场合，每款一天最多提一次）。
// 逐条检查，任一不过就抛错：自动路径（meal add / 晚餐后全天建议）接住记进「挡下的」静默不出句，
// 人工 suggest add 直接失败。这些原因都是给助手看的，不出现在给用户的回复里。
// 顺序：当天已记 < 每日推荐量 → 当天还没提过 → UL（含补剂）→ 所选档上沿。
// 0.3.15 起：乳过敏不再挡深蓝（负责人 2026-12-20 裁定，allergy_conflict 删除）。
// 旧的份数叠加核对（已记 + 已建议叠到上限为止）作废：份数口径只剩「已记 < 推荐量」，
// 「提过」由建议记录本身作标记（提了就写一条建议记录），不再数建议份数。
function assertSuggestionLimits(ctx, all, date, advice) {
  if (!advice.length) return;
  let calc = null;
  try { calc = targets.loadCalc(ctx.skillDir); } catch (e) { calc = null; }
  if (!calc) return;
  const counts = ledger.productCounts(all, date);
  // 当天已经提过的产品：任何一条建议记录（含已取消 / 已被替换的历史）列了它就算——「提过」就是提过
  const mentioned = new Set();
  for (const s of q.effective(all, '建议')) {
    if (s.归属日期 !== date) continue;
    for (const item of s.产品建议 || []) mentioned.add(item.产品);
  }
  for (const item of advice) {
    const rec = (calc.每日推荐量 || {})[item.产品];
    const taken = counts.已服用[item.产品] || 0;
    if (typeof rec === 'number' && taken + item.份数 > rec) {
      throw new DataError('daily_recommended', item.产品 + dayWord(date) + '已记 ' + taken + ' 份，到了每日推荐量（' + rec + ' 份），当天不提这款', { 产品: item.产品, 已记: taken, 每日推荐量: rec, 这次: item.份数 });
    }
    if (mentioned.has(item.产品)) {
      throw new DataError('already_mentioned', item.产品 + dayWord(date) + '已经提过一次，当天不重复提', { 产品: item.产品 });
    }
  }

  const params = loadParams(ctx.skillDir);
  const missing = new Set();
  const content = {};
  let contentKnown = true;
  for (const name of ledger.PRODUCTS) {
    content[name] = targets.productContent(params, calc, name, missing);
    if (content[name] === null) contentKnown = false;
  }
  if (contentKnown && !process.env.BWH_PARAMS_FILE) {
    const ul = loadUl(ctx.skillDir);
    const projected = ledger.productTotals(counts);
    for (const item of advice) projected[item.产品] = (projected[item.产品] || 0) + item.份数;
    const noUl = new Set(Array.isArray(ul.未制定UL) ? ul.未制定UL : []);
    const supplements = q.supplementsOn(all, date);
    for (const [nutrient, spec] of Object.entries(ul.营养素 || {})) {
      if (noUl.has(nutrient) || spec.UL === null || spec.UL === undefined) continue;
      let total = 0;
      for (const name of ledger.PRODUCTS) total += (projected[name] || 0) * (Number(content[name][nutrient]) || 0);
      for (const s of supplements) {
        const hit = (Array.isArray(s.主要成分) ? s.主要成分 : []).find((i) => i && i.名称 === nutrient);
        if (hit) total += (Number(hit.每份含量) || 0) * (Number(s.每日用量) || 0);
      }
      if (total > spec.UL) {
        throw new DataError('ul_exceeded', nutrient + '加上这次建议会超过可耐受最高摄入量', { 营养素: nutrient, 合计: total, UL: spec.UL, 单位: spec.单位 });
      }
    }
  }

  // 所选档的上沿按「那一天有效的档案」算（和当日账本用的同一条）。
  // 这次建议的能量只算这次的一份（每款最多提一次，没有叠加名额这回事了）。
  const slot = dayEnergy.slotWithExercise(all, date, targets.computeTargets(q.profileOn(all, date), calc), calc);
  if (slot.可用 && slot.所选 && contentKnown) {
    const meals = q.mealsOn(all, date);
    const taken = q.productsOn(all, date);
    const intake = targets.accumulateIntake(meals, taken, calc, content);
    let extra = 0;
    for (const item of advice) extra += item.份数 * (Number(content[item.产品] && content[item.产品].能量) || 0);
    if (intake.全天.能量 + extra > slot.所选.上沿) {
      throw new DataError('band_upper', '加上这次建议会超过所选档上沿', { 已摄入能量: intake.全天.能量, 建议能量: extra, 上沿: slot.所选.上沿, 所选档: slot.所选档实际 });
    }
  }
}

function parseGapOpts(opts) {
  const gap = {};
  for (const raw of a.many(opts, '缺口')) {
    const [k, v] = a.parsePair(raw, '--缺口');
    gap[k] = a.parseNum(v, '--缺口.' + k);
  }
  return gap;
}

function parseProductAdviceOpts(opts) {
  const list = [];
  const seen = new Set();
  for (const raw of a.many(opts, '产品建议')) {
    const [prod, count] = a.parsePair(raw, '--产品建议');
    if (seen.has(prod)) {
      throw new DataError('invalid_arg', '同一条建议里同款产品只写一项、把份数合在一起：' + prod, { 产品: prod });
    }
    seen.add(prod);
    list.push({ 产品: prod, 份数: a.parseIntStrict(count, '--产品建议.' + prod) });
  }
  return list;
}

function suggestAdd(ctx, opts) {
  a.checkAllowed(opts, ['归属日期', '范围', '状态', '缺口', '食物建议', '产品建议', '依据', '发生时间', '替代', '替换计划']);
  const info = ensureDataDir(ctx.dataDir);
  const loaded = q.loadData(info.dir);
  const all = q.withStatus(loaded.records);

  const 归属日期 = a.reqDate(opts, '归属日期');
  const 范围 = a.reqStr(opts, '范围');
  const 状态 = a.one(opts, '状态') || '已建议';
  const 缺口 = parseGapOpts(opts);
  const 食物建议 = a.has(opts, '食物建议') ? a.one(opts, '食物建议') : null;
  const 产品建议 = parseProductAdviceOpts(opts);
  const 依据 = a.reqStr(opts, '依据');
  if (范围 === '全天' && 产品建议.length && q.dayConfirmation(all, 归属日期) !== true) {
    throw new DataError('day_not_complete', '用户还没确认这一天记全了，不收这一条全天产品建议', { 日期: 归属日期 });
  }
  const replacePlan = a.flagBool(opts, '替换计划', false);
  const now = nowIso();
  const dt = a.has(opts, '发生时间') ? a.parseDtArg(a.one(opts, '发生时间'), '--发生时间') : now;

  // 找同一天要被替代的旧建议，同时保护已经标为「计划」的建议不被自动替代
  const toReplaceMap = new Map();
  for (const id of a.many(opts, '替代')) {
    const old = q.findById(all, id);
    if (!old) throw new DataError('suggestion_not_found', '找不到要替代的建议：' + id, { id });
    if (old.类型 !== '建议') throw new DataError('invalid_arg', '这条记录不是建议：' + id, { id });
    if (old.当前状态 !== '已建议' && old.当前状态 !== '计划') {
      throw new DataError('suggestion_not_active', '这条建议当前状态是「' + old.当前状态 + '」，不能再被替代', { id, 当前状态: old.当前状态 });
    }
    if (old.当前状态 === '计划' && !replacePlan) {
      throw new DataError('plan_exists', '这条建议已经标为「计划」，不会自动替代；要改请用户确认后带 --替换计划', { 已有计划: old.id });
    }
    toReplaceMap.set(old.id, old);
  }

  const newProds = new Set(产品建议.map((x) => x.产品));
  if (newProds.size > 0) {
    for (const old of q.activeSuggestionsOn(all, 归属日期)) {
      if (toReplaceMap.has(old.id)) continue;
      const oldProds = old.产品建议 || [];
      if (!oldProds.some((x) => newProds.has(x.产品))) continue;
      if (old.当前状态 === '计划') {
        if (!replacePlan) {
          throw new DataError('plan_exists', '这一天已经有标为「计划」的同款产品建议，不会自动替代；要改请用户确认后带 --替换计划，或先取消旧计划', {
            已有计划: old.id, 归属日期, 产品建议: old.产品建议
          });
        }
        toReplaceMap.set(old.id, old);
      }
    }
  }

  assertSuggestionLimits(ctx, all, 归属日期, 产品建议);

  const rec = Object.assign(
    makeCommon(ctx.schema, '建议', { 发生时间: dt, 记录时间: now, 时间来源: null, 状态, 照片: [] }),
    { 归属日期, 范围, 缺口, 食物建议, 产品建议, 依据 }
  );
  assertValid(ctx.schema, '建议', rec);

  const changes = [];
  for (const old of toReplaceMap.values()) {
    const ch = Object.assign(
      makeCommon(ctx.schema, '建议状态变更', { 发生时间: now, 记录时间: now, 时间来源: null, 状态: '有效', 照片: [] }),
      { 建议编号: old.id, 新状态: '被替代', 替代它的建议编号: rec.id, 原因: old.当前状态 === '计划' ? '用户确认替换原计划' : '同日新建议替代' }
    );
    assertValid(ctx.schema, '建议状态变更', ch);
    changes.push(ch);
  }

  store.append(fileOf(info.dir, ctx.schema, '建议'), [rec, ...changes]);
  return { 记录: rec, 替代了: changes.map((c) => c.建议编号), 状态变更记录: changes, 文件: 'data/' + ctx.schema.记录.建议.文件 };
}

// ---------- 7. suggest status（营养卡，首期命令） ----------
function suggestStatus(ctx, opts) {
  a.checkAllowed(opts, ['id', '新状态', '替代编号', '原因']);
  const info = ensureDataDir(ctx.dataDir);
  const loaded = q.loadData(info.dir);
  const all = q.withStatus(loaded.records);

  const sugId = a.reqStr(opts, 'id');
  const 新状态 = a.reqStr(opts, '新状态');
  // 「已被替换」是旧版（07h～0.3.11）由全天建议落账时自动追加的状态；2026-12-18 起自动路径不再产生它，
  // 状态值保留只为读旧数据。人工入口照旧不收：传了直接报错，不产生任何写入。
  if (新状态 === '已被替换') {
    throw new DataError('invalid_arg', '「已被替换」不由人工写入（旧版自动状态的遗留值，只作读取兼容）。人工改状态请用 已服用 / 已取消 / 被替代', { 新状态 });
  }
  const sug = q.findById(all, sugId);
  if (!sug) throw new DataError('suggestion_not_found', '找不到这条建议：' + sugId, { id: sugId });
  if (sug.类型 !== '建议') throw new DataError('invalid_arg', '这条记录不是建议：' + sugId, { id: sugId, 类型: sug.类型 });
  if (sug.当前状态 === '已更正') {
    const latest = q.currentOf(all, sugId);
    throw new DataError('already_corrected', '这条建议已经被更正过了，请改最新编号的状态', { 旧编号: sugId, 新编号: latest ? latest.id : null });
  }
  if (sug.当前状态 !== '已建议' && sug.当前状态 !== '计划') {
    throw new DataError('suggestion_not_active', '这条建议当前状态已经是「' + sug.当前状态 + '」，不能再改状态', { id: sug.id, 当前状态: sug.当前状态 });
  }
  const 替代编号 = a.has(opts, '替代编号') ? a.one(opts, '替代编号') : null;
  if (新状态 === '被替代' && !替代编号) {
    throw new DataError('missing_arg', '新状态是「被替代」时必须传 --替代编号', { 参数: '替代编号' });
  }
  if (替代编号) {
    const rep = q.findById(all, 替代编号);
    if (!rep || rep.类型 !== '建议') throw new DataError('suggestion_not_found', '找不到替代它的建议：' + 替代编号, { 替代编号 });
  }
  const now = nowIso();
  const rec = Object.assign(
    makeCommon(ctx.schema, '建议状态变更', { 发生时间: now, 记录时间: now, 时间来源: null, 状态: '有效', 照片: [] }),
    { 建议编号: sug.id, 新状态, 替代它的建议编号: 替代编号 }
  );
  if (a.has(opts, '原因')) rec.原因 = a.one(opts, '原因');
  assertValid(ctx.schema, '建议状态变更', rec);
  store.append(fileOf(info.dir, ctx.schema, '建议状态变更'), [rec]);
  return { 记录: rec, 原建议: sug.id, 文件: 'data/' + ctx.schema.记录.建议状态变更.文件 };
}

// ---------- 8. correct（更正）与 correct --撤销（撤销） ----------
// 产品服用、体重的记录可以撤销（用户说「多拍了一张」「这条称重记错了」）。别的类型以后要开放时加在这里，数据格式不用改。
const UNDOABLE_TYPES = ['产品服用', '体重', '运动', '力量测试'];

// —— 「改最近一条」（v1.0 §4.4）——
// --最近 体重 / 餐 / 深蓝 / 浅蓝：脚本自己找记录，不用模型先查编号；找不准（没有这类记录）才报错让模型列候选。
// 「最近一条」= 发生时间最大（同一时刻取记录时间最大，再按文件行号）；只看读取时有效（未被更正、未撤销）的记录。
const LATEST_KINDS = {
  体重: { 类型: '体重', 名称: '体重' },
  餐: { 类型: '饮食', 名称: '一餐' },
  深蓝: { 类型: '产品服用', 产品: '深蓝', 名称: '深蓝' },
  浅蓝: { 类型: '产品服用', 产品: '浅蓝', 名称: '浅蓝' },
  运动: { 类型: '运动', 名称: '运动' },
  力量测试: { 类型: '力量测试', 名称: '力量测试' }
};
function latestRecordFor(all, kind) {
  const spec = LATEST_KINDS[kind];
  if (!spec) {
    throw new DataError('invalid_arg', '--最近 只收：体重 / 餐 / 深蓝 / 浅蓝 / 运动 / 力量测试，现在是：' + kind, { 参数: '最近', 值: kind });
  }
  const pool = q.effective(all, spec.类型).filter((r) => (spec.产品 ? r.产品 === spec.产品 : true));
  if (!pool.length) {
    throw new DataError('record_not_found', '没有找到可改的「' + kind + '」记录（' + spec.名称 + '一条都没有，或都已更正 / 撤销）', { 最近: kind });
  }
  let pick = pool[0];
  for (const r of pool) {
    const c = q.compareTime(r.发生时间, pick.发生时间);
    const c2 = c === 0 ? q.compareTime(r.记录时间, pick.记录时间) : 0;
    const lineA = r._line === undefined ? -1 : r._line;
    const lineB = pick._line === undefined ? -1 : pick._line;
    if (c > 0 || (c === 0 && (c2 > 0 || (c2 === 0 && lineA > lineB)))) pick = r;
  }
  return pick;
}

// 撤销一条记录：追加一条「撤销」记录，和被撤销的记录放在同一个文件里；被撤销的那一行不动，读取时不再计入。
function undoRecord(ctx, opts) {
  a.checkAllowed(opts, ['id', '最近', '撤销']);
  // 数据目录都不存在时直接报找不到，不为了撤销去建目录
  if (!fs.existsSync(ctx.dataDir)) throw new DataError('record_not_found', '找不到这条记录：数据目录还不存在', { 数据目录: ctx.dataDir });
  const info = ensureDataDir(ctx.dataDir);
  const loaded = q.loadData(info.dir);
  const all = q.withStatus(loaded.records);

  // --最近 体重 / 深蓝 / 浅蓝（v1.0 §4.4）：脚本自己找最近一条，不用模型先查编号
  let old = null;
  if (a.has(opts, '最近')) {
    old = latestRecordFor(all, a.one(opts, '最近'));
  } else {
    const oldIdArg = a.reqStr(opts, 'id');
    old = q.findById(all, oldIdArg);
    if (!old) throw new DataError('record_not_found', '找不到这条记录：' + oldIdArg, { id: oldIdArg });
  }
  const oldId = old.id;
  if (old.当前状态 === '已更正') {
    const latest = q.currentOf(all, oldId);
    throw new DataError('already_corrected', '这条记录已经被更正过了，请撤销最新的那条', { 旧编号: oldId, 新编号: latest ? latest.id : null });
  }
  if (old.当前状态 === '已撤销') {
    throw new DataError('already_undone', '这条记录已经撤销过了，不用再撤销', { 编号: oldId, 撤销记录: old.撤销记录 || null });
  }
  if (!UNDOABLE_TYPES.includes(old.类型)) {
    throw new DataError('undo_unsupported', '目前只能撤销产品服用、体重、运动、力量测试的记录，不能撤销「' + String(old.类型) + '」', { 编号: oldId, 类型: old.类型 });
  }
  if (typeof old.关联建议编号 === 'string') {
    throw new DataError('undo_unsupported', '这一份对上了建议，暂不支持撤销', { 编号: oldId, 关联建议编号: old.关联建议编号 });
  }

  const now = nowIso();
  const rec = Object.assign(
    makeCommon(ctx.schema, '撤销', { 发生时间: now, 记录时间: now, 时间来源: null, 状态: '有效', 照片: [] }),
    { 撤销的记录: old.id }
  );
  assertValid(ctx.schema, '撤销', rec);
  const file = fileOf(info.dir, ctx.schema, old.类型);
  store.append(file, [rec]);
  const res = {
    撤销记录: rec,
    撤销了: old.id,
    撤销的类型: old.类型,
    文件: 'data/' + ctx.schema.记录[old.类型].文件
  };
  // 撤销产品服用落在晚餐后窗口时，按撤销后的数据重写全天建议（产品建议照旧）；
  // 面板「接下来怎么吃」块也随这次撤销重新生成（v1.0 §6.2）
  if (old.类型 === '产品服用') {
    try {
      res.全天建议 = writeDinnerAdvice(ctx, info.dir, belongDate(old.发生时间));
    } catch (e) {
      res.全天建议 = dinnerAdviceError(e);
    }
    try {
      res.饮食建议 = writeNextEatBlock(ctx, info.dir, belongDate(old.发生时间));
    } catch (e) {
      res.饮食建议 = dinnerAdviceError(e);
    }
  }
  // 只追加、不删除：被撤销那份的照片还留在数据目录里
  const photoCount = Array.isArray(old.照片) ? old.照片.length : 0;
  if (photoCount > 0) res.提示 = '被撤销的那份记录和它的 ' + photoCount + ' 张照片都还留着，没有删除；只是以后读取、统计都不再算这一份。';
  return res;
}

function correctRecord(ctx, opts) {
  if (a.has(opts, '撤销')) {
    if (a.flagBool(opts, '撤销', false)) return undoRecord(ctx, opts);
    throw new DataError('invalid_arg', '--撤销 只能传 true；要更正记录就不要带 --撤销', { 参数: '撤销' });
  }
  const info = ensureDataDir(ctx.dataDir);
  const loaded = q.loadData(info.dir);
  const all = q.withStatus(loaded.records);

  // --最近 体重 / 餐 / 深蓝 / 浅蓝（v1.0 §4.4）：脚本自己找最近一条，不用模型先查编号；
  // 找不准（没有这类记录）才报错，让模型列出记录请用户指认
  let old = null;
  if (a.has(opts, '最近')) {
    old = latestRecordFor(all, a.one(opts, '最近'));
  } else {
    const oldId = a.reqStr(opts, 'id');
    old = q.findById(all, oldId);
    if (!old) throw new DataError('record_not_found', '找不到这条记录：' + oldId, { id: oldId });
  }
  const oldId = old.id;
  if (old.当前状态 === '已更正') {
    const latest = q.currentOf(all, oldId);
    throw new DataError('already_corrected', '这条记录已经被更正过了，请直接更正最新的那条', { 旧编号: oldId, 新编号: latest ? latest.id : null });
  }
  if (old.当前状态 === '已撤销') {
    throw new DataError('already_undone', '这条记录已经撤销了，不能再更正；要重新记，请重新拍卡', { 编号: oldId });
  }
  if (old.类型 === '撤销') throw new DataError('invalid_arg', '撤销记录不能更正', { 编号: oldId });

  const type = old.类型;
  const spec = ctx.schema.记录[type];
  if (!spec) throw new DataError('schema_invalid', '不认识的记录类型：' + type, { 类型: type });

  const allowedByType = {
    档案: [...PROFILE_STR, ...PROFILE_INT, ...PROFILE_NUM, ...PROFILE_BOOL, '过敏-乳', '过敏-乳糖不耐受', '过敏-大豆', '过敏-其他', '发生时间', '照片', '照片类别', '清空照片'],
    饮食: ['餐次', '识别', '蛋白节点', ...CATEGORIES, ...NUTRIENTS, '来源', '提交方式', '点评', '进食比例', '份量依据', '多样性-绿叶克数', '多样性-水果克数', '折干豆克数', '折算来源', '发生时间', '时间来源', '照片', '照片类别', '清空照片'],
    日确认: ['完整', '日期', '时间来源'],
    产品服用: ['产品', '关联建议', '取消关联建议', '发生时间', '时间来源', '照片', '照片类别', '清空照片'],
    体重: ['体重', '报数单位', '单位确认', '体脂率', '腰围', '读数来源', '发生时间', '时间来源', '照片', '照片类别', '清空照片'],
    补剂: ['名称', '成分', '清空成分', '每日用量', '用量单位', '服用时间', '开始日期', '停用日期', '清空停用日期', '来源', '时间来源', '照片', '照片类别', '清空照片'],
    建议: ['归属日期', '范围', '状态', '缺口', '清空缺口', '食物建议', '清空食物建议', '产品建议', '清空产品建议', '依据', '发生时间'],
    建议状态变更: ['新状态', '替代编号', '清空替代编号', '原因'],
    运动: ['记录', '时长', '强度', '类型原文', '手表千卡', '时长来源', '强度来源', '发生时间', '时间来源', '照片', '照片类别', '清空照片'],
    力量测试: ['记录', '成绩', '器械', '瓶数', '哪只手', '发生时间', '时间来源', '照片', '照片类别', '清空照片']
  };
  a.checkAllowed(opts, ['id', '最近', ...(allowedByType[type] || [])]);

  // 拷贝原记录的 schema 字段，去掉读取时加上去的内部字段
  const rec = {};
  for (const k of [...Object.keys(ctx.schema.共有字段), ...Object.keys(spec.专有字段)]) {
    if (old[k] !== undefined) rec[k] = JSON.parse(JSON.stringify(old[k]));
  }
  let changed = false;

  if (a.has(opts, '发生时间')) { rec.发生时间 = a.parseDtArg(a.one(opts, '发生时间'), '--发生时间'); changed = true; }
  if (a.has(opts, '时间来源')) { rec.时间来源 = a.one(opts, '时间来源'); changed = true; }

  if (type === '档案') {
    if (applyProfileFlags(rec, opts)) changed = true;
    if (a.has(opts, '活动档') || typeof rec.活动系数 !== 'number') lockActivityCoefficient(ctx, rec, rec, a.has(opts, '活动档'));
  } else if (type === '饮食') {
    for (const k of ['餐次', '识别', '来源', '提交方式', '点评', '蛋白节点']) {
      if (a.has(opts, k)) { rec[k] = a.one(opts, k); changed = true; }
    }
    // --餐次 按钟点：和 meal add 一样，按更正后的发生时间的钟点定餐次（原来按钟点记的饭改了时间时用）。
    // 没另外传 --蛋白节点 的，节点跟着新餐次走
    if (rec.餐次 === targets.CLOCK_MEAL) {
      rec.餐次 = targets.mealOfSlot(targets.clockSlot(rec.发生时间, targets.loadCalc(ctx.skillDir)));
      if (!a.has(opts, '蛋白节点')) rec.蛋白节点 = targets.proteinNodeOfMeal(rec.餐次);
    }
    for (const c of CATEGORIES) {
      if (a.has(opts, c)) { rec.分类[c] = a.parseNum(a.one(opts, c), '--' + c); changed = true; }
    }
    for (const n of NUTRIENTS) {
      if (a.has(opts, n)) { rec.估算[n] = a.parseNum(a.one(opts, n), '--' + n); changed = true; }
    }
    // 聚餐字段：平分比例和份量依据也可以更正
    if (a.has(opts, '进食比例')) { rec.进食比例 = a.parseNum(a.one(opts, '进食比例'), '--进食比例'); changed = true; }
    if (a.has(opts, '份量依据')) { rec.份量依据 = a.one(opts, '份量依据'); changed = true; }
    // 多样性：克数可以更正；没传的原样保留（拷贝旧记录时已经带上）
    if (a.has(opts, '多样性-绿叶克数') || a.has(opts, '多样性-水果克数')) {
      const div = rec.多样性 && typeof rec.多样性 === 'object' ? Object.assign({}, rec.多样性) : { 绿叶克数: 0, 水果克数: 0 };
      if (a.has(opts, '多样性-绿叶克数')) div.绿叶克数 = a.parseNum(a.one(opts, '多样性-绿叶克数'), '--多样性-绿叶克数');
      if (a.has(opts, '多样性-水果克数')) div.水果克数 = a.parseNum(a.one(opts, '多样性-水果克数'), '--多样性-水果克数');
      rec.多样性 = div;
      changed = true;
    }
    if (a.has(opts, '折干豆克数')) { rec.折干豆克数 = a.parseNum(a.one(opts, '折干豆克数'), '--折干豆克数'); changed = true; }
    if (a.has(opts, '折算来源')) { rec.折算来源 = a.one(opts, '折算来源'); changed = true; }
    if (changed) rec.主营养素 = targets.mainNutrient(rec.分类);
  } else if (type === '日确认') {
    if (a.has(opts, '完整')) { rec.完整 = a.parseBool(a.one(opts, '完整'), '--完整'); changed = true; }
    if (a.has(opts, '日期')) { rec.发生时间 = dayStart(a.parseDateArg(a.one(opts, '日期'), '--日期')); changed = true; }
  } else if (type === '产品服用') {
    if (a.has(opts, '产品')) { rec.产品 = a.one(opts, '产品'); changed = true; }
    if (a.flagBool(opts, '取消关联建议', false)) {
      rec.关联建议编号 = null;
      rec.服用方式 = '自行服用';
      changed = true;
    } else if (a.has(opts, '关联建议')) {
      const sugId = a.one(opts, '关联建议');
      const sug = q.findById(all, sugId);
      if (!sug || sug.类型 !== '建议') throw new DataError('suggestion_not_found', '找不到这条建议：' + sugId, { id: sugId });
      rec.关联建议编号 = sug.id;
      rec.服用方式 = '对上建议';
      changed = true;
    }
  } else if (type === '体重') {
    // 改体重必须带单位（新数按哪个单位报的）：只改 --报数单位 不改数没有意义，拦下来
    const hasW = a.has(opts, '体重');
    const hasU = a.has(opts, '报数单位');
    if (hasU && !hasW) {
      throw new DataError('invalid_arg', '改 --报数单位 要同时传 --体重（按新单位报的数），一起换算', { 参数: '报数单位' });
    }
    if (hasW) {
      const unit = hasU ? a.one(opts, '报数单位') : rec.报数单位;
      if (unit !== 'kg' && unit !== '斤') {
        throw new DataError('invalid_arg', '--报数单位 只能是 kg / 斤；这条记录原来没有单位（只记了体脂率或腰围），更正体重时要带上', { 参数: '报数单位', 值: unit });
      }
      // 这条原来没有体重（只记了体脂率、腰围）时，更正成有体重要补读数来源（和 weight add 同一道校验）
      if (rec.体重 === undefined && rec.读数来源 === undefined && !a.has(opts, '读数来源')) {
        throw new DataError('missing_arg', '这条记录原来没有体重，更正成有体重时要带上 --读数来源（用户说 / 秤读数照片）', { 参数: '读数来源' });
      }
      const raw = a.parseNum(a.one(opts, '体重'), '--体重');
      const converted = unit === '斤' ? raw / 2 : raw;
      if (converted < 10 || converted > 400) throw weightOutOfRange(raw, unit);
      // 更正和写入同一道单位守卫：更正成 kg 的数超出没说单位可按 kg 理解的带时，也要先问过、带 --单位确认 true（丙-1）
      if (unit === 'kg' && converted > WEIGHT_KG_PLAUSIBLE.最大 && !a.flagBool(opts, '单位确认', false)) {
        throw unitConfirm(raw, '更正成 kg 的数超出了没说单位时可按 kg 理解的带（25～130）：先问用户一句，用户确认是公斤后带上 --单位确认 true 再更正');
      }
      rec.体重 = Math.round(converted * 100) / 100;
      rec.报数单位 = unit;
      changed = true;
    }
    for (const k of ['体脂率', '腰围', '读数来源']) {
      if (a.has(opts, k)) {
        if (k === '读数来源' && a.one(opts, k) !== '用户说' && a.one(opts, k) !== '秤读数照片') {
          throw new DataError('invalid_arg', '--读数来源 只能是 用户说 / 秤读数照片，现在是：' + a.one(opts, k), { 参数: '读数来源', 值: a.one(opts, k) });
        }
        rec[k] = k === '读数来源' ? a.one(opts, k) : a.parseNum(a.one(opts, k), '--' + k); changed = true;
      }
    }
  } else if (type === '补剂') {
    for (const k of ['名称', '用量单位', '服用时间', '来源']) {
      if (a.has(opts, k)) { rec[k] = a.one(opts, k); changed = true; }
    }
    if (a.has(opts, '每日用量')) { rec.每日用量 = a.parseNum(a.one(opts, '每日用量'), '--每日用量'); changed = true; }
    if (a.has(opts, '开始日期')) { rec.开始日期 = a.parseDateArg(a.one(opts, '开始日期'), '--开始日期'); rec.发生时间 = dayStart(rec.开始日期); changed = true; }
    if (a.flagBool(opts, '清空停用日期', false)) { rec.停用日期 = null; changed = true; }
    else if (a.has(opts, '停用日期')) { rec.停用日期 = a.parseDateArg(a.one(opts, '停用日期'), '--停用日期'); changed = true; }
    if (rec.停用日期 !== null && rec.停用日期 < rec.开始日期) {
      throw new DataError('invalid_arg', '停用日期不能早于开始日期', { 开始日期: rec.开始日期, 停用日期: rec.停用日期 });
    }
    if (a.flagBool(opts, '清空成分', false)) { rec.主要成分 = []; changed = true; }
    if (a.has(opts, '成分')) {
      rec.主要成分 = a.many(opts, '成分').map((raw) => {
        const [n, amount, unit] = a.parseTriple(raw, '--成分');
        return { 名称: n, 每份含量: amount, 单位: unit };
      });
      changed = true;
    }
  } else if (type === '建议') {
    if (a.has(opts, '归属日期')) { rec.归属日期 = a.parseDateArg(a.one(opts, '归属日期'), '--归属日期'); changed = true; }
    if (a.has(opts, '范围')) { rec.范围 = a.one(opts, '范围'); changed = true; }
    if (a.has(opts, '状态')) { rec.状态 = a.one(opts, '状态'); changed = true; }
    if (a.flagBool(opts, '清空食物建议', false)) { rec.食物建议 = null; changed = true; }
    else if (a.has(opts, '食物建议')) { rec.食物建议 = a.one(opts, '食物建议'); changed = true; }
    if (a.has(opts, '依据')) { rec.依据 = a.one(opts, '依据'); changed = true; }
    if (a.flagBool(opts, '清空缺口', false)) { rec.缺口 = {}; changed = true; }
    if (a.has(opts, '缺口')) { rec.缺口 = parseGapOpts(opts); changed = true; }
    if (a.flagBool(opts, '清空产品建议', false)) { rec.产品建议 = []; changed = true; }
    if (a.has(opts, '产品建议')) { rec.产品建议 = parseProductAdviceOpts(opts); changed = true; }
  } else if (type === '建议状态变更') {
    if (a.has(opts, '新状态')) { rec.新状态 = a.one(opts, '新状态'); changed = true; }
    if (a.flagBool(opts, '清空替代编号', false)) { rec.替代它的建议编号 = null; changed = true; }
    else if (a.has(opts, '替代编号')) { rec.替代它的建议编号 = a.one(opts, '替代编号'); changed = true; }
    if (a.has(opts, '原因')) { rec.原因 = a.one(opts, '原因'); changed = true; }
  } else if (type === '运动') {
    const patch = require('./exercise').correctExerciseFields(old, rec, opts);
    Object.assign(rec, patch);
    changed = changed || Object.keys(patch).some((k) => rec[k] !== old[k]);
  } else if (type === '力量测试') {
    const patch = require('./exercise').correctTestFields(old, rec, opts, q.profileOn(all, String(old.发生时间 || '').slice(0, 10)));
    Object.assign(rec, patch);
    changed = changed || Object.keys(patch).some((k) => rec[k] !== old[k]);
  }

  let plans = [];
  if (a.flagBool(opts, '清空照片', false)) {
    rec.照片 = [];
    if (type === '饮食') rec.照片摘要 = [];
    changed = true;
  } else if (a.has(opts, '照片')) {
    const defaultCat = type === '饮食' ? rec.餐次 : type === '产品服用' ? (rec.产品 + '卡') : '其他卡';
    // 饮食、产品服用的照片按归属日期放目录（凌晨 4 点前算前一天）
    plans = planPhotos(info.dir, a.many(opts, '照片'), rec.发生时间, a.one(opts, '照片类别') || defaultCat, type === '饮食' || type === '产品服用');
    if (type === '饮食') checkMealPhotoDupes(all, plans, old.id);
    rec.照片 = plans.map((p) => p.相对路径);
    if (type === '饮食') rec.照片摘要 = plans.map((p) => p.sha256);
    changed = true;
  }

  if (!changed) throw new DataError('nothing_changed', '没有传任何要更正的字段', { id: oldId });

  const now = nowIso();
  rec.id = makeId(spec.id前缀, now);
  rec.记录时间 = now;
  rec.更正自 = old.id;
  rec.schema = ctx.schema.版本;

  assertValid(ctx.schema, type, rec);
  // 更正产品服用的记录（2026-12-18 定稿 v0.2 §3.3）：不设份数检查，改成深蓝也不再拒。
  // 0.3.15 起：过敏不再分支，改成深蓝不再返回「过敏提醒」（负责人 2026-12-20 裁定）。
  commitPhotos(plans);
  store.append(fileOf(info.dir, ctx.schema, type), [rec]);
  const res = { 记录: rec, 更正自: old.id, 文件: 'data/' + spec.文件 };
  // 改了时间、餐次或产品，但沿用了原来的照片：照片文件名是按原来那次记录起的，这里不改名
  const keptPhotos = rec.照片.length - plans.length;
  if (keptPhotos > 0 && (rec.发生时间 !== old.发生时间 || rec.餐次 !== old.餐次 || rec.产品 !== old.产品)) {
    res.提示 = '沿用的 ' + keptPhotos + ' 张原照片还在原来的路径和文件名下，没有移动或改名（文件名里的时间和类别是更正前的）。';
  }
  // 饭和产品更正后算在哪一天哪一餐（归属日期 / 归到 / 算在 / 记在），和写入时给的是同一组，回复里照着说。
  // 只换照片、别的没改的，这一组数和原来一样
  if (type === '饮食') {
    const mealSlot = mealSlotName(rec.餐次, rec.发生时间, ctx.skillDir);
    Object.assign(res, whereWords(rec.发生时间, mealSlot), { 只计入全天: rec.餐次 === '加餐' });
  } else if (type === '产品服用') {
    const slot = productSlotName(rec.发生时间, ctx.skillDir);
    Object.assign(res, whereWords(rec.发生时间, slot), { 只计入全天: slot !== null && targets.snackOnly(slot) });
  }
  // 改了蛋白、膳食纤维、餐次、蛋白节点或时间的饮食记录，重判这一餐的单餐建议（撤回或保留）；只换照片、只改别的字段不用复查
  if (type === '饮食' && ['蛋白', '膳食纤维', '餐次', '蛋白节点', '发生时间'].some((k) => a.has(opts, k))) {
    res.建议复查 = rejudgeMealAdvice(ctx, info.dir, all, old, rec);
  }
  // 体重卡：体重记录更正后带着新数复查联动——只在返回里报告状态，不自动更新基准（那是 weight add 的事）。
  // 甲-2（R1）：如果当初的联动快照是被这一条触发的（档案里「阈值 / BMI 跨线」快照的记录时间和原记录相同，
  // weight add 写记录和快照用同一个时刻），用更正后的体重序列按现有参考体重规则重算，
  // 追加一条「更正恢复」快照把基准体重恢复为重算值——旧快照不动（只追加）；
  // 重算值和当前基准一致时也照样追加，保证读取时以最新快照为准。回复里多一句告知（复述数，不评价）。
  if (type === '体重' && ['体重', '体脂率', '腰围', '发生时间'].some((k) => a.has(opts, k))) {
    const allNow = q.withStatus(q.loadData(info.dir).records);
    const judge = weightLib.evaluateLinkage(allNow, null);
    res.联动复查 = {
      可判: judge.可判,
      满足: Boolean(judge.满足),
      触发: judge.满足 ? judge.触发 : null,
      参考体重: judge.参考体重,
      基准体重: judge.基准体重,
      两次: judge.两次,
      说明: judge.满足
        ? '更正后的最近两次称重仍满足更新条件；用户下次报体重时会自动更新基准体重（两次平均值），或者现在就用 --更新目标 true 更新'
        : (judge.原因 || '更正后的最近两次称重没到更新条件，基准体重不变')
    };
    // 甲-2（R1）：如果当初的联动快照是被这一条触发的（档案里「阈值 / BMI 跨线」快照的记录时间和原记录相同），
    // 按更正后的序列恢复基准体重——联动仍满足 → 恢复为两次平均值；不再满足 → 恢复为该快照之前的基准体重。旧快照不动（只追加）。
    const triggeredByThis = allNow.some((r) => r.类型 === '档案' && (r.触发 === '阈值' || r.触发 === 'BMI 跨线') && r.记录时间 === old.记录时间);
    if (triggeredByThis) {
      try {
        let restoreTo = judge.满足 ? judge.参考体重 : null;
        let restoreNote = '';
        if (restoreTo !== null) {
          restoreNote = '按更正后的记录，最近两次称重仍满足更新条件，基准体重恢复为两次平均值 ' + weightLib.round2(restoreTo) + ' kg';
        } else {
          const tl = q.profileTimeline(allNow);
          const idx = tl.findIndex((it) => (it.r.触发 === '阈值' || it.r.触发 === 'BMI 跨线') && it.r.记录时间 === old.记录时间);
          if (idx > 0 && typeof tl[idx - 1].r.当前体重 === 'number') {
            restoreTo = tl[idx - 1].r.当前体重;
            restoreNote = '按更正后的记录不再满足更新条件，基准体重恢复为该快照之前的 ' + weightLib.round2(restoreTo) + ' kg';
          }
        }
        if (restoreTo !== null) {
          const snap = appendWeightSnapshot(ctx, info, allNow, {
            当前体重: restoreTo,
            体重来源: '体重卡',
            触发: '更正恢复',
            变更说明: restoreNote
          }, now);
          res.联动复查.已恢复基准 = true;
          res.联动复查.恢复到 = weightLib.round2(restoreTo);
          res.联动复查.快照 = snap.id;
          res.联动复查.说明 = '更正的这条当初触发过基准体重自动更新，已按更正后的记录把基准体重恢复为 ' + weightLib.round2(restoreTo) + ' kg（旧快照没动）。';
        } else {
          res.联动复查.恢复失败 = '找不到要恢复到的基准体重（该快照之前没有更早的档案）';
        }
      } catch (e) {
        res.联动复查.恢复失败 = e && e.message ? e.message : String(e);
      }
    }
  }
  // 饮食、产品服用的更正落在晚餐后窗口时，按更正后的数据重写全天建议（「接下来怎么吃」）
  if (type === '饮食' || type === '产品服用') {
    try {
      res.全天建议 = writeDinnerAdvice(ctx, info.dir, belongDate(rec.发生时间));
    } catch (e) {
      res.全天建议 = dinnerAdviceError(e);
    }
  }
  // 更正后的回复稿。饮食更正照记一餐的格式给（【这一餐】起的整份）；产品更正在晚餐后重算写入时给全天口径的两三行。
  // 兜住：出错不影响已经写下的更正。
  try {
    if (type === '饮食') {
      const mealSlot2 = mealSlotName(rec.餐次, rec.发生时间, ctx.skillDir);
      const w2 = whereWords(rec.发生时间, mealSlot2);
      // 更正路径没有新的建议写入：「过」的行只认这一餐还挂着的、当前状态「已建议」的单餐建议（复查撤回的不算）
      const allNow = q.withStatus(q.loadData(info.dir).records);
      const ids = chainIds(allNow, rec);
      const linkedActive = q.effective(allNow, '建议').filter((s) => {
        const m = SUGGEST_MEAL_BASIS_RE.exec(s.依据 || '');
        return m && ids.has(m[1]) && s.当前状态 === '已建议';
      });
      const adviceLike = {
        结果: linkedActive.length ? '已建议' : '无',
        单子: linkedActive.flatMap((s) => (s.产品建议 || []).map((x) => ({ 产品: x.产品 }))),
        挡下的: []
      };
      // 面板「接下来怎么吃」块随更正重新生成；回复稿按 v1.0 §4.6 四句（确认由助手写）
      res.饮食建议 = writeNextEatBlock(ctx, info.dir, w2.归属日期);
      const block2 = mealReplyBlock(ctx, info.dir, rec, w2.归属日期);
      const 回复块 = buildMealReply(ctx, info.dir, rec, w2.归属日期, block2, adviceLike, res.全天建议);
      res.回复稿 = 回复块.回复稿;
      if (回复块.说明) res.回复稿说明 = 回复块.说明;
    }
  } catch (e) {
    res.回复稿 = null;
    res.回复稿说明 = '回复稿这一步出错（' + (e && e.message ? e.message : String(e)) + '）；更正已经写入，不受影响。不重试。';
  }
  return res;
}

// mealPrecheckData 给只读命令 meal precheck 用（compute.js 的 mealPrecheckCmd 调这里）；其余都是写入命令
module.exports = { profileSet, mealAdd, dayComplete, productAdd, supplementAdd, suggestAdd, suggestStatus, correctRecord, mealPrecheckData, weightAdd, planAdd, SUGGEST_MEAL_BASIS_RE, defaultAvatarId, ensureCoefficientMigration, appendWeightSnapshot, planPhotos, commitPhotos, latestRecordFor };
