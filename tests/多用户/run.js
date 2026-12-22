#!/usr/bin/env node
'use strict';
// 测试：多用户（0.3.8，并入原批次 12）。测试用假数，没有健康含义。
// 覆盖：《多用户管理_开发说明 v1.0》第 9 节 10 条 + 批次 12 验收（往返、0.3.4 降级实测）+
// 0.3.8 执行指令 §8 新增（bw panel、细则文字守卫、导出与调用日志）。
// 说明 9.1（一位用户时全部旧测试原样通过）由其余四套套件覆盖。
// 往返里的「入库」是 CardS 仓库的工具，不在本套件内；这里验证到「两个包的用户键不同、
// 第一位的键与迁移前一致」为止。
// 运行：node tests/多用户/run.js；BWH_TEST_TMP 指定时临时目录建在它下面（和其他套件一样）。

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const h = require('../helpers');
const { runBw, makeJpeg, readSkill, ud, REPO_ROOT, SKILL_DIR, NOW } = h;
const t = h.suite('BlueWeight 多用户测试（0.3.8：迁移 / bw user / 删除 / 导出 / 查看页 / 注册表 / 降级 / 往返 / 面板卡 / 文字守卫）');
const test = t.test;

const D = '2026-12-03';

// —— 本套件不用 helpers 的 ok/fail（它们会替写入命令自动引导用户，这里要完全自控） ——
function go(args, env) {
  const r = runBw(args, env);
  assert.strictEqual(r.status, 0, `应当成功，却退出 ${r.status}: ${r.stdout}${r.stderr}`);
  assert.strictEqual(r.json.ok, true, `ok 应当为 true: ${r.stdout}`);
  return r.json.data;
}
function no(args, code, env) {
  const r = runBw(args, env);
  assert.notStrictEqual(r.status, 0, `应当失败，却返回退出码 0: ${r.stdout}`);
  assert.strictEqual(r.json.ok, false, `ok 应当为 false: ${r.stdout}`);
  if (code) assert.strictEqual(r.json.error.code, code, `错误码应当是 ${code}，实际是 ${r.json.error.code} (${r.json.error.message})`);
  return r.json.error;
}

function reg(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, '用户.json'), 'utf8'));
}
function udir(dir, code) {
  const e = (reg(dir).用户 || []).find((u) => u.短码 === code);
  assert.ok(e, '注册表里应当有这位用户：' + code);
  return path.join(dir, ...e.目录.split('/'));
}
function currentDir(dir) {
  const r = reg(dir);
  return r.当前 ? udir(dir, r.当前) : null;
}

function profileArgs(dir, nick, extra) {
  return ['profile', 'set', '--data-dir', dir, '--昵称', nick, '--性别', '未填', '--出生年份', '2000',
    '--身高', '10', '--当前体重', '5', '--腰围', '4', '--运动习惯', '示例', '--过敏-乳', 'false',
    '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '4', '--期望时间', '示例', ...(extra || [])];
}
function mealArgs(dir, meal, name, when) {
  return ['meal', 'add', '--data-dir', dir, '--餐次', meal, '--识别', name,
    '--能量', '2', '--蛋白', '1', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '1',
    '--来源', '文字', '--自检-触发第二次', 'false', '--份量状态', '完整', '--发生时间', when, '--时间来源', '用户说明'];
}

// —— 最小 zip 读取器（按本地文件头顺序扫描 + inflateRawSync） ——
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

// —— 造一个旧单用户布局：先用现行插件记几条，再把用户文件夹的内容挪回根目录、删掉多用户痕迹 ——
// 旧布局的样子 = 根目录直接有 data/ 照片/ 派生/ VERSION（数据格式版本）等，没有 用户.json 和 用户/
function makeOldLayout(root, nick) {
  const dir = path.join(root, '旧目录');
  go(['user', 'new', '--data-dir', dir, '--昵称', nick]);
  const prof = go(profileArgs(dir, nick));
  const img = path.join(root, '旧照片.jpg');
  fs.writeFileSync(img, makeJpeg('2026:12:01 12:00:00', 'old-layout'));
  go([...mealArgs(dir, '午餐', '旧午餐', '2026-12-01T12:00:00+08:00'), '--照片', img, '--照片类别', '午餐']);
  const inner = ud(dir);
  for (const name of fs.readdirSync(inner)) {
    fs.renameSync(path.join(inner, name), path.join(dir, name));
  }
  fs.rmdirSync(inner);
  fs.rmdirSync(path.join(dir, '用户'));
  fs.unlinkSync(path.join(dir, '用户.json'));
  fs.writeFileSync(path.join(dir, '查看记录.html'), '<html>旧版查看页</html>', 'utf8');
  return { dir, 首条档案id: prof.记录.id };
}
function snapBytes(dir) {
  const out = {};
  (function walk(cur, rel) {
    for (const name of fs.readdirSync(cur).sort()) {
      const full = path.join(cur, name);
      const key = rel ? rel + '/' + name : name;
      if (fs.statSync(full).isDirectory()) walk(full, key);
      else out[key] = fs.readFileSync(full);
    }
  })(dir, '');
  return out;
}

// ---------- 迁移（说明 9.2） ----------

test('旧单用户布局：任何命令先自动迁移；data/ 逐字节一致、照片还在、旧外壳删掉、注册表和布局版本写好', (root) => {
  const { dir, 首条档案id } = makeOldLayout(root, '旧人');
  const before = snapBytes(path.join(dir, 'data'));
  const photoBefore = snapBytes(path.join(dir, '照片'));

  const out = go(['user', 'list', '--data-dir', dir]);
  assert.strictEqual(out.迁移, true, '迁移过的命令返回里带「迁移」');
  assert.strictEqual(out.迁移说明.includes('按人存放'), true);

  const r = reg(dir);
  assert.strictEqual(r.布局版本, '2.0');
  assert.strictEqual(r.用户.length, 1);
  assert.strictEqual(typeof r.迁移, 'object');
  const inner = udir(dir, r.当前);
  assert.deepStrictEqual(snapBytes(path.join(inner, 'data')), before, '迁移后 data/ 逐字节一致');
  assert.deepStrictEqual(snapBytes(path.join(inner, '照片')), photoBefore, '照片原样挪入、能读');
  assert.strictEqual(fs.existsSync(path.join(dir, 'data')), false, '根目录不再有 data/');
  assert.strictEqual(fs.existsSync(path.join(dir, '查看记录.html')), false, '旧外壳被删掉');
  assert.strictEqual(fs.existsSync(path.join(dir, '健康面板.html')), true, '根目录重建健康面板外壳');
  assert.strictEqual(fs.existsSync(path.join(inner, 'VERSION')), true, '用户文件夹里带数据格式版本');
  assert.strictEqual(go(['export', '--data-dir', dir]).用户键, 首条档案id, '导出用户键 = 首条档案 id，迁移前后不变');
  go(['validate', '--data-dir', dir]);
});

test('迁移中断：留着 迁移中.json 和数据已挪一半的目录，下一次命令按清单续做完', (root) => {
  const { dir } = makeOldLayout(root, '旧人');
  const code = 'qq22';
  const inner = path.join(dir, '用户', '旧人_' + code);
  fs.mkdirSync(inner, { recursive: true });
  fs.renameSync(path.join(dir, 'data'), path.join(inner, 'data'));
  fs.writeFileSync(path.join(dir, '迁移中.json'), JSON.stringify({
    时间: '2026-12-09T00:00:00+08:00', 自: '单用户', 昵称: '旧人', 短码: code,
    目录: '用户/旧人_' + code, 挪入: ['照片', 'VERSION']
  }), 'utf8');

  go(['user', 'list', '--data-dir', dir]);
  const r = reg(dir);
  assert.strictEqual(r.当前, code, '续做后当前用户 = 计划里的短码');
  assert.ok(fs.existsSync(path.join(inner, '照片')), '清单里的其余项也挪完');
  assert.ok(fs.existsSync(path.join(inner, 'VERSION')));
  assert.strictEqual(fs.existsSync(path.join(dir, '迁移中.json')), false, '计划文件清掉');

  const again = go(['user', 'list', '--data-dir', dir]);
  assert.strictEqual(again.迁移, undefined, '已迁移的目录再跑不重复迁移');
  assert.strictEqual(reg(dir).当前, code, '注册表不被重写');
});

// ---------- 降级（说明 9.3 / 批次 12 §0.2：0.3.4 实测） ----------

test('降级：迁移后的目录用 0.3.4 的旧插件跑写入命令，只读不写（data_version_newer），目录原样', (root) => {
  // 从 git 取 v0.3.4 的插件文件（不解包 tar：Windows 上各家 tar 行为不一）
  const oldSkill = path.join(root, 'old034');
  const list = spawnSync('git', ['-C', REPO_ROOT, 'ls-tree', '-r', '--name-only', 'v0.3.4'], { encoding: 'utf8' });
  assert.strictEqual(list.status, 0, 'git ls-tree v0.3.4 失败：' + list.stderr);
  const files = list.stdout.split('\n').filter((n) => n.indexOf('plugins/bwh-blueweight/') === 0);
  assert.ok(files.length > 10, 'v0.3.4 文件清单异常');
  for (const name of files) {
    const show = spawnSync('git', ['-C', REPO_ROOT, 'show', 'v0.3.4:' + name]);
    assert.strictEqual(show.status, 0, 'git show 失败：' + name);
    const target = path.join(oldSkill, ...name.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, show.stdout);
  }
  const oldBw = path.join(oldSkill, 'plugins', 'bwh-blueweight', 'skills', 'bwh-blueweight', 'scripts', 'bw.js');

  const dir = path.join(root, '降级目录');
  go(['user', 'new', '--data-dir', dir, '--昵称', '旧人']);
  go(profileArgs(dir, '旧人'));
  const treeBefore = snapBytes(dir);

  const w = spawnSync(process.execPath, [oldBw, 'profile', 'set', '--data-dir', dir, '--昵称', '乱写'], { encoding: 'utf8' });
  assert.notStrictEqual(w.status, 0, '旧插件写入应当失败');
  const j = JSON.parse(w.stdout.trim());
  assert.strictEqual(j.ok, false);
  assert.strictEqual(j.error.code, 'data_version_newer', '旧插件看到根目录布局版本 2.0 只能读');
  assert.deepStrictEqual(snapBytes(dir), treeBefore, '写入被拒绝后目录一个字节都没变');

  const rd = spawnSync(process.execPath, [oldBw, 'ledger', '--data-dir', dir, '--日期', D], { encoding: 'utf8' });
  assert.strictEqual(rd.status, 0, '旧插件只读命令照常可用：' + rd.stdout);
  assert.strictEqual(JSON.parse(rd.stdout.trim()).ok, true);
});

// ---------- 两位用户（说明 9.4） ----------

test('没有当前用户：建好布局后写入报 NO_CURRENT_USER 并附名单；不建用户文件夹', (root) => {
  const dir = path.join(root, '空布局');
  go(['init', '--data-dir', dir]);
  const e = no(['meal', 'add', '--data-dir', dir, '--餐次', '午餐'], 'NO_CURRENT_USER');
  assert.deepStrictEqual(e.详情.名单, []);
  assert.strictEqual(fs.existsSync(path.join(dir, '用户')), false, '不建用户文件夹');
  // 只读命令照常用
  const cur = go(['user', 'current', '--data-dir', dir]);
  assert.strictEqual(cur.当前, null);
});

test('两位用户：user use 换人后写入落到对的文件夹；输出里的用户和实际文件夹一致', (root) => {
  const dir = path.join(root, '两人');
  const a = go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  const b = go(['user', 'new', '--data-dir', dir, '--昵称', '乙']);
  go(profileArgs(dir, '乙'));
  assert.strictEqual(reg(dir).当前, b.用户.短码);

  go(mealArgs(dir, '午餐', '乙的午餐', D + 'T12:00:00+08:00'));
  const list1 = go(['user', 'list', '--data-dir', dir]);
  assert.strictEqual(list1.用户数, 2);
  const rowA = list1.用户.find((u) => u.短码 === a.用户.短码);
  const rowB = list1.用户.find((u) => u.短码 === b.用户.短码);
  assert.strictEqual(rowA.记录条数, 1, '甲只有档案');
  assert.strictEqual(rowB.记录条数, 2, '乙有档案 + 一餐');
  assert.strictEqual(rowB.是否当前, true);

  go(['user', 'use', '--data-dir', dir, '--用户', '甲']);
  const m = go(mealArgs(dir, '晚餐', '甲的晚餐', D + 'T18:00:00+08:00'));
  assert.strictEqual(m.用户.昵称, '甲', '输出带当前用户');
  const textA = fs.readFileSync(path.join(udir(dir, a.用户.短码), 'data', '饮食.jsonl'), 'utf8');
  const textB = fs.readFileSync(path.join(udir(dir, b.用户.短码), 'data', '饮食.jsonl'), 'utf8');
  assert.ok(textA.includes('甲的晚餐'), '换人后写入落在甲的文件夹');
  assert.ok(!textB.includes('甲的晚餐'), '乙的文件夹里没有甲的晚餐');
  assert.strictEqual(currentDir(dir), udir(dir, a.用户.短码));
  // 用短码也能换人
  go(['user', 'use', '--data-dir', dir, '--用户', b.用户.短码]);
  assert.strictEqual(go(['user', 'current', '--data-dir', dir]).当前.昵称, '乙');
  no(['user', 'use', '--data-dir', dir, '--用户', '丙'], 'user_not_found');
  go(['validate', '--data-dir', dir]);
});

// ---------- 重名（说明 9.5） ----------

test('重名：只差空格或大小写的昵称不能新建；改昵称成别人的名字也被拒绝', (root) => {
  const dir = path.join(root, '重名');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  no(['user', 'new', '--data-dir', dir, '--昵称', ' 甲 '], 'user_exists');
  no(['user', 'new', '--data-dir', dir, '--昵称', '甲'], 'user_exists');
  go(['user', 'new', '--data-dir', dir, '--昵称', 'BOB']);
  go(profileArgs(dir, 'BOB'));
  no(['user', 'new', '--data-dir', dir, '--昵称', 'bob'], 'user_exists', '不分大小写');
  no(['user', 'new', '--data-dir', dir, '--昵称', 'Bob'], 'user_exists');
  // 改昵称成别人的名字：同样被 user_exists 拦下（当前用户是 BOB，改成甲）
  no(profileArgs(dir, '甲'), 'user_exists');
  const list = go(['user', 'list', '--data-dir', dir]);
  assert.strictEqual(list.用户数, 2, '被拦下的没有多出人');
  assert.strictEqual(go(['profile', 'get', '--data-dir', dir]).档案.昵称, 'BOB', '被拦下的改名没生效');
});

// ---------- 删除（说明 9.6） ----------

test('删除两步：预览不删；错码 / 过期 / 昵称不一致都不删；删对了文件夹和注册表项没了、当前置空、提示页、短码不复用、根目录日志只记短码', (root) => {
  const dir = path.join(root, '删除');
  const u = go(['user', 'new', '--data-dir', dir, '--昵称', '被删者']);
  go(profileArgs(dir, '被删者'));
  const img = path.join(root, '删.jpg');
  fs.writeFileSync(img, makeJpeg('2026:12:02 08:00:00', 'to-delete'));
  go(['weight', 'add', '--data-dir', dir, '--体脂率', '20', '--照片', img]);
  const code = u.用户.短码;
  const folder = udir(dir, code);

  const p1 = go(['user', 'delete', '--data-dir', dir, '--用户', '被删者']);
  assert.strictEqual(typeof p1.确认码, 'string');
  assert.strictEqual(p1.确认码.length, 6);
  assert.deepStrictEqual(p1.预览, { 记录条数: 2, 照片数: 1, 导出包数: 0 });
  assert.ok(fs.existsSync(folder), '第一步什么都不删');

  no(['user', 'delete', '--data-dir', dir, '--用户', '被删者', '--确认码', '000000', '--昵称确认', '被删者'], 'confirm_invalid');
  assert.ok(fs.existsSync(folder), '确认码不对不删');

  // 过期：把注册表里的过期时间改成过去
  const r1 = reg(dir);
  r1.待删除.过期 = '2026-01-01T00:00:00+08:00';
  fs.writeFileSync(path.join(dir, '用户.json'), JSON.stringify(r1, null, 2) + '\n', 'utf8');
  no(['user', 'delete', '--data-dir', dir, '--用户', '被删者', '--确认码', p1.确认码, '--昵称确认', '被删者'], 'confirm_expired');
  assert.ok(fs.existsSync(folder), '确认码过期不删');

  const p2 = go(['user', 'delete', '--data-dir', dir, '--用户', '被删者']);
  no(['user', 'delete', '--data-dir', dir, '--用户', '被删者', '--确认码', p2.确认码, '--昵称确认', '错名字'], 'nickname_mismatch');
  assert.ok(fs.existsSync(folder), '昵称不一致不删');

  const done = go(['user', 'delete', '--data-dir', dir, '--用户', '被删者', '--确认码', p2.确认码, '--昵称确认', '被删者']);
  assert.deepStrictEqual(done.已删除, { 短码: code });
  assert.strictEqual(fs.existsSync(folder), false, '用户文件夹删了');
  const r2 = reg(dir);
  assert.strictEqual(r2.用户.length, 0);
  assert.strictEqual(r2.当前, null, '删当前用户后当前置空');
  assert.ok(r2.已用短码.includes(code), '短码留档不复用');
  assert.strictEqual(fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8').includes('身份卡'), true, '查看页变成提示页');
  no(['meal', 'add', '--data-dir', dir, '--餐次', '午餐'], 'NO_CURRENT_USER', '删后写入报 NO_CURRENT_USER');

  // 根目录日志：有这次删除，只记短码、不记昵称
  const logDir = path.join(dir, '日志');
  const names = fs.readdirSync(logDir).filter((n) => /^调用-\d{4}-\d{2}\.jsonl$/.test(n));
  assert.ok(names.length, '根目录有调用日志');
  const logText = names.map((n) => fs.readFileSync(path.join(logDir, n), 'utf8')).join('');
  assert.ok(logText.includes('"user delete"') || logText.includes('user delete'), '日志记了删除命令');
  assert.ok(logText.includes(code), '日志里有短码');
  assert.ok(!logText.includes('被删者'), '被删者的昵称不进根目录日志');

  // 短码不复用
  const u2 = go(['user', 'new', '--data-dir', dir, '--昵称', '新人']);
  assert.notStrictEqual(u2.用户.短码, code);
});

test('删非当前用户：当前用户不变', (root) => {
  const dir = path.join(root, '删别人');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  go(['user', 'new', '--data-dir', dir, '--昵称', '乙']);
  go(profileArgs(dir, '乙'));
  const p = go(['user', 'delete', '--data-dir', dir, '--用户', '甲']);
  go(['user', 'delete', '--data-dir', dir, '--用户', '甲', '--确认码', p.确认码, '--昵称确认', '甲']);
  assert.strictEqual(go(['user', 'current', '--data-dir', dir]).当前.昵称, '乙');
});

// ---------- 导出（说明 9.7 / 说明 6 节） ----------

test('导出：默认当前用户；点名导别人不改当前；包里没有另一个人、没有 用户.json；manifest 用户键 = 首条档案 id', (root) => {
  const dir = path.join(root, '导出');
  const a = go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  const profA = go(profileArgs(dir, '甲'));
  go(mealArgs(dir, '午餐', '甲的午餐', D + 'T12:00:00+08:00'));
  go(['user', 'new', '--data-dir', dir, '--昵称', '乙']);
  const profB = go(profileArgs(dir, '乙'));
  const imgB = path.join(root, '乙的饭.jpg');
  fs.writeFileSync(imgB, makeJpeg('2026:12:03 18:00:00', 'yi-meal'));
  go([...mealArgs(dir, '晚餐', '乙的晚餐', D + 'T18:00:00+08:00'), '--照片', imgB, '--照片类别', '晚餐']);
  go(['user', 'use', '--data-dir', dir, '--用户', '甲']);

  const e1 = go(['export', '--data-dir', dir]);
  assert.strictEqual(e1.用户.昵称, '甲');
  assert.strictEqual(e1.用户键, profA.记录.id, '用户键 = 首条档案 id');
  assert.strictEqual(path.dirname(e1.包), path.join(udir(dir, a.用户.短码), '导出'));
  assert.notStrictEqual(e1.用户键, profB.记录.id);

  const zip1 = readZip(fs.readFileSync(e1.包));
  const names1 = Object.keys(zip1);
  assert.ok(!names1.includes('用户.json'), '包里不带 用户.json');
  assert.ok(names1.some((n) => n.startsWith('1-记录/data/饮食.jsonl')));
  assert.ok(names1.includes('manifest.json') && names1.includes('README.txt') && names1.some((n) => n.startsWith('3-环境/')));
  assert.ok(!names1.some((n) => n.startsWith('4-照片/')), '默认不带照片');
  const text1 = names1.filter((n) => !n.endsWith('.jpg')).map((n) => zip1[n].toString('utf8')).join('');
  assert.ok(text1.includes('甲的午餐'), '甲的包里有甲的记录');
  assert.ok(!text1.includes('乙的晚餐'), '甲的包里没有乙的记录');
  assert.ok(!text1.includes('乙'), '乙的昵称一个字都不出现');

  const e2 = go(['export', '--data-dir', dir, '--用户', '乙', '--照片']);
  assert.strictEqual(e2.用户.昵称, '乙');
  const codeB = go(['user', 'list', '--data-dir', dir]).用户.find((u) => u.昵称 === '乙').短码;
  assert.strictEqual(path.dirname(e2.包), path.join(udir(dir, codeB), '导出'));
  assert.strictEqual(go(['user', 'current', '--data-dir', dir]).当前.昵称, '甲', '点名导别人不改当前用户');
  const zip2 = readZip(fs.readFileSync(e2.包));
  const names2 = Object.keys(zip2);
  assert.ok(!names2.includes('用户.json'));
  assert.ok(names2.some((n) => n.startsWith('4-照片/')), '--照片 带上照片层');
  const text2 = names2.filter((n) => !n.endsWith('.jpg')).map((n) => zip2[n].toString('utf8')).join('');
  assert.ok(text2.includes('乙的晚餐'));
  assert.ok(!text2.includes('甲的午餐'), '乙的包里没有甲的记录');

  // 导出（点名乙）的调用日志写在乙的文件夹里，不在甲的
  const logDirB = path.join(udir(dir, codeB), '日志');
  const logB = fs.readdirSync(logDirB)
    .filter((n) => /^调用-\d{4}-\d{2}\.jsonl$/.test(n)).map((n) => fs.readFileSync(path.join(logDirB, n), 'utf8')).join('');
  assert.ok(logB.includes('export'), '被点名用户的日志里有这次导出');
});

// ---------- 查看页与头像（说明 9.8） ----------

test('查看页：换人后根目录外壳指向新用户的数据文件；两人时页头小字不列别人的名字（模板守卫）；本机换头像的存储键按用户键分开', (root) => {
  const dir = path.join(root, '查看页');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  go(['user', 'new', '--data-dir', dir, '--昵称', '乙']);
  go(profileArgs(dir, '乙'));

  const shell = () => fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8');
  const srcOf = (html) => decodeURIComponent(/^<script src="([^"]+)" charset="utf-8"><\/script>$/m.exec(html)[1]);
  assert.strictEqual(srcOf(shell()), path.posix.join('用户', '乙_' + reg(dir).当前, '派生', '查看页数据.js'), '换人后外壳指向当前用户');

  const data = h.viewFiles(dir).data;
  assert.strictEqual(data.用户.用户数, 2);
  assert.strictEqual(data.用户.多用户, true);
  assert.strictEqual(data.用户.短码, reg(dir).当前);

  // 页头小字：不列其他人的名字（模板里只有「本机共 N 位」这一句，名字不存在页头）
  const tpl = readSkill('templates/健康面板.html');
  assert.ok(tpl.includes('本机共 '), '模板有「本机共 N 位」小字');
  assert.ok(tpl.includes('换人请拍身份卡'));
  const uline = /el\('div', 'dim', '([^']+)'/.exec(tpl);
  assert.ok(uline && uline[1].includes('本机共'), '小字模板句固定');
  assert.ok(!uline[1].includes('昵称') && !uline[1].includes('who.昵称'), '小字里不出现任何人的昵称');

  // 本机换头像：存储键按用户键分开（用户键 = 首条档案 id），旧键搬一次
  assert.ok(tpl.includes("BASE + ':' + String(user)"), '头像存储键带用户键后缀');
  assert.ok(tpl.includes('store.set(USER, oldVal)') && tpl.includes('store.clear(null)'), '旧键搬一次后清掉');

  // 一位用户时不写「本机共 N 位」的提示（用户数 1 → 多用户 false）
  const p = go(['user', 'delete', '--data-dir', dir, '--用户', '乙']);
  go(['user', 'delete', '--data-dir', dir, '--用户', '乙', '--确认码', p.确认码, '--昵称确认', '乙']);
  const d1 = h.viewFiles(dir);
  assert.strictEqual(d1.data.用户.用户数, 1);
  assert.strictEqual(d1.data.用户.多用户, false);
});

// R1 甲-1：照片路径相对面板外壳（带 用户/<昵称>_<短码>/ 前缀）。两位用户、中文昵称、
// 数据根目录带中文和空格（第二遍跑 BWH_TEST_TMP 时整个临时目录都在中文 + 空格路径下）；
// 生成面板后解析出每个照片地址，确认磁盘上文件存在；换人后外壳换指向、各自前缀不变。
test('两位用户的照片路径相对外壳：数据文件里的照片带 用户/<昵称>_<短码>/ 前缀、磁盘上找得到；中文昵称、路径带中文和空格；换人后外壳换指向、各自前缀不变', (root) => {
  const dir = path.join(root, '数据 目录');
  const photo = (name, dt) => { const f = path.join(root, name + '.jpg'); fs.writeFileSync(f, makeJpeg(dt, name)); return f; };
  const mealPhoto = (img) => ['meal', 'add', '--data-dir', dir, '--餐次', '早餐', '--识别', '豆浆鸡蛋',
    '--能量', '2', '--蛋白', '1', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '1',
    '--来源', '照片', '--照片', img, '--自检-触发第二次', 'false', '--份量状态', '完整'];
  go(['user', 'new', '--data-dir', dir, '--昵称', '小明'], { BWH_NOW: '2026-12-01T09:00:00+08:00' });
  go(profileArgs(dir, '小明'), { BWH_NOW: '2026-12-01T09:05:00+08:00' });
  go(mealPhoto(photo('早餐原图_小明', '2026:12:03 08:10:00')), { BWH_NOW: '2026-12-03T09:00:00+08:00' });
  go(['user', 'new', '--data-dir', dir, '--昵称', '小红'], { BWH_NOW: '2026-12-03T09:30:00+08:00' });
  go(profileArgs(dir, '小红'), { BWH_NOW: '2026-12-03T09:35:00+08:00' });
  go(mealPhoto(photo('午餐原图_小红', '2026:12:03 12:30:00')), { BWH_NOW: '2026-12-03T13:00:00+08:00' });

  // 注册表条目不带昵称（昵称在各自的档案里），按目录名 用户/<昵称>_<短码> 对
  const codeOf = (name) => {
    const e = reg(dir).用户.find((u) => u.目录.split('/').pop().startsWith(name + '_'));
    assert.ok(e, '注册表里有 ' + name);
    return e.短码;
  };
  const codeA = codeOf('小明');
  const codeB = codeOf('小红');
  const dirA = udir(dir, codeA);
  const dirB = udir(dir, codeB);
  const shellSrc = () => decodeURIComponent(/^<script src="([^"]+)" charset="utf-8"><\/script>$/m.exec(fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8'))[1]);
  const readData = (uDir) => h.parseViewData(fs.readFileSync(path.join(uDir, '派生', '查看页数据.js'), 'utf8'));
  const check = (uDir, name, code) => {
    const data = readData(uDir);
    const prefix = path.relative(dir, uDir).split(path.sep).join('/');
    assert.strictEqual(prefix, path.posix.join('用户', name + '_' + code), '前缀 = 用户/<昵称>_<短码>');
    const rels = data.账本['2026-12-03'].已摄入.各餐[0].照片;
    assert.ok(rels.length >= 1, name + ' 的这一餐带照片');
    for (const f of rels) {
      assert.ok(f.startsWith(prefix + '/'), '照片路径带用户文件夹前缀：' + f);
      assert.ok(fs.existsSync(path.join(dir, ...f.split('/'))), '照片按外壳相对路径应能找到：' + f);
    }
  };
  // 当前是 小红：外壳指向小红的数据文件；两人的数据文件照片都带各自前缀
  assert.ok(shellSrc().includes(path.posix.join('用户', '小红_' + codeB, '派生', '查看页数据.js')), '外壳指向当前用户');
  check(dirA, '小明', codeA);
  check(dirB, '小红', codeB);
  // 换回 小明：外壳换指向，两人的数据文件各自前缀不变
  go(['user', 'use', '--data-dir', dir, '--用户', '小明'], { BWH_NOW: '2026-12-03T14:00:00+08:00' });
  assert.ok(shellSrc().includes(path.posix.join('用户', '小明_' + codeA, '派生', '查看页数据.js')), '换人后外壳指向新当前用户');
  check(dirA, '小明', codeA);
  check(dirB, '小红', codeB);
});

// ---------- 注册表损坏（说明 9.9） ----------

test('注册表损坏：自动按用户文件夹扫描重建，当前置空；重建后拍身份卡（user use）能定回当前', (root) => {
  const dir = path.join(root, '坏注册表');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  go(['user', 'new', '--data-dir', dir, '--昵称', '乙']);
  go(profileArgs(dir, '乙'));
  fs.writeFileSync(path.join(dir, '用户.json'), '{这不是合法 JSON', 'utf8');

  const list = go(['user', 'list', '--data-dir', dir]);
  assert.strictEqual(list.用户数, 2, '按文件夹重建出两个人');
  assert.strictEqual(list.当前, null, '当前置空');
  const r = reg(dir);
  assert.ok(r.重建 && r.重建.说明.includes('损坏'), '注册表带重建说明');
  no(['meal', 'add', '--data-dir', dir, '--餐次', '午餐'], 'NO_CURRENT_USER', '没有当前用户，写入报 NO_CURRENT_USER');

  go(['user', 'use', '--data-dir', dir, '--用户', '甲']);
  assert.strictEqual(go(['user', 'current', '--data-dir', dir]).当前.昵称, '甲', '拍身份卡换人定回当前');
  go(['validate', '--data-dir', dir]);
});

// ---------- 往返（批次 12 验收 2 的插件侧） ----------

test('往返：旧布局 → 迁移 → 新昵称身份卡新建第二位 → 换人各记几条 → 各自导出：两个用户键不同，第一位的键与迁移前一致', (root) => {
  const { dir, 首条档案id } = makeOldLayout(root, '旧人');
  go(['user', 'list', '--data-dir', dir]); // 触发迁移
  assert.strictEqual(reg(dir).当前 !== null, true);

  const second = go(['user', 'new', '--data-dir', dir, '--昵称', '新人']);
  go(profileArgs(dir, '新人'));
  go(mealArgs(dir, '午餐', '新人的午餐', D + 'T12:00:00+08:00'));
  go(['user', 'use', '--data-dir', dir, '--用户', '旧人']);
  go(mealArgs(dir, '晚餐', '旧人的晚餐', D + 'T18:00:00+08:00'));

  const e1 = go(['export', '--data-dir', dir]);
  assert.strictEqual(e1.用户键, 首条档案id, '第一位（迁移来的）用户键与迁移前一致');
  const e2 = go(['export', '--data-dir', dir, '--用户', '新人']);
  assert.notStrictEqual(e1.用户键, e2.用户键, '两个人的导出包用户键不同');
  // 入库（CardS 侧工具）不在本套件：两键不同，在库里自然是两个用户 id（批次 11 对齐）
});

// ---------- 面板卡（0.3.8 §5 / §8.2） ----------

test('bw panel：五个页签的返回与锚点；无面板文件时自动重建；今天三项状态词与 ledger 同口径；没有当前用户报 NO_CURRENT_USER', (root) => {
  const dir = path.join(root, '面板卡');
  go(['user', 'new', '--data-dir', dir, '--昵称', '甲']);
  go(profileArgs(dir, '甲'));
  go(mealArgs(dir, '午餐', '甲的午餐', D + 'T12:00:00+08:00'));

  const shell = path.join(dir, '健康面板.html');
  const p0 = go(['panel', '--data-dir', dir]);
  assert.strictEqual(p0.查看页, shell, '默认「今天」不带锚点');
  assert.strictEqual(p0.锚点, null);
  assert.strictEqual(p0.打开页, null);
  assert.strictEqual(p0.用户.昵称, '甲');
  assert.strictEqual(p0.用户数, 1);
  // 「今天」也是合法页签，锚点 today；不带 --页 时默认今天、不给锚点
  const tabs = { 今天: 'today', 建议: 'week', 记录: 'records', 体重: 'weight', 运动: 'exercise' };
  for (const [页, 锚点] of Object.entries(tabs)) {
    const p = go(['panel', '--data-dir', dir, '--页', 页]);
    assert.strictEqual(p.锚点, 锚点);
    assert.strictEqual(p.查看页, 锚点 ? shell + '#' + 锚点 : shell);
    assert.strictEqual(p.打开页, 页);
  }
  no(['panel', '--data-dir', dir, '--页', '趋势'], 'invalid_arg');

  // 今天三项状态词和 ledger 当天同一份
  const day = go(['ledger', '--data-dir', dir, '--日期', D]);
  const words = Object.keys(day.面板.三条).map((k) => ({ 项: k, 词: day.面板.三条[k].词, 色: day.面板.三条[k].色 }));
  assert.deepStrictEqual(p0.今天, words);

  // 面板文件缺失：panel 自己重建（实时防护下用 rmStable，防删除挂起）
  h.rmStable(shell);
  assert.strictEqual(fs.existsSync(shell), false);
  go(['panel', '--data-dir', dir]);
  assert.strictEqual(fs.existsSync(shell), true, 'panel 重建了外壳');

  const empty = path.join(root, '面板卡无用户');
  go(['init', '--data-dir', empty]);
  no(['panel', '--data-dir', empty], 'NO_CURRENT_USER');
});

// ---------- skill 文字守卫（0.3.8 §8.2：本机只能守文字层，交互层列「负责人真机确认」） ----------

test('文字守卫：启动卡已开放走 user new；身份卡三种情况；面板卡细则；只发营养卡 / 只发体重卡只问一句；明天怎么调整按需生成', () => {
  const skill = readSkill('SKILL.md');
  // description 触发词
  assert.ok(skill.includes('装好了') && skill.includes('开始建档'), 'description 带装完触发词');
  assert.ok(skill.includes('看看我的状态') && skill.includes('看明天的调整建议') && skill.includes('看记录'), 'description 带面板卡触发词');
  // 按卡处理表
  assert.ok(/\| 启动卡 \| 已开放 \|/.test(skill), '启动卡已开放');
  assert.ok(/\| 健康面板卡 \| 已开放 \|/.test(skill), '面板卡入表');
  assert.ok(skill.includes('project/建档.md') && skill.includes('project/用户管理.md') && skill.includes('project/面板卡.md'));
  assert.ok(!skill.includes('启动卡例外'), '未开放回复不再给启动卡留例外');
  // 明天怎么调整：按需生成，不再挂在「今天就这些了」
  assert.ok(skill.includes('按需生成'), '明天怎么调整按需生成');
  assert.ok(!skill.includes('顺带写一次'), '不再顺带写');

  const startup = readSkill('project/启动卡.md');
  assert.ok(startup.includes('状态：已开放') && startup.includes('user new') && startup.includes('建档.md'));
  assert.ok(!startup.includes('还没有开放'));

  const identity = readSkill('project/身份卡.md');
  for (const s of ['user list', 'user use', 'user new', '新开一套', '改名为 X', '换人请拍一下', '建档.md']) {
    assert.ok(identity.includes(s), '身份卡细则含：' + s);
  }

  const usersMd = readSkill('project/用户管理.md');
  assert.ok(usersMd.includes('记在 A 名下') && usersMd.includes('确认码') && usersMd.includes('bw export') && usersMd.includes('不复用'));

  const panelMd = readSkill('project/面板卡.md');
  for (const s of ['bw panel', '#week', '#records', '#weight', '明天怎么调整', 'plan add', '只读']) {
    assert.ok(panelMd.includes(s), '面板卡细则含：' + s);
  }

  const nutri = readSkill('project/营养卡.md');
  assert.ok(nutri.includes('这一餐吃了什么？发照片或者说一说都行'), '只发营养卡只问一句');
  assert.ok(!nutri.includes('不做周回顾') && !nutri.includes('运行 `bw ledger --日期` 当天'), '不再回顾当天');

  const weightMd = readSkill('project/体重卡.md');
  assert.ok(weightMd.includes('今天多少公斤？'), '只发体重卡只问一句');
  assert.ok(!weightMd.includes('最近 30 天记了'), '不再展示最近变化');

  const quick = readSkill('references/记一餐速查.md');
  assert.ok(quick.includes('这一餐吃了什么？发照片或者说一说都行'), '速查同步只问一句');

  const cards = JSON.parse(readSkill('config/cards.json'));
  const panel = cards.cards.find((c) => c.key === 'panel');
  assert.ok(panel && panel.id === 'BWH-BLUEWEIGHT-08' && panel.name === '健康面板卡' && panel.phase === '本期', 'cards.json 有 08 健康面板卡');

  const setup = readSkill('project/建档.md');
  // 0.3.13 建档一轮问完（bw start + bw onboard），「分轮提问」的叫法随流程一起改成「一轮问完」
  assert.ok(setup.includes('一轮问完') && setup.includes('bw pace') && setup.includes('头像'), '建档.md 是抽出来的共用细则');
});

t.done();
