// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 当日账本、周报、月报。只从 data/ 算，不读派生文件。
// 参数是占位时，用到它的那一行输出 null，参数名记进「暂未覆盖」，不报错。
// 分期：当日账本（buildDay，`bw ledger`）是首期用的；周报、月报（buildPeriod）仍是第二期的内容。
// 代码已经写好、测试能过，留着不删。首期还会间接用到它：lib/view.js 生成查看页时调用 buildDay、buildPeriod 等，所以不能卸下这个模块。

const path = require('path');
const q = require('./query');
const { eachDay } = require('./time');
const { take, paramMeta } = require('./params');
const targets = require('./targets');
const panel = require('./panel');
const dayEnergy = require('./day_energy');
const { loadExerciseCfg } = require('./exercise_energy');
let exCfgCache = null;
function exerciseCfg() { if (!exCfgCache) exCfgCache = loadExerciseCfg(path.resolve(__dirname, '../..')); return exCfgCache; }

const NUTRIENTS = ['能量', '蛋白', '碳水', '脂肪', '膳食纤维'];
const CATEGORIES = ['蛋白类', '主食', '蔬菜', '水果', '乳制品'];
const PRODUCTS = ['深蓝', '浅蓝'];
const CONTENT_PARAM = { 深蓝: '深蓝每份含量', 浅蓝: '浅蓝每份含量' };
// 目标那一行用到的参数
const TARGET_PARAMS = ['每日能量下限', '每日能量目标下限', '每日能量目标上限', '能量每日上限', '每日蛋白目标下限', '每日蛋白目标上限', '蛋白每日上限', '碳水分配', '碳水每日上限', '脂肪分配', '膳食纤维目标'];
// 剩余餐次预算要用的参数。这一行只列出缺什么，不算。
const BUDGET_PARAMS = ['早餐能量比例', '午餐能量比例', '晚餐能量比例', '加餐能量比例', '剩余餐次预算计入方式'];

function round(x) {
  return Math.round(x * 1e4) / 1e4;
}

function zeroNutrients() {
  const o = {};
  for (const n of NUTRIENTS) o[n] = 0;
  return o;
}

function emptyCounts() {
  return { 深蓝: 0, 浅蓝: 0 };
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

// 每餐记录的估算之和
function sumEstimates(meals) {
  const sum = zeroNutrients();
  for (const m of meals) for (const n of NUTRIENTS) sum[n] += num(m.估算 ? m.估算[n] : null);
  for (const n of NUTRIENTS) sum[n] = round(sum[n]);
  return sum;
}

// 每餐记录的分类份数之和
function sumCategories(meals) {
  const sum = {};
  for (const c of CATEGORIES) sum[c] = 0;
  for (const m of meals) for (const c of CATEGORIES) sum[c] += num(m.分类 ? m.分类[c] : null);
  for (const c of CATEGORIES) sum[c] = round(sum[c]);
  return sum;
}

// 一条建议和它更正链上的所有前身 id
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

// 当天产品的份数：已服用（拍过的产品卡）、已建议（还没打卡的）、计划（还没打卡的）
// 一条建议推了多份、只打卡了其中一部分时，已经关联打卡的份数从待服用里扣掉，不重复计。
// excludeId：数「已服用」时不数这一条（更正时传被更正的那一条的编号，见 write.js 的 assertUnderDailyCap）。
function productCounts(all, date, excludeId) {
  const served = emptyCounts();
  const suggested = emptyCounts();
  const planned = emptyCounts();
  const dayProducts = excludeId ? q.productsOn(all, date).filter((p) => p.id !== excludeId) : q.productsOn(all, date);
  for (const p of dayProducts) served[p.产品] = (served[p.产品] || 0) + 1;
  const allProducts = q.effective(all, '产品服用');
  for (const s of q.activeSuggestionsOn(all, date)) {
    const ids = chainIds(all, s);
    const linked = emptyCounts();
    for (const p of allProducts) {
      if (typeof p.关联建议编号 === 'string' && ids.has(p.关联建议编号)) linked[p.产品] = (linked[p.产品] || 0) + 1;
    }
    const bucket = s.当前状态 === '计划' ? planned : suggested;
    for (const item of s.产品建议 || []) {
      const rem = Math.max(0, num(item.份数) - (linked[item.产品] || 0));
      bucket[item.产品] = (bucket[item.产品] || 0) + rem;
    }
  }
  return { 已服用: served, 已建议: suggested, 计划: planned };
}

// 产品合计份数（已服用 + 已建议 + 计划）
function productTotals(counts) {
  const t = emptyCounts();
  for (const p of PRODUCTS) t[p] = counts.已服用[p] + counts.已建议[p] + counts.计划[p];
  return t;
}

// 目标那一行。参数是占位时各项是 null。
function buildTargets(params, missing) {
  return {
    能量: { 下限: take(params, '每日能量下限', missing), 目标区间: [take(params, '每日能量目标下限', missing), take(params, '每日能量目标上限', missing)], 上限: take(params, '能量每日上限', missing) },
    蛋白: { 下限: take(params, '每日蛋白目标下限', missing), 目标区间: [take(params, '每日蛋白目标下限', missing), take(params, '每日蛋白目标上限', missing)], 上限: take(params, '蛋白每日上限', missing) },
    碳水: { 下限: null, 目标区间: take(params, '碳水分配', missing), 上限: take(params, '碳水每日上限', missing) },
    脂肪: { 下限: null, 目标区间: take(params, '脂肪分配', missing), 上限: null },
    膳食纤维: { 下限: null, 目标区间: take(params, '膳食纤维目标', missing), 上限: null }
  };
}

function usedEntries(params) {
  return TARGET_PARAMS.map((n) => paramMeta(params, n)).filter(Boolean);
}

// 目标文件（派生/目标.json）的内容
function buildGoal(all, params) {
  const missing = new Set();
  const targets = buildTargets(params, missing);
  const profile = q.currentProfile(all);
  return {
    说明: '由 config/params.json 的占位参数生成。参数是 null 的项输出 null，列在「暂未覆盖」里。公式和系数以后来自知识条目。',
    目标: targets,
    档案记录: profile ? profile.id : null,
    暂未覆盖: [...missing].sort(),
    所用条目: usedEntries(params)
  };
}

// 需要账本的日期：有饮食、日确认、产品服用记录的日子，加上有建议归属的日子。已被更正或撤销的记录不算，撤销记录自己也不算。
// 饮食、产品服用按归属日期（日界线凌晨 4 点，见 query.js 的 belongDay）。
function ledgerDays(all) {
  const s = new Set();
  for (const r of all) {
    if (!r || !q.isLive(r)) continue;
    if (r.类型 === '建议') {
      if (typeof r.归属日期 === 'string') s.add(r.归属日期);
      continue;
    }
    if (r.类型 === '建议状态变更' || r.类型 === '档案' || r.类型 === '补剂' || r.类型 === '撤销') continue;
    const d = q.belongDay(r);
    if (d) s.add(d);
  }
  return [...s].sort();
}

function loadCalcSafe() {
  try {
    return targets.loadCalc(path.resolve(__dirname, '../..'));
  } catch (e) {
    return null;
  }
}

// 某一天的当日账本。asOfValue 是「数据截止时间」，不传就取所有记录里最晚的记录时间。
// timeline 是档案的先后（query.js 的 profileTimeline）：一次算很多天时由调用方排好一次传进来；不传就自己排。
// 「目标」仍是旧占位参数那一行，保持 null，旧测试靠它。能量槽在「能量槽」字段，含产品的摄入在「含产品摄入」，不并进周报的合计。
function buildDay(all, date, params, asOfValue, timeline) {
  const missing = new Set();
  const targetsRow = buildTargets(params, missing);
  const meals = q.mealsOn(all, date);
  const counts = productCounts(all, date);
  const totals = productTotals(counts);
  const calc = loadCalcSafe();

  // 产品各营养素的合计：份数 × 每份含量。测试用假参数文件时不回落到 calc.json。
  const content = {};
  for (const p of PRODUCTS) content[p] = targets.productContent(params, calc, p, missing);
  const productNutrients = {};
  for (const n of NUTRIENTS) {
    let v = 0;
    for (const p of PRODUCTS) {
      const c = content[p];
      if (c === null) {
        v = null;
        break;
      }
      v += totals[p] * num(c[n]);
    }
    productNutrients[n] = v === null ? null : round(v);
  }

  // 目标按「这一天有效的档案」算：改档案只影响改的那天及以后，
  // 改之前的日子照旧。用的哪一条档案写在「档案记录」里，所以派生文件能从 data/ 原样重建。
  const profile = q.profileOn(all, date, timeline);
  const rawSlot = calc ? targets.computeTargets(profile, calc) : { 可用: false, 暂未覆盖: ['计算配置'], 提示: '目标配置没读到，这一项暂时算不了；重新安装或更新 BlueWeight 再试，已经记的饮食和打卡不受影响。' };
  const exK = calc ? dayEnergy.kOnDate(all, date, calc, exerciseCfg()) : 0;
  const slot = dayEnergy.shiftedSlot(rawSlot, exK);
  const dayProducts = q.productsOn(all, date);
  const intake = targets.accumulateIntake(meals, dayProducts, calc || {}, content);
  const confirmed = q.dayConfirmation(all, date) === true;
  const verdict = targets.dayVerdict(slot, intake, confirmed, calc || {}, counts.已服用);
  // 面板的「记录条数」：当天没撤销的餐食、产品、体重记录条数（按归属日期）。成就只看记录行为。
  let weightCount = 0;
  for (const w of q.effective(all, '体重')) if (q.belongDay(w) === date) weightCount += 1;
  const recordCount = meals.length + dayProducts.length + weightCount;

  for (const n of BUDGET_PARAMS) take(params, n, missing);

  const nulls = {};
  for (const n of NUTRIENTS) nulls[n] = null;

  return {
    日期: date,
    计算基准时间: asOfValue === undefined ? q.asOf(all) : asOfValue,
    计算基准说明: '数据截止时间：所有记录里最晚的记录时间。派生文件只由 data/ 决定，所以重新生成得到的结果完全一样。',
    完整: q.dayConfirmation(all, date),
    // 这一天的账本用的是哪一条档案（见上）；没有档案时是 null
    档案记录: profile ? profile.id : null,
    目标: targetsRow,
    能量槽: slot,
    运动额外消耗: exK,
    含产品摄入: intake,
    全天判断: verdict,
    // 健康面板的显示层数据：状态词、比例、格数由脚本算好，页面只画不算
    面板: panel.dayPanel(slot, intake, meals, calc, recordCount),
    目标版本: null,
    所用条目: usedEntries(params),
    已摄入: {
      说明: '今天已记录的各餐（估算），按发生时间排',
      餐数: meals.length,
      合计: sumEstimates(meals),
      分类合计: sumCategories(meals),
      各餐: meals.map((m) => ({
        id: m.id,
        餐次: m.餐次,
        // 回复和查看页里的说法：记成「加餐」的按发生时间的钟点说成上午加餐 / 下午加餐。每次读的时候算出来，不存进记录。
        餐次说法: targets.mealLabel(m.餐次, m.发生时间, calc),
        发生时间: m.发生时间,
        时间来源: m.时间来源,
        识别: m.识别,
        来源: m.来源 === undefined ? null : m.来源,
        提交方式: m.提交方式 === undefined ? null : m.提交方式,
        // 多人同桌按人数平分：比例和份量依据跟着记录走，读的时候原样带出，没有就是 null
        进食比例: m.进食比例 === undefined ? null : m.进食比例,
        份量依据: m.份量依据 === undefined ? null : m.份量依据,
        // 多样性格子的原料：克数在记录里，格数由 lib/panel.js 统一算
        多样性: m.多样性 === undefined ? null : m.多样性,
        折干豆克数: m.折干豆克数 === undefined ? null : m.折干豆克数,
        折算来源: m.折算来源 === undefined ? null : m.折算来源,
        估算: m.估算 === undefined ? null : m.估算,
        分类: m.分类 === undefined ? null : m.分类,
        照片: m.照片 === undefined ? [] : m.照片,
        估算标注: m.估算标注 === undefined ? null : m.估算标注
      }))
    },
    产品: counts,
    产品合计份数: totals,
    产品营养合计: productNutrients,
    剩余餐次预算: null,
    预计全天: nulls,
    当日缺口: nulls,
    距上限余量: nulls,
    暂未覆盖: [...missing].sort(),
    待开发: ['剩余餐次预算（要先定「现在」之后还有哪些餐次、按哪个目标算）']
  };
}

// 一天的摘要（周报、月报和查看页用）
function daySummary(all, date) {
  const meals = q.mealsOn(all, date);
  return {
    日期: date,
    餐数: meals.length,
    完整: q.dayConfirmation(all, date),
    已摄入: sumEstimates(meals),
    已服用份数: productCounts(all, date).已服用
  };
}

// 建议的统计：这段时间归属的建议，按当前状态数
function suggestionStats(all, start, end) {
  const out = { 提出: 0, 已建议: 0, 计划: 0, 已服用: 0, 已取消: 0, 被替代: 0, 已被替换: 0 };
  for (const s of q.effective(all, '建议')) {
    if (typeof s.归属日期 !== 'string' || s.归属日期 < start || s.归属日期 > end) continue;
    out.提出 += 1;
    if (out[s.当前状态] === undefined) out[s.当前状态] = 0;
    out[s.当前状态] += 1;
  }
  return out;
}

// 周报或月报。只从 data/ 算。只有完整的日子参与总量统计；实际服用只统计拍过的产品卡。
function buildPeriod(all, kind, start, end) {
  const days = eachDay(start, end).map((d) => daySummary(all, d));
  const withRecords = days.filter((d) => d.餐数 > 0);
  const complete = days.filter((d) => d.完整 === true);
  const total = {};
  const average = {};
  for (const n of NUTRIENTS) {
    total[n] = round(complete.reduce((a, d) => a + d.已摄入[n], 0));
    average[n] = complete.length ? round(total[n] / complete.length) : null;
  }
  const servedAll = emptyCounts();
  for (const d of days) for (const p of PRODUCTS) servedAll[p] += d.已服用份数[p] || 0;
  return {
    类型: kind,
    起: start,
    止: end,
    说明: '只从 data/ 计算；只有用户确认完整的日子参与总量统计；实际服用只统计拍过的产品卡。',
    天数: days.length,
    有记录的天数: withRecords.length,
    完整天数: complete.length,
    参与统计的日期: complete.map((d) => d.日期),
    合计: total,
    平均: average,
    实际服用份数: servedAll,
    建议: suggestionStats(all, start, end),
    各日: days
  };
}

module.exports = { NUTRIENTS, CATEGORIES, PRODUCTS, TARGET_PARAMS, BUDGET_PARAMS, buildGoal, buildTargets, buildDay, buildPeriod, daySummary, productCounts, productTotals, sumEstimates, ledgerDays };
