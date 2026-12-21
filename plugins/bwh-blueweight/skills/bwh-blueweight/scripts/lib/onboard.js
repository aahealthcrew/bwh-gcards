// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 0.3.13 技能瘦身：两条新命令，旧命令一个不删、不改名（开发说明 v1.3 §10.6）。
//   bw start   —— 一条命令给出：有没有用户、当前是谁、数据目录在不在、档案缺哪几项、
//                 允许规则配了没有、下一步该做什么。合并 user list / user current / where / profile get
//                 的「建档开场要用的那一部分」，模型不用再连跑四条只读命令。
//   bw onboard —— 带称呼和全部建档项，一次建用户（user new 同一套规则）并写入档案（profile set 同一条路径）。
//                 缺必填项时不写，返回缺哪几项（照着问，不用重读建档.md）；减重且没选档时顺带把
//                 bw pace 的三档问话算好带回来，节奏一问不用单独再跑一条命令。
// 本文件不含任何健康数值：问话里的「每天少吃约 X 千卡」由 bw pace 现算（targets.js 的既有规则），这里只转发。

const path = require('path');
const a = require('./args');
const { DataError } = require('./datadir');
const q = require('./query');
const compute = require('./compute');
const users = require('./users');
const write = require('./write');
const compact = require('./compact');
const rebuild = require('./rebuild');
const time = require('./time');

// 头像 id → 名称。和 project/建档.md「头像」一节的表一致（测试里有逐项核对）。
const AVATAR_NAMES = {
  cat: '小猫', rabbit: '小兔', fox: '小狐', dog: '小狗',
  owl: '猫头鹰', penguin: '企鹅', deer: '小鹿', koala: '考拉',
  otter: '水獭', bird: '小鸟', hedgehog: '刺猬', mouse: '小鼠'
};

// 首次评估的那一句（建档.md「写入和回复」第 5 条；一生只说一次，句子原文照抄）。
// 0.3.15 起（负责人 2026-12-20 裁定）：乳制品过敏不再做判断，统一用普通句，不再按档案过敏分支。
const FIRST_ASSESS = '蛋白和膳食纤维不够的时候，可以从饭菜里补，也可以选深蓝、浅蓝。';

// 建档要收的项；必填 7 项 = 性别、出生年份、身高、当前体重、运动习惯、目标体重、便秘（0.3.16 起，
// 互动类型与数据流 v1.0 §3.1「建档必填 6 → 7 项，加『最近有没有便秘』」，负责人 2026-12-21 定稿）。
// 便秘答有 / 没有，决定膳食纤维目标用哪一档（targets.js：有 = 「有便秘下限」那一档）；脚本把它记成
// 档案已有的「排便规律」字段（有 = 不规律，没有 = 规律），不新增字段、数据格式 1.0 不变。
// 活动档不再是单独一问：跟运动习惯的答案走（150 分钟问法答「有 / 没有」，
// 助手按答案传 --活动档，2026-12-20 裁定③）。腰围、过敏 / 不耐受、期望时间、体脂率等其余选填项建档不问，
// 之后对话里提到就 bw profile set 记下。问法放宽（2026-12-20 裁定④）：出生年份可以直接答年龄（--年龄，脚本换算）；
// 目标体重可以答「减多少斤 / 公斤」（--减重 + --减重单位）或「保持」（--保持 true，记 维持），脚本换算、不追问。
const ONBOARD_PARAMS = ['昵称', '性别', '出生年份', '身高', '当前体重', '目标体重', '运动习惯', '活动档', '目标方向', '所选档', '年龄', '保持', '减重', '减重单位', '便秘', '排便规律', '腰围', '过敏-乳', '过敏-乳糖不耐受', '过敏-大豆', '过敏-其他', '期望时间', '体脂率', '头像', '变更说明', '照片', '照片类别', '不继承'];

const REQUIRED_ITEMS = [
  { 项: '性别', 参数: '--性别' },
  { 项: '出生年份', 参数: '--出生年份', 说明: '四位年份；可以直接答年龄（--年龄），脚本按当前年份换算，两项只传一个' },
  { 项: '身高', 参数: '--身高', 说明: 'cm，纯数字' },
  { 项: '当前体重', 参数: '--当前体重', 说明: 'kg，纯数字；报了斤先换算并在回显里请对方核对' },
  { 项: '运动习惯', 参数: '--运动习惯', 说明: '固定问法「每周中等强度运动加起来有没有达到 150 分钟？」答有 / 没有；原话记 --运动习惯，并按答案传 --活动档（有 → 有规律运动，没有 → 没有规律运动）。没答这一项就不写入，回复里用一句话说明还差这一项，不重复提问' },
  { 项: '目标体重', 参数: '--目标体重', 说明: 'kg，纯数字；可以直接答「减多少斤 / 公斤」（--减重 + --减重单位）或「保持」（--保持 true），脚本换算；三条只走一条' },
  { 项: '便秘', 参数: '--便秘', 说明: '有 / 没有（问句「最近有没有便秘？」，答有 / 没有）。决定膳食纤维目标用哪一档；脚本把它记成档案的「排便规律」（有 = 不规律，没有 = 规律）' }
];

// —— 0.3.15 v3 问法放宽（裁定④）：--年龄 / --保持 / --减重 在过门之前换算成档案字段 ——
// 出生年份 = 当前年份 − 年龄（当前年份按脚本时间取，BWH_NOW 感知）；目标体重 = 当前体重 − 减重（斤 ÷ 2 折 kg）
// 或 = 当前体重（保持，方向记 维持）。三条互斥；换算用的参数从副本里删掉，不进 schema 校验。
// opts 是调用方副本（onboardCmd 里已复制），这里直接改副本，不动调用方传入的对象（全局守则：不可变）。
function resolveLooseArgs(opts) {
  const hasAge = a.has(opts, '年龄');
  const hasKeep = a.flagBool(opts, '保持', false);
  if (a.has(opts, '保持') && !hasKeep) delete opts['保持']; // --保持 false 照「没传保持」处理
  const hasCut = a.has(opts, '减重');
  if (hasAge && a.has(opts, '出生年份')) {
    return new DataError('invalid_arg', '--出生年份 和 --年龄 只传一个：直接报年份传 --出生年份，报年龄传 --年龄', { 怎么改: '删掉其中一个再调一次' });
  }
  if (hasKeep && (hasCut || a.has(opts, '目标体重'))) {
    return new DataError('invalid_arg', '--保持 和 --减重 / --目标体重 只走一条：保持就只传 --保持 true', { 怎么改: '删掉其中一个再调一次' });
  }
  if (hasCut && a.has(opts, '目标体重')) {
    return new DataError('invalid_arg', '--目标体重 和 --减重 只传一个：报了目标公斤数传 --目标体重，说「减多少」传 --减重 + --减重单位', { 怎么改: '删掉其中一个再调一次' });
  }
  if (hasAge) {
    const age = _numOrNull(a.one(opts, '年龄'));
    if (age === null || !Number.isInteger(age) || age < 1 || age > 120) {
      return new DataError('invalid_arg', '--年龄 要是 1～120 的整数', { 怎么改: '照用户说的年龄传，如 --年龄 30' });
    }
    opts['出生年份'] = [String(Number(time.nowIso().slice(0, 4)) - age)];
    delete opts['年龄'];
  }
  if (hasKeep) {
    if (a.has(opts, '目标方向')) {
      return new DataError('invalid_arg', '传了 --保持 就不用传 --目标方向：保持按 维持 记', { 怎么改: '删掉 --目标方向 再调一次' });
    }
    const cur = _numOrNull(a.one(opts, '当前体重'));
    if (cur !== null) opts['目标体重'] = [String(cur)];
    opts['目标方向'] = ['维持'];
    delete opts['保持'];
  }
  if (hasCut) {
    if (!a.has(opts, '减重单位')) {
      return new DataError('invalid_arg', '--减重 要配 --减重单位（公斤 / 斤）', { 怎么改: '用户说公斤传 公斤、说斤传 斤，再调一次' });
    }
    const unit = a.one(opts, '减重单位');
    if (unit !== '公斤' && unit !== '斤') {
      return new DataError('invalid_arg', '--减重单位 只收 公斤 / 斤', { 怎么改: '用户说公斤传 公斤、说斤传 斤' });
    }
    const cut = _numOrNull(a.one(opts, '减重'));
    if (cut === null || cut <= 0) {
      return new DataError('invalid_arg', '--减重 要是大于 0 的数字', { 怎么改: '照用户说的要减的数传，如 --减重 10' });
    }
    const cur = _numOrNull(a.one(opts, '当前体重'));
    if (cur !== null) {
      const kg = unit === '斤' ? cut / 2 : cut;
      const goal = Math.round((cur - kg) * 10) / 10;
      if (goal <= 0) {
        return new DataError('invalid_arg', '要减的数比当前体重还大：核对一下要减多少', { 怎么改: '当前体重 ' + cur + '，减 ' + cut + ' ' + unit + ' 算出的目标体重不成立，请用户核对' });
      }
      opts['目标体重'] = [String(goal)];
    }
    delete opts['减重'];
    delete opts['减重单位'];
  }
  return null;
}

function _opt(opts, key) {
  return a.has(opts, key) ? a.one(opts, key) : null;
}

function _numOrNull(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// ---------- bw start ----------
function startCmd(ctx, opts) {
  a.checkAllowed(opts, []);
  const whereOut = compute.whereCmd(ctx, {});
  const rows = ctx.registry ? users.summaries(ctx.rootDir, ctx.registry) : [];
  let profile = null;
  if (ctx.dataDir) {
    try {
      const loaded = q.loadData(ctx.dataDir);
      const all = q.withStatus(loaded.records);
      const tl = q.profileTimeline(all);
      profile = tl.length ? compact.profileSlim(tl[tl.length - 1].r) : null;
    } catch (e) { profile = null; }
  }
  const missing = profile ? missingProfileItems(profile) : [
    // 昵称不是 6 项字段（它是称呼、建用户必需），但没有它建不了用户，放进「缺项」第 1 位
    { 项: '昵称', 参数: '--昵称', 需要问: true, 说明: '第 1 个问题「想让我怎么称呼你」；创建用户必需' },
    ...REQUIRED_ITEMS.map((it) => Object.assign({ 需要问: true }, it))
  ];
  const next = !ctx.registry || rows.length === 0
    ? '建档：先问「想让我怎么称呼你」，再用收到的昵称 bw onboard 一轮问完（缺的项见「缺项」）'
    : !ctx.user
      ? '换人：请用户拍身份卡（换人只认身份卡）'
      : !profile
        ? '建档：bw onboard 一轮问完（缺的项见「缺项」）'
        : missing.length
          ? '补档案：把缺的几项问齐，bw onboard 或 bw profile set 补上'
          : '可以直接记';
  const perm = { 已配: whereOut.允许规则已配 === true };
  if (whereOut.权限规则跳过) perm.跳过 = true;
  if (!perm.已配 && !perm.跳过) perm.建议规则 = whereOut.建议允许规则;
  return {
    存在: whereOut.存在,
    用户数: rows.length,
    当前用户: whereOut.当前用户,
    名单: rows.map((r) => ({ 短码: r.短码, 昵称: r.昵称, 是否当前: r.是否当前 === true })),
    档案: profile,
    缺项: missing,
    允许规则: perm,
    查看页: whereOut.查看页,
    下一步: next
  };
}

// 当前档案缺的必填项（建档.md 的必填口径；运动习惯可由活动档默认，不列；
// 活动档 0.3.15 起可缺不算缺项——补问发生在用营养卡之前，不在建档门上）。
function missingProfileItems(profile) {
  const missing = [];
  for (const it of REQUIRED_ITEMS) {
    // 「便秘」查档案里的「排便规律」（0.3.16 起建档必填；旧档案只有「便秘」字段的也算答过）
    const v = it.项 === '便秘' ? (profile.排便规律 === undefined ? profile.便秘 : profile.排便规律) : profile[it.项];
    if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
      missing.push(Object.assign({ 需要问: true }, it));
    }
  }
  const height = _numOrNull(profile.身高);
  const cur = _numOrNull(profile.当前体重);
  const goal = _numOrNull(profile.目标体重);
  const directionOk = profile.目标方向 === '减重' || profile.目标方向 === '维持' || profile.目标方向 === '增重';
  if (!directionOk) {
    missing.push({ 项: '目标方向', 参数: '--目标方向', 需要问: true, 说明: '目标体重低于当前体重就是 减重；不低于时问「想维持还是增重？」答了传 维持 / 增重' });
  } else if (profile.目标方向 === '减重' && height !== null && cur !== null && goal !== null && goal >= cur) {
    missing.push({ 项: '目标方向', 参数: '--目标方向', 需要问: true, 说明: '目标体重不低于当前体重：问「想维持还是增重？」，答了传 维持 / 增重' });
  }
  return missing;
}

// ---------- bw onboard ----------
// 建档一轮问完（负责人 2026-12-19 定）：称呼和其余各项放进同一轮；选填的仍是选填。
// 缺必填项：不写（不建用户、不写档案），返回缺哪几项；减重且没选档时顺带返回 bw pace 的问话和档对照。
function onboardCmd(ctx, opts) {
  a.checkAllowed(opts, ONBOARD_PARAMS);
  // 问法放宽的换算（--年龄 / --保持 / --减重）在过门之前做；换算只改这份副本，不动调用方传入的对象
  opts = Object.assign({}, opts);
  const looseErr = resolveLooseArgs(opts);
  if (looseErr) throw looseErr;
  // v1.0 §3.1：建档必填第 7 项「最近有没有便秘」（答有 / 没有）。脚本把它记成档案已有的「排便规律」字段
  //（有 = 不规律 → 纤维目标用「有便秘下限」那一档；没有 = 规律），不新增字段、数据格式 1.0 不变。
  if (a.has(opts, '便秘')) {
    const v = a.one(opts, '便秘');
    if (v !== '有' && v !== '没有') {
      throw new DataError('invalid_arg', '--便秘 只收 有 / 没有：照用户说的传，答有传 --便秘 有，答没有传 --便秘 没有', { 怎么改: '问句「最近有没有便秘？」，答有 / 没有' });
    }
    opts['排便规律'] = [v === '没有' ? 'true' : 'false'];
    delete opts['便秘'];
  }
  const missing = [];
  const have = {};
  for (const p of ['昵称', '性别', '运动习惯', '活动档', '目标方向', '所选档', '排便规律']) {
    have[p] = _opt(opts, p);
  }
  const nums = {};
  for (const p of ['出生年份', '身高', '当前体重', '目标体重']) {
    have[p] = _opt(opts, p);
    nums[p] = _numOrNull(have[p]);
  }
  // 昵称不是 6 项字段（它是称呼、建用户必需），但缺了建不了用户，照样拦
  if (have.昵称 === null || (typeof have.昵称 === 'string' && !have.昵称.trim())) {
    missing.unshift({ 项: '昵称', 参数: '--昵称', 需要问: true, 说明: '第 1 个问题「想让我怎么称呼你」；创建用户必需' });
  }
  for (const it of REQUIRED_ITEMS) {
    // 「便秘」这一项在传入时已换算成「排便规律」（--便秘 有 → 排便规律 false；没有 → true），按换算后的字段查缺
    const v = it.项 === '便秘' ? have.排便规律 : have[it.项];
    if (v === null || (typeof v === 'string' && !v.trim()) || (it.项 === '出生年份' && nums[it.项] === null)) {
      missing.push(Object.assign({ 需要问: true }, it));
    }
  }
  const height = nums.身高;
  const cur = nums.当前体重;
  const goal = nums.目标体重;
  const numbersKnown = height !== null && cur !== null && goal !== null;
  let direction = have.目标方向;
  if (direction === null && have.所选档 !== null) direction = '减重';
  if (direction === null && numbersKnown && goal < cur) direction = '减重';
  // 目标体重不低于当前体重：不出三档，要「维持 / 增重」（建档.md「节奏怎么问」）。传了 减重 也按缺项问。
  if (numbersKnown && goal >= cur && direction !== '维持' && direction !== '增重') {
    direction = null;
  }
  if (direction === null) {
    missing.push({ 项: '目标方向', 参数: '--目标方向', 需要问: true, 说明: numbersKnown && goal >= cur
      ? '目标体重不低于当前体重：问「想维持还是增重？」，答维持传 维持、答增重传 增重，不传 --所选档'
      : '目标体重低于当前体重就是 减重（选了 A/B/C 任一档也是 减重）' });
  }

  // 该走节奏一问的条件都齐了、只是没选档：把 bw pace 的问话现算好带回去，不落盘。
  // 活动档缺（用户跳过）时不出节奏问话——bw pace 需要活动档才算得出；照 0.3.12 建档.md，
  // 所选档留空按正常减重算（放不下时脚本自动按「体重维持」），活动档之后补了随时可再选。
  let pace = null;
  if (!missing.length && direction === '减重' && have.所选档 === null && have.活动档 !== null) {
    pace = compute.paceCmd({ skillDir: ctx.skillDir }, {
      性别: [have.性别], 身高: [have.身高], 当前体重: [have.当前体重], 活动档: [have.活动档], 目标体重: [have.目标体重]
    });
    if (pace.方向 === '减重' && pace.问话) {
      return {
        写入: false,
        缺项: [{ 项: '所选档（节奏）', 参数: '--所选档', 需要问: true, 说明: '用户答 A / B / C（或「最慢」「最快」这类）后，按「档」里的字母 → 档名对照传档名；对用户只说字母，不念档名' }],
        问话: pace.问话,
        档: pace.档,
        下一步: '把「问话」的几行照抄发给用户（末行也是问话的一部分）；用户选 C 再补一句「这一档对饮食执行要求较高」；答了以后带 --所选档 再调一次 bw onboard，这次就会写入'
      };
    }
    // 没有减重空间：不列三档，「说明」那句告诉用户，目标方向 减重、不传所选档（照建档.md），继续走写入
    if (pace.没有减重空间 === true) {
      pace = { 没有减重空间: true, 说明: pace.说明 };
    } else {
      pace = null; // 维持或增重等别的情况：上面已经把方向列进缺项，这里不用再给
    }
  }

  if (missing.length) {
    return {
      写入: false,
      缺项: missing,
      下一步: '把缺的几项放进同一轮问完（选填的不用追问），答齐后再调一次 bw onboard；这次什么都没有写'
    };
  }

  // —— 写入路径：先建用户（user new 同一套规则，重名照旧报 user_exists），再写档案（profile set 同一条路径）——
  const made = users.userNewCmd(ctx, { 昵称: [have.昵称] });
  // user new 建完要把 ctx 指到新用户，profileSet 才能写对地方
  ctx.registry = users.loadRegistry(ctx.rootDir).注册表;
  const entry = (ctx.registry.用户 || []).find((u) => u.短码 === made.用户.短码) || null;
  if (!entry) throw new DataError('internal_error', '新用户目录没有建起来', { 短码: made.用户.短码 });
  ctx.dataDir = users.userDirOf(ctx.rootDir, entry);
  ctx.userCode = made.用户.短码;
  ctx.user = made.用户;

  // 默认值：目标方向没传就按推导结果写（选了档就是 减重；目标低于当前是 减重；「保持」已在换算里记 维持）；
  // 变更说明固定「建档」
  if (!a.has(opts, '目标方向') && direction) {
    opts['目标方向'] = [direction];
  }
  if (!a.has(opts, '变更说明')) {
    opts['变更说明'] = ['建档'];
  }
  const prof = write.profileSet(ctx, opts);
  const rec = prof.记录;
  const out = {
    写入: true,
    用户: made.用户,
    用户数: made.用户数,
    档案: compact.profileSlim(rec),
    头像: rec.头像 ? { id: rec.头像, 名称: AVATAR_NAMES[rec.头像] || null } : null,
    首次评估句: FIRST_ASSESS,
    下一步: '建档完成：用昵称打招呼、逐项回显（换算过的写出原话和换算后的数请对方核对）、末尾带免责声明，再照「首次评估句」原文加那一句'
  };
  // 写入成功后重建派生和健康面板（onboard 在 NO_AUTO_REBUILD 豁免里，main 不会代跑；失败不影响这条记录）
  Object.assign(out, rebuild.afterWrite(ctx));
  // 活动档没收到（助手没按运动习惯的答案传）→ 能量槽现在是「暂未覆盖」，随时 profile set 补
  if (!a.has(opts, '活动档')) {
    out.提示 = '活动档没有收到：能量槽现在是「暂未覆盖」。用户之后说了运动情况，用 bw profile set 补 --活动档（有规律运动 / 没有规律运动）就能算；已经记的饮食和打卡不受影响。';
  }
  if (pace && pace.没有减重空间) {
    out.没有减重空间说明 = pace.说明;
  }
  return out;
}

module.exports = { startCmd, onboardCmd, AVATAR_NAMES, FIRST_ASSESS, REQUIRED_ITEMS };
