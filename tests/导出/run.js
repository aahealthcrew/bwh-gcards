'use strict';
// 导出与调用日志测试。《用户数据导出 skill 侧开发说明 v1.0》§6 点名的测试 + 0.3.8 后修复处的回归：
//   日志三态与字段（含 输出字节）、日志目录不可写、删掉 日志/ 不影响 validate/账本/面板、保留 6 个月清理；
//   时间范围（默认 6 个月 / 只给起 / 只给止 / 都给 / 起晚于止 / 档案全量）、更正链补带、坏行全带；
//   manifest sha256 与逐字节、照片按目录日期切、包内路径脱敏（假家目录）、FAKE_API_KEY 搜不到、
//   导出前后 data/ 逐字节不变、validate.json 校验的是被导出的用户。
// 运行：node tests/导出/run.js。测试里的数都是假数，没有健康含义。

const assert = require('assert');
const zlib = require('zlib');
const crypto = require('crypto');
const h = require('../helpers');
const fs = h.fs;
const path = h.path;

const NOW = h.NOW;
const D1 = '2026-12-01';
const D2 = '2026-12-02';
const OLD = '2026-05-20'; // 默认 6 个月范围之外的日期

function go(args, envExtra) {
  const r = h.runBw(args, envExtra);
  assert.strictEqual(r.status, 0, `应当成功，却退出 ${r.status}: ${r.stdout}${r.stderr}`);
  assert.strictEqual(r.json.ok, true, `ok 应当为 true: ${r.stdout}`);
  return r.json.data;
}
function no(args, code, envExtra) {
  const r = h.runBw(args, envExtra);
  assert.notStrictEqual(r.status, 0, `应当失败，却返回退出码 0: ${r.stdout}`);
  assert.strictEqual(r.json.ok, false, `ok 应当为 false: ${r.stdout}`);
  if (code) assert.strictEqual(r.json.error.code, code, `错误码应当是 ${code}，实际是 ${r.json.error.code} (${r.json.error.message})`);
  return r.json.error;
}
function run(args, envExtra) {
  return h.runBw(args, envExtra);
}

function reg(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, '用户.json'), 'utf8'));
}
function udir(dir, code) {
  const e = (reg(dir).用户 || []).find((u) => u.短码 === code);
  assert.ok(e, '注册表里应当有这位用户：' + code);
  return path.join(dir, ...e.目录.split('/'));
}
function currentUdir(dir) {
  return udir(dir, reg(dir).当前);
}
function codeOf(dir, nick) {
  const hit = go(['user', 'list', '--data-dir', dir]).用户.find((u) => u.昵称 === nick);
  assert.ok(hit, '名单里应当有：' + nick);
  return hit.短码;
}

function profileArgs(dir, nick) {
  return ['profile', 'set', '--data-dir', dir, '--昵称', nick, '--性别', '未填', '--出生年份', '2000',
    '--身高', '10', '--当前体重', '5', '--腰围', '4', '--运动习惯', '示例', '--过敏-乳', 'false',
    '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '4', '--期望时间', '示例'];
}
function mealArgs(dir, meal, name, when, extra) {
  return ['meal', 'add', '--data-dir', dir, '--餐次', meal, '--识别', name,
    '--能量', '2', '--蛋白', '1', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '1',
    '--来源', '文字', '--自检-触发第二次', 'false', '--份量状态', '完整', '--发生时间', when, '--时间来源', '用户说明', ...(extra || [])];
}

// —— 最小 zip 读取器（按本地文件头顺序扫描 + inflateRawSync），与 tests/多用户/run.js 同一份 ——
function readZip(buf) {
  const out = {};
  let off = 0;
  while (off + 30 <= buf.length) {
    if (buf.readUInt32LE(off) !== 0x04034b50) break;
    const compSize = buf.readUInt32LE(off + 18);
    const nameLen = buf.readUInt16LE(off + 26);
    const extraLen = buf.readUInt16LE(off + 28);
    const name = buf.slice(off + 30, off + 30 + nameLen).toString('utf8');
    const start = off + 30 + nameLen + extraLen;
    out[name] = zlib.inflateRawSync(buf.slice(start, start + compSize));
    off = start + compSize;
  }
  return out;
}

// 读一个 日志/ 目录里的全部调用日志行（解析成对象）
function readLogRecords(logDir) {
  const names = fs.readdirSync(logDir).filter((n) => /^调用-\d{4}-\d{2}\.jsonl$/.test(n)).sort();
  const out = [];
  for (const n of names) {
    for (const line of fs.readFileSync(path.join(logDir, n), 'utf8').split('\n')) {
      if (line) out.push(JSON.parse(line));
    }
  }
  return out;
}

// 包里所有非图片文本拼在一起（脱敏 / 泄漏检查用）
function packageText(zip) {
  return Object.keys(zip).filter((n) => !/\.(jpg|jpeg|png|webp|gif)$/i.test(n))
    .map((n) => zip[n].toString('utf8')).join('');
}

// 默认时间范围（和 export.js 同一算法）：止 = 今天，起 = 6 个月前的同一天
function expectedDefaultRange() {
  // R1 §3.4：导出的默认范围跟 BWH_NOW／当前时间一致，不再用真实时钟
  const pad = (n) => String(n).padStart(2, '0');
  const today = NOW.slice(0, 10);
  const d = new Date(today + 'T00:00:00');
  d.setMonth(d.getMonth() - 6);
  return { 起: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()), 止: today };
}

const t = h.suite('BlueWeight 导出与调用日志测试（导出说明 §6 + 修复回归）');
const test = t.test;

// ---------- 日志（说明 §3 / §6.1） ----------

test('日志三态：成功、参数错误、崩溃各写一行；字段齐全；输出字节 = 该命令 stdout 的字节数', (root) => {
  const dir = path.join(root, '数据');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));

  const args1 = mealArgs(dir, '午餐', '甲的午餐', D1 + 'T12:00:00+08:00');
  const r1 = run(args1);
  assert.strictEqual(r1.status, 0);
  let lines = readLogRecords(path.join(currentUdir(dir), '日志'));
  assert.ok(lines.length >= 2, 'profile set 和 meal add 各写了一行');
  const okLine = lines[lines.length - 1];
  assert.strictEqual(okLine.子命令, 'meal add');
  assert.strictEqual(okLine.结果, 'ok');
  assert.match(okLine.id, /^CALL-\d{8}-\d{6}-[0-9a-f]{4}$/);
  assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(okLine.开始时间), '开始时间是带时区偏移的 ISO 时间');
  assert.strictEqual(typeof okLine.耗时ms, 'number');
  assert.strictEqual(okLine.子命令, 'meal add');
  assert.deepStrictEqual(okLine.参数, [...args1, '--详细'], '参数 = bw.js 之后的原始参数数组（测试经 runBw 统一注入 --详细，0.3.13 起默认精简输出）');
  assert.deepStrictEqual(okLine.附带文件, []);
  assert.strictEqual(okLine.写入id.length, 1);
  assert.strictEqual(okLine.输出字节, Buffer.byteLength(r1.stdout, 'utf8'), '输出字节 = stdout 字节数');
  assert.ok(typeof okLine.插件版本 === 'string' && okLine.插件版本 !== '' && okLine.插件版本 !== '未知', '插件版本记了（' + okLine.插件版本 + '）');
  assert.strictEqual(okLine.数据格式版本, '1.0');
  assert.strictEqual(okLine.错误, undefined);

  // 参数错误：缺 --自检-触发第二次 → schema_invalid
  const badArgs = ['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '第二餐',
    '--能量', '2', '--蛋白', '1', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '1',
    '--来源', '文字', '--发生时间', D2 + 'T12:00:00+08:00', '--时间来源', '用户说明'];
  const r2 = run(badArgs);
  assert.notStrictEqual(r2.status, 0);
  lines = readLogRecords(path.join(currentUdir(dir), '日志'));
  const errLine = lines[lines.length - 1];
  assert.strictEqual(errLine.子命令, 'meal add');
  assert.strictEqual(errLine.结果, 'error');
  assert.strictEqual(errLine.错误.code, 'schema_invalid');
  assert.ok(errLine.错误.message, '错误带 message');
  assert.deepStrictEqual(errLine.参数, [...badArgs, '--详细'], '失败的原始参数照记（这是判断模型是否照规则调用的关键）');
  assert.deepStrictEqual(errLine.写入id, []);

  // 崩溃：用户文件夹里有一个叫「导出」的文件（本该是目录），写入包时 mkdir 抛异常
  const ud = currentUdir(dir);
  fs.writeFileSync(path.join(ud, '导出'), '占位：本该是目录');
  const r3 = run(['export', '--data-dir', dir]);
  assert.strictEqual(r3.status, 2, '崩溃退出码 2');
  lines = readLogRecords(path.join(ud, '日志'));
  const crashLine = lines[lines.length - 1];
  assert.strictEqual(crashLine.结果, 'crash');
  assert.strictEqual(crashLine.错误.code, 'internal_error');
  assert.ok(crashLine.错误.异常, 'crash 记异常名');
  assert.ok(Array.isArray(crashLine.错误.堆栈前10行) && crashLine.错误.堆栈前10行.length >= 1 && crashLine.错误.堆栈前10行.length <= 10, 'crash 记堆栈前 10 行');
  assert.strictEqual(crashLine.输出字节, Buffer.byteLength(r3.stdout, 'utf8'), '崩溃那次的输出字节也记');
  fs.unlinkSync(path.join(ud, '导出'));
});

test('日志目录不可写（日志/ 是一个同名文件）：命令照常成功、数据照常写入、不把文件顶掉', (root) => {
  const dir = path.join(root, '数据');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  const ud = currentUdir(dir);
  h.rmStable(path.join(ud, '日志')); // 写命令已经建了 日志/，先挪走再换成同名文件（个别机器删除被挂起，rmStable 保证让出路径）
  fs.writeFileSync(path.join(ud, '日志'), '占位：本该是目录');
  const d = go(mealArgs(dir, '午餐', '甲的午餐', D1 + 'T12:00:00+08:00'));
  assert.ok(d.记录.id, '命令照常成功');
  assert.strictEqual(fs.statSync(path.join(ud, '日志')).isFile(), true, '日志/ 还是那个文件');
  const txt = fs.readFileSync(path.join(ud, 'data', '饮食.jsonl'), 'utf8');
  assert.ok(txt.includes(d.记录.id), '数据照常写入');
});

test('删掉 日志/ 以后：validate、当日账本、面板重建的结果都不变', (root) => {
  const dir = path.join(root, '数据');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  go(mealArgs(dir, '午餐', '甲的午餐', D1 + 'T12:00:00+08:00'));
  go(mealArgs(dir, '晚餐', '甲的晚餐', D2 + 'T18:00:00+08:00'));
  const ud = currentUdir(dir);

  const v1 = go(['validate', '--data-dir', dir]);
  const l1 = go(['ledger', '--data-dir', dir, '--日期', D2]);
  go(['view', '--data-dir', dir]);
  const tree1 = h.readTree(path.join(ud, '派生'));

  h.rmStable(path.join(ud, '日志'));

  const v2 = go(['validate', '--data-dir', dir]);
  const l2 = go(['ledger', '--data-dir', dir, '--日期', D2]);
  go(['view', '--data-dir', dir]);
  const tree2 = h.readTree(path.join(ud, '派生'));
  assert.deepStrictEqual(v2, v1, 'validate 结果不变');
  assert.deepStrictEqual(l2, l1, '当日账本结果不变');
  assert.deepStrictEqual(tree2, tree1, '面板派生文件逐字一致');
});

test('调用日志保留最近 6 个月：过期整月文件在下次写日志时删除，近月的留着', (root) => {
  const dir = path.join(root, '数据');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  const ud = currentUdir(dir);
  const logDir = path.join(ud, '日志');
  fs.mkdirSync(logDir, { recursive: true });
  const now = new Date();
  const month = (off) => {
    const d = new Date(now.getFullYear(), now.getMonth() - off, 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  };
  fs.writeFileSync(path.join(logDir, '调用-' + month(8) + '.jsonl'), '{"旧":1}\n', 'utf8');
  fs.writeFileSync(path.join(logDir, '调用-' + month(1) + '.jsonl'), '{"近":2}\n', 'utf8');
  fs.writeFileSync(path.join(logDir, '别的名字.jsonl'), '不该被碰\n', 'utf8');
  go(mealArgs(dir, '午餐', '甲的午餐', D1 + 'T12:00:00+08:00'));
  assert.strictEqual(fs.existsSync(path.join(logDir, '调用-' + month(8) + '.jsonl')), false, '过期整月文件删了');
  assert.strictEqual(fs.existsSync(path.join(logDir, '调用-' + month(1) + '.jsonl')), true, '近月的还在');
  assert.strictEqual(fs.existsSync(path.join(logDir, '别的名字.jsonl')), true, '名字对不上的文件不碰');
  assert.ok(fs.readdirSync(logDir).some((n) => /^调用-\d{4}-\d{2}\.jsonl$/.test(n) && fs.readFileSync(path.join(logDir, n), 'utf8').includes('meal add')), '本次的日志写进当月文件');
});

// ---------- 时间范围与切分（说明 §4.2 / §6.2） ----------

test('时间范围：默认最近 6 个月；只给起 / 只给止 / 都给；--起 晚于 --止 拒绝；窗口里没有记录时档案仍全量', (root) => {
  const dir = path.join(root, '数据');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  go(mealArgs(dir, '午餐', '五月的午餐', OLD + 'T12:00:00+08:00'));
  go(mealArgs(dir, '午餐', '七月的午餐', '2026-07-10T12:00:00+08:00'));
  go(mealArgs(dir, '晚餐', '十二月的晚餐', D1 + 'T18:00:00+08:00'));
  const ud = currentUdir(dir);
  const dietHas = (zip, name) => zip['1-记录/data/饮食.jsonl'] && zip['1-记录/data/饮食.jsonl'].toString('utf8').includes(name);
  const def = expectedDefaultRange();

  const e0 = go(['export', '--data-dir', dir]);
  assert.deepStrictEqual(e0.范围, { 请求起: def.起, 请求止: def.止, 是否用户指定: false, 实际最早: '2026-07-10', 实际最晚: D1 });
  let zip = readZip(fs.readFileSync(e0.包));
  assert.strictEqual(dietHas(zip, '十二月的晚餐'), true);
  assert.strictEqual(dietHas(zip, '五月的午餐'), false, '默认范围外的记录不进包');

  const e1 = go(['export', '--data-dir', dir, '--起', '2026-05-01']);
  assert.strictEqual(e1.范围.是否用户指定, true);
  zip = readZip(fs.readFileSync(e1.包));
  assert.strictEqual(dietHas(zip, '五月的午餐'), true, '只给起：补上早的');
  assert.strictEqual(dietHas(zip, '七月的午餐'), true);
  assert.strictEqual(dietHas(zip, '十二月的晚餐'), true);

  // 只给止：起 = 止 6 个月前的同一天（保持 6 个月窗口）→ [2026-05-30, 2026-11-30]
  const e2 = go(['export', '--data-dir', dir, '--止', '2026-11-30']);
  assert.deepStrictEqual(e2.范围, { 请求起: '2026-05-30', 请求止: '2026-11-30', 是否用户指定: true, 实际最早: '2026-07-10', 实际最晚: '2026-07-10' });
  zip = readZip(fs.readFileSync(e2.包));
  assert.strictEqual(dietHas(zip, '七月的午餐'), true, '窗口里的记录进包');
  assert.strictEqual(dietHas(zip, '五月的午餐'), false, '起（止 − 6 个月）之前的记录不进包');
  assert.strictEqual(dietHas(zip, '十二月的晚餐'), false, '止之后的记录不进包');

  const e3 = go(['export', '--data-dir', dir, '--起', '2026-05-01', '--止', '2026-05-31']);
  assert.deepStrictEqual(e3.范围, { 请求起: '2026-05-01', 请求止: '2026-05-31', 是否用户指定: true, 实际最早: OLD, 实际最晚: OLD });
  zip = readZip(fs.readFileSync(e3.包));
  assert.strictEqual(dietHas(zip, '五月的午餐'), true);
  assert.strictEqual(dietHas(zip, '十二月的晚餐'), false);

  no(['export', '--data-dir', dir, '--起', D1, '--止', '2026-01-01'], 'invalid_arg');

  // 窗口里没有任何记录：档案仍全量，饮食文件不出现，实际最早/最晚为 null
  const e4 = go(['export', '--data-dir', dir, '--起', '2026-11-01', '--止', '2026-11-30']);
  zip = readZip(fs.readFileSync(e4.包));
  const names4 = Object.keys(zip);
  assert.strictEqual(names4.some((n) => n.startsWith('1-记录/data/饮食.jsonl')), false, '范围内没有饮食记录就不带这个文件');
  assert.strictEqual(zip['1-记录/data/档案.jsonl'].toString('utf8'), fs.readFileSync(path.join(ud, 'data', '档案.jsonl'), 'utf8'), '档案全量，逐字节一致');
  assert.strictEqual(JSON.parse(zip['manifest.json'].toString('utf8')).范围.实际最早, null);
});

test('更正链补带：范围内的更正把范围外指向的原记录带上（manifest 补带 列出）；坏行全部带上并单独计数', (root) => {
  const dir = path.join(root, '数据');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  const m = go(mealArgs(dir, '午餐', '五月的旧午餐', OLD + 'T12:00:00+08:00'));
  go(['correct', '--data-dir', dir, '--id', m.记录.id, '--能量', '9', '--识别', '改后的午餐',
    '--发生时间', D1 + 'T12:00:00+08:00', '--时间来源', '用户说明']);
  const ud = currentUdir(dir);
  const dietPath = path.join(ud, 'data', '饮食.jsonl');
  fs.appendFileSync(dietPath, '这不是JSON\n', 'utf8');
  fs.appendFileSync(dietPath, JSON.stringify({ id: 'BAD-1', 类型: '无' }) + '\n', 'utf8');

  const e = go(['export', '--data-dir', dir]);
  const zip = readZip(fs.readFileSync(e.包));
  const dietText = zip['1-记录/data/饮食.jsonl'].toString('utf8');
  assert.ok(dietText.includes('五月的旧午餐'), '范围外的原记录补带进包');
  assert.ok(dietText.includes('改后的午餐'), '范围内的更正记录在包里');
  assert.ok(dietText.includes('这不是JSON'), '非 JSON 的坏行原样带上');
  assert.ok(dietText.includes('BAD-1'), '判断不了日期的 JSON 行带上');
  assert.strictEqual(e.记录.坏行数, 2, '坏行在 manifest 单独计数');
  assert.ok(e.记录.补带 >= 1, '补带计数');
  const manifest = JSON.parse(zip['manifest.json'].toString('utf8'));
  assert.ok(manifest.补带.some((x) => x.文件 === '饮食.jsonl' && x.补带id === m.记录.id && x.原因 === '更正链'), 'manifest 补带列出原记录 id 和原因');
});

// ---------- manifest 与逐字节（§6.3） ----------

test('manifest sha256 与包内实际一致；范围内的记录行与原文件逐字节一致', (root) => {
  const dir = path.join(root, '数据');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  go(mealArgs(dir, '午餐', '甲的午餐', D1 + 'T12:00:00+08:00'));
  go(mealArgs(dir, '晚餐', '甲的晚餐', D2 + 'T18:00:00+08:00'));
  const ud = currentUdir(dir);

  const e = go(['export', '--data-dir', dir]);
  const buf = fs.readFileSync(e.包);
  const zip = readZip(buf);
  const manifest = JSON.parse(zip['manifest.json'].toString('utf8'));
  for (const layerName of Object.keys(manifest.层)) {
    const layer = manifest.层[layerName];
    if (!layer.有 || !layer.文件) continue;
    for (const f of layer.文件) {
      const actual = zip[f.路径];
      assert.ok(actual, 'manifest 列了但包里没有：' + f.路径);
      assert.strictEqual(crypto.createHash('sha256').update(actual).digest('hex'), f.sha256, 'sha256 一致：' + f.路径);
      assert.strictEqual(actual.length, f.字节, '字节数一致：' + f.路径);
    }
  }
  // 所有记录都在范围内：包里的 data 文件与原文件逐字节一致
  assert.strictEqual(zip['1-记录/data/饮食.jsonl'].toString('utf8'), fs.readFileSync(path.join(ud, 'data', '饮食.jsonl'), 'utf8'));
  assert.strictEqual(zip['1-记录/data/档案.jsonl'].toString('utf8'), fs.readFileSync(path.join(ud, 'data', '档案.jsonl'), 'utf8'));
});

test('--照片 按照片目录日期切：范围外的日期目录不进包', (root) => {
  const dir = path.join(root, '数据');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  const imgOld = path.join(root, '旧饭.jpg');
  const imgNew = path.join(root, '新饭.jpg');
  fs.writeFileSync(imgOld, h.makeJpeg('2026:05:20 12:00:00', 'old-photo'));
  fs.writeFileSync(imgNew, h.makeJpeg('2026:12:01 12:00:00', 'new-photo'));
  go(mealArgs(dir, '午餐', '五月的午餐', OLD + 'T12:00:00+08:00', ['--照片', imgOld, '--照片类别', '午餐']));
  go(mealArgs(dir, '晚餐', '十二月的晚餐', D1 + 'T18:00:00+08:00', ['--照片', imgNew, '--照片类别', '晚餐']));

  const e = go(['export', '--data-dir', dir, '--照片']);
  const zip = readZip(fs.readFileSync(e.包));
  const photoNames = Object.keys(zip).filter((n) => n.startsWith('4-照片/'));
  assert.strictEqual(photoNames.length, 1, '只带范围内的一张');
  assert.ok(photoNames[0].includes(D1), '带的是范围内日期目录下的：' + photoNames[0]);
  assert.ok(!photoNames[0].includes(OLD), '范围外的照片不进包');
  const manifest = JSON.parse(zip['manifest.json'].toString('utf8'));
  assert.strictEqual(manifest.层['4-照片'].张数, 1);
  // 默认不带照片
  const e2 = go(['export', '--data-dir', dir]);
  const names2 = Object.keys(readZip(fs.readFileSync(e2.包)));
  assert.strictEqual(names2.some((n) => n.startsWith('4-照片/')), false);
  assert.strictEqual(JSON.parse(readZip(fs.readFileSync(e2.包))['manifest.json'].toString('utf8')).层['4-照片'].有, false);
});

// ---------- 脱敏与环境层（§3.3 / §4.5 / §6.5） ----------

test('包内本机路径脱敏：调用日志的 参数、validate.json 的数据目录、附带文件的路径都换成 ~（用假家目录验证）', (root) => {
  const fakeHome = path.join(root, 'FakeHome');
  fs.mkdirSync(fakeHome, { recursive: true });
  const dir = path.join(fakeHome, '数据');
  const env = { USERPROFILE: fakeHome }; // 子进程里 os.homedir() = 假家目录
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲'], env);
  go(profileArgs(dir, '甲'), env);
  const img = path.join(fakeHome, '饭.jpg');
  fs.writeFileSync(img, h.makeJpeg('2026:12:01 12:00:00', 'sanitize'));
  go(mealArgs(dir, '午餐', '甲的午餐', D1 + 'T12:00:00+08:00', ['--照片', img, '--照片类别', '午餐']), env);

  const e = go(['export', '--data-dir', dir], env);
  const zip = readZip(fs.readFileSync(e.包));
  const text = packageText(zip);
  assert.ok(!text.includes('FakeHome'), '假家目录的绝对路径不得出现在包里任何地方');

  const validate = JSON.parse(zip['2-调用日志/validate.json'].toString('utf8'));
  assert.ok(String(validate.数据目录).indexOf('~') === 0, 'validate.json 的数据目录脱敏：' + validate.数据目录);

  // 包里的调用日志行（不是磁盘上的：磁盘日志保留原始路径，打包时才脱敏）
  const pkgLogText = Object.keys(zip).filter((n) => /^2-调用日志\/调用-/.test(n))
    .map((n) => zip[n].toString('utf8')).join('');
  const pkgMeal = pkgLogText.split('\n').filter((x) => x).map((x) => JSON.parse(x)).find((x) => x.子命令 === 'meal add');
  assert.ok(pkgMeal, '包里有 meal add 的日志');
  assert.ok(!JSON.stringify(pkgMeal.参数).includes('FakeHome'), '包内参数里的绝对路径已脱敏');
  assert.ok(pkgMeal.参数.some((x) => typeof x === 'string' && x.indexOf('~') === 0), '参数里有 ~ 开头的路径');
  assert.strictEqual(pkgMeal.附带文件[0].路径, '~' + path.sep + '饭.jpg', '附带文件的路径脱敏');
});

test('环境层白名单：白名单外的环境变量不进包（设了 FAKE_API_KEY 包里搜不到），白名单内的照记', (root) => {
  const dir = path.join(root, '数据');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  const env = { FAKE_API_KEY: 'fake-value-7f3a9c-not-a-secret', TERM_PROGRAM: 'bwh-test' };
  const e = go(['export', '--data-dir', dir], env);
  const zip = readZip(fs.readFileSync(e.包));
  const envJson = JSON.parse(zip['3-环境/环境.json'].toString('utf8'));
  assert.strictEqual(envJson.环境变量.TERM_PROGRAM, 'bwh-test', '白名单内的环境变量照记');
  assert.ok(!('FAKE_API_KEY' in envJson.环境变量), '白名单外的环境变量不进包');
  assert.ok(!packageText(zip).includes('fake-value-7f3a9c-not-a-secret'), '整个包里搜不到白名单外的值');
});

// ---------- 只读保证与 validate.json 归属（§4.6 / §6.6 + 回归） ----------

test('导出前后 data/ 逐字节不变（默认导出和 --照片 各跑一次）', (root) => {
  const dir = path.join(root, '数据');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  const img = path.join(root, '饭.jpg');
  fs.writeFileSync(img, h.makeJpeg('2026:12:01 12:00:00', 'readonly'));
  go(mealArgs(dir, '午餐', '甲的午餐', D1 + 'T12:00:00+08:00', ['--照片', img, '--照片类别', '午餐']));
  const before = h.readTree(path.join(currentUdir(dir), 'data'));
  go(['export', '--data-dir', dir]);
  go(['export', '--data-dir', dir, '--照片']);
  assert.deepStrictEqual(h.readTree(path.join(currentUdir(dir), 'data')), before, 'data/ 逐字节不变');
});

test('validate.json 校验的是被导出的用户：--用户 乙 时包里是乙的数据；没有当前用户时也一样（回归）', (root) => {
  const dir = path.join(root, '数据');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  go(mealArgs(dir, '午餐', '甲的午餐', D1 + 'T12:00:00+08:00'));
  go(['user', 'new', '--data-dir', dir, '--昵称', '乙']);
  go(profileArgs(dir, '乙'));
  go(mealArgs(dir, '晚餐', '乙的晚餐', D2 + 'T18:00:00+08:00'));
  const codeA = codeOf(dir, '甲');
  const codeB = codeOf(dir, '乙');
  const udirB = udir(dir, codeB);
  go(['user', 'use', '--data-dir', dir, '--用户', '甲']);

  const e1 = go(['export', '--data-dir', dir, '--用户', '乙']);
  const zip1 = readZip(fs.readFileSync(e1.包));
  const v1 = JSON.parse(zip1['2-调用日志/validate.json'].toString('utf8'));
  assert.strictEqual(v1.用户.短码, codeB, 'validate.json 校验的是乙');
  assert.ok(!zip1['2-调用日志/validate.json'].toString('utf8').includes(codeA), 'validate.json 里没有甲的短码');
  assert.ok(fs.readFileSync(path.join(udirB, 'data', '饮食.jsonl'), 'utf8').includes('乙的晚餐'), '乙的数据在（核对校验对象确实存在）');

  // 没有当前用户（当前的被删了）时点名导乙，validate.json 依然是乙的
  const p = go(['user', 'delete', '--data-dir', dir, '--用户', '甲']);
  go(['user', 'delete', '--data-dir', dir, '--用户', '甲', '--确认码', p.确认码, '--昵称确认', '甲']);
  const e2 = go(['export', '--data-dir', dir, '--用户', '乙']);
  const v2 = JSON.parse(readZip(fs.readFileSync(e2.包))['2-调用日志/validate.json'].toString('utf8'));
  assert.strictEqual(v2.用户.短码, codeB, '没有当前用户时 validate.json 还是乙的');
});

// ---------- 文字守卫 ----------

test('文字守卫：SKILL.md 不再有「要分享等以后的导出功能」的旧话，指向 bw export 与用户管理.md', () => {
  const skill = h.readSkill('SKILL.md');
  assert.ok(!skill.includes('等以后的导出功能'), '旧话删掉了');
  assert.ok(skill.includes('要分享数据用导出'), '新话在');
  assert.ok(skill.includes('`bw export`，见 `project/用户管理.md`'), '指向导出命令和细则');
});

t.done();
