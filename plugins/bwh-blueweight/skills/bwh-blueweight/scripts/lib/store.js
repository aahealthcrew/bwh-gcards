// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// data/ 下 JSONL 文件的读写。只追加，从不改写已有的行。
// 写：一行一条记录，UTF-8（无 BOM），换行用 LF。先在内存里校验、拼好整行，再一次追加。
// 读：按 \r?\n 分行（文件被人改成 CRLF 也能读）；最后一行不完整就跳过，并报告出来。

const fs = require('fs');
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

// 追加若干条记录（同一次写入，整段一次写完）
function append(file, records) {
  if (!records.length) return;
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
