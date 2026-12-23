// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// bw export：匿名导出包（《用户数据导出 skill 侧开发说明 v1.0》第 4 节）。
// 只读 data/；包写进该用户文件夹的 导出/。四层：1-记录 2-调用日志 3-环境 4-照片（只有 --照片）。
// 只用 Node 自带模块；zip 写入器自己写（deflateRawSync + 自己的 CRC32，中文文件名打 UTF-8 标志位）。
// 包里不出现：用户.json、其他人的任何东西、联系方式；本机路径里的用户主目录一律换成 ~。

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { DataError, DATA_FILES } = require('./datadir');
const { nowIso } = require('./time');
const users = require('./users');
const store = require('./store');
const q = require('./query');
const analysis = require('./analysis');
const a = require('./args');

const PACKAGE_VERSION = '1.0';
const ENV_ALLOW = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'TERM_PROGRAM', 'CLAUDE_CODE_VERSION'];

// ———— zip 写入器（最小实现） ————
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

// files: [{ name: '1-记录/data/饮食.jsonl', data: Buffer }]；name 是 UTF-8、正斜杠。
// now 传入导出时刻（跟 BWH_NOW／当前时间一致，R1 §3.4），zip 条目里的时间戳用它；不传用当前时钟。
// 返回整个 zip 的 Buffer。
function writeZip(files, now) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const comp = zlib.deflateRawSync(f.data);
    const crc = crc32(f.data);
    const { time, date } = dosDateTime(now || new Date());
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4); // 解压所需最低版本
    head.writeUInt16LE(0x0800, 6); // 标志位 11：文件名是 UTF-8
    head.writeUInt16LE(8, 8); // 压缩方法 deflate
    head.writeUInt16LE(time, 10);
    head.writeUInt16LE(date, 12);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(comp.length, 18);
    head.writeUInt32LE(f.data.length, 22);
    head.writeUInt16LE(nameBuf.length, 26);
    head.writeUInt16LE(0, 28); // extra 长度
    chunks.push(head, nameBuf, comp);
    central.push({ nameBuf, crc, compSize: comp.length, size: f.data.length, time, date, offset });
    offset += head.length + nameBuf.length + comp.length;
  }
  const cdStart = offset;
  for (const c of central) {
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(0x0800, 8);
    head.writeUInt16LE(8, 10);
    head.writeUInt16LE(c.time, 12);
    head.writeUInt16LE(c.date, 14);
    head.writeUInt32LE(c.crc, 16);
    head.writeUInt32LE(c.compSize, 20);
    head.writeUInt32LE(c.size, 24);
    head.writeUInt16LE(c.nameBuf.length, 28);
    for (let i = 0; i < 16; i++) head.writeUInt8(0, 30 + i); // extra/comment/磁盘/内部属性(10 字节)+外部属性(4 字节) 全 0
    head.writeUInt32LE(c.offset, 42);
    chunks.push(head, c.nameBuf);
    offset += head.length + c.nameBuf.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length, 8);
  end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(offset - cdStart, 12);
  end.writeUInt32LE(cdStart, 16);
  chunks.push(end);
  return Buffer.concat(chunks);
}

// ———— 工具 ————
function desensitize(p) {
  const home = os.homedir();
  if (p === home) return '~';
  if (p.startsWith(home + path.sep)) return '~' + p.slice(home.length);
  return p;
}

// 字符串里的本机路径脱敏：主目录（反斜杠、正斜杠两种写法）一律换成 ~。
// 规范 §3.3：包里所有本机路径都要换。调用日志的「参数」是原始 argv，可能带着绝对路径；
// validate.json 里有数据目录。这两处都在打包时在这里洗一遍。
// data/ 记录层不洗：逐字节照抄，记录里本来就只存相对路径。
function desensitizeStr(s) {
  const home = os.homedir();
  let out = s;
  if (home && home.length > 3) {
    out = out.split(home).join('~');
    const fwd = home.replace(/\\/g, '/');
    if (fwd !== home) out = out.split(fwd).join('~');
  }
  return out;
}

function sanitizeDeep(v) {
  if (typeof v === 'string') return desensitizeStr(v);
  if (Array.isArray(v)) return v.map(sanitizeDeep);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) o[k] = sanitizeDeep(v[k]);
    return o;
  }
  return v;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function pad(n, w) {
  return String(n).padStart(w || 2, '0');
}

function fmtDay(d) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function stamp(d) {
  return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
}

function rand4() {
  return crypto.randomBytes(2).toString('hex');
}

function pluginVersion() {
  try {
    const res = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', '..', '.claude-plugin', 'plugin.json'), 'utf8'));
    return typeof res.version === 'string' ? res.version : '未知';
  } catch (e) {
    return '未知';
  }
}

// 6 个月前的同一天
function defaultStart(todayStr) {
  const d = new Date(todayStr + 'T00:00:00');
  d.setMonth(d.getMonth() - 6);
  return fmtDay(d);
}

// ———— 记录层挑行 ————
// 按原始文本逐行挑（规范 4.2「原始行逐字节照抄，只是挑行」）：
// 不先 parse 再重新序列化——运行时写进去的行两种做法等价，手改过的行只有原始行才能照抄。
// 档案.jsonl 全量；其余按记录日期落在范围内；
// 解析不了的行（不是 JSON、或判断不了日期）全部带上，manifest 单独计数；
// 更正（更正自）/撤销（撤销的记录）指向的范围外原记录补带，列在 manifest 的 补带 里。
function sliceDataFile(userDir, file, range) {
  const empty = { text: '', bytes: 0, 条数: 0, 最早: null, 最晚: null, 坏行数: 0, 补带: [] };
  let text = null;
  try {
    text = fs.readFileSync(path.join(userDir, 'data', file), 'utf8');
  } catch (e) {
    return empty;
  }
  const lines = text.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const isProfile = file === '档案.jsonl';
  const isAnalysis = file === analysis.ANALYSIS_FILE;
  const kept = [];
  const ids = new Set(); // 带进包里的行（含坏行、档案行）的 id
  const rawById = new Map(); // 本文件里所有能解析出行 id 的原始行——补带要从这里取范围外的原记录
  const extras = [];
  let inRangeCount = 0;
  let badLines = 0;
  let 最早 = null;
  let 最晚 = null;
  for (const line of lines) {
    let r = null;
    try { r = JSON.parse(line); } catch (e) { r = null; }
    if (r && typeof r.id === 'string') rawById.set(r.id, line); // 所有能解析的行都登记（范围外的也要能被补带取到）
    if (isProfile) {
      kept.push(line);
      if (r && typeof r.id === 'string') ids.add(r.id);
      inRangeCount += 1;
      continue;
    }
    let day = null;
    if (r) {
      try { day = isAnalysis ? String(r.写于 || '').slice(0, 10) : recordDay(r); } catch (e) { day = null; }
    }
    if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      kept.push(line); // 解析不了 / 判断不了日期：全部带上
      badLines += 1;
      if (r && typeof r.id === 'string') ids.add(r.id);
      continue;
    }
    if (day >= range.起 && day <= range.止) {
      kept.push(line);
      inRangeCount += 1;
      if (r && typeof r.id === 'string') ids.add(r.id);
      if (最早 === null || day < 最早) 最早 = day;
      if (最晚 === null || day > 最晚) 最晚 = day;
    }
  }
  // 更正链 / 撤销链补带：范围内（带上的）记录指向的记录不在包里时，把原记录那一行也带上
  for (const line of kept) {
    let r = null;
    try { r = JSON.parse(line); } catch (e) { continue; }
    const ref = typeof r.更正自 === 'string' ? r.更正自 : typeof r.撤销的记录 === 'string' ? r.撤销的记录 : null;
    if (!ref || ids.has(ref)) continue;
    const raw = rawById.get(ref);
    if (!raw) continue;
    kept.push(raw);
    ids.add(ref);
    extras.push({ 文件: file, 补带id: ref, 原因: typeof r.更正自 === 'string' ? '更正链' : '撤销链' });
  }
  const out = kept.length ? kept.join('\n') + '\n' : '';
  return { text: out, bytes: Buffer.byteLength(out, 'utf8'), 条数: inRangeCount, 最早, 最晚, 坏行数: badLines, 补带: extras };
}

function recordDay(r) {
  if (typeof r.归属日期 === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.归属日期)) return r.归属日期;
  if (typeof r.发生时间 === 'string' && r.发生时间) {
    const d = new Date(r.发生时间);
    return isNaN(d.getTime()) ? null : fmtDay(d);
  }
  return null;
}

// ———— 主命令 ————
function exportCmd(ctx, opts) {
  a.checkAllowed(opts, ['用户', '起', '止', '照片', 'agent', '模型', '说明']);

  if (!ctx.registry) throw users.noCurrentUserError(ctx);
  // 导谁：--用户 点名（昵称或短码）不改当前用户；默认当前用户
  let target = null;
  if (a.has(opts, '用户')) {
    const name = a.reqStr(opts, '用户');
    const rows = users.summaries(ctx.rootDir, ctx.registry);
    target = users.findUser(rows, name);
    if (!target) {
      throw new DataError('user_not_found', '本机没有叫「' + name + '」的用户', { 名单: rows.map((r) => r.昵称 || r.短码) });
    }
  } else {
    if (!ctx.dataDir) throw users.noCurrentUserError(ctx);
    const rows = users.summaries(ctx.rootDir, ctx.registry);
    target = rows.find((r) => r.短码 === ctx.userCode) || null;
    if (!target) throw users.noCurrentUserError(ctx);
  }
  const entry = (ctx.registry.用户 || []).find((u) => u.短码 === target.短码) || null;
  if (!entry) throw users.noCurrentUserError(ctx);
  const userDir = users.userDirOf(ctx.rootDir, entry);
  if (!fs.existsSync(userDir)) {
    throw new DataError('data_dir_not_found', '这位用户的数据文件夹不存在：' + desensitize(userDir), null);
  }

  // 时间范围：用户指定按用户的；只给一个时另一个按同一规则补（起 = 止 6 个月前的同一天，保持「6 个月窗口」）；
  // 都不给就最近 6 个月。导出时刻、默认的「止」、文件名和包里的时间都跟 BWH_NOW／当前时间一致（R1 §3.4）
  const 指定 = a.has(opts, '起') || a.has(opts, '止');
  const nowAt = new Date(nowIso());
  const todayStr = fmtDay(nowAt);
  const 止 = a.has(opts, '止') ? a.parseDateArg(a.one(opts, '止'), '--止') : todayStr;
  const 起 = a.has(opts, '起') ? a.parseDateArg(a.one(opts, '起'), '--起') : defaultStart(止);
  if (起 > 止) throw new DataError('invalid_arg', '--起 不能晚于 --止', { 起, 止 });
  const range = { 起, 止 };
  const 带照片 = a.flagBool(opts, '照片', false);

  const files = []; // zip 内容
  const manifest = { 包格式版本: PACKAGE_VERSION, 导出id: 'EXP-' + stamp(nowAt) + '-' + rand4(), 用户键: target.用户键 === undefined ? null : target.用户键, 导出时间: users.localIso(nowAt), 范围: { 请求起: 起, 请求止: 止, 是否用户指定: 指定, 实际最早: null, 实际最晚: null }, 层: {}, 补带: [], 坏行数: 0 };
  let actualMin = null;
  let actualMax = null;
  const bump = (d) => {
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    if (actualMin === null || d < actualMin) actualMin = d;
    if (actualMax === null || d > actualMax) actualMax = d;
  };

  // —— 1-记录 ——
  const layer1 = [];
  const counts = {};
  for (const f of DATA_FILES) {
    const sliced = sliceDataFile(userDir, f, range);
    counts[f] = sliced.条数;
    manifest.坏行数 += sliced.坏行数;
    manifest.补带.push(...sliced.补带);
    bump(sliced.最早);
    bump(sliced.最晚);
    if (sliced.bytes > 0) {
      files.push({ name: '1-记录/data/' + f, data: Buffer.from(sliced.text, 'utf8') });
      layer1.push({ 路径: '1-记录/data/' + f, 条数: sliced.条数 + sliced.补带.length, 字节: sliced.bytes, sha256: sha256(Buffer.from(sliced.text, 'utf8')) });
    }
  }
  // 运动.jsonl（运动与力量测试，可选文件不进 DATA_FILES）：存在才按范围切，老目录无此文件时导出包内容不变
  const exFile = '运动.jsonl';
  if (fs.existsSync(path.join(userDir, 'data', exFile))) {
    const sliced = sliceDataFile(userDir, exFile, range);
    manifest.坏行数 += sliced.坏行数;
    manifest.补带.push(...sliced.补带);
    bump(sliced.最早);
    bump(sliced.最晚);
    if (sliced.bytes > 0) {
      files.push({ name: '1-记录/data/' + exFile, data: Buffer.from(sliced.text, 'utf8') });
      layer1.push({ 路径: '1-记录/data/' + exFile, 条数: sliced.条数 + sliced.补带.length, 字节: sliced.bytes, sha256: sha256(Buffer.from(sliced.text, 'utf8')) });
    }
  }
  // 知识.jsonl（知识已学与撤销，0.3.18 知识卡，可选文件不进 DATA_FILES）：同运动.jsonl 先例
  const knowFile = '知识.jsonl';
  if (fs.existsSync(path.join(userDir, 'data', knowFile))) {
    const sliced = sliceDataFile(userDir, knowFile, range);
    manifest.坏行数 += sliced.坏行数;
    manifest.补带.push(...sliced.补带);
    bump(sliced.最早);
    bump(sliced.最晚);
    if (sliced.bytes > 0) {
      files.push({ name: '1-记录/data/' + knowFile, data: Buffer.from(sliced.text, 'utf8') });
      layer1.push({ 路径: '1-记录/data/' + knowFile, 条数: sliced.条数 + sliced.补带.length, 字节: sliced.bytes, sha256: sha256(Buffer.from(sliced.text, 'utf8')) });
    }
  }
  // 分析.jsonl（「明天怎么调整」，不在 DATA_FILES 里）：按 写于 切
  try {
    const sliced = sliceDataFile(userDir, analysis.ANALYSIS_FILE, range);
    bump(sliced.最早);
    bump(sliced.最晚);
    if (sliced.bytes > 0) {
      files.push({ name: '1-记录/data/' + analysis.ANALYSIS_FILE, data: Buffer.from(sliced.text, 'utf8') });
      layer1.push({ 路径: '1-记录/data/' + analysis.ANALYSIS_FILE, 条数: sliced.条数, 字节: sliced.bytes, sha256: sha256(Buffer.from(sliced.text, 'utf8')) });
    }
  } catch (e) { /* 文件不在就算了 */ }
  // data/VERSION
  try {
    const v = fs.readFileSync(path.join(userDir, 'VERSION'));
    files.push({ name: '1-记录/VERSION', data: v });
    layer1.push({ 路径: '1-记录/VERSION', 条数: null, 字节: v.length, sha256: sha256(v) });
  } catch (e) { /* 不在就算了 */ }
  // 派生/*.json（快照，体积小）：全带
  const derivedDir = path.join(userDir, '派生');
  (function walkDerived(dir, rel) {
    let names;
    try { names = fs.readdirSync(dir); } catch (e) { return; }
    for (const name of names) {
      const f = path.join(dir, name);
      const st = fs.statSync(f);
      if (st.isDirectory()) {
        walkDerived(f, rel ? rel + '/' + name : name);
      } else if (name.endsWith('.json')) {
        const data = fs.readFileSync(f);
        const zipName = rel ? '1-记录/派生/' + rel + '/' + name : '1-记录/派生/' + name;
        files.push({ name: zipName, data });
        layer1.push({ 路径: zipName, 条数: null, 字节: data.length, sha256: sha256(data) });
      }
    }
  })(derivedDir, '');
  manifest.层['1-记录'] = { 有: true, 文件: layer1, 说明: '档案全量；其余按记录日期落在范围内的原始行逐字节照抄；坏行全带（见 坏行数）；更正/撤销链指向范围外的原记录已补带（见 补带）。' };

  // —— 2-调用日志 ——
  const layer2 = [];
  let logCount = 0;
  let logErrors = 0;
  const logDir = path.join(userDir, '日志');
  try {
    for (const name of fs.readdirSync(logDir)) {
      const m = /^调用-(\d{4})-(\d{2})\.jsonl$/.exec(name);
      if (!m) continue;
      const month = m[1] + '-' + m[2];
      if (month < 起.slice(0, 7) || month > 止.slice(0, 7)) continue;
      const kept = [];
      const res = store.readFile(path.join(logDir, name));
      for (const r of res.records) {
        let day = null;
        try { day = String(r.开始时间 || '').slice(0, 10); } catch (e) { day = null; }
        if (day && (day < 起 || day > 止)) continue;
        kept.push(JSON.stringify(sanitizeDeep(r)) + '\n'); // 打包前把本机路径洗成 ~（规范 §3.3；参数是原始 argv，可能带绝对路径）
        logCount += 1;
        if (r.结果 === 'error' || r.结果 === 'crash') logErrors += 1;
      }
      const text = kept.join('');
      if (text) {
        files.push({ name: '2-调用日志/' + name, data: Buffer.from(text, 'utf8') });
        layer2.push({ 路径: '2-调用日志/' + name, 条数: kept.length, 字节: Buffer.byteLength(text, 'utf8'), sha256: sha256(Buffer.from(text, 'utf8')) });
      }
    }
  } catch (e) { /* 日志目录不在就算了 */ }
  // validate.json：导出时对「被导出的这位用户」的全量数据跑一次 bw validate。
  // --用户 点名导别人时临时把 ctx.dataDir 指到目标用户文件夹，跑完还原（validateCmd 只用 ctx.dataDir 和共享的 schema）
  try {
    const compute = require('./compute');
    let vres;
    const savedDataDir = ctx.dataDir;
    ctx.dataDir = userDir;
    try {
      vres = compute.validateCmd(ctx, {});
    } catch (e) {
      vres = e && e.details ? e.details : { 通过: false, 说明: String(e && e.message ? e.message : e) };
    } finally {
      ctx.dataDir = savedDataDir;
    }
    if (vres && typeof vres === 'object') {
      // validateCmd 的「用户」取的是当前用户（ctx.user）、目录取的是 ctx.dataDir；
      // 点名导别人时这两处都要落回被导出的这位，包里的校验报告才和包里的数据一致
      vres.用户 = { 短码: target.短码, 昵称: target.昵称 };
      vres.用户目录 = userDir;
    }
    const data = Buffer.from(JSON.stringify(sanitizeDeep(vres), null, 2) + '\n', 'utf8'); // 结果里的数据目录也要脱敏
    files.push({ name: '2-调用日志/validate.json', data });
    layer2.push({ 路径: '2-调用日志/validate.json', 条数: null, 字节: data.length, sha256: sha256(data) });
  } catch (e) { /* validate 跑不出来不挡导出 */ }
  manifest.层['2-调用日志'] = { 有: true, 文件: layer2, 说明: '0.3.8 之前的调用没有日志；这里只有这版开始的记录。validate.json 是导出时对全量数据跑一次 bw validate 的结果。' };

  // —— 3-环境 ——
  const env = collectEnv(ctx, opts);
  const envData = Buffer.from(JSON.stringify(env, null, 2) + '\n', 'utf8');
  files.push({ name: '3-环境/环境.json', data: envData });
  manifest.层['3-环境'] = { 有: true, 文件: [{ 路径: '3-环境/环境.json', 条数: null, 字节: envData.length, sha256: sha256(envData) }] };

  // —— 4-照片（可选） ——
  let photoCount = 0;
  let photoBytes = 0;
  if (带照片) {
    const layer4 = [];
    const photoRoot = path.join(userDir, '照片');
    (function walkPhotos(dir, rel) {
      let names;
      try { names = fs.readdirSync(dir); } catch (e) { return; }
      for (const name of names) {
        const f = path.join(dir, name);
        const st = fs.statSync(f);
        if (st.isDirectory()) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(name) && (name < 起 || name > 止)) continue; // 按照片目录日期切
          walkPhotos(f, rel ? rel + '/' + name : name);
        } else if (st.isFile()) {
          const data = fs.readFileSync(f);
          const zipName = '4-照片' + (rel ? '/' + rel : '') + '/' + name;
          files.push({ name: zipName, data });
          layer4.push({ 路径: zipName, 条数: null, 字节: data.length, sha256: sha256(data) });
          photoCount += 1;
          photoBytes += data.length;
          bump(rel.split('/').filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x))[0] || null);
        }
      }
    })(photoRoot, '');
    manifest.层['4-照片'] = { 有: true, 文件: layer4, 张数: photoCount };
  } else {
    manifest.层['4-照片'] = { 有: false, 说明: '没带照片（导出时没加 --照片）。' };
  }

  manifest.范围.实际最早 = actualMin;
  manifest.范围.实际最晚 = actualMax;

  // README.txt（人读）
  const readme = [
    'BWH BlueWeight 数据导出包',
    '',
    '导出时间：' + manifest.导出时间,
    '导出id：' + manifest.导出id,
    '时间范围：' + 起 + ' ～ ' + 止 + (指定 ? '（用户指定）' : '（默认最近 6 个月）'),
    '实际覆盖：' + (actualMin || '（范围内没有记录）') + (actualMax && actualMax !== actualMin ? ' ～ ' + actualMax : ''),
    '',
    '包里有什么：',
    '1-记录/　你的档案（全量）和范围内的全部记录、派生快照。原始行逐字节照抄。',
    '2-调用日志/　bw 命令的调用记录（0.3.8 之前的调用没有日志），validate.json 是导出时全量校验的结果。',
    '3-环境/　插件版本、系统和运行环境，不含本机用户名（主目录已换成 ~）。',
    带照片 ? '4-照片/　你选了一并导出的照片。' : '4-照片/　没有带照片。',
    '',
    '把这个文件发给我们就行。',
    ''
  ].join('\n');
  files.push({ name: 'README.txt', data: Buffer.from(readme, 'utf8') });

  const manifestData = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  files.push({ name: 'manifest.json', data: manifestData });

  // 写包
  const zip = writeZip(files, nowAt);
  const outDir = path.join(userDir, '导出');
  fs.mkdirSync(outDir, { recursive: true });
  const outName = 'BWH导出_' + stamp(nowAt) + '_' + rand4() + '.zip';
  const outPath = path.join(outDir, outName);
  const tmp = outPath + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, zip);
  fs.renameSync(tmp, outPath);

  // 摘要（助手照着说，不自己数）
  const 记录合计 = Object.values(counts).reduce((x, y) => x + y, 0);
  return {
    包: outPath,
    包字节: zip.length,
    导出id: manifest.导出id,
    用户键: manifest.用户键,
    用户: { 短码: target.短码, 昵称: target.昵称 },
    范围: manifest.范围,
    记录: { 各文件条数: counts, 合计: 记录合计, 坏行数: manifest.坏行数, 补带: manifest.补带.length },
    调用日志: { 条数: logCount, 出错条数: logErrors, 说明: '0.3.8 之前的调用没有日志' },
    照片: 带照片 ? { 带了: true, 张数: photoCount, 字节: photoBytes } : { 带了: false },
    环境: { 插件版本: env.插件版本, agent: env.agent, 模型: env.模型 },
    提醒: zip.length > 20 * 1024 * 1024 ? '包比较大，有些邮箱或聊天工具可能发不出去。' : null
  };
}

// 记录层实际覆盖的日期范围（只看非档案文件的范围内行）
function recordCountDayRange(file, userDir, range) {
  try {
    const res = store.readFile(path.join(userDir, 'data', file));
    let min = null;
    for (const r of res.records) {
      const d = recordDay(r);
      if (d && d >= range.起 && d <= range.止) {
        if (min === null || d < min) min = d;
      }
    }
    return min;
  } catch (e) {
    return null;
  }
}

// 第三层：环境。只采白名单环境变量；agent/模型由助手自报；路径脱敏成 ~。
function collectEnv(ctx, opts) {
  const envVars = {};
  for (const k of ENV_ALLOW) {
    if (process.env[k] !== undefined) envVars[k] = process.env[k];
  }
  let allowRules = null;
  try {
    const compute = require('./compute');
    allowRules = compute.allowRuleStatus(ctx.skillDir);
  } catch (e) { allowRules = null; }
  return {
    插件版本: pluginVersion(),
    数据格式版本: require('./datadir').DATA_VERSION,
    包格式版本: PACKAGE_VERSION,
    node: process.version,
    平台: process.platform,
    系统版本: require('os').release(),
    架构: process.arch,
    时区: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
    语言: Intl.DateTimeFormat().resolvedOptions().locale || null,
    环境变量: envVars,
    允许规则已配: allowRules,
    数据目录来源: ctx.dataDirSource || null,
    agent: a.has(opts, 'agent') ? { 名称: a.one(opts, 'agent'), 来源: '自报' } : { 名称: null, 来源: '自报' },
    模型: a.has(opts, '模型') ? { 名称: a.one(opts, '模型'), 来源: '自报' } : { 名称: null, 来源: '自报' },
    说明: opts && a.has(opts, '说明') ? a.one(opts, '说明') : null,
    路径脱敏: '包内本机路径一律把用户主目录换成 ~'
  };
}

module.exports = { exportCmd, writeZip };
