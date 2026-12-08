'use strict';
// 「明天怎么调整」的分析（批次 09d，负责人 2026-12-08《体重页近7天记录页与素材_修订指令_09d》第 3 节）。
// 分工照指令 §3.3：脚本给材料（bw plan，只读，只有材料不下结论）；助手按固定框架（references/近7天分析框架.md）
// 写六块文字，用 bw plan add 落盘（写入前脚本逐行查数值单位词）；页面只显示最近一条，不自己算。
// 材料只从 data/ 算（今天 = 数据截止时间的归属日期），同一个数据目录每次得到的材料完全一样。
// data/分析.jsonl 不在 DATA_FILES 里（datadir.js）：老数据目录没有这个文件不算问题，读取时文件不在就当没有；
// 好处是老目录不会多出「文件不存在」的数据问题，asOf 也不受分析记录影响。

const fs = require('fs');
const path = require('path');
const q = require('./query');
const ledger = require('./ledger');
const { belongDate, addDays, today } = require('./time');

// 分析记录放在 data/ 下的这个文件里（schema.json 记录.分析.文件）
const ANALYSIS_FILE = '分析.jsonl';

// 正餐：早餐、午餐、晚餐（targets.js 的钟点表把一天分成六段，加餐、睡前不算餐数）。
// 「早午餐」这类正餐说法在数据里落在三值之一（--餐次 只有这三个正餐枚举值），按存储的餐次算，不用再认说法。
const MAIN_MEALS = ['早餐', '午餐', '晚餐'];

// 数值单位词（09d 指令 §7 测试 7）：分析文字里不该出现克数、千卡；天数、日期、份数可以写。
// 简单的子串检查：命中任何一个词就算。写「克数」「毫克」这类带「克」的词也算命中——框架要求不写克，指都不该提。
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
// 形状照指令 §3.3：{ 写于, 依据日期, 块 }；块里的行原样带色标，页面拆开画。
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

// bw plan 的逐日材料（只给材料，不下结论）。六天 = 前 6 天，不含今天（今天 = 数据截止时间的归属日期）。
// 每天给：是否够两餐（完整日 = 至少两次正餐打卡，加餐、深蓝浅蓝不算）、正餐数、三条的段（09c 段名，
// 算不出是 null）、每餐的蛋白 / 膳食纤维估算与时间、深蓝浅蓝打卡的时间和份数、多样性格数。
function materialFor(all, params, asOf, timeline) {
  // 数据目录里一条记录都没有时 asOf 是 null（bw plan add 允许先写一条只有「打卡」块的分析），
  // 这时今天按当前时间算；有记录时一律按数据截止时间，同一个数据目录每次一样。
  const todayD = asOf ? belongDate(asOf) : today();
  const dates = [];
  for (let i = 6; i >= 1; i--) dates.push(addDays(todayD, -i));
  const 各日 = dates.map((d) => {
    const day = ledger.buildDay(all, d, params, asOf, timeline);
    const meals = ((day.已摄入 || {}).各餐) || [];
    const 正餐数 = meals.filter((m) => MAIN_MEALS.includes(m.餐次)).length;
    const 三条 = (day.面板 || {}).三条 || {};
    const 段 = (条) => (条 && 条.段 !== undefined ? 条.段 : null);
    const 多样性 = (day.面板 || {}).多样性 || null;
    return {
      日期: d,
      够两餐: 正餐数 >= 2,
      正餐数,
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
  return {
    说明: 'bw plan · 前 6 天（不含今天）的逐日材料，给助手按固定框架（references/近7天分析框架.md）写「明天怎么调整」用。只有材料，不下结论；完整日 = 至少两次正餐打卡（早餐、午餐、晚餐），加餐和深蓝浅蓝不算。写入用 bw plan add，六块一行一个 --参数，可重复。',
    今天: todayD,
    依据日期: dates.slice(),
    各日
  };
}

module.exports = { ANALYSIS_FILE, MAIN_MEALS, UNIT_WORD_RE, unitWordHits, loadAnalyses, latestAnalysis, materialFor };
