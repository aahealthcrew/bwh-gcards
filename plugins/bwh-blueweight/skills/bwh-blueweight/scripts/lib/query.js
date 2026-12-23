// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 读 data/ 并认定每条记录的当前状态。「已更正」「已撤销」和建议的后续状态都是读取时算出来的，文件里的行从不改。
//   已更正：有新记录的「更正自」指向它。
//   已撤销：有一条还起作用的「撤销」记录的「撤销的记录」指向它（那条撤销记录自己没有被更正，也没有被撤销）。
//   建议的当前状态：按时间取最新一条「建议状态变更」的新状态；没有变更记录就是写入时的状态。

const fs = require('fs');
const path = require('path');
const store = require('./store');
const { DATA_FILES } = require('./datadir');
const { belongDate } = require('./time');

// 按「发生时间在几点」归日的记录类型：饮食、产品服用、体重。0 点到 3 点 59 分发生的算前一天。
// 日界线定在 04:00，数在 time.js。
// 体重按同一条日界线：00:00～03:59 称的归前一天。
// 别的类型照旧按发生时间的日期：日确认、补剂的发生时间是那一天的零点，挪到前一天就错了。
const BY_CLOCK_TYPES = new Set(['饮食', '产品服用', '体重', '运动', '力量测试']);

// 读取时推导出来的两种「不再起作用」的状态：被更正掉了，或者被撤销了
function isLive(r) {
  return Boolean(r) && r.当前状态 !== '已更正' && r.当前状态 !== '已撤销';
}

// 读 data/ 下五个文件。返回 { 文件, records, problems }
// 每条记录带上 _file（在哪个文件里）和 _line（在文件里的行号，从 1 起），只给脚本内部排序用；
// 输出给调用方以前由 compute.js 的 cleanRecord 去掉，不写回文件。
function loadData(dataDir) {
  const 文件 = {};
  const records = [];
  const problems = [];
  for (const f of DATA_FILES) {
    const r = store.readFile(path.join(dataDir, 'data', f));
    文件[f.replace('.jsonl', '')] = r;
    for (const p of r.problems) problems.push({ 文件: f, ...p });
    for (let i = 0; i < r.records.length; i++) records.push(Object.assign({ _file: f, _line: r.lineNumbers[i] }, r.records[i]));
  }
  // data/运动.jsonl 同放运动与力量测试（撤销行也写这里）：不在 DATA_FILES 里，老数据目录没有不算问题，也不预建空文件
  const exPath = path.join(dataDir, 'data', '运动.jsonl');
  if (fs.existsSync(exPath)) {
    const r = store.readFile(exPath);
    文件['运动.jsonl'] = r;
    for (const p of r.problems) problems.push({ 文件: '运动.jsonl', ...p });
    for (let i = 0; i < r.records.length; i++) records.push(Object.assign({ _file: '运动.jsonl', _line: r.lineNumbers[i] }, r.records[i]));
  }
  // data/知识.jsonl 同放知识已学与撤销（0.3.18 知识卡）：同样是可选文件，老数据目录没有不算问题
  const knowPath = path.join(dataDir, 'data', '知识.jsonl');
  if (fs.existsSync(knowPath)) {
    const r = store.readFile(knowPath);
    文件['知识.jsonl'] = r;
    for (const p of r.problems) problems.push({ 文件: '知识.jsonl', ...p });
    for (let i = 0; i < r.records.length; i++) records.push(Object.assign({ _file: '知识.jsonl', _line: r.lineNumbers[i] }, r.records[i]));
  }
  return { 文件, records, problems };
}

function toMs(iso) {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

function compareTime(a, b) {
  return toMs(a) - toMs(b) || (a < b ? -1 : a > b ? 1 : 0);
}

// 给每条记录算出当前状态。输入是 loadData().records，返回新数组（不改原对象）。
// 建议被更正以后，新的那条接上前身的变更记录（更正文字不应该让「已服用」变回「已建议」）。
function withStatus(records) {
  const byId = new Map();
  const successors = new Map();
  const undoRefs = new Map(); // 被哪些「撤销」记录指向：id → [撤销记录]
  for (const r of records) {
    if (!r || typeof r !== 'object') continue;
    if (typeof r.id === 'string') byId.set(r.id, r);
    if (typeof r.更正自 === 'string') {
      if (!successors.has(r.更正自)) successors.set(r.更正自, []);
      successors.get(r.更正自).push(r);
    }
    if (r.类型 === '撤销' && typeof r.撤销的记录 === 'string') {
      if (!undoRefs.has(r.撤销的记录)) undoRefs.set(r.撤销的记录, []);
      undoRefs.get(r.撤销的记录).push(r);
    }
  }
  // 还起作用的撤销记录：自己没有被更正，也没有被撤销。它指向的那条记录就是「已撤销」，附上这条撤销记录的编号
  const liveUndoByTarget = new Map();
  for (const list of undoRefs.values()) {
    for (const u of list) {
      const itselfOff = (typeof u.id === 'string' && successors.has(u.id)) || (typeof u.id === 'string' && undoRefs.has(u.id));
      if (!itselfOff && !liveUndoByTarget.has(u.撤销的记录)) liveUndoByTarget.set(u.撤销的记录, u);
    }
  }
  const changes = new Map();
  for (const r of records) {
    if (!r || typeof r !== 'object') continue;
    if (typeof r.id === 'string' && successors.has(r.id)) continue;
    if (r.类型 === '建议状态变更' && typeof r.建议编号 === 'string') {
      if (!changes.has(r.建议编号)) changes.set(r.建议编号, []);
      changes.get(r.建议编号).push(r);
    }
  }
  for (const list of changes.values()) list.sort((a, b) => compareTime(a.记录时间, b.记录时间));
  return records.map((r) => {
    if (!r || typeof r !== 'object') return r;
    const out = Object.assign({}, r);
    if (typeof r.id === 'string' && successors.has(r.id)) {
      out.当前状态 = '已更正';
      return out;
    }
    if (typeof r.id === 'string' && liveUndoByTarget.has(r.id)) {
      out.当前状态 = '已撤销';
      out.撤销记录 = liveUndoByTarget.get(r.id).id;
      return out;
    }
    if (r.类型 === '建议') {
      const list = [];
      let cur = r;
      for (let guard = 0; cur && guard < 100; guard++) {
        if (changes.has(cur.id)) list.push(...changes.get(cur.id));
        cur = typeof cur.更正自 === 'string' ? byId.get(cur.更正自) : null;
      }
      if (list.length) {
        list.sort((a, b) => compareTime(a.记录时间, b.记录时间));
        const last = list[list.length - 1];
        out.当前状态 = last.新状态;
        out.状态变更时间 = last.记录时间;
        if (last.新状态 === '被替代') out.替代它的建议编号 = last.替代它的建议编号 === undefined ? null : last.替代它的建议编号;
      } else {
        out.当前状态 = r.状态;
      }
      return out;
    }
    out.当前状态 = r.状态;
    return out;
  });
}

// 按 id 找记录；它已经被更正时，顺着更正链走到最新的那条
function currentOf(all, id) {
  let r = findById(all, id);
  for (let guard = 0; r && r.当前状态 === '已更正' && guard < 100; guard++) {
    const next = all.find((x) => x && x.更正自 === r.id && x.当前状态 !== '已更正');
    if (!next) break;
    r = next;
  }
  return r;
}

// 按类型取有效记录（没有被更正掉，也没有被撤销），顺序照文件里的顺序
function effective(all, type) {
  return all.filter((r) => r.类型 === type && isLive(r));
}

function dayOf(r) {
  return typeof r.发生时间 === 'string' ? r.发生时间.slice(0, 10) : '';
}

// 一条记录归属哪一天。BY_CLOCK_TYPES（饮食、产品服用、体重、运动、力量测试）按日界线（凌晨 4 点前算前一天），其余按发生时间的日期。
// 账本、查看页、照片目录、列记录的日期筛选都用它，不用 dayOf。
function belongDay(r) {
  if (BY_CLOCK_TYPES.has(r.类型)) return typeof r.发生时间 === 'string' ? belongDate(r.发生时间) : '';
  return dayOf(r);
}

// 当天有效的一餐记录，按发生时间排；同一时刻按记录时间、编号排
function mealsOn(all, date) {
  return effective(all, '饮食')
    .filter((r) => belongDay(r) === date)
    .sort((x, y) => compareTime(x.发生时间, y.发生时间) || compareTime(x.记录时间, y.记录时间) || (x.id < y.id ? -1 : 1));
}

function productsOn(all, date) {
  return effective(all, '产品服用')
    .filter((r) => belongDay(r) === date)
    .sort((x, y) => compareTime(x.发生时间, y.发生时间) || compareTime(x.记录时间, y.记录时间) || (x.id < y.id ? -1 : 1));
}

// 当天的建议（不含已更正的），带当前状态
function suggestionsOn(all, date) {
  return effective(all, '建议').filter((r) => r.归属日期 === date);
}

// 当天有效的建议：状态是已建议或计划
function activeSuggestionsOn(all, date) {
  return suggestionsOn(all, date).filter((r) => r.当前状态 === '已建议' || r.当前状态 === '计划');
}

// 某一天的「完整」确认：true / false / null（没有确认过）。同一天有几次，取最后一条。
function dayConfirmation(all, date) {
  const list = effective(all, '日确认')
    .filter((r) => dayOf(r) === date)
    .sort((x, y) => compareTime(x.记录时间, y.记录时间) || (x.id < y.id ? -1 : 1));
  return list.length ? list[list.length - 1].完整 === true : null;
}

// 某一天还在服用的补剂
function supplementsOn(all, date) {
  return effective(all, '补剂').filter((r) => typeof r.开始日期 === 'string' && r.开始日期 <= date && (r.停用日期 === null || r.停用日期 === undefined || r.停用日期 > date));
}

// 档案的先后：按记录时间排，同一秒写的再按文件里的行号，取最后一条。
// 编号里带随机数，以前同一秒写两条档案时取哪一条是随机的；现在只看记录时间和行号，结果确定。
// 更正记录占被更正那一条原来的位置（记录时间和行号都用最初那一条的）：读取以更正后的为准，更正早期的档案不会盖掉后来写的。
// 每一项是 { r, time, day }：r 是还起作用的档案记录；time 是它从什么时候起有效；day 是 time 按日界线算的那一天。
function profileTimeline(all) {
  const byId = new Map();
  for (const r of all) if (r && typeof r.id === 'string') byId.set(r.id, r);
  const rootOf = (r) => {
    let cur = r;
    for (let i = 0; i < 100; i++) {
      const prev = typeof cur.更正自 === 'string' ? byId.get(cur.更正自) : null;
      if (!prev) break;
      cur = prev;
    }
    return cur;
  };
  return effective(all, '档案')
    .map((r) => {
      const root = rootOf(r);
      return { r, time: root.记录时间, line: root._line || 0 };
    })
    .sort((x, y) => compareTime(x.time, y.time) || x.line - y.line || (x.r.id < y.r.id ? -1 : x.r.id > y.r.id ? 1 : 0))
    .map((x) => ({ r: x.r, time: x.time, day: belongDate(x.time) }));
}

// 当前档案：按上面的先后排，最后一条
function currentProfile(all) {
  const list = profileTimeline(all);
  return list.length ? list[list.length - 1].r : null;
}

// 某一天有效的档案：改档案后，每一天的账本用那一天当时有效的档案算目标；改档案只影响改的那天及以后。
// 取「起效的那一天」在这一天（含）以前的最后一条。起效的那一天 = 档案写入时刻按日界线算的那一天（凌晨 4 点以前算前一天）。
// 建档以前的日子没有「当时有效的档案」，用最早的那一条（否则补记到建档以前的日子就没有目标）。
// timeline 是 profileTimeline(all) 的结果：一次查很多天时由调用方排一次传进来，不用每一天都重排；不传就自己排。
function profileOn(all, date, timeline) {
  const list = timeline || profileTimeline(all);
  let pick = null;
  for (const item of list) {
    if (item.day <= date) pick = item.r;
  }
  return pick || (list.length ? list[0].r : null);
}

// 有记录的所有日期，升序。已被更正或撤销的记录不算；撤销记录自己也不算
function allDays(all) {
  const s = new Set();
  for (const r of all) {
    if (!isLive(r)) continue;
    if (r.类型 === '建议' || r.类型 === '建议状态变更' || r.类型 === '撤销') continue;
    const d = belongDay(r);
    if (r.类型 !== '档案' && r.类型 !== '补剂' && d) s.add(d);
  }
  return [...s].sort();
}

// 数据截止时间：所有记录里最晚的记录时间。没有记录时为 null。
function asOf(records) {
  let latest = null;
  for (const r of records) {
    if (r && typeof r.记录时间 === 'string' && (latest === null || compareTime(r.记录时间, latest) > 0)) latest = r.记录时间;
  }
  return latest;
}

// 按 id 找一条原始记录
function findById(records, id) {
  return records.find((r) => r && r.id === id) || null;
}

// 数据目录里有没有任何一条记录
function hasRecords(dataDir) {
  for (const f of DATA_FILES) {
    const file = path.join(dataDir, 'data', f);
    if (fs.existsSync(file) && fs.statSync(file).size > 0) return true;
  }
  return false;
}

module.exports = { loadData, withStatus, isLive, effective, currentOf, dayOf, belongDay, mealsOn, productsOn, suggestionsOn, activeSuggestionsOn, dayConfirmation, supplementsOn, currentProfile, profileTimeline, profileOn, allDays, asOf, findById, hasRecords, compareTime };
