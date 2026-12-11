// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// bw 调用日志（《用户数据导出 skill 侧开发说明 v1.0》第 3 节）。
// 位置：当前用户的 日志/调用-YYYY-MM.jsonl；没有当前用户时写根目录的 日志/（不进任何人的导出包）。
// 只追加；命令结束（成功、失败、异常）写一行；写日志出错一律吞掉，绝不影响命令结果。
// 保留最近 6 个月，过期整月文件在下次写日志时删除。validate、查看页、账本都不读它。

const fs = require('fs');
const path = require('path');
const time = require('./time');

const RETENTION_MONTHS = 6;

// 追加一行。logDir 是 日志/ 目录（调用方按当前用户或根目录选好）。任何错误都吞掉。
// 月文件名和保留期 cutoff 跟记录的 开始时间 走（时间只有 nowIso() 一个来源，BWH_NOW 下跟着走），
// 保证一行落进它自己 开始时间 的那个月份文件。
function append(logDir, record) {
  try {
    if (!logDir) return;
    fs.mkdirSync(logDir, { recursive: true });
    let ts = new Date(time.nowIso());
    if (record && typeof record.开始时间 === 'string' && record.开始时间) {
      const d = new Date(record.开始时间);
      if (!isNaN(d.getTime())) ts = d;
    }
    const name = '调用-' + monthKey(ts) + '.jsonl';
    prune(logDir, ts);
    fs.appendFileSync(path.join(logDir, name), JSON.stringify(record) + '\n', { encoding: 'utf8', flag: 'a' });
  } catch (e) {
    // 写日志失败不影响命令：这里什么都不做
  }
}

function monthKey(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1);
}

// 删掉早于「今天往前 6 个月」的整月文件（调用-YYYY-MM.jsonl，名字对不上的不碰）
function prune(logDir, now) {
  const cutoff = new Date(now.getFullYear(), now.getMonth() - RETENTION_MONTHS, 1);
  let names;
  try { names = fs.readdirSync(logDir); } catch (e) { return; }
  for (const name of names) {
    const m = /^调用-(\d{4})-(\d{2})\.jsonl$/.exec(name);
    if (!m) continue;
    const fileMonth = new Date(Number(m[1]), Number(m[2]) - 1, 1);
    if (fileMonth < cutoff) {
      try { fs.unlinkSync(path.join(logDir, name)); } catch (e) { /* 删不掉就留着 */ }
    }
  }
}

module.exports = { append };
