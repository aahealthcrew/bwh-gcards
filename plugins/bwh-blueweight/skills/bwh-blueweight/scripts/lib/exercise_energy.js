// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 运动能量与换档的纯函数计算：MET 额外消耗、次数系数、150 分钟分段、四步换档与退档。
// 数值全部读 config/exercise.json 与 config/calc.json，本文件不写健康数值。
// 提供两套互相对齐的口径：
//   1) simulateWeeks：与参考脚本 sim.py 逐行同序的周模型（用于同输入每日额外千卡对照）。
//   2) replayRecords：按记录先后（记录时间 + 行号）的事件流重放，已算过的运动额外消耗不因后来的补记/换档回改，
//      撤销或更正后从零重放自然重算；补记触发的步变化从写入当天起生效。

const fs = require('fs');
const path = require('path');
const q = require('./query');
const timeLib = require('./time');
const { stripBom } = require('./datadir');
const { computeTargets } = require('./targets');

function loadExerciseCfg(skillDir) {
  const file = process.env.BWH_EXERCISE_FILE || path.join(skillDir, 'config', 'exercise.json');
  return JSON.parse(stripBom(fs.readFileSync(file, 'utf8')));
}

// 与 Python round(v)（对二进制双精度做银行家舍入）对齐：half 在 IEEE-754 下精确，无需 epsilon。
function roundHalfEven(x) {
  if (!Number.isFinite(x)) return 0;
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

function mondayOf(date) {
  return timeLib.weekRange(date).起;
}

// 计入 150 的折算倍数：中 1、高 cfg.高强度折算倍数（2）、低与辅助 0（辅助强度固定低）。
function eqOf(lv, cfg) {
  if (lv === '低') return 0;
  if (lv === '高') return cfg.高强度折算倍数.值;
  return 1;
}

function metOf(lv, cfg, highOverride) {
  if (lv === '高' && typeof highOverride === 'number') return highOverride;
  return cfg.强度倍数[lv];
}

function levelOfRecord(rec) {
  if (rec.类 === '抗阻') return '中';
  if (rec.类 === '辅助') return '低';
  return rec.强度 || '中';
}

// 单条额外消耗的精确值（不减静卧 1 已扣，未乘次数系数与 150 分段前的 full 由调用方给）。
function kcFor(full, m, lv, eq, acc, step, c, weekMin) {
  if (step === 0) return full * c;
  const before = eq ? Math.max(0, weekMin - acc) / eq : (acc >= weekMin ? 0 : m);
  const over = Math.max(0, m - before);
  return m ? full * (over / m) * (step === 4 ? 0.5 : 1) * c : 0;
}

// 参考脚本 sim.py 的 simulate() 等价实现。
// recs: [{ day: 从 0 起算的周序*7+周内偏移整数, min, lv, seq }]；opts: { step, declared, high, lowCountsAsSession }
// 返回 { daily: {day: 银行家舍入整数}, dailyRaw: {day: 原始和}, weeks: [{ wk, acc, step }] }（weeks 的 step 为当周用的步）。
function simulateWeeks(recs, w, cfg, opts) {
  const o = opts || {};
  let step = o.step || 0;
  const declared = o.declared === true;
  const high = o.high === undefined ? cfg.强度倍数.高 : o.high;
  const lowSession = o.lowCountsAsSession === true;
  const coefs = cfg.次数系数.值;
  const weekMin = cfg.周目标分钟.值;
  const extra = {};
  const weeks = [];
  let up = 0;
  let down = 0;
  const last = recs.length ? Math.floor(Math.max.apply(null, recs.map((r) => r.day)) / 7) : 0;
  for (let wk = 0; wk <= last; wk++) {
    const rs = recs.filter((r) => Math.floor(r.day / 7) === wk).sort((a, b) => a.seq - b.seq);
    const days = [];
    let acc = 0;
    for (const r of rs) {
      const eq = eqOf(r.lv, cfg);
      let n;
      if (lowSession || eq) {
        if (!days.includes(r.day)) days.push(r.day);
        n = days.indexOf(r.day) + 1;
      } else {
        n = Math.max(1, days.length);
      }
      const c = coefs[Math.min(n, 4) - 1];
      const m = r.min;
      const full = (metOf(r.lv, cfg, high) - 1) * w * m / 60;
      const kc = kcFor(full, m, r.lv, eq, acc, step, c, weekMin);
      acc += m * eq;
      extra[r.day] = (extra[r.day] || 0) + kc;
    }
    weeks.push({ wk, acc, step });
    if (acc >= weekMin) { up += 1; down = 0; } else { down += 1; up = 0; }
    if (!declared) {
      if (up >= cfg.换档.起始连续满周数 || (step > 0 && up >= 1)) step = Math.min(cfg.换档.步数上限, step + 1);
      else if (down >= cfg.换档.满周退档连续周数) step = Math.max(0, step - 1);
    }
  }
  const daily = {};
  for (const d of Object.keys(extra)) daily[d] = roundHalfEven(extra[d]);
  return { daily, dailyRaw: extra, weeks };
}

// 第 step 步对应的能量目标：step 0 用活动系数 24，step 4 用 28；1～3 步在两档平衡热量（各自封顶后）之间每步取差值四分之一。
function stepEnergy(profile, calc, step, cfg) {
  const s = Math.max(0, Math.min(cfg.换档.步数上限, step || 0));
  const c24 = calc.活动系数['没有规律运动'];
  const c28 = calc.活动系数['有规律运动'];
  const clean = Object.assign({}, profile);
  delete clean.平衡热量覆盖;
  delete clean.换档步;
  clean.类型 = clean.类型 || '档案';
  const p0 = Object.assign({}, clean, { 活动系数: c24, 活动档: '没有规律运动' });
  const p4 = Object.assign({}, clean, { 活动系数: c28, 活动档: '有规律运动' });
  if (s === 0) return { step: 0, coeff: c24, E1: computeTargets(p0, calc).平衡热量, profile: p0, slot: computeTargets(p0, calc), declared: false };
  const t4 = computeTargets(p4, calc);
  if (s === cfg.换档.步数上限) return { step: s, coeff: c28, E1: t4.平衡热量, profile: p4, slot: t4, declared: false };
  const e24 = computeTargets(p0, calc).平衡热量;
  const e1 = e24 + (t4.平衡热量 - e24) * s * cfg.换档.每步差值比;
  const pm = Object.assign({}, p0, { 活动档: '有规律运动', 平衡热量覆盖: e1 });
  return { step: s, coeff: c24 + s, E1: e1, profile: pm, slot: computeTargets(pm, calc), declared: false };
}

function seqOfRecord(r, idx) {
  const line = typeof r._line === 'number' ? r._line : idx;
  return { time: typeof r.记录时间 === 'string' ? r.记录时间 : '', line, idx };
}

function compareSeq(a, b) {
  if (a.time !== b.time) return a.time < b.time ? -1 : 1;
  if (a.line !== b.line) return a.line - b.line;
  return a.idx - b.idx;
}

function anchorList(all) {
  return q.profileTimeline(all)
    .filter((item) => item.r.活动档来源 !== '自动换档')
    .map((item) => {
      const r = item.r;
      const step = typeof r.换档步 === 'number' ? r.换档步 : (r.活动档 === '有规律运动' ? 4 : 0);
      return { day: item.day, step, declared: r.活动档 === '有规律运动', paused: r.自动换档暂停 === true };
    });
}

function anchorForDay(anchors, date, fallback) {
  let pick = null;
  for (const a of anchors) {
    if (a.day <= date) pick = a;
    else break;
  }
  // 与 query.profileOn 同一口径：早于首条档案锚点的日期用最早锚点（profileOn 对建档以前日子也是取首条档案），无锚点时才用默认
  return pick || (anchors && anchors.length ? anchors[0] : fallback);
}

// 事件流重放。records 传有效「运动」记录（不含力量测试与已撤销/已更正）。
// opts 可传 { fixedWeight, initStep, declared }（纯试算或对照用）；正常调用不传，全部从档案与运动记录推。
function replayRecords(records, all, calc, cfg, opts) {
  const o = opts || {};
  const coefs = cfg.次数系数.值;
  const weekMin = cfg.周目标分钟.值;
  const maxStep = cfg.换档.步数上限;
  const indexed = (records || []).map((r, i) => ({ r, seq: seqOfRecord(r, i) })).sort((a, b) => compareSeq(a.seq, b.seq));
  const timeline = q.profileTimeline(all || []);
  const anchors = anchorList(all || []);
  const defaultAnchor = {
    step: typeof o.initStep === 'number' ? o.initStep : 0,
    declared: o.declared === true,
    paused: false
  };

  const weekAcc = new Map();
  const weekDays = new Map();
  const kById = new Map();
  const dayRaw = new Map();
  const dayStats = new Map();
  let chainStart = null;
  let stepChanges = [];

  const initStepAt = (date) => {
    if (typeof o.initStep === 'number') return o.initStep;
    const a = anchorForDay(anchors, date, defaultAnchor);
    return a.step;
  };

  // 从起始周按自然周连续推到 uptoMonday（不含）结算一次游标链：空周 acc=0 也结算（与 sim.py 循环一致）。
  // declared/paused 逐周取该周周一对应的非自动档案锚点（模拟用户在周中手动改活动档时锚点从下周生效；
  // forceStep/paused 由 opts.initStep/opts.declared 指定时固定）。
  function computeChain(uptoMonday) {
    if (chainStart === null || chainStart >= uptoMonday) {
      const st0 = chainStart !== null ? initStepAt(chainStart) : defaultAnchor.step;
      return { endStep: st0, up: 0, down: 0, chain: [] };
    }
    const firstA = anchorForDay(anchors, chainStart, defaultAnchor);
    let step = typeof o.initStep === 'number' ? o.initStep : firstA.step;
    let up = 0;
    let down = 0;
    const chain = [];
    const maxChainWeeks = 1000;
    let count = 0;
    for (let m = chainStart; m < uptoMonday && count < maxChainWeeks; m = timeLib.addDays(m, 7), count++) {
      const a = anchorForDay(anchors, m, defaultAnchor);
      const declared = typeof o.declared === 'boolean' ? o.declared : a.declared;
      const paused = a.paused;
      const acc = weekAcc.get(m) || 0;
      const stepBefore = step;
      if (acc >= weekMin) { up += 1; down = 0; } else { down += 1; up = 0; }
      if (!declared && !paused) {
        if (up >= cfg.换档.起始连续满周数 || (step > 0 && up >= 1)) step = Math.min(maxStep, step + 1);
        else if (down >= cfg.换档.满周退档连续周数) step = Math.max(0, step - 1);
      }
      chain.push({ monday: m, acc, stepBefore, stepAfter: step, up, down });
    }
    return { endStep: step, up, down, chain };
  }

  for (const item of indexed) {
    const r = item.r;
    const d = q.belongDay(r);
    const wDay = timeLib.belongDate(typeof r.记录时间 === 'string' ? r.记录时间 : (r.发生时间 || ''));
    const mR = mondayOf(d);
    const cutoffMonday = mondayOf(wDay);
    if (chainStart === null || mR < chainStart) chainStart = mR;

    const beforeChain = computeChain(cutoffMonday);
    // 补记到已过去周：这条记录自身的额外消耗按该归属周当时的步与桶内累计算；本周记录用当前游标末端步。
    const stepForGlobal = beforeChain.endStep;
    const stepForRec = mR < cutoffMonday
      ? (beforeChain.chain.find((x) => x.monday === mR) || { stepBefore: stepForGlobal }).stepBefore
      : stepForGlobal;

    const lv = levelOfRecord(r);
    const eq = eqOf(lv, cfg);
    const m = Number(r.时长) || 0;
    const prof = q.profileOn(all || [], d, timeline);
    const w = typeof o.fixedWeight === 'number' ? o.fixedWeight : (prof && typeof prof.当前体重 === 'number' ? prof.当前体重 : 0);
    const days = weekDays.get(mR) || [];
    let n;
    if (eq) {
      if (!days.includes(d)) days.push(d);
      n = days.indexOf(d) + 1;
    } else {
      n = Math.max(1, days.length);
    }
    weekDays.set(mR, days);
    const c = coefs[Math.min(n, 4) - 1];
    const acc = weekAcc.get(mR) || 0;
    const full = (metOf(lv, cfg) - 1) * w * m / 60;
    const kc = m ? kcFor(full, m, lv, eq, acc, stepForRec, c, weekMin) : 0;
    kById.set(r.id, { kc, n, c, accBefore: acc, step: stepForRec, lv, eq, full, 归属日: d });
    weekAcc.set(mR, acc + m * eq);
    dayRaw.set(d, (dayRaw.get(d) || 0) + kc);

    const st = dayStats.get(d) || { 有氧分钟: 0, 抗阻分钟: 0, 辅助分钟: 0, 总分钟: 0, 计入150折算分钟: 0 };
    const bucket = r.类 === '抗阻' ? '抗阻分钟' : r.类 === '辅助' ? '辅助分钟' : '有氧分钟';
    st[bucket] += m;
    st.总分钟 += m;
    st.计入150折算分钟 += m * eq;
    dayStats.set(d, st);

    const afterChain = computeChain(cutoffMonday);
    if (afterChain.endStep !== stepForGlobal) {
      const lastSame = stepChanges.length && stepChanges[stepChanges.length - 1].from === wDay;
      const ev = { from: wDay, prevStep: stepForGlobal, step: afterChain.endStep, kind: afterChain.endStep > stepForGlobal ? '活动换档' : '活动退档', triggerId: r.id, 归属周: mR };
      if (lastSame) stepChanges[stepChanges.length - 1] = ev;
      else stepChanges.push(ev);
    }
  }

  // 链尾最终游标：以最新一条记录的写入日所在周（无记录则取最新非自动锚点日所在周）为未结算边界。
  let finalCursor;
  if (indexed.length) {
    const lastWriteDay = timeLib.belongDate(indexed[indexed.length - 1].r.记录时间 || indexed[indexed.length - 1].r.发生时间);
    finalCursor = computeChain(mondayOf(lastWriteDay));
  } else {
    const a = anchorForDay(anchors, '9999-12-31', defaultAnchor);
    finalCursor = { endStep: typeof o.initStep === 'number' ? o.initStep : a.step, up: 0, down: 0, chain: [] };
  }

  const byId = {};
  for (const [id, v] of kById.entries()) byId[id] = v;
  const 按天 = {};
  const allDaysSet = new Set([...dayRaw.keys(), ...dayStats.keys()]);
  for (const d of [...allDaysSet].sort()) {
    const st = dayStats.get(d) || { 有氧分钟: 0, 抗阻分钟: 0, 辅助分钟: 0, 总分钟: 0, 计入150折算分钟: 0 };
    按天[d] = Object.assign({}, st, { 额外千卡: roundHalfEven(dayRaw.get(d) || 0) });
  }
  return { byId, 按天, events: stepChanges, finalStep: finalCursor.endStep, up: finalCursor.up, down: finalCursor.down, chain: finalCursor.chain };
}

// 给知识卡的事实块：有氧/抗阻天数按运动归属日数（有氧含低强度、同日两类各算一天），不含千卡与成绩数字。
function knowledgeFactsForWeek(weekMonday, all) {
  const weekSunday = timeLib.addDays(weekMonday, 6);
  const ex = q.effective(all || [], '运动').filter((r) => {
    const d = q.belongDay(r);
    return d >= weekMonday && d <= weekSunday;
  });
  const aerobicDays = new Set();
  const resistDays = new Set();
  let first = null;
  for (const r of ex) {
    const d = q.belongDay(r);
    if (r.类 === '抗阻') resistDays.add(d);
    else if (r.类 === '有氧') aerobicDays.add(d);
  }
  const allEx = q.effective(all || [], '运动');
  if (allEx.length) {
    const sorted = allEx.slice().sort((a, b) => compareSeq(seqOfRecord(a, 0), seqOfRecord(b, 0)));
    first = { id: sorted[0].id, 日期: q.belongDay(sorted[0]) };
  }
  return { 有氧天数: aerobicDays.size, 抗阻天数: resistDays.size, 第一条运动记录: first };
}

module.exports = {
  loadExerciseCfg,
  roundHalfEven,
  mondayOf,
  eqOf,
  metOf,
  levelOfRecord,
  simulateWeeks,
  stepEnergy,
  replayRecords,
  knowledgeFactsForWeek
};
