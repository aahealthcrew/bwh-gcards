// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 「明天的调整建议」的分析——0.3.16 起（互动类型与数据流 v1.0 §6.1，负责人 2026-12-21 定稿）：
//   门槛：最近 7 天里至少 3 天完整（完整 = 早、午、晚三餐都有记录，不须连续）。不够时脚本回复
//   「再记满 N 天完整的记录就能看了」（bw plan 返回「门槛未到」和这句）。
//   写法（折中方案，最终用哪种待 v1.0 第 10 节测试 C）：脚本算好全部事实（五块的结构化事实）；
//   模型只把事实写成两三句通顺的话，不许加新判断，**不读分析框架**（references/近7天分析框架.md
//   留档备测试对照，模型不再读）。
//   五块（v1.0 §6.1 表）：能量、蛋白、膳食纤维、多样、打卡。原「明天的深蓝浅蓝」一块并入蛋白和纤维
//   两块（产品句条件：完整日一半及以上不够 → 带产品句）。
// 材料只从 data/ 算（今天 = 数据截止时间的归属日期），同一个数据目录每次得到的材料完全一样。
// data/分析.jsonl 不在 DATA_FILES 里（datadir.js）：老数据目录没有这个文件不算问题，读取时文件不在就当没有。

const fs = require('fs');
const path = require('path');
const q = require('./query');
const ledger = require('./ledger');
const { belongDate, addDays, today } = require('./time');

// 分析记录放在 data/ 下的这个文件里（schema.json 记录.分析.文件）
const ANALYSIS_FILE = '分析.jsonl';

// 正餐：早餐、午餐、晚餐（targets.js 的钟点表把一天分成六段，加餐、睡前不算餐数）。
// 完整日 = 早、午、晚三餐都有记录（v1.0 §6.1，取代「至少两次正餐打卡」的旧口径）。
const MAIN_MEALS = ['早餐', '午餐', '晚餐'];

// 数值单位词：分析文字里不该出现克数、千卡；天数、日期、份数可以写。
// 简单的子串检查：命中任何一个词就算。写「克数」「毫克」这类带「克」的词也算命中——要求不写克，指都不该提。
const UNIT_WORD_RE = /克|千卡|kcal|大卡|卡路里/i;

// 逐行查单位词。blocks 形如 { 块名: [行, …] }，返回命中的 [{块, 行号, 行, 词}]（行号从 1 起）。没有命中是空数组。
function unitWordHits(blocks) {
  const hits = [];
  for (const name of Object.keys(blocks || {})) {
    (blocks[name] || []).forEach((line, i) => {
      if (typeof line !== 'string') return;
      const m = UNIT_WORD_RE.exec(line);
      if (m) hits.push({ 块: name, 行号: i + 1, 行: line, 词: m[0] });
    });
  }
  return hits;
}

// 读 data/分析.jsonl。文件不在（老数据目录）返回空，不算问题；坏行记进 problems，不中断。
function loadAnalyses(dataDir) {
  const file = path.join(dataDir, 'data', ANALYSIS_FILE);
  const records = [];
  const problems = [];
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return { records, problems };
  }
  text.split('\n').forEach((line, idx) => {
    const t = line.trim();
    if (!t) return;
    let rec;
    try {
      rec = JSON.parse(t);
    } catch (e) {
      problems.push({ 文件: ANALYSIS_FILE, 行: idx + 1, 问题: '不是合法的 JSON，这一行不参与显示' });
      return;
    }
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
      problems.push({ 文件: ANALYSIS_FILE, 行: idx + 1, 问题: '不是对象，这一行不参与显示' });
      return;
    }
    records.push(rec);
  });
  return { records, problems };
}

// 页面上显示的那一条：记录时间最新的一条分析（只追加，不改旧的），没有就是 null。
// 形状：{ 写于, 依据日期, 块 }；块里的行原样带色标，页面拆开画。
function latestAnalysis(records) {
  const list = (records || []).filter((r) => r && r.类型 === '分析');
  if (!list.length) return null;
  const sorted = list.slice().sort((x, y) => q.compareTime(x.记录时间, y.记录时间));
  const r = sorted[sorted.length - 1];
  return {
    写于: r.写于 === undefined ? null : r.写于,
    依据日期: Array.isArray(r.依据日期) ? r.依据日期.slice() : [],
    块: r.块 && typeof r.块 === 'object' && !Array.isArray(r.块) ? r.块 : {}
  };
}

// bw plan 的结构化事实（v1.0 §6.1 五块）。窗口 = 最近 7 天（含今天，今天 = 数据截止时间的归属日期；
// 数据目录一条记录都没有时按当前时间算）。门槛：完整日（三餐都有记录）≥ 3 才出事实，否则只回门槛句。
// 每天给：完整（三餐齐）、三条的段（算不出是 null）、每餐蛋白 / 纤维估算与时间、深蓝浅蓝打卡、多样性格数。
function materialFor(all, params, asOf, timeline) {
  const todayD = asOf ? belongDate(asOf) : today();
  const dates = [];
  for (let i = 7; i >= 1; i--) dates.push(addDays(todayD, -(i - 1)));
  const 各日 = dates.map((d) => {
    const day = ledger.buildDay(all, d, params, asOf, timeline);
    const meals = ((day.已摄入 || {}).各餐) || [];
    const 餐次集 = new Set(meals.map((m) => m.餐次));
    const 三条 = (day.面板 || {}).三条 || {};
    const 段 = (条) => (条 && 条.段 !== undefined ? 条.段 : null);
    const 多样性 = (day.面板 || {}).多样性 || null;
    return {
      日期: d,
      完整: MAIN_MEALS.every((m) => 餐次集.has(m)),
      正餐数: meals.filter((m) => MAIN_MEALS.includes(m.餐次)).length,
      三条段: { 能量: 段(三条.能量), 蛋白: 段(三条.蛋白), 纤维: 段(三条.纤维) },
      各餐: meals.map((m) => ({
        时间: m.发生时间,
        餐次: m.餐次,
        说法: m.餐次说法,
        蛋白: m.估算 && m.估算.蛋白 !== undefined ? m.估算.蛋白 : null,
        膳食纤维: m.估算 && m.估算.膳食纤维 !== undefined ? m.估算.膳食纤维 : null,
        估算标注: m.估算标注 === undefined ? null : m.估算标注
      })),
      深蓝浅蓝: q.productsOn(all, d)
        .sort((x, y) => q.compareTime(x.发生时间, y.发生时间))
        .map((p) => ({ 时间: p.发生时间, 产品: p.产品, 份数: p.份数 === undefined ? null : p.份数 })),
      多样性: 多样性
        ? { 有数据: 多样性.有数据 !== false, 绿叶格: 多样性.绿叶 ? 多样性.绿叶.格 : null, 水果格: 多样性.水果 ? 多样性.水果.格 : null, 豆制品格: 多样性.豆制品 ? 多样性.豆制品.格 : null }
        : { 有数据: false, 绿叶格: null, 水果格: null, 豆制品格: null }
    };
  });
  const 完整日 = 各日.filter((d) => d.完整);
  const 过了门槛 = 完整日.length >= 3;
  const out = {
    说明: 'bw plan · 最近 7 天（含今天）的结构化事实，给助手写「明天的调整建议」用：脚本算好全部事实，模型只把事实写成两三句通顺的话，不许加新判断，不读分析框架。写入用 bw plan add（五块：能量 / 蛋白 / 膳食纤维 / 吃得多样吗 / 打卡，一行一个 --参数）。完整 = 早、午、晚三餐都有记录。',
    今天: todayD,
    依据日期: dates.slice(),
    完整日天数: 完整日.length,
    完整日: 完整日.map((d) => d.日期)
  };
  if (!过了门槛) {
    out.门槛未到 = true;
    out.还需要 = 3 - 完整日.length;
    out.门槛说明 = '再记满 ' + (3 - 完整日.length) + ' 天完整的记录就能看了';
    return out;
  }
  // —— 五块的结构化事实（只在门槛到了以后算）——
  const 完整各日 = 完整日;
  // 能量：在范围里 / 超出 / 没吃够 各几天、哪几天（段的口径：减重 / 维持 / 达标 = 在范围里；超出 / 过减重线 = 超出；低 = 没吃够）
  const 在范围里 = [], 超出 = [], 没吃够 = [];
  for (const d of 完整各日) {
    const e = d.三条段.能量;
    if (e === null || e === undefined) continue;
    if (e === '减重' || e === '维持' || e === '达标') 在范围里.push(d.日期);
    else if (e === '超出' || e === '过减重线') 超出.push(d.日期);
    else if (e === '低') 没吃够.push(d.日期);
  }
  // 明天方向按多数情况选：超出的天数最多 → 收一点；没吃够最多 → 多吃些；否则照常。
  // 只给方向事实（一个词），句子由模型写。
  let 明天方向 = '照常';
  const counts = [[超出.length, '收一点'], [没吃够.length, '多吃些']];
  counts.sort((a, b) => b[0] - a[0]);
  if (counts[0][0] > 在范围里.length && counts[0][0] > 0) 明天方向 = counts[0][1];
  // 蛋白 / 纤维：够了几天；缺口最常在哪一餐；完整日一半及以上不够 → 带产品句
  const 蛋白块 = 宏量块(完整各日, '蛋白', '深蓝', '蛋白');
  const 纤维块 = 宏量块(完整各日, '膳食纤维', '浅蓝', '纤维');
  // 多样：绿叶菜、豆制品偏少；水果多的日子提醒分开吃
  const 绿叶格日 = 完整各日.filter((d) => d.多样性.有数据 && typeof d.多样性.绿叶格 === 'number');
  const 豆制品格日 = 完整各日.filter((d) => d.多样性.有数据 && typeof d.多样性.豆制品格 === 'number');
  const 水果多日 = 完整各日.filter((d) => d.多样性.有数据 && typeof d.多样性.水果格 === 'number' && d.多样性.水果格 >= 3).map((d) => d.日期);
  const 多样 = {
    绿叶: { 有数据: 绿叶格日.length > 0, 不到2格的天数: 绿叶格日.filter((d) => d.多样性.绿叶格 < 2).length, 有记录天数: 绿叶格日.length },
    豆制品: { 有数据: 豆制品格日.length > 0, 没吃的天数: 豆制品格日.filter((d) => d.多样性.豆制品格 === 0).length, 有记录天数: 豆制品格日.length },
    水果多的日子: 水果多日
  };
  // 打卡：没记全的日子（最近 7 天里三餐不齐的）
  const 打卡 = { 没记全的日子: 各日.filter((d) => !d.完整).map((d) => d.日期) };
  out.事实 = {
    能量: { 在范围里: { 天数: 在范围里.length, 日期: 在范围里 }, 超出: { 天数: 超出.length, 日期: 超出 }, 没吃够: { 天数: 没吃够.length, 日期: 没吃够 }, 明天方向 },
    蛋白: 蛋白块,
    膳食纤维: 纤维块,
    多样,
    打卡
  };
  return out;
}

// 蛋白 / 纤维两块共同的事实：够了几天（段在「达标 / 超出」）、缺口最常在哪一餐（完整日的各餐里
// 低于该营养素单餐线的餐次统计——线数不进事实，只给「最常在哪一餐」这个结论）、
// 完整日一半及以上不够 → 带产品句（v1.0 §6.1：蛋白带深蓝、纤维带浅蓝）。
function 宏量块(完整各日, 估算键, 产品, 线名) {
  const 达标日 = 完整各日.filter((d) => {
    const s = 线名 === '蛋白' ? d.三条段.蛋白 : d.三条段.纤维;
    return s === '达标' || s === '超出';
  });
  const 缺口日 = 完整各日.filter((d) => {
    const s = 线名 === '蛋白' ? d.三条段.蛋白 : d.三条段.纤维;
    return s === '低';
  });
  // 缺口最常在哪一餐：缺口日里各餐的估算低于当天所有正餐该营养素中位数的那种粗判太绕，
  // 直接数「缺口日里哪一餐的记录最少」不成立——用「缺口日当天各正餐里估算最低的那一餐」统计餐次
  const 餐次计数 = {};
  for (const d of 缺口日) {
    const 正餐 = d.各餐.filter((m) => MAIN_MEALS.includes(m.餐次) && m[估算键] !== null);
    if (!正餐.length) continue;
    const min = Math.min(...正餐.map((m) => m[估算键]));
    const 最低 = 正餐.filter((m) => m[估算键] === min);
    for (const m of 最低) 餐次计数[m.餐次] = (餐次计数[m.餐次] || 0) + 1;
  }
  const 最常 = Object.keys(餐次计数).sort((a, b) => 餐次计数[b] - 餐次计数[a])[0] || null;
  const 带产品句 = 缺口日.length * 2 >= 完整各日.length && 缺口日.length > 0;
  return {
    够了天数: 达标日.length,
    完整日天数: 完整各日.length,
    缺口天数: 缺口日.length,
    缺口日期: 缺口日.map((d) => d.日期),
    缺口最常在哪一餐: 最常,
    带产品句,
    产品
  };
}

module.exports = { ANALYSIS_FILE, MAIN_MEALS, UNIT_WORD_RE, unitWordHits, loadAnalyses, latestAnalysis, materialFor };
