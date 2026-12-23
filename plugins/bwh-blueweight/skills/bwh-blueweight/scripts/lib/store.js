// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// data/ 下 JSONL 文件的读写。只追加，从不改写已有的行。
// 写：一行一条记录，UTF-8（无 BOM），换行用 LF。先在内存里校验、拼好整行，再一次追加。
// 读：按 \r?\n 分行（文件被人改成 CRLF 也能读）；最后一行不完整就跳过，并报告出来。

const fs = require('fs');
const crypto = require('crypto');
const { stripBom } = require('./datadir');

// 读一个 JSONL 文件。返回 { records, problems, lines, lineNumbers, bom, exists }
// lineNumbers[i] 是 records[i] 在文件里的行号（从 1 起）：同一秒写下的两条记录要比先后时用（见 query.js 的档案排序）。
function readFile(file) {
  const out = { records: [], problems: [], lines: 0, lineNumbers: [], bom: false, exists: fs.existsSync(file) };
  if (!out.exists) {
    out.problems.push({ 问题: '文件不存在' });
    return out;
  }
  let text = fs.readFileSync(file, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) {
    out.bom = true;
    out.problems.push({ 问题: '文件开头有 BOM（应当是没有 BOM 的 UTF-8）' });
    text = stripBom(text);
  }
  if (text === '') return out;
  const hadFinalNewline = text.endsWith('\n');
  const parts = text.split(/\r?\n/);
  if (hadFinalNewline) parts.pop();
  parts.forEach((line, i) => {
    out.lines = i + 1;
    if (line.trim() === '') {
      out.problems.push({ 行: i + 1, 问题: '空行' });
      return;
    }
    let rec;
    try {
      rec = JSON.parse(line);
    } catch (e) {
      const isLast = i === parts.length - 1 && !hadFinalNewline;
      out.problems.push({ 行: i + 1, 问题: isLast ? '最后一行不完整，已跳过' : '不是合法的 JSON，已跳过' });
      return;
    }
    if (rec === null || typeof rec !== 'object' || Array.isArray(rec)) {
      out.problems.push({ 行: i + 1, 问题: '不是 JSON 对象，已跳过' });
      return;
    }
    out.records.push(rec);
    out.lineNumbers.push(i + 1);
  });
  return out;
}

// —— 写入捕获（给调用日志的「写入id」用）：bw.js 在一次命令开始时 startCapture()，
// 写入命令经本模块 append 的记录 id 全部收进来；结束时不收就清空。不影响读写本身。 ——
let capture = null;

function startCapture() {
  capture = [];
}

function stopCapture() {
  const ids = capture || [];
  capture = null;
  return ids;
}

// —— 记录 id 查重（0.3.18，开发说明 v1.5 修订单 §17）：makeId 的 4 位十六进制随机后缀
// 只有 65,536 个，同一秒批量写入偶发撞 id。落盘前与「目标文件既有 id + 本次命令
// （=本进程）已经写过的 id」比对，撞上就只重掷这 4 位后缀（前缀、日期、钟点不动），
// 从机制上消除同秒撞 id。makeId 本身不改动；文件里的坏行（不是 JSON）不参与查重，
// validate 会另报。非标准形状的 id（测试造的旧行等）不动、不报错。 ——
const ID_SHAPE = /^(.+-\d{8}-\d{6})-([0-9a-f]{4})$/;
const ROLL_ATTEMPTS = 64;
const sessionIds = new Set();

function collectIds(file) {
  const ids = new Set();
  for (const id of sessionIds) ids.add(id);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return ids; // 目标文件还没有：只比本命令已写过的 id
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    try {
      const rec = JSON.parse(line);
      if (rec && typeof rec.id === 'string') ids.add(rec.id);
    } catch (e) { /* 坏行不参与查重 */ }
  }
  return ids;
}

function uniquifyIds(file, records) {
  if (!records.some((r) => r && typeof r.id === 'string')) return;
  const taken = collectIds(file);
  for (const r of records) {
    if (!r || typeof r.id !== 'string') continue;
    const m = ID_SHAPE.exec(r.id);
    if (!m) continue;
    let rolls = 0;
    while (taken.has(r.id)) {
      if (rolls >= ROLL_ATTEMPTS) throw new Error('id 查重：重掷 ' + ROLL_ATTEMPTS + ' 次仍撞上，中止写入（' + r.id + '）');
      r.id = m[1] + '-' + crypto.randomBytes(2).toString('hex');
      rolls += 1;
    }
    taken.add(r.id);
    sessionIds.add(r.id);
  }
}

// 追加若干条记录（同一次写入，整段一次写完）
function append(file, records) {
  if (!records.length) return;
  uniquifyIds(file, records);
  if (capture) {
    for (const r of records) if (r && typeof r.id === 'string') capture.push(r.id);
  }
  let text = records.map((r) => JSON.stringify(r) + '\n').join('');
  if (fs.existsSync(file)) {
    const size = fs.statSync(file).size;
    if (size > 0) {
      const fd = fs.openSync(file, 'r');
      const last = Buffer.alloc(1);
      fs.readSync(fd, last, 0, 1, size - 1);
      fs.closeSync(fd);
      // 上一行没有换行结尾：先补一个换行，免得新记录和它粘在一起
      if (last[0] !== 0x0a) text = '\n' + text;
    }
  }
  fs.appendFileSync(file, text, { encoding: 'utf8', flag: 'a' });
}

module.exports = { readFile, append, startCapture, stopCapture };
