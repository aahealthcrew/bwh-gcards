'use strict';
// 派生文件（派生/ 和 查看记录.html）：只从 data/ 生成，删掉或改坏了都能原样重建。
// 每次全部重新生成（先算好全部内容再落盘，旧的、多余的文件删掉），所以同一个数据目录每次得到的文件完全一样。
// 分期（开发说明 v1.3 第 1 节）：首期只用查看页「按日期浏览照片、记录、产品打卡」这一部分；
// 目标.json、账本/、周报/、摘要/ 和页面里的「周对比」是第二期的内容，代码留着，不删。
// 查看页默认不嵌入周对比。环境变量 BWH_SHOW_WEEK=1 才写入页面并保留那一块。派生/周报仍照旧生成。

const fs = require('fs');
const path = require('path');
const q = require('./query');
const ledger = require('./ledger');
const targets = require('./targets');
const { weekRange } = require('./time');
const { DataError } = require('./datadir');

const MARKER = '/*__BWH_DATA__*/null';

function jsonText(obj) {
  return JSON.stringify(obj, null, 2) + '\n';
}

// 把目录里后缀是 ext、名字不在 keep 里的文件删掉。返回删掉的名字。
function syncDir(dir, keep, ext) {
  const removed = [];
  if (!fs.existsSync(dir)) return removed;
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (!name.endsWith(ext) || keep.includes(name)) continue;
    if (fs.statSync(file).isFile()) {
      fs.unlinkSync(file);
      removed.push(name);
    }
  }
  return removed;
}

function show(v) {
  return v === null || v === undefined ? '暂未覆盖' : String(v);
}

function pickSuggestion(s) {
  return { id: s.id, 范围: s.范围, 缺口: s.缺口 === undefined ? null : s.缺口, 食物建议: s.食物建议 === undefined ? null : s.食物建议, 产品建议: s.产品建议 === undefined ? [] : s.产品建议, 依据: s.依据, 当前状态: s.当前状态 };
}

// 查看页「历史记录」表里的一行：已被更正的（带更正后的编号），或已被撤销的（带撤销记录的编号）
function pickCorrected(r, replacementByOld) {
  const undone = r.当前状态 === '已撤销';
  const item = {
    id: r.id,
    类型: r.类型,
    发生时间: r.发生时间,
    记录时间: r.记录时间,
    当前状态: undone ? '已撤销' : '已更正',
    被更正为: undone ? null : replacementByOld.get(r.id) || null,
    撤销记录: undone ? r.撤销记录 || null : null
  };
  if (r.类型 === '饮食') {
    item.餐次 = r.餐次;
    item.识别 = r.识别;
    item.估算 = r.估算 === undefined ? null : r.估算;
  } else if (r.类型 === '产品服用') {
    item.产品 = r.产品;
    item.份数 = r.份数 === undefined ? null : r.份数;
  } else if (r.类型 === '建议') {
    item.范围 = r.范围;
    item.产品建议 = r.产品建议 === undefined ? [] : r.产品建议;
    item.食物建议 = r.食物建议 === undefined ? null : r.食物建议;
  } else if (r.类型 === '日确认') {
    item.完整 = r.完整;
  }
  return item;
}

// 查看页里嵌进去的全部数据
function pageData(all, params, asOf, problems) {
  const replacementByOld = new Map();
  for (const r of all) {
    if (r && typeof r.更正自 === 'string' && typeof r.id === 'string') {
      replacementByOld.set(r.更正自, r.id);
    }
  }
  // 日期列表 = 有有效记录的日子 + 只剩已更正 / 已撤销记录的日子（后者在查看页上只显示历史记录）
  const ledgerDayList = ledger.ledgerDays(all);
  const daySet = new Set(ledgerDayList);
  const correctedByDay = {};
  const undoneByDay = {};
  for (const r of all) {
    if (!r || (r.当前状态 !== '已更正' && r.当前状态 !== '已撤销')) continue;
    if (r.类型 === '档案' || r.类型 === '补剂' || r.类型 === '建议状态变更' || r.类型 === '撤销') continue;
    const d = r.类型 === '建议' ? r.归属日期 : q.belongDay(r);
    if (!d) continue;
    daySet.add(d);
    const bucket = r.当前状态 === '已撤销' ? undoneByDay : correctedByDay;
    if (!bucket[d]) bucket[d] = [];
    bucket[d].push(pickCorrected(r, replacementByOld));
  }
  const days = [...daySet].sort();
  const page = { 计算基准时间: asOf, 数据问题: (problems || []).length, 档案: null, 日期列表: days, 账本: {}, 建议: {}, 产品服用: {}, 已更正: {}, 已撤销: {}, 周对比: [] };
  const profile = q.currentProfile(all);
  if (profile) page.档案 = { 昵称: profile.昵称 === undefined ? null : profile.昵称, 档案记录: profile.id };
  // 产品算在哪一餐（钟点表，每次算出来，不存）。配置读不出来时留空，页面那一格不显示。
  let calc = null;
  try { calc = targets.loadCalc(path.resolve(__dirname, '../..')); } catch (e) { calc = null; }
  // 周报只按有有效记录的日子来分周；只剩更正记录的日子不单独拉出一周
  const weeks = new Map();
  for (const d of ledgerDayList) weeks.set(weekRange(d).起, weekRange(d));
  for (const d of days) {
    page.账本[d] = ledger.buildDay(all, d, params, asOf);
    page.建议[d] = q.suggestionsOn(all, d).map(pickSuggestion);
    page.产品服用[d] = q.productsOn(all, d).map((p) => ({
      id: p.id, 发生时间: p.发生时间, 产品: p.产品, 份数: p.份数 === undefined ? null : p.份数, 服用方式: p.服用方式 === undefined ? null : p.服用方式,
      算在: calc ? targets.clockSlot(p.发生时间, calc) : null,
      只计入全天: calc ? targets.snackOnly(targets.clockSlot(p.发生时间, calc)) : null
    }));
    page.已更正[d] = correctedByDay[d] || [];
    page.已撤销[d] = undoneByDay[d] || [];
  }
  for (const key of [...weeks.keys()].sort()) {
    page.周对比.push(ledger.buildPeriod(all, '周', weeks.get(key).起, weeks.get(key).止));
  }
  return page;
}

// 某一天的摘要（派生/摘要/日期.md）
function summaryMarkdown(day, suggestions, servings) {
  const lines = [];
  lines.push(`# ${day.日期} 摘要`);
  lines.push('');
  lines.push(`- 数据截止：${day.计算基准时间}`);
  lines.push(`- 完整：${day.完整 === true ? '用户已确认记全' : day.完整 === false ? '用户确认不完整' : '用户还没有确认'}`);
  lines.push(`- 已记录餐数：${day.已摄入.餐数}`);
  lines.push('');
  lines.push('## 各餐（估算）');
  if (!day.已摄入.各餐.length) lines.push('（这一天没有饮食记录）');
  for (const m of day.已摄入.各餐) {
    lines.push(`- ${m.发生时间.slice(11, 16)} ${m.餐次说法 || m.餐次}：${m.识别}`);
    lines.push(`  - 估算：${ledger.NUTRIENTS.map((n) => `${n} ${show((m.估算 || {})[n])}`).join('、')}（${m.估算标注 === undefined ? '' : m.估算标注}）`);
    lines.push(`  - 照片：${(m.照片 || []).length ? m.照片.join('、') : '无'}`);
  }
  lines.push('');
  lines.push('## 已摄入合计（估算，不含产品）');
  lines.push(ledger.NUTRIENTS.map((n) => `${n} ${show(day.已摄入.合计[n])}`).join('、'));
  if (day.能量槽 && day.能量槽.可用 && day.含产品摄入) {
    const got = day.含产品摄入.全天 || {};
    lines.push('');
    lines.push('## 含已拍卡产品（约）');
    lines.push(`能量 ${show(got.能量)}、蛋白 ${show(got.蛋白)}、膳食纤维 ${show(got.膳食纤维)}`);
    if (day.全天判断 && day.全天判断.已做全天判断) lines.push(`全天：能量${day.全天判断.能量}，蛋白${day.全天判断.蛋白}，纤维${day.全天判断.纤维}`);
    else lines.push('还没确认今天记全了，不做全天产品推荐。');
  }
  lines.push('');
  lines.push('## 产品');
  lines.push(`已服用：深蓝 ${day.产品.已服用.深蓝}、浅蓝 ${day.产品.已服用.浅蓝}；已建议：深蓝 ${day.产品.已建议.深蓝}、浅蓝 ${day.产品.已建议.浅蓝}；计划：深蓝 ${day.产品.计划.深蓝}、浅蓝 ${day.产品.计划.浅蓝}`);
  for (const p of servings) lines.push(`- ${p.发生时间.slice(11, 16)} ${p.产品} ${p.份数} 份（${p.服用方式 === '对上建议' ? '对上了当天的建议' : '自行服用'}）`);
  lines.push('');
  lines.push('## 建议');
  if (!suggestions.length) lines.push('（这一天没有建议）');
  for (const s of suggestions) {
    const products = (s.产品建议 || []).map((x) => `${x.产品} ${x.份数} 份`).join('、') || '无';
    lines.push(`- [${s.当前状态}] ${s.范围}：产品 ${products}${s.食物建议 ? `；食物建议：${s.食物建议}` : ''}。依据：${s.依据}`);
  }
  lines.push('');
  lines.push('## 暂未覆盖');
  lines.push(day.暂未覆盖.length ? `参数还是占位，下面几项没有算：${day.暂未覆盖.join('、')}` : '无');
  lines.push('');
  return lines.join('\n');
}

// 首期默认关。只有显式设成 1 才在查看页显示周对比。别的值（包括空）都当关。
function showWeekCompare() {
  return process.env.BWH_SHOW_WEEK === '1';
}

// 关掉时从生成的页面里拿掉周对比那一块。模板源文件不动，代码留着。
function stripWeekBlocks(html) {
  return html
    .replace(/\s*<!--BWH_WEEK_START-->[\s\S]*?<!--BWH_WEEK_END-->/g, '')
    .replace(/\s*\/\*BWH_WEEK_JS_START\*\/[\s\S]*?\/\*BWH_WEEK_JS_END\*\//g, '')
    .replace(/\s*\/\*BWH_WEEK_CALL_START\*\/[\s\S]*?\/\*BWH_WEEK_CALL_END\*\//g, '');
}

// 把数据嵌进模板。< 转义成 <，数据里的文字不会把 script 标签提前关掉。
function renderHtml(template, data, showWeek) {
  const html = showWeek ? template : stripWeekBlocks(template);
  if (!html.includes(MARKER)) throw new DataError('template_broken', 'templates/查看记录.html 里找不到数据槽位', null);
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return html.replace(MARKER, () => json);
}

// 重新生成全部派生文件。info 是 ensureDataDir 的返回值。
function regenerate(info, all, params, template, problems) {
  const asOf = q.asOf(all);
  const page = pageData(all, params, asOf, problems);
  const 派生 = info.派生Dir;
  const written = [];

  fs.writeFileSync(path.join(派生, '目标.json'), jsonText(ledger.buildGoal(all, params)), 'utf8');
  written.push('派生/目标.json');

  const ledgerNames = [];
  const summaryNames = [];
  for (const d of page.日期列表) {
    const l = `${d}.json`;
    const s = `${d}.md`;
    fs.writeFileSync(path.join(派生, '账本', l), jsonText(page.账本[d]), 'utf8');
    fs.writeFileSync(path.join(派生, '摘要', s), summaryMarkdown(page.账本[d], page.建议[d], page.产品服用[d]), 'utf8');
    ledgerNames.push(l);
    summaryNames.push(s);
    written.push(`派生/账本/${l}`, `派生/摘要/${s}`);
  }

  const weekNames = [];
  for (const w of page.周对比) {
    const name = `${w.起}_${w.止}.json`;
    fs.writeFileSync(path.join(派生, '周报', name), jsonText(w), 'utf8');
    weekNames.push(name);
    written.push(`派生/周报/${name}`);
  }

  const showWeek = showWeekCompare();
  const embedded = Object.assign({}, page);
  if (!showWeek) delete embedded.周对比;
  const html = renderHtml(template, embedded, showWeek);
  fs.writeFileSync(path.join(info.dir, '查看记录.html'), html, 'utf8');
  written.push('查看记录.html');

  const removed = [
    ...syncDir(path.join(派生, '账本'), ledgerNames, '.json').map((n) => `派生/账本/${n}`),
    ...syncDir(path.join(派生, '周报'), weekNames, '.json').map((n) => `派生/周报/${n}`),
    ...syncDir(path.join(派生, '摘要'), summaryNames, '.md').map((n) => `派生/摘要/${n}`)
  ];
  return { 写入的文件: written, 删除的旧文件: removed, 日期数: page.日期列表.length, 周数: page.周对比.length, 计算基准时间: asOf };
}

module.exports = { pageData, summaryMarkdown, renderHtml, regenerate, syncDir, pickSuggestion, showWeekCompare };
