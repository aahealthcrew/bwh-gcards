// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 体重卡的计算：每日值、参考体重、基准体重、体重联动的判定，
// 和派生文件 派生/体重.json 的内容。只从 data/ 算，不含系统时钟（「最近 7 天」的窗口终点取最后一个每日值的日期），
// 所以自动重建和删掉 派生/ 重建得到的文件逐字节一样。
// 健康数值不在这里：BMI 24、28 两条线和全部目标公式都在 config/calc.json 和 lib/targets.js，这里只做比较。

const q = require('./query');
const targets = require('./targets');
const { belongDate } = require('./time');

// 比较用的精度：BMI 四舍五入到 6 位再比，避免浮点尾巴把「恰好差 1」判成不到 1
function bmiOf(weightKg, heightCm) {
  const h = Number(heightCm);
  const w = Number(weightKg);
  if (!Number.isFinite(h) || h <= 0 || !Number.isFinite(w) || w <= 0) return null;
  return Math.round((w / Math.pow(h / 100, 2)) * 1e6) / 1e6;
}

function round1(v) {
  return Math.round(Number(v) * 10) / 10;
}

function round2(v) {
  return Math.round(Number(v) * 100) / 100;
}

// 每日值：每个归属日期取当天最早的一条（按发生时间；日界线凌晨 4 点，见 query.js）。
// 建档体重作第一个点：那一天没有体重记录时才补，有了就用记录的（时间来源标「建档」以示区别）。
// 返回按日期升序的 [{日期, 体重, 体脂率, 时间来源, 来源}]；来源是「建档」或「体重卡」。
// 只记了体脂率、腰围没有体重的记录也占一天（体重是 null）——曲线跳过它，参考体重的平均也不用它。
function dailyValues(all) {
  const timeline = q.profileTimeline(all);
  const byDay = new Map();
  for (const r of q.effective(all, '体重')) {
    const day = q.belongDay(r);
    if (!day) continue;
    const prev = byDay.get(day);
    if (!prev || q.compareTime(r.发生时间, prev.发生时间) < 0 || (q.compareTime(r.发生时间, prev.发生时间) === 0 && r._line < prev._line)) byDay.set(day, r);
  }
  const out = [];
  // 建档点：最早的一条档案（建档）里的体重。取 timeline 第一项的生效日（按日界线算的那一天）。
  if (timeline.length) {
    const first = timeline[0].r;
    const day = timeline[0].day;
    if (!byDay.has(day)) {
      out.push({ 日期: day, 体重: typeof first.当前体重 === 'number' ? first.当前体重 : null, 体脂率: typeof first.体脂率 === 'number' ? first.体脂率 : null, 时间来源: '建档', 来源: '建档' });
    }
  }
  for (const day of [...byDay.keys()].sort()) {
    const r = byDay.get(day);
    out.push({
      日期: day,
      体重: typeof r.体重 === 'number' ? r.体重 : null,
      体脂率: typeof r.体脂率 === 'number' ? r.体脂率 : null,
      时间来源: r.时间来源 === undefined ? null : r.时间来源,
      来源: '体重卡'
    });
  }
  return out;
}

// 参考体重：最近 7 天每日值的平均（窗口终点 = 最后一个每日值的日期）；少于 2 条用最近一条。
// 只数有体重的每日值。返回 null 表示算不出来（一个值都没有）。
function referenceWeight(daily) {
  const withWeight = daily.filter((d) => typeof d.体重 === 'number');
  if (!withWeight.length) return null;
  const end = withWeight[withWeight.length - 1].日期;
  const start = require('./time').addDays(end, -6);
  const window = withWeight.filter((d) => d.日期 >= start && d.日期 <= end);
  const pool = window.length >= 2 ? window : [withWeight[withWeight.length - 1]];
  const sum = pool.reduce((s, d) => s + d.体重, 0);
  return { 参考体重: round2(sum / pool.length), 天数: pool.length, 窗口起: pool[0].日期, 窗口止: pool[pool.length - 1].日期 };
}

// 当前目标（目标体重或目标方向）最后一次变化的档案快照；一次都没改过就是建档那一条。
// 「开始日期 / 第 N 天」用它（panel.startDay、buildDerived 的 开始日期）：当前目标第一次生效的那一天。
function targetChangeSnapshot(timeline) {
  let pick = timeline[0];
  for (let i = 1; i < timeline.length; i++) {
    const prev = timeline[i - 1].r;
    const cur = timeline[i].r;
    if (cur.目标体重 !== prev.目标体重 || cur.目标方向 !== prev.目标方向) pick = timeline[i];
  }
  return pick;
}

// 起点体重：锚真实体重序列，不取档案快照（联动快照被一条错记的体重污染时，起点会被永久带偏——R1 甲-2）。
// 取「当前目标设定之后第一条有效体重记录」：目标设定 = 最后一次目标变化的快照，它当天及之后的都算（当天多条取最早）；
// 有效 = 读取时未被更正、未撤销（q.effective），更正过的取更正后的值；只记体脂率、腰围没有体重的记录跳过（起点要体重）。
// 目标设定之后还没有体重记录时，取建档时用户报的体重，出处标「建档」；有记录时出处标「目标设定后首次称重」。
// 返回 { 体重, 日期（起点自己的日期）, 出处, 目标设定日（当前目标第一次生效那天，开始日期用）, 体重记录 或 档案记录 }。
// extra：刚写入、还没落盘重读的一条体重记录（weight add 的回复用），和 evaluateLinkage 的 extra 同一个用法。
function startPoint(all, extra) {
  const timeline = q.profileTimeline(all);
  if (!timeline.length) return null;
  const pick = targetChangeSnapshot(timeline);
  let first = null;
  const consider = (r) => {
    const day = q.belongDay(r);
    if (!day || day < pick.day || typeof r.体重 !== 'number') return;
    if (!first || day < first.day) { first = { r, day }; return; }
    if (day === first.day) {
      const c = q.compareTime(r.发生时间, first.r.发生时间);
      const lineA = r._line === undefined ? -1 : r._line;
      const lineB = first.r._line === undefined ? -1 : first.r._line;
      if (c < 0 || (c === 0 && lineA < lineB)) first = { r, day };
    }
  };
  for (const r of q.effective(all, '体重')) consider(r);
  if (extra) consider(extra);
  if (first) return { 体重: first.r.体重, 日期: first.day, 出处: '目标设定后首次称重', 目标设定日: pick.day, 体重记录: first.r.id };
  const firstProfile = timeline[0].r;
  return { 体重: typeof firstProfile.当前体重 === 'number' ? firstProfile.当前体重 : null, 日期: timeline[0].day, 出处: '建档', 目标设定日: pick.day, 档案记录: firstProfile.id };
}

// 当前基准体重：当前档案的「当前体重」，带来源和生效日期。
function baselineOf(all) {
  const timeline = q.profileTimeline(all);
  if (!timeline.length) return null;
  const last = timeline[timeline.length - 1];
  return {
    体重: typeof last.r.当前体重 === 'number' ? last.r.当前体重 : null,
    身高: typeof last.r.身高 === 'number' ? last.r.身高 : null,
    来源: last.r.体重来源 === undefined ? null : last.r.体重来源,
    生效日期: last.day,
    档案记录: last.r.id,
    目标体重: typeof last.r.目标体重 === 'number' ? last.r.目标体重 : null,
    期望时间: last.r.期望时间 === undefined ? null : last.r.期望时间,
    方向: last.r.目标方向 === undefined ? null : last.r.目标方向,
    所选档: last.r.所选档 === undefined ? null : last.r.所选档,
    时间线: timeline
  };
}

// 体重联动的判定。extra 是还没写入的一条体重记录（weight add 判这一条要不要联动时传），
// 判定把它当最新数据用。0.3.16 起（互动类型与数据流 v1.0 §4.3，取代体重卡定义 v1.0 §3.6.3）：
//   条件 = 最近**连续两次**称重（必须是不同的两天；同一天取最早一条）都和基准体重比达到 BMI 变化条件
//   （变化满 1，或跨过 BMI 24 / 28——跨线同样要连续两次）。
//   更新值 = 两次的平均值，从当天起按新体重算目标。**不提供撤回**（v1.0 明确；旧「目标先不变」的压制
//   逻辑整个删除，undoSuppression 不再有）。固定时钟的行为由单测锁住（tests：同一时刻、同一天、跨两天各一组）。
// 返回：
//   可判 false：档案缺身高或基准体重、BMI 算不出来、还没有两个不同日期的称重（联动不判，原因写在「原因」）
//   满足：{ 触发: '阈值'|'BMI 跨线'（两次里有一次跨线就报「BMI 跨线」——它对用户的解释更直接）, 参考体重（两次平均值）, 基准体重 }
//   不满足时 满足: false，带 两次（每天一行的判定明细）和 原因。
function evaluateLinkage(all, extra) {
  const base = baselineOf(all);
  let daily = dailyValues(all);
  if (extra) {
    const day = q.belongDay(extra);
    // 参考判定的「当天最早一条」也要算上还没写入的这一条：它比已有那条早（或同刻）才用它，不然照旧用已有的
    const existing = byDayOf(all).get(day) || null;
    const pendingIsEarlier = !existing || q.compareTime(extra.发生时间, existing.发生时间) < 0 || (q.compareTime(extra.发生时间, existing.发生时间) === 0 && (extra._line === undefined || extra._line < existing._line));
    const pick = pendingIsEarlier
      ? { 日期: day, 体重: typeof extra.体重 === 'number' ? extra.体重 : null, 体脂率: typeof extra.体脂率 === 'number' ? extra.体脂率 : null, 时间来源: extra.时间来源 === undefined ? null : extra.时间来源, 来源: '体重卡' }
      : { 日期: day, 体重: typeof existing.体重 === 'number' ? existing.体重 : null, 体脂率: typeof existing.体脂率 === 'number' ? existing.体脂率 : null, 时间来源: existing.时间来源 === undefined ? null : existing.时间来源, 来源: '体重卡' };
    const clone = daily.filter((d) => d.日期 !== day);
    clone.push(pick);
    clone.sort((x, y) => (x.日期 < y.日期 ? -1 : 1));
    daily = clone;
  }
  return judge(base, daily);
}

function byDayOf(all) {
  const byDay = new Map();
  for (const r of q.effective(all, '体重')) {
    const day = q.belongDay(r);
    if (!day) continue;
    const prev = byDay.get(day);
    if (!prev || q.compareTime(r.发生时间, prev.发生时间) < 0) byDay.set(day, r);
  }
  return byDay;
}

// 两次判定的共同部分。比较精度到 6 位：0.996… 这种「差一点不到 1」不能被两位四舍五入抬成 1，
// 恰好 1 也不能被浮点尾巴压成 0.9999996（bmiOf 本身已取整到 6 位，这里对齐）。
function judge(base, daily) {
  const out = { 可判: false, 满足: false, 触发: null, 参考体重: null, 基准体重: null, 参考BMI: null, 基准BMI: null, 原因: null, 两次: null, 每日值: daily };
  if (!base || typeof base.体重 !== 'number' || typeof base.身高 !== 'number') {
    out.原因 = '档案里算不出基准体重或身高，体重联动不判';
    return out;
  }
  const baseBMI = bmiOf(base.体重, base.身高);
  out.基准体重 = base.体重;
  out.基准BMI = baseBMI;
  // 「参考体重」字段照旧给 7 天每日值的平均（面板、问换目标用这个口径，和联动的两次平均值是两个数）；
  // 联动的触发与更新值用下面的「两次」（不同两天、各日最早），不读它。
  const ref7 = referenceWeight(daily);
  out.参考体重 = ref7 ? ref7.参考体重 : null;
  const withWeight = daily.filter((d) => typeof d.体重 === 'number' && d.来源 === '体重卡');
  if (!withWeight.length) {
    out.原因 = '还没有可用的体重数据，体重联动不判';
    return out;
  }
  if (baseBMI === null) {
    out.原因 = 'BMI 算不出来，体重联动不判';
    return out;
  }
  // 最近两个不同日期的每日值（每个日期取当天最早的一条——dailyValues 已经是每天最早）。
  // 必须是不同的两天：只有一天的数据不判（v1.0「必须是不同的两天」）
  const last2 = [];
  for (let i = withWeight.length - 1; i >= 0 && last2.length < 2; i--) {
    if (!last2.length || withWeight[i].日期 !== last2[0].日期) last2.unshift(withWeight[i]);
  }
  if (last2.length < 2 || last2[0].日期 === last2[1].日期) {
    out.原因 = '还没有两个不同日期的称重（连续两次、不同两天才判更新），体重联动不判';
    return out;
  }
  out.可判 = true;
  const judgeDay = (d) => {
    const bmi = bmiOf(d.体重, base.身高);
    const diff = bmi === null ? null : Math.round(Math.abs(bmi - baseBMI) * 1e6) / 1e6;
    const crossed = [24, 28].find((line) => (baseBMI < line && bmi >= line) || (baseBMI >= line && bmi < line));
    return {
      日期: d.日期,
      体重: d.体重,
      BMI: bmi,
      BMI差: diff,
      跨过的线: crossed === undefined ? null : crossed,
      满足: diff !== null && (diff >= 1 || crossed !== undefined)
    };
  };
  const 两次 = last2.map(judgeDay);
  out.两次 = 两次;
  out.参考BMI = 两次[两次.length - 1].BMI;
  if (!两次.every((x) => x.满足)) {
    out.原因 = '最近两次称重还没有都达到更新条件（变化满 1 或跨线、且是不同的两天），基准体重不变';
    return out;
  }
  out.满足 = true;
  out.触发 = 两次.some((x) => x.跨过的线 !== null) ? 'BMI 跨线' : '阈值';
  out.参考体重 = Math.round(((两次[0].体重 + 两次[1].体重) / 2) * 100) / 100;
  return out;
}

// 派生/体重.json。可删可重建：只从 data/ 算。
function buildDerived(all) {
  const daily = dailyValues(all);
  const base = baselineOf(all);
  const link = evaluateLinkage(all);
  const timeline = q.profileTimeline(all);
  const start = startPoint(all);
  const withWeight = daily.filter((d) => typeof d.体重 === 'number');
  const current = withWeight.length ? withWeight[withWeight.length - 1] : null;
  const previous = withWeight.length >= 2 ? withWeight[withWeight.length - 2] : null;
  let 距目标 = null;
  let 进度 = null;
  if (base && base.方向 !== '维持' && typeof base.目标体重 === 'number' && current) {
    距目标 = round2(Math.abs(base.目标体重 - current.体重));
    if (start && typeof start.体重 === 'number' && start.体重 !== base.目标体重) {
      const raw = base.方向 === '增重'
        ? (current.体重 - start.体重) / (base.目标体重 - start.体重)
        : (start.体重 - current.体重) / (start.体重 - base.目标体重);
      if (Number.isFinite(raw)) 进度 = Math.round(Math.min(Math.max(raw, 0), 1) * 100);
    }
  }
  // 记录行为（成就用）：有体重记录（不含建档点）的天数；连续记录周数 = 从最后一周往前数、每周至少有一条记录的周数
  const recordDays = [...new Set(q.effective(all, '体重').map((r) => q.belongDay(r)).filter(Boolean))].sort();
  const { weekRange } = require('./time');
  let 连续周 = 0;
  if (recordDays.length) {
    const weeks = new Set(recordDays.map((d) => weekRange(d).起));
    let cursor = weekRange(recordDays[recordDays.length - 1]).起;
    while (weeks.has(String(cursor))) {
      连续周 += 1;
      cursor = require('./time').addDays(String(cursor), -7);
    }
  }
  return {
    每日值: daily.map((d) => ({ 日期: d.日期, 体重: d.体重, 体脂率: d.体脂率, 时间来源: d.时间来源 })),
    起点: start ? { 体重: start.体重, 日期: start.日期, 出处: start.出处 } : null,
    // 开始日期：当前目标第一次生效的日期 = 最后一次目标变化那条快照的归属日期。
    // 起点改锚体重序列后（R1 甲-2），起点的日期可能是之后第一条称重，和开始日期解耦：
    // 基准体重自动更新不换目标、不改目标字段，所以不重置它；面板「第 N 天」用它算（lib/panel.js 的 dayNumber）
    开始日期: timeline.length ? targetChangeSnapshot(timeline).day : null,
    参考体重: link.参考体重,
    基准体重: base ? { 体重: base.体重, 来源: base.来源, 生效日期: base.生效日期 } : null,
    待更新: { 满足: Boolean(link.满足), 条件满足: Boolean(link.满足), 触发: link.满足 ? link.触发 : null, 可判: link.可判, 原因: link.原因 },
    目标: base ? base.目标体重 : null,
    期望时间: base ? base.期望时间 : null,
    方向: base ? base.方向 : null,
    当前: current ? { 日期: current.日期, 体重: current.体重, 体脂率: current.体脂率 } : null,
    距目标,
    进度,
    上次变化: current && previous ? { 差: round2(current.体重 - previous.体重), 日期: current.日期, 上次日期: previous.日期 } : null,
    记录天数: recordDays.length,
    连续记录周数: 连续周
  };
}

module.exports = { bmiOf, dailyValues, referenceWeight, startPoint, targetChangeSnapshot, baselineOf, evaluateLinkage, buildDerived, round1, round2 };
