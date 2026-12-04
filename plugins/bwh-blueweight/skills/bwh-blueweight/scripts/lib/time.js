'use strict';
// 时间工具。只用 ISO 8601 文本和时区偏移做运算，不依赖系统时区数据库。
// 约定：时间一律写成 YYYY-MM-DDTHH:mm:ss±HH:MM；日期一律写成 YYYY-MM-DD。
// 某一时刻「归属哪一天」= 这个字符串的前 10 位（按它自带的偏移算当地日期）。

const DT_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(n, w) {
  return String(n).padStart(w, '0');
}

// 某个时刻所在时区的偏移，写成 ±HH:MM
function offsetOf(ms) {
  const m = -new Date(ms).getTimezoneOffset();
  const sign = m < 0 ? '-' : '+';
  return sign + pad(Math.floor(Math.abs(m) / 60), 2) + ':' + pad(Math.abs(m) % 60, 2);
}

function isValidDate(y, m, d) {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

// 把年月日时分秒（按本机当地时钟）写成带偏移的 ISO 文本
function wallToIso(y, mo, d, h, mi, s, off) {
  if (!isValidDate(y, mo, d) || h > 23 || mi > 59 || s > 59) return null;
  let normOff = off;
  if (normOff !== undefined) {
    if (normOff === 'Z') normOff = '+00:00';
    else if (!/^[+-](?:[01]\d|2[0-3]):[0-5]\d$/.test(normOff)) return null;
  }
  const local = new Date(y, mo - 1, d, h, mi, s);
  if (Number.isNaN(local.getTime())) return null;
  return `${y}-${pad(mo, 2)}-${pad(d, 2)}T${pad(h, 2)}:${pad(mi, 2)}:${pad(s, 2)}${normOff || offsetOf(local.getTime())}`;
}

// 解析时间文本。没写偏移的按本机当地时间理解。成功返回规范写法，失败返回 null。
function parseDt(text) {
  if (typeof text !== 'string') return null;
  const m = DT_RE.exec(text.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, off] = m;
  return wallToIso(+y, +mo, +d, +h, +mi, +(s || 0), off);
}

// 校验日期文本，成功原样返回，失败返回 null
function parseDate(text) {
  if (typeof text !== 'string') return null;
  const m = DATE_RE.exec(text.trim());
  if (!m) return null;
  return isValidDate(+m[1], +m[2], +m[3]) ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

// 当前时刻。测试可以用环境变量 BWH_NOW 固定。
function nowIso() {
  if (process.env.BWH_NOW) {
    const fixed = parseDt(process.env.BWH_NOW);
    if (fixed) return fixed;
  }
  const n = new Date();
  return wallToIso(n.getFullYear(), n.getMonth() + 1, n.getDate(), n.getHours(), n.getMinutes(), n.getSeconds());
}

// 某一天零点（本机当地时间）的 ISO 文本
function dayStart(date) {
  const [y, m, d] = date.split('-').map(Number);
  return wallToIso(y, m, d, 0, 0, 0);
}

function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1, 2)}-${pad(t.getUTCDate(), 2)}`;
}

function today() {
  return nowIso().slice(0, 10);
}

// 一周：周一到周日。返回 {起, 止}
function weekRange(date) {
  const [y, m, d] = date.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = 周日
  const start = addDays(date, -((dow + 6) % 7));
  return { 起: start, 止: addDays(start, 6) };
}

// 一个月：返回 {起, 止}。ym 形如 2026-12
function monthRange(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
  if (!m || +m[2] < 1 || +m[2] > 12) return null;
  const t = new Date(Date.UTC(+m[1], +m[2], 0));
  return { 起: `${m[1]}-${m[2]}-01`, 止: `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1, 2)}-${pad(t.getUTCDate(), 2)}` };
}

// 某段时间里的每一天
function eachDay(start, end) {
  const out = [];
  for (let d = start, i = 0; d <= end && i < 4000; i++, d = addDays(d, 1)) out.push(d);
  return out;
}

// 记录编号：类型前缀-年月日-时分秒-4 位随机十六进制
function makeId(prefix, iso) {
  const day = iso.slice(0, 10).replace(/-/g, '');
  const clock = iso.slice(11, 19).replace(/:/g, '');
  return `${prefix}-${day}-${clock}-${require('crypto').randomBytes(2).toString('hex')}`;
}

module.exports = { offsetOf, wallToIso, parseDt, parseDate, nowIso, dayStart, addDays, today, weekRange, monthRange, eachDay, makeId };
