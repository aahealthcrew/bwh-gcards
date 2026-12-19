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

// 头像 id → 名称。和 project/建档.md「头像」一节的表一致（测试里有逐项核对）。
const AVATAR_NAMES = {
  cat: '小猫', rabbit: '小兔', fox: '小狐', dog: '小狗',
  owl: '猫头鹰', penguin: '企鹅', deer: '小鹿', koala: '考拉',
  otter: '水獭', bird: '小鸟', hedgehog: '刺猬', mouse: '小鼠'
};

// 首次评估的那一句（建档.md「写入和回复」第 5 条，2026-12-18 定稿 v0.2；一生只说一次，句子原文照抄）。
const FIRST_ASSESS = {
  一般: '蛋白和膳食纤维不够的时候，可以从饭菜里补，也可以选深蓝、浅蓝。',
  乳过敏: '蛋白和膳食纤维不够的时候，可以从饭菜里补，也可以选浅蓝。'
};

// 建档要收的项（0.3.12 建档.md 现有项目；腰围、过敏、期望时间 2026-12-09 起不问，仍是选填）。
// 运动习惯不单列必填：只选了档、没说别的，就写活动档的原词（建档.md「分轮提问」）。
const ONBOARD_PARAMS = ['昵称', '性别', '出生年份', '身高', '当前体重', '目标体重', '运动习惯', '活动档', '目标方向', '所选档', '排便规律', '腰围', '过敏-乳', '过敏-乳糖不耐受', '过敏-大豆', '过敏-其他', '期望时间', '体脂率', '头像', '变更说明', '照片', '照片类别', '不继承'];

const REQUIRED_ITEMS = [
  { 项: '昵称', 参数: '--昵称' },
  { 项: '性别', 参数: '--性别' },
  { 项: '出生年份', 参数: '--出生年份', 说明: '四位整数；用户只说年龄时请对方给出出生年份' },
  { 项: '身高', 参数: '--身高', 说明: 'cm，纯数字' },
  { 项: '当前体重', 参数: '--当前体重', 说明: 'kg，纯数字；报了斤先换算并在回显里请对方核对' },
  { 项: '目标体重', 参数: '--目标体重', 说明: 'kg，纯数字；问法固定「目标体重（kg）」，不带「减」「瘦」' },
  { 项: '活动档', 参数: '--活动档', 说明: '二选一：每周中等强度运动累计不少于 150 分钟 → 有规律运动，否则 没有规律运动' }
];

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
  const missing = profile ? missingProfileItems(profile) : REQUIRED_ITEMS.map((it) => Object.assign({ 需要问: true }, it));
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

// 当前档案缺的必填项（建档.md 的必填口径；运动习惯可由活动档默认，不列）。
function missingProfileItems(profile) {
  const missing = [];
  for (const it of REQUIRED_ITEMS) {
    const v = profile[it.项];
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
  const missing = [];
  const have = {};
  for (const p of ['昵称', '性别', '活动档', '目标方向', '所选档']) {
    have[p] = _opt(opts, p);
  }
  const nums = {};
  for (const p of ['出生年份', '身高', '当前体重', '目标体重']) {
    have[p] = _opt(opts, p);
    nums[p] = _numOrNull(have[p]);
  }
  for (const it of REQUIRED_ITEMS) {
    const v = have[it.项];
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

  // 该走节奏一问的条件都齐了、只是没选档：把 bw pace 的问话现算好带回去，不落盘
  let pace = null;
  if (!missing.length && direction === '减重' && have.所选档 === null) {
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

  // 默认值：目标方向没传就按推导结果写（选了档就是 减重；目标低于当前是 减重）；
  // 运动习惯没说就写活动档的原词；变更说明固定「建档」
  if (!a.has(opts, '目标方向') && direction) {
    opts['目标方向'] = [direction];
  }
  if (!a.has(opts, '运动习惯') && a.has(opts, '活动档')) {
    opts['运动习惯'] = [a.one(opts, '活动档')];
  }
  if (!a.has(opts, '变更说明')) {
    opts['变更说明'] = ['建档'];
  }
  const prof = write.profileSet(ctx, opts);
  const rec = prof.记录;
  const allergyMilk = Boolean(rec.过敏 && rec.过敏.乳 === true);
  const out = {
    写入: true,
    用户: made.用户,
    用户数: made.用户数,
    档案: compact.profileSlim(rec),
    头像: rec.头像 ? { id: rec.头像, 名称: AVATAR_NAMES[rec.头像] || null } : null,
    首次评估句: allergyMilk ? FIRST_ASSESS.乳过敏 : FIRST_ASSESS.一般,
    下一步: '建档完成：用昵称打招呼、逐项回显（换算过的写出原话和换算后的数请对方核对）、末尾带免责声明，再照「首次评估句」原文加那一句'
  };
  // 写入成功后重建派生和健康面板（onboard 在 NO_AUTO_REBUILD 豁免里，main 不会代跑；失败不影响这条记录）
  Object.assign(out, rebuild.afterWrite(ctx));
  if (!a.has(opts, '排便规律')) {
    out.还要问的一句 = '最近排便规律吗？（可以跳过）';
  }
  if (pace && pace.没有减重空间) {
    out.没有减重空间说明 = pace.说明;
  }
  return out;
}

module.exports = { startCmd, onboardCmd, AVATAR_NAMES, FIRST_ASSESS, REQUIRED_ITEMS };
