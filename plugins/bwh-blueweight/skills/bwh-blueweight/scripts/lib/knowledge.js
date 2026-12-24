// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 知识卡（0.3.18）：知识点库加载与校验、讲解路径重算（时期、待讲信号、本周焦点、队列）、
// 候选排序（四层）、know candidates/show/stats/undo 命令、面板数据块。
//
// 设计要点（批次报告备案）：
//   · 一切状态都从 data/ 记录全量重算（开发文档 B7：删掉 派生/ 也能重建）。待讲信号不在写入
//     命令里单独登记，而是每次重建派生时按记录逐条重放——写入命令的 afterWrite 本来就会重建，
//     等于「在写入命令内部判断」，不增加调用、不改回复；撤销原记录后信号自动消失。
//   · 知识点内容只来自 references/知识点库.json（内部源文件转出，原文逐字，转换器与 --check 在
//     内部工作仓）。课程出处对用户显示为《华鹏减重课程》，数据里保留原名，只在显示前替换。
//   · 队列（「接下来」）存在每条知识记录的「接下来」字段里，重放时取最新一条；登记新信号时清空。
//   · 知识记录的「及时」层带 信号标签 + 信号目标：只有讲到 信号目标 那一条（含复习首讲）信号才清，
//     顺前置链先讲的祖先不算讲到目标。

const fs = require('fs');
const path = require('path');
const { DataError } = require('./datadir');
const store = require('./store');
const q = require('./query');
const timeLib = require('./time');
const { validateRecord } = require('./schema');
const ledger = require('./ledger');
const weightLib = require('./weight');
const exerciseLib = require('./exercise');
const exTest = require('./exercise_test');
const targets = require('./targets');
const paramsLib = require('./params');

const KB_REL = path.join('references', '知识点库.json');
const SEL_REL = path.join('config', '知识选题.json');

const TOPICS = ['能量', '蛋白', '纤维', '三餐与进餐', '食物选择', '体重与身体变化', '运动', '生活习惯'];
const STAGES = ['入门', '进阶'];
const PERIODS = ['准备', '减重', '平台', '维持'];
const PERIOD_VALUES = ['必学', '相关', '—'];
const APPLICABLE = ['所有目标', '减重和维持', '只给减重目标'];
const EVENT_TAGS = ['首次记体重', '开始运动记录', '力量测试下降', '记录中断后回来', '体重连续 3 周不降'];
const STATUS_TAGS = ['蛋白常没满', '纤维常没满', '能量常吃多', '早餐常空缺'];
// 账本情况的四个名字（选题配置「状态词对应主题」的键；和知识点状态标签差一个「常」字）
const SITUATIONS = ['蛋白没满', '纤维没满', '能量吃多', '早餐空缺'];
const ALL_TAGS = EVENT_TAGS.concat(STATUS_TAGS);
const FOCUS_TAGS = ['老年', '运动少'];
const LAYERS = ['及时', '本周焦点', '起步', '轮换', '主题请求', '复习'];
const SOURCES = ['模型', '队列', '默认顺序'];
const WAYS = ['拍卡', '面板'];
// 有过「记录」活动的类型（记录中断后回来 的隔档按这些算；建议/分析等系统写入不算用户记录）
const ACTIVITY_TYPES = new Set(['饮食', '产品服用', '体重', '运动', '力量测试', '日确认', '知识']);
const QUEUE_LEN = 3;
const APPROVED = '审核通过（12-24）';
// 版面约定：标题 ≤ 15 字、内容 ≤ 70 字、出处 ≤ 28 字（面板最窄屏幕一行约 23 字，内容最多 4 行、出处 1 行）
const MAX_LEN = { 标题: 15, 内容: 70, 出处: 28 };
const REVIEW_TITLE = '复习一下';
const LEARNED_LINE = '已记进你的学习记录。';
// 讲解规则（开发文档 B3）：随 show 返回给助手，不单独放细则文件
const TEACH_RULES = [
  '照返回的「回复稿」逐行发给用户，不增不减、不改写，前后不加自己的话。',
  '用户追问原文或出处时，才给「依据」里的原文；追问这条的意思时，只在「内容」和「依据」的范围里解释，不加新事实、不另算数值。',
  '「讲解限定」优先于一切；不评价、不贴标签，不和体重变化快慢挂钩。',
  '不提深蓝、浅蓝；问到用药统一回「这需要开药医生判断」；危险症状和自伤按常驻规则处理。',
  '问到条目以外的：「这张卡讲的是 ××，别的问题暂未覆盖。」（×× 换成这条的主题）。',
  '「升级」只指运动五级阶梯；及格线不拿用户的成绩去套；活动系数不对用户说。'
];

// —— 库与配置加载（进程内缓存；bw.js 一次命令一个进程，测试里 helpers 会清 require 缓存） ——
let kbCache = null;
let selCache = null;

function readJson(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw new DataError('knowledge_invalid', '读不到知识卡数据文件：' + file, { 文件: file });
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new DataError('knowledge_invalid', '知识卡数据文件不是合法 JSON：' + file, { 文件: file, 错误: String(e && e.message) });
  }
}

// 校验知识点库（B2）：缺字段、前置指向不存在、没有出处、适用条件不在三种之列等一律报错。
// 纯函数，测试可以直接喂假条目。
function validateBase(obj) {
  const errors = [];
  const add = (id, msg) => errors.push(id ? id + ' ' + msg : msg);
  if (!obj || typeof obj !== 'object') return ['知识点库不是对象'];
  const list = obj.条目;
  if (!Array.isArray(list) || !list.length) return ['知识点库没有「条目」数组'];
  const ids = new Set();
  for (const e of list) {
    const id = e && e.id;
    for (const k of ['id', '标题', '库', '主题', '阶段', '默认顺序', '审核状态', '适用时期', '适用条件', '内容', '出处', '讲解限定']) {
      if (e[k] === undefined || e[k] === null || e[k] === '') add(id, '缺字段：' + k);
    }
    if (!id) continue;
    if (ids.has(id)) add(id, 'id 重复');
    ids.add(id);
    if (!TOPICS.includes(e.主题)) add(id, '主题不在 8 个之列：' + e.主题);
    if (!STAGES.includes(e.阶段)) add(id, '阶段只能是 入门/进阶：' + e.阶段);
    if (!(typeof e.默认顺序 === 'number' && e.默认顺序 >= 0)) add(id, '默认顺序应为非负数');
    if (!APPLICABLE.includes(e.适用条件)) add(id, '适用条件不在三种之列：' + e.适用条件);
    if (!['通用', 'GLP-1'].includes(e.库)) add(id, '库只能是 通用/GLP-1：' + e.库);
    for (const p of PERIODS) {
      const v = e.适用时期 ? e.适用时期[p] : undefined;
      if (!PERIOD_VALUES.includes(v)) add(id, '适用时期缺 ' + p + ' 格或值不对：' + v);
    }
    if (e.审核状态 !== APPROVED) add(id, '审核状态不是「' + APPROVED + '」：' + e.审核状态);
    if (!Array.isArray(e.前置)) add(id, '前置应为数组');
    for (const t of e.触发标签 || []) if (!ALL_TAGS.includes(t)) add(id, '触发标签不认识：' + t);
    for (const t of e.重点标签 || []) if (!FOCUS_TAGS.includes(t)) add(id, '重点标签不认识：' + t);
    for (const k of Object.keys(MAX_LEN)) {
      if (typeof e[k] === 'string' && e[k].length > MAX_LEN[k]) add(id, k + '超过 ' + MAX_LEN[k] + ' 字：' + e[k].length);
    }
    if (/KP-[A-Z]-\d/.test(String(e.标题) + e.内容 + e.出处)) add(id, '给用户看的文字里有内部编号');
    if (!Array.isArray(e.依据) || !e.依据.length || e.依据.some((s) => !s || !s.原文 || !s.出处)) add(id, '依据缺原文或出处');
    if (e.适用年龄 && !(typeof e.适用年龄.最小 === 'number')) add(id, '适用年龄缺「最小」');
    if (e.面板说明 && !e.面板说明.参数) add(id, '面板说明缺参数名');
  }
  for (const e of list) {
    for (const p of (e && e.前置) || []) {
      if (!ids.has(p)) add(e.id, '前置指向不存在的 id：' + p);
    }
  }
  return errors;
}

function loadBase(skillDir) {
  if (kbCache) return kbCache;
  const obj = readJson(path.join(skillDir, KB_REL));
  const errors = validateBase(obj);
  if (errors.length) {
    throw new DataError('knowledge_invalid', '知识点库校验没有通过，一律不出现', { 问题: errors.slice(0, 20), 共: errors.length });
  }
  const byId = new Map();
  for (const e of obj.条目) byId.set(e.id, e);
  kbCache = { raw: obj, list: obj.条目, byId, 显示名: obj.课程显示名 || '华鹏减重课程', 原名: obj.课程原名 || 'GLP-1 减重课程' };
  return kbCache;
}

function loadSelection(skillDir) {
  if (selCache) return selCache;
  const obj = readJson(path.join(skillDir, SEL_REL));
  const errors = validateSelection(obj, loadBase(skillDir));
  if (errors.length) {
    throw new DataError('knowledge_invalid', '知识选题配置校验没有通过', { 问题: errors });
  }
  selCache = obj;
  return obj;
}

// 校验选题配置（B2）：清单里的 id 都存在且审核通过、标签 / 主题词都在表里、阈值是数。
// 纯函数，测试可以直接喂假配置。
function validateSelection(obj, kb) {
  const errors = [];
  const checkIds = (label, ids) => {
    for (const id of ids || []) {
      const e = kb.byId.get(id);
      if (!e) errors.push(label + ' 里的 id 不存在：' + id);
      else if (e.审核状态 !== APPROVED) errors.push(label + ' 里有未审核通过的 id：' + id);
    }
  };
  checkIds('起步包', obj.起步包);
  for (const tag of Object.keys(obj.首讲 || {})) {
    if (!EVENT_TAGS.includes(tag)) errors.push('首讲的标签不认识：' + tag);
    checkIds('首讲.' + tag, [obj.首讲[tag]]);
  }
  for (const situ of Object.keys((obj.本周焦点 || {}).状态词对应主题 || {})) {
    if (!SITUATIONS.includes(situ)) errors.push('本周焦点状态词不认识：' + situ);
    for (const t of obj.本周焦点.状态词对应主题[situ]) if (!TOPICS.includes(t)) errors.push('本周焦点主题不认识：' + t);
  }
  for (const t of obj.主题顺序 || []) if (!TOPICS.includes(t)) errors.push('主题顺序里不认识：' + t);
  const thr = obj.重点标签阈值 || {};
  if (typeof thr.老年岁数 !== 'number' || !(thr.老年岁数 >= 0)) errors.push('重点标签阈值.老年岁数 应是非负数');
  return errors;
}

// —— 显示替换：课程原名 → 显示名（只在给用户看的字符串上做） ——
function displayName(base, s) {
  return String(s == null ? '' : s).split('《' + base.原名 + '》').join('《' + base.显示名 + '》');
}

// —— 小工具 ——
function dayOf(iso) {
  return q.belongDay({ 发生时间: iso });
}
function dayTs(day) {
  return Date.parse(day + 'T00:00:00+08:00');
}
function dayDiff(a, b) {
  return Math.round((dayTs(b) - dayTs(a)) / 86400000);
}
function byWriteOrder(a, b) {
  const t = q.compareTime(a.记录时间, b.记录时间);
  if (t !== 0) return t;
  const fa = String(a._file || '');
  const fb = String(b._file || '');
  if (fa !== fb) return fa < fb ? -1 : 1;
  return (a._line || 0) - (b._line || 0);
}
function mean(xs) {
  return xs.reduce((s, x) => s + x, 0) / xs.length;
}

// —— 档案帮手 ——
function currentProfile(all) {
  return q.currentProfile(all) || null;
}
function isOlder(profile, sel, nowIsoStr) {
  if (!profile || typeof profile.出生年份 !== 'number') return false;
  const year = Number(String(nowIsoStr).slice(0, 4));
  // 老年的岁数线从 config/知识选题.json「重点标签阈值.老年岁数」读，不写死在代码里
  const cfg = sel && sel.重点标签阈值 ? sel.重点标签阈值 : {};
  const 线 = typeof cfg.老年岁数 === 'number' ? cfg.老年岁数 : 65;
  return year - profile.出生年份 >= 线;
}
function isMoveRare(all, profile, derived) {
  // 运动少：优先看运动记录（近 7 天没有专门安排的运动记录），没有记录时看档案的活动档
  const exRecs = q.effective(all, '运动');
  if (exRecs.length) {
    const nowDay = null; // 近 7 天窗口在 derived.本周 上判断：本周和上一周都没有 → 少
    void nowDay;
    const facts = derived && derived.知识卡事实;
    if (!facts) return true;
    const monday = facts.本周 && facts.本周.周一;
    if (!monday) return true;
    const prev = facts.每周 && facts.每周[timeLib.addDays(monday, -7)];
    const cur = facts.本周;
    const curDays = (cur && (cur.有氧天数 + cur.抗阻天数)) || 0;
    const prevDays = prev ? (prev.有氧天数 + prev.抗阻天数) : 0;
    return curDays === 0 && prevDays === 0;
  }
  return !profile || profile.活动档 !== '有规律运动';
}

// —— 账本日况（本周焦点的 4 种情况；状态词与账本「段」的对应在批次报告备案） ——
function daySituations(all, dayStr, params) {
  const day = ledger.buildDay(all, dayStr, params);
  const 三条 = (day.面板 || {}).三条 || {};
  const seg = (k) => (三条[k] && 三条[k].段) || null;
  const meals = q.effective(all, '饮食').filter((r) => q.belongDay(r) === dayStr);
  const hasAnyMeal = meals.length > 0;
  return {
    有记录: hasAnyMeal,
    蛋白没满: seg('蛋白') === '低',
    纤维没满: seg('纤维') === '低',
    能量吃多: seg('能量') === '超出' || seg('能量') === '过减重线',
    早餐空缺: hasAnyMeal && !meals.some((r) => r.餐次 === '早餐')
  };
}

// —— 全量重放：时期、待讲信号、队列、已学 ——
// 返回 { 时期, 信号:[{标签,登记于}], 已学:Set, 各主题已学:{}, 队列:[条目], 平台:{...}, 有体重记录 }
function replayPath(all, skillDir, nowIsoStr, sel) {
  const base = loadBase(skillDir);
  const profile = currentProfile(all);
  const live = all.filter((r) => r && (r.当前状态 === undefined || r.当前状态 === '有效'));
  const events = live.filter((r) => ACTIVITY_TYPES.has(r.类型) || r.类型 === '知识').sort(byWriteOrder);

  const learned = new Set();
  const topicLearned = {};
  const signals = [];
  let queue = [];
  let lastActivityDay = null;
  let seenWeightWithValue = false;
  let seenExercise = false;
  const weightRecs = [];
  const testRecs = [];
  let testSigCount = 0; // 已见「退步」序列项数（用于识别新出现的退步）
  let plateau = null; // { 触发时平均, 触发于, mode: 'plateau' | 'dipped' }

  const registerSignal = (tag, at) => {
    signals.push({ 标签: tag, 登记于: at });
    queue = []; // 登记新信号时清空队列，下一次「再来一个」或面板显示都重新排
  };

  const weightJudgment = (rec) => {
    if (!profile || profile.目标方向 !== '减重') return;
    const writeDay = timeLib.belongDate(rec.记录时间);
    const wrDay = dayTs(writeDay);
    // 14～21 天前（含两端）的记录
    const window = weightRecs.filter((r) => {
      const d = dayTs(q.belongDay(r));
      return d >= wrDay - 21 * 86400000 && d <= wrDay - 14 * 86400000;
    });
    const prior = weightRecs.concat([rec]).filter((r) => {
      const d = q.belongDay(r);
      return d >= writeDay.slice(0, 10) && false || d; // placeholder, replaced below
    });
    void prior;
    // 本周（自然周，同一天几次取最早一次）
    const week = timeLib.weekRange(writeDay);
    const inWeek = {};
    const weekVals = [];
    for (const r of weightRecs.concat([rec])) {
      const d = q.belongDay(r);
      if (d < week.起 || d > week.止 || d > writeDay) continue;
      if (inWeek[d] === undefined) { inWeek[d] = Number(r.体重); weekVals.push(Number(r.体重)); }
    }
    if (!window.length) return; // 没有就不判、不补数
    const wAvg = mean(window.map((r) => Number(r.体重)));
    if (!weekVals.length) return;
    const weekAvg = mean(weekVals);
    if (plateau && plateau.mode === 'plateau' && weekAvg < plateau.触发时平均) plateau = { 触发时平均: plateau.触发时平均, 触发于: plateau.触发于, mode: 'dipped' };
    if (weekAvg >= wAvg && (!plateau || plateau.mode === 'dipped')) {
      registerSignal('体重连续 3 周不降', rec.记录时间);
      plateau = { 触发时平均: wAvg, 触发于: rec.记录时间, mode: 'plateau' };
    }
  };

  for (const ev of events) {
    if (ev.类型 === '知识') {
      if (ev.层 !== '复习') {
        learned.add(ev.知识点);
        const e = base.byId.get(ev.知识点);
        if (e) topicLearned[e.主题] = (topicLearned[e.主题] || 0) + 1;
      }
      if ((ev.层 === '及时' || ev.层 === '复习') && ev.信号标签 && ev.知识点 === ev.信号目标) {
        // 讲到信号目标那一条（或复习首讲）→ 登记早于它的该标签信号清掉
        for (let i = signals.length - 1; i >= 0; i--) {
          if (signals[i].标签 === ev.信号标签 && q.compareTime(signals[i].登记于, ev.记录时间) <= 0) signals.splice(i, 1);
        }
      }
      if (Array.isArray(ev.接下来) && ev.接下来.length) queue = ev.接下来.filter((x) => x && base.byId.has(x.知识点));
      else queue = [];
      continue;
    }
    // 原始记录
    if (ACTIVITY_TYPES.has(ev.类型)) {
      const d = q.belongDay(ev);
      // 隔了记录中断天数以上「没有任何记录」：两条记录之间无记录的整天数 ≥ 中断天数，
      // 即日期差 > 记录中断天数（每周固定称一次、间隔正好 7 天不算中断）
      if (lastActivityDay && dayDiff(lastActivityDay, d) > sel.记录中断天数) {
        registerSignal('记录中断后回来', ev.记录时间);
      }
      lastActivityDay = d;
    }
    if (ev.类型 === '体重' && typeof ev.体重 === 'number') {
      if (!seenWeightWithValue) registerSignal('首次记体重', ev.记录时间);
      seenWeightWithValue = true;
      weightJudgment(ev);
      weightRecs.push(ev);
    }
    if (ev.类型 === '运动' && !seenExercise) {
      registerSignal('开始运动记录', ev.记录时间);
      seenExercise = true;
    }
    if (ev.类型 === '力量测试') {
      testRecs.push(ev);
      const calc = targets.loadCalc(skillDir);
      const exCfg = require('./exercise_energy').loadExerciseCfg(skillDir);
      const cmp = exTest.compareAll(testRecs, exCfg);
      let declines = 0;
      for (const item of exTest.ITEM_ORDER) for (const s of cmp.sequences[item]) if (s.方向 === '退步') declines += 1;
      if (declines > testSigCount) registerSignal('力量测试下降', ev.记录时间);
      testSigCount = Math.max(testSigCount, declines);
    }
  }

  // 时期（B4.2）
  let 时期 = null;
  const ref = (() => {
    try {
      const link = weightLib.evaluateLinkage(weightRecs, null);
      return link && link.每日值 ? weightLib.referenceWeight(link.每日值) : null;
    } catch (e) { return null; }
  })();
  const reachedTarget = ref && profile && typeof profile.目标体重 === 'number'
    ? (profile.目标方向 === '减重' ? ref.参考体重 <= profile.目标体重 : ref.参考体重 >= profile.目标体重)
    : false;
  if (profile && profile.目标方向 === '维持') 时期 = '维持';
  else if (profile && profile.目标方向 === '减重') {
    if (reachedTarget) 时期 = '维持';
    else if (plateau && plateau.mode === 'plateau') 时期 = '平台';
    else if (weightRecs.length) 时期 = '减重';
    else 时期 = '准备';
  }

  return {
    时期,
    信号: signals,
    已学: learned,
    各主题已学: topicLearned,
    队列: queue,
    平台: plateau,
    有体重记录: weightRecs.length > 0,
    体重次数: weightRecs.length,
    最近体重日: weightRecs.length ? q.belongDay(weightRecs[weightRecs.length - 1]) : null
  };
}

// —— 硬过滤（B4.1）——
// 适用年龄：没有出生年份就当不符合
function ageOk(entry, profile, nowIsoStr) {
  if (!entry.适用年龄) return true;
  if (!profile || typeof profile.出生年份 !== 'number') return false;
  return Number(String(nowIsoStr).slice(0, 4)) - profile.出生年份 >= entry.适用年龄.最小;
}
// 目标对得上（不看时期、不看学没学过）
function goalOk(entry, profile) {
  const 方向 = profile ? profile.目标方向 : null;
  if (方向 === '增重') return entry.适用条件 === '所有目标';
  if (entry.适用条件 === '只给减重目标') return 方向 === '减重';
  if (entry.适用条件 === '减重和维持') return 方向 === '减重' || 方向 === '维持';
  return true;
}
function hardOk(entry, profile, 时期, learned, base) {
  if (entry.审核状态 !== APPROVED) return false;
  if (entry.库 !== '通用') return false;
  if (!ageOk(entry, profile, timeLib.nowIso())) return false;
  if (!goalOk(entry, profile)) return false;
  // 增重没有时期划分，不看时期格
  if (!(profile && profile.目标方向 === '增重') && 时期 && entry.适用时期[时期] === '—') return false;
  if (learned.has(entry.id)) return false;
  return true;
}
// 前置是否已满足：前置本人学过，或前置根本进不了他的候选（目标或时期不适用）→ 算满足
function prereqOk(entry, profile, 时期, learned, base) {
  for (const p of entry.前置 || []) {
    const pe = base.byId.get(p);
    if (!pe) return false; // 加载时已校验，防御
    if (learned.has(p)) continue;
    if (!hardOk(pe, profile, 时期, learned, base)) continue; // 前置不适用 → 直接跳过
    if (!prereqOk(pe, profile, 时期, learned, base)) return false; // 前置自己的前置没学
    return false; // 前置适用但还没学 → 被挡
  }
  return true;
}

// —— 主题内排序（B4.4）：带重点标签 → 当前时期必学 → 入门先于进阶 → 默认顺序 ——
function topicCompare(profile, 时期, moveRare, older) {
  const hasTag = (e) => (older && e.重点标签.includes('老年')) || (moveRare && e.重点标签.includes('运动少')) ? 0 : 1;
  const must = (e) => (时期 && e.适用时期[时期] === '必学') ? 0 : 1;
  const stage = (e) => (e.阶段 === '入门' ? 0 : 1);
  return (a, b) => (hasTag(a) - hasTag(b)) || (must(a) - must(b)) || (stage(a) - stage(b)) || (a.默认顺序 - b.默认顺序);
}

// 信号事件的理由（只说事实和状态词）
const SIGNAL_REASONS = {
  '首次记体重': '刚开始记体重',
  '开始运动记录': '刚开始记运动',
  '力量测试下降': '力量测试有一项比上次退步了',
  '记录中断后回来': '隔了几天没记，现在回来接着记',
  '体重连续 3 周不降': '体重连续几周没有往下走'
};

// —— 排序与候选（B4.3 / B4.5）——
// 返回 { 候选: [条目形状], 排序表: [entry] }；条目形状 = {知识点,层,理由,信号标签,信号目标}
function buildRanking(all, path, profile, skillDir, nowIsoStr, opts) {
  const base = loadBase(skillDir);
  const sel = loadSelection(skillDir);
  const derived = exerciseLib.buildExerciseDerived(all, targets.loadCalc(skillDir), require('./exercise_energy').loadExerciseCfg(skillDir));
  const older = isOlder(profile, sel, nowIsoStr);
  const moveRare = isMoveRare(all, profile, derived);
  const cmpTopic = topicCompare(profile, path.时期, moveRare, older);
  const 时期 = path.时期;
  const teachable = base.list.filter((e) => hardOk(e, profile, 时期, path.已学, base) && prereqOk(e, profile, 时期, path.已学, base));

  const nowTs = Date.parse(nowIsoStr);
  const validDayMs = sel.信号有效天数 * 86400000;
  const active = path.信号.filter((s) => Date.parse(s.登记于) + validDayMs >= nowTs);
  // 「记录中断后回来」和「体重连续 3 周不降」同时在时，先讲「回来」；其余按登记时间新的在前
  active.sort((a, b) => {
    const pa = a.标签 === '记录中断后回来' ? 0 : 1;
    const pb = b.标签 === '记录中断后回来' ? 0 : 1;
    if (pa !== pb) return pa - pb;
    return q.compareTime(b.登记于, a.登记于);
  });

  const out = [];
  const pushedIds = new Set();
  const push = (entry, 层, 理由, sig) => {
    if (pushedIds.has(entry.id)) return; // 同一知识点不重复占候选位
    pushedIds.add(entry.id);
    out.push(Object.assign({ 知识点: entry.id, 层, 理由 }, sig || {}));
  };

  if (opts && opts.主题) {
    // 主题请求：按主题筛出能讲的，4.4 排序取前 8
    const inTopic = teachable.filter((e) => e.主题 === opts.主题).sort(cmpTopic).slice(0, 8);
    for (const e of inTopic) push(e, '主题请求', '你想听' + opts.主题 + '相关的');
    return { 候选: out, 排序表: out, 主题: opts.主题 };
  }

  // 第 1 层 · 及时
  if (active.length) {
    const sig = active[0];
    const tag = sig.标签;
    const withTag = base.list.filter((e) => (e.触发标签 || []).includes(tag));
    if (withTag.length) {
      const 首讲 = base.byId.get(sel.首讲[tag]);
      const unlearned = withTag.filter((e) => !path.已学.has(e.id));
      if (!unlearned.length) {
        // 带这个标签的知识点都学过了 → 不登记信号，改为复习一次已学的首讲
        if (首讲) push(首讲, '复习', '这个信号对应的知识点都学过了，复习一下首讲', { 信号标签: tag, 信号目标: 首讲.id });
      } else {
        const applicable = unlearned.filter((e) => hardOk(e, profile, 时期, path.已学, base));
        if (applicable.length) {
          // 首讲还没学先讲首讲；学过了按默认顺序取下一条带这个标签、还没学的
          let target = (首讲 && applicable.some((e) => e.id === 首讲.id)) ? 首讲
            : applicable.slice().sort((a, b) => a.默认顺序 - b.默认顺序)[0];
          // 要讲的那条有前置没学 → 顺着前置链往上找，从第一条能讲的讲起；信号保留，讲到 信号目标 才清
          const original = target;
          let guard = 0;
          while (guard++ < 12) {
            const pending = (target.前置 || []).find((p) => {
              const pe = base.byId.get(p);
              return pe && !path.已学.has(p) && hardOk(pe, profile, 时期, path.已学, base);
            });
            if (!pending) break;
            target = base.byId.get(pending);
          }
          push(target, '及时', SIGNAL_REASONS[tag], { 信号标签: tag, 信号目标: original.id });
        }
        // 没学过的都不适用（目标或时期）：这一层不出，也不复习
      }
    }
  }

  // 第 2 层 · 本周焦点
  const focus = computeFocus(all, path, profile, skillDir, nowIsoStr, sel);
  if (focus && focus.可讲) {
    const inTopics = focus.主题列表.flatMap((t) => teachable.filter((e) => e.主题 === t)).sort(cmpTopic);
    if (inTopics.length) push(inTopics[0], '本周焦点', focus.理由);
  }

  // 第 3 层 · 起步
  for (const id of sel.起步包) {
    const e = teachable.find((x) => x.id === id);
    if (e) { push(e, '起步', '起步包里还没学的一条'); break; }
  }

  // 第 4 层 · 主题轮换：已学条数最少的主题先讲；并列按配置的主题顺序
  const order = sel.主题顺序 || TOPICS;
  const topics = order.slice().sort((a, b) => ((path.各主题已学[a] || 0) - (path.各主题已学[b] || 0)) || (order.indexOf(a) - order.indexOf(b)));
  for (const t of topics) {
    const inTopic = teachable.filter((e) => e.主题 === t).sort(cmpTopic);
    if (inTopic.length) push(inTopic[0], '轮换', '「' + t + '」这个主题学得最少');
  }

  const cap = sel.候选上限 || 8;
  return { 候选: out.slice(0, cap), 排序表: out, 主题: null };
}

// 本周焦点（B4.3 第 2 层）：上一个自然周的账本，4 种情况各数几天；最多的一种是焦点；并列或全 0 → 没有焦点
function computeFocus(all, path, profile, skillDir, nowIsoStr, sel) {
  if (!profile) return null;
  const profiles = q.effective(all, '档案');
  if (!profiles.length) return null;
  const cfg = sel.本周焦点 || {};
  const startWeekN = cfg['从建档后第几周开始'];
  const cap = cfg['每周最多条数'];
  const map = cfg.状态词对应主题 || {};
  const firstProfileDay = q.belongDay(profiles[0]);
  const thisWeek = timeLib.weekRange(timeLib.belongDate(nowIsoStr));
  if (dayTs(thisWeek.起) <= dayTs(timeLib.weekRange(firstProfileDay).起)) return null; // 从建档后第 2 周开始
  void startWeekN;
  const prevWeek = timeLib.weekRange(timeLib.addDays(thisWeek.起, -1));
  const params = paramsLib.loadParams(skillDir);
  const counts = { 蛋白没满: 0, 纤维没满: 0, 能量吃多: 0, 早餐空缺: 0 };
  for (let d = prevWeek.起; d <= prevWeek.止; d = timeLib.addDays(d, 1)) {
    const s = daySituations(all, d, params);
    if (!s.有记录) continue;
    for (const k of Object.keys(counts)) if (s[k]) counts[k] += 1;
  }
  const names = Object.keys(counts);
  let best = null;
  for (const k of names) {
    if (counts[k] <= 0) continue;
    if (best === null || counts[k] > counts[best]) best = k;
    else if (counts[k] === counts[best]) best = null; // 并列 → 没有焦点
  }
  if (best === null) return null;
  // 本周已讲焦点数
  const weekKnow = q.effective(all, '知识').filter((r) => {
    const d = timeLib.belongDate(r.记录时间);
    return d >= thisWeek.起 && d <= thisWeek.止 && r.层 === '本周焦点';
  });
  const 可讲 = weekKnow.length < (cap === undefined ? 1 : cap);
  return { 名称: best, 主题列表: map[best] || [], 天数: counts[best], 理由: '上周有 ' + counts[best] + ' 天' + best, 可讲, 本周已讲: weekKnow.length };
}

// —— 近况摘要（B4.6）：不给千卡、克数、体重数字、测试成绩数字、产品份数 ——
function buildSummary(all, path, profile, skillDir, nowIsoStr, sel) {
  const base = loadBase(skillDir);
  const derived = exerciseLib.buildExerciseDerived(all, targets.loadCalc(skillDir), require('./exercise_energy').loadExerciseCfg(skillDir));
  const facts = derived.知识卡事实 || {};
  const nowTs = Date.parse(nowIsoStr);
  const validDayMs = sel.信号有效天数 * 86400000;
  const focus = computeFocus(all, path, profile, skillDir, nowIsoStr, sel);
  return {
    目标: profile ? profile.目标方向 : null,
    运动习惯: profile ? profile.运动习惯 : null,
    排便一问: profile ? (profile.排便规律 || null) : null,
    时期: path.时期,
    近7天状态: weekStatus(all, 7, nowIsoStr, skillDir),
    上一自然周状态: weekStatus(all, 'prev', nowIsoStr, skillDir),
    本周焦点: focus ? focus.名称 : null,
    体重次数: path.体重次数,
    最近体重日: path.最近体重日,
    每周有氧天数: facts.本周 ? facts.本周.有氧天数 : null,
    每周抗阻天数: facts.本周 ? facts.本周.抗阻天数 : null,
    有没有满150分钟: facts.本周 ? Boolean(facts.本周.有没有满150分钟) : null,
    力量测试方向: facts.每项测试方向和日期 || {},
    已学: Array.from(path.已学).sort(),
    待讲信号: path.信号
      .filter((s) => Date.parse(s.登记于) + validDayMs >= nowTs)
      .map((s) => ({ 标签: s.标签, 登记于: s.登记于 })),
    上次的队列: path.队列.map((x) => x.知识点)
  };
}

// 账本状态词分布（各状态几天）。which=7 → 最近 7 天含今天；'prev' → 上一个自然周
function weekStatus(all, which, nowIsoStr, skillDir) {
  const params = paramsLib.loadParams(skillDir);
  let days = [];
  if (which === 'prev') {
    const w = timeLib.weekRange(timeLib.addDays(timeLib.weekRange(timeLib.belongDate(nowIsoStr)).起, -1));
    for (let d = w.起; d <= w.止; d = timeLib.addDays(d, 1)) days.push(d);
  } else {
    const today = timeLib.belongDate(nowIsoStr);
    for (let i = which - 1; i >= 0; i--) days.push(timeLib.addDays(today, -i));
  }
  const out = { 有记录的天数: 0, 能量: {}, 蛋白: {}, 纤维: {}, 早餐空缺天数: 0 };
  for (const d of days) {
    const s = daySituations(all, d, params);
    if (!s.有记录) continue;
    out.有记录的天数 += 1;
    if (s.蛋白没满) out.蛋白['没满'] = (out.蛋白['没满'] || 0) + 1;
    if (s.纤维没满) out.纤维['没满'] = (out.纤维['没满'] || 0) + 1;
    if (s.能量吃多) out.能量['吃多'] = (out.能量['吃多'] || 0) + 1;
    if (s.早餐空缺) out.早餐空缺天数 += 1;
  }
  return out;
}

// —— 面板说明句（B3.4）：×× 由脚本从 config 取，不手写在条目里 ——
function faceSentence(entry, skillDir) {
  const note = entry.面板说明;
  if (!note) return null;
  const calc = targets.loadCalc(skillDir);
  const exCfg = require('./exercise_energy').loadExerciseCfg(skillDir);
  const fmt = (n) => String(n);
  let x = null;
  if (note.参数 === '蛋白目标') x = '每公斤体重 ' + fmt(calc.蛋白系数.下限) + ' 到 ' + fmt(calc.蛋白系数.上限) + ' 克';
  else if (note.参数 === '纤维目标') x = '每天 ' + fmt(calc.纤维.无便秘下限) + ' 到 ' + fmt(calc.纤维.有便秘下限) + ' 克（按排便规律取）';
  else if (note.参数 === '能量缺口') x = '每天缺口最多 ' + fmt(calc.最大缺口.值) + ' 千卡';
  else if (note.参数 === '减重目标') x = '你档案里记的目标体重';
  else if (note.参数 === '每周运动分钟') x = '每周 ' + fmt(exCfg.周目标分钟.值) + ' 分钟';
  else x = null;
  if (!x) return null;
  let s = 'BlueWeight 面板目前按' + x + '计算。';
  if (note.附注) s += note.附注 + '。';
  return s;
}

// —— 条目的返回形状（内容、出处给用户看；依据是原文，用户问到时才给） ——
function entryForDisplay(base, e) {
  return {
    知识点: e.id,
    标题: e.标题,
    主题: e.主题,
    阶段: e.阶段,
    内容: e.内容,
    出处: displayName(base, e.出处),
    依据: e.依据.map((s) => ({ 原文: s.原文, 出处: displayName(base, s.出处), 类型: s.类型 })),
    讲解限定: e.讲解限定
  };
}

// —— 回复骨架：标题、内容、出处，和面板逐字相同；理由只存进记录，不对用户说 ——
function buildReply(base, e, ctxInfo) {
  const lines = [];
  if (ctxInfo.层 === '复习') lines.push(REVIEW_TITLE);
  lines.push('【' + e.标题 + '】');
  lines.push(e.内容);
  lines.push(e.出处);
  if (ctxInfo.面板说明句) lines.push(ctxInfo.面板说明句);
  if (ctxInfo.层 !== '复习') lines.push(LEARNED_LINE);
  return lines;
}

// —— 数据目录帮手 ——
function knowledgeFile(dataDir) {
  return path.join(dataDir, 'data', '知识.jsonl');
}
function loadKnowledgeRecords(dataDir) {
  return q.effective(q.withStatus(q.loadData(dataDir).records), '知识');
}

// —— 命令：know candidates ——
function knowCandidates(ctx, opts) {
  const a = require('./args');
  a.checkAllowed(opts, ['主题', '详细']);
  const sel = loadSelection(ctx.skillDir);
  const t = a.has(opts, '主题') ? a.one(opts, '主题') : null;
  if (t !== null && !TOPICS.includes(t)) throw new DataError('invalid_arg', '--主题 只能是：' + TOPICS.join(' / '), { 参数: '主题', 值: t });
  const loaded = q.loadData(ctx.dataDir);
  const all = q.withStatus(loaded.records);
  const now = timeLib.nowIso();
  const path = replayPath(all, ctx.skillDir, now, sel);
  const profile = currentProfile(all);
  const ranking = buildRanking(all, path, profile, ctx.skillDir, now, { 主题: t });
  const base = loadBase(ctx.skillDir);
  const summary = buildSummary(all, path, profile, ctx.skillDir, now, sel);
  const candidates = ranking.候选.map((c) => {
    const e = base.byId.get(c.知识点);
    return { 知识点: c.知识点, 标题: e.标题, 主题: e.主题, 层: c.层, 理由: c.理由, 标签: (e.触发标签 || []).slice(), 限定: e.讲解限定 };
  });
  // 下一步：候选给出后直接给出可照抄的 show 完整命令；
  // 带 --主题 时命令里 --主题 已填好（不要省略），不带 --主题 时命令里不出现主题参数。
  const 下一步 = candidates.length
    ? {
      命令: 'bw know show --id ' + candidates[0].知识点 + (t !== null ? ' --主题 ' + t : ''),
      说明: t !== null
        ? '照抄这条完整命令执行，不要省略任何参数（--主题 必须带上）；换讲其他候选时只把 --id 换成那一条的 id。'
        : '照抄这条完整命令执行，不要省略参数；换讲其他候选时只把 --id 换成那一条的 id。'
    }
    : null;
  return {
    近况: summary,
    候选: candidates,
    下一步,
    推送原则: [
      '只从候选里挑。',
      '默认讲第一个。',
      '用户点名主题（比如「讲讲蛋白相关的」）时，必须带 --主题 重取候选（bw know candidates --主题 …），不能从默认候选里挑，也不能直接说没有。',
      '已经连着讲了 ' + (sel['同一主题连续几次后可改选']) + ' 次同一主题，可以改选下一个不同主题的候选。',
      '理由只说事实和状态词。',
      '讲解限定优先于一切。',
      '写一句理由（--理由），留作抽查。'
    ]
  };
}

// —— 命令：know show（取内容 = 写入已学）——
function knowShow(ctx, opts) {
  const a = require('./args');
  a.checkAllowed(opts, ['id', '主题', '理由', '方式']);
  const base = loadBase(ctx.skillDir);
  const sel = loadSelection(ctx.skillDir);
  const id = a.reqStr(opts, 'id');
  const entry = base.byId.get(id);
  if (!entry) throw new DataError('knowledge_not_found', '知识点不存在：' + id, { id });
  const 方式 = a.has(opts, '方式') ? a.one(opts, '方式') : '拍卡';
  if (!WAYS.includes(方式)) throw new DataError('invalid_arg', '--方式 只能是：' + WAYS.join(' / '), { 参数: '方式', 值: 方式 });

  const loaded = q.loadData(ctx.dataDir);
  const all = q.withStatus(loaded.records);
  const now = timeLib.nowIso();
  const path = replayPath(all, ctx.skillDir, now, sel);
  const profile = currentProfile(all);
  const learned = path.已学.has(id);

  let picked = null;
  let 来源 = null;
  let newQueue = null;
  let 候选上下文 = null; // 主题请求时落盘的候选列表=该主题的候选；默认/队列路径=null，用默认排序候选
  if (a.has(opts, '主题')) {
    const t = a.one(opts, '主题');
    if (!TOPICS.includes(t)) throw new DataError('invalid_arg', '--主题 只能是：' + TOPICS.join(' / '), { 参数: '主题', 值: t });
    const ranking = buildRanking(all, path, profile, ctx.skillDir, now, { 主题: t });
    picked = ranking.候选.find((c) => c.知识点 === id);
    if (!picked) throw new DataError('knowledge_not_candidate', '这条不在「' + t + '」主题的候选里', { id, 主题: t });
    来源 = '模型';
    候选上下文 = ranking;
    picked = Object.assign({}, picked, { 层: '主题请求' });
  } else if (path.队列.length && path.队列[0].知识点 === id) {
    picked = path.队列[0];
    来源 = '队列';
  } else {
    const ranking = buildRanking(all, path, profile, ctx.skillDir, now, null);
    picked = ranking.候选.find((c) => c.知识点 === id);
    if (picked) {
      来源 = '模型';
    } else if (learned) {
      // 重复 show 同一条：不重复记（B9.3）
      const disp = entryForDisplay(base, entry);
      return { 已学过: true, 条目: disp, 提示: '这一条已经学过了，没有重复记。' };
    } else {
      throw new DataError('knowledge_not_candidate', '这条不在当前的候选里，先跑 bw know candidates', { id });
    }
  }

  // 已经学过、又不是复习流程（候选里不是复习层）→ 不重复记
  if (learned && picked.层 !== '复习') {
    const disp = entryForDisplay(base, entry);
    return { 已学过: true, 条目: disp, 提示: '这一条已经学过了，没有重复记。' };
  }

  // 重算剩余队列：排序表去掉这条，取前 QUEUE_LEN 个
  const rankingAll = buildRanking(all, path, profile, ctx.skillDir, now, null);
  const rest = rankingAll.排序表.filter((c) => c.知识点 !== id).slice(0, QUEUE_LEN);
  newQueue = rest.map((c) => ({ 知识点: c.知识点, 层: c.层, 理由: c.理由, 信号标签: c.信号标签 || null, 信号目标: c.信号目标 || null }));

  const rec = {
    id: require('./time').makeId(ctx.schema.记录.知识.id前缀, now),
    类型: '知识',
    发生时间: now,
    记录时间: now,
    时间来源: null,
    状态: '有效',
    更正自: null,
    照片: [],
    子项目: 'BLUEWEIGHT',
    schema: ctx.schema.版本,
    知识点: id,
    方式,
    挑选来源: 来源,
    层: picked.层,
    信号标签: picked.信号标签 || null,
    信号目标: picked.信号目标 || null,
    理由: a.has(opts, '理由') ? a.one(opts, '理由') : (picked.理由 || null),
    候选列表: (候选上下文 || rankingAll).候选.map((c) => ({ 知识点: c.知识点, 层: c.层, 理由: c.理由 })),
    接下来: newQueue
  };
  const errs = validateRecord(ctx.schema, '知识', rec);
  if (errs.length) throw new DataError('schema_invalid', '记录不符合 schema.json，没有写入', { 类型: '知识', 错误: errs });
  store.append(knowledgeFile(ctx.dataDir), [rec]);

  const disp = entryForDisplay(base, entry);
  const reply = buildReply(base, disp, { 层: picked.层, 面板说明句: faceSentence(entry, ctx.skillDir) });
  return {
    写入: rec.id,
    条目: disp,
    层: picked.层,
    挑选来源: 来源,
    讲解规则: TEACH_RULES,
    回复稿: reply,
    接下来: newQueue.map((c) => c.知识点)
  };
}

// —— 面板「学会了」写入（bw serve 的唯一写入口；和命令行走同一套校验） ——
function learnFromPanel(ctx, opts) {
  const a = require('./args');
  a.checkAllowed(opts, ['知识点']);
  const id = a.reqStr(opts, '知识点');
  const base = loadBase(ctx.skillDir);
  const entry = base.byId.get(id);
  if (!entry) throw new DataError('knowledge_not_found', '知识点不存在：' + id, { id });
  const loaded = q.loadData(ctx.dataDir);
  const all = q.withStatus(loaded.records);
  const now = timeLib.nowIso();
  const path = replayPath(all, ctx.skillDir, now, loadSelection(ctx.skillDir));
  const profile = currentProfile(all);
  const learned = path.已学.has(id);
  let picked = null;
  let 来源 = null;
  if (path.队列.length && path.队列[0].知识点 === id) {
    picked = path.队列[0];
    来源 = '队列';
  } else {
    const ranking = buildRanking(all, path, profile, ctx.skillDir, now, null);
    // 面板显示的就是排序第一个；队列空时显示默认顺序第一条（B6）
    const idx = ranking.排序表.findIndex((c) => c.知识点 === id);
    if (idx < 0) {
      // 学过的条目已经不在排序表里（硬过滤把它滤掉了）：重复「学会了」→ 不重复记（B9.4）。
      // 复习不走这里：复习条目带「复习」层、在排序表里。
      if (learned) return { 已学过: true, 提示: '这一条已经学过了，没有重复记。' };
      throw new DataError('knowledge_not_candidate', '这条不是面板当前显示的知识点', { id });
    }
    picked = ranking.排序表[Math.min(idx, ranking.排序表.length - 1)];
    来源 = '默认顺序';
  }
  if (learned && picked.层 !== '复习') {
    return { 已学过: true, 提示: '这一条已经学过了，没有重复记。' };
  }
  const rankingAll = buildRanking(all, path, profile, ctx.skillDir, now, null);
  const rest = rankingAll.排序表.filter((c) => c.知识点 !== id).slice(0, QUEUE_LEN);
  const rec = {
    id: require('./time').makeId(ctx.schema.记录.知识.id前缀, now),
    类型: '知识',
    发生时间: now,
    记录时间: now,
    时间来源: null,
    状态: '有效',
    更正自: null,
    照片: [],
    子项目: 'BLUEWEIGHT',
    schema: ctx.schema.版本,
    知识点: id,
    方式: '面板',
    挑选来源: 来源,
    层: picked.层,
    信号标签: picked.信号标签 || null,
    信号目标: picked.信号目标 || null,
    理由: picked.理由 || null,
    候选列表: rankingAll.候选.map((c) => ({ 知识点: c.知识点, 层: c.层, 理由: c.理由 })),
    接下来: rest.map((c) => ({ 知识点: c.知识点, 层: c.层, 理由: c.理由, 信号标签: c.信号标签 || null, 信号目标: c.信号目标 || null }))
  };
  const errs = validateRecord(ctx.schema, '知识', rec);
  if (errs.length) throw new DataError('schema_invalid', '记录不符合 schema.json，没有写入', { 类型: '知识', 错误: errs });
  store.append(knowledgeFile(ctx.dataDir), [rec]);
  return { 写入: rec.id, 已学过: false };
}

// —— 命令：know stats（「我学了多少」一句话）——
function knowStats(ctx, opts) {
  void opts;
  const base = loadBase(ctx.skillDir);
  const knowRecs = loadKnowledgeRecords(ctx.dataDir);
  const learnedIds = new Set(knowRecs.filter((r) => r.层 !== '复习').map((r) => r.知识点));
  const perTopic = {};
  for (const id of learnedIds) {
    const e = base.byId.get(id);
    if (e) perTopic[e.主题] = (perTopic[e.主题] || 0) + 1;
  }
  const topicsAll = Object.keys(perTopic).sort((x, y) => perTopic[y] - perTopic[x] || x.localeCompare(y));
  const parts = topicsAll.map((t) => t + ' ' + perTopic[t] + ' 个');
  const all = q.withStatus(q.loadData(ctx.dataDir).records);
  const now = timeLib.nowIso();
  const progress = topicProgress(base, replayPath(all, ctx.skillDir, now, loadSelection(ctx.skillDir)), currentProfile(all), now);
  const doneTopics = progress.filter((x) => x.学过 > 0 && x.还剩 === 0).map((x) => x.主题);
  let sentence = learnedIds.size
    ? '已经学了 ' + learnedIds.size + ' 个知识点' + (parts.length ? '：' + parts.join('、') : '') + '。'
    : '还没有学过知识点。';
  if (doneTopics.length) sentence += doneTopics.map((t) => t + '主题已经学完了。').join('');
  let 面板 = null;
  try {
    面板 = path.join(ctx.rootDir, '健康面板.html');
  } catch (e) { void e; }
  return { 句: sentence, 已学: learnedIds.size, 各主题: perTopic, 学完的主题: doneTopics, 面板: 面板 };
}

// —— 命令：know undo（撤销最近一条已学；复习记录不算「已学」） ——
function knowUndo(ctx, opts) {
  void opts;
  if (!fs.existsSync(ctx.dataDir)) throw new DataError('record_not_found', '还没有学过知识点：数据目录还不存在', {});
  const knowRecs = loadKnowledgeRecords(ctx.dataDir)
    .filter((r) => r.层 !== '复习')
    .sort((x, y) => q.compareTime(x.记录时间, y.记录时间) || (x._line || 0) - (y._line || 0));
  if (!knowRecs.length) throw new DataError('record_not_found', '还没有可以撤销的已学知识点', {});
  const old = knowRecs[knowRecs.length - 1];
  const now = timeLib.nowIso();
  const rec = {
    id: require('./time').makeId(ctx.schema.记录.撤销.id前缀, now),
    类型: '撤销',
    发生时间: now,
    记录时间: now,
    时间来源: null,
    状态: '有效',
    更正自: null,
    照片: [],
    子项目: 'BLUEWEIGHT',
    schema: ctx.schema.版本,
    撤销的记录: old.id
  };
  const errs = validateRecord(ctx.schema, '撤销', rec);
  if (errs.length) throw new DataError('schema_invalid', '记录不符合 schema.json，没有写入', { 类型: '撤销', 错误: errs });
  store.append(knowledgeFile(ctx.dataDir), [rec]);
  return { 撤销了: old.id, 撤销的知识点: old.知识点, 文件: 'data/知识.jsonl' };
}

// —— 各主题学过几个、还剩几个（记录页用；只数适合这位用户的） ——
// 还剩 = 目标和年龄对得上、还没学的；已到维持期的，维持格是「—」的不再算（以后也轮不到）
function topicProgress(base, path, profile, nowIsoStr) {
  return TOPICS.map((t) => {
    const list = base.list.filter((e) => e.主题 === t);
    const 学过 = list.filter((e) => path.已学.has(e.id)).length;
    const 还剩 = list.filter((e) => !path.已学.has(e.id) && e.库 === '通用' && goalOk(e, profile) && ageOk(e, profile, nowIsoStr) &&
      !(path.时期 === '维持' && e.适用时期.维持 === '—')).length;
    return { 主题: t, 学过, 还剩 };
  }).filter((x) => x.学过 + x.还剩 > 0);
}

// —— 面板数据块（B6；view.js 调）——
function panelBlock(all, path, profile, skillDir, nowIsoStr, sel, 服务Info) {
  const base = loadBase(skillDir);
  const ranking = buildRanking(all, path, profile, skillDir, nowIsoStr, null);
  const first = (path.队列.length && path.队列[0]) || ranking.候选[0] || null;
  const 来源 = path.队列.length ? '队列' : '默认顺序';
  const showN = (c) => {
    if (!c) return null;
    const e = base.byId.get(c.知识点);
    if (!e) return null;
    return { 知识点: e.id, 标题: e.标题, 主题: e.主题, 内容: e.内容, 出处: displayName(base, e.出处), 层: c.层, 信号标签: c.信号标签 || null, 信号目标: c.信号目标 || null, 理由: c.理由 || null };
  };
  const 展示 = first ? Object.assign(showN(first), { 来源 }) : null;
  const upcoming = ranking.候选.filter((c) => !first || c.知识点 !== first.知识点).slice(0, 3).map(showN).filter(Boolean);
  return {
    展示,
    接下来: upcoming,
    已学数: path.已学.size,
    主题进度: topicProgress(base, path, profile, nowIsoStr),
    服务: 服务Info || null
  };
}

// —— 派生快照（rebuild.js 调）：队列、待讲信号、时期、本周焦点和本周已讲焦点数 ——
function pathSnapshot(all, skillDir, nowIsoStr) {
  const sel = loadSelection(skillDir);
  const path = replayPath(all, skillDir, nowIsoStr, sel);
  const profile = currentProfile(all);
  const focus = computeFocus(all, path, profile, skillDir, nowIsoStr, sel);
  return {
    时期: path.时期,
    待讲信号: path.信号,
    队列: path.队列,
    本周焦点: focus ? { 名称: focus.名称, 主题列表: focus.主题列表, 天数: focus.天数, 可讲: focus.可讲, 本周已讲: focus.本周已讲 } : null
  };
}

module.exports = {
  validateBase,
  validateSelection,
  loadBase,
  loadSelection,
  replayPath,
  buildRanking,
  computeFocus,
  buildSummary,
  faceSentence,
  entryForDisplay,
  displayName,
  knowCandidates,
  knowShow,
  knowStats,
  knowUndo,
  learnFromPanel,
  panelBlock,
  pathSnapshot,
  TOPICS,
  EVENT_TAGS,
  STATUS_TAGS,
  SITUATIONS,
  LAYERS,
  SOURCES,
  WAYS
};
