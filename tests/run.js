#!/usr/bin/env node
'use strict';
// 测试用假数，没有健康含义。
// BWH BlueWeight 第 2 步（数据层）测试。只用 Node 自带模块，数据一律写在系统临时目录里，测完删掉，不碰真实的数据目录。

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const SKILL_DIR = path.join(REPO_ROOT, 'plugins', 'bwh-blueweight', 'skills', 'bwh-blueweight');
const BW = path.join(SKILL_DIR, 'scripts', 'bw.js');

let passed = 0;
let failed = 0;
const failures = [];

function runBw(args, envExtra) {
  const env = Object.assign({}, process.env, { BWH_NOW: '2026-12-04T10:00:00+08:00' }, envExtra || {});
  delete env.BWH_DATA_DIR;
  if (envExtra && envExtra.BWH_DATA_DIR) env.BWH_DATA_DIR = envExtra.BWH_DATA_DIR;
  const r = spawnSync(process.execPath, [BW, ...args], { encoding: 'utf8', env });
  let json = null;
  try {
    json = JSON.parse((r.stdout || '').trim());
  } catch (e) {
    throw new Error(`命令输出不是合法 JSON（退出码 ${r.status}）:\nstdout=${r.stdout}\nstderr=${r.stderr}`);
  }
  return { status: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

function ok(args, envExtra) {
  const r = runBw(args, envExtra);
  assert.strictEqual(r.status, 0, `应当成功，却退出 ${r.status}: ${r.stdout}`);
  assert.strictEqual(r.json.ok, true, `ok 应当为 true: ${r.stdout}`);
  return r.json.data;
}

function fail(args, expectedCode, envExtra) {
  const r = runBw(args, envExtra);
  assert.notStrictEqual(r.status, 0, `应当失败，却返回退出码 0: ${r.stdout}`);
  assert.strictEqual(r.json.ok, false, `ok 应当为 false: ${r.stdout}`);
  if (expectedCode) {
    assert.strictEqual(r.json.error.code, expectedCode, `错误码应当是 ${expectedCode}，实际是 ${r.json.error.code} (${r.json.error.message})`);
  }
  return r.json.error;
}

// 构造一张极小的合法 JPEG。exifDt 形如 '2026:12:03 12:34:56' 时写进标准 EXIF DateTimeOriginal；不传则没有 EXIF。
function makeJpeg(exifDt, extraTag) {
  const parts = [Buffer.from([0xff, 0xd8])];
  if (exifDt) {
    const dtBuf = Buffer.from(exifDt + '\0', 'ascii'); // 20 字节
    // TIFF 头 (8) + IFD0 (2 + 12 + 4 = 18) + ExifIFD (2 + 12 + 4 = 18) + DateTimeOriginal 字符串 (20) = 64 字节
    const tiff = Buffer.alloc(64);
    tiff.write('II', 0, 'ascii');
    tiff.writeUInt16LE(42, 2);
    tiff.writeUInt32LE(8, 4);        // IFD0 偏移
    tiff.writeUInt16LE(1, 8);        // IFD0 条数
    tiff.writeUInt16LE(0x8769, 10);  // ExifIFDPointer
    tiff.writeUInt16LE(4, 12);       // LONG
    tiff.writeUInt32LE(1, 14);
    tiff.writeUInt32LE(26, 18);      // ExifIFD 偏移
    tiff.writeUInt32LE(0, 22);       // 下一个 IFD = 0
    tiff.writeUInt16LE(1, 26);       // ExifIFD 条数
    tiff.writeUInt16LE(0x9003, 28);  // DateTimeOriginal
    tiff.writeUInt16LE(2, 30);       // ASCII
    tiff.writeUInt32LE(dtBuf.length, 32);
    tiff.writeUInt32LE(44, 36);      // 值偏移
    tiff.writeUInt32LE(0, 40);
    dtBuf.copy(tiff, 44);
    const payload = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
    const len = Buffer.alloc(2);
    len.writeUInt16BE(payload.length + 2, 0);
    parts.push(Buffer.from([0xff, 0xe1]), len, payload);
  }
  // 用注释段放区分字节，让不同测试图有不同的 sha256
  if (extraTag) {
    const com = Buffer.from(extraTag, 'utf8');
    const len = Buffer.alloc(2);
    len.writeUInt16BE(com.length + 2, 0);
    parts.push(Buffer.from([0xff, 0xfe]), len, com);
  }
  parts.push(Buffer.from([0xff, 0xd9]));
  return Buffer.concat(parts);
}

function readTree(dir) {
  const out = {};
  function walk(cur, rel) {
    for (const name of fs.readdirSync(cur).sort()) {
      const full = path.join(cur, name);
      const key = rel ? `${rel}/${name}` : name;
      if (fs.statSync(full).isDirectory()) walk(full, key);
      else out[key] = fs.readFileSync(full, 'utf8');
    }
  }
  walk(dir, '');
  return out;
}

function test(name, fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bwh-test-'));
  try {
    fn(root);
    passed += 1;
    process.stdout.write(`  PASS  ${name}\n`);
  } catch (e) {
    failed += 1;
    failures.push({ name, error: e });
    process.stdout.write(`  FAIL  ${name}\n        ${e.message}\n`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// ---------- 测试用假数，没有健康含义 ----------

function profileBaseArgs(dir) {
  return [
    'profile', 'set', '--data-dir', dir,
    '--昵称', '测试甲', '--性别', '未填', '--出生年份', '2000',
    '--身高', '10', '--当前体重', '5', '--腰围', '4',
    '--运动习惯', '示例活动', '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false',
    '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '4', '--期望时间', '示例周期'
  ];
}

// 1. 地基、中文路径、UTF-8 无 BOM、LF 写入、CRLF 容错、数据目录定位、版本检查
test('2.2 地基：中文路径、UTF-8 无 BOM、LF、CRLF 容错、目录定位与版本检查', (root) => {
  const dir = path.join(root, 'BWH健康记录_中文路径测试');
  const w0 = ok(['where', '--data-dir', dir]);
  assert.strictEqual(w0.存在, false);
  assert.strictEqual(w0.来源, '命令行参数');
  assert.strictEqual(fs.existsSync(dir), false, 'where 不得创建目录');

  // 环境变量查找顺序
  const wEnv = ok(['where'], { BWH_DATA_DIR: dir });
  assert.strictEqual(wEnv.数据目录, path.resolve(dir));
  assert.strictEqual(wEnv.来源, '环境变量');

  // init 建目录
  const init1 = ok(['init', '--data-dir', dir]);
  assert.strictEqual(init1.新建, true);
  assert.strictEqual(init1.数据版本, '1.0');
  const verBuf = fs.readFileSync(path.join(dir, 'VERSION'));
  assert.notStrictEqual(verBuf[0], 0xef, 'VERSION 不应带 BOM');
  assert.strictEqual(verBuf.toString('utf8'), '1.0\n');

  // 写一条中文档案，检查无 BOM、LF
  ok(profileBaseArgs(dir));
  const raw = fs.readFileSync(path.join(dir, 'data', '档案.jsonl'));
  assert.notStrictEqual(raw[0], 0xef, 'JSONL 不应带 BOM');
  assert.strictEqual(raw.includes(Buffer.from('\r\n')), false, '写入应当用 LF');
  assert.strictEqual(raw.toString('utf8').includes('测试甲'), true);

  // 改成 CRLF 也能正常读
  const crlf = raw.toString('utf8').replace(/\n/g, '\r\n');
  fs.writeFileSync(path.join(dir, 'data', '档案.jsonl'), crlf, 'utf8');
  const pg = ok(['profile', 'get', '--data-dir', dir]);
  assert.strictEqual(pg.档案.昵称, '测试甲');
  ok(['validate', '--data-dir', dir]);

  // 非空无关目录拒绝初始化
  const unrelated = path.join(root, '别的目录');
  fs.mkdirSync(unrelated);
  fs.writeFileSync(path.join(unrelated, 'readme.txt'), 'hi', 'utf8');
  fail(['init', '--data-dir', unrelated], 'not_a_data_dir');

  // 数据版本比插件新：只读可查，写入拒绝
  fs.writeFileSync(path.join(dir, 'VERSION'), '2.0\n', 'utf8');
  const wNew = ok(['where', '--data-dir', dir]);
  assert.strictEqual(wNew.可写, false);
  const pgNew = ok(['profile', 'get', '--data-dir', dir]);
  assert.ok(pgNew.提示 && pgNew.提示.includes('更新插件'));
  fail(profileBaseArgs(dir), 'data_version_newer');
  fail(['view', '--data-dir', dir], 'data_version_newer');

  // 数据版本比插件旧：提示需要迁移，不写入
  fs.writeFileSync(path.join(dir, 'VERSION'), '0.9\n', 'utf8');
  fail(profileBaseArgs(dir), 'migration_needed');
});

// 2. 写入校验与拒绝（增量验收 ① / 验收 H）
test('2.3 增量验收 ① / 验收 H：非法输入拒绝写入且不留半条记录和孤立照片', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const img = path.join(root, '测试餐照.jpg');
  fs.writeFileSync(img, makeJpeg('2026:12:03 12:00:00', 'bad-test'));
  ok(['init', '--data-dir', dir]);

  // 缺必填字段
  fail(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '测试食物', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', img], 'missing_arg');
  // 非法枚举
  fail(['meal', 'add', '--data-dir', dir, '--餐次', '夜宵', '--识别', '测试食物', '--能量', '2', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', img], 'schema_invalid');
  // 负数
  fail(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '测试食物', '--能量', '-1', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '文字', '--发生时间', '2026-12-03T12:00:00+08:00', '--时间来源', '用户说明'], 'schema_invalid');
  // 带单位的数字
  fail(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '测试食物', '--能量', '10kcal', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '文字', '--发生时间', '2026-12-03T12:00:00+08:00', '--时间来源', '用户说明'], 'invalid_arg');
  // 传了发生时间却不传时间来源
  fail(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '测试食物', '--能量', '2', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '文字', '--发生时间', '2026-12-03T12:00:00+08:00'], 'missing_arg');
  // 未知参数
  fail(['meal', 'add', '--data-dir', dir, '--能源', '2'], 'unknown_option');
  // 将来的时间
  fail(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '测试食物', '--能量', '2', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '文字', '--发生时间', '2026-12-10T12:00:00+08:00', '--时间来源', '用户说明'], 'future_time');
  // 补剂来源不接受产品名「深蓝」（深蓝、浅蓝走产品服用记录，不记在补剂里）
  fail(['supplement', 'add', '--data-dir', dir, '--名称', '测试补剂', '--成分', '钙:1:份', '--每日用量', '1', '--用量单位', '粒', '--开始日期', '2026-12-03', '--来源', '深蓝'], 'schema_invalid');

  // 文件仍为空，照片目录也没有留下孤立文件
  assert.strictEqual(fs.statSync(path.join(dir, 'data', '饮食.jsonl')).size, 0);
  assert.strictEqual(fs.readdirSync(path.join(dir, '照片')).length, 0);
  ok(['validate', '--data-dir', dir]);
});

// 3. 照片 EXIF、中文文件名、餐食去重、产品不去重（增量验收 ③ / v1.1 #2 #3）
test('2.3 照片 EXIF、餐食照片去重、产品卡不去重（v1.1 第 2、3 条）', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const mealExif = path.join(root, '午餐原图.jpg');
  const mealNoExif = path.join(root, '无拍摄时间.jpg');
  const cardExif = path.join(root, '深蓝卡原图.jpg');
  const cardNoExif = path.join(root, '无时间产品卡.jpg');
  fs.writeFileSync(mealExif, makeJpeg('2026:12:03 12:34:56', 'meal-1'));
  fs.writeFileSync(mealNoExif, makeJpeg(null, 'meal-2'));
  fs.writeFileSync(cardExif, makeJpeg('2026:12:03 15:20:00', 'card-1'));
  fs.writeFileSync(cardNoExif, makeJpeg(null, 'card-2'));

  // photo time 只读
  const pt1 = ok(['photo', 'time', '--data-dir', dir, '--文件', mealExif]);
  assert.ok(pt1.拍摄时间 && pt1.拍摄时间.startsWith('2026-12-03T12:34:56'));
  const pt2 = ok(['photo', 'time', '--data-dir', dir, '--文件', mealNoExif]);
  assert.strictEqual(pt2.拍摄时间, null);

  // 餐食带 EXIF：自动取照片时间，复制原图
  const m1 = ok(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '餐食一', '--蛋白类', '1', '--主食', '1', '--能量', '5', '--蛋白', '2', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', mealExif]);
  assert.strictEqual(m1.记录.时间来源, '照片时间');
  assert.strictEqual(m1.记录.照片[0], '照片/2026-12-03/1234_午餐_01.jpg');
  assert.strictEqual(m1.记录.估算标注, '估算');
  assert.deepStrictEqual(fs.readFileSync(path.join(dir, ...m1.记录.照片[0].split('/'))), fs.readFileSync(mealExif));

  // 同一张餐食照片重复发：拒绝，不重复写
  fail(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '餐食一', '--能量', '5', '--蛋白', '2', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', mealExif], 'duplicate_photo');
  assert.strictEqual(ok(['list', '--data-dir', dir, '--类型', '饮食']).条数, 1);

  // 无 EXIF 且不传发生时间：拒绝
  fail(['meal', 'add', '--data-dir', dir, '--餐次', '晚餐', '--识别', '餐食二', '--能量', '4', '--蛋白', '1', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', mealNoExif], 'time_required');
  // 问到用户以后带「用户说明」写入
  const m2 = ok(['meal', 'add', '--data-dir', dir, '--餐次', '晚餐', '--识别', '餐食二', '--能量', '4', '--蛋白', '1', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', mealNoExif, '--发生时间', '2026-12-03T18:10:00+08:00', '--时间来源', '用户说明']);
  assert.strictEqual(m2.记录.时间来源, '用户说明');
  assert.strictEqual(m2.记录.照片[0], '照片/2026-12-03/1810_晚餐_01.jpg');

  // 同一张深蓝卡发 3 次：不去重，记 3 份，序号 01/02/03，时间来源都是「照片时间」
  for (let i = 1; i <= 3; i++) {
    const p = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', cardExif]);
    assert.strictEqual(p.记录.份数, 1);
    assert.strictEqual(p.记录.时间来源, '照片时间');
    assert.strictEqual(p.记录.服用方式, '自行服用');
    assert.strictEqual(p.记录.照片[0], `照片/2026-12-03/1520_深蓝卡_0${i}.jpg`);
  }
  // 无 EXIF 的产品卡：不传时间拒绝；传推定通过
  fail(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', cardNoExif], 'time_required');
  const p4 = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', cardNoExif, '--发生时间', '2026-12-03T16:00:00+08:00', '--时间来源', '推定']);
  assert.strictEqual(p4.记录.时间来源, '推定');

  const day = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']);
  assert.strictEqual(day.产品.已服用.深蓝, 3);
  assert.strictEqual(day.产品.已服用.浅蓝, 1);
  ok(['validate', '--data-dir', dir]);
});

// 4. 更正只追加不改旧行、档案历史快照、建议状态变更与计划保护（增量验收 ③ / v1.1 #4 #7）
test('2.3 增量验收 ③ / v1.1 第 4、7 条：只追加更正、建议替代与计划保护、关联打卡', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  // 档案建档 + 修改 + 更正旧档案（不盖掉新档案）
  const p1 = ok(profileBaseArgs(dir), { BWH_NOW: '2026-12-01T09:00:00+08:00' });
  const p2 = ok(['profile', 'set', '--data-dir', dir, '--当前体重', '4', '--变更说明', '第二周'], { BWH_NOW: '2026-12-03T09:00:00+08:00' });
  assert.strictEqual(p2.记录.昵称, '测试甲');
  assert.strictEqual(p2.记录.当前体重, 4);
  assert.strictEqual(p2.记录.更正自, null);
  ok(['correct', '--data-dir', dir, '--id', p1.记录.id, '--运动习惯', '改后的旧记录'], { BWH_NOW: '2026-12-04T09:00:00+08:00' });
  const curP = ok(['profile', 'get', '--data-dir', dir]);
  assert.strictEqual(curP.档案.id, p2.记录.id, '更正旧档案快照不能盖掉更新的档案');
  assert.strictEqual(curP.历史条数, 2);

  // 餐食写入 + 更正：原行一字未动，账本按更正后的算
  const m1 = ok(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '原午餐', '--能量', '3', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '文字', '--发生时间', '2026-12-03T12:00:00+08:00', '--时间来源', '用户说明']);
  const beforeRaw = fs.readFileSync(path.join(dir, 'data', '饮食.jsonl'), 'utf8');
  const m2 = ok(['correct', '--data-dir', dir, '--id', m1.记录.id, '--能量', '8', '--识别', '改后午餐']);
  const afterRaw = fs.readFileSync(path.join(dir, 'data', '饮食.jsonl'), 'utf8');
  assert.strictEqual(afterRaw.startsWith(beforeRaw), true, '更正时旧行一个字都不能动');
  assert.strictEqual(m2.记录.更正自, m1.记录.id);
  // 同一条不能更正两次
  fail(['correct', '--data-dir', dir, '--id', m1.记录.id, '--能量', '9'], 'already_corrected');
  // 读取结果以更正后的为准；含已更正时能看到旧记录标「已更正」
  const gotOld = ok(['get', '--data-dir', dir, '--id', m1.记录.id]);
  assert.strictEqual(gotOld.记录.当前状态, '已更正');
  assert.strictEqual(gotOld.最新有效编号, m2.记录.id);
  const ld = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']);
  assert.strictEqual(ld.已摄入.餐数, 1);
  assert.strictEqual(ld.已摄入.合计.能量, 8);

  // 建议：同日同款产品替代、计划保护、多份关联打卡
  const s1 = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '单餐', '--缺口', '蛋白:1', '--产品建议', '深蓝:1', '--依据', '示例依据一'], { BWH_NOW: '2026-12-03T12:30:00+08:00' });
  const sugBefore = fs.readFileSync(path.join(dir, 'data', '建议.jsonl'), 'utf8');
  const s2 = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '全天', '--缺口', '蛋白:2', '--产品建议', '深蓝:2', '--依据', '示例依据二'], { BWH_NOW: '2026-12-03T13:00:00+08:00' });
  assert.strictEqual(fs.readFileSync(path.join(dir, 'data', '建议.jsonl'), 'utf8').startsWith(sugBefore), true, '旧建议行不改写');
  assert.deepStrictEqual(s2.替代了, [s1.记录.id]);
  assert.strictEqual(ok(['get', '--data-dir', dir, '--id', s1.记录.id]).记录.当前状态, '被替代');
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']).产品.已建议.深蓝, 2, '不叠加，只算最新那条');

  // 多份建议关联打卡：打卡第 1 份不重复计、未完结；打卡第 2 份后自动变「已服用」
  const pr1 = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--关联建议', s2.记录.id, '--发生时间', '2026-12-03T14:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-03T14:00:00+08:00' });
  assert.strictEqual(pr1.建议状态变更, null);
  assert.deepStrictEqual(pr1.该建议尚余份数, { 深蓝: 1 });
  const ldMid = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']);
  assert.strictEqual(ldMid.产品.已服用.深蓝, 1);
  assert.strictEqual(ldMid.产品.已建议.深蓝, 1);
  assert.strictEqual(ldMid.产品合计份数.深蓝, 2);

  const pr2 = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--关联建议', s2.记录.id, '--发生时间', '2026-12-03T17:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-03T17:00:00+08:00' });
  assert.strictEqual(pr2.建议状态变更.新状态, '已服用');
  assert.strictEqual(ok(['get', '--data-dir', dir, '--id', s2.记录.id]).记录.当前状态, '已服用');

  // 更正一条「已服用」的建议文案，不能让它退回「已建议」
  const s2Fix = ok(['correct', '--data-dir', dir, '--id', s2.记录.id, '--依据', '修改后的依据'], { BWH_NOW: '2026-12-03T17:05:00+08:00' });
  assert.strictEqual(ok(['get', '--data-dir', dir, '--id', s2Fix.记录.id]).记录.当前状态, '已服用');

  // 计划保护：已标「计划」的建议不被新建议自动替代
  const plan = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-04', '--范围', '周期', '--状态', '计划', '--产品建议', '深蓝:1', '--依据', '周期计划'], { BWH_NOW: '2026-12-04T08:00:00+08:00' });
  fail(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-04', '--范围', '单餐', '--产品建议', '深蓝:1', '--依据', '单餐新建议'], 'plan_exists', { BWH_NOW: '2026-12-04T09:00:00+08:00' });
  // 不同产品（浅蓝）不影响深蓝计划
  const other = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-04', '--范围', '单餐', '--产品建议', '浅蓝:1', '--依据', '浅蓝建议'], { BWH_NOW: '2026-12-04T09:05:00+08:00' });
  assert.strictEqual(ok(['get', '--data-dir', dir, '--id', plan.记录.id]).记录.当前状态, '计划');
  // 取消浅蓝建议
  ok(['suggest', 'status', '--data-dir', dir, '--id', other.记录.id, '--新状态', '已取消', '--原因', '用户取消'], { BWH_NOW: '2026-12-04T09:10:00+08:00' });
  assert.strictEqual(ok(['get', '--data-dir', dir, '--id', other.记录.id]).记录.当前状态, '已取消');
  // 用户确认替换计划
  const rep = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-04', '--范围', '全天', '--产品建议', '深蓝:2', '--依据', '用户确认调整', '--替换计划'], { BWH_NOW: '2026-12-04T09:15:00+08:00' });
  assert.deepStrictEqual(rep.替代了, [plan.记录.id]);

  // 同日纯食物建议（无产品建议）：午餐和晚餐单餐不互相自动替代
  const food1 = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-04', '--范围', '单餐', '--食物建议', '午餐加蔬菜', '--依据', '午餐示例'], { BWH_NOW: '2026-12-04T12:00:00+08:00' });
  const food2 = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-04', '--范围', '单餐', '--食物建议', '晚餐加蛋白', '--依据', '晚餐示例'], { BWH_NOW: '2026-12-04T18:00:00+08:00' });
  assert.deepStrictEqual(food2.替代了, []);
  assert.strictEqual(ok(['get', '--data-dir', dir, '--id', food1.记录.id]).记录.当前状态, '已建议');

  // 更正带照片的餐食并改餐次：提示原照片未改名
  const imgKeep = path.join(root, '保留原图.jpg');
  fs.writeFileSync(imgKeep, makeJpeg('2026:12:04 12:10:00', 'keep-photo'));
  const mWithPhoto = ok(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '带图餐', '--能量', '3', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', imgKeep], { BWH_NOW: '2026-12-04T12:15:00+08:00' });
  const mRenamed = ok(['correct', '--data-dir', dir, '--id', mWithPhoto.记录.id, '--餐次', '加餐'], { BWH_NOW: '2026-12-04T12:20:00+08:00' });
  assert.ok(mRenamed.提示 && mRenamed.提示.includes('没有移动或改名'));

  // validate 和 view 都标出已更正记录
  const valRes = ok(['validate', '--data-dir', dir]);
  assert.ok(valRes.已更正条数 >= 4);
  assert.ok(valRes.已更正记录.some((x) => x.id === m1.记录.id && x.当前状态 === '已更正' && x.被更正为 === m2.记录.id));
  ok(['view', '--data-dir', dir]);
  const viewHtml = fs.readFileSync(path.join(dir, '查看记录.html'), 'utf8');
  const viewData = JSON.parse(/<script type="application\/json" id="bwh-data">([\s\S]*?)<\/script>/.exec(viewHtml)[1]);
  const corDay = viewData.已更正['2026-12-03'] || [];
  assert.ok(corDay.some((x) => x.id === m1.记录.id && x.当前状态 === '已更正' && x.被更正为 === m2.记录.id));
  assert.ok(viewHtml.includes('已更正的历史记录'));
});

// 5. 同批记录不同写入顺序，账本结果相同（v1.1 #1）
test('2.4 v1.1 第 1 条：同一批记录换不同写入顺序，当日账本相同', (root) => {
  const dirA = path.join(root, '顺序甲');
  const dirB = path.join(root, '顺序乙');
  const entries = [
    ['meal', 'add', '--餐次', '早餐', '--识别', '早', '--蛋白类', '1', '--主食', '1', '--能量', '2', '--蛋白', '1', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '1', '--来源', '文字', '--发生时间', '2026-12-03T08:00:00+08:00', '--时间来源', '用户说明'],
    ['meal', 'add', '--餐次', '午餐', '--识别', '午', '--蛋白类', '2', '--蔬菜', '1', '--能量', '4', '--蛋白', '3', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '2', '--来源', '文字', '--发生时间', '2026-12-03T12:30:00+08:00', '--时间来源', '用户说明'],
    ['meal', 'add', '--餐次', '晚餐', '--识别', '晚', '--蛋白类', '1', '--水果', '1', '--能量', '3', '--蛋白', '2', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '文字', '--发生时间', '2026-12-03T18:30:00+08:00', '--时间来源', '用户说明'],
    ['product', 'add', '--产品', '深蓝', '--发生时间', '2026-12-03T15:00:00+08:00', '--时间来源', '用户说明'],
    ['product', 'add', '--产品', '浅蓝', '--发生时间', '2026-12-03T16:00:00+08:00', '--时间来源', '用户说明']
  ];
  const orderA = [0, 1, 2, 3, 4];
  const orderB = [2, 4, 0, 3, 1];
  for (const i of orderA) ok([...entries[i], '--data-dir', dirA]);
  for (const i of orderB) ok([...entries[i], '--data-dir', dirB]);

  const lA = ok(['ledger', '--data-dir', dirA, '--日期', '2026-12-03']);
  const lB = ok(['ledger', '--data-dir', dirB, '--日期', '2026-12-03']);
  const stripIds = (l) => Object.assign({}, l, {
    已摄入: Object.assign({}, l.已摄入, { 各餐: l.已摄入.各餐.map((m) => Object.assign({}, m, { id: 'X' })) })
  });
  assert.deepStrictEqual(stripIds(lA), stripIds(lB));
  assert.deepStrictEqual(lA.已摄入.各餐.map((m) => m.餐次), ['早餐', '午餐', '晚餐']);
  assert.deepStrictEqual(lA.已摄入.合计, { 能量: 9, 蛋白: 6, 碳水: 5, 脂肪: 3, 膳食纤维: 4 });
});

// 6. 占位参数、UL 核对（默认占位 + 假数核对）、周报月报、派生重建、查看页与 week 一致（增量验收 ②④ / 验收 E）
test('2.4 增量验收 ②④ / 验收 E：占位参数、UL 核对、周报月报、派生重建与离线查看页', (root) => {
  const dir = path.join(root, 'BWH健康记录_派生测试');
  const img = path.join(root, '餐食.jpg');
  fs.writeFileSync(img, makeJpeg('2026:12:01 12:00:00', 'view-1'));
  ok(profileBaseArgs(dir), { BWH_NOW: '2026-12-01T08:00:00+08:00' });

  // 12-01（完整日）：两餐 + 深蓝 1 份 + 文本里故意带 </script> 测试转义
  ok(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '鸡肉</script>米饭', '--蛋白类', '2', '--能量', '4', '--蛋白', '2', '--碳水', '3', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', img], { BWH_NOW: '2026-12-01T12:05:00+08:00' });
  ok(['meal', 'add', '--data-dir', dir, '--餐次', '晚餐', '--识别', '青菜', '--蔬菜', '2', '--能量', '2', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '2', '--来源', '文字', '--发生时间', '2026-12-01T18:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-01T18:05:00+08:00' });
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-01', '--完整', 'true'], { BWH_NOW: '2026-12-01T21:00:00+08:00' });
  ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--发生时间', '2026-12-01T15:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-01T15:05:00+08:00' });

  // 12-02（未确认完整）：不参与周报/月报总量统计；另记一条未打卡的建议，不能算进实际服用
  ok(['meal', 'add', '--data-dir', dir, '--餐次', '早餐', '--识别', '豆浆', '--能量', '10', '--蛋白', '10', '--碳水', '10', '--脂肪', '10', '--膳食纤维', '10', '--来源', '文字', '--发生时间', '2026-12-02T08:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-02T08:05:00+08:00' });
  ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-02', '--范围', '单餐', '--产品建议', '浅蓝:2', '--依据', '示例'], { BWH_NOW: '2026-12-02T08:10:00+08:00' });

  // 12-03（完整日）
  ok(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '鱼肉', '--能量', '4', '--蛋白', '3', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '1', '--来源', '文字', '--发生时间', '2026-12-03T12:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-03T12:05:00+08:00' });
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-03', '--完整', 'true'], { BWH_NOW: '2026-12-03T21:00:00+08:00' });

  // 补剂（12-01 起吃，12-03 停用）
  const sup = ok(['supplement', 'add', '--data-dir', dir, '--名称', '示例钙片', '--成分', '钙:2:份', '--成分', '镁:3:份', '--每日用量', '1', '--用量单位', '粒', '--开始日期', '2026-12-01', '--来源', '自购'], { BWH_NOW: '2026-12-01T09:00:00+08:00' });
  ok(['correct', '--data-dir', dir, '--id', sup.记录.id, '--停用日期', '2026-12-03'], { BWH_NOW: '2026-12-03T09:00:00+08:00' });

  // 占位参数下 ledger 和 check-ul 都不报错
  const ld1 = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-01']);
  assert.strictEqual(ld1.目标.能量.下限, null);
  assert.strictEqual(ld1.产品营养合计.蛋白, null);
  assert.ok(ld1.暂未覆盖.includes('深蓝每份含量'));

  const ul1 = ok(['check-ul', '--data-dir', dir, '--日期', '2026-12-01']);
  assert.strictEqual(ul1.说明, '这项核对没有算食物，实际摄入会更高。');
  assert.strictEqual(ul1.补剂.length, 1);
  const noUlNames = ul1.逐项.filter((x) => x.处理 === '不比较').map((x) => x.营养素).sort();
  assert.deepStrictEqual(noUlNames, ['维生素B1', '维生素B12', '维生素B2', '钾', '镁']);
  assert.strictEqual(ul1.逐项.find((x) => x.营养素 === '钙').状态, '暂未覆盖');
  // 12-03 已停用，补剂应为空
  const ul3 = ok(['check-ul', '--data-dir', dir, '--日期', '2026-12-03']);
  assert.strictEqual(ul3.补剂.length, 0);
  assert.ok(ul3.补剂说明 && ul3.补剂说明.includes('按「无」计算'));

  // 用测试假数验证 UL 框架计算（仅临时文件，不改 config/）
  const fakeParams = path.join(root, 'fake_params.json');
  const fakeUl = path.join(root, 'fake_ul.json');
  fs.writeFileSync(fakeParams, JSON.stringify({ 参数: { 深蓝每份含量: { 值: { 钙: 2 } }, 浅蓝每份含量: { 值: { 钙: 0 } } } }), 'utf8');
  fs.writeFileSync(fakeUl, JSON.stringify({ 营养素: { 钙: { UL: 3, 单位: '份' }, 镁: { UL: null, 单位: null } }, 未制定UL: ['镁'] }), 'utf8');
  const ulFake = ok(['check-ul', '--data-dir', dir, '--日期', '2026-12-01'], { BWH_PARAMS_FILE: fakeParams, BWH_UL_FILE: fakeUl });
  const ca = ulFake.逐项.find((x) => x.营养素 === '钙');
  assert.strictEqual(ca.产品, 2);
  assert.strictEqual(ca.补剂, 2);
  assert.strictEqual(ca.合计, 4);
  assert.strictEqual(ca.是否超过, true);
  assert.strictEqual(ca.状态, '超过');
  assert.strictEqual(ulFake.逐项.find((x) => x.营养素 === '镁').处理, '不比较');

  // 周报与月报：12-02 未确认完整，不参与总量；实际服用只算深蓝 1 份，不算浅蓝建议的 2 份
  const wk = ok(['week', '--data-dir', dir, '--日期', '2026-12-03']);
  assert.strictEqual(wk.起, '2026-11-30');
  assert.strictEqual(wk.止, '2026-12-06');
  assert.strictEqual(wk.完整天数, 2);
  assert.deepStrictEqual(wk.参与统计的日期, ['2026-12-01', '2026-12-03']);
  assert.strictEqual(wk.合计.能量, 10);
  assert.strictEqual(wk.平均.能量, 5);
  assert.deepStrictEqual(wk.实际服用份数, { 深蓝: 1, 浅蓝: 0 });
  assert.strictEqual(wk.建议.提出, 1);

  // v1.1 #10：周报的每个统计数字都能由当周每日账本重新算出
  const dayLedgers = wk.各日.map((d) => ok(['ledger', '--data-dir', dir, '--日期', d.日期]));
  const completeLedgers = dayLedgers.filter((l) => l.完整 === true);
  assert.strictEqual(wk.完整天数, completeLedgers.length);
  assert.strictEqual(wk.有记录的天数, dayLedgers.filter((l) => l.已摄入.餐数 > 0).length);
  for (const n of ['能量', '蛋白', '碳水', '脂肪', '膳食纤维']) {
    const recomputedSum = Math.round(completeLedgers.reduce((a, l) => a + l.已摄入.合计[n], 0) * 1e4) / 1e4;
    const recomputedAvg = completeLedgers.length ? Math.round((recomputedSum / completeLedgers.length) * 1e4) / 1e4 : null;
    assert.strictEqual(wk.合计[n], recomputedSum, '周合计 ' + n + ' 应当等于完整日账本之和');
    assert.strictEqual(wk.平均[n], recomputedAvg, '周平均 ' + n + ' 应当等于完整日账本平均');
  }
  for (const p of ['深蓝', '浅蓝']) {
    const recomputedServed = dayLedgers.reduce((a, l) => a + l.产品.已服用[p], 0);
    assert.strictEqual(wk.实际服用份数[p], recomputedServed, '周实际服用 ' + p + ' 应当等于当周每日账本已服用之和');
  }

  const mo = ok(['month', '--data-dir', dir, '--月份', '2026-12']);
  assert.strictEqual(mo.起, '2026-12-01');
  assert.strictEqual(mo.止, '2026-12-31');
  assert.strictEqual(mo.完整天数, 2);
  assert.strictEqual(mo.合计.能量, 10);

  // 生成派生文件和查看页
  ok(['view', '--data-dir', dir]);
  const html = fs.readFileSync(path.join(dir, '查看记录.html'), 'utf8');
  assert.strictEqual(/https?:\/\//i.test(html), false, '离线查看页不得包含外链');
  const m = /<script type="application\/json" id="bwh-data">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m, '查看页应当嵌有 bwh-data');
  const embedded = JSON.parse(m[1]);
  assert.strictEqual(embedded.账本['2026-12-01'].已摄入.各餐[0].识别, '鸡肉</script>米饭');

  // 增量验收 ④：查看页里的周对比数字和 week 命令的输出完全一致
  assert.strictEqual(embedded.周对比.length, 1);
  assert.deepStrictEqual(embedded.周对比[0], wk);

  // 增量验收 ② / 验收 E：放一个多余旧文件，再删掉派生/和查看页，重新生成，完全一致
  const snapDerived1 = readTree(path.join(dir, '派生'));
  const snapHtml1 = html;
  fs.writeFileSync(path.join(dir, '派生', '账本', '1999-01-01.json'), '{}', 'utf8');
  // 顺带验证 ledger/week 不读被改坏的派生文件
  fs.writeFileSync(path.join(dir, '派生', '账本', '2026-12-01.json'), '{"坏":true}', 'utf8');
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-01']).已摄入.合计.能量, 6);
  assert.strictEqual(ok(['week', '--data-dir', dir, '--日期', '2026-12-03']).合计.能量, 10);

  fs.rmSync(path.join(dir, '派生'), { recursive: true, force: true });
  fs.rmSync(path.join(dir, '查看记录.html'), { force: true });
  // 换一个 BWH_NOW 再次运行 view，结果仍然应当一模一样（不依赖系统当前时钟）
  ok(['view', '--data-dir', dir], { BWH_NOW: '2026-12-04T23:59:59+08:00' });
  const snapDerived2 = readTree(path.join(dir, '派生'));
  const snapHtml2 = fs.readFileSync(path.join(dir, '查看记录.html'), 'utf8');
  assert.deepStrictEqual(snapDerived2, snapDerived1, '重建后的派生/ 应当和删除前逐字一致');
  assert.strictEqual(snapHtml2, snapHtml1, '重建后的查看记录.html 应当和删除前逐字一致');
  ok(['validate', '--data-dir', dir]);
});

// 7. validate 识别各种损坏的数据（增量验收 ① / 验收 H）
test('2.4 validate 识别损坏数据：不完整末行、非法 JSON、错文件、重复 id、断链、缺照片、BOM', (root) => {
  const mkBase = (name) => {
    const d = path.join(root, name);
    const img = path.join(root, name + '.jpg');
    fs.writeFileSync(img, makeJpeg('2026:12:03 12:00:00', name));
    ok(['meal', 'add', '--data-dir', d, '--餐次', '午餐', '--识别', '食物', '--能量', '2', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', img]);
    ok(['validate', '--data-dir', d]);
    return d;
  };

  // (a) 最后一行不完整：读取跳过，validate 报错；之后追加新记录不会粘在同一行
  const d1 = mkBase('截断');
  fs.appendFileSync(path.join(d1, 'data', '饮食.jsonl'), '{"id":"MEAL-half', 'utf8');
  const e1 = fail(['validate', '--data-dir', d1], 'data_invalid');
  assert.ok(e1.详情.问题.some((p) => p.问题.includes('最后一行不完整')));
  assert.strictEqual(ok(['list', '--data-dir', d1, '--类型', '饮食']).条数, 1);
  ok(['meal', 'add', '--data-dir', d1, '--餐次', '晚餐', '--识别', '晚', '--能量', '1', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '文字', '--发生时间', '2026-12-03T18:00:00+08:00', '--时间来源', '用户说明']);
  assert.strictEqual(ok(['list', '--data-dir', d1, '--类型', '饮食']).条数, 2);

  // (b) 缺照片文件
  const d2 = mkBase('缺图');
  fs.rmSync(path.join(d2, '照片', '2026-12-03', '1200_午餐_01.jpg'));
  const e2 = fail(['validate', '--data-dir', d2], 'data_invalid');
  assert.ok(e2.详情.问题.some((p) => p.问题.includes('找不到照片文件')));

  // (c) 重复 id
  const d3 = mkBase('重号');
  const line = fs.readFileSync(path.join(d3, 'data', '饮食.jsonl'), 'utf8');
  fs.appendFileSync(path.join(d3, 'data', '饮食.jsonl'), line, 'utf8');
  const e3 = fail(['validate', '--data-dir', d3], 'data_invalid');
  assert.ok(e3.详情.问题.some((p) => p.问题.includes('id 重复')));

  // (d) 放错文件 + 断链的更正自
  const d4 = mkBase('错文件');
  const rec = JSON.parse(fs.readFileSync(path.join(d4, 'data', '饮食.jsonl'), 'utf8').trim());
  rec.id = 'MEAL-20261203-120000-ffff';
  rec.更正自 = 'MEAL-20261203-000000-0000';
  fs.appendFileSync(path.join(d4, 'data', '档案.jsonl'), JSON.stringify(rec) + '\n', 'utf8');
  const e4 = fail(['validate', '--data-dir', d4], 'data_invalid');
  assert.ok(e4.详情.问题.some((p) => p.问题.includes('不应当放在 档案.jsonl')));
  assert.ok(e4.详情.问题.some((p) => p.问题.includes('找不到被更正的记录')));

  // (e) BOM 检测
  const d5 = mkBase('带BOM');
  const raw5 = fs.readFileSync(path.join(d5, 'data', '饮食.jsonl'), 'utf8');
  fs.writeFileSync(path.join(d5, 'data', '饮食.jsonl'), '﻿' + raw5, 'utf8');
  const e5 = fail(['validate', '--data-dir', d5], 'data_invalid');
  assert.ok(e5.详情.问题.some((p) => p.问题.includes('BOM')));
});

// 8. 数据目录查找顺序全覆盖（默认值 → 指针文件 → 环境变量 → 命令行参数；只读命令不建目录）
test('2.2 数据目录查找顺序（模拟主目录，不碰真实主目录）与只读不建目录', (root) => {
  const fakeHome = path.join(root, '假主目录');
  fs.mkdirSync(fakeHome);
  const envBase = { USERPROFILE: fakeHome, HOME: fakeHome };

  // 第 4 级：默认 ~/BWH健康记录
  const r4 = ok(['where'], envBase);
  assert.strictEqual(r4.数据目录, path.join(fakeHome, 'BWH健康记录'));
  assert.strictEqual(r4.来源, '默认值');
  assert.strictEqual(r4.存在, false);

  // 只读命令不建目录
  for (const cmd of [['profile', 'get'], ['list'], ['ledger', '--日期', '2026-12-03'], ['check-ul', '--日期', '2026-12-03'], ['week', '--日期', '2026-12-03'], ['month', '--月份', '2026-12']]) {
    ok(cmd, envBase);
  }
  assert.strictEqual(fs.existsSync(path.join(fakeHome, 'BWH健康记录')), false);

  // 第 3 级：~/.bwh/settings.json 指针文件
  const ptrDir = path.join(fakeHome, '.bwh');
  const ptrTarget = path.join(root, '指针指定目录');
  fs.mkdirSync(ptrDir);
  fs.writeFileSync(path.join(ptrDir, 'settings.json'), JSON.stringify({ data_dir: ptrTarget }), 'utf8');
  const r3 = ok(['where'], envBase);
  assert.strictEqual(r3.数据目录, path.resolve(ptrTarget));
  assert.ok(r3.来源.startsWith('指针文件'));

  // 第 2 级：环境变量 BWH_DATA_DIR 盖过指针文件
  const envTarget = path.join(root, '环境指定目录');
  const r2 = ok(['where'], Object.assign({}, envBase, { BWH_DATA_DIR: envTarget }));
  assert.strictEqual(r2.数据目录, path.resolve(envTarget));
  assert.strictEqual(r2.来源, '环境变量');

  // 第 1 级：--data-dir 盖过环境变量
  const cliTarget = path.join(root, '参数指定目录');
  const r1 = ok(['where', '--data-dir', cliTarget], Object.assign({}, envBase, { BWH_DATA_DIR: envTarget }));
  assert.strictEqual(r1.数据目录, path.resolve(cliTarget));
  assert.strictEqual(r1.来源, '命令行参数');

  // 指针文件损坏时报错，不悄悄退回默认值
  fs.writeFileSync(path.join(ptrDir, 'settings.json'), '{坏了', 'utf8');
  fail(['where'], 'pointer_broken', envBase);
});

// 9. 多图一餐、非 JPEG 照片、时区与午夜分日、day complete 翻改、空库 view 与前端脚本语法
test('2.3/2.4 边界：多图序号、PNG 原图、时区归日、完整日翻改、空库 view 与 HTML 脚本检查', (root) => {
  const dir = path.join(root, '边界测试');
  const p1 = path.join(root, '第一张.jpg');
  const p2 = path.join(root, '第二张.jpg');
  const png = path.join(root, '截图.png');
  fs.writeFileSync(p1, makeJpeg('2026:12:03 12:10:00', 'multi-1'));
  fs.writeFileSync(p2, makeJpeg('2026:12:03 12:10:00', 'multi-2'));
  fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

  // 空库 init + view 正常生成
  ok(['init', '--data-dir', dir]);
  ok(['view', '--data-dir', dir]);
  const emptyHtml = fs.readFileSync(path.join(dir, '查看记录.html'), 'utf8');
  const jsMatch = /<script>([\s\S]*?)<\/script>/.exec(emptyHtml);
  assert.ok(jsMatch);
  new Function(jsMatch[1]);

  // 同一调用传两张相同图拒绝
  fail(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '重复', '--能量', '1', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', p1, '--照片', p1], 'duplicate_photo');
  // 两张不同图：序号 01、02
  const m = ok(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '两图午餐', '--能量', '3', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', p1, '--照片', p2]);
  assert.deepStrictEqual(m.记录.照片, ['照片/2026-12-03/1210_午餐_01.jpg', '照片/2026-12-03/1210_午餐_02.jpg']);

  // PNG 保留 .png 扩展名，且按发生时间自带时区偏移取当地日期（-05:00 的 23:30 仍是 12-03）
  const mPng = ok(['meal', 'add', '--data-dir', dir, '--餐次', '加餐', '--识别', '夜宵前加餐', '--能量', '2', '--蛋白', '1', '--碳水', '1', '--脂肪', '0', '--膳食纤维', '0', '--来源', '照片', '--照片', png, '--发生时间', '2026-12-03T23:30:00-05:00', '--时间来源', '用户说明']);
  assert.strictEqual(mPng.记录.照片[0], '照片/2026-12-03/2330_加餐_01.png');
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']).已摄入.餐数, 2);

  // 午夜后算第二天
  ok(['meal', 'add', '--data-dir', dir, '--餐次', '加餐', '--识别', '凌晨', '--能量', '1', '--蛋白', '0', '--碳水', '1', '--脂肪', '0', '--膳食纤维', '0', '--来源', '文字', '--发生时间', '2026-12-04T00:15:00+08:00', '--时间来源', '用户说明']);
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-04']).已摄入.餐数, 1);

  // day complete 先 true 再改 false
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-03', '--完整', 'true'], { BWH_NOW: '2026-12-03T22:00:00+08:00' });
  assert.strictEqual(ok(['week', '--data-dir', dir, '--日期', '2026-12-03']).完整天数, 1);
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-03', '--完整', 'false'], { BWH_NOW: '2026-12-03T22:05:00+08:00' });
  assert.strictEqual(ok(['week', '--data-dir', dir, '--日期', '2026-12-03']).完整天数, 0);
  ok(['validate', '--data-dir', dir]);
});

process.stdout.write(`\n合计：${passed} 通过，${failed} 失败\n`);
if (failed > 0) {
  for (const f of failures) process.stderr.write(`\n--- ${f.name} ---\n${f.error.stack}\n`);
  process.exit(1);
}
