'use strict';
// 命令行参数解析。所有子命令都用简单的 --参数 值（单行命令就能写完，不要求传 JSON 或多行输入）。

const { DataError } = require('./datadir');
const { parseDt, parseDate, nowIso, today } = require('./time');

// 把 argv（不含 node 和脚本路径）拆成 { pos: [...], opts: { k: [v1, v2] } }
function parseArgv(argv) {
  const pos = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--') {
      for (let j = i + 1; j < argv.length; j++) pos.push(argv[j]);
      break;
    }
    if (token.startsWith('--') && token.length > 2) {
      const body = token.slice(2);
      const eq = body.indexOf('=');
      let key;
      let val;
      if (eq >= 0) {
        key = body.slice(0, eq);
        val = body.slice(eq + 1);
      } else {
        key = body;
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          val = next;
          i += 1;
        } else {
          val = true;
        }
      }
      if (!opts[key]) opts[key] = [];
      opts[key].push(val);
    } else if (token === '-h') {
      if (!opts.help) opts.help = [];
      opts.help.push(true);
    } else {
      pos.push(token);
    }
  }
  return { pos, opts };
}

function checkAllowed(opts, allowed) {
  const set = new Set(['data-dir', 'help', ...allowed]);
  for (const k of Object.keys(opts)) {
    if (!set.has(k)) throw new DataError('unknown_option', '不认识这个参数：--' + k, { 参数: k, 允许: [...set] });
  }
}

function has(opts, key) {
  return Array.isArray(opts[key]) && opts[key].length > 0;
}

function one(opts, key) {
  if (!has(opts, key)) return undefined;
  if (opts[key].length > 1) throw new DataError('duplicate_option', '参数 --' + key + ' 只能传一次', { 参数: key });
  const v = opts[key][0];
  if (v === true) throw new DataError('missing_value', '参数 --' + key + ' 后面少了值', { 参数: key });
  return v;
}

function many(opts, key) {
  if (!has(opts, key)) return [];
  return opts[key].map((v) => {
    if (v === true) throw new DataError('missing_value', '参数 --' + key + ' 后面少了值', { 参数: key });
    return v;
  });
}

function flagBool(opts, key, defaultVal) {
  if (!has(opts, key)) return defaultVal;
  if (opts[key].length > 1) throw new DataError('duplicate_option', '参数 --' + key + ' 只能传一次', { 参数: key });
  const v = opts[key][0];
  if (v === true) return true;
  return parseBool(v, '--' + key);
}

function parseBool(raw, label) {
  if (raw === true || raw === false) return raw;
  const s = String(raw).trim().toLowerCase();
  if (s === 'true' || s === '是' || s === '1') return true;
  if (s === 'false' || s === '否' || s === '0') return false;
  throw new DataError('invalid_arg', label + ' 只能是 true / false（或 是 / 否），现在是：' + raw, { 参数: label, 值: raw });
}

function parseNum(raw, label) {
  const s = String(raw).trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) {
    throw new DataError('invalid_arg', label + ' 应当是纯数字（不要带单位），现在是：' + raw, { 参数: label, 值: raw });
  }
  const n = Number(s);
  if (!Number.isFinite(n)) throw new DataError('invalid_arg', label + ' 不是有效数字：' + raw, { 参数: label, 值: raw });
  return n;
}

function parseIntStrict(raw, label) {
  const s = String(raw).trim();
  if (!/^-?\d+$/.test(s)) {
    throw new DataError('invalid_arg', label + ' 应当是整数，现在是：' + raw, { 参数: label, 值: raw });
  }
  return Number(s);
}

// --发生时间 可以写 now（不分大小写），由脚本换成当前时间。
// 负责人 2026-12-06《照片时间与归餐执行指令》第 1 节：「当前时间」由脚本提供，助手不自己运行取时间的命令。
const NOW_WORDS = new Set(['now']);

function parseDtArg(raw, label) {
  const s = String(raw).trim();
  if (NOW_WORDS.has(s.toLowerCase())) return nowIso();
  const dt = parseDt(s);
  if (!dt) throw new DataError('invalid_arg', label + ' 时间格式不对（应为 YYYY-MM-DDTHH:mm:ss±HH:MM，或写 now）：' + raw, { 参数: label, 值: raw });
  return dt;
}

// 日期参数里可以写「今天」，由脚本换成「现在」归属的那一天（日界线是凌晨 4 点，凌晨 0 点到 4 点之间「今天」还是前一天）。
// 负责人 2026-12-06《照片时间与归餐执行指令》第 1 节：当前时间由脚本提供，助手不自己运行取时间的命令。
const TODAY_WORDS = new Set(['今天', 'today', 'now']);

function parseDateArg(raw, label) {
  const text = String(raw).trim();
  if (TODAY_WORDS.has(text.toLowerCase())) return today();
  const d = parseDate(text);
  if (!d) throw new DataError('invalid_arg', label + ' 日期格式不对（应为 YYYY-MM-DD，或写 今天）：' + raw, { 参数: label, 值: raw });
  return d;
}

// 拆成两段：名称:值（兼容中文冒号）
function parsePair(raw, label) {
  const s = String(raw);
  const idx = s.search(/[:：]/);
  if (idx <= 0 || idx === s.length - 1) {
    throw new DataError('invalid_arg', label + ' 应当写成「名称:数值」，现在是：' + raw, { 参数: label, 值: raw });
  }
  return [s.slice(0, idx).trim(), s.slice(idx + 1).trim()];
}

// 拆成三段：名称:每份含量:单位（兼容中文冒号）
function parseTriple(raw, label) {
  const parts = String(raw).split(/[:：]/);
  if (parts.length !== 3 || !parts[0].trim() || !parts[1].trim() || !parts[2].trim()) {
    throw new DataError('invalid_arg', label + ' 应当写成「名称:每份含量:单位」，现在是：' + raw, { 参数: label, 值: raw });
  }
  return [parts[0].trim(), parseNum(parts[1], label + '.每份含量'), parts[2].trim()];
}

// 选出单值参数，没传就报错
function reqStr(opts, key) {
  const v = one(opts, key);
  if (v === undefined || String(v).trim() === '') throw new DataError('missing_arg', '缺少必填参数 --' + key, { 参数: key });
  return v;
}

function reqNum(opts, key) {
  return parseNum(reqStr(opts, key), '--' + key);
}

function reqInt(opts, key) {
  return parseIntStrict(reqStr(opts, key), '--' + key);
}

function reqBool(opts, key) {
  return parseBool(reqStr(opts, key), '--' + key);
}

function reqDate(opts, key) {
  return parseDateArg(reqStr(opts, key), '--' + key);
}

module.exports = { parseArgv, checkAllowed, has, one, many, flagBool, parseBool, parseNum, parseIntStrict, parseDtArg, parseDateArg, parsePair, parseTriple, reqStr, reqNum, reqInt, reqBool, reqDate };
