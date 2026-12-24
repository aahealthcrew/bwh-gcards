#!/usr/bin/env node
'use strict';
// 测试用假数，没有健康含义。
// BWH BlueWeight 首期测试，按首期验收排列：①～⑩ 是留用的十条编号（第 10 条「不出现数值目标」删了，编号空着不补），
// 另外四条验收（计算和课程例子一致、极端例子档位顺序、建议不超单日上限、全天判断只在确认后做）在 tests/营养卡/run.js；
// 之后加的验收在文件后面各自成段（写入后自动重建、静态文本检查等）。
// 十条以外、首期命令依赖的行为放在后面「首期数据层的其他检查」里。
// ⑤ 验收的是对话，脚本测不了对话，这里只做静态检查，要人工在对话里验收；
// ⑥ 里「浏览器里打开看得到」也要人工验收，这里只查生成出来的页面。
// 第二期的测试在 tests/第二期/run.js，可以不跑。
// 运行：node tests/run.js。环境变量 BWH_TEST_TMP 指定时，临时目录建在它下面（放在含中文和空格的路径下把三套测试各跑一遍）。

const { spawnSync } = require('child_process');
const h = require('./helpers');
const { rmStable, assert, fs, path, vm, ok, fail, makeJpeg, readTree, readSkill, suite, profileBaseArgs, SKILL_DIR, REPO_ROOT, runBw, NOW, viewFiles, parseViewData, ud } = h;
const t = suite('BlueWeight 首期测试');
const test = t.test;

// 一餐的参数（假数）。est 是 [能量, 蛋白, 碳水, 脂肪, 膳食纤维]；extra 接在后面。
// 来源默认是「文字」；extra 里自己写了 --来源 就用 extra 里的。
// --自检-触发第二次 每次必传（脚本强制）：这里默认带上没触发的值；
// 专门测漏传、传别的值的，extra 里自己写（写了就不重复加）。
function mealArgs(dir, meal, name, est, extra) {
  const [en, pr, ca, fa, fi] = est.map(String); // est 允许直接写数字，这里统一成字符串（spawnSync 只收字符串）
  const rest = extra || [];
  const source = rest.includes('--来源') ? [] : ['--来源', '文字'];
  const selfCheck = rest.includes('--自检-触发第二次') ? [] : ['--自检-触发第二次', 'false'];
  const portion = rest.includes('--份量状态') ? [] : ['--份量状态', '完整'];
  return ['meal', 'add', '--data-dir', dir, '--餐次', meal, '--识别', name,
    '--能量', en, '--蛋白', pr, '--碳水', ca, '--脂肪', fa, '--膳食纤维', fi, ...source, ...rest, ...selfCheck, ...portion];
}

// 读出健康面板的外壳（html）、数据文件（js）和数据文件里的数据（data）。
// 写入命令成功时健康面板已经自动重建，这里读的就是上一次写入留下的结果
function viewData(dir) {
  return viewFiles(dir);
}

// ledger 等命令的输出带多用户的「用户」「用户数」两个顶层键（bw.js 给每条输出都补上）；
// 页面账本、派生账本文件里没有这两个键。整对象比对时把命令输出剥掉再比。
function noUser(x) {
  const o = Object.assign({}, x);
  delete o.用户;
  delete o.用户数;
  return o;
}

// 外链检查：只查真正的资源引用（src= / href= / url() / @import 后面跟 http(s)）。
// 内联的 pixel.css 第 6 行注释里写着 CDN 网址（纯文本），一刀切 /https?:\/\// 会误伤，注释不算资源引用。
const EXTERNAL_REF_RE = /((src|href)\s*=\s*["']?\s*https?:|url\(\s*["']?https?:|@import\s+["']?https?:)/i;

// ---------- 首期验收（①～⑩ 十条编号） ----------

// ① 同一批照片换不同的发送顺序，记录结果相同
test('① 同一批记录换个写入顺序，当天的记录相同', (root) => {
  const dirA = path.join(root, '顺序甲');
  const dirB = path.join(root, '顺序乙');
  const entries = [
    ['meal', 'add', '--餐次', '早餐', '--识别', '早', '--蛋白类', '1', '--主食', '1', '--能量', '2', '--蛋白', '1', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '1', '--来源', '文字', '--发生时间', '2026-12-03T08:00:00+08:00', '--时间来源', '用户说明', '--自检-触发第二次', 'false', '--份量状态', '完整'],
    ['meal', 'add', '--餐次', '午餐', '--识别', '午', '--蛋白类', '2', '--蔬菜', '1', '--能量', '4', '--蛋白', '3', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '2', '--来源', '文字', '--发生时间', '2026-12-03T12:30:00+08:00', '--时间来源', '用户说明', '--自检-触发第二次', 'false', '--份量状态', '完整'],
    ['meal', 'add', '--餐次', '晚餐', '--识别', '晚', '--蛋白类', '1', '--水果', '1', '--能量', '3', '--蛋白', '2', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '文字', '--发生时间', '2026-12-03T18:30:00+08:00', '--时间来源', '用户说明', '--自检-触发第二次', 'false', '--份量状态', '完整'],
    ['product', 'add', '--产品', '深蓝', '--发生时间', '2026-12-03T15:00:00+08:00', '--时间来源', '用户说明'],
    ['product', 'add', '--产品', '浅蓝', '--发生时间', '2026-12-03T16:00:00+08:00', '--时间来源', '用户说明']
  ];
  const orderA = [0, 1, 2, 3, 4];
  const orderB = [2, 4, 0, 3, 1];
  for (const i of orderA) ok([...entries[i], '--data-dir', dirA]);
  for (const i of orderB) ok([...entries[i], '--data-dir', dirB]);

  // 记录编号里带随机数，比较时去掉；其余字段逐项相同。按发生时间排好再比。
  const dayRecords = (dir) => ok(['list', '--data-dir', dir, '--日期', '2026-12-03']).记录
    .map((r) => { const c = Object.assign({}, r); delete c.id; return c; })
    .sort((x, y) => (x.发生时间 < y.发生时间 ? -1 : x.发生时间 > y.发生时间 ? 1 : 0));
  const a = dayRecords(dirA);
  assert.deepStrictEqual(a, dayRecords(dirB));
  assert.deepStrictEqual(a.map((r) => r.餐次 || r.产品), ['早餐', '午餐', '深蓝', '浅蓝', '晚餐']);
  assert.deepStrictEqual(a.filter((r) => r.类型 === '饮食').map((r) => r.估算), [
    { 能量: 2, 蛋白: 1, 碳水: 2, 脂肪: 1, 膳食纤维: 1 },
    { 能量: 4, 蛋白: 3, 碳水: 2, 脂肪: 1, 膳食纤维: 2 },
    { 能量: 3, 蛋白: 2, 碳水: 1, 脂肪: 1, 膳食纤维: 1 }
  ]);
  ok(['validate', '--data-dir', dirA]);
  ok(['validate', '--data-dir', dirB]);
});

// ② 拍 3 张深蓝卡，记 3 份
test('② 同一张深蓝卡发 3 次：记 3 份，不去重', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const card = path.join(root, '深蓝卡原图.jpg');
  fs.writeFileSync(card, makeJpeg('2026:12:03 15:20:00', 'card-1'));
  for (let i = 1; i <= 3; i++) {
    const p = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', card]);
    assert.strictEqual(p.记录.份数, 1);
    assert.strictEqual(p.记录.时间来源, '推定', '0.3.16 起不读拍摄时间，按收到消息的时间记（v1.0 §4.1）');
    assert.strictEqual(p.记录.服用方式, '自行服用');
    assert.strictEqual(p.记录.照片[0], `照片/2026-12-04/1000_深蓝卡_0${i}.jpg`, '照片按收到时间的归属日期归档');
  }
  const rows = ok(['list', '--data-dir', dir, '--类型', '产品服用']).记录;
  assert.strictEqual(rows.length, 3);
  assert.deepStrictEqual(rows.map((r) => r.份数), [1, 1, 1]);
  assert.strictEqual(new Set(rows.map((r) => r.id)).size, 3);
  assert.strictEqual(fs.readdirSync(path.join(ud(dir), '照片', '2026-12-04')).length, 3);
  ok(['validate', '--data-dir', dir]);
});

// ③ 产品卡的时间一律用收到消息的时间（0.3.16，v1.0 §4.1）；显式传时间的行为不变
test('③ 产品卡的饮用时间不读照片拍摄时间，按收到消息的时间记、标推定；用户说了时间用用户说的；显式传时间的行为不变', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const cardExif = path.join(root, '深蓝卡原图.jpg');
  const cardNoExif = path.join(root, '无时间产品卡.jpg');
  fs.writeFileSync(cardExif, makeJpeg('2026:12:03 15:20:00', 'card-1'));
  fs.writeFileSync(cardNoExif, makeJpeg(null, 'card-2'));

  // 有拍摄时间：也不再读（EXIF 里的 12-03 15:20 不用），按收到时间记推定
  const p1 = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', cardExif]);
  assert.strictEqual(p1.记录.时间来源, '推定');
  assert.ok(p1.记录.发生时间.startsWith('2026-12-04T10:00:00'), '按收到消息的时间（BWH_NOW）记');
  assert.strictEqual(p1.记录.照片[0], '照片/2026-12-04/1000_深蓝卡_01.jpg');

  // 没有拍摄时间：同样按收到时间记、标推定，返回「时间一句」
  const pNo = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', cardNoExif]);
  assert.strictEqual(pNo.记录.时间来源, '推定');
  assert.ok(pNo.记录.发生时间.startsWith('2026-12-04T10:00:00'), '按收到消息的时间（BWH_NOW）记');
  assert.strictEqual(pNo.记在几点, '10:00');
  assert.ok(pNo.时间一句.includes('10:00'), '时间一句里带着钟点：' + pNo.时间一句);
  assert.ok(pNo.时间一句.indexOf('拍摄时间') === -1, '时间一句不再提拍摄时间：' + pNo.时间一句);
  assert.strictEqual(pNo.推定原因, '用户没说时间，按收到消息的时间记');
  // 显式传时间：行为不变。问到了记「用户说明」；用户同意估一个记「推定」
  const p2 = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', cardNoExif, '--发生时间', '2026-12-03T16:00:00+08:00', '--时间来源', '用户说明']);
  assert.strictEqual(p2.记录.时间来源, '用户说明');
  assert.ok(p2.记录.发生时间.startsWith('2026-12-03T16:00:00'));
  assert.strictEqual(p2.时间一句, undefined, '显式传时间不带「时间一句」');
  const p3 = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', cardNoExif, '--发生时间', '2026-12-03T16:30:00+08:00', '--时间来源', '推定']);
  assert.strictEqual(p3.记录.时间来源, '推定');

  // 用户说了时间：以用户说的为准，照片不再参与
  const p4 = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', cardExif, '--发生时间', '2026-12-03T17:30:00+08:00', '--时间来源', '用户说明']);
  assert.strictEqual(p4.记录.时间来源, '用户说明');
  assert.ok(p4.记录.发生时间.startsWith('2026-12-03T17:30:00'));

  ok(['validate', '--data-dir', dir]);
});

// ④ 补录、更正后，原记录仍在，读取以更正后为准
test('④ 补录、更正以后原记录还在，读取以更正后的为准', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  // 档案：建档 → 修改 → 更正最早的快照（不能盖掉更新的档案）
  const p1 = ok(profileBaseArgs(dir), { BWH_NOW: '2026-12-01T09:00:00+08:00' });
  const p2 = ok(['profile', 'set', '--data-dir', dir, '--当前体重', '4', '--变更说明', '第二周'], { BWH_NOW: '2026-12-03T09:00:00+08:00' });
  assert.strictEqual(p2.记录.昵称, '测试甲');
  assert.strictEqual(p2.记录.当前体重, 4);
  assert.strictEqual(p2.记录.更正自, null);
  ok(['correct', '--data-dir', dir, '--id', p1.记录.id, '--运动习惯', '改后的旧记录'], { BWH_NOW: '2026-12-04T09:00:00+08:00' });
  const curP = ok(['profile', 'get', '--data-dir', dir]);
  assert.strictEqual(curP.档案.id, p2.记录.id, '更正旧档案快照不能盖掉更新的档案');
  assert.strictEqual(curP.历史条数, 2);
  const hist = ok(['profile', 'get', '--data-dir', dir, '--历史']).历史;
  assert.strictEqual(hist.length, 2);
  assert.strictEqual(hist[0].更正自, p1.记录.id, '历史里看到的是更正后的那条');
  assert.strictEqual(hist[0].运动习惯, '改后的旧记录');

  // 餐食：写入 → 更正。原行一个字都没动，读取以更正后的为准
  const m1 = ok(mealArgs(dir, '午餐', '原午餐', [3, 1, 1, 1, 1], ['--发生时间', '2026-12-03T12:00:00+08:00', '--时间来源', '用户说明']));
  const beforeRaw = fs.readFileSync(path.join(ud(dir), 'data', '饮食.jsonl'), 'utf8');
  const m2 = ok(['correct', '--data-dir', dir, '--id', m1.记录.id, '--能量', '8', '--识别', '改后午餐']);
  const afterRaw = fs.readFileSync(path.join(ud(dir), 'data', '饮食.jsonl'), 'utf8');
  assert.strictEqual(afterRaw.startsWith(beforeRaw), true, '更正时旧行一个字都不能动');
  assert.strictEqual(m2.记录.更正自, m1.记录.id);
  // 同一条不能更正两次
  fail(['correct', '--data-dir', dir, '--id', m1.记录.id, '--能量', '9'], 'already_corrected');
  const gotOld = ok(['get', '--data-dir', dir, '--id', m1.记录.id]);
  assert.strictEqual(gotOld.记录.当前状态, '已更正');
  assert.strictEqual(gotOld.最新有效编号, m2.记录.id);
  // 平时列出的是更正后的那一条；要查历史时加 --含已更正
  let meals = ok(['list', '--data-dir', dir, '--类型', '饮食']).记录;
  assert.deepStrictEqual(meals.map((x) => x.id), [m2.记录.id]);
  assert.strictEqual(meals[0].识别, '改后午餐');
  assert.strictEqual(meals[0].估算.能量, 8);
  const withOld = ok(['list', '--data-dir', dir, '--类型', '饮食', '--含已更正']).记录;
  assert.deepStrictEqual(withOld.map((x) => x.当前状态), ['已更正', '有效']);

  // 补录：过了饭点再补记一餐，只在后面追加一行，原有记录不动
  ok(mealArgs(dir, '早餐', '补记的早餐', [1, 1, 1, 1, 1], ['--发生时间', '2026-12-03T08:00:00+08:00', '--时间来源', '用户说明']));
  assert.strictEqual(fs.readFileSync(path.join(ud(dir), 'data', '饮食.jsonl'), 'utf8').startsWith(afterRaw), true, '补录不能改动已有的行');
  meals = ok(['list', '--data-dir', dir, '--类型', '饮食']).记录;
  assert.deepStrictEqual(meals.map((x) => x.识别), ['改后午餐', '补记的早餐']);

  // 更正带照片的餐食并改餐次：提示原照片未改名
  const imgKeep = path.join(root, '保留原图.jpg');
  fs.writeFileSync(imgKeep, makeJpeg('2026:12:04 12:10:00', 'keep-photo'));
  // 估算按单餐线以上的假数（蛋白 30、纤维 9 都在线上）：这一条测的是补录和更正，不让这餐真触发单餐建议
  const mWithPhoto = ok(mealArgs(dir, '午餐', '带图餐', [3, 30, 1, 1, 9], ['--来源', '照片', '--照片', imgKeep]), { BWH_NOW: '2026-12-04T12:15:00+08:00' });
  const mRenamed = ok(['correct', '--data-dir', dir, '--id', mWithPhoto.记录.id, '--餐次', '加餐'], { BWH_NOW: '2026-12-04T12:20:00+08:00' });
  assert.ok(mRenamed.提示 && mRenamed.提示.includes('没有移动或改名'));

  // validate 标出已更正记录；健康面板也标出（上面那次更正写完已经自动重建，没有另外运行 view）
  // （档案 3 条：p1、p2、p1 的更正；饮食 5 条：m1、m2、补录、带图餐、它的更正）
  const valRes = ok(['validate', '--data-dir', dir]);
  assert.strictEqual(valRes.记录总数, 8);
  assert.strictEqual(valRes.已更正条数, 3);
  assert.strictEqual(valRes.有效记录数, 5);
  assert.ok(valRes.已更正记录.some((x) => x.id === m1.记录.id && x.当前状态 === '已更正' && x.被更正为 === m2.记录.id));
  const corDay = viewData(dir).data.已更正['2026-12-03'] || [];
  assert.ok(corDay.some((x) => x.id === m1.记录.id && x.当前状态 === '已更正' && x.被更正为 === m2.记录.id));
});

// ⑤ 用户提到 GLP-1 以外的药物，回复免责语，不写入记录（对话层；这里只做静态检查）
// --单品 列序（0.3.19 修复）：以速查为准统一为 名称|份量|能量|蛋白|膳食纤维|碳水|脂肪|把握|拿不准在哪
test('--单品 列序以速查为准：米饭|一碗|175|4|0.5|39|0.6|高| 必须存 碳水39 / 脂肪0.6 / 膳食纤维0.5；两行单品按速查序逐项加总', (root) => {
  const dir = path.join(root, 'item-order');
  const now = { BWH_NOW: '2026-12-26T12:15:00+08:00' };
  const r1 = ok(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '米饭一碗',
    '--单品', '米饭|一碗|175|4|0.5|39|0.6|高|',
    '--来源', '文字', '--自检-触发第二次', 'false', '--份量状态', '完整'], now);
  assert.strictEqual(r1.记录.估算.能量, 175);
  assert.strictEqual(r1.记录.估算.蛋白, 4);
  assert.strictEqual(r1.记录.估算.膳食纤维, 0.5, '膳食纤维在第 5 格（速查序）');
  assert.strictEqual(r1.记录.估算.碳水, 39, '碳水在第 6 格（速查序）');
  assert.strictEqual(r1.记录.估算.脂肪, 0.6, '脂肪在第 7 格（速查序）');
  // 速查示例同款两行（含第 9 格「拿不准在哪」），按速查序逐项加总：能量280 / 蛋白24 / 膳食纤维0.5 / 碳水39.5 / 脂肪5.3
  const r2 = ok(['meal', 'add', '--data-dir', dir, '--餐次', '晚餐', '--识别', '米饭一碗；清蒸鲈鱼半条',
    '--单品', '米饭|一碗|175|4|0.5|39|0.6|高|',
    '--单品', '鲈鱼|半条|105|20|0|0.5|4.7|中|做法',
    '--来源', '文字', '--自检-触发第二次', 'false', '--份量状态', '完整'], { BWH_NOW: '2026-12-26T18:40:00+08:00' });
  assert.deepStrictEqual(r2.记录.估算, { 能量: 280, 蛋白: 24, 碳水: 39.5, 脂肪: 5.3, 膳食纤维: 0.5 });
});

test('⑤（静态检查）入口文件和药物卡细则里写着「其他药物」的免责语和用药决策的固定回答', () => {
  const skill = readSkill('SKILL.md');
  const disclaimer = '本工具不记录、不评估其他药物，用药问题请咨询医生或药师';
  assert.ok(skill.includes(disclaimer), 'SKILL.md 里应当有其他药物的免责语');
  assert.ok(skill.includes('这需要开药医生判断'), 'SKILL.md 里应当有用药决策的固定回答');
  assert.ok(readSkill('project/药物卡.md').includes(disclaimer));
});

// ⑥ 健康面板离线打开，能看到照片和当天记录（浏览器里打开看要人工验收。这里查生成出来的两个文件）
test('⑥ 健康面板：外壳和数据文件分开，不引外链，页面脚本语法正确，记完就能看到当天的记录、产品打卡和照片（不用另外运行 view）', (root) => {
  const dir = path.join(root, '健康面板测试');
  // 空库也能生成（view 只作手动兜底）
  ok(['init', '--data-dir', dir]);
  const emptyRun = ok(['view', '--data-dir', dir]);
  assert.strictEqual(emptyRun.查看页, path.join(dir, '健康面板.html'));
  assert.deepStrictEqual(viewData(dir).data.日期列表, []);
  const jsMatch = /<script>([\s\S]*?)<\/script>/.exec(viewData(dir).html);
  assert.ok(jsMatch);
  // 外壳里有普通 <script>（五块：规范包精灵 + 头像包、PixelUI、页面补充精灵、头像存储、页面脚本），每个都要能编译
  const plainScripts = [...viewData(dir).html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.strictEqual(plainScripts.length, 5, '外壳里有五个普通脚本块');
  for (const m of plainScripts) new Function(m[1]);

  const img = path.join(root, '午餐.jpg');
  fs.writeFileSync(img, makeJpeg('2026:12:03 12:10:00', 'view-6'));
  ok(mealArgs(dir, '午餐', '两图午餐', [3, 1, 1, 1, 1], ['--来源', '照片', '--照片', img, '--发生时间', '2026-12-03T12:10:00+08:00', '--时间来源', '用户说明']));
  ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--发生时间', '2026-12-03T15:00:00+08:00', '--时间来源', '用户说明']);
  // 上面两次写入没有再运行 view：健康面板已经是新的
  assert.strictEqual(ok(['where', '--data-dir', dir]).查看页, path.join(dir, '健康面板.html'));

  const { html, data } = viewData(dir);
  // 外链按「真正的资源引用」查：pixel.css 第 6 行注释里的 CDN 网址是纯文本，不算资源引用
  assert.strictEqual(EXTERNAL_REF_RE.test(html), false, '离线健康面板不得包含外链资源引用');
  assert.deepStrictEqual(data.日期列表, ['2026-12-03']);
  const meals = data.账本['2026-12-03'].已摄入.各餐;
  assert.deepStrictEqual(meals.map((x) => x.识别), ['两图午餐']);
  // 照片路径相对面板外壳（R1 甲-1：带用户文件夹前缀），按前缀在磁盘上找得到
  const mealRel = meals[0].照片;
  const prefix = path.relative(dir, ud(dir)).split(path.sep).join('/');
  assert.deepStrictEqual(mealRel, ['照片/2026-12-03/1210_午餐_01.jpg'].map((f) => prefix + '/' + f));
  assert.ok(fs.existsSync(path.join(dir, ...mealRel[0].split('/'))), '照片按外壳相对路径应当在磁盘上');
  assert.deepStrictEqual(data.产品服用['2026-12-03'].map((x) => x.产品), ['深蓝']);
  ok(['validate', '--data-dir', dir]);
});

// ⑦ 所有数据文件通过 validate；不符合 schema 的写入被拒绝
test('⑦ 不符合 schema 的写入被拒绝，不留半条记录和孤立照片', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const img = path.join(root, '测试餐照.jpg');
  fs.writeFileSync(img, makeJpeg('2026:12:03 12:00:00', 'bad-test'));
  ok(['init', '--data-dir', dir]);

  // 缺必填字段
  fail(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '测试食物', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', img, '--自检-触发第二次', 'false', '--份量状态', '完整'], 'missing_arg');
  // 非法枚举
  fail(mealArgs(dir, '夜宵', '测试食物', [2, 1, 1, 1, 1], ['--来源', '照片', '--照片', img]), 'schema_invalid');
  // 负数
  fail(mealArgs(dir, '午餐', '测试食物', [-1, 1, 1, 1, 1], ['--发生时间', '2026-12-03T12:00:00+08:00', '--时间来源', '用户说明']), 'schema_invalid');
  // 带单位的数字
  fail(mealArgs(dir, '午餐', '测试食物', ['10kcal', 1, 1, 1, 1], ['--发生时间', '2026-12-03T12:00:00+08:00', '--时间来源', '用户说明']), 'invalid_arg');
  // 传了发生时间却不传时间来源
  fail(mealArgs(dir, '午餐', '测试食物', [2, 1, 1, 1, 1], ['--发生时间', '2026-12-03T12:00:00+08:00']), 'missing_arg');
  // 未知参数
  fail(['meal', 'add', '--data-dir', dir, '--能源', '2'], 'unknown_option');
  // 将来的时间
  fail(mealArgs(dir, '午餐', '测试食物', [2, 1, 1, 1, 1], ['--发生时间', '2026-12-10T12:00:00+08:00', '--时间来源', '用户说明']), 'future_time');
  // 档案必填项不齐
  fail(['profile', 'set', '--data-dir', dir, '--昵称', '测试'], 'schema_invalid');

  // 文件仍为空，照片目录也没有留下孤立文件
  assert.strictEqual(fs.statSync(path.join(ud(dir), 'data', '饮食.jsonl')).size, 0);
  assert.strictEqual(fs.statSync(path.join(ud(dir), 'data', '档案.jsonl')).size, 0);
  assert.strictEqual(fs.readdirSync(path.join(ud(dir), '照片')).length, 0);
  ok(['validate', '--data-dir', dir]);
});

test('⑦ validate 认得出各种损坏的数据：不完整末行、重复 id、错文件、断链、缺照片、BOM', (root) => {
  const mkBase = (name) => {
    const d = path.join(root, name);
    const img = path.join(root, name + '.jpg');
    fs.writeFileSync(img, makeJpeg('2026:12:03 12:00:00', name));
    // 0.3.16 起不读拍摄时间：显式传时间，把记录和照片钉在 12-03（后面删照片按这个路径找）
    ok(mealArgs(d, '午餐', '食物', [2, 1, 1, 1, 1], ['--来源', '照片', '--照片', img, '--发生时间', '2026-12-03T12:00:00+08:00', '--时间来源', '用户说明']));
    ok(['validate', '--data-dir', d]);
    return d;
  };

  // (a) 最后一行不完整：读取跳过，validate 报错；之后追加新记录不会粘在同一行
  const d1 = mkBase('截断');
  fs.appendFileSync(path.join(ud(d1), 'data', '饮食.jsonl'), '{"id":"MEAL-half', 'utf8');
  const e1 = fail(['validate', '--data-dir', d1], 'data_invalid');
  assert.ok(e1.详情.问题.some((p) => p.问题.includes('最后一行不完整')));
  assert.strictEqual(ok(['list', '--data-dir', d1, '--类型', '饮食']).条数, 1);
  ok(mealArgs(d1, '晚餐', '晚', [1, 1, 1, 1, 1], ['--发生时间', '2026-12-03T18:00:00+08:00', '--时间来源', '用户说明']));
  assert.strictEqual(ok(['list', '--data-dir', d1, '--类型', '饮食']).条数, 2);

  // (b) 缺照片文件
  const d2 = mkBase('缺图');
  rmStable(path.join(ud(d2), '照片', '2026-12-03', '1200_午餐_01.jpg'));
  const e2 = fail(['validate', '--data-dir', d2], 'data_invalid');
  assert.ok(e2.详情.问题.some((p) => p.问题.includes('找不到照片文件')));

  // (c) 重复 id
  const d3 = mkBase('重号');
  const line = fs.readFileSync(path.join(ud(d3), 'data', '饮食.jsonl'), 'utf8');
  fs.appendFileSync(path.join(ud(d3), 'data', '饮食.jsonl'), line, 'utf8');
  const e3 = fail(['validate', '--data-dir', d3], 'data_invalid');
  assert.ok(e3.详情.问题.some((p) => p.问题.includes('id 重复')));

  // (d) 放错文件 + 断链的更正自
  const d4 = mkBase('错文件');
  const rec = JSON.parse(fs.readFileSync(path.join(ud(d4), 'data', '饮食.jsonl'), 'utf8').trim());
  rec.id = 'MEAL-20261203-120000-ffff';
  rec.更正自 = 'MEAL-20261203-000000-0000';
  fs.appendFileSync(path.join(ud(d4), 'data', '档案.jsonl'), JSON.stringify(rec) + '\n', 'utf8');
  const e4 = fail(['validate', '--data-dir', d4], 'data_invalid');
  assert.ok(e4.详情.问题.some((p) => p.问题.includes('不应当放在 档案.jsonl')));
  assert.ok(e4.详情.问题.some((p) => p.问题.includes('找不到被更正的记录')));

  // (e) BOM 检测
  const d5 = mkBase('带BOM');
  const raw5 = fs.readFileSync(path.join(ud(d5), 'data', '饮食.jsonl'), 'utf8');
  fs.writeFileSync(path.join(ud(d5), 'data', '饮食.jsonl'), '﻿' + raw5, 'utf8');
  const e5 = fail(['validate', '--data-dir', d5], 'data_invalid');
  assert.ok(e5.详情.问题.some((p) => p.问题.includes('BOM')));
});

// ⑧ 删除 派生/ 和健康面板后重新生成，结果相同
test('⑧ 删掉 派生/ 和健康面板以后用 view 重新生成，和写入时自动重建的结果逐字一致', (root) => {
  const dir = path.join(root, 'BWH健康记录_派生测试');
  const img = path.join(root, '餐食.jpg');
  fs.writeFileSync(img, makeJpeg('2026:12:01 12:00:00', 'view-1'));
  ok(profileBaseArgs(dir), { BWH_NOW: '2026-12-01T08:00:00+08:00' });

  // 12-01（用户确认记全）：两餐 + 深蓝 1 份。识别文字里故意带 </script>，查页面转义
  ok(mealArgs(dir, '午餐', '鸡肉</script>米饭', [4, 2, 3, 1, 1], ['--蛋白类', '2', '--来源', '照片', '--照片', img]), { BWH_NOW: '2026-12-01T12:05:00+08:00' });
  ok(mealArgs(dir, '晚餐', '青菜', [2, 1, 1, 1, 2], ['--蔬菜', '2', '--发生时间', '2026-12-01T18:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-01T18:05:00+08:00' });
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-01', '--完整', 'true'], { BWH_NOW: '2026-12-01T21:00:00+08:00' });
  ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--发生时间', '2026-12-01T15:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-01T15:05:00+08:00' });
  // 12-02（没有确认）：一餐
  ok(mealArgs(dir, '早餐', '豆浆', [10, 10, 10, 10, 10], ['--发生时间', '2026-12-02T08:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-02T08:05:00+08:00' });
  // 12-03（用户确认记全）：一餐
  ok(mealArgs(dir, '午餐', '鱼肉', [4, 3, 2, 1, 1], ['--发生时间', '2026-12-03T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-03T12:05:00+08:00' });
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-03', '--完整', 'true'], { BWH_NOW: '2026-12-03T21:00:00+08:00' });

  // 上面的写入每一步都自动重建。记下最后一次写入留下的结果（没有另外运行 view）
  const first = viewData(dir);
  assert.strictEqual(first.data.账本['2026-12-01'].已摄入.各餐[0].识别, '鸡肉</script>米饭');
  const snapDerived1 = readTree(path.join(ud(dir), '派生'));
  const snapHtml1 = first.html;

  // 放一个多余的旧文件，再把 派生/ 和健康面板删掉
  fs.writeFileSync(path.join(ud(dir), '派生', '账本', '1999-01-01.json'), '{}', 'utf8');
  rmStable(path.join(ud(dir), '派生'));
  rmStable(path.join(dir, '健康面板.html'));
  assert.strictEqual(fs.existsSync(path.join(ud(dir), '派生')), false);
  assert.strictEqual(fs.existsSync(path.join(dir, '健康面板.html')), false);

  // 换一个「现在」，用手动兜底 view 重新生成，结果仍然一模一样（不依赖系统当前时钟）
  ok(['view', '--data-dir', dir], { BWH_NOW: '2026-12-06T23:59:59+08:00' });
  assert.deepStrictEqual(readTree(path.join(ud(dir), '派生')), snapDerived1, '重建后的派生/ 应当和删除前逐字一致');
  assert.strictEqual(viewData(dir).html, snapHtml1, '重建后的健康面板.html 应当和删除前逐字一致');
  ok(['validate', '--data-dir', dir]);
});

// ⑨ 中文路径、Windows（CRLF 环境）下读写正常
test('⑨ 中文路径、UTF-8 无 BOM、写 LF 读 CRLF、目录定位与版本检查', (root) => {
  const dir = path.join(root, 'BWH健康记录_中文路径测试');
  const w0 = ok(['where', '--data-dir', dir]);
  assert.strictEqual(w0.存在, false);
  assert.strictEqual(w0.来源, '命令行参数');
  assert.strictEqual(fs.existsSync(dir), false, 'where 不得创建目录');

  // 环境变量查找顺序
  const wEnv = ok(['where'], { BWH_DATA_DIR: dir });
  assert.strictEqual(wEnv.数据目录, path.resolve(dir));
  assert.strictEqual(wEnv.来源, '环境变量');

  // init 建根目录布局（多用户：注册表 + 布局版本 2.0，不建用户）
  const init1 = ok(['init', '--data-dir', dir]);
  assert.strictEqual(init1.新建, true);
  assert.strictEqual(init1.布局版本, '2.0');
  const verBuf = fs.readFileSync(path.join(dir, 'VERSION'));
  assert.notStrictEqual(verBuf[0], 0xef, 'VERSION 不应带 BOM');
  assert.strictEqual(verBuf.toString('utf8'), '2.0\n');

  // 写一条中文档案，检查无 BOM、LF
  ok(profileBaseArgs(dir));
  const raw = fs.readFileSync(path.join(ud(dir), 'data', '档案.jsonl'));
  assert.notStrictEqual(raw[0], 0xef, 'JSONL 不应带 BOM');
  assert.strictEqual(raw.includes(Buffer.from('\r\n')), false, '写入应当用 LF');
  assert.strictEqual(raw.toString('utf8').includes('测试甲'), true);
  // 中文文件名的原图照抄进中文目录
  const img = path.join(root, '晚餐原图.jpg');
  fs.writeFileSync(img, makeJpeg('2026:12:03 18:30:00', 'crlf-9'));
  const m = ok(mealArgs(dir, '晚餐', '中文餐', [2, 1, 1, 1, 1], ['--来源', '照片', '--照片', img]));
  assert.strictEqual(m.记录.照片[0], '照片/2026-12-04/1000_晚餐_01.jpg', '0.3.16 起按收到消息的时间归档（EXIF 的 18:30 不再参与）');
  assert.deepStrictEqual(fs.readFileSync(path.join(ud(dir), ...m.记录.照片[0].split('/'))), fs.readFileSync(img));

  // 改成 CRLF 也能正常读
  const crlf = raw.toString('utf8').replace(/\n/g, '\r\n');
  fs.writeFileSync(path.join(ud(dir), 'data', '档案.jsonl'), crlf, 'utf8');
  const pg = ok(['profile', 'get', '--data-dir', dir]);
  assert.strictEqual(pg.档案.昵称, '测试甲');
  ok(['validate', '--data-dir', dir]);

  // 非空无关目录拒绝初始化
  const unrelated = path.join(root, '别的目录');
  fs.mkdirSync(unrelated);
  fs.writeFileSync(path.join(unrelated, 'readme.txt'), 'hi', 'utf8');
  fail(['init', '--data-dir', unrelated], 'not_a_data_dir');

  // 数据版本比插件新：只读可查，写入拒绝
  fs.writeFileSync(path.join(ud(dir), 'VERSION'), '2.0\n', 'utf8');
  const wNew = ok(['where', '--data-dir', dir]);
  assert.strictEqual(wNew.可写, false);
  const pgNew = ok(['profile', 'get', '--data-dir', dir]);
  assert.ok(pgNew.提示 && pgNew.提示.includes('更新插件'));
  fail(profileBaseArgs(dir), 'data_version_newer');
  fail(mealArgs(dir, '午餐', '新版本下的写入', [2, 1, 1, 1, 1], ['--发生时间', '2026-12-03T12:00:00+08:00', '--时间来源', '用户说明']), 'data_version_newer');
  fail(['view', '--data-dir', dir], 'data_version_newer');

  // 数据版本比插件旧：提示需要迁移，不写入
  fs.writeFileSync(path.join(ud(dir), 'VERSION'), '0.9\n', 'utf8');
  fail(profileBaseArgs(dir), 'migration_needed');
});

// ⑩ 「营养卡回复里不出现任何数值目标」这条验收已删，不验（编号空着不补）。
// 下面查的是两件事：旧参数表仍是占位；UL 已按对照表填了不随年龄变化的成人值
test('⑩（静态检查）旧参数表仍是占位；UL 已按对照表填了不随年龄变化的成人值', () => {
  const params = JSON.parse(readSkill('config/params.json')).参数;
  const names = Object.keys(params);
  assert.ok(names.length > 0);
  for (const name of names) assert.strictEqual(params[name].值, null, `参数 ${name} 应当是占位`);
  const ul = JSON.parse(readSkill('config/ul.json'));
  assert.deepStrictEqual(ul.未制定UL.slice().sort(), ['维生素B1', '维生素B12', '维生素B2', '钾', '镁']);
  for (const name of ul.未制定UL) assert.strictEqual(ul.营养素[name].UL, null, name + ' 未制定 UL，不该填数');
  for (const [name, item] of Object.entries(ul.营养素)) {
    if (ul.未制定UL.includes(name)) continue;
    assert.strictEqual(typeof item.UL, 'number', `UL ${name} 应当已填写`);
    assert.ok(item.单位, `UL ${name} 应当有单位`);
  }
  assert.ok(readSkill('SKILL.md').includes('回答「暂未覆盖」'));
  assert.ok(readSkill('project/营养卡.md').includes('**状态：已开放。**'));
});

// ---------- 首期数据层的其他检查（不在十条里） ----------

test('餐食照片：取照片拍摄时间、原图照抄、重复照片只记一次、没有拍摄时间先问再记', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const mealExif = path.join(root, '午餐原图.jpg');
  const mealNoExif = path.join(root, '无拍摄时间.jpg');
  fs.writeFileSync(mealExif, makeJpeg('2026:12:03 12:34:56', 'meal-1'));
  fs.writeFileSync(mealNoExif, makeJpeg(null, 'meal-2'));

  // photo time 只读
  const pt1 = ok(['photo', 'time', '--data-dir', dir, '--文件', mealExif]);
  assert.ok(pt1.拍摄时间 && pt1.拍摄时间.startsWith('2026-12-03T12:34:56'));
  const pt2 = ok(['photo', 'time', '--data-dir', dir, '--文件', mealNoExif]);
  assert.strictEqual(pt2.拍摄时间, null);
  assert.strictEqual(fs.existsSync(dir), false, 'photo time 不得建数据目录');

  // 餐食带 EXIF：0.3.16 起不读拍摄时间（v1.0 §4.1），按收到消息的时间记推定，原图照抄
  const m1 = ok(mealArgs(dir, '午餐', '餐食一', [5, 2, 2, 1, 1], ['--蛋白类', '1', '--主食', '1', '--来源', '照片', '--照片', mealExif]));
  assert.strictEqual(m1.记录.时间来源, '推定');
  assert.strictEqual(m1.记录.照片[0], '照片/2026-12-04/1000_午餐_01.jpg');
  assert.strictEqual(m1.记录.估算标注, '估算');
  assert.deepStrictEqual(fs.readFileSync(path.join(ud(dir), ...m1.记录.照片[0].split('/'))), fs.readFileSync(mealExif));

  // 同一张餐食照片重复发：拒绝，不重复写
  fail(mealArgs(dir, '午餐', '餐食一', [5, 2, 2, 1, 1], ['--来源', '照片', '--照片', mealExif]), 'duplicate_photo');
  assert.strictEqual(ok(['list', '--data-dir', dir, '--类型', '饮食']).条数, 1);

  // 无 EXIF 且不传发生时间：同样按收到消息的时间记推定（不再问时间）
  const mNo = ok(mealArgs(dir, '晚餐', '餐食二', [4, 1, 2, 1, 1], ['--来源', '照片', '--照片', mealNoExif]));
  assert.strictEqual(mNo.记录.时间来源, '推定');
  assert.strictEqual(mNo.记录.照片[0], '照片/2026-12-04/1000_晚餐_01.jpg');
  // 用户说了时间：带「用户说明」写入（用另一张照片，同一张已在上面的推定记录里）
  const mealNoExif2 = path.join(root, '无拍摄时间2.jpg');
  fs.writeFileSync(mealNoExif2, makeJpeg(null, 'meal-3'));
  const m2 = ok(mealArgs(dir, '晚餐', '餐食二', [4, 1, 2, 1, 1], ['--来源', '照片', '--照片', mealNoExif2, '--发生时间', '2026-12-03T18:10:00+08:00', '--时间来源', '用户说明']));
  assert.strictEqual(m2.记录.时间来源, '用户说明');
  assert.strictEqual(m2.记录.照片[0], '照片/2026-12-03/1810_晚餐_01.jpg');

  ok(['validate', '--data-dir', dir]);
});

// 多张照片餐次写入门（0.3.16 二批裁定①，2026-12-22）：2 张及以上照片只有 --餐次 + --餐次来源
// （用户原话，原话里有餐次字样）才直接写入；否则不写入、返回带默认答案的确认问句。
// 上一批 L1 抓到的绕路就是模型按照片内容自判餐次、第 1 轮自传 --餐次 直写——现在由脚本核对拦住。
test('多张照片餐次写入门：只有用户原话带餐次字样（--餐次来源）才直接写入；单张不受影响', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const img1 = path.join(root, '门测一.jpg');
  const img2 = path.join(root, '门测二.jpg');
  fs.writeFileSync(img1, makeJpeg(null, 'meal-gate-1'));
  fs.writeFileSync(img2, makeJpeg(null, 'meal-gate-2'));
  const NOW1230 = { BWH_NOW: '2026-12-07T12:30:00+08:00' };
  const countMeals = () => {
    const f = path.join(ud(dir), 'data', '饮食.jsonl');
    if (!fs.existsSync(f)) return 0;
    return fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.trim()).length;
  };
  ok(profileBaseArgs(dir));

  // ① 多张 + 模型自判的 --餐次、没有 --餐次来源：不写入，返回带默认答案的确认问句（裁定①：脚本拦截）
  const r1 = ok(mealArgs(dir, '早餐', '两张图自判', [3, 1, 1, 1, 1], ['--来源', '照片', '--照片', img1, '--照片', img2]), NOW1230);
  assert.strictEqual(r1.写入, false, '多张照片带 --餐次 没有 --餐次来源：不写入');
  assert.strictEqual(r1.确认问句, '第 1 张是早餐、第 2 张是午餐，对吗？', '带默认答案的确认问句（最后一张是当餐，其余往前推）');
  assert.deepStrictEqual(r1.默认分配, ['早餐', '午餐']);
  assert.ok(r1.下一步.includes('--餐次来源'), '下一步教模型带 --餐次来源');
  assert.strictEqual(countMeals(), 0, '确认问句路径零写入');

  // ② 多张、--餐次 和 --餐次来源 都没传：v1.0 §4.6 原路径保持（不写入、确认问句）
  const r2 = ok(['meal', 'add', '--data-dir', dir, '--识别', '两张图没说', '--能量', '3', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', img1, '--照片', img2, '--自检-触发第二次', 'false', '--份量状态', '完整'], NOW1230);
  assert.strictEqual(r2.写入, false);
  assert.ok(r2.确认问句.includes('对吗'));
  assert.strictEqual(countMeals(), 0);

  // ③ --餐次来源 原话里没有餐次字样：仍不写入（裁定①「并附用户原话里的餐次字样」）
  const r3 = ok(mealArgs(dir, '早餐', '原话没有餐次', [3, 1, 1, 1, 1], ['--来源', '照片', '--照片', img1, '--照片', img2, '--餐次来源', '帮我记一下这两张']), NOW1230);
  assert.strictEqual(r3.写入, false, '来源原话里没有餐次字样：不写入');
  assert.strictEqual(countMeals(), 0);

  // ④ --餐次 + --餐次来源（用户原话带餐次字样）：放行写入（裁定①「才写入」）
  const r4 = ok(mealArgs(dir, '早餐', '原话有早饭', [3, 1, 1, 1, 1], ['--来源', '照片', '--照片', img1, '--照片', img2, '--餐次来源', '这两张是我今天的早饭拍的']), NOW1230);
  assert.strictEqual(r4.记录.餐次, '早餐', '带齐 --餐次 和带餐次字样的 --餐次来源：写入');
  assert.strictEqual(countMeals(), 1);

  // ⑤ 单张不受影响（裁定①测试三）：1 张 + --餐次、没有 --餐次来源照常写入；带上也不碍事
  // （用新照片：img1/img2 已在 ④ 写入过，餐食照片按 sha256 去重会拒）
  const img3 = path.join(root, '门测三.jpg');
  const img4 = path.join(root, '门测四.jpg');
  fs.writeFileSync(img3, makeJpeg(null, 'meal-gate-3'));
  fs.writeFileSync(img4, makeJpeg(null, 'meal-gate-4'));
  const r5 = ok(mealArgs(dir, '午餐', '单张无来源', [3, 1, 1, 1, 1], ['--来源', '照片', '--照片', img3]), NOW1230);
  assert.strictEqual(r5.记录.餐次, '午餐', '单张照片不需要 --餐次来源，照常写入');
  const r5b = ok(mealArgs(dir, '加餐', '单张带来源', [1, 0, 1, 0, 1], ['--来源', '照片', '--照片', img4, '--餐次来源', '这两张里的一张']), NOW1230);
  assert.strictEqual(r5b.记录.餐次, '加餐', '单张带 --餐次来源 不碍事');
  assert.strictEqual(countMeals(), 3);

  // ⑥ 成对校验（镜像 --发生时间 / --时间来源）：--餐次来源 单独传、或和 --餐次 按钟点 一起传，报 invalid_arg
  fail(['meal', 'add', '--data-dir', dir, '--识别', '来源单独传', '--能量', '3', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', img2, '--餐次来源', '用户说的', '--自检-触发第二次', 'false', '--份量状态', '完整'], 'invalid_arg', NOW1230);
  fail(['meal', 'add', '--data-dir', dir, '--餐次', '按钟点', '--识别', '按钟点带来源', '--能量', '3', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', img2, '--餐次来源', '用户说的', '--自检-触发第二次', 'false', '--份量状态', '完整'], 'invalid_arg', NOW1230);
  assert.strictEqual(countMeals(), 3, '报错路径不写入');
});

test('数据目录查找顺序（默认值 → 指针文件 → 环境变量 → 命令行参数）与只读不建目录', (root) => {
  const fakeHome = path.join(root, '假主目录');
  fs.mkdirSync(fakeHome);
  const envBase = { USERPROFILE: fakeHome, HOME: fakeHome };

  // 第 4 级：默认 ~/BWH健康记录
  const r4 = ok(['where'], envBase);
  assert.strictEqual(r4.数据目录, path.join(fakeHome, 'BWH健康记录'));
  assert.strictEqual(r4.来源, '默认值');
  assert.strictEqual(r4.存在, false);

  // 只读命令不建目录
  for (const cmd of [['profile', 'get'], ['list']]) {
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

test('边界：多图序号、PNG 原图、时区归日、凌晨 4 点分日、完整日确认可以翻改', (root) => {
  const dir = path.join(root, '边界测试');
  const p1 = path.join(root, '第一张.jpg');
  const p2 = path.join(root, '第二张.jpg');
  const png = path.join(root, '截图.png');
  fs.writeFileSync(p1, makeJpeg('2026:12:03 12:10:00', 'multi-1'));
  fs.writeFileSync(p2, makeJpeg('2026:12:03 12:10:00', 'multi-2'));
  fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  ok(['init', '--data-dir', dir]);

  // 同一次写入传两张相同图拒绝（0.3.16 二批写入门：多张要先带 --餐次来源 才走到照片检查）
  fail(mealArgs(dir, '午餐', '重复', [1, 1, 1, 1, 1], ['--来源', '照片', '--照片', p1, '--照片', p1, '--餐次来源', '这两张都是今天的午饭']), 'duplicate_photo');
  // 两张不同图：序号 01、02；不读拍摄时间，按收到消息的时间（BWH_NOW 12-04 10:00）归档。
  // 2 张及以上照片直接写入要 --餐次 + --餐次来源（用户原话带餐次字样，0.3.16 二批裁定①）
  const m = ok(mealArgs(dir, '午餐', '两图午餐', [3, 1, 1, 1, 1], ['--来源', '照片', '--照片', p1, '--照片', p2, '--餐次来源', '这两张都是今天的午饭']));
  assert.deepStrictEqual(m.记录.照片, ['照片/2026-12-04/1000_午餐_01.jpg', '照片/2026-12-04/1000_午餐_02.jpg']);

  // PNG 保留 .png 扩展名，且按发生时间自带的时区偏移取当地日期（-05:00 的 23:30 仍是 12-03）
  const mPng = ok(mealArgs(dir, '加餐', '夜宵前加餐', [2, 1, 1, 0, 0], ['--来源', '照片', '--照片', png, '--发生时间', '2026-12-03T23:30:00-05:00', '--时间来源', '用户说明']));
  assert.strictEqual(mPng.记录.照片[0], '照片/2026-12-03/2330_加餐_01.png');
  assert.strictEqual(ok(['list', '--data-dir', dir, '--日期', '2026-12-03', '--类型', '饮食']).条数, 1);

  // 日界线是凌晨 4 点：0 点 15 分的那一餐算前一天，发生时间照写真实时刻
  const night = ok(mealArgs(dir, '加餐', '凌晨', [1, 0, 1, 0, 0], ['--发生时间', '2026-12-04T00:15:00+08:00', '--时间来源', '用户说明']));
  assert.strictEqual(night.归属日期, '2026-12-03');
  assert.strictEqual(night.记录.发生时间, '2026-12-04T00:15:00+08:00');
  assert.strictEqual(ok(['list', '--data-dir', dir, '--日期', '2026-12-04', '--类型', '饮食']).条数, 1, '两图午餐按收到时间记在 12-04');
  assert.strictEqual(ok(['list', '--data-dir', dir, '--日期', '2026-12-03', '--类型', '饮食']).条数, 2);
  assert.strictEqual(ok(['list', '--data-dir', dir, '--类型', '饮食']).条数, 3);

  // day complete 先 true 再改 false：两条确认都留着，后一条在后（「以最后一条为准」在第二期测试里用周报验）
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-03', '--完整', 'true'], { BWH_NOW: '2026-12-03T22:00:00+08:00' });
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-03', '--完整', 'false'], { BWH_NOW: '2026-12-03T22:05:00+08:00' });
  const confirmations = ok(['list', '--data-dir', dir, '--类型', '日确认']).记录;
  assert.deepStrictEqual(confirmations.map((x) => x.完整), [true, false]);
  // 将来的日子不能确认
  fail(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-05', '--完整', 'true'], 'future_date');

  ok(['validate', '--data-dir', dir]);
});

// 身份卡流程依赖的脚本行为：没档案时查询返回空；补选填只传答了的；从头重建不沿用旧档案；身份卡照片按「其他卡」归档
test('身份卡：没档案时查询返回空、不建目录；补选填和从头重建；身份卡照片按「其他卡」归档', (root) => {
  const dir = path.join(root, 'BWH健康记录');

  // 数据目录还不存在：查询不报错、不建目录
  const empty = ok(['profile', 'get', '--data-dir', dir]);
  assert.strictEqual(empty.档案, null);
  assert.strictEqual(empty.数据目录存在, false);
  assert.strictEqual(fs.existsSync(dir), false);

  const first = ok(profileBaseArgs(dir), { BWH_NOW: '2026-12-01T09:00:00+08:00' });
  assert.strictEqual(first.继承自, null);

  // 补选填：只传这次答了的，其余沿用第一条；带的照片按「其他卡」归档
  const card = path.join(root, '身份卡.jpg');
  fs.writeFileSync(card, makeJpeg(null, 'identity-card'));
  const add = ok(['profile', 'set', '--data-dir', dir, '--有没有体脂秤', 'true', '--睡眠', '偶尔晚睡', '--变更说明', '补充选填', '--照片', card, '--照片类别', '其他卡'], { BWH_NOW: '2026-12-01T09:05:00+08:00' });
  assert.strictEqual(add.继承自, first.记录.id);
  assert.strictEqual(add.记录.昵称, '测试甲');
  assert.strictEqual(add.记录.有没有体脂秤, true);
  assert.strictEqual(add.记录.睡眠, '偶尔晚睡');
  assert.strictEqual(add.记录.变更说明, '补充选填');
  assert.deepStrictEqual(add.记录.照片, ['照片/2026-12-01/0905_其他卡_01.jpg']);
  assert.strictEqual(fs.existsSync(path.join(ud(dir), ...add.记录.照片[0].split('/'))), true);

  // 从头重建：不继承，必填项不齐就被拒绝，旧档案不受影响
  fail(['profile', 'set', '--data-dir', dir, '--不继承', 'true', '--昵称', '测试乙'], 'schema_invalid');
  assert.strictEqual(ok(['profile', 'get', '--data-dir', dir]).档案.昵称, '测试甲');

  const base = profileBaseArgs(dir);
  base[base.indexOf('--昵称') + 1] = '测试乙';
  const rebuild = ok([...base, '--不继承', 'true', '--变更说明', '从头重建'], { BWH_NOW: '2026-12-01T09:10:00+08:00' });
  assert.strictEqual(rebuild.继承自, null);
  assert.strictEqual(rebuild.记录.昵称, '测试乙');
  assert.strictEqual(rebuild.记录.睡眠, undefined);
  assert.strictEqual(rebuild.记录.有没有体脂秤, undefined);

  // 三条快照都在，当前档案是最后一条
  const got = ok(['profile', 'get', '--data-dir', dir, '--历史']);
  assert.strictEqual(got.档案.昵称, '测试乙');
  assert.strictEqual(got.历史条数, 3);
  assert.deepStrictEqual(got.历史.map((x) => x.昵称), ['测试甲', '测试甲', '测试乙']);
  ok(['validate', '--data-dir', dir]);

  // where 检测用户级设置 ~/.claude/settings.json 的允许规则（只读，不建不改文件）
  const fakeCfg = path.join(root, '假配置');
  fs.mkdirSync(fakeCfg);
  const wNo = ok(['where', '--data-dir', dir], { CLAUDE_CONFIG_DIR: fakeCfg });
  assert.strictEqual(wNo.允许规则已配, false);
  assert.strictEqual(wNo.建议允许规则.length, 9, '建议规则应当是九条：运行 bw.js 的 8 种分隔符/引号写法 + 读卡片细则 1 条');
  const [bashRule, readRule] = [wNo.建议允许规则[0], wNo.建议允许规则[8]];
  const allRules = wNo.建议允许规则;
  assert.ok(bashRule.startsWith('Bash(node "') && bashRule.endsWith('/scripts/bw.js" *)'), bashRule);
  assert.ok(readRule.startsWith('Read(') && readRule.endsWith('/skills/bwh-blueweight/**)'), readRule);
  assert.strictEqual(wNo.已配规则, undefined, '一条都没配时不输出「已配规则」');
  assert.strictEqual(fs.existsSync(path.join(fakeCfg, 'settings.json')), false, 'where 不得创建 settings.json');
  const cfgFile = path.join(fakeCfg, 'settings.json');
  const setAllow = (allow) => fs.writeFileSync(cfgFile, JSON.stringify({ permissions: { allow } }), 'utf8');
  const skillPosix = SKILL_DIR.replace(/\\/g, '/');

  // 无关规则不误判
  setAllow(['Bash(git status *)', 'Read(~/Documents/**)']);
  assert.strictEqual(ok(['where', '--data-dir', dir], { CLAUDE_CONFIG_DIR: fakeCfg }).允许规则已配, false);

  // 只配了其中一条：不算配齐，报出已配的那条
  setAllow([bashRule]);
  const wHalf = ok(['where', '--data-dir', dir], { CLAUDE_CONFIG_DIR: fakeCfg });
  assert.strictEqual(wHalf.允许规则已配, false);
  assert.deepStrictEqual(wHalf.已配规则, [bashRule]);

  // 只配旧的两条（正斜杠运行 + 读细则）：只盖 FF 一种写法，不算配齐
  setAllow(['Bash(git status *)', bashRule, readRule]);
  const wYes = ok(['where', '--data-dir', dir], { CLAUDE_CONFIG_DIR: fakeCfg });
  assert.strictEqual(wYes.允许规则已配, false);
  assert.deepStrictEqual(wYes.已配规则, [bashRule, readRule]);

  // 8 种写法 + 读细则全齐：已配
  setAllow(['Bash(git status *)', ...allRules]);
  const wFull = ok(['where', '--data-dir', dir], { CLAUDE_CONFIG_DIR: fakeCfg });
  assert.strictEqual(wFull.允许规则已配, true);
  assert.deepStrictEqual(wFull.已配规则, allRules);

  // 分隔符敏感（0.3.14 丙级修法）：一条反斜杠规则只盖 NN 一种写法，配不齐不算已配
  setAllow([bashRule.replace(/\//g, '\\'), `Read(${skillPosix}/**)`]);
  let wSep = ok(['where', '--data-dir', dir], { CLAUDE_CONFIG_DIR: fakeCfg });
  assert.strictEqual(wSep.允许规则已配, false);
  assert.deepStrictEqual(wSep.已配规则, [allRules[4], `Read(${skillPosix}/**)`]);
  // 混合形态（反斜杠目录+正斜杠尾，实测被拒形态）单独一条也只盖自己
  setAllow([allRules[2], `Read(${skillPosix}/**)`]);
  wSep = ok(['where', '--data-dir', dir], { CLAUDE_CONFIG_DIR: fakeCfg });
  assert.strictEqual(wSep.允许规则已配, false);
  assert.deepStrictEqual(wSep.已配规则, [allRules[2], `Read(${skillPosix}/**)`]);
  // 8 种写法 + 读细则齐：已配；Read 规则覆盖更大的目录照样算 Read 那条已配
  setAllow([...allRules.slice(0, 8), 'Read(~/Desktop/bwh-gcards/**)']);
  assert.strictEqual(ok(['where', '--data-dir', dir], { CLAUDE_CONFIG_DIR: fakeCfg }).允许规则已配, true);

  // Read 规则不带 ** 时不当作已配（不保证能放行目录里的文件）
  setAllow([bashRule, `Read(${skillPosix})`]);
  assert.strictEqual(ok(['where', '--data-dir', dir], { CLAUDE_CONFIG_DIR: fakeCfg }).允许规则已配, false);

  // settings.json 损坏时不抛错，报未配并附提示
  fs.writeFileSync(cfgFile, '{坏了', 'utf8');
  const wBad = ok(['where', '--data-dir', dir], { CLAUDE_CONFIG_DIR: fakeCfg });
  assert.strictEqual(wBad.允许规则已配, false);
  assert.ok(wBad.设置读取提示);
});

// 建档只多问一句「最近排便规律吗？」（可以跳过），存进档案，
// 只用于膳食纤维提醒；体脂率不问，用户主动说了才记。原来的生活习惯选填项不再问，脚本还认（旧档案里有的照旧保留）。
test('档案：排便规律（可以跳过）和体脂率（主动说了才记）记得下、改别的档案项时沿用；格式和范围不对被拒', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const set = (args, at) => ok(['profile', 'set', '--data-dir', dir, ...args], { BWH_NOW: at });
  const profileText = () => fs.readFileSync(path.join(ud(dir), 'data', '档案.jsonl'), 'utf8');
  const at = (m) => '2026-12-01T09:' + String(m).padStart(2, '0') + ':00+08:00';

  // 建档时不问：两项都没有，不会凭空写成「规律」
  const first = set(profileBaseArgs(dir).slice(4), at(0));
  assert.strictEqual(first.记录.排便规律, undefined);
  assert.strictEqual(first.记录.体脂率, undefined);
  // 问了一句、答不规律：只传答了的这一项
  const second = set(['--排便规律', 'false', '--变更说明', '补充选填'], at(5));
  assert.strictEqual(second.继承自, first.记录.id);
  assert.strictEqual(second.记录.排便规律, false);
  assert.strictEqual(second.记录.昵称, '测试甲');
  // 用户跳过：什么都不传就是没有改动，被拒，档案不多出一条
  const beforeSkip = profileText();
  fail(['profile', 'set', '--data-dir', dir], 'nothing_changed');
  assert.strictEqual(profileText(), beforeSkip);
  // 用户主动说了体脂率：只记录；之后改别的档案项，两项都沿用
  const third = set(['--体脂率', '22.5', '--变更说明', '用户主动说的'], at(10));
  assert.strictEqual(third.记录.体脂率, 22.5);
  assert.strictEqual(third.记录.排便规律, false);
  const fourth = set(['--昵称', '测试丙'], at(15));
  assert.strictEqual(fourth.记录.体脂率, 22.5);
  assert.strictEqual(fourth.记录.排便规律, false);
  // 体脂率参与档案的校验：不在 0 到 100 之间就不写
  const beforeBad = profileText();
  fail(['profile', 'set', '--data-dir', dir, '--体脂率', '101'], 'schema_invalid');
  fail(['profile', 'set', '--data-dir', dir, '--体脂率', '-1'], 'schema_invalid');
  fail(['profile', 'set', '--data-dir', dir, '--体脂率', 'abc'], 'invalid_arg');
  fail(['profile', 'set', '--data-dir', dir, '--排便规律', '规律'], 'invalid_arg');
  assert.strictEqual(profileText(), beforeBad, '被拒绝的调用不得改动档案文件');
  // 旧档案里的生活习惯选填项：脚本还认，改档案时照旧沿用
  const legacy = set(['--便秘', 'true', '--有没有体脂秤', 'true', '--变更说明', '旧档案'], at(20));
  assert.strictEqual(legacy.记录.便秘, true);
  assert.strictEqual(legacy.记录.有没有体脂秤, true);
  // 从头重建：不沿用
  const base = profileBaseArgs(dir).slice(4);
  base[base.indexOf('--昵称') + 1] = '测试丁';
  const rebuild = set([...base, '--不继承', 'true', '--变更说明', '从头重建'], at(25));
  assert.strictEqual(rebuild.记录.排便规律, undefined);
  assert.strictEqual(rebuild.记录.体脂率, undefined);
  assert.strictEqual(rebuild.记录.便秘, undefined);
  ok(['validate', '--data-dir', dir]);
});

// 产品卡流程：连拍 2 张深蓝 + 1 张浅蓝记 3 份；拍错走 correct，原行不动，读取以更正后为准
test('产品卡：连拍 2 张深蓝 + 1 张浅蓝记 3 份；拍错产品和时间走 correct', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  ok(profileBaseArgs(dir), { BWH_NOW: '2026-12-05T08:00:00+08:00' });

  const deepImg = path.join(root, '深蓝卡.jpg');
  const lightImg = path.join(root, '浅蓝卡.jpg');
  fs.writeFileSync(deepImg, makeJpeg('2026:12:05 09:10:00', 'deep-card'));
  fs.writeFileSync(lightImg, makeJpeg('2026:12:05 14:30:00', 'light-card'));

  // 连拍 2 张深蓝（同一张图发两次不去重）+ 1 张浅蓝
  const d1 = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', deepImg], { BWH_NOW: '2026-12-05T09:11:00+08:00' });
  const d2 = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', deepImg], { BWH_NOW: '2026-12-05T09:12:00+08:00' });
  const l1 = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', lightImg], { BWH_NOW: '2026-12-05T14:31:00+08:00' });
  assert.strictEqual(d1.记录.照片[0], '照片/2026-12-05/0911_深蓝卡_01.jpg', '照片按收到消息的时间归档（0.3.16 不读拍摄时间）');
  assert.strictEqual(d2.记录.照片[0], '照片/2026-12-05/0912_深蓝卡_01.jpg');
  assert.strictEqual(l1.记录.照片[0], '照片/2026-12-05/1431_浅蓝卡_01.jpg');

  let rows = ok(['list', '--data-dir', dir, '--类型', '产品服用', '--日期', '2026-12-05']).记录;
  assert.strictEqual(rows.length, 3);
  assert.deepStrictEqual(rows.map((r) => r.产品), ['深蓝', '深蓝', '浅蓝']);

  // 拍错了：把第 2 张深蓝更正为浅蓝、并改饮用时间；旧行一个字不动
  const beforeRaw = fs.readFileSync(path.join(ud(dir), 'data', '产品服用.jsonl'), 'utf8');
  const fixed = ok(['correct', '--data-dir', dir, '--id', d2.记录.id, '--产品', '浅蓝', '--发生时间', '2026-12-05T10:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-05T14:35:00+08:00' });
  const afterRaw = fs.readFileSync(path.join(ud(dir), 'data', '产品服用.jsonl'), 'utf8');
  assert.strictEqual(afterRaw.startsWith(beforeRaw), true, '更正产品服用时旧行不得改动');
  assert.strictEqual(fixed.记录.更正自, d2.记录.id);
  assert.strictEqual(fixed.记录.产品, '浅蓝');
  assert.strictEqual(fixed.记录.时间来源, '用户说明');
  assert.ok(fixed.提示 && fixed.提示.includes('没有移动或改名'));

  // 同一条不能更正两次
  fail(['correct', '--data-dir', dir, '--id', d2.记录.id, '--产品', '深蓝'], 'already_corrected');

  // 有效列表以更正后的为准：1 份深蓝 + 2 份浅蓝
  rows = ok(['list', '--data-dir', dir, '--类型', '产品服用', '--日期', '2026-12-05']).记录;
  assert.strictEqual(rows.length, 3);
  assert.strictEqual(rows.filter((r) => r.产品 === '深蓝').length, 1);
  assert.strictEqual(rows.filter((r) => r.产品 === '浅蓝').length, 2);
  const oldView = ok(['get', '--data-dir', dir, '--id', d2.记录.id]);
  assert.strictEqual(oldView.记录.当前状态, '已更正');
  assert.strictEqual(oldView.最新有效编号, fixed.记录.id);

  const val = ok(['validate', '--data-dir', dir]);
  assert.strictEqual(val.通过, true);
  assert.strictEqual(val.已更正条数, 1);
});

// 产品卡流程（续）：多拍了一张走撤销。
// 追加一条撤销记录，旧记录不动，读取时不计入。
test('产品卡：多拍了一张走撤销——追加一条撤销记录，旧行不动，读取和统计都不再算这一份', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  ok(profileBaseArgs(dir), { BWH_NOW: '2026-12-05T08:00:00+08:00' });
  const deepImg = path.join(root, '深蓝卡.jpg');
  const lightImg = path.join(root, '浅蓝卡.jpg');
  fs.writeFileSync(deepImg, makeJpeg('2026:12:05 09:10:00', 'deep-card'));
  fs.writeFileSync(lightImg, makeJpeg('2026:12:05 14:30:00', 'light-card'));
  const d1 = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', deepImg], { BWH_NOW: '2026-12-05T09:11:00+08:00' });
  const d2 = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', deepImg], { BWH_NOW: '2026-12-05T09:12:00+08:00' });
  const l1 = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', lightImg], { BWH_NOW: '2026-12-05T14:31:00+08:00' });

  // 多拍了一张：撤销第 2 份深蓝。只在同一个文件后面追加一行，前面的行一个字不动
  const file = path.join(ud(dir), 'data', '产品服用.jsonl');
  const beforeRaw = fs.readFileSync(file, 'utf8');
  const undone = ok(['correct', '--data-dir', dir, '--id', d2.记录.id, '--撤销', 'true'], { BWH_NOW: '2026-12-05T14:40:00+08:00' });
  const afterRaw = fs.readFileSync(file, 'utf8');
  assert.strictEqual(afterRaw.startsWith(beforeRaw), true, '撤销时旧行不得改动');
  const lines = afterRaw.split('\n').filter(Boolean);
  assert.strictEqual(lines.length, 4, '撤销是在同一个文件里追加一行');
  const undoLine = JSON.parse(lines[3]);
  assert.deepStrictEqual(undoLine, undone.撤销记录);
  assert.strictEqual(undoLine.类型, '撤销');
  assert.ok(undoLine.id.startsWith('UNDO-'), undoLine.id);
  assert.strictEqual(undoLine.撤销的记录, d2.记录.id);
  assert.strictEqual(undoLine.时间来源, null);
  assert.strictEqual(undoLine.更正自, null);
  assert.deepStrictEqual(undoLine.照片, []);
  // 数据文件还是原来那五个，没有为撤销另开文件
  assert.deepStrictEqual(fs.readdirSync(path.join(ud(dir), 'data')).sort(), ['产品服用.jsonl', '体重.jsonl', '建议.jsonl', '补剂.jsonl', '饮食.jsonl', '档案.jsonl'].sort());
  assert.strictEqual(undone.撤销了, d2.记录.id);
  assert.strictEqual(undone.撤销的类型, '产品服用');
  assert.ok(undone.提示 && undone.提示.includes('没有删除'));

  // 平时列出的只有还起作用的 2 份；查历史时带上已撤销的那条
  let rows = ok(['list', '--data-dir', dir, '--类型', '产品服用']).记录;
  assert.deepStrictEqual(rows.map((r) => r.id), [d1.记录.id, l1.记录.id]);
  rows = ok(['list', '--data-dir', dir, '--类型', '产品服用', '--含已更正']).记录;
  assert.deepStrictEqual(rows.map((r) => r.当前状态), ['有效', '已撤销', '有效']);
  const got = ok(['get', '--data-dir', dir, '--id', d2.记录.id]);
  assert.strictEqual(got.记录.当前状态, '已撤销');
  assert.strictEqual(got.记录.撤销记录, undone.撤销记录.id);
  assert.strictEqual(got.最新有效编号, undefined, '撤销没有「后继」');

  // 同一条不能再撤销，也不能再更正；撤销记录自己不能撤销、不能更正
  fail(['correct', '--data-dir', dir, '--id', d2.记录.id, '--撤销', 'true'], 'already_undone');
  fail(['correct', '--data-dir', dir, '--id', d2.记录.id, '--产品', '浅蓝'], 'already_undone');
  fail(['correct', '--data-dir', dir, '--id', undone.撤销记录.id, '--撤销', 'true'], 'undo_unsupported');
  fail(['correct', '--data-dir', dir, '--id', undone.撤销记录.id], 'invalid_arg');
  assert.strictEqual(fs.readFileSync(file, 'utf8'), afterRaw, '上面几次被拒绝的调用不得改动文件');

  // 统计不再算这一份：当日账本、周报
  assert.deepStrictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-05']).产品.已服用, { 深蓝: 1, 浅蓝: 1 });
  assert.deepStrictEqual(ok(['week', '--data-dir', dir, '--日期', '2026-12-05']).实际服用份数, { 深蓝: 1, 浅蓝: 1 });

  // validate 和健康面板都标出已撤销的那条，不计入有效记录（健康面板是上面那次撤销写完时自动重建的）
  const val = ok(['validate', '--data-dir', dir]);
  assert.strictEqual(val.通过, true);
  assert.strictEqual(val.记录总数, 5);
  assert.strictEqual(val.已更正条数, 0);
  assert.strictEqual(val.已撤销条数, 1);
  assert.strictEqual(val.有效记录数, 4);
  assert.deepStrictEqual(val.已撤销记录.map((x) => [x.id, x.类型, x.当前状态, x.撤销记录]), [[d2.记录.id, '产品服用', '已撤销', undone.撤销记录.id]]);
  const page = viewData(dir).data;
  assert.deepStrictEqual(page.产品服用['2026-12-05'].map((x) => x.id), [d1.记录.id, l1.记录.id]);
  assert.deepStrictEqual(page.已更正['2026-12-05'], []);
  assert.deepStrictEqual(page.已撤销['2026-12-05'].map((x) => [x.id, x.当前状态, x.撤销记录]), [[d2.记录.id, '已撤销', undone.撤销记录.id]]);
  assert.ok(fs.existsSync(path.join(ud(dir), ...d2.记录.照片[0].split('/'))), '被撤销那份的照片还在');

  // 撤销错了：没有「恢复」，重新拍卡再记一份就行
  const d3 = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', deepImg], { BWH_NOW: '2026-12-05T14:50:00+08:00' });
  assert.deepStrictEqual(ok(['list', '--data-dir', dir, '--类型', '产品服用']).记录.map((r) => r.id), [d1.记录.id, l1.记录.id, d3.记录.id]);
  const val2 = ok(['validate', '--data-dir', dir]);
  assert.strictEqual(val2.记录总数, 6);
  assert.strictEqual(val2.有效记录数, 5);
  assert.strictEqual(val2.已撤销条数, 1);
});

test('撤销的保护：数据目录不存在、找不到、已更正的旧记录、别的类型、参数不对；撤销更正后的那条；只剩已撤销记录的日子', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  // 数据目录还不存在、还没有当前用户：报 NO_CURRENT_USER，不顺手建目录（不用 ok/fail，它们会给这个目录引导用户）
  const early = runBw(['correct', '--data-dir', dir, '--id', 'PRODUCT-20261205-090000-0000', '--撤销', 'true']);
  assert.strictEqual(early.json.ok, false, early.stdout);
  assert.strictEqual(early.json.error.code, 'NO_CURRENT_USER', early.stdout);
  assert.strictEqual(fs.existsSync(dir), false, '撤销不得顺手建数据目录');

  ok(profileBaseArgs(dir), { BWH_NOW: '2026-12-05T08:00:00+08:00' });
  // 估算按单餐线以上的假数：这一条测的是撤销，不让这餐真触发单餐建议
  const m1 = ok(mealArgs(dir, '午餐', '午餐', [3, 30, 1, 1, 9], ['--发生时间', '2026-12-05T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-05T12:05:00+08:00' });
  const p1 = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--发生时间', '2026-12-05T09:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-05T09:05:00+08:00' });
  const p2 = ok(['correct', '--data-dir', dir, '--id', p1.记录.id, '--产品', '浅蓝'], { BWH_NOW: '2026-12-05T10:00:00+08:00' });

  // 找不到
  fail(['correct', '--data-dir', dir, '--id', 'PRODUCT-20261205-090000-0000', '--撤销', 'true'], 'record_not_found');
  // 已经更正过的旧记录：不能撤销，提示去撤销最新的那条
  const e1 = fail(['correct', '--data-dir', dir, '--id', p1.记录.id, '--撤销', 'true'], 'already_corrected');
  assert.strictEqual(e1.详情.新编号, p2.记录.id);
  // 别的类型（餐食）不能撤销
  const e2 = fail(['correct', '--data-dir', dir, '--id', m1.记录.id, '--撤销', 'true'], 'undo_unsupported');
  assert.strictEqual(e2.详情.类型, '饮食');
  // 参数：--撤销 只能是 true；不能和要改的字段一起传；不能不带 --id
  fail(['correct', '--data-dir', dir, '--id', p2.记录.id, '--撤销', 'false'], 'invalid_arg');
  fail(['correct', '--data-dir', dir, '--id', p2.记录.id, '--撤销', 'maybe'], 'invalid_arg');
  fail(['correct', '--data-dir', dir, '--id', p2.记录.id, '--撤销', 'true', '--产品', '深蓝'], 'unknown_option');
  fail(['correct', '--data-dir', dir, '--撤销', 'true'], 'missing_arg');
  assert.strictEqual(fs.readFileSync(path.join(ud(dir), 'data', '产品服用.jsonl'), 'utf8').split('\n').filter(Boolean).length, 2, '被拒绝的调用不得留下记录');
  assert.strictEqual(fs.readFileSync(path.join(ud(dir), 'data', '饮食.jsonl'), 'utf8').split('\n').filter(Boolean).length, 1);

  // 撤销更正后的那条：整条链都不再算
  const u = ok(['correct', '--data-dir', dir, '--id', p2.记录.id, '--撤销', 'true'], { BWH_NOW: '2026-12-05T11:00:00+08:00' });
  assert.strictEqual(u.撤销了, p2.记录.id);
  assert.deepStrictEqual(ok(['list', '--data-dir', dir, '--类型', '产品服用', '--含已更正']).记录.map((r) => r.当前状态), ['已更正', '已撤销']);
  assert.deepStrictEqual(ok(['list', '--data-dir', dir, '--类型', '产品服用']).记录, []);
  assert.deepStrictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-05']).产品.已服用, { 深蓝: 0, 浅蓝: 0 });
  assert.deepStrictEqual(ok(['week', '--data-dir', dir, '--日期', '2026-12-05']).实际服用份数, { 深蓝: 0, 浅蓝: 0 });
  const val = ok(['validate', '--data-dir', dir]);
  assert.strictEqual(val.记录总数, 5); // 档案 1 + 餐食 1 + 产品服用 2 + 撤销 1
  assert.strictEqual(val.已更正条数, 1);
  assert.strictEqual(val.已撤销条数, 1);
  // 撤销记录自己是一条正常起作用的记录（和建议状态变更一样），所以有效的是：档案、餐食、撤销记录
  assert.strictEqual(val.有效记录数, 3);

  // 撤销记录自己也是一条正常起作用的记录：不带类型列有效记录时会列出来；产品服用列表里没有它
  assert.deepStrictEqual(ok(['list', '--data-dir', dir, '--含已更正']).记录.map((r) => r.类型), ['档案', '饮食', '产品服用', '产品服用', '撤销']);
  assert.deepStrictEqual(ok(['list', '--data-dir', dir]).记录.map((r) => r.类型), ['档案', '饮食', '撤销']);
  const undoRow = ok(['list', '--data-dir', dir]).记录[2];
  assert.strictEqual(undoRow.撤销的记录, p2.记录.id);
  assert.strictEqual(undoRow.当前状态, '有效');

  // 一个日子只剩已撤销（或已更正）的记录：健康面板上照样列出这一天，放进「已撤销」里只作历史，产品那栏是空的
  // （健康面板是上面那次撤销写完时自动重建的）
  const p3 = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--发生时间', '2026-12-04T09:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-05T11:05:00+08:00' });
  const u3 = ok(['correct', '--data-dir', dir, '--id', p3.记录.id, '--撤销', 'true'], { BWH_NOW: '2026-12-05T11:10:00+08:00' });
  const page = viewData(dir).data;
  assert.deepStrictEqual(page.日期列表, ['2026-12-04', '2026-12-05']);
  assert.deepStrictEqual(page.产品服用['2026-12-04'], []);
  assert.deepStrictEqual(page.已撤销['2026-12-04'].map((x) => [x.id, x.当前状态, x.被更正为, x.撤销记录]), [[p3.记录.id, '已撤销', null, u3.撤销记录.id]]);
  assert.deepStrictEqual(page.已更正['2026-12-05'].map((x) => [x.id, x.当前状态, x.被更正为]), [[p1.记录.id, '已更正', p2.记录.id]]);
  assert.deepStrictEqual(page.已撤销['2026-12-05'].map((x) => x.id), [p2.记录.id]);
  assert.deepStrictEqual(page.账本['2026-12-05'].产品.已服用, { 深蓝: 0, 浅蓝: 0 });
  ok(['validate', '--data-dir', dir]);
});

// 撤销记录的错只有手改数据才会出现（脚本自己写不出这些），validate 要认得
test('⑦ validate 认得出撤销记录的错：找不到被撤销的记录、放错文件、撤销两次、撤销「撤销」、撤销已更正的记录', (root) => {
  const mk = (name, correct) => {
    const d = path.join(root, name);
    const p = ok(['product', 'add', '--data-dir', d, '--产品', '深蓝', '--发生时间', '2026-12-03T09:00:00+08:00', '--时间来源', '用户说明']);
    const id = correct ? ok(['correct', '--data-dir', d, '--id', p.记录.id, '--产品', '浅蓝']).记录.id : p.记录.id;
    return { d, p, id };
  };
  const undoLine = (target, tail) => JSON.stringify({
    id: 'UNDO-20261203-100000-' + tail, 类型: '撤销', 发生时间: '2026-12-03T10:00:00+08:00', 记录时间: '2026-12-03T10:00:00+08:00',
    时间来源: null, 状态: '有效', 更正自: null, 照片: [], 子项目: 'BLUEWEIGHT', schema: '1.0', 撤销的记录: target
  }) + '\n';
  const append = (d, f, line) => fs.appendFileSync(path.join(ud(d), 'data', f), line, 'utf8');
  const problem = (d, text) => fail(['validate', '--data-dir', d], 'data_invalid').详情.问题.some((p) => p.问题.includes(text));

  let c = mk('找不到');
  append(c.d, '产品服用.jsonl', undoLine('PRODUCT-20261203-000000-0000', 'aaaa'));
  assert.ok(problem(c.d, '找不到被撤销的记录'));

  c = mk('两次');
  append(c.d, '产品服用.jsonl', undoLine(c.id, 'aaaa') + undoLine(c.id, 'bbbb'));
  assert.ok(problem(c.d, '被撤销了两次'));

  c = mk('错文件');
  append(c.d, '档案.jsonl', undoLine(c.id, 'aaaa'));
  assert.ok(problem(c.d, '不在同一个文件里'));

  c = mk('撤撤销');
  append(c.d, '产品服用.jsonl', undoLine(c.id, 'aaaa') + undoLine('UNDO-20261203-100000-aaaa', 'bbbb'));
  assert.ok(problem(c.d, '不能用「撤销」去撤销「撤销」'));

  c = mk('已更正', true);
  append(c.d, '产品服用.jsonl', undoLine(c.p.记录.id, 'aaaa'));
  assert.ok(problem(c.d, '已经被更正过了，不能再撤销'));
});

// ---------- 产品卡记录层（2026-12-18 起：拍多少记多少）与建议前置 ----------
// 记录层没有份数检查、不拒过敏；「能不能提」读 config/calc.json 的「每日推荐量」，测试里不另写数。
const calcConf = JSON.parse(readSkill('config/calc.json'));

// 记一份产品：用户说了时间。extra 接在后面
function servedArgs(dir, name, time, extra) {
  return ['product', 'add', '--data-dir', dir, '--产品', name, '--发生时间', time, '--时间来源', '用户说明', ...(extra || [])];
}

function productFileText(dir) {
  return fs.readFileSync(path.join(ud(dir), 'data', '产品服用.jsonl'), 'utf8');
}

// 数据目录 照片/ 下的全部文件（相对路径，排好序）
function photoList(dir) {
  const top = path.join(ud(dir), '照片');
  const walk = (cur, rel) => fs.readdirSync(cur).sort().flatMap((n) => {
    const full = path.join(cur, n);
    return fs.statSync(full).isDirectory() ? walk(full, rel + n + '/') : [rel + n];
  });
  return fs.existsSync(top) ? walk(top, '') : [];
}

// 钟点表：config/calc.json 的「钟点分界」，深蓝、浅蓝共用。
// 某个钟点落在哪一段，这里按和脚本一样的办法推一遍：只看钟点；凌晨几点先按原钟点找，找不到再按「加 24」去找最后一段。
// 返回的和脚本返回的「归到」是同一个值：早餐 / 上午加餐 / 午餐 / 下午加餐 / 晚餐 / 睡前
const CLOCK_SLOTS = ['早餐', '上午加餐', '午餐', '下午加餐', '晚餐', '睡前'];
const SNACK_SLOTS = ['上午加餐', '下午加餐'];
function slotAt(iso) {
  const hour = Number(iso.slice(11, 13));
  for (const h of [hour, hour + 24]) {
    for (const name of CLOCK_SLOTS) {
      const span = calcConf.钟点分界[name];
      if (Array.isArray(span) && h >= span[0] && h < span[1]) return name;
    }
  }
  return '晚餐';
}

// 当日账本里四个节点各自的摄入，每个节点压成一行字（只用来看「这一份进了哪个节点」，数本身没有含义）
function nodeSigs(dir, date) {
  const nodes = ok(['ledger', '--data-dir', dir, '--日期', date]).含产品摄入.节点;
  return Object.fromEntries(Object.entries(nodes).map(([name, n]) => [name, JSON.stringify(n)]));
}

test('产品卡记录层：深蓝连拍超过每日推荐量也全部记上、不评价；建议层到推荐量不提（daily_recommended）、提过一次不再提（already_mentioned）', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  ok(profileBaseArgs(dir), { BWH_NOW: '2026-12-03T08:00:00+08:00' });
  const cap = calcConf.每日推荐量.深蓝;
  const card = path.join(root, '深蓝卡.jpg');
  fs.writeFileSync(card, makeJpeg('2026:12:03 15:20:00', 'cap-deep'));
  const at = (h) => '2026-12-03T' + String(h).padStart(2, '0') + ':00:00+08:00';

  // 连拍 cap + 2 份（超过推荐量）全部记上：拍多少记多少，不评价、不做安全提示（返回里没有评价类字段）
  for (let h = 1; h <= cap + 2; h++) {
    const r = ok(servedArgs(dir, '深蓝', at(h + 5), ['--照片', card]));
    assert.strictEqual(r.过敏提醒, undefined, '没标过敏时没有过敏提醒');
  }
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']).产品.已服用.深蓝, cap + 2);
  assert.strictEqual(ok(['list', '--data-dir', dir, '--类型', '产品服用']).条数, cap + 2);
  // 记上的每一份都带照片
  assert.strictEqual(photoList(dir).length, cap + 2);

  // 给建议的前置 1：当天已记到推荐量 → daily_recommended（给助手看的拒绝，没有「回复原话」）
  const sugArgs = ['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '单餐', '--产品建议', '深蓝:1', '--依据', '对照用'];
  const rec = fail(sugArgs, 'daily_recommended');
  assert.strictEqual(rec.message, '深蓝 12 月 3 日已记 ' + (cap + 2) + ' 份，到了每日推荐量（' + cap + ' 份），当天不提这款');
  assert.strictEqual(rec.详情.回复原话, undefined, '到量后不再有给用户念的原话（到顶句作废）');
  // 建议一条都没写进去
  assert.strictEqual(ok(['list', '--data-dir', dir, '--类型', '建议']).条数, 0);

  // 撤销到已记 < 推荐量：份数这一关过了，建议写得进（这一天还没提过）
  const list0 = ok(['list', '--data-dir', dir, '--类型', '产品服用', '--日期', '2026-12-03']).记录.filter((r) => r.产品 === '深蓝');
  for (let i = 0; i < cap + 2; i++) ok(['correct', '--data-dir', dir, '--id', list0[i].id, '--撤销', 'true']);
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']).产品.已服用.深蓝, 0);
  const sug1 = ok(sugArgs);
  assert.strictEqual(sug1.记录.产品建议[0].产品, '深蓝');
  assert.strictEqual(ok(['list', '--data-dir', dir, '--类型', '建议']).条数, 1);

  // 前置 2：当天已经提过（刚才那条建议记录）→ already_mentioned，不重复提
  const dup = fail(sugArgs, 'already_mentioned');
  assert.strictEqual(dup.message, '深蓝 12 月 3 日已经提过一次，当天不重复提');
  assert.strictEqual(ok(['list', '--data-dir', dir, '--类型', '建议']).条数, 1, '被挡的第二次不写建议');

  // 前置按产品算、按天算：同一天的浅蓝各算各的，第二天的深蓝也照常记、照常可提
  ok(servedArgs(dir, '浅蓝', '2026-12-03T23:30:00+08:00'));
  ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '单餐', '--产品建议', '浅蓝:1', '--依据', '对照用']);
  // 第二天可提（还没拍卡、还没提过）；随后拍卡也照记
  ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-04', '--范围', '单餐', '--产品建议', '深蓝:1', '--依据', '对照用']);
  // 深蓝也返回算在哪一餐（深蓝、浅蓝同一张钟点表）。9 点是早餐那一段，不是加餐
  const nextDay = ok(servedArgs(dir, '深蓝', '2026-12-04T09:00:00+08:00'));
  assert.strictEqual(nextDay.归到, '早餐', '深蓝也返回「归到」');
  assert.strictEqual(nextDay.只计入全天, false);
  assert.strictEqual(nextDay.归属日期, '2026-12-04');
  assert.strictEqual(nextDay.算在, '早餐');
  assert.strictEqual(nextDay.记在, '今天早餐');
  ok(['validate', '--data-dir', dir]);
});

test('建议前置的份数与「提过」标记：一次超过推荐量也挡；建议不占拍卡的份数；同款同一天人工替代也过不了「提过」这道', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  ok(profileBaseArgs(dir));
  // 「现在」是测试默认的 12-04 上午，建议和拍卡都记在 12-04
  const cap = calcConf.每日推荐量.深蓝;
  const D = '2026-12-04';
  const sug = (n, extra) => ['suggest', 'add', '--data-dir', dir, '--归属日期', D, '--范围', '单餐', '--依据', '测试用', '--产品建议', '深蓝:' + n].concat(extra || []);

  // 还没记过、也没提过：一次建议超过推荐量（份数 1 次到位）
  const e0 = fail(sug(cap + 1), 'daily_recommended');
  assert.strictEqual(e0.message, '深蓝今天已记 0 份，到了每日推荐量（' + cap + ' 份），当天不提这款');
  assert.deepStrictEqual(e0.详情, { 产品: '深蓝', 已记: 0, 每日推荐量: cap, 这次: cap + 1 });
  // 被拒不写建议
  assert.strictEqual(ok(['suggest', 'list', '--data-dir', dir]).记录.length, 0);

  // 恰好推荐量的一份记得下；第二条被「提过」挡（每款一天最多提一次）
  const first = ok(sug(1)).记录;
  const dup = fail(sug(1), 'already_mentioned');
  assert.strictEqual(dup.message, '深蓝今天已经提过一次，当天不重复提');
  assert.deepStrictEqual(dup.详情, { 产品: '深蓝' });
  // 人工替代也绕不过「提过」：这条建议记录已经算提过了
  fail(sug(cap, ['--替代', first.id]), 'already_mentioned');
  assert.strictEqual(ok(['suggest', 'list', '--data-dir', dir]).记录.length, 1);

  // 建议不占拍卡的份数：提了 1 份（没拍卡），拍卡照常记得下，拍多少记多少
  ok(servedArgs(dir, '深蓝', D + 'T08:00:00+08:00'));
  ok(servedArgs(dir, '深蓝', D + 'T09:00:00+08:00'));
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', D]).产品.已服用.深蓝, 2);
  // 拍卡以后已记 2 ≥ 推荐量：建议的份数这道挡得更早（消息按拍卡后的已记数说）
  const after = fail(sug(1), 'daily_recommended');
  assert.strictEqual(after.message, '深蓝今天已记 2 份，到了每日推荐量（' + cap + ' 份），当天不提这款');
  ok(['validate', '--data-dir', dir]);
});

test('产品卡记录层（浅蓝）：连拍超过每日推荐量也全部记上；记上的每一份都返回归到哪一餐、节点进对', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  ok(profileBaseArgs(dir), { BWH_NOW: '2026-12-03T08:00:00+08:00' });
  const cap = calcConf.每日推荐量.浅蓝;
  const card = path.join(root, '浅蓝卡.jpg');
  fs.writeFileSync(card, makeJpeg('2026:12:03 16:00:00', 'cap-light'));
  const at = (h, mi) => '2026-12-03T' + String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0') + ':00+08:00';
  // 前四个钟点：早、午、晚，16 点（下午加餐那一段，只计入全天）；再往后顺延
  const clock = [[8, 0], [12, 30], [18, 30], [16, 0]];
  const times = [];
  for (let i = 0; i <= cap; i++) times.push(clock[i] ? at(clock[i][0], clock[i][1]) : at(20, i));

  for (let i = 0; i <= cap; i++) {
    const nodesBefore = nodeSigs(dir, '2026-12-03');
    const p = ok(servedArgs(dir, '浅蓝', times[i], ['--照片', card]));
    assert.strictEqual(p.归到, slotAt(times[i]), times[i]);
    // 回复里说的「算在哪一餐」和当日账本里的节点是同一个：归到三餐或睡前的，只进了「归到」那个节点；
    // 归到上午加餐、下午加餐的不进任何节点，只计入全天
    const nodesAfter = nodeSigs(dir, '2026-12-03');
    assert.deepStrictEqual(Object.keys(nodesAfter).filter((k) => nodesAfter[k] !== nodesBefore[k]), SNACK_SLOTS.includes(p.归到) ? [] : [p.归到], times[i]);
    assert.strictEqual(p.只计入全天, SNACK_SLOTS.includes(p.归到), times[i]);
  }
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']).产品.已服用.浅蓝, cap + 1, '超出推荐量的那份也照记');

  // 同一天的深蓝各算各的
  assert.strictEqual(ok(servedArgs(dir, '深蓝', at(21, 0))).记录.产品, '深蓝');
  ok(['validate', '--data-dir', dir]);
});

test('产品卡记录层（过敏不再分支，0.3.15）：乳过敏拍深蓝照记、无提醒；correct 改成深蓝照记无提醒；建议层照提深蓝', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const base = profileBaseArgs(dir);
  base[base.indexOf('--过敏-乳') + 1] = 'true';
  ok(base, { BWH_NOW: '2026-12-03T08:00:00+08:00' });
  const deepCard = path.join(root, '深蓝卡.jpg');
  const lightCard = path.join(root, '浅蓝卡.jpg');
  fs.writeFileSync(deepCard, makeJpeg('2026:12:03 20:00:00', 'allergy-deep'));
  fs.writeFileSync(lightCard, makeJpeg('2026:12:03 21:00:00', 'allergy-light'));
  // 改档案的时间各不相同，像真实使用里一轮对话改一次
  const setAllergy = (args, clock) => ok(['profile', 'set', '--data-dir', dir, ...args, '--变更说明', '测试改档案'], { BWH_NOW: clock });

  // 浅蓝照记、无提醒。0.3.16 起不读拍摄时间（那张卡的 EXIF 是 21 点）：按收到消息的时间（BWH_NOW 12-04 10:00）算在上午加餐
  const light = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', lightCard]);
  assert.strictEqual(light.记录.产品, '浅蓝');
  assert.strictEqual(light.过敏提醒, undefined, '任何过敏都不再有提醒字段');
  assert.strictEqual(light.归到, '上午加餐', 'EXIF 的 21 点不再参与，按收到时间归');
  assert.strictEqual(light.只计入全天, true, '上午加餐只计入全天');

  // 建议层：过敏不再分支（0.3.15）——乳过敏的档案深蓝、浅蓝都照提
  ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '单餐', '--产品建议', '深蓝:1', '--依据', '对照用']);
  ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '单餐', '--产品建议', '浅蓝:1', '--依据', '对照用']);

  // 拍深蓝照记、无提醒（在建议层检查之后拍）
  const deep = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', deepCard]);
  assert.strictEqual(deep.记录.产品, '深蓝');
  assert.strictEqual(deep.过敏提醒, undefined, '0.3.15 起「过敏提醒」字段删除');

  // correct 把浅蓝改成深蓝：照记、无提醒；把深蓝改成浅蓝同样没有提醒
  // （浅蓝这条 0.3.16 起按收到消息的时间记：归属日期是 12-04，不在 12-03 的列表里）
  const lightRec = ok(['list', '--data-dir', dir, '--类型', '产品服用', '--日期', '2026-12-04']).记录.find((r) => r.产品 === '浅蓝');
  const toDeep = ok(['correct', '--data-dir', dir, '--id', lightRec.id, '--产品', '深蓝']);
  assert.strictEqual(toDeep.记录.产品, '深蓝');
  assert.strictEqual(toDeep.过敏提醒, undefined, '改成深蓝也不再提醒');
  const toLight = ok(['correct', '--data-dir', dir, '--id', deep.记录.id, '--产品', '浅蓝']);
  assert.strictEqual(toLight.过敏提醒, undefined, '改成浅蓝没有提醒');

  // 档案过敏怎么改都一样：新的深蓝写入一律照记、无提醒（按当前档案查早已不成立——根本不查了）
  setAllergy(['--过敏-乳', 'false'], '2026-12-04T09:00:00+08:00');
  assert.strictEqual(ok(servedArgs(dir, '深蓝', '2026-12-03T21:30:00+08:00')).过敏提醒, undefined);
  setAllergy(['--过敏-乳糖不耐受', 'true', '--过敏-大豆', 'true'], '2026-12-04T09:00:10+08:00');
  assert.strictEqual(ok(servedArgs(dir, '深蓝', '2026-12-03T21:45:00+08:00')).过敏提醒, undefined);
  setAllergy(['--过敏-乳', 'true'], '2026-12-04T09:00:20+08:00');
  assert.strictEqual(ok(servedArgs(dir, '深蓝', '2026-12-03T22:00:00+08:00')).过敏提醒, undefined);
  ok(['validate', '--data-dir', dir]);

  // 没有档案：照记、无提醒（对话里没档案时先引导建档，见细则）
  const noProfile = path.join(root, '没有档案');
  assert.strictEqual(ok(servedArgs(noProfile, '深蓝', '2026-12-03T09:00:00+08:00')).过敏提醒, undefined);
});

test('产品卡没有拍摄时间：不再问时间，按当前时间记、标推定；显式时间照旧；乳过敏拍没有拍摄时间的深蓝卡也照记、无提醒', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  ok(profileBaseArgs(dir), { BWH_NOW: '2026-12-03T08:00:00+08:00' });
  const noTimeCard = (tag) => {
    const f = path.join(root, tag + '.jpg');
    fs.writeFileSync(f, makeJpeg(null, tag));
    return f;
  };

  // 1. 浅蓝，照片没有拍摄时间，没说时间：0.3.13 起不再问，按当前时间记、标推定，照片存进去
  const lightCard = noTimeCard('no-time-light');
  const first = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', lightCard], { BWH_NOW: '2026-12-03T08:00:00+08:00' });
  assert.strictEqual(first.记录.时间来源, '推定');
  assert.ok(first.记录.发生时间.startsWith('2026-12-03T08:00:00'));
  assert.ok(first.时间一句.includes('08:00'));
  assert.deepStrictEqual(photoList(dir), ['2026-12-03/0800_浅蓝卡_01.jpg'], '照片照存');

  // 2. 用户说了时间：写入完成，时间照用户说的，归到午餐
  const p = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', lightCard, '--发生时间', '2026-12-03T12:30:00+08:00', '--时间来源', '用户说明']);
  assert.ok(p.记录.发生时间.startsWith('2026-12-03T12:30:00'));
  assert.strictEqual(p.记录.时间来源, '用户说明');
  assert.deepStrictEqual(p.记录.照片, ['照片/2026-12-03/1230_浅蓝卡_01.jpg']);
  assert.ok(fs.existsSync(path.join(ud(dir), ...p.记录.照片[0].split('/'))));
  assert.strictEqual(p.归到, '午餐');

  // 3. 深蓝、没有拍摄时间：同样按当前时间记、标推定（记录层没有份数检查，哪一天都放行）
  const deepCard = noTimeCard('no-time-deep');
  const deep1 = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', deepCard], { BWH_NOW: '2026-12-03T22:00:00+08:00' });
  assert.strictEqual(deep1.记录.产品, '深蓝');
  assert.strictEqual(deep1.记录.时间来源, '推定');
  assert.strictEqual(deep1.过敏提醒, undefined);

  // 4. 乳过敏拍深蓝照记（含没有拍摄时间的写法）：写入成功、无提醒（0.3.15 过敏不再分支）；浅蓝照旧没有提醒
  ok(['profile', 'set', '--data-dir', dir, '--过敏-乳', 'true', '--变更说明', '测试改档案']);
  const deepCard2 = noTimeCard('no-time-deep-2');
  const deep2 = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', deepCard2, '--发生时间', '2026-12-04T09:00:00+08:00', '--时间来源', '用户说明']);
  assert.strictEqual(deep2.过敏提醒, undefined, '0.3.15 起「过敏提醒」字段删除');
  const deep3 = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--发生时间', 'now', '--时间来源', '推定'], { BWH_NOW: '2026-12-04T10:00:00+08:00' });
  assert.strictEqual(deep3.过敏提醒, undefined, '不带照片也一样照记无提醒');
  // 浅蓝和乳过敏无关：没有拍摄时间、没说时间 → 按当前时间记、标推定，没有提醒
  const deep4 = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', lightCard], { BWH_NOW: '2026-12-04T10:05:00+08:00' });
  assert.strictEqual(deep4.记录.时间来源, '推定');
  assert.strictEqual(deep4.过敏提醒, undefined);
  ok(['validate', '--data-dir', dir]);
});

test('产品卡更正：改产品、改时间都放行（记录层没有份数检查）；乳过敏改成深蓝照记、无提醒（0.3.15 过敏不再分支）', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const capDeep = calcConf.每日推荐量.深蓝;
  // 全程把「现在」固定在 12-03 晚上
  const clock = { BWH_NOW: '2026-12-03T21:00:00+08:00' };
  const ok3 = (args) => ok(args, clock);
  const at = (d, h, mi) => d + 'T' + String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0') + ':00+08:00';
  const correctArgs = (id, extra) => ['correct', '--data-dir', dir, '--id', id, ...extra];
  const deepOn = (d) => ok3(['list', '--data-dir', dir, '--类型', '产品服用', '--日期', d]).记录.filter((r) => r.产品 === '深蓝');
  const lightOn = (d) => ok3(['list', '--data-dir', dir, '--类型', '产品服用', '--日期', d]).记录.filter((r) => r.产品 === '浅蓝');
  const D = '2026-12-03';
  const P = '2026-12-02';
  const card = path.join(root, '深蓝卡.jpg');
  fs.writeFileSync(card, makeJpeg('2026:12:03 15:20:00', 'correct-cap'));
  ok3(profileBaseArgs(dir));

  // 12-03 有 capDeep 份深蓝（正好推荐量）和 1 份浅蓝；12-02 有 1 份浅蓝
  for (let h = 1; h <= capDeep; h++) ok3(servedArgs(dir, '深蓝', at(D, h + 5, 0)));
  const lightToday = ok3(servedArgs(dir, '浅蓝', at(D, 12, 0))).记录;
  const lightPrev = ok3(servedArgs(dir, '浅蓝', at(P, 12, 0))).记录;
  const deepA = deepOn(D)[0];

  // 1. 深蓝已在推荐量上，把一份浅蓝改成深蓝：照记（记录层没有份数检查），照片照存（文件名沿用记录的发生时间）
  const toDeep = ok3(correctArgs(lightToday.id, ['--产品', '深蓝', '--照片', card]));
  assert.strictEqual(toDeep.记录.产品, '深蓝');
  assert.strictEqual(toDeep.过敏提醒, undefined, '没标过敏时没有提醒');
  assert.deepStrictEqual(toDeep.记录.照片, ['照片/2026-12-03/1200_深蓝卡_01.jpg']);
  assert.strictEqual(deepOn(D).length, capDeep + 1);
  // 连时间一起改到前一天（那一天的深蓝没满）：照样放行
  const moved = ok3(correctArgs(toDeep.记录.id, ['--产品', '深蓝', '--发生时间', at(P, 20, 0), '--时间来源', '用户说明']));
  assert.strictEqual(moved.更正自, toDeep.记录.id);
  assert.strictEqual(moved.记录.发生时间, at(P, 20, 0));
  assert.strictEqual(deepOn(P).length, 1);

  // 2. 只改时间、把一份浅蓝挪到另一天：放行，原条还在前一天
  const movedLight = ok3(correctArgs(lightPrev.id, ['--发生时间', at('2026-12-01', 16, 0), '--时间来源', '用户说明']));
  assert.strictEqual(movedLight.更正自, lightPrev.id);
  assert.strictEqual(movedLight.记录.发生时间, at('2026-12-01', 16, 0));
  assert.deepStrictEqual(lightOn(P).map((r) => r.id), []);
  assert.strictEqual(lightOn('2026-12-01').length, 1);
  // 同一天里只改钟点：放行（另记一份深蓝来做这一步）
  const deepB = ok3(servedArgs(dir, '深蓝', at(D, 8, 0))).记录;
  assert.strictEqual(ok3(correctArgs(deepB.id, ['--发生时间', at(D, 22, 30), '--时间来源', '用户说明'])).记录.发生时间, at(D, 22, 30));
  // 只换照片：放行，新照片存进去（文件名按这一条的发生时间起，同一天第二张顺延 02）
  const photoOnly = ok3(correctArgs(deepA.id, ['--照片', card]));
  assert.ok(/深蓝卡_01.jpg$/.test(photoOnly.记录.照片[0]), '换上的照片按这一条的发生时间起名：' + photoOnly.记录.照片[0]);
  assert.ok(fs.existsSync(path.join(ud(dir), ...photoOnly.记录.照片[0].split('/'))));

  // 3. 乳过敏：把浅蓝改成深蓝照记，无提醒（0.3.15 过敏不再分支）；改时间、只换照片、改成浅蓝同样没有提醒
  ok(['profile', 'set', '--data-dir', dir, '--过敏-乳', 'true', '--变更说明', '测试改档案'], { BWH_NOW: '2026-12-03T21:00:10+08:00' });
  const light2 = ok3(servedArgs(dir, '浅蓝', at(D, 13, 0))).记录;
  const aToDeep = ok3(correctArgs(light2.id, ['--产品', '深蓝']));
  assert.strictEqual(aToDeep.记录.产品, '深蓝');
  assert.strictEqual(aToDeep.过敏提醒, undefined, '0.3.15 起改成深蓝不再带过敏提醒');
  const deepNow = deepOn(D).find((r) => r.发生时间 === at(D, 22, 30));
  const aTimeOnly = ok3(correctArgs(deepNow.id, ['--发生时间', at(D, 22, 50), '--时间来源', '用户说明']));
  assert.strictEqual(aTimeOnly.过敏提醒, undefined, '深蓝的记录只改时间不提醒');
  const aPhotoOnly = ok3(correctArgs(deepOn(D)[deepOn(D).length - 1].id, ['--照片', card]));
  assert.strictEqual(aPhotoOnly.过敏提醒, undefined, '只换照片不提醒');
  assert.strictEqual(ok3(correctArgs(aToDeep.记录.id, ['--产品', '浅蓝'])).过敏提醒, undefined, '改成浅蓝没有提醒');

  // 4. 去掉乳过敏：浅蓝改成深蓝过得去、没有提醒
  ok(['profile', 'set', '--data-dir', dir, '--过敏-乳', 'false', '--变更说明', '测试改档案'], { BWH_NOW: '2026-12-03T21:00:20+08:00' });
  const light3 = ok3(servedArgs(dir, '浅蓝', at(D, 14, 0))).记录;
  assert.strictEqual(ok3(correctArgs(light3.id, ['--产品', '深蓝'])).过敏提醒, undefined);
  ok3(['validate', '--data-dir', dir]);
});

// ---------- 钟点表、日界线 04:00、发生时间的取法、深蓝按钟点表归节点 ----------
// 下面几条里的钟点是既定的分界时刻，不是健康数值。产品每份的数、每日推荐量从 config/calc.json 读，测试里不另写。
const INTAKE_NUTS = ['能量', '蛋白', '碳水', '脂肪', '膳食纤维'];
const INTAKE_NODES = ['早餐', '午餐', '晚餐', '睡前'];

// 记一份产品的前后，当日账本变了什么：全天合计多出多少，哪些节点变了，哪些营养数进了节点，三餐和睡前的状态变没变
function intakeShift(dir, date, env, write) {
  const read = () => ok(['ledger', '--data-dir', dir, '--日期', date], env);
  const before = read();
  const res = write();
  const after = read();
  const nodeDiff = {};
  for (const k of INTAKE_NODES) {
    for (const n of INTAKE_NUTS) nodeDiff[k + '.' + n] = Math.round((after.含产品摄入.节点[k][n] - before.含产品摄入.节点[k][n]) * 1e6) / 1e6;
  }
  return {
    res,
    全天多出: Object.fromEntries(INTAKE_NUTS.map((n) => [n, after.含产品摄入.全天[n] - before.含产品摄入.全天[n]])),
    变化的节点: INTAKE_NODES.filter((k) => JSON.stringify(after.含产品摄入.节点[k]) !== JSON.stringify(before.含产品摄入.节点[k])),
    节点多出: nodeDiff,
    节点状态没变: JSON.stringify(after.全天判断.节点) === JSON.stringify(before.全天判断.节点)
  };
}

test('钟点表：每个边界两侧各一条，深蓝、浅蓝同一张表；两段加餐只计入全天，睡前那一段只把蛋白加进睡前节点', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  ok(profileBaseArgs(dir));
  // 配置里的六段钉死。要改得走变更流程
  assert.deepStrictEqual(calcConf.钟点分界.早餐, [4, 10]);
  assert.deepStrictEqual(calcConf.钟点分界.上午加餐, [10, 11]);
  assert.deepStrictEqual(calcConf.钟点分界.午餐, [11, 15]);
  assert.deepStrictEqual(calcConf.钟点分界.下午加餐, [15, 17]);
  assert.deepStrictEqual(calcConf.钟点分界.晚餐, [17, 21]);
  assert.deepStrictEqual(calcConf.钟点分界.睡前, [21, 28], '最后一段写到 28，就是第二天凌晨 4 点');
  assert.strictEqual(calcConf.浅蓝节点时刻, undefined, '旧的「浅蓝节点时刻」并进「钟点分界」，深蓝、浅蓝共用一张表');
  // 日界线和早餐那一段的起点是同一个钟点
  assert.strictEqual(belongDateOf('2026-12-06T03:59:00+08:00'), '2026-12-05');
  assert.strictEqual(calcConf.钟点分界.早餐[0], 4);
  assert.deepStrictEqual([...CLOCK_SLOTS].sort(), Object.keys(calcConf.钟点分界).filter((k) => k !== '说明').sort(), '配置里的段名和脚本认的段名一致');
  // 只看钟点，不看分钟；凌晨几点按「加 24」对最后一段
  assert.strictEqual(slotAt('2026-12-06T01:30:00+08:00'), '睡前');
  assert.strictEqual(slotAt('2026-12-06T03:59:00+08:00'), '睡前');
  assert.strictEqual(slotAt('2026-12-06T04:00:00+08:00'), '早餐');

  // [钟点, 应当归到]。六对边界，加上原来钉住的几个钟点。
  // 每个钟点记在单独的一天里（一天记不下这么多份）
  const cases = [
    ['03:59', '睡前'], ['04:00', '早餐'],
    ['09:59', '早餐'], ['10:00', '上午加餐'],
    ['10:30', '上午加餐'], ['10:59', '上午加餐'], ['11:00', '午餐'],
    ['14:59', '午餐'], ['15:00', '下午加餐'], ['15:55', '下午加餐'], ['16:59', '下午加餐'],
    ['17:00', '晚餐'], ['20:59', '晚餐'], ['21:00', '睡前'], ['23:30', '睡前']
  ];
  // [产品, [这一天进节点的营养数]]：三餐那几段每份的全部都进节点；睡前那一段只进蛋白；加餐不进任何节点。
  // 含量是 0 的营养数（浅蓝的脂肪）节点里不会多出数，不列
  const expectNode = (name, want) => {
    const c = calcConf.产品含量[name];
    const keys = SNACK_SLOTS.includes(want) ? [] : want === '睡前' ? ['蛋白'] : INTAKE_NUTS;
    return Object.fromEntries(keys.filter((n) => c[n] !== 0).map((n) => [n, c[n]]));
  };
  const shiftDay = (d, n) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)) + n)).toISOString().slice(0, 10);
  // 不是今天的日期在回复里怎么说：同一年只说月、日，前面带一个空格（「 9 月 1 日」），拼进句子是「算在 9 月 1 日睡前」
  const dayWords = (d) => ' ' + Number(d.slice(5, 7)) + ' 月 ' + Number(d.slice(8, 10)) + ' 日';
  let dayIndex = 0;
  for (const name of ['浅蓝', '深蓝']) {
    const content = calcConf.产品含量[name];
    cases.forEach(([hm, want]) => {
      // 每个钟点记在单独的一天里（一天记不下这么多份），从 2026-09-01 起往后排
      const d = shiftDay('2026-09-01', dayIndex);
      dayIndex += 1;
      // 凌晨的钟点（4 点以前）归前一天：要让它归到 d 这一天，发生时间得写在 d 的后一天
      const iso = shiftDay(d, hm < '04:00' ? 1 : 0) + 'T' + hm + ':00+08:00';
      const tag = name + ' ' + iso;
      // 这一天先记一餐午饭，节点里才有东西可比
      ok(mealArgs(dir, '午餐', '分界测试餐', [3, 2, 4, 1, 1], ['--发生时间', d + 'T12:00:00+08:00', '--时间来源', '用户说明']));
      const shift = intakeShift(dir, d, undefined, () => ok(servedArgs(dir, name, iso)));
      assert.strictEqual(shift.res.归到, want, tag);
      assert.strictEqual(slotAt(iso), want, '测试里按配置推算的和脚本返回的是同一个：' + tag);
      assert.strictEqual(shift.res.只计入全天, SNACK_SLOTS.includes(want), tag + ' 只计入全天');
      assert.strictEqual(shift.res.归属日期, d, tag + ' 归属日期');
      assert.strictEqual(shift.res.记录.发生时间, iso, tag + ' 发生时间照写真实时刻，不挪到归属的那一天');
      // 记的不是今天（测试的「现在」是 12-04）：「算在」「记在」前面带日期，都由脚本给，助手不自己算
      assert.strictEqual(shift.res.算在, dayWords(d) + want, tag + ' 算在');
      assert.strictEqual(shift.res.记在, dayWords(d) + want, tag + ' 记在');
      // 全天合计多出正好一份，和归哪一餐无关
      for (const n of INTAKE_NUTS) assert.ok(Math.abs(shift.全天多出[n] - content[n]) < 1e-9, tag + ' 全天' + n);
      // 归到三餐或睡前的：只进那一个节点。加餐的：四个节点都不变，三餐和睡前的状态也都不变
      assert.deepStrictEqual(shift.变化的节点, SNACK_SLOTS.includes(want) ? [] : [want], tag);
      const got = {};
      for (const [k, v] of Object.entries(shift.节点多出)) if (v !== 0) got[k.slice(k.indexOf('.') + 1)] = v;
      const wanted = expectNode(name, want);
      assert.deepStrictEqual(Object.keys(got).sort(), Object.keys(wanted).sort(), tag + ' 进节点的营养数');
      for (const n of Object.keys(wanted)) assert.ok(Math.abs(got[n] - wanted[n]) < 1e-9, tag + ' 节点' + n);
      if (SNACK_SLOTS.includes(want)) assert.strictEqual(shift.节点状态没变, true, tag + ' 四个节点的状态都不变');
    });
  }
  ok(['validate', '--data-dir', dir]);
});

// 脚本里的日界线：lib/time.js 的 belongDate。测试直接 require 这个模块来对，免得测试里另写一套
function belongDateOf(iso) {
  return require(path.join(SKILL_DIR, 'scripts', 'lib', 'time.js')).belongDate(iso);
}

test('上午加餐与深蓝归节点：10:30 的浅蓝算在上午加餐、只计入全天、不进午餐节点；08:00 的深蓝进早餐节点，21:30 的只把蛋白加进睡前节点', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  ok(profileBaseArgs(dir));
  const light = calcConf.产品含量.浅蓝;
  const deep = calcConf.产品含量.深蓝;
  const D = '2026-12-03';
  const at = (hm) => D + 'T' + hm + ':00+08:00';
  // 午饭已经吃完：午餐节点里有数
  ok(mealArgs(dir, '午餐', '午饭', [400, 20, 50, 12, 4], ['--发生时间', at('12:30'), '--时间来源', '用户说明']));
  const day = () => ok(['ledger', '--data-dir', dir, '--日期', D]);
  const nodesBefore = nodeSigs(dir, D);
  const statusBefore = day().全天判断.节点;
  const ten = intakeShift(dir, D, undefined, () => ok(servedArgs(dir, '浅蓝', at('10:30'))));
  assert.strictEqual(ten.res.归到, '上午加餐');
  assert.strictEqual(ten.res.只计入全天, true);
  for (const n of INTAKE_NUTS) assert.ok(Math.abs(ten.全天多出[n] - light[n]) < 1e-9, '全天' + n);
  assert.deepStrictEqual(ten.变化的节点, [], '不进午餐节点，也不进别的节点');
  assert.deepStrictEqual(nodeSigs(dir, D), nodesBefore);
  assert.deepStrictEqual(day().全天判断.节点, statusBefore);
  // 同一个上午加餐时段再来一份：还是只计入全天
  ok(servedArgs(dir, '浅蓝', at('10:45')));
  assert.deepStrictEqual(nodeSigs(dir, D), nodesBefore);
  assert.strictEqual(day().产品.已服用.浅蓝, 2);

  // 08:00 的深蓝：进早餐节点（原来不管几点都进睡前节点，后来改了），睡前节点不变
  const eight = intakeShift(dir, D, undefined, () => ok(servedArgs(dir, '深蓝', at('08:00'))));
  assert.strictEqual(eight.res.归到, '早餐');
  assert.strictEqual(eight.res.只计入全天, false);
  assert.strictEqual(eight.res.归属日期, D);
  // 记的不是今天（测试的「现在」是 12-04）：「算在」「记在」前面带日期，以空格开头，由脚本给
  assert.strictEqual(eight.res.算在, ' 12 月 3 日早餐');
  assert.strictEqual(eight.res.记在, ' 12 月 3 日早餐');
  assert.deepStrictEqual(eight.变化的节点, ['早餐']);
  assert.strictEqual(eight.节点多出['睡前.蛋白'], 0, '不再进睡前节点');
  for (const n of INTAKE_NUTS) assert.strictEqual(eight.节点多出['早餐.' + n], deep[n], '早餐节点' + n);
  // 21:30 的深蓝：只把蛋白加进睡前节点
  const night = intakeShift(dir, D, undefined, () => ok(servedArgs(dir, '深蓝', at('21:30'))));
  assert.strictEqual(night.res.归到, '睡前');
  assert.strictEqual(night.res.只计入全天, false, '睡前那一段不另加「只计入全天」');
  assert.strictEqual(night.res.算在, ' 12 月 3 日睡前');
  assert.strictEqual(night.res.记在, ' 12 月 3 日睡前');
  assert.deepStrictEqual(night.变化的节点, ['睡前']);
  assert.strictEqual(night.节点多出['睡前.蛋白'], deep.蛋白);
  for (const n of ['能量', '碳水', '脂肪', '膳食纤维']) assert.strictEqual(night.节点多出['睡前.' + n], 0, '睡前节点只加蛋白：' + n);
  // 四份产品全天都算：午饭 + 两份浅蓝 + 两份深蓝
  const total = day().含产品摄入.全天;
  assert.ok(Math.abs(total.能量 - (400 + light.能量 * 2 + deep.能量 * 2)) < 1e-9, '全天能量');
  assert.ok(Math.abs(total.蛋白 - (20 + light.蛋白 * 2 + deep.蛋白 * 2)) < 1e-9, '全天蛋白');
  // 当天记的时候（「现在」是 12-03 晚上）：不带日期，说「今天」
  const evening = { BWH_NOW: '2026-12-03T23:00:00+08:00' };
  const sameDay = ok(servedArgs(dir, '深蓝', at('22:00')), evening);
  assert.strictEqual(sameDay.算在, '睡前');
  assert.strictEqual(sameDay.记在, '今天睡前');
  const sameMorning = ok(servedArgs(dir, '浅蓝', at('10:20')), evening);
  assert.strictEqual(sameMorning.算在, '上午加餐');
  assert.strictEqual(sameMorning.记在, '今天上午加餐');
  assert.strictEqual(ok(servedArgs(dir, '浅蓝', at('16:00')), evening).算在, '下午加餐');
  ok(['validate', '--data-dir', dir]);
});

test('日界线 04:00：01:30 的深蓝归前一天、进睡前节点；账本与照片目录按归属日', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const cap = calcConf.每日推荐量.深蓝;
  const deep = calcConf.产品含量.深蓝;
  // 「现在」是 12-04 凌晨 1 点 40：凌晨 4 点以前，「今天」还是 12-03
  const night = { BWH_NOW: '2026-12-04T01:40:00+08:00' };
  ok(profileBaseArgs(dir), night);
  const D = '2026-12-03';
  ok(mealArgs(dir, '晚餐', '晚饭', [400, 20, 50, 12, 4], ['--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明']), night);
  // 12-03 先记 cap 份深蓝（钟点都在 4 点以后）
  for (let h = 0; h < cap; h++) ok(servedArgs(dir, '深蓝', D + 'T' + String(9 + h).padStart(2, '0') + ':00:00+08:00'), night);
  assert.strictEqual(ok(['ledger', '--data-dir', dir], night).日期, D, '不传日期时「今天」是 12-03');
  assert.strictEqual(ok(['ledger', '--data-dir', dir], night).产品.已服用.深蓝, cap);

  // 12-04 凌晨 1 点 30 喝的那一份：照记，算在 12-03（凌晨 4 点以前归前一天，记录层没有份数检查）
  const shift = intakeShift(dir, D, night, () => ok(servedArgs(dir, '深蓝', '2026-12-04T01:30:00+08:00'), night));
  assert.strictEqual(shift.res.归属日期, D);
  assert.strictEqual(shift.res.记录.发生时间, '2026-12-04T01:30:00+08:00', '发生时间照写真实时刻');
  assert.strictEqual(shift.res.归到, '睡前');
  assert.strictEqual(shift.res.算在, '睡前');
  assert.strictEqual(shift.res.记在, '今天睡前');
  assert.deepStrictEqual(shift.变化的节点, ['睡前']);
  assert.strictEqual(shift.节点多出['睡前.蛋白'], deep.蛋白);
  assert.deepStrictEqual(shift.res.记录.照片, [], '这一份没带照片');
  const deepOn = (d) => ok(['list', '--data-dir', dir, '--类型', '产品服用', '--日期', d], night).记录.filter((r) => r.产品 === '深蓝');
  assert.strictEqual(deepOn(D).length, cap + 1, '凌晨那一份列在 12-03');
  assert.ok(deepOn(D).some((r) => r.发生时间 === '2026-12-04T01:30:00+08:00'), '发生时间照写真实时刻（12-04 凌晨 1 点 30），不挪到归属的那一天');
  assert.strictEqual(ok(['list', '--data-dir', dir, '--类型', '产品服用', '--日期', '2026-12-04'], night).条数, 0, '不列在 12-04');
  // 凌晨 3 点 59 那一份浅蓝还是算 12-03
  assert.strictEqual(ok(servedArgs(dir, '浅蓝', '2026-12-04T03:59:00+08:00'), night).归属日期, D);
  // 凌晨 4 点整那一份算 12-04：新的一天，算在早餐。它不是「今天」（现在是 12-03），回复里带日期
  const four = ok(servedArgs(dir, '深蓝', '2026-12-04T04:00:00+08:00'), night);
  assert.strictEqual(four.归属日期, '2026-12-04');
  assert.strictEqual(four.归到, '早餐');
  assert.strictEqual(four.算在, ' 12 月 4 日早餐');
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-04'], night).产品.已服用.深蓝, 1);

  // 更正时挪到凌晨：放行（记录层没有份数检查）。挪过去以后按归属日期算进 12-03
  const midway = productFileText(dir);
  const toNight = ['correct', '--data-dir', dir, '--id', four.记录.id, '--发生时间', '2026-12-04T02:00:00+08:00', '--时间来源', '用户说明'];
  const shifted = ok(toNight, night);
  assert.strictEqual(shifted.记录.发生时间, '2026-12-04T02:00:00+08:00');
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03'], night).产品.已服用.深蓝, cap + 2, '凌晨那一份加上从 12-04 挪过来的那一份都按归属日算进 12-03');
  assert.notStrictEqual(productFileText(dir), midway, '放行的更正照常追加');
  // 改到 12-04 凌晨 4 点 05（还是 12-04）：照常放行（更正要挂在链条最新的那条上）
  assert.strictEqual(ok(['correct', '--data-dir', dir, '--id', shifted.记录.id, '--发生时间', '2026-12-04T04:05:00+08:00', '--时间来源', '用户说明'], night).记录.发生时间, '2026-12-04T04:05:00+08:00');

  // 日期参数可以写「今天」（当前时间由脚本提供）。凌晨 1 点 40 的「今天」是 12-03
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '今天'], night).日期, D);
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', 'NOW'], night).日期, D);
  const done = ok(['day', 'complete', '--data-dir', dir, '--日期', '今天', '--完整', 'true'], night);
  assert.strictEqual(done.日期, D);
  assert.ok(done.记录.发生时间.startsWith(D + 'T00:00:00'), '日确认按自然日期归日，不跟着挪');
  assert.strictEqual(ok(['list', '--data-dir', dir, '--日期', '今天'], night).记录.some((r) => r.类型 === '日确认'), true);
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '今天'], night).完整, true);
  fail(['ledger', '--data-dir', dir, '--日期', '今 天'], 'invalid_arg');
  // 过了凌晨 4 点，「今天」换成 12-04。晚上 11 点看「今天」还是 12-04
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '今天'], { BWH_NOW: '2026-12-04T04:00:00+08:00' }).日期, '2026-12-04');
  assert.strictEqual(ok(['ledger', '--data-dir', dir], { BWH_NOW: '2026-12-04T23:00:00+08:00' }).产品.已服用.深蓝, 1);

  // 照片目录按归属日期（本地定的做法）：凌晨 1 点 20 带照片记的一份浅蓝，照片放在前一天的目录里
  const card = path.join(root, '浅蓝卡-凌晨.jpg');
  fs.writeFileSync(card, makeJpeg(null, 'night-light'));
  const withPhoto = ok(servedArgs(dir, '浅蓝', '2026-12-04T01:20:00+08:00', ['--照片', card]), night);
  assert.deepStrictEqual(withPhoto.记录.照片, ['照片/' + D + '/0120_浅蓝卡_01.jpg']);
  assert.ok(fs.existsSync(path.join(ud(dir), ...withPhoto.记录.照片[0].split('/'))));
  // 档案的照片不跟着挪（按自然日期）
  const idCard = path.join(root, '身份卡-凌晨.jpg');
  fs.writeFileSync(idCard, makeJpeg(null, 'night-profile'));
  const prof = ok(['profile', 'set', '--data-dir', dir, '--睡眠', '偶尔晚睡', '--照片', idCard, '--变更说明', '测试'], night);
  assert.deepStrictEqual(prof.记录.照片, ['照片/2026-12-04/0140_其他卡_01.jpg']);
  // 饭也一样：凌晨 1 点的一餐归前一天，算在睡前
  const meal = ok(mealArgs(dir, '睡前', '夜宵', [100, 5, 10, 2, 0], ['--发生时间', '2026-12-04T01:00:00+08:00', '--时间来源', '用户说明']), night);
  assert.strictEqual(meal.归属日期, D);
  assert.strictEqual(meal.归到, '睡前');
  assert.strictEqual(meal.记在, '今天睡前');
  assert.strictEqual(ok(['ledger', '--data-dir', dir], night).已摄入.餐数, 2);
  ok(['validate', '--data-dir', dir], night);
});

// ---------- 发生时间的取法 ----------
test('发生时间的取法：0.3.16 起一律用收到消息的时间（EXIF 不再读）；用户说了时间用用户说的；显式传时间的行为不变', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const jpg = (name, exif) => {
    const f = path.join(root, name + '.jpg');
    fs.writeFileSync(f, makeJpeg(exif, name));
    return f;
  };
  const product = (name, extra) => ['product', 'add', '--data-dir', dir, '--产品', name, ...(extra || [])];
  // photo time 只读辅助命令还在（按需显式用），流程不再调它
  const shotAt = (f) => ok(['photo', 'time', '--data-dir', dir, '--文件', f]).拍摄时间;

  // 5. 拍摄时间晚于现在、或者任何有 EXIF 的照片：都不再读——按收到消息的时间记、标推定
  const soon = jpg('半小时后', '2026:12:04 10:30:00');
  const later = jpg('两天后', '2026:12:06 09:00:00');
  assert.ok(shotAt(soon), 'photo time 辅助命令仍能读到 EXIF（读取代码保留）');
  for (const f of [soon, later]) {
    const d = ok(product('浅蓝', ['--照片', f]));
    assert.strictEqual(d.记录.时间来源, '推定', 'EXIF 不再参与：按收到消息的时间记');
    assert.ok(d.记录.发生时间.startsWith('2026-12-04T10:00:00'), '按收到消息的时间（BWH_NOW）记');
    assert.strictEqual(d.推定原因, '用户没说时间，按收到消息的时间记');
    assert.ok(d.时间一句.includes('10:00'));
    assert.ok(d.时间一句.indexOf('拍摄时间') === -1, '时间一句不再提拍摄时间');
  }
  // 饭也一样：EXIF 晚于现在的照片照记（推定），不再问时间、不写入被拒
  const em = ok(mealArgs(dir, '午餐', '午饭', [400, 20, 50, 12, 4], ['--来源', '照片', '--照片', soon]));
  assert.strictEqual(em.记录.时间来源, '推定');
  assert.strictEqual(ok(['list', '--data-dir', dir]).条数, 3, '两份产品 + 一餐都按收到时间记上了');
  // 用户答了时间：带上照片再记，按用户说的记，时间来源是「用户说明」
  const answered = ok(product('浅蓝', ['--照片', soon, '--发生时间', '2026-12-04T09:40:00+08:00', '--时间来源', '用户说明']));
  assert.strictEqual(answered.记录.时间来源, '用户说明');
  assert.strictEqual(answered.记录.发生时间, '2026-12-04T09:40:00+08:00');
  assert.strictEqual(answered.归到, '早餐');
  assert.strictEqual(answered.记在, '今天早餐');
  assert.deepStrictEqual(answered.记录.照片, ['照片/2026-12-04/0940_浅蓝卡_01.jpg']);

  // 6. 拍摄时间早于前天：不再确认日期（photo_date_confirm 删除），照记推定
  const fiveDays = jpg('五天前', '2026:11:29 12:00:00');
  const old = ok(product('浅蓝', ['--照片', fiveDays]));
  assert.strictEqual(old.记录.时间来源, '推定', '早于前天也不问：一律收到时间');
  assert.ok(old.记录.发生时间.startsWith('2026-12-04T10:00:00'));
  // --确认日期 已经不是 product add 的参数
  fail(product('浅蓝', ['--照片', fiveDays, '--确认日期', 'true']), 'unknown_option');
  // 饭也一样照记
  const oldMeal = ok(mealArgs(dir, '午餐', '旧饭', [300, 10, 30, 8, 2], ['--来源', '照片', '--照片', fiveDays]));
  assert.strictEqual(oldMeal.记录.时间来源, '推定');

  // 用户说不是今天：按用户说的记，照片带上。传了 --发生时间 就与照片无关
  const fiveDaysB = jpg('五天前另一张', '2026:11:29 18:00:00');
  const saidTime = ok(product('深蓝', ['--照片', fiveDaysB, '--发生时间', '2026-12-03T21:00:00+08:00', '--时间来源', '用户说明']));
  assert.strictEqual(saidTime.记录.时间来源, '用户说明');
  assert.strictEqual(saidTime.记录.发生时间, '2026-12-03T21:00:00+08:00');
  assert.strictEqual(saidTime.归到, '睡前');
  assert.strictEqual(saidTime.算在, ' 12 月 3 日睡前');

  // 补发的归属照旧按日界线算：凌晨 1 点 40 的「现在」记的就是前一天
  const night = { BWH_NOW: '2026-12-04T01:40:00+08:00' };
  const tn = ok(product('浅蓝', []), night);
  assert.strictEqual(tn.记录.时间来源, '推定');
  assert.strictEqual(tn.记录.发生时间, '2026-12-04T01:40:00+08:00');
  assert.strictEqual(tn.归属日期, '2026-12-03', '凌晨 1 点 40 按日界线归前一天');
  assert.strictEqual(tn.归到, '睡前');
  // 凌晨记的算前一天，但那一天（12-03）的「今天」还没过完：算在、记在照今天的说法，不带日期
  assert.strictEqual(tn.算在, '睡前');
  ok(['validate', '--data-dir', dir]);
});test('当前时间由脚本提供：--发生时间 now 由脚本换成当前时间，助手不自己取；没说时间记「推定」，「刚喝的」记「用户说明」', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  ok(profileBaseArgs(dir));
  // 一张 1×1 像素的 PNG，没有拍摄时间
  const card = path.join(root, '浅蓝卡.png');
  fs.writeFileSync(card, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  // 7. 产品卡用户没说时间：0.3.16 起一律按收到消息的时间记、标推定（EXIF 有没有都一样），
  //    返回里带「记在几点」「时间来源」「时间一句」，助手不用另外跑取时间的命令
  const guessed = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', card]);
  assert.strictEqual(guessed.记录.发生时间, NOW);
  assert.strictEqual(guessed.记录.时间来源, '推定');
  assert.strictEqual(guessed.记录.记录时间, NOW);
  assert.strictEqual(guessed.记在几点, '10:00');
  assert.strictEqual(guessed.推定原因, '用户没说时间，按收到消息的时间记');
  assert.ok(guessed.时间一句.includes('10:00'), '时间一句里带着钟点：' + guessed.时间一句);
  assert.strictEqual(guessed.归属日期, '2026-12-04');
  assert.strictEqual(guessed.归到, slotAt(NOW));
  assert.strictEqual(guessed.算在, slotAt(NOW));
  assert.strictEqual(guessed.记在, '今天' + slotAt(NOW));
  assert.strictEqual(guessed.只计入全天, SNACK_SLOTS.includes(slotAt(NOW)));
  assert.deepStrictEqual(guessed.记录.照片, ['照片/2026-12-04/1000_浅蓝卡_01.png']);
  // 8. 「刚喝的」：当前时间，时间来源「用户说明」。大小写都认
  const justNow = ok(servedArgs(dir, '深蓝', 'now'));
  assert.strictEqual(justNow.记录.发生时间, NOW);
  assert.strictEqual(justNow.记录.时间来源, '用户说明');
  assert.strictEqual(justNow.算在, slotAt(NOW));
  assert.strictEqual(ok(servedArgs(dir, '浅蓝', 'NOW')).记录.发生时间, NOW);
  assert.strictEqual(ok(servedArgs(dir, '浅蓝', 'Now')).记录.发生时间, NOW);
  // 光传时间来源没有用
  fail(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--时间来源', '推定'], 'missing_arg');
  // 饭也一样：--发生时间 now。只说了餐次（「中午的」）的，记在今天那一餐，回复用脚本给的「记在」
  const meal = ok(mealArgs(dir, '午餐', '中午吃的那顿', [300, 10, 30, 8, 2], ['--发生时间', 'now', '--时间来源', '用户说明']));
  assert.strictEqual(meal.记录.发生时间, NOW);
  assert.strictEqual(meal.记录.时间来源, '用户说明');
  assert.strictEqual(meal.记录.餐次, '午餐');
  assert.strictEqual(meal.记在, '今天午餐');
  assert.strictEqual(meal.归属日期, '2026-12-04');
  assert.deepStrictEqual(meal.记录.照片, []);
  // 凌晨 4 点以前：「现在」还算前一天，算在睡前，那一天的份数照数。记录层没有份数检查，照记
  const night = { BWH_NOW: '2026-12-05T01:40:00+08:00' };
  const deepNight = ok(servedArgs(dir, '深蓝', 'now'), night);
  assert.strictEqual(deepNight.记录.发生时间, '2026-12-05T01:40:00+08:00');
  assert.strictEqual(deepNight.归属日期, '2026-12-04');
  assert.strictEqual(deepNight.归到, '睡前');
  assert.strictEqual(deepNight.记在, '今天睡前');
  assert.strictEqual(deepNight.只计入全天, false);
  ok(servedArgs(dir, '深蓝', '2026-12-04T22:00:00+08:00'), night);
  assert.strictEqual(ok(['ledger', '--data-dir', dir], night).产品.已服用.深蓝, 3);
  ok(['validate', '--data-dir', dir], night);
});// ---------- 餐食的餐次判断（用户说明 → 食物类型 → 钟点表 → 拿不准就问） ----------
test('按钟点定餐次：--餐次 按钟点 时脚本按发生时间的钟点定餐次；存进记录的还是原来那五个餐次，回复里说上午加餐 / 下午加餐 / 睡前', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  // 「现在」是 12-05 上午 9 点：12-04 是昨天，12-05 凌晨的饭算在 12-04
  const now5 = { BWH_NOW: '2026-12-05T09:00:00+08:00' };
  ok(profileBaseArgs(dir), now5);
  const byClock = (iso) => mealArgs(dir, '按钟点', '一份', [200, 8, 20, 5, 1], ['--发生时间', iso, '--时间来源', '用户说明']);
  // 加餐时段的饭：只计入全天，不进任何节点，回复里说上午加餐 / 下午加餐
  for (const [iso, slot] of [['2026-12-03T10:30:00+08:00', '上午加餐'], ['2026-12-03T16:00:00+08:00', '下午加餐']]) {
    const shift = intakeShift(dir, '2026-12-03', now5, () => ok(byClock(iso), now5));
    assert.strictEqual(shift.res.记录.餐次, '加餐');
    assert.strictEqual(shift.res.记录.蛋白节点, null);
    assert.strictEqual(shift.res.归到, slot);
    assert.strictEqual(shift.res.记在, ' 12 月 3 日' + slot);
    assert.strictEqual(shift.res.只计入全天, true);
    assert.strictEqual(shift.全天多出.能量, 200, '只计入全天');
    assert.deepStrictEqual(shift.变化的节点, [], '不进任何节点');
  }
  // 睡前时段的饭：只把蛋白加进睡前节点，能量不单列
  const nightMeal = intakeShift(dir, '2026-12-03', now5, () => ok(byClock('2026-12-04T00:30:00+08:00'), now5));
  assert.strictEqual(nightMeal.res.记录.餐次, '睡前');
  assert.strictEqual(nightMeal.res.记录.蛋白节点, '睡前');
  assert.strictEqual(nightMeal.res.归属日期, '2026-12-03');
  assert.strictEqual(nightMeal.res.归到, '睡前');
  assert.strictEqual(nightMeal.res.记在, ' 12 月 3 日睡前');
  assert.strictEqual(nightMeal.res.只计入全天, false);
  assert.deepStrictEqual(nightMeal.变化的节点, ['睡前']);
  assert.strictEqual(nightMeal.节点多出['睡前.蛋白'], 8);
  assert.strictEqual(nightMeal.节点多出['睡前.能量'], 0, '睡前能量不单列');
  assert.strictEqual(nightMeal.全天多出.能量, 200, '能量只算进全天');

  // 每个钟点：存进记录的餐次在原来的枚举里；节点跟餐次；算在哪一餐、记在哪一天哪一餐都由脚本给。
  // 最后一列是「记在」；记的不是今天的，「算在」和它相同，今天的「算在」只有段名（「早餐」），「记在」是「今天早餐」
  const d4 = ' 12 月 4 日';
  const table = [
    ['2026-12-04T04:00:00+08:00', '早餐', '早餐', '2026-12-04', d4 + '早餐'],
    ['2026-12-04T09:59:00+08:00', '早餐', '早餐', '2026-12-04', d4 + '早餐'],
    ['2026-12-04T10:00:00+08:00', '加餐', '上午加餐', '2026-12-04', d4 + '上午加餐'],
    ['2026-12-04T10:59:00+08:00', '加餐', '上午加餐', '2026-12-04', d4 + '上午加餐'],
    ['2026-12-04T11:00:00+08:00', '午餐', '午餐', '2026-12-04', d4 + '午餐'],
    ['2026-12-04T14:59:00+08:00', '午餐', '午餐', '2026-12-04', d4 + '午餐'],
    ['2026-12-04T15:00:00+08:00', '加餐', '下午加餐', '2026-12-04', d4 + '下午加餐'],
    ['2026-12-04T16:59:00+08:00', '加餐', '下午加餐', '2026-12-04', d4 + '下午加餐'],
    ['2026-12-04T17:00:00+08:00', '晚餐', '晚餐', '2026-12-04', d4 + '晚餐'],
    ['2026-12-04T20:59:00+08:00', '晚餐', '晚餐', '2026-12-04', d4 + '晚餐'],
    ['2026-12-04T21:00:00+08:00', '睡前', '睡前', '2026-12-04', d4 + '睡前'],
    ['2026-12-04T23:59:00+08:00', '睡前', '睡前', '2026-12-04', d4 + '睡前'],
    ['2026-12-05T00:30:00+08:00', '睡前', '睡前', '2026-12-04', d4 + '睡前'],
    ['2026-12-05T03:59:00+08:00', '睡前', '睡前', '2026-12-04', d4 + '睡前'],
    ['2026-12-05T04:00:00+08:00', '早餐', '早餐', '2026-12-05', '今天早餐']
  ];
  for (const [iso, meal, slot, day, said] of table) {
    const m = ok(byClock(iso), now5);
    assert.strictEqual(m.记录.餐次, meal, iso + ' 餐次枚举不新增，存的是 ' + meal);
    assert.strictEqual(m.记录.蛋白节点, meal === '加餐' ? null : meal, iso);
    assert.strictEqual(m.归属日期, day, iso);
    assert.strictEqual(m.归到, slot, iso);
    assert.strictEqual(m.算在, said.startsWith('今天') ? said.slice(2) : said, iso);
    assert.strictEqual(m.记在, said, iso);
    assert.strictEqual(m.只计入全天, meal === '加餐', iso);
  }
  const meals4 = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-04'], now5).已摄入.各餐;
  assert.deepStrictEqual(meals4.map((m) => m.餐次说法), table.slice(0, 14).map((row) => row[2]), '账本里的说法按钟点算出来，每次读的时候算，不存');
  assert.deepStrictEqual(meals4.map((m) => m.餐次), table.slice(0, 14).map((row) => row[1]));
  assert.strictEqual(meals4.length, 14, '12-05 凌晨的算在 12-04，12-05 早上 4 点的算 12-05');
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-05'], now5).已摄入.餐数, 1);

  // 原来按钟点记的饭改了时间：更正时也传 --餐次 按钟点，餐次和节点跟着新时间走
  const snack = ok(byClock('2026-12-03T10:30:00+08:00'), now5).记录;
  const moved = ok(['correct', '--data-dir', dir, '--id', snack.id, '--发生时间', '2026-12-03T12:30:00+08:00', '--时间来源', '用户说明', '--餐次', '按钟点'], now5);
  assert.strictEqual(moved.记录.餐次, '午餐');
  assert.strictEqual(moved.记录.蛋白节点, '午餐');
  assert.strictEqual(moved.归到, '午餐');
  assert.strictEqual(moved.记在, ' 12 月 3 日午餐');
  assert.strictEqual(moved.只计入全天, false);
  // 只改时间、不动餐次：餐次照旧（用户说的或原来定的），「记在」按新时间和原餐次给
  const onlyTime = ok(['correct', '--data-dir', dir, '--id', moved.记录.id, '--发生时间', '2026-12-04T00:45:00+08:00', '--时间来源', '用户说明'], now5);
  assert.strictEqual(onlyTime.记录.餐次, '午餐');
  assert.strictEqual(onlyTime.归属日期, '2026-12-03');
  assert.strictEqual(onlyTime.记在, ' 12 月 3 日午餐');
  // 产品更正后也给：挪到别的一天，算在哪一餐跟着变
  const served = ok(servedArgs(dir, '浅蓝', '2026-12-05T10:10:00+08:00'), now5);
  assert.strictEqual(served.记在, '今天上午加餐');
  const fixed = ok(['correct', '--data-dir', dir, '--id', served.记录.id, '--发生时间', '2026-12-04T21:10:00+08:00', '--时间来源', '用户说明'], now5);
  assert.strictEqual(fixed.归属日期, '2026-12-04');
  assert.strictEqual(fixed.归到, '睡前');
  assert.strictEqual(fixed.算在, ' 12 月 4 日睡前');
  assert.strictEqual(fixed.只计入全天, false);
  ok(['validate', '--data-dir', dir], now5);
});

// ---------- 旧记录读取时按新表、新日界线重算，不迁移数据 ----------
test('旧数据（旧钟点表、旧日界线时写的）读取时按新表、新日界线重算：数据文件一个字不动，账本、份数、列记录都对', (root) => {
  const dir = path.join(root, '旧数据');
  ok(['init', '--data-dir', dir]);
  ok(['user', 'new', '--data-dir', dir, '--昵称', '测试人']); // 先有一位用户，手写的数据文件才放得进用户文件夹
  const deep = calcConf.产品含量.深蓝;
  const light = calcConf.产品含量.浅蓝;
  const at = '2026-11-20T09:00:00+08:00';
  // 照旧钟点表、旧日界线的写法手写数据行：格式和现在一样（都是 1.0），只是那时候的钟点表和日界线不一样。
  // 记录时间都在 11 月下旬，比测试的「现在」早半个月
  const common = (prefix, n, time) => ({ id: prefix + '-20261125-0930' + String(10 + n) + '-000' + n, 类型: '', 发生时间: time, 记录时间: '2026-11-25T09:30:' + String(10 + n) + '+08:00', 时间来源: '照片时间', 状态: '有效', 更正自: null, 照片: [], 子项目: 'BLUEWEIGHT', schema: '1.0' });
  const served = (n, name, time) => Object.assign(common('PRODUCT', n, time), { 类型: '产品服用', 产品: name, 份数: 1, 关联建议编号: null, 服用方式: '自行服用' });
  const meal = (n, 餐次, time) => Object.assign(common('MEAL', n, time), {
    类型: '饮食', 餐次, 识别: '旧饭' + n, 分类: { 蛋白类: 0, 主食: 1, 蔬菜: 0, 水果: 0, 乳制品: 0 }, 估算: { 能量: 100 + n, 蛋白: 2 + n, 碳水: 20, 脂肪: 2, 膳食纤维: 1 }, 估算标注: '估算',
    来源: '文字', 提交方式: '单餐', 照片摘要: [], 主营养素: '其他', 蛋白节点: 餐次 === '加餐' ? null : 餐次
  });
  // 11-24 这一天，按旧规则记的：深蓝不管几点都进睡前节点；浅蓝 5 点到 10 点算早餐、10 点到 15 点算午餐、21 点以后算晚餐
  const rows = [
    served(0, '深蓝', '2026-11-24T08:00:00+08:00'),   // 旧：睡前节点。新：早餐节点
    served(1, '浅蓝', '2026-11-24T10:30:00+08:00'),   // 旧：午餐节点。新：上午加餐，只计入全天
    served(2, '浅蓝', '2026-11-24T21:30:00+08:00'),   // 旧：晚餐节点。新：睡前节点，只加蛋白
    served(3, '深蓝', '2026-11-25T01:00:00+08:00'),   // 旧：算 11-25。新：算 11-24，睡前节点
    served(4, '深蓝', '2026-11-24T16:00:00+08:00'),   // 旧：睡前节点。新：下午加餐，只计入全天
    meal(5, '加餐', '2026-11-24T10:20:00+08:00'),     // 旧：就叫加餐。新：回复和健康面板里说上午加餐
    meal(6, '加餐', '2026-11-25T00:30:00+08:00')      // 旧：算 11-25。新：算 11-24
  ];
  fs.mkdirSync(path.join(ud(dir), 'data'), { recursive: true });
  for (const f of ['档案.jsonl', '体重.jsonl', '补剂.jsonl', '建议.jsonl']) fs.writeFileSync(path.join(ud(dir), 'data', f), '', 'utf8');
  fs.writeFileSync(path.join(ud(dir), 'data', '产品服用.jsonl'), rows.slice(0, 5).map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  fs.writeFileSync(path.join(ud(dir), 'data', '饮食.jsonl'), rows.slice(5).map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  const before = { 产品: productFileText(dir), 饭: fs.readFileSync(path.join(ud(dir), 'data', '饮食.jsonl'), 'utf8') };
  ok(['validate', '--data-dir', dir]);

  const D = '2026-11-24';
  const day = ok(['ledger', '--data-dir', dir, '--日期', D]);
  assert.deepStrictEqual(day.产品.已服用, { 深蓝: 3, 浅蓝: 2 }, '凌晨 1 点那一份算在 11-24');
  const nodes = day.含产品摄入.节点;
  for (const n of INTAKE_NUTS) assert.strictEqual(nodes.早餐[n], deep[n], '早餐节点' + n);
  assert.strictEqual(nodes.睡前.蛋白, deep.蛋白 + light.蛋白, '睡前节点：凌晨 1 点的深蓝、晚上 9 点半的浅蓝，各只加蛋白');
  assert.strictEqual(nodes.睡前.能量, 0, '睡前能量不单列');
  for (const node of ['午餐', '晚餐']) assert.deepStrictEqual(nodes[node], { 能量: 0, 蛋白: 0, 碳水: 0, 脂肪: 0, 膳食纤维: 0 }, node + '节点：10 点半的浅蓝不再算午餐，9 点半的浅蓝不再算晚餐');
  // 全天 = 两餐饭（105 + 106 能量，等等）+ 三份深蓝 + 两份浅蓝
  const food = { 能量: 211, 蛋白: 15, 碳水: 40, 脂肪: 4, 膳食纤维: 2 };
  for (const n of INTAKE_NUTS) {
    assert.ok(Math.abs(day.含产品摄入.全天[n] - (food[n] + deep[n] * 3 + light[n] * 2)) < 1e-9, '全天' + n);
  }
  assert.strictEqual(day.已摄入.餐数, 2, '凌晨 0 点半的那一餐算在 11-24');
  assert.deepStrictEqual(day.已摄入.各餐.map((m) => m.餐次说法), ['上午加餐', '加餐']);
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-11-25']).已摄入.餐数, 0);
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-11-25']).产品.已服用.深蓝, 0);
  assert.strictEqual(ok(['list', '--data-dir', dir, '--类型', '产品服用', '--日期', D]).条数, 5);
  assert.strictEqual(ok(['list', '--data-dir', dir, '--类型', '产品服用', '--日期', '2026-11-25']).条数, 0);
  assert.strictEqual(ok(['list', '--data-dir', dir]).条数, 7);
  // 记录层没有份数检查：11-24 已经有 3 份深蓝（按新归属日期数，旧算法数出来是 2 份），再记一份照记、归 11-24
  const cap = calcConf.每日推荐量.深蓝;
  const more = ok(servedArgs(dir, '深蓝', '2026-11-24T20:00:00+08:00'));
  assert.strictEqual(more.归属日期, D);
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', D]).产品.已服用.深蓝, 4);
  ok(['correct', '--data-dir', dir, '--id', more.记录.id, '--撤销', 'true'], { BWH_NOW: '2026-11-25T09:00:00+08:00' });
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', D]).产品.已服用.深蓝, 3);
  // 逐字一致检查以现在（含上面两条追加）为准
  before.产品 = productFileText(dir);
  // 健康面板也是重算过的（手写的数据文件之后没有写入过，这里运行一次手动兜底 view 生成它）。
  // 记录页产品行不再带「算在 / 只计入全天」（归餐在写入返回和账本里照旧给出，页面不再显示这一句）；
  // 页面核对产品行本身：五份都在、顺序按发生时间、加餐说成上午加餐
  ok(['view', '--data-dir', dir]);
  const page = viewData(dir);
  assert.deepStrictEqual(page.data.产品服用[D].map((p) => [p.产品, p.份数]), [
    ['深蓝', 1], ['浅蓝', 1], ['深蓝', 1], ['浅蓝', 1], ['深蓝', 1]
  ]);
  assert.strictEqual(page.data.产品服用['2026-11-25'], undefined, '11-25 没有产品打卡了');
  const shown = renderViewPage(dir).day;
  assert.ok(shown.includes('上午加餐'), '页面上的加餐说成上午加餐');
  assert.strictEqual(shown.includes('算在早餐'), false, '产品行不再写算在哪一餐');
  // 读完以后数据文件一个字没动：不迁移、不改写
  assert.strictEqual(productFileText(dir), before.产品);
  assert.strictEqual(fs.readFileSync(path.join(ud(dir), 'data', '饮食.jsonl'), 'utf8'), before.饭);
});

test('浅蓝卡没有拍摄时间直接记上（推定），显式时间照旧：归餐、照片、账本对得上', (root) => {
  // 0.3.13 起拍产品卡不再问时间：照片没有拍摄时间、又没说时间 → 按当前时间记、标推定；
  // 用户说了时间的照旧按用户说的记。这里测脚本这一层；钟点照真机上试出来的那一份：下午 3 点 55。
  const dir = path.join(root, 'BWH健康记录');
  const now = { BWH_NOW: '2026-12-06T16:10:00+08:00' };
  ok(profileBaseArgs(dir), now);
  const D = '2026-12-06';
  const content = calcConf.产品含量.浅蓝;
  // 一张 1×1 像素的 PNG，没有拍摄时间。真实对话里贴进来的就是没有拍摄时间的 PNG 样图
  const card = path.join(root, '浅蓝卡.png');
  fs.writeFileSync(card, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  const add = (extra) => ['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', card, ...(extra || [])];
  const lines = () => productFileText(dir).trim().split(/\r?\n/).filter(Boolean).length;

  // 1. 第一回合：贴了一张没有拍摄时间的浅蓝卡，没说时间。直接记上：按当前时间、标推定，照片存进去
  const auto = intakeShift(dir, D, now, () => ok(add(), now));
  assert.strictEqual(auto.res.记录.时间来源, '推定');
  assert.strictEqual(auto.res.记录.发生时间, '2026-12-06T16:10:00+08:00');
  assert.strictEqual(auto.res.记在几点, '16:10');
  assert.ok(auto.res.时间一句.includes('16:10'));
  assert.deepStrictEqual(photoList(dir), ['2026-12-06/1610_浅蓝卡_01.png'], '照片照存');
  assert.strictEqual(lines(), 1, '写下了这一条');

  // 2. 用户说了时间（下午 3 点 55）：按用户说的记，归餐和全天账对得上
  const at = (hm) => D + 'T' + hm + ':00+08:00';
  const first = intakeShift(dir, D, now, () => ok(add(['--发生时间', at('15:55'), '--时间来源', '用户说明']), now));
  assert.strictEqual(first.res.记录.产品, '浅蓝');
  assert.strictEqual(first.res.记录.发生时间, at('15:55'));
  assert.strictEqual(first.res.记录.时间来源, '用户说明');
  assert.deepStrictEqual(first.res.记录.照片, ['照片/' + D + '/1555_浅蓝卡_01.png']);
  assert.ok(fs.existsSync(path.join(ud(dir), ...first.res.记录.照片[0].split('/'))));
  assert.strictEqual(lines(), 2);
  // 3. 归餐：15:55 算在下午加餐，只计入全天，不进任何节点
  assert.strictEqual(first.res.归到, '下午加餐');
  for (const n of INTAKE_NUTS) assert.ok(Math.abs(first.全天多出[n] - content[n]) < 1e-9, '全天' + n);
  assert.deepStrictEqual(first.变化的节点, []);
  assert.strictEqual(first.节点状态没变, true);
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', D], now).产品.已服用.浅蓝, 2);

  // 4. 同一天又喝了一份，说了钟点的照旧按用户说的记
  const second = intakeShift(dir, D, now, () => ok(add(['--发生时间', at('16:05'), '--时间来源', '用户说明']), now));
  assert.strictEqual(second.res.归到, '下午加餐');
  assert.deepStrictEqual(second.res.记录.照片, ['照片/' + D + '/1605_浅蓝卡_01.png']);
  assert.deepStrictEqual(second.变化的节点, []);
  assert.strictEqual(lines(), 3);
  // 5. 用户说记不清、同意估一个：按细则用「推定」，一样记得上
  ok(add(['--发生时间', at('16:20'), '--时间来源', '推定']), now);
  assert.strictEqual(lines(), 4);
  // 6. 超过每日推荐量也照记：再补一份照样写进去，不评价
  const more = ok(add(['--发生时间', at('16:30'), '--时间来源', '用户说明']), now);
  assert.strictEqual(more.记录.产品, '浅蓝');
  assert.strictEqual(lines(), 5);
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', D], now).产品.已服用.浅蓝, 5);
  ok(['validate', '--data-dir', dir], now);
});

// 规则改由脚本写入（bw rules add）——
// 只追加缺的规则（建议 9 条里没配齐的）、写前备份、不把设置文件的内容输出给模型。
// 本用例全程用隔离的 CLAUDE_CONFIG_DIR（临时目录）里的假设置文件，不读、不碰真实的用户级设置文件。
test('rules add：只追加缺的规则、写前备份、不输出设置文件的内容；文件不是严格 JSON 或结构不对时拒绝', (root) => {
  const crypto = require('crypto');
  const util = require('util');
  const SENTINEL_KEY = 'FAKE_TOKEN_FOR_TEST';
  const SENTINEL_VAL = 'fake-value-7f3a9c-not-a-secret';
  // 一份假设置，里面的内容和真话无关：有和规则无关的键，用来核对「别的一个字符不动」和「不输出内容」
  const J = JSON.stringify;
  const base = (allow) => ({
    model: 'fake-model',
    env: { [SENTINEL_KEY]: SENTINEL_VAL },
    permissions: { allow, deny: ['Bash(rm *)'], ask: [] },
    feedbackSurveyState: { lastShown: 1 }
  });
  const noData = path.join(root, '没有的数据目录');
  let cfg = path.join(root, '隔离配置');
  fs.mkdirSync(cfg);
  const file = path.join(cfg, 'settings.json');
  const env = () => ({ CLAUDE_CONFIG_DIR: cfg });
  const run = () => ok(['rules', 'add'], env());
  const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const reset = (text) => {
    rmStable(cfg);
    fs.mkdirSync(cfg);
    if (text !== undefined) fs.writeFileSync(file, text, 'utf8');
  };
  const leakFree = (out) => {
    const s = JSON.stringify(out);
    for (const piece of [SENTINEL_KEY, SENTINEL_VAL, 'fake-model', 'Bash(rm *)', 'feedbackSurveyState', 'lastShown']) {
      assert.strictEqual(s.includes(piece), false, '输出里不得带出设置文件的内容：' + piece);
    }
  };

  const w0 = ok(['where', '--data-dir', noData], env());
  assert.strictEqual(w0.允许规则已配, false);
  assert.strictEqual(w0.用户级设置, file);
  const rules9 = w0.建议允许规则;
  const bashRule = rules9[0];
  const readRule = rules9[8];
  assert.strictEqual(rules9.length, 9);
  assert.strictEqual(fs.existsSync(file), false);

  // 1. 设置文件不存在：新建一个只有这组规则的；没有东西可备份
  let res = run();
  assert.deepStrictEqual(res.追加, rules9);
  assert.deepStrictEqual(res.已有, []);
  assert.strictEqual(res.备份文件, null);
  assert.strictEqual(res.新建了设置文件, true);
  assert.strictEqual(res.设置文件改动, true);
  assert.strictEqual(res.允许规则已配, true);
  assert.strictEqual(res.设置文件, file);
  leakFree(res);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), J({ permissions: { allow: rules9 } }, null, 2) + '\n');
  assert.deepStrictEqual(fs.readdirSync(cfg), ['settings.json']);
  const wYes = ok(['where', '--data-dir', noData], env());
  assert.strictEqual(wYes.允许规则已配, true);
  assert.deepStrictEqual(wYes.已配规则, rules9);

  // 2. 再运行一次：这组规则都在了，什么都不写，也不产生备份
  const sha1 = sha(file);
  const mtime1 = fs.statSync(file).mtimeMs;
  res = run();
  assert.deepStrictEqual(res.追加, []);
  assert.deepStrictEqual(res.已有, rules9);
  assert.strictEqual(res.设置文件改动, false);
  assert.strictEqual(res.备份文件, null);
  assert.strictEqual(res.新建了设置文件, undefined);
  assert.ok(res.提示);
  leakFree(res);
  assert.strictEqual(sha(file), sha1, '这组规则都在时不改文件');
  assert.strictEqual(fs.statSync(file).mtimeMs, mtime1, '这组规则都在时不改文件（修改时间也不变）');
  assert.deepStrictEqual(fs.readdirSync(cfg), ['settings.json']);

  // 3. 已有的设置文件：各种排版都只在原位置插入缺的规则，别的一个字符不动；备份和原文件逐字节相同
  const skillPosix = SKILL_DIR.replace(/\\/g, '/');
  // addLines：多行文件里多出的行数（写成一行的空数组 [] 展开成多行：左括号、各条规则、右括号）
  const bashOnly = rules9.filter((r) => r.startsWith('Bash('));
  const cases = [
    { name: '两格缩进', text: J(base(['Bash(git status *)']), null, 2) + '\n', addLines: 9 },
    { name: '四格缩进、末尾没有换行', text: J(base([]), null, 4), addLines: 10 },
    { name: 'Tab 缩进', text: J(base(['Bash(git status *)', 'Read(~/Documents/**)']), null, '\t') + '\n', addLines: 9 },
    { name: 'CRLF 换行', text: J(base([]), null, 2).replace(/\n/g, '\r\n') + '\r\n', addLines: 10 },
    { name: 'allow 是空数组', text: '{\n  "model": "fake-model",\n  "permissions": {\n    "allow": []\n  }\n}\n', addLines: 10 },
    { name: '运行规则只写了全反斜杠一条（分隔符敏感：只盖 NN 写法）', text: J({ permissions: { allow: [bashRule.replace(/\//g, '\\')] } }, null, 2) + '\n', addLines: 8, append: rules9.filter((r) => r !== rules9[4]) },
    { name: '只缺运行那几条（读规则写的是完整路径）', text: J({ permissions: { allow: [`Read(${skillPosix}/**)`] } }, null, 2) + '\n', addLines: 8, append: bashOnly },
    { name: '读规则覆盖更大的目录', text: J({ permissions: { allow: [bashRule, 'Read(~/Desktop/bwh-gcards/**)'] } }, null, 2) + '\n', append: rules9.filter((r) => r.startsWith('Bash(') && r !== rules9[0]) },
    { name: '单行紧凑', text: J(base([])), compact: true },
    { name: '单行紧凑、只缺一条', text: J(base([bashRule])), compact: true, append: rules9.filter((r) => r !== rules9[0]) },
    { name: '没有 permissions', text: J({ model: 'fake-model', env: { [SENTINEL_KEY]: SENTINEL_VAL } }, null, 2) + '\n', multi: true },
    { name: 'permissions 是空对象、写在同一行', text: '{\n  "model": "fake-model",\n  "permissions": {}\n}\n', multi: true },
    { name: '没有 allow', text: '{\n  "model": "fake-model",\n  "permissions": {\n    "deny": [\n      "Bash(rm *)"\n    ]\n  }\n}\n', multi: true },
    { name: '最外层是空对象', text: '{}\n', multi: true },
    { name: '最外层是空的多行对象', text: '{\n}\n', multi: true },
    { name: '带 BOM', text: '﻿' + J(base(['Bash(git status *)']), null, 2) + '\n', addLines: 9 },
    { name: '最外层是空对象、Tab 缩进、CRLF', text: '{\r\n}\r\n', multi: true },
    // 内容刁钻的文件：字符串里有括号、引号、转义；各种写法的数字；嵌套的空容器；allow 里混着不是字符串的项
    {
      name: '内容刁钻', multi: true, append: bashOnly,
      text: J({
        model: 'x{[]}:",\\\'',
        env: { A: 'quote" and back\\slash {[]} :,', B: '\u0001\t\n\r', C: '中文 😀 é', D: 'C:\\Users\\someone\\戴尔 的电脑' },
        n: [0, -0, -0.5, 1e-7, 12345678901234567890, 1.5e300],
        t: [true, false, null],
        nested: { a: { b: { c: [[], [[]], [{}], ['', '']] } } },
        permissions: { allow: ['Read(~/Desktop/**)', 42, null, { a: 1 }, [1]], additionalDirectories: {}, defaultMode: 'default', deny: ['Bash(rm -rf *)'] }
      }, null, 2) + '\n'
    },
    { name: '同名键出现两次（后一个为准）', compact: true, append: bashOnly, text: '{"permissions":{"allow":[]},"x":1,"permissions":{"allow":["Read(~/Desktop/**)"]}}\n' }
  ];
  for (const c of cases) {
    reset(c.text);
    const before = fs.readFileSync(file);
    res = run();
    const after = fs.readFileSync(file, 'utf8');
    const want = c.append || rules9;
    assert.deepStrictEqual(res.追加, want, c.name);
    assert.deepStrictEqual(res.已有, rules9.filter((r) => !want.includes(r)), c.name);
    assert.strictEqual(res.允许规则已配, true, c.name);
    leakFree(res);
    const names = fs.readdirSync(cfg).sort();
    if (!want.length) {
      // 这组规则都等价地配齐：不写、不备份
      assert.strictEqual(res.设置文件改动, false, c.name);
      assert.strictEqual(after, c.text, c.name);
      assert.deepStrictEqual(names, ['settings.json'], c.name);
      continue;
    }
    assert.strictEqual(res.设置文件改动, true, c.name);
    assert.strictEqual(res.新建了设置文件, false, c.name);
    // 内容 = 原内容 + 追加的规则
    const expected = JSON.parse(c.text.replace(/^﻿/, ''));
    if (expected.permissions === undefined) expected.permissions = {};
    if (expected.permissions.allow === undefined) expected.permissions.allow = [];
    expected.permissions.allow = expected.permissions.allow.concat(want);
    assert.ok(util.isDeepStrictEqual(JSON.parse(after.replace(/^﻿/, '')), expected), c.name + '：内容应当是原内容加上追加的规则');
    // 只多出插入的那一段：去掉它以后和原文件逐字符相同
    let pre = 0;
    while (pre < c.text.length && c.text[pre] === after[pre]) pre += 1;
    let suf = 0;
    while (suf < c.text.length - pre && c.text[c.text.length - 1 - suf] === after[after.length - 1 - suf]) suf += 1;
    assert.strictEqual(pre + suf, c.text.length, c.name + '：原来的字符应当都还在、顺序不变');
    // 插入的那一段里只有：追加的规则原文，加上逗号、空白和 permissions / allow 两个键及括号
    let stripped = after.slice(pre, after.length - suf);
    for (const r of want) stripped = stripped.split(J(r)).join('');
    assert.strictEqual(/^[\s,:[\]{}"a-z]*$/.test(stripped), true, c.name + '：插入的内容里有意料之外的字：' + stripped);
    // 行数：多行文件里追加的规则各占一行；单行文件保持单行
    const addLines = after.split('\n').length - c.text.split('\n').length;
    if (c.compact) assert.strictEqual(addLines, 0, c.name);
    else if (c.addLines !== undefined) assert.strictEqual(addLines, c.addLines, c.name + '：追加的规则应当各占一行，别的行不动');
    else assert.ok(addLines > 0, c.name);
    // 备份：恰好一个，和原文件逐字节相同
    assert.strictEqual(names.length, 2, c.name + '：应当只多一个备份文件：' + names);
    assert.ok(/^settings\.json\.bak-\d{8}-\d{6}(?:-\d+)?$/.test(names[1]), names[1]);
    assert.strictEqual(res.备份文件, path.join(cfg, names[1]), c.name);
    assert.ok(fs.readFileSync(path.join(cfg, names[1])).equals(before), c.name + '：备份应当和原文件逐字节相同');
    // 再运行一次：不再写、不再备份
    const shaAfter = sha(file);
    res = run();
    assert.strictEqual(res.设置文件改动, false, c.name);
    assert.strictEqual(sha(file), shaAfter, c.name);
    assert.deepStrictEqual(fs.readdirSync(cfg).sort(), names, c.name);
  }

  // 4. 空文件、只有空白的文件：写一个只有这组规则的设置；原文件照样备份
  for (const t of ['', '  \n\r\n\t']) {
    reset(t);
    res = run();
    assert.deepStrictEqual(res.追加, rules9);
    assert.strictEqual(res.新建了设置文件, false);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { permissions: { allow: rules9 } });
    const names = fs.readdirSync(cfg);
    assert.strictEqual(names.length, 2);
    assert.ok(fs.readFileSync(path.join(cfg, names.find((n) => n.includes('.bak-')))).equals(Buffer.from(t)));
  }

  // 5. 文件不是严格 JSON（带注释、多余逗号、损坏）：拒绝，文件不动，没有备份，报错里不带文件内容
  for (const bad of [
    '{\n  // 注释：不该外传的内容\n  "env": { "' + SENTINEL_KEY + '": "' + SENTINEL_VAL + '" }\n}\n',
    '{\n  "env": { "' + SENTINEL_KEY + '": "' + SENTINEL_VAL + '" },\n}\n',
    '{坏了',
    '﻿{' + J(SENTINEL_KEY) + ':' + J(SENTINEL_VAL) + ',}',
    '{"env":{"' + SENTINEL_KEY + '":"' + SENTINEL_VAL + '"},}'
  ]) {
    reset(bad);
    const err = fail(['rules', 'add'], 'settings_invalid', env());
    assert.strictEqual(fs.readFileSync(file, 'utf8'), bad);
    assert.deepStrictEqual(fs.readdirSync(cfg), ['settings.json']);
    const e = JSON.stringify(err);
    for (const piece of [SENTINEL_VAL, SENTINEL_KEY, '不该外传的内容', '坏了']) {
      assert.strictEqual(e.includes(piece), false, '报错里不得带出设置文件的内容：' + piece);
    }
    for (const k of Object.keys(err.详情)) assert.ok(['文件', '行', '列'].includes(k), '报错详情里只能有位置信息：' + k);
  }

  // 6. 不是 UTF-8、位置上不是文件、结构不对：一律拒绝
  reset();
  fs.writeFileSync(file, Buffer.from([0xff, 0xfe, 0x7b, 0x00]));
  fail(['rules', 'add'], 'settings_invalid', env());
  assert.ok(fs.readFileSync(file).equals(Buffer.from([0xff, 0xfe, 0x7b, 0x00])));
  reset();
  fs.mkdirSync(file);
  fail(['rules', 'add'], 'settings_invalid', env());
  for (const t of ['[]', '"x"', 'null', '123', '{"permissions": null}', '{"permissions": []}', '{"permissions": "x"}', '{"permissions": false}',
    '{"permissions": {"allow": null}}', '{"permissions": {"allow": "Bash(x)"}}', '{"permissions": {"allow": {}}}']) {
    reset(t);
    fail(['rules', 'add'], 'settings_invalid', env());
    assert.strictEqual(fs.readFileSync(file, 'utf8'), t);
    assert.deepStrictEqual(fs.readdirSync(cfg), ['settings.json']);
  }

  // 7. 不带参数；带了不认得的参数就拒绝；--data-dir 和别的命令一样可以带，但 rules add 不去碰数据目录；连字符写法等同
  reset();
  fail(['rules', 'add', '--foo', 'x'], 'unknown_option', env());
  assert.deepStrictEqual(fs.readdirSync(cfg), [], '参数不对时不写任何文件');
  const dataDir = path.join(root, '不该出现的数据目录');
  const envData = path.join(root, '环境指定的数据目录');
  res = ok(['rules-add', '--data-dir', dataDir], Object.assign({}, env(), { BWH_DATA_DIR: envData }));
  assert.deepStrictEqual(res.追加, rules9);
  assert.strictEqual(fs.existsSync(dataDir), false, 'rules add 不得碰数据目录');
  assert.strictEqual(fs.existsSync(envData), false, 'rules add 不得碰数据目录');
  assert.strictEqual(fs.existsSync(noData), false);

  // 8. 设置文件是个链接（比如指向别处的配置仓库）：改的是链接指向的那个文件，链接本身保留，备份放在那个文件旁边；
  //    链接指向的文件不存在时拒绝、链接不动。建不了链接的系统上这一段跳过（会打出一行 SKIP）
  reset();
  const realDir = path.join(root, '链接指向的目录');
  fs.mkdirSync(realDir);
  const realFile = path.join(realDir, 'settings.json');
  const realText = J(base(['Bash(git status)']), null, 2) + '\n';
  fs.writeFileSync(realFile, realText, 'utf8');
  let linked = true;
  try {
    fs.symlinkSync(realFile, file, 'file');
  } catch (e) {
    linked = false;
    console.log('  SKIP  这台机器建不了文件链接（' + e.code + '），链接的情形没有测到');
  }
  if (linked) {
    const rp = fs.realpathSync.native(realFile);
    res = run();
    assert.deepStrictEqual(res.追加, rules9);
    assert.strictEqual(res.设置文件, file);
    assert.strictEqual(res.实际文件, rp);
    assert.strictEqual(fs.lstatSync(file).isSymbolicLink(), true, '链接本身要保留，不能换成普通文件');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(realFile, 'utf8')).permissions.allow, ['Bash(git status)', ...rules9]);
    assert.strictEqual(res.备份文件.startsWith(rp + '.bak-'), true, '备份放在链接指向的那个文件旁边');
    assert.strictEqual(fs.readFileSync(res.备份文件, 'utf8'), realText);
    assert.deepStrictEqual(fs.readdirSync(cfg), ['settings.json'], '配置目录里只多不了东西：临时文件、备份都不在这儿');
    assert.deepStrictEqual(fs.readdirSync(realDir).filter((n) => !n.startsWith('settings.json.bak-')), ['settings.json']);
    assert.strictEqual(ok(['where', '--data-dir', noData], env()).允许规则已配, true);
    // 再运行一次：什么都不写，也不多出备份
    const bakCount = fs.readdirSync(realDir).filter((n) => n.startsWith('settings.json.bak-')).length;
    res = run();
    assert.strictEqual(res.设置文件改动, false);
    assert.strictEqual(res.新建了设置文件, undefined);
    assert.strictEqual(fs.lstatSync(file).isSymbolicLink(), true);
    assert.strictEqual(fs.readdirSync(realDir).filter((n) => n.startsWith('settings.json.bak-')).length, bakCount);
    // 链接指向的文件不存在：拒绝，链接不动，也不在别处新建文件
    h.rmStable(cfg);
    fs.mkdirSync(cfg);
    const nowhere = path.join(root, '不存在的文件.json');
    fs.symlinkSync(nowhere, file, 'file');
    const errLink = fail(['rules', 'add'], 'settings_invalid', env());
    assert.strictEqual(errLink.详情.文件, file);
    assert.strictEqual(fs.lstatSync(file).isSymbolicLink(), true);
    assert.strictEqual(fs.existsSync(nowhere), false);
    assert.deepStrictEqual(fs.readdirSync(cfg), ['settings.json']);
  }
  assert.strictEqual(fs.existsSync(noData), false);
});

// 非 Claude Code 环境（没有 CLAUDECODE，也没有 CLAUDE_CONFIG_DIR）：用户级权限规则这一步整个跳过。
// envExtra 传 null 表示从子进程环境里删掉该变量——套件本身在 Claude Code 里跑时子进程会带 CLAUDECODE=1，
// 删掉才模拟得出「别的 AI 助手 / 普通终端」。判断只看环境变量，所以两种装法（插件、单独复制技能文件夹）行为一致。
test('非 Claude Code 环境：where 带「权限规则跳过」、rules add 整个跳过，不读、不建、不写任何设置文件', (root) => {
  const dir = path.join(root, '数据目录');
  const noCC = { CLAUDECODE: null, CLAUDE_CONFIG_DIR: null };

  const w = ok(['where', '--data-dir', dir], noCC);
  assert.strictEqual(w.权限规则跳过, true);
  assert.strictEqual(w.允许规则已配, false);
  assert.strictEqual(w.已配规则, undefined);
  assert.ok(w.设置读取提示, '跳过时应当带一句说明');
  assert.strictEqual(path.basename(w.用户级设置), 'settings.json', '用户级设置只报告位置，不读它');

  // rules add 整个跳过：照常成功返回，什么都不写（设置文件 null、没有追加、没有备份）
  const res = ok(['rules', 'add'], noCC);
  assert.strictEqual(res.权限规则跳过, true);
  assert.strictEqual(res.设置文件, null);
  assert.deepStrictEqual(res.追加, []);
  assert.deepStrictEqual(res.已有, []);
  assert.strictEqual(res.备份文件, null);
  assert.strictEqual(res.设置文件改动, false);
  assert.strictEqual(res.新建了设置文件, undefined);
  assert.ok(res.提示);
  // 环境在时行为不变：有 CLAUDE_CONFIG_DIR 就照旧检测（两条命令各抽一条）
  const fakeCfg = path.join(root, '假配置');
  fs.mkdirSync(fakeCfg);
  assert.strictEqual(ok(['where', '--data-dir', dir], { CLAUDE_CONFIG_DIR: fakeCfg }).权限规则跳过, undefined);
  const ra = ok(['rules', 'add'], { CLAUDE_CONFIG_DIR: fakeCfg });
  assert.strictEqual(ra.权限规则跳过, undefined);
  assert.strictEqual(ra.设置文件, path.join(fakeCfg, 'settings.json'));
});

test('入口文件自检：SKILL.md 的 frontmatter 和卡片表、细则文件、细则里写的参数名、help 里的分期', (root) => {
  const skill = readSkill('SKILL.md');

  // frontmatter：实测定下的写法，不改。effort: medium 是记一餐并回主技能后沿用的档位（原记一餐技能的档位，09f）
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(skill);
  assert.ok(fm, 'SKILL.md 开头应当有 frontmatter');
  assert.ok(/(?:^|\n)name: bwh-blueweight\r?\n/.test(fm[1]));
  assert.ok(/(?:^|\n)effort: medium\r?\n/.test(fm[1]), 'SKILL.md 的 effort 应当是 medium（记一餐沿用拆分前的推理档位）');
  const tools = /(?:^|\n)allowed-tools:[ \t]*(.+)/.exec(fm[1])[1].trim().split(/,[ \t]*(?=(?:Read|Skill|Bash|PowerShell)\()/);
  const p = '${CLAUDE_PLUGIN_ROOT}/skills/bwh-blueweight/scripts/bw.js';
  const pn = '${CLAUDE_PLUGIN_ROOT}\\skills\\bwh-blueweight\\scripts\\bw.js';
  const s = '${CLAUDE_SKILL_DIR}/scripts/bw.js';
  const sn = '${CLAUDE_SKILL_DIR}\\scripts\\bw.js';
  // 每条正斜杠写法都带一条反斜杠孪生（0.3.14 丙级修法）：变量展开方向不管正反，四种具体形态都被盖住
  assert.deepStrictEqual(tools, [
    'Read(${CLAUDE_PLUGIN_ROOT}/**)',
    `Bash(node "${p}" *)`,
    `Bash(node "${pn}" *)`,
    `Bash(node ${p} *)`,
    `Bash(node ${pn} *)`,
    `Bash(node '${p}' *)`,
    `Bash(node '${pn}' *)`,
    `PowerShell(node "${p}" *)`,
    `PowerShell(node "${pn}" *)`,
    `PowerShell(node ${p} *)`,
    `PowerShell(node ${pn} *)`,
    `PowerShell(node '${p}' *)`,
    `PowerShell(node '${pn}' *)`,
    // 单独技能装法（不是插件）也放行：${CLAUDE_SKILL_DIR} 在插件技能里指技能子目录、单独装时指技能目录
    'Read(${CLAUDE_SKILL_DIR}/**)',
    `Bash(node "${s}" *)`,
    `Bash(node "${sn}" *)`,
    `Bash(node ${s} *)`,
    `Bash(node ${sn} *)`,
    `Bash(node '${s}' *)`,
    `Bash(node '${sn}' *)`,
    `PowerShell(node "${s}" *)`,
    `PowerShell(node "${sn}" *)`,
    `PowerShell(node ${s} *)`,
    `PowerShell(node ${sn} *)`,
    `PowerShell(node '${s}' *)`,
    `PowerShell(node '${sn}' *)`
  ]);

  // 写死的 ${CLAUDE_PLUGIN_ROOT} 只允许出现在 frontmatter 的 allowed-tools 里；正文和速查都改成「本技能目录」占位符
  const skillBody = skill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  assert.strictEqual(skillBody.includes('${CLAUDE_PLUGIN_ROOT}'), false, 'SKILL.md 正文里不得再写死 ${CLAUDE_PLUGIN_ROOT}');
  const docsRel = [
    'scripts/README.md',
    ...fs.readdirSync(path.join(SKILL_DIR, 'project')).map((n) => 'project/' + n),
    ...fs.readdirSync(path.join(SKILL_DIR, 'references')).map((n) => 'references/' + n)
  ];
  for (const rel of docsRel) {
    assert.strictEqual(readSkill(rel).includes('${CLAUDE_PLUGIN_ROOT}'), false, rel + ' 里不得再写死 ${CLAUDE_PLUGIN_ROOT}');
  }
  // 「本技能目录」的统一说明（三处文档各一份：SKILL.md 正文、速查、scripts/README）都说清两件事：
  // 它指 SKILL.md 所在文件夹、要换成真实绝对路径且不照抄字面（原样发出去权限检查过不了）
  for (const rel of ['SKILL.md', 'references/记一餐速查.md']) {
    const t = readSkill(rel);
    assert.ok(t.includes('本技能目录'), rel + ' 里应当有「本技能目录」的写法');
    assert.ok(t.includes('换成真实的绝对路径'), rel + ' 里应当说明占位符要换成真实绝对路径');
    assert.ok(t.includes('原样发出去权限检查过不了'), rel + ' 里应当说明为什么不照抄字面');
  }

  // 入口里必须有的几句话
  for (const s of [
    '读写用户数据只通过 scripts/ 命令',
    // 未开放卡的回复：保留「暂未覆盖」，后面跟一句大白话——哪一项没覆盖、现在还能做什么
    '这项功能还在开发中，暂未覆盖：这张卡记的内容还记不了。饮食记录和深蓝、浅蓝的打卡不受影响，照常用就行。',
    '本内容为健康科普，不构成诊疗建议。',
    '可以省略某一节，不可以打乱顺序',
    'core/` 是旧版内核，内核升级前只作参考，和 `project/` 冲突时以 `project/` 为准',
    '第二期命令，首期不调用'
  ]) {
    assert.ok(skill.includes(s), 'SKILL.md 里缺少：「' + s + '」');
  }
  // 启动卡已开放（0.3.8）：旧的「启动卡例外」过渡回复整句删掉，不再出现在 SKILL.md；
  // 启动卡的固定回复也删了（装好后直接建档，见 project/启动卡.md）
  assert.ok(!skill.includes('启动卡例外'), '启动卡已开放，不再保留未开放的过渡回复');
  assert.ok(!skill.includes('拍一下身份卡，我们开始建档吧'), '旧的启动卡固定回复已删');

  // 卡片表和 cards.json 对得上：每张卡的名字都在表里；表里列的细则文件都存在
  const cards = JSON.parse(readSkill('config/cards.json')).cards;
  const tableText = skill.split(/\r?\n/).filter((line) => line.startsWith('| ') && !line.startsWith('| 卡 ') && !line.startsWith('|---')).join('\n');
  for (const c of cards) assert.ok(tableText.includes(c.name), 'SKILL.md 的卡片表里缺少 ' + c.name);
  const listed = [...skill.matchAll(/`((?:project|references)\/[^`]+\.md)`/g)].map((m) => m[1]).filter((f) => f !== 'references/近7天分析框架.md');
  // 卡片表的行：第二列是「已开放 / 未开放」状态（0.3.16 起入口里还有一张「固定处理」路由表，行不带状态列，不在这里）
  const rows = skill.split(/\r?\n/).filter((line) => /^\| [^|]+ \| (?:已开放|未开放)/.test(line));
  // 卡片表每一格列出的细则文件。营养卡一格列两份：速查（在 references/）和细则
  const tableFiles = rows.flatMap((row) => [...row.matchAll(/`((?:project|references)\/[^`]+\.md)`/g)].map((m) => m[1]));
  // 运动记录卡、知识卡没有细则（0.3.18 起：知识卡的讲解规则由 know show 跟着返回，不读细则）；
  // 深蓝卡、浅蓝卡共用一份；营养卡多一份速查（references/记一餐速查.md）；
  // 建档.md 是启动卡、身份卡共用的支撑细则（0.3.8 抽出）。+1 与 −2 相抵，所以份数 = 卡数 − 1。
  assert.strictEqual(new Set(tableFiles).size, cards.length - 1, 'SKILL.md 的卡片表里，细则文件的份数不对');
  // 入口里（表格和正文）提到的细则文件，就是卡片表里列的这几份，加共用的支撑文件，不多不少
  const listedSet = [...new Set(listed)].filter((f) => f !== 'project/用户管理.md');
  assert.deepStrictEqual(listedSet.sort(), [...new Set(tableFiles)].sort(), 'SKILL.md 正文里提到的细则文件和卡片表里列的对不上');
  for (const rel of listed) assert.ok(fs.existsSync(path.join(SKILL_DIR, rel)), 'SKILL.md 指向的文件不存在：' + rel);

  // 状态：卡片表里的「未开放 / 已开放」和细则文件开头那一行「状态：」一致（开放一张卡要改两处，这里防漏）
  // 深蓝卡、浅蓝卡共用一行
  for (const c of cards) assert.strictEqual(rows.filter((r) => r.split('|')[1].includes(c.name)).length, 1, c.name + ' 在 SKILL.md 的卡片表里应当恰好一行');
  for (const row of rows) {
    const cells = row.split('|').slice(1, -1).map((s) => s.trim());
    assert.strictEqual(cells.length, 4, '卡片表应当是 4 列：' + row);
    // 一格里可以列几份文件，每一份的状态都查
    for (const file of [...cells[3].matchAll(/`((?:project|references)\/[^`]+\.md)`/g)].map((m) => m[1])) {
      const statusLine = readSkill(file).split(/\r?\n/).find((line) => line.includes('**状态：'));
      assert.ok(statusLine, file + ' 开头应当有一行「状态：」');
      assert.strictEqual(
        cells[1].includes('已开放'),
        statusLine.includes('已开放'),
        `状态不一致：SKILL.md 的表里写「${cells[1]}」，${file} 的状态行是「${statusLine.trim()}」`
      );
    }
  }
  // 卡号对照（0.3.13 技能瘦身起）写进 SKILL.md 的认卡段和路由表，不再读 cards.json；
  // 各细则文件里仍不重复编号（只认 SKILL.md 这一处）
  for (const rel of [...fs.readdirSync(path.join(SKILL_DIR, 'project')).map((n) => 'project/' + n), ...fs.readdirSync(path.join(SKILL_DIR, 'references')).map((n) => 'references/' + n)]) {
    assert.strictEqual(/BWH-BLUEWEIGHT-0\d/.test(readSkill(rel).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')), false, rel + ' 里重复写了卡片编号');
  }
  // SKILL.md 的认卡段有编号对照；config/cards.json 本身留给别处用，不改不删
  assert.ok(/BWH-BLUEWEIGHT-两位/.test(skill), 'SKILL.md 的认卡段应当写明编号样式');
  assert.ok(readSkill('config/cards.json').includes('BWH-BLUEWEIGHT-00'), 'config/cards.json 保留编号对照（别处还要用）');

  // 细则里写的参数名，bw.js 都认得（防止细则和脚本写岔）
  const dir = path.join(root, '参数检查');
  const files = [
    { file: 'project/身份卡.md', commands: [['profile', 'set']] },
    { file: 'project/营养卡.md', commands: [['meal', 'add'], ['day', 'complete'], ['correct'], ['suggest', 'add'], ['ledger'], ['check-ul']] },
    // 记一餐只读速查（已移到 references/记一餐速查.md），速查里写到的参数更要都是真的；速查里还有 meal precheck（预检）
    { file: 'references/记一餐速查.md', commands: [['meal', 'add'], ['meal', 'precheck'], ['ledger']] },
    { file: 'project/产品卡.md', commands: [['product', 'add'], ['correct'], ['list']] }
  ];
  for (const { file, commands } of files) {
    const text = readSkill(file);
    // 参数名：写在反引号里的 --参数名。表格分隔线里的 --- 不算。
    const flags = [...new Set([...text.matchAll(/(?<![\w-])--([一-鿿A-Za-z][一-鿿A-Za-z-]*)/g)].map((m) => m[1]))];
    assert.ok(flags.length > 0, file + ' 里没有写到参数');
    for (const f of flags) {
      // 认得的参数：命令成功，或者报的是别的错；不认得才会报 unknown_option
      const accepted = commands.some((c) => {
        const r = runBw([...c, '--data-dir', dir, '--' + f, 'x']);
        return r.status === 0 || r.json.error.code !== 'unknown_option';
      });
      assert.ok(accepted, `${file} 里的参数 --${f} 不被 ${commands.map((c) => c.join(' ')).join(' / ')} 接受`);
    }
  }

  // help：每个命令都带「期」
  const help = ok(['help']);
  const byPhase = (phase) => help.命令.filter((c) => c.期 === phase).map((c) => c.命令).sort();
  assert.deepStrictEqual(byPhase('首期'), ['check-ul', 'correct', 'day complete', 'exercise add', 'exercise guide', 'exercise hold', 'export', 'know candidates', 'know show', 'know stats', 'know undo', 'ledger', 'meal add', 'onboard', 'pace', 'panel', 'plan', 'plan add', 'product add', 'profile get', 'profile set', 'start', 'suggest add', 'suggest list', 'suggest status', 'user current', 'user delete', 'user list', 'user new', 'user use', 'validate', 'view', 'weight add']);
  assert.deepStrictEqual(byPhase('首期辅助'), ['get', 'help', 'init', 'list', 'meal precheck', 'photo time', 'rules add', 'serve', 'where']);
  assert.deepStrictEqual(byPhase('第二期'), ['month', 'supplement add', 'week']);
  assert.strictEqual(help.命令.length, 45);
  // 入口里点名第二期命令的地方，只有「首期不调用」那一句
  for (const name of byPhase('第二期').filter((n) => n !== 'suggest list')) {
    for (const line of skill.split(/\r?\n/)) {
      if (line.includes('`' + name + '`')) assert.ok(line.includes('第二期命令，首期不调用'), 'SKILL.md 这一行提到第二期命令 ' + name + '，却不是「首期不调用」那一句：' + line);
    }
  }

  // 写进细则的几句话（对话层；这里防漏）
  // 问目标体重的问法放宽（0.3.15 v3 负责人 2026-12-20 裁定④：可答「减多少斤 / 公斤」或「保持」，脚本换算；
  // 取代 2026-12-09 起的固定问法「目标体重（kg）」）。运动习惯 150 分钟固定问法同裁定③。
  // 0.3.8 起建档内容在 project/建档.md（身份卡.md 只留新增 / 换人）
  const setupMd = readSkill('project/建档.md');
  assert.ok(setupMd.includes('目标体重可以答「减多少斤 / 公斤」或「保持」'), 'project/建档.md 里目标体重的问法应当是放宽后的 v3 口径（裁定④）');
  assert.ok(setupMd.includes('「每周中等强度运动加起来有没有达到 150 分钟？」'), 'project/建档.md 里运动习惯应当是 150 分钟固定问法（裁定③）');
  // 两条允许规则，由脚本写入，只在用户同意后运行；不让模型自己读、改设置文件
  const identity = setupMd;
  for (const s of ['`bw rules add`', '**只有用户明确同意后**，运行 `bw rules add`（不带别的参数）', '不要自己去读设置文件，也不要自己改它', '用户不同意或者暂时不配：什么都不运行']) {
    assert.ok(identity.includes(s), 'project/建档.md 里缺少：「' + s + '」');
  }
  // 写入后只转述脚本返回的三样（追加、已有、备份文件），不对设置文件里别的规则下结论
  // （实测里模型把「已有」是空说成了「原本没有其他允许规则」，所以这里写死）
  for (const s of ['这次加上了哪几条（`追加`）', '没有重复写的（`已有`）', '备份文件在哪（`备份文件`', '不提、也不猜，不说「原本没有别的规则」这类话']) {
    assert.ok(identity.includes(s), 'project/建档.md 里缺少：「' + s + '」');
  }
  assert.strictEqual(identity.includes('先读出文件'), false, 'project/建档.md 不再让模型自己去读设置文件');
  assert.strictEqual(/~\/\.claude\/settings\.json/.test(skill), false, 'SKILL.md 不写设置文件的路径');
  assert.ok(skill.includes('只在用户明确同意后用 `bw rules add` 加允许规则'), 'SKILL.md 里缺少设置文件那一条');
  // 入口的卡片表里，身份卡那一行列了 rules add
  const idRow = skill.split(/\r?\n/).find((l) => l.startsWith('| 身份卡 |'));
  assert.ok(idRow.includes('`rules add`'), 'SKILL.md 的卡片表里，身份卡那一行应当列上 rules add');

  // 没有档案时拍产品卡，照固定的那句话引导
  const product = readSkill('project/产品卡.md');
  const sentence = '建好档后把这张照片再发一次就能记上';
  assert.strictEqual(product.split(sentence).length, 2, 'project/产品卡.md 里固定引导语应当恰好出现一次');
  assert.ok(product.includes('「' + sentence + '」'), '固定引导语放在引号里');
  // 多拍了一张走撤销
  for (const s of ['bw correct --id <记录编号> --撤销 true', '追加一条撤销记录，原来那条不动', '请用户把那张卡再拍一次发来']) {
    assert.ok(product.includes(s), 'project/产品卡.md 里缺少：「' + s + '」');
  }
  assert.ok(skill.includes('多拍了一张用 `correct --撤销 true`'), 'SKILL.md 里缺少撤销那一句');
  // 记录层的规矩（2026-12-18 起；过敏分支已于 0.3.15 删除）：拍多少记多少；问用法统一回句
  for (const s of [
    '拍多少记多少，没有份数检查', // 记录层没有份数检查
    '不评价数量', // 不评价、不做安全提示
    '今天已经喝了 X 份', // 到量后不出这句（细则里点名禁止）
    '这个看包装说明，或者问医生。我这边只负责记录。', // 问用法、功效统一回句
    '记录层没有份数检查，也不拒过敏',
    '已记一份浅蓝，算在午餐', // 浅蓝记完后要说归到哪一餐
    '已记一份浅蓝，算在下午加餐，只计入全天', // 固定说法
    '问完时间要接着记', // 问了时间，用户答了要完成写入
    '钟点还没到的脚本按「需要问时间」（`time_required`）返回，照着问一句', // 只剩这一种要问时间的情形（0.3.16 起）
    '`归到`'
  ]) {
    assert.ok(product.includes(s), 'project/产品卡.md 里缺少：「' + s + '」');
  }
  // 旧口径的话术不再出现在细则里（0.3.15 加两行：过敏提醒句、过敏提醒字段——过敏不再分支）
  for (const s of [
    '档案里记着乳过敏，深蓝含乳，这一份没有记。',
    '档案里标了乳过敏，深蓝含乳。', // 过敏提醒句（0.3.15 删除）
    '`过敏提醒`', // 提醒字段（0.3.15 删除）
    '今天已经记满 3 份，这一份没有记',
    '已到 3 份上限，不再建议',
    '两道检查',
    'daily_cap',
    'allergy_conflict',
    '拒绝时怎么回复',
    '单日上限',
    '不做 UL 或当日上限核对'
  ]) {
    assert.strictEqual(product.includes(s), false, 'project/产品卡.md 不应当再出现旧口径：「' + s + '」');
  }
  // `归到` 多一个「下午加餐」，细则里要说清只计入全天。
  // 钟点表换成六段，深蓝、浅蓝同一张，深蓝也要说出算在哪一餐
  for (const s of [
    '早餐 / 上午加餐 / 午餐 / 下午加餐 / 晚餐 / 睡前',
    '深蓝、浅蓝都要说出算在哪一餐',
    '已记一份深蓝，算在早餐',
    '已记一份浅蓝，算在睡前',
    '已记 2 份浅蓝，算在上午加餐，只计入全天',
    '睡前不另加「只计入全天」',
    '深蓝、浅蓝都返回 `归到` 和 `算在`'
  ]) {
    assert.ok(product.includes(s), 'project/产品卡.md 里缺少：「' + s + '」');
  }
  assert.strictEqual(product.includes('早餐 / 午餐 / 晚餐 / 下午加餐'), false, '钟点表已换成六段，细则里不再是旧的四段');
  // 发生时间的取法（0.3.16 起：一律收到消息的时间，不读照片拍摄时间，photo_date_confirm / --确认日期 那一层删除）
  for (const s of [
    '不读照片拍摄时间',
    '--发生时间 now --时间来源 用户说明', // 「刚喝的」
    '用户没说时间：不问「几点喝的」', // 不再问时间，按收到消息的时间记
    '脚本按收到消息的时间记、标「推定」',
    'time_required', // 只剩钟点还没到这一种要问时间的情形
    'photo_date_confirm', // 旧路径点名不再走（负向提及）
    '上传时间不当作发生时间', '不自己运行取时间的命令', '日界线是凌晨 4 点',
    '发生时间不能是将来的日期',
    '现在算在睡前', '算在哪一餐没变就不用另说' // 更正改了时间以后，用脚本返回的 `算在` 再说一句
  ]) {
    assert.ok(product.includes(s), 'project/产品卡.md 里缺少：「' + s + '」');
  }

  // ---------- 收尾修复的几条（对话层和文件层；这里防漏） ----------
  const nutrition = readSkill('project/营养卡.md');
  // 回复只说状态和缺什么类别，不给具体的饮食指令
  assert.ok(nutrition.includes('只说状态和缺什么类别，不给具体的饮食指令'), 'project/营养卡.md 里缺少「只说状态和缺什么类别，不给具体的饮食指令」');
  assert.strictEqual(nutrition.includes('再加一句结构描述'), false, 'project/营养卡.md 不再要求单餐回复加结构描述以外的话');
  // 识别步骤、置信度、单品明细不在回复里展开（真实模型对话里曾逐样列过营养数，这里防漏）
  for (const s of ['识别步骤、置信度（填空表的「把握」）、单品明细不在回复里展开', '不逐样列出每样食物各自的能量、蛋白这些数']) {
    assert.ok(nutrition.includes(s), 'project/营养卡.md 里缺少：「' + s + '」');
  }
  // 「规则出处」不带 work/ 路径。带了路径，真实模型对话里助手会照着路径去插件外面找文件
  // （找不到，还对用户说「那份资料在技能目录之外」）。入口文件里也写明出处文档只作出处、不用去找、不用去读。
  assert.strictEqual(nutrition.includes('work/'), false, 'project/营养卡.md 的「规则出处」里不要带 work/ 路径');
  assert.strictEqual(identity.includes('work/'), false, 'project/身份卡.md 的「规则出处」里不要带 work/ 路径');
  for (const s of ['置信度降一档', '最多两次']) {
    assert.ok(nutrition.includes(s), 'project/营养卡.md 里缺少：「' + s + '」');
  }
  assert.ok(skill.includes('都不在插件里：不用去找，不用去读'), 'SKILL.md「不用读的文件」里缺少「出处文档都不在插件里：不用去找，不用去读」那一句');
  // 产品提及（2026-12-18 定稿 v0.2）：细则里要有三种场合的表和逐字句；到顶句作废、不出现份数上限话术
  for (const s of ['产品提及', '蛋白还没够，可以从饭菜里补，也可以选一份深蓝。', '膳食纤维还没够，可以从饭菜里补，也可以选一份浅蓝。', '每款产品一天最多提一次', '今天已经喝了 X 份']) {
    assert.ok(nutrition.includes(s), 'project/营养卡.md 里缺少：「' + s + '」');
  }
  for (const s of ['单日上限', '已到', '最多还能建议', '脚本拒绝']) {
    assert.strictEqual(nutrition.includes(s), false, 'project/营养卡.md 不应当再出现旧口径：「' + s + '」');
  }
  // 排便规律只存档案、只用于纤维下限，不和产品连在一起，回复里不提
  for (const s of ['不拿来推荐产品', '不在回复里提', '「膳食纤维有助于维持正常的肠道功能」']) {
    assert.ok(nutrition.includes(s), 'project/营养卡.md 里缺少：「' + s + '」');
  }
  // 时间线、默认记在今天、餐次的判断顺序；入口里写明时间由脚本给
  for (const s of ['--餐次 按钟点', '`记在`', '记在今天午餐', '--发生时间 now', '并入现有的那一轮追问', '上传时间不当作发生时间', '日界线是凌晨 4 点', '不为日期再多问', '不自己运行取时间的命令', '0 点到 3 点 59 分存「睡前」']) {
    assert.ok(nutrition.includes(s), 'project/营养卡.md 里缺少：「' + s + '」');
  }
  for (const s of ['--发生时间 now', '--日期 今天', '不自己运行取时间的命令', '不自己按钟点推算', '日界线是凌晨 4 点']) {
    assert.ok(skill.includes(s), 'SKILL.md 里缺少：「' + s + '」');
  }
  // 细则里抄的钟点表和 config/calc.json 的「钟点分界」一致：细则里那句是给人看的，由同一张表拼出来对一遍，对不上就是写岔了
  const cuts = calcConf.钟点分界;
  // 每一段写成「起点 点到 止 点 59 分名称」；过了午夜的那一端写成「次日 N」
  const clockSentence = CLOCK_SLOTS.map((name) => {
    const [from, to] = cuts[name];
    const end = to - 1 >= 24 ? `次日 ${to - 25}` : ` ${to - 1}`;
    return `${from} 点到${end} 点 59 分${name}`;
  }).join('、');
  assert.ok(nutrition.includes(clockSentence), 'project/营养卡.md 里的钟点表和 config/calc.json 不一致，应当是：「' + clockSentence + '」');
  // 表本身要连着铺满 24 小时：第一段从日界线（凌晨 4 点）起，段与段之间不留空、不重叠，最后一段到第二天的日界线
  // 表本身要连着铺满 24 小时：第一段从日界线起，段与段之间不留空、不重叠，最后一段到第二天的日界线。
  // 日界线写在 scripts/lib/time.js（DAY_START_HOUR），钟点表写在 config/calc.json，两处的钟点必须是同一个，这里盯着
  const { DAY_START_HOUR, belongDate } = require(path.join(SKILL_DIR, 'scripts', 'lib', 'time.js'));
  assert.strictEqual(DAY_START_HOUR, 4, '日界线是凌晨 4 点');
  let nextStart = DAY_START_HOUR;
  for (const name of CLOCK_SLOTS) {
    assert.deepStrictEqual(cuts[name], [nextStart, cuts[name][1]], 'config/calc.json 的「钟点分界」里 ' + name + ' 应当从 ' + nextStart + ' 点接着上一段');
    assert.ok(cuts[name][1] > cuts[name][0], name + ' 这一段的终点要晚于起点');
    nextStart = cuts[name][1];
  }
  assert.strictEqual(nextStart, DAY_START_HOUR + 24, 'config/calc.json 的「钟点分界」最后一段应当到第二天凌晨 4 点（28）');
  // 日界线和第一段的起点是同一个钟点：03:59 归前一天、算睡前；04:00 归当天、算早餐
  assert.strictEqual(belongDate('2026-12-04T03:59:00+08:00'), '2026-12-03');
  assert.strictEqual(belongDate('2026-12-04T04:00:00+08:00'), '2026-12-04');
  // 0.3.15 裁定②不问的选填项里，便秘在 0.3.16 又回到建档必填第 7 项（#2：--便秘 有|没有，脚本记成排便规律）；
  // 排便规律、体脂率照旧是选填项建档不问。取代旧口径「建档只多问一句最近排便规律吗」——问句从细则删掉。
  // （identity = project/建档.md，0.3.8 起建档内容都在这一份；旧报错文案写「身份卡.md」是迁移前的残留，这里一并改正）
  for (const s of ['`--排便规律`', '`--体脂率`', '不拿它推荐任何产品', '建档时不问、建档后也不追问', '说一句「记下了。」', '最近有没有便秘']) {
    assert.ok(identity.includes(s), 'project/建档.md 里缺少：「' + s + '」');
  }
  for (const s of ['分两轮问', '有没有体脂秤；', '补几项生活习惯', '要不要补选填', '最近排便规律吗？']) {
    assert.strictEqual(identity.includes(s), false, 'project/建档.md 不应当再写：「' + s + '」');
  }
  // 节奏一问（2026-12-09）：问话由 bw pace 按现有三档规则现算、照抄发出；对用户只说 A/B/C，不念档名；
  // 选 C 只补一句「这一档对饮食执行要求较高」，不提放慢；「慎重选择」的标注随旧问法一起删掉
  for (const s of ['`bw pace`', '「问话」', '这一档对饮食执行要求较高', '想维持还是增重', '之后随时可以改。', '按现有三档规则现算']) {
    assert.ok(identity.includes(s), 'project/身份卡.md 里缺少：「' + s + '」');
  }
  assert.strictEqual(identity.includes('慎重选择'), false, 'project/身份卡.md 问档不再带「慎重选择」的标注（2026-12-09 起三档用 bw pace 的 A/B/C 问话）');
  assert.strictEqual(identity.includes('期望时间（希望多久达到）'), false, 'project/身份卡.md 建档不再问期望时间');
  assert.strictEqual(identity.includes('过敏 / 不耐受算一个问题'), false, 'project/身份卡.md 建档不再问过敏（2026-12-09 起选填）');
  // 档案的两个新字段；数据格式版本不变
  const schema = JSON.parse(readSkill('config/schema.json'));
  assert.strictEqual(schema.版本, '1.0', '数据格式版本仍是 1.0');
  assert.strictEqual(schema.记录.档案.专有字段.排便规律.类型, '布尔');
  assert.strictEqual(schema.记录.档案.专有字段.体脂率.类型, '小数');
  assert.strictEqual(schema.记录.档案.专有字段.体脂率.最大, 100);
  // 2026-12-09 起腰围、过敏、期望时间改选填：建档不再问，旧档案照旧能读
  for (const k of ['腰围', '过敏', '期望时间']) {
    assert.strictEqual(schema.记录.档案.专有字段[k].必填, undefined, k + ' 应当是选填（建档不再问），schema 里不该有 必填: true');
  }

  // ---------- 识别的自检一步：允许自行查资料（对话层；这里防漏） ----------
  for (const s of [
    '在估完营养之后、追问之前做',
    '用估出的蛋白、碳水（各 4 千卡 / 克）、脂肪（9 千卡 / 克）、膳食纤维（2 千卡 / 克）折算一次能量，和自己填的能量比',
    '每餐都对照照片回看一遍，看看有没有漏掉的食物或加的份，不只在折算对不上时才看',
    '相差超过约 15%：再看一遍照片，重新评估一次，校正自己的结果。不要只改能量去凑折算结果',
    '先找出误差最可能出在哪一项，优先改那一项', '不新增轮次',
    '第二次仍对不上：按第二次结果写，置信度降一档。最多两次',
    '读了营养成分表的单品跳过。自检过程不在回复里展示',
    // 「模型可以自行查资料」那句收窄成「最多一次」，和速查是同一句
    '只在用户报了连锁店或外卖平台上的店名、菜名时可以查资料，最多一次；查不到或和看图冲突，以看图为准',
    '--自检-触发第二次 false', '脚本只存不算'
  ]) {
    assert.ok(nutrition.includes(s), 'project/营养卡.md 里缺少：「' + s + '」');
  }
  assert.strictEqual(nutrition.includes('不查任何外部菜品数据库'), false, 'project/营养卡.md 不应当再写「不查任何外部菜品数据库」');
  // 自检折算里的纤维系数，和 config/calc.json 里纤维的每克能量是同一个数（两处都出自 WS/T 578.1 表 A.1）。
  // 另外三个系数只写在细则里（对照过 WS/T 578.1—2017 表 A.1），这里只钉住那一句
  assert.strictEqual(calcConf.纤维.能量每克, 2);
  assert.ok(nutrition.includes('膳食纤维（' + calcConf.纤维.能量每克 + ' 千卡 / 克）'), 'project/营养卡.md 里自检的纤维系数和 config/calc.json 不一致');
  // 饮食记录的「自检」字段：选填；触发第二次（布尔）、第一次、第二次（各是能量、蛋白一个对象）；
  // 第二次评估里才有的两个：「第二次仍没对上」（布尔）、「原因」（一句话）。数据格式版本不变
  assert.strictEqual(schema.记录.饮食.专有字段.自检.类型, '对象');
  assert.strictEqual(schema.记录.饮食.专有字段.自检.必填, undefined, '「自检」是选填的：以前的记录没有这个字段');
  assert.deepStrictEqual(Object.keys(schema.记录.饮食.专有字段.自检.字段), ['触发第二次', '第一次', '第二次', '第二次仍没对上', '原因']);
  assert.deepStrictEqual(Object.keys(schema.记录.饮食.专有字段.自检.字段.第一次.字段), ['能量', '蛋白']);
  assert.deepStrictEqual(Object.keys(schema.记录.饮食.专有字段.自检.字段.第二次.字段), ['能量', '蛋白']);
  assert.strictEqual(schema.记录.饮食.专有字段.自检.字段.第二次仍没对上.类型, '布尔');
  assert.strictEqual(schema.记录.饮食.专有字段.自检.字段.原因.类型, '字符串');

  // 自检里加一条「分项对、整体能量偏了」，和两个新参数。规则原文（上面 1～5 点）一个字没动
  for (const s of [
    '先想想有没有看漏的油、酱、糖。重看后如果判断蛋白、碳水、脂肪、纤维都没问题，能量按折算结果写，在 `自检` 里记明原因。不重看就直接改能量，算凑数，不允许。',
    '`--自检-第二次仍没对上 true`', '`--自检-原因 \'<一句话>\'`',
    '这两个只在触发了第二次评估时才传，没触发时传了会被拒绝'
  ]) {
    assert.ok(nutrition.includes(s), 'project/营养卡.md 里缺少：「' + s + '」');
  }
  assert.strictEqual(nutrition.split('第二次仍对不上：按第二次结果写，置信度降一档。最多两次').length, 2, '「置信度降一档」那一句规则原文不改，只出现一次');

  // scripts/README.md 的分期和 bw help 一致：「第二期，首期不调用」只标在期是「第二期」的命令上
  const readme = readSkill('scripts/README.md');
  const readmeLines = readme.split(/\r?\n/);
  for (const c of help.命令) {
    const row = readmeLines.find((line) => line.startsWith('| `' + c.命令 + '` |'));
    assert.ok(row, 'scripts/README.md 里缺少命令 ' + c.命令 + ' 的那一行');
    assert.strictEqual(row.includes('第二期，首期不调用'), c.期 === '第二期', 'scripts/README.md 里 ' + c.命令 + ' 的分期标注和 bw help 不一致：期是「' + c.期 + '」，这一行是：' + row.slice(0, 60));
    if (c.期 !== '第二期') assert.strictEqual(row.includes('【第二期'), false, 'scripts/README.md 里 ' + c.命令 + ' 不该带【第二期】');
  }
  for (const s of ['只引用本技能目录以内的文件', '`--活动档`', '`--目标方向`', '`--所选档`', '`--自检-第二次仍没对上 true`', '`--自检-原因', '只在 `--自检-触发第二次 true` 时才能传', '`这一餐`', '`当日`', '`怎么改`', '`读到的情况`']) {
    assert.ok(readme.includes(s), 'scripts/README.md 里缺少：「' + s + '」');
  }
  assert.strictEqual(readme.includes('开发说明 v1.3 第 10、11 节'), false, 'scripts/README.md 的抬头还写着 v1.3');
  // bw help 里 meal add 的说明不写死参数个数（以后加参数就不用再改）
  const mealHelp = help.命令.find((c) => c.命令 === 'meal add').说明;
  assert.ok(mealHelp.includes('--自检-… 只存不算'));
  // 说明里写着返回里带了回复要用的内容、报错里带怎么改
  for (const s of ['需要问时间', '这一餐', '当日', '回复以前不用再查账本', '报错里带「怎么改」']) {
    assert.ok(mealHelp.includes(s), 'bw help 里 meal add 的说明缺少：「' + s + '」');
  }
  // 写入模块和计算模块的分期注释，以 bw.js 的「期」为准：不再把 suggest、ledger、check-ul 标成第二期
  for (const rel of ['scripts/lib/write.js', 'scripts/lib/compute.js', 'scripts/lib/ledger.js', 'scripts/lib/ul.js']) {
    const src = readSkill(rel);
    for (const name of ['suggestAdd', 'suggestStatus', 'ledgerCmd', 'checkUlCmd']) {
      for (const line of src.split(/\r?\n/)) {
        if (line.includes(name) && line.includes('第二期，首期不调用')) assert.fail(rel + ' 这一行还把 ' + name + ' 标成第二期：' + line.trim());
      }
    }
    assert.strictEqual(/整个属于第二期/.test(src), false, rel + ' 的分期注释过时了');
  }
});

// bw pace（2026-12-09）：建档「节奏」一问的三档问话，只算不写。数由脚本按现有三档规则现算，
// 问话逐字固定；目标体重不低于当前体重时不出三档；不读 data/、不建目录。
test('bw pace：三档问话照固定句式现算，A/B/C 按少吃从小到大；目标体重不低于当前体重时不出三档；不读数据目录', (root) => {
  const dir = path.join(root, 'pace-不存在的目录');
  const base = ['pace', '--data-dir', dir, '--性别', '女', '--身高', '160', '--当前体重', '70', '--活动档', '没有规律运动'];
  // 目标 ≥ 当前：不出三档，由助手问「想维持还是增重」
  const keep = ok([...base, '--目标体重', '70']);
  assert.strictEqual(keep.方向, '维持或增重');
  assert.strictEqual(keep.问话, undefined);
  const gain = ok([...base, '--目标体重', '75']);
  assert.strictEqual(gain.方向, '维持或增重');
  // 目标 < 当前：问话行数跟着现有档位走（合并后剩几档列几行）+ 末行，句式逐字；字母按少吃从小到大；千卡和同一份 computeTargets 对账
  const targets = require(path.join(SKILL_DIR, 'scripts', 'lib', 'targets.js'));
  const calc = targets.loadCalc(SKILL_DIR);
  const checkPace = (sex, height, weight, activity) => {
    const res = ok(['pace', '--data-dir', dir, '--性别', sex, '--身高', String(height), '--当前体重', String(weight), '--活动档', activity, '--目标体重', String(Math.round(weight / 2))]);
    assert.strictEqual(res.方向, '减重');
    assert.strictEqual(res.没有减重空间, false);
    const t = targets.computeTargets({ 性别: sex, 身高: height, 当前体重: weight, 活动档: activity, 目标方向: '减重' }, calc);
    const names = ['正常减重', '加速减重', '极速减重'].filter((n) => t.档位[n]);
    assert.strictEqual(res.问话.length, names.length + 1);
    assert.strictEqual(res.问话[res.问话.length - 1], '之后随时可以改。');
    const kcal = res.问话.slice(0, names.length).map((line) => {
      const m = /^• ([ABC])　每天少吃约 (\d+) 千卡，执行难度(较低|中等|较高)$/.exec(line);
      assert.ok(m, '问话行句式不对：' + line);
      return { 字母: m[1], 千卡: Number(m[2]), 难度: m[3] };
    });
    assert.deepStrictEqual(kcal.map((x) => x.字母), ['A', 'B', 'C'].slice(0, names.length));
    assert.deepStrictEqual(kcal.map((x) => x.难度), ['较低', '中等', '较高'].slice(0, names.length));
    for (let i = 1; i < kcal.length; i++) assert.ok(kcal[i - 1].千卡 < kcal[i].千卡, '千卡应当从小到大：' + JSON.stringify(kcal));
    assert.deepStrictEqual(res.档.map((d) => d.档名), names, '字母 → 档名的对照和 computeTargets 的档位一致');
    names.forEach((n, i) => {
      const b = t.档位[n];
      assert.strictEqual(res.档[i].每天少吃约千卡, Math.round(t.平衡热量 - (b.下沿 + b.上沿) / 2), n + ' 的千卡 = 平衡热量 − 档位中点取整');
      assert.strictEqual(res.问话[i], '• ' + res.档[i].字母 + '　每天少吃约 ' + res.档[i].每天少吃约千卡 + ' 千卡，执行难度' + res.档[i].难度);
    });
    return names.length;
  };
  const 超重档数 = checkPace('女', 160, 70, '没有规律运动');
  const 肥胖档数 = checkPace('男', 175, 90, '没有规律运动'); // BMI 29.4，肥胖组
  assert.ok(超重档数 <= 3 && 超重档数 >= 1 && 肥胖档数 <= 3 && 肥胖档数 >= 1, '两个样本都应当至少一档、至多三档');
  // 只读：数据目录不存在也不报错、不建目录
  assert.strictEqual(fs.existsSync(dir), false);
  // 活动档枚举外的写法拒绝（不重复传 --活动档，重复会先报 duplicate_option）；缺必填参数报 missing_arg
  fail(['pace', '--data-dir', dir, '--性别', '女', '--身高', '160', '--当前体重', '70', '--活动档', '每天跑马拉松', '--目标体重', '60'], 'invalid_arg');
  fail(['pace', '--data-dir', dir, '--性别', '女'], 'missing_arg');
});

// 写入成功后自动重建，助手不再单独运行 view；重建失败不影响记录，另加一句。
// 这里盯的是对话层（入口和三份细则）；脚本那一层见下面「写入后自动重建」那几项。
// 0.3.14 守卫话术迁移：入口只留「自动更新、不单独运行 view」两行；异常分支的细节
// （没更新那句、改名提示、手动兜底、打开面板）搬到 project/面板卡.md，守卫跟着搬过去。
test('入口和细则里写明：健康面板在写入后自动更新，不单独运行 view；没更新时另加的那一句和脚本返回的是同一句', (root) => {
  const skill = readSkill('SKILL.md');
  const panel = readSkill('project/面板卡.md');
  const { NOT_UPDATED_SENTENCE } = require(path.join(SKILL_DIR, 'scripts', 'lib', 'rebuild.js'));
  const sentence = '健康面板这次没更新，下次记录时会自动补上。';
  assert.strictEqual(NOT_UPDATED_SENTENCE, sentence);
  for (const s of [
    '写入成功后健康面板自动更新', '**不单独运行 `view`**', '只作手动兜底', '带 `查看页已更新` 和 `查看页`'
  ]) {
    assert.ok(skill.includes(s), 'SKILL.md 里缺少：「' + s + '」');
  }
  // 从 SKILL.md 搬到面板卡细则的那几条，逐字不变，守卫查新位置
  for (const s of [
    '`回复时加一句`', '请用户按刷新，页面不会自己更新', '运行一次 `view`（手动兜底',
    '`where` 返回的 `查看页` 是 null', '派生/查看页数据.js', '两个文件要放在一起'
  ]) {
    assert.ok(panel.includes(s), 'project/面板卡.md 里缺少：「' + s + '」');
  }
  assert.strictEqual(panel.split(sentence).length, 2, 'project/面板卡.md 里「健康面板这次没更新」那一句应当恰好出现一次');
  for (const s of ['用户想看记录就运行 `view`', '由 `view` 使用', '重新运行 view 命令']) {
    assert.strictEqual(skill.includes(s), false, 'SKILL.md 不应当再写：「' + s + '」');
  }
  // 入口里提到 view 的行，都说清了不用单独运行、它只是手动兜底（0.3.14 起入口只此一处）
  const viewLines = skill.split(/\r?\n/).filter((line) => line.includes('`view`'));
  assert.ok(viewLines.length >= 1, 'SKILL.md 里应当有提到 view 的地方');
  for (const line of viewLines) {
    assert.ok(line.includes('不单独运行 `view`') && line.includes('手动兜底'), 'SKILL.md 提到 view 的一行里要写明「不单独运行」和「手动兜底」：' + line);
  }
  // 三份细则各有一句：健康面板不用管；没更新时回复照常，另加那一句。
  // 0.3.8 起身份卡的建档内容抽到了 project/建档.md（身份卡.md 只留新增 / 换人），这句跟着建档细则走。
  for (const rel of ['project/营养卡.md', 'project/产品卡.md', 'project/建档.md']) {
    const text = readSkill(rel);
    for (const s of ['**健康面板不用管**', '健康面板自动更新，不运行 `view`', '「' + sentence + '」', '`查看页已更新` 是 `false`', '回复照常', '在「提醒」处加一句', '（见 `SKILL.md`「数据」）']) {
      assert.ok(text.includes(s), rel + ' 里缺少：「' + s + '」');
    }
    assert.strictEqual(text.split(sentence).length, 2, rel + ' 里「健康面板这次没更新」那一句应当恰好出现一次');
    // 细则里不再让助手在记完以后另外运行 view
    for (const line of text.split(/\r?\n/)) {
      if (line.includes('`view`')) assert.ok(line.includes('不运行 `view`'), rel + ' 提到 view 的一行要写明不运行：' + line);
    }
    assert.strictEqual(/bw view/.test(text), false, rel + ' 里不应当出现命令写法 bw view');
  }
  // 记一餐只读速查，所以速查里也有这一句，也不出现 bw view
  const quick = readSkill('references/记一餐速查.md');
  for (const s of ['「' + sentence + '」', '`查看页已更新` 是 `false`', '回复照常', '在「提醒」处加一句', '不重试、不运行别的命令']) {
    assert.ok(quick.includes(s), 'references/记一餐速查.md 里缺少：「' + s + '」');
  }
  assert.strictEqual(quick.split(sentence).length, 2, 'references/记一餐速查.md 里「健康面板这次没更新」那一句应当恰好出现一次');
  assert.strictEqual(quick.includes('`view`'), false, 'references/记一餐速查.md 不应当提到 view');
  assert.strictEqual(/bw view/.test(quick), false, 'references/记一餐速查.md 里不应当出现命令写法 bw view');
});

// 不开浏览器：用最小的假 DOM 把外壳里的几个脚本按顺序各跑一遍（数据文件、精灵包、PixelUI、页面补充精灵、页面脚本，和浏览器里一样），
// 读出来的字就是用户在页面上看到的字。
// 传数据目录。withData 传 false 时当作数据文件读不到（丢了或坏了），用来看页头提示的那一句。
// prep：在脚本执行前收到 { make, ids }，往静态占位里塞结构（比如能量条的轨道和填充层，测条宽的几何）。
function renderViewPage(dir, withData, prep) {
  function make(tag) {
    const e = { tag, children: [], className: '', value: '', listeners: {}, _text: '' };
    // PixelUI 的 setBar 会 style.setProperty('--edge', …)；普通赋值（style.width=…）也照常能用
    const style = {};
    style.setProperty = (k, v) => { style[k] = v; };
    e.style = style;
    e.appendChild = (c) => { c._parent = e; e.children.push(c); return c; };
    e.setAttribute = (k, v) => { e[k] = v; };
    e.removeAttribute = (k) => { delete e[k]; };
    // PixelUI 的 setBar 会 toggleAttribute('data-empty', …)（规范包的 setBar 带这个调用）
    e.toggleAttribute = (k, force) => { if (force === false) delete e[k]; else e[k] = ''; };
    e.addEventListener = (k, fn) => { e.listeners[k] = fn; };
    e.replaceWith = (c) => {
      const p = e._parent;
      if (!p) return;
      const i = p.children.indexOf(e);
      if (i >= 0) { c._parent = p; p.children.splice(i, 1, c); }
    };
    // 分段槽重画时先清旧线（barSeg 对每个 .px-bar__mark 调 remove()）
    e.remove = () => {
      const p = e._parent;
      if (!p) return;
      const i = p.children.indexOf(e);
      if (i >= 0) p.children.splice(i, 1);
    };
    // 画精灵用的 canvas 假 2d 环境：页面只往上面摆方块，不读回任何东西
    e.getContext = () => ({ fillRect() {}, fillStyle: '', imageSmoothingEnabled: false, clearRect() {} });
    Object.defineProperty(e, 'lastChild', { get: () => e.children[e.children.length - 1] || null });
    Object.defineProperty(e, 'parentElement', { get: () => e._parent || null });
    Object.defineProperty(e, 'dataset', {
      get: () => {
        const d = {};
        for (const k of Object.keys(e)) {
          if (k.indexOf('data-') === 0) d[k.slice(5).replace(/-(\w)/g, (m, c) => c.toUpperCase())] = e[k];
        }
        return d;
      }
    });
    Object.defineProperty(e, 'textContent', {
      get: () => e._text + e.children.map((c) => c.textContent).join(''),
      set: (v) => { e.children = []; e._text = v === undefined || v === null ? '' : String(v); }
    });
    // 每个元素都带 querySelector / querySelectorAll（浏览器里每个元素都有；分段槽的 barSeg 按选择器清旧线，
    // prep 造的轨道和 querySelector 兜底补的元素都会被遍历到）
    return enrich(e);
  }
  // 一个简单选择器（标签 / .类 / [data-*]，可以组合）在假元素上是否成立。页面里有按结构取子元素的写法
  const matchSel = (e, sel) => {
    const m = /^([a-zA-Z][\w-]*)?((?:\.[\w-]+|\[[^\]]+\])*)?$/.exec(sel);
    if (!m || (!m[1] && !m[2])) return false;
    if (m[1] && e.tag !== m[1]) return false;
    const rest = m[2] || '';
    const re = /\.([\w-]+)|\[([^\]=]+)(?:=([^\]]+))?\]/g;
    let t;
    while ((t = re.exec(rest))) {
      if (t[1]) { if (String(e.className || '').split(/\s+/).indexOf(t[1]) < 0) return false; }
      else if (e[t[2]] === undefined) return false;
    }
    return true;
  };
  const walk = (e, fn) => e.children.forEach((c) => { fn(c); walk(c, fn); });
  function enrich(e) {
    e.querySelectorAll = (sel) => { const out = []; walk(e, (c) => { if (matchSel(c, sel)) out.push(c); }); return out; };
    e.querySelector = (sel) => {
      const found = e.querySelectorAll(sel)[0];
      if (found) return found;
      // 外壳里的静态结构（三条的条、格子里的状态词）假 DOM 没有解析，按选择器补一个空元素，页面照常画
      const tag = /^([a-zA-Z][\w-]*)/.exec(sel);
      const cls = /\.([\w-]+)/.exec(sel);
      const c = make(tag ? tag[1] : 'div');
      if (cls) c.className = cls[1];
      return e.appendChild(c);
    };
    return e;
  }
  const ids = {};
  const document = {
    // PixelUI 在加载时收 global.document，unit() 再找 documentElement 的 --px（假值 2px，比例照常算）
    documentElement: null,
    // 页面脚本动态创建的元素也要能 querySelector（和浏览器一样每个元素都有）；ids 里的静态占位在 getElementById 里包
    getElementById: (id) => ids[id] || (ids[id] = enrich(make('#' + id))),
    createElement: (tag) => enrich(make(tag)),
    createTextNode: (text) => { const n = make('#text'); n.textContent = text; return n; },
    createElementNS: (ns, tag) => enrich(make(tag)),
    // 外壳的静态结构不解析：标签页按钮、图标占位这些都找不到，页面脚本对空数组照常工作
    querySelectorAll: () => []
  };
  document.documentElement = enrich(make('html'));
  // 页面脚本用到 window 的几样：挂 resize、读 #hash、取 --px（假值 2px，比例照常算）；规范包的脚本从 window 上拿 document
  const window = {
    addEventListener: () => {},
    location: { hash: '' },
    getComputedStyle: () => ({ getPropertyValue: () => '2' }),
    document
  };
  const html = fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8');
  // prep 也能拿到 window（往里塞 localStorage 桩之类）；原有用法不受影响
  if (typeof prep === 'function') prep({ make, ids, document, window });
  if (withData !== false) {
    new Function('window', fs.readFileSync(path.join(ud(dir), ...h.VIEW_DATA_REL.split('/')), 'utf8'))(window);
  }
  // 外壳里有普通 <script>（规范包精灵 + 头像包、PixelUI、页面补充精灵 + 卡面、头像存储、页面脚本），按顺序全跑。
  // PixelUI 的 unit() 用裸的 getComputedStyle（浏览器全局），这里作为参数递进去。
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    new Function('window', 'document', 'getComputedStyle', m[1])(window, document, window.getComputedStyle);
  }
  // 页面脚本里用到的几个属性，假元素上要能读写。数据读不到时脚本只写页头就返回了，day 还没有生成
  const collect = (e, pred, out) => { if (pred(e)) out.push(e); e.children.forEach((c) => collect(c, pred, out)); return out; };
  return {
    ids,
    day: ids.day ? ids.day.textContent : '',
    headSub: ids['head-sub'] ? ids['head-sub'].textContent : '',
    foot: ids.foot ? ids.foot.textContent : '',
    findAll: (pred) => (ids.day ? collect(ids.day, pred, []) : [])
  };
}

// 健康面板只写给人看的话。
test('健康面板：不列内部参数名和内部标记；当日账本和三条是同一组数、带「约」、写明含不含产品；记录页三条与今天页同款分段画法', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const D = '2026-12-03';
  const clock = { BWH_NOW: '2026-12-03T21:00:00+08:00' };
  const at = (d, h) => d + 'T' + String(h).padStart(2, '0') + ':00:00+08:00';
  // 用营养卡讨论稿里已经算过的那个人，目标算得出来
  ok([
    'profile', 'set', '--data-dir', dir,
    '--昵称', '课程例', '--性别', '女', '--出生年份', '1990',
    '--身高', '160', '--当前体重', '75', '--腰围', '80',
    '--运动习惯', '有规律运动', '--活动档', '有规律运动', '--目标方向', '减重',
    '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '60', '--期望时间', '示例'
  ], clock);
  ok(mealArgs(dir, '午餐', '测试餐', [900.1, 30.2, 100, 20, 5], ['--发生时间', at(D, 12), '--时间来源', '用户说明']), clock);
  ok(mealArgs(dir, '早餐', '测试餐二', [300, 10, 40, 5, 2], ['--发生时间', at('2026-12-02', 8), '--时间来源', '用户说明']), clock);
  // 记录页的三条只在当天有两次正餐打卡时才画——这天加一顿早餐凑两个正餐，线和约数行才出现
  ok(mealArgs(dir, '早餐', '测试餐三', [300, 10, 40, 5, 2], ['--发生时间', at(D, 8), '--时间来源', '用户说明']), clock);
  const served = ok(servedArgs(dir, '深蓝', at(D, 21)), clock).记录;
  // 记餐自动生成的浅蓝建议（记一餐脚本写入的那条）当作 sug 用：2026-12-18 起每款一天最多一条，人工再写会被 already_mentioned 挡
  const sug = ok(['suggest', 'list', '--data-dir', dir]).记录.find((x) => x.当前状态 === '已建议' && (x.产品建议 || []).some((p) => p.产品 === '浅蓝'));
  assert.ok(sug, '记餐自动生成的浅蓝建议在');
  // 一条取消了的建议：页面上不列状态（2026-12-18 起同款同天只有一条建议，「被替代」只可能来自旧数据）
  ok(['suggest', 'status', '--data-dir', dir, '--id', sug.id, '--新状态', '已取消'], clock);
  // 一份撤销的、一份改过时间的：历史记录表里不显示记录编号
  const undone = ok(servedArgs(dir, '浅蓝', at(D, 13)), clock).记录;
  ok(['correct', '--data-dir', dir, '--id', undone.id, '--撤销', 'true'], clock);
  const old = ok(servedArgs(dir, '浅蓝', at(D, 19)), clock).记录;
  ok(['correct', '--data-dir', dir, '--id', old.id, '--发生时间', at(D, 20), '--时间来源', '用户说明'], clock);
  ok(['day', 'complete', '--data-dir', dir, '--日期', D, '--完整', 'true'], clock);
  // 上面最后一次写入（完整日确认）写完时健康面板已经自动重建，没有另外运行 view
  const { data } = viewData(dir);
  const page = renderViewPage(dir);
  const day = page.day;
  const total = data.账本[D].含产品摄入.全天;
  assert.notStrictEqual(total.能量, data.账本[D].已摄入.合计.能量, '这一天要有产品打卡，含产品的数才和只算食物的数不同');
  // 页面上最多留两位小数：这里的数据带一位小数，照数据比
  const shown = (n) => String(Math.round(total[n] * 100) / 100);

  // 当日账本：写明含已拍卡的产品，每一行带「约」，数和三条用的是同一组
  assert.ok(day.includes('含已拍卡的产品'), '当日账本要写明含产品');
  assert.ok(day.includes('这一天的三条'), '三条块有自己的标题');
  assert.deepStrictEqual(
    page.findAll((e) => e.tag === 'tr' && /^合计 · /.test(e.textContent)).map((e) => e.textContent),
    ['能量', '蛋白', '碳水', '脂肪', '膳食纤维'].map((n) => '合计 · ' + n + '约 ' + Math.round(total[n] * 100) / 100)
  );
  for (const n of ['能量', '蛋白', '膳食纤维']) assert.ok(day.includes(n + ' 约 ' + shown(n)), '三条里的' + n + '要和账本同一个数');
  // 内部标记、内部说法、记录编号、参数名都不显示
  for (const s of ['产品·', '完整：', '未确认', '参数还是占位', '暂未覆盖', '已建议', '被替代', '已取消', '原编号', '产品服用', '饮食', sug.id, undone.id, old.id]) {
    assert.strictEqual(day.includes(s), false, '健康面板不应当显示：「' + s + '」');
  }
  // 记录页不再有「建议」区块——「已经被新的建议取代 / 已经取消」两句说明随之只在摘要里
  assert.strictEqual(day.includes('这条建议已经被新的建议取代'), false, '记录页不再有建议块');
  assert.strictEqual(day.includes('这条建议已经取消'), false, '记录页不再有建议块');
  assert.ok(fs.readFileSync(path.join(ud(dir), '派生', '摘要', D + '.md'), 'utf8').includes('这条建议已经取消'), '摘要里保留那两句说明');
  // 记录页三条与今天页同一画法：分段槽的线数组、状态词、说明；旧画法的「竖线/走到头」图例不再出现
  assert.strictEqual(day.includes('能量条上的竖线是下限'), false, '旧画法的图例没有了');
  const marks = page.findAll((e) => /px-bar__mark/.test(e.className));
  assert.strictEqual(marks.length, 6, '减重目标：能量 3 线 + 蛋白 2 线 + 纤维 1 线');
  assert.strictEqual(marks.filter((m) => /--tgt/.test(m.className)).length, 3, '每条最后一根线是粗线');
  assert.ok(marks.every((m) => m.title !== '下限'), '记录页的线不再带「下限」提示');
  assert.ok(day.includes('能量三条线：底线、减重线、超出线。'), '说明区照今天页显示');

  // 换一天看：那一天没有产品打卡，账本写明不含产品；只有一顿正餐，三条不画
  page.ids.days.children[1].listeners.click();
  assert.strictEqual(page.ids['day-title'].textContent, '12.02 周三');
  assert.ok(page.ids.day.textContent.includes('不含产品'), '账本写明不含产品');
  assert.ok(page.ids.day.textContent.includes('不到两餐，这一天不画三条。'), '一顿正餐的日子不画三条');
  assert.strictEqual(page.findAll((e) => /px-bar__mark/.test(e.className)).length, 0, '换到一餐的日子后没有线了');

  // 模板源文件里也不再有这些内部标记（周对比那一块不在首期页面里，不管）
  const template = readSkill('templates/健康面板.html');
  for (const s of ['产品·', '完整：', '参数还是占位', '暂未覆盖：', '原编号', '被更正为 / 撤销记录']) {
    assert.strictEqual(template.includes(s), false, 'templates/健康面板.html 里不应当再有：「' + s + '」');
  }

  // 目标还定不下来（没有档案）：三条那一块只说一句，不列内部参数名（记完这一餐健康面板已经自动生成）。
  // 两条正餐才走到三条这一块——只记一餐时整块让位给「不到两餐」那句（上面已验）
  const dir2 = path.join(root, '没有档案');
  ok(mealArgs(dir2, '早餐', '测试餐', [300, 10, 40, 5, 2], ['--发生时间', at(D, 8), '--时间来源', '用户说明']));
  ok(mealArgs(dir2, '午餐', '测试餐二', [300, 10, 40, 5, 2], ['--发生时间', at(D, 12), '--时间来源', '用户说明']));
  const page2 = renderViewPage(dir2);
  assert.ok(page2.day.includes('部分目标还没设定，这三条暂时画不出来'));
  for (const s of ['暂未覆盖', '参数还是占位', '活动档', '目标方向']) {
    assert.strictEqual(page2.day.includes(s), false, '目标定不下来时，健康面板不应当显示：「' + s + '」');
  }
});

// ---------- 写入后自动重建 ----------
// 用到的数都是假数。默认数据目录不读不写：都在测试自己的临时目录里。
const VIEW_LIB = require(path.join(SKILL_DIR, 'scripts', 'lib', 'view.js'));
const REBUILD_LIB = require(path.join(SKILL_DIR, 'scripts', 'lib', 'rebuild.js'));
const NOT_UPDATED = '健康面板这次没更新，下次记录时会自动补上。';
const D4 = '2026-12-04';
const D3 = '2026-12-03';

// 目录里名字带 .bwh-tmp 的文件（重建写到一半才会留下）
function tempFiles(dir) {
  const out = [];
  const walk = (cur, rel) => {
    for (const n of fs.readdirSync(cur).sort()) {
      const full = path.join(cur, n);
      if (fs.statSync(full).isDirectory()) walk(full, rel + n + '/');
      else if (n.includes('.bwh-tmp')) out.push(rel + n);
    }
  };
  walk(dir, '');
  return out;
}

// 数据文件（派生/查看页数据.js）的完整路径
function dataFileOf(dir) {
  return path.join(ud(dir), ...h.VIEW_DATA_REL.split('/'));
}

test('写入后自动重建：每一种写入命令成功后，健康面板和派生文件都已经是新的，不用另外运行 view', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  // 数据目录还不存在：第一次写入会建目录，也照样重建。每一步换一个「现在」，用来认出数据文件是刚刚重建的
  const clock = (n) => ({ BWH_NOW: `${D4}T10:${String(n).padStart(2, '0')}:00+08:00` });
  let mealId = null;
  let productId = null;
  let sugId = null;
  // 每一步：写入命令、写完以后查看页数据里应当看到什么。res 是这一次写入的返回
  const steps = [
    { run: () => profileBaseArgs(dir), check: (d) => assert.strictEqual(d.档案.昵称, '测试甲') },
    {
      // 估算按单餐线以上的假数：这条测的是自动重建，不让这餐真触发单餐建议
      run: () => mealArgs(dir, '午餐', '自动重建测试餐', [3, 30, 1, 1, 9], ['--发生时间', D4 + 'T12:00:00+08:00', '--时间来源', '用户说明']),
      save: (res) => { mealId = res.记录.id; },
      check: (d) => { assert.deepStrictEqual(d.日期列表, [D4]); assert.strictEqual(d.账本[D4].已摄入.各餐[0].识别, '自动重建测试餐'); }
    },
    {
      run: () => servedArgs(dir, '深蓝', D4 + 'T15:00:00+08:00'),
      save: (res) => { productId = res.记录.id; },
      check: (d) => assert.deepStrictEqual(d.产品服用[D4].map((x) => x.产品), ['深蓝'])
    },
    { run: () => ['day', 'complete', '--data-dir', dir, '--日期', D4, '--完整', 'true'], check: (d) => assert.strictEqual(d.账本[D4].完整, true) },
    {
      run: () => ['correct', '--data-dir', dir, '--id', mealId, '--识别', '改后的测试餐'],
      check: (d) => { assert.strictEqual(d.账本[D4].已摄入.各餐[0].识别, '改后的测试餐'); assert.deepStrictEqual(d.已更正[D4].map((x) => x.id), [mealId]); }
    },
    {
      run: () => ['correct', '--data-dir', dir, '--id', productId, '--撤销', 'true'],
      check: (d) => { assert.deepStrictEqual(d.产品服用[D4], []); assert.deepStrictEqual(d.已撤销[D4].map((x) => x.id), [productId]); assert.deepStrictEqual(d.账本[D4].产品.已服用, { 深蓝: 0, 浅蓝: 0 }); }
    },
    { run: () => ['profile', 'set', '--data-dir', dir, '--当前体重', '6', '--变更说明', '测试改档案'], check: (d, res) => assert.strictEqual(d.档案.档案记录, res.记录.id) },
    {
      run: () => ['suggest', 'add', '--data-dir', dir, '--归属日期', D4, '--范围', '单餐', '--依据', '测试建议', '--产品建议', '浅蓝:1', '--食物建议', '测试食物建议'],
      save: (res) => { sugId = res.记录.id; },
      // 「建议」不再进查看页数据（记录页删了「建议」块），摘要仍带
      check: (d) => { assert.strictEqual(d.建议, undefined, '建议不再进查看页数据'); assert.ok(fs.readFileSync(path.join(ud(dir), '派生', '摘要', D4 + '.md'), 'utf8').includes('依据：测试建议'), '摘要仍带建议'); }
    },
    { run: () => ['suggest', 'status', '--data-dir', dir, '--id', sugId, '--新状态', '已取消'], check: () => assert.ok(fs.readFileSync(path.join(ud(dir), '派生', '摘要', D4 + '.md'), 'utf8').includes('这条建议已经取消。'), '摘要带取消说明') },
    { run: () => ['supplement', 'add', '--data-dir', dir, '--名称', '测试钙片', '--成分', '钙:2:份', '--每日用量', '1', '--用量单位', '粒', '--开始日期', D4, '--来源', '自购'], check: (d) => assert.deepStrictEqual(d.日期列表, [D4]) },
    { run: () => ['exercise', 'add', '--data-dir', dir, '--记录', '有氧|快走|30|中'], check: (d) => assert.ok(d.运动 && d.运动.有运动, '运动进查看页数据') },
    { run: () => ['exercise', 'hold', '--data-dir', dir], check: (d, res) => assert.ok(Array.isArray(res.回复稿) && res.回复稿.length > 0, '活动档先不变返回回复稿') }
  ];
  steps.forEach((step, i) => {
    const res = ok(step.run(), clock(i));
    if (step.save) step.save(res);
    assert.strictEqual(res.查看页已更新, true, `第 ${i + 1} 步写入成功，健康面板应当已更新: ${JSON.stringify(res).slice(0, 200)}`);
    assert.strictEqual(res.查看页, path.join(dir, '健康面板.html'));
    assert.strictEqual(res.回复时加一句, undefined, '健康面板更新了，就不带那句话');
    const { data } = viewData(dir);
    // 「计算基准时间」是所有记录里最晚的记录时间，也就是这一次写入的时刻：数据文件是刚刚重建的，不是上一次留下的
    assert.strictEqual(data.计算基准时间, clock(i).BWH_NOW, `第 ${i + 1} 步写完，数据文件应当是刚重建的`);
    step.check(data, res);
    // 派生的当日账本文件和页面里用的是同一份（第一步只建档，还没有哪一天有账本）
    if (data.日期列表.includes(D4)) {
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(ud(dir), '派生', '账本', D4 + '.json'), 'utf8')), data.账本[D4]);
    }
  });
  assert.ok(fs.readFileSync(path.join(ud(dir), '派生', '摘要', D4 + '.md'), 'utf8').includes('改后的测试餐'), '摘要也重建了');
  assert.deepStrictEqual(tempFiles(dir), [], '重建不留临时文件');
  ok(['validate', '--data-dir', dir]);

  // 写入时自动重建的结果，和手动兜底 view 的结果逐字一致：先删掉再生成也一样
  const snapDerived = readTree(path.join(ud(dir), '派生'));
  const snapHtml = fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8');
  assert.ok(Object.keys(snapDerived).includes('查看页数据.js'), '数据文件在 派生/ 里');
  h.rmStable(path.join(ud(dir), '派生'));
  h.rmStable(path.join(dir, '健康面板.html'));
  const viewRes = ok(['view', '--data-dir', dir], { BWH_NOW: '2026-12-05T09:00:00+08:00' });
  assert.strictEqual(viewRes.查看页, path.join(dir, '健康面板.html'));
  assert.strictEqual(viewRes.查看页数据, dataFileOf(dir));
  assert.deepStrictEqual(readTree(path.join(ud(dir), '派生')), snapDerived, 'view 重建的 派生/ 应当和写入时自动重建的逐字一致');
  assert.strictEqual(fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8'), snapHtml, 'view 重建的健康面板外壳应当和自动重建的逐字一致');
  // view 和 init 不带「查看页已更新」这两个字段（它们不是记东西的命令）
  assert.strictEqual(viewRes.查看页已更新, undefined);
  assert.strictEqual(ok(['init', '--data-dir', dir]).查看页已更新, undefined);
  // where 报出健康面板在哪
  assert.strictEqual(ok(['where', '--data-dir', dir]).查看页, path.join(dir, '健康面板.html'));

  // 「所有写数据的命令都自动重建」：help 里权限为「写」的命令，除了 init、view、onboard（onboard 自己在写入路径里重建，
  // 且缺项时不写不能盲目重建），就是上面走过的这几种。以后新增写命令时，要在这里和上表各加一行
  const help = ok(['help']);
  const writers = help.命令.filter((c) => c.权限 === '写').map((c) => c.命令).sort();
  assert.deepStrictEqual(writers, ['correct', 'day complete', 'exercise add', 'exercise hold', 'init', 'know show', 'know undo', 'meal add', 'onboard', 'plan add', 'product add', 'profile set', 'suggest add', 'suggest status', 'supplement add', 'user delete', 'user new', 'view', 'weight add']);
  assert.ok(help.命令.find((c) => c.命令 === 'view').说明.includes('手动兜底'), 'view 的说明写着它只作手动兜底');
  assert.ok(help.说明.includes('查看页已更新') && help.说明.includes('回复时加一句'), 'help 的说明里写着自动重建和那两个字段');
});

// 改名（2026-12-09）：老版本生成的外壳叫 查看记录.html。重建成功后删掉它，返回里带「改名提示」；只提示一次。
test('改名：目录里留着老外壳 查看记录.html 时，下一次写入把它删掉、换成 健康面板.html，返回里带「改名提示」；第二次写入不再带；手动 view 也删', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  ok(['init', '--data-dir', dir]); // 先建根目录布局
  // 多用户：首次写入命令会先自动建用户（user new 自己重建一次外壳）。先跑过这一步，
  // 否则它会把老外壳悄悄删掉、把一次性的「改名提示」用掉
  ok(profileBaseArgs(dir));
  const legacy = path.join(dir, '查看记录.html');
  fs.writeFileSync(legacy, '<!doctype html><html><body>老版本生成的页面</body></html>', 'utf8');
  const { RENAMED_SENTENCE } = REBUILD_LIB;
  assert.strictEqual(RENAMED_SENTENCE, '查看记录.html 已改名为健康面板.html。');
  const res = ok(['profile', 'set', '--data-dir', dir, '--当前体重', '6', '--变更说明', '改名这一轮', '--昵称', '测试甲'], { BWH_NOW: '2026-12-04T10:02:00+08:00' });
  assert.strictEqual(res.查看页已更新, true);
  assert.strictEqual(res.改名提示, RENAMED_SENTENCE);
  assert.strictEqual(fs.existsSync(legacy), false, '老外壳应当删掉');
  assert.strictEqual(fs.existsSync(path.join(dir, '健康面板.html')), true);
  assert.strictEqual(res.查看页, path.join(dir, '健康面板.html'));
  // 第二次写入：老外壳已经不在，不再带改名提示
  const res2 = ok(['profile', 'set', '--data-dir', dir, '--当前体重', '6', '--变更说明', '再写一次'], { BWH_NOW: '2026-12-04T10:05:00+08:00' });
  assert.strictEqual(res2.查看页已更新, true);
  assert.strictEqual(res2.改名提示, undefined);
  assert.strictEqual(ok(['where', '--data-dir', dir]).查看页, path.join(dir, '健康面板.html'));
  // 手动 view 走同一段代码：把老外壳再放回去，view 一样删掉并提示
  fs.writeFileSync(legacy, '<!doctype html><html><body>老版本生成的页面</body></html>', 'utf8');
  const viewRes = ok(['view', '--data-dir', dir]);
  assert.strictEqual(viewRes.改名提示, RENAMED_SENTENCE);
  assert.strictEqual(fs.existsSync(legacy), false);
});

test('改名：老外壳的名字被一个目录占着（不是文件）时不动它、不带「改名提示」，重建照常成功', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  ok(['init', '--data-dir', dir]);
  fs.mkdirSync(path.join(dir, '查看记录.html'), { recursive: true });
  const res = ok(profileBaseArgs(dir));
  assert.strictEqual(res.查看页已更新, true);
  assert.strictEqual(res.改名提示, undefined);
  assert.strictEqual(fs.statSync(path.join(dir, '查看记录.html')).isDirectory(), true);
  assert.strictEqual(fs.existsSync(path.join(dir, '健康面板.html')), true);
});

test('写入后自动重建：补发昨天的一餐，昨天的账本和健康面板是对的，今天的不受影响', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const now = { BWH_NOW: NOW };
  ok(profileBaseArgs(dir), now);
  const meal = (d, slot, name, nums, hhmm, env) => ok(mealArgs(dir, slot, name, nums, ['--发生时间', `${d}T${hhmm}:00+08:00`, '--时间来源', '用户说明']), env || now);
  meal(D4, '午餐', '今天的午餐', [3, 1, 1, 1, 1], '12:00');
  ok(servedArgs(dir, '深蓝', D4 + 'T09:00:00+08:00'), now);
  ok(['day', 'complete', '--data-dir', dir, '--日期', D4, '--完整', 'true'], now);
  const before = viewData(dir).data;
  assert.deepStrictEqual(before.日期列表, [D4]);
  assert.strictEqual(fs.existsSync(path.join(ud(dir), '派生', '账本', D3 + '.json')), false, '昨天还没有账本文件');

  // 补发昨天的一餐
  const back = meal(D3, '晚餐', '昨天补记的晚餐', [2, 1, 1, 1, 2], '19:00');
  assert.strictEqual(back.查看页已更新, true);
  assert.strictEqual(back.归属日期, D3);
  const after = viewData(dir).data;
  assert.deepStrictEqual(after.日期列表, [D3, D4]);
  assert.deepStrictEqual(after.账本[D3].已摄入.各餐.map((m) => [m.餐次, m.识别]), [['晚餐', '昨天补记的晚餐']]);
  assert.strictEqual(after.账本[D3].完整, null, '昨天没有确认过记全');
  // 今天：各餐、产品、完整确认、目标都和补记以前一样（只有「计算基准时间」跟着变，两次是同一秒，连它也没变）
  assert.deepStrictEqual(after.账本[D4], before.账本[D4], '补记昨天不影响今天的账本');
  assert.deepStrictEqual(after.产品服用[D4], before.产品服用[D4]);
  // 两天都和 ledger 命令算出来的一样，派生文件也在
  for (const d of [D3, D4]) {
    assert.deepStrictEqual(after.账本[d], noUser(ok(['ledger', '--data-dir', dir, '--日期', d], now)), d);
    assert.ok(fs.existsSync(path.join(ud(dir), '派生', '摘要', d + '.md')), d + ' 的摘要');
  }
  // 换一个「现在」再补记一次别的：今天的账本除了「计算基准时间」仍然不变
  const later = { BWH_NOW: '2026-12-04T11:00:00+08:00' };
  meal(D3, '早餐', '昨天补记的早餐', [1, 1, 1, 1, 1], '08:00', later);
  const again = viewData(dir).data;
  assert.strictEqual(again.账本[D4].计算基准时间, later.BWH_NOW);
  assert.deepStrictEqual({ ...again.账本[D4], 计算基准时间: null }, { ...before.账本[D4], 计算基准时间: null });
  assert.deepStrictEqual(again.账本[D3].已摄入.各餐.map((m) => m.识别), ['昨天补记的早餐', '昨天补记的晚餐']);
  ok(['validate', '--data-dir', dir], later);
});

test('写入后自动重建：把一条记录从今天改到昨天，两天的账本和健康面板都对；改回来也对', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const now = { BWH_NOW: NOW };
  ok(profileBaseArgs(dir), now);
  const at = (d, hhmm) => `${d}T${hhmm}:00+08:00`;
  const todayMeal = ok(mealArgs(dir, '午餐', '要挪走的午餐', [3, 1, 1, 1, 1], ['--发生时间', at(D4, '12:00'), '--时间来源', '用户说明']), now).记录;
  ok(mealArgs(dir, '早餐', '昨天原本的早餐', [1, 1, 1, 1, 1], ['--发生时间', at(D3, '08:00'), '--时间来源', '用户说明']), now);
  ok(servedArgs(dir, '浅蓝', at(D4, '16:00')), now);
  const names = (d) => viewData(dir).data.账本[d].已摄入.各餐.map((m) => m.识别);
  assert.deepStrictEqual(names(D4), ['要挪走的午餐']);
  assert.deepStrictEqual(names(D3), ['昨天原本的早餐']);

  // 今天这一餐改到昨天晚上
  const moved = ok(['correct', '--data-dir', dir, '--id', todayMeal.id, '--发生时间', at(D3, '19:00'), '--时间来源', '用户说明', '--餐次', '晚餐'], now);
  assert.strictEqual(moved.查看页已更新, true);
  assert.strictEqual(moved.归属日期, D3);
  let data = viewData(dir).data;
  assert.deepStrictEqual(data.账本[D3].已摄入.各餐.map((m) => [m.餐次, m.识别]), [['早餐', '昨天原本的早餐'], ['晚餐', '要挪走的午餐']]);
  assert.strictEqual(data.账本[D4].已摄入.餐数, 0);
  assert.deepStrictEqual(data.账本[D4].产品.已服用, { 深蓝: 0, 浅蓝: 1 }, '今天的产品打卡不受影响');
  for (const d of [D3, D4]) assert.deepStrictEqual(data.账本[d], noUser(ok(['ledger', '--data-dir', dir, '--日期', d], now)), d);
  // 原来那条列在今天的历史记录里
  assert.deepStrictEqual(data.已更正[D4].map((x) => [x.id, x.被更正为]), [[todayMeal.id, moved.记录.id]]);
  assert.deepStrictEqual(data.已更正[D3], []);
  // 页面默认打开最后一天（今天）：没有饮食记录，产品打卡还在，历史记录里有原来那条
  const page = renderViewPage(dir);
  assert.strictEqual(page.ids['day-title'].textContent, '12.04 今天');
  assert.ok(page.day.includes('这一天没有饮食记录'));
  assert.ok(page.day.includes('浅蓝 1 份'));
  assert.ok(page.day.includes('要挪走的午餐'), '原来那条列在今天的历史记录里');
  page.ids.days.children.find((b) => b.textContent === '12.03 周四').listeners.click();
  assert.strictEqual(page.ids['day-title'].textContent, '12.03 周四');
  assert.ok(page.ids.day.textContent.includes('昨天原本的早餐') && page.ids.day.textContent.includes('要挪走的午餐'), '昨天看得到两餐');

  // 再改回今天中午：又反过来了，两天的历史记录各有一条
  const back = ok(['correct', '--data-dir', dir, '--id', moved.记录.id, '--发生时间', at(D4, '12:00'), '--时间来源', '用户说明', '--餐次', '午餐'], now);
  assert.strictEqual(back.查看页已更新, true);
  data = viewData(dir).data;
  assert.deepStrictEqual(names(D3), ['昨天原本的早餐']);
  assert.deepStrictEqual(names(D4), ['要挪走的午餐']);
  assert.deepStrictEqual(data.已更正[D4].map((x) => x.id), [todayMeal.id]);
  assert.deepStrictEqual(data.已更正[D3].map((x) => x.id), [moved.记录.id]);
  for (const d of [D3, D4]) assert.deepStrictEqual(data.账本[d], noUser(ok(['ledger', '--data-dir', dir, '--日期', d], now)), d);
  ok(['validate', '--data-dir', dir], now);
});

test('写入后自动重建：改档案（体重）以后，改之前的日子目标不变，改的那天及以后按新档案', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  // 营养卡讨论稿里算过的那一份（女、160、有规律运动、减重；假数），目标算得出来。第二份只改体重
  const profileArgs = (weight, note) => ['profile', 'set', '--data-dir', dir,
    '--昵称', '课程例', '--性别', '女', '--出生年份', '1990',
    '--身高', '160', '--当前体重', weight, '--腰围', '80',
    '--运动习惯', '有规律运动', '--活动档', '有规律运动', '--目标方向', '减重',
    '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '60', '--期望时间', '示例', '--变更说明', note];
  const mealAt = (d, name, clock) => ok(mealArgs(dir, '午餐', name, [3, 1, 1, 1, 1], ['--发生时间', d + 'T12:00:00+08:00', '--时间来源', '用户说明']), clock).记录;
  const DAYS = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'];

  // 12-01 建档（体重 75）。补记一餐 11-30 的（建档以前的日子）
  const p1 = ok(profileArgs('75', '建档'), { BWH_NOW: '2026-12-01T09:00:00+08:00' }).记录;
  mealAt('2026-11-30', '建档以前的一餐', { BWH_NOW: '2026-12-01T09:05:00+08:00' });
  mealAt('2026-12-01', '一号的午餐', { BWH_NOW: '2026-12-01T12:05:00+08:00' });
  mealAt('2026-12-02', '二号的午餐', { BWH_NOW: '2026-12-02T12:05:00+08:00' });
  const before = viewData(dir).data;
  for (const d of DAYS.slice(0, 3)) {
    assert.strictEqual(before.账本[d].档案记录, p1.id, d);
    assert.strictEqual(before.账本[d].能量槽.可用, true, d + ' 的目标算得出来');
  }
  assert.strictEqual(typeof before.账本['2026-12-02'].能量槽.平衡热量, 'number');

  // 12-02 下午改档案：体重 70
  const changed = ok(profileArgs('70', '第二次称'), { BWH_NOW: '2026-12-02T18:00:00+08:00' });
  assert.strictEqual(changed.查看页已更新, true);
  assert.strictEqual(changed.继承自, p1.id);
  const p2 = changed.记录;
  const after = viewData(dir).data;
  // 改之前的日子：用的还是旧档案，能量槽一个数都没变
  for (const d of ['2026-11-30', '2026-12-01']) {
    assert.strictEqual(after.账本[d].档案记录, p1.id, d + ' 在改档案以前');
    assert.deepStrictEqual(after.账本[d].能量槽, before.账本[d].能量槽, d + ' 在改档案以前，目标不应当变');
  }
  // 改的那天：按新档案
  assert.strictEqual(after.账本['2026-12-02'].档案记录, p2.id, '改档案的那一天按新档案');
  assert.strictEqual(after.账本['2026-12-02'].能量槽.可用, true);
  assert.notDeepStrictEqual(after.账本['2026-12-02'].能量槽, before.账本['2026-12-02'].能量槽, '改了体重，这一天的能量槽跟着变');
  // 改之后的日子：也是新档案
  mealAt('2026-12-03', '三号的午餐', { BWH_NOW: '2026-12-03T12:05:00+08:00' });
  const final = viewData(dir).data;
  assert.strictEqual(final.账本['2026-12-03'].档案记录, p2.id);
  assert.deepStrictEqual(final.账本['2026-12-03'].能量槽, after.账本['2026-12-02'].能量槽, '同一份档案，两天的能量槽相同');
  assert.deepStrictEqual(final.账本['2026-12-01'].能量槽, before.账本['2026-12-01'].能量槽, '再记一餐，改之前的日子的目标还是不变');
  // 每一天都和 ledger 命令算的一样；目标.json 和页头用的是当前档案
  for (const d of DAYS) assert.deepStrictEqual(final.账本[d], noUser(ok(['ledger', '--data-dir', dir, '--日期', d])), d);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(ud(dir), '派生', '目标.json'), 'utf8')).档案记录, p2.id, '派生/目标.json 用当前档案');
  assert.strictEqual(final.档案.档案记录, p2.id, '页头用当前档案');
  assert.strictEqual(ok(['profile', 'get', '--data-dir', dir]).档案.id, p2.id);
  ok(['validate', '--data-dir', dir]);
});

test('同一秒两次改档案：取后写的那一条，重复跑结果不变；当前档案和某一天的档案是同一个排法', (root) => {
  // 编号里带随机数。多跑几遍，每一遍当前档案都应当是后写的那一条
  for (let i = 0; i < 4; i++) {
    const dir = path.join(root, '第' + i + '遍');
    const now = { BWH_NOW: NOW };
    const first = ok(profileBaseArgs(dir), now).记录;
    const second = ok(['profile', 'set', '--data-dir', dir, '--当前体重', '6', '--昵称', '后写的'], now).记录;
    assert.strictEqual(first.记录时间, second.记录时间, '两条档案是同一秒写的');
    assert.strictEqual(first.id === second.id, false);
    const got = ok(['profile', 'get', '--data-dir', dir], now);
    assert.strictEqual(got.档案.id, second.id, '当前档案是后写的那一条');
    assert.strictEqual(got.档案.昵称, '后写的');
    assert.strictEqual(got.档案.当前体重, 6);
    assert.strictEqual(got.历史条数, 2);
    const hist = ok(['profile', 'get', '--data-dir', dir, '--历史'], now).历史;
    assert.deepStrictEqual(hist.map((x) => x.id), [first.id, second.id], '历史按文件里的先后');
    for (const x of [got.档案, ...hist]) {
      assert.strictEqual('_file' in x, false, '输出里不带内部字段 _file');
      assert.strictEqual('_line' in x, false, '输出里不带内部字段 _line');
    }
    // 当前档案（目标.json、页头）和这一天账本用的档案，都是后写的那一条
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(ud(dir), '派生', '目标.json'), 'utf8')).档案记录, second.id);
    assert.strictEqual(viewData(dir).data.档案.档案记录, second.id);
    assert.strictEqual(ok(['ledger', '--data-dir', dir], now).档案记录, second.id);
  }

  // 排先后只看记录时间和文件里的行号，不看发生时间：记录时间早、发生时间晚的那一条不算当前
  const dir2 = path.join(root, '记录时间早');
  const first = ok(profileBaseArgs(dir2), { BWH_NOW: '2026-12-03T09:00:00+08:00' }).记录;
  const earlier = ok(['profile', 'set', '--data-dir', dir2, '--发生时间', '2026-12-03T20:00:00+08:00', '--当前体重', '6'], { BWH_NOW: '2026-12-02T09:00:00+08:00' }).记录;
  assert.strictEqual(earlier.记录时间 < first.记录时间, true);
  assert.strictEqual(earlier.发生时间 > first.发生时间, true);
  const got = ok(['profile', 'get', '--data-dir', dir2, '--历史'], { BWH_NOW: NOW });
  assert.strictEqual(got.档案.id, first.id, '发生时间晚、但记录时间早的那一条不算当前');
  assert.deepStrictEqual(got.历史.map((x) => x.id), [earlier.id, first.id]);
  // 从哪天起有效也按记录时间：12-02 用记录时间早的那一条，12-03 起用后一条
  const at = { BWH_NOW: NOW };
  assert.strictEqual(ok(['ledger', '--data-dir', dir2, '--日期', '2026-12-02'], at).档案记录, earlier.id);
  assert.strictEqual(ok(['ledger', '--data-dir', dir2, '--日期', '2026-12-03'], at).档案记录, first.id);
  assert.strictEqual(ok(['ledger', '--data-dir', dir2, '--日期', '2026-12-04'], at).档案记录, first.id);

  // 更正早期的档案快照：更正记录占原来那一条的位置，不会盖掉后来写的（第 ④ 条的规则不变）
  const dir3 = path.join(root, '更正旧快照');
  const a1 = ok(profileBaseArgs(dir3), { BWH_NOW: '2026-12-01T09:00:00+08:00' }).记录;
  const a2 = ok(['profile', 'set', '--data-dir', dir3, '--当前体重', '6'], { BWH_NOW: '2026-12-03T09:00:00+08:00' }).记录;
  const fixed = ok(['correct', '--data-dir', dir3, '--id', a1.id, '--腰围', '5'], { BWH_NOW: '2026-12-04T09:00:00+08:00' });
  assert.strictEqual(fixed.查看页已更新, true);
  const hist3 = ok(['profile', 'get', '--data-dir', dir3, '--历史'], { BWH_NOW: NOW });
  assert.deepStrictEqual(hist3.历史.map((x) => x.id), [fixed.记录.id, a2.id], '更正记录排在原来那一条的位置');
  assert.strictEqual(hist3.档案.id, a2.id, '当前档案仍是后来写的那一条');
  assert.strictEqual(hist3.档案.腰围, 4, '当前档案没有被更正过的腰围盖掉');
  assert.strictEqual(hist3.历史[0].腰围, 5);
  // 更正的是 12-01 那一条：12-01、12-02 的账本用更正后的，12-03 起还是后来那一条
  assert.strictEqual(ok(['ledger', '--data-dir', dir3, '--日期', '2026-12-01'], at).档案记录, fixed.记录.id);
  assert.strictEqual(ok(['ledger', '--data-dir', dir3, '--日期', '2026-12-02'], at).档案记录, fixed.记录.id);
  assert.strictEqual(ok(['ledger', '--data-dir', dir3, '--日期', '2026-12-03'], at).档案记录, a2.id);
  ok(['validate', '--data-dir', dir3], at);
});

test('写入后自动重建：重建失败不影响记录——返回「健康面板未更新」的标记和那句话，下一次写入自动补上；不留临时文件', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const now = { BWH_NOW: NOW };
  const meal = (slot, name, hhmm) => ok(mealArgs(dir, slot, name, [3, 1, 1, 1, 1], ['--发生时间', D4 + 'T' + hhmm + ':00+08:00', '--时间来源', '用户说明']), now);
  ok(['init', '--data-dir', dir]);
  ok(['user', 'new', '--data-dir', dir, '--昵称', '测试人']);
  ok(profileBaseArgs(dir), now); // 引导 + 建档：健康面板已经正常生成

  // (a) 数据文件的位置被一个目录占着（当作被占用、目录只读）：写入照常成功，重建失败
  const dataFile = dataFileOf(dir);
  const htmlBeforeBlock = fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8');
  fs.unlinkSync(dataFile);
  fs.mkdirSync(dataFile);
  const m0 = meal('早餐', '占位的一餐', '08:00');
  assert.strictEqual(m0.查看页已更新, false, '重建失败时标记是 false');
  assert.strictEqual(m0.回复时加一句, NOT_UPDATED);
  assert.ok(typeof m0.查看页未更新原因 === 'string' && m0.查看页未更新原因.includes('查看页数据.js'), '原因里说得出哪个文件写不进：' + m0.查看页未更新原因);
  assert.strictEqual(m0.查看页, path.join(dir, '健康面板.html'), '已有的健康面板还在（外壳最后一个写，这一轮没换成新数据）');
  assert.strictEqual(fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8'), htmlBeforeBlock, '健康面板内容还是上一次完好的');
  // 记录已经写入，数据完好
  assert.strictEqual(ok(['profile', 'get', '--data-dir', dir], now).档案.昵称, '测试甲');
  assert.deepStrictEqual(tempFiles(dir), [], '失败时不留临时文件');
  ok(['validate', '--data-dir', dir]);

  // (b) 障碍拿掉，下一次写入：自动补上，记录都在
  fs.rmdirSync(dataFile);
  const m1 = meal('午餐', '补上的一餐', '12:00');
  assert.strictEqual(m1.查看页已更新, true);
  assert.strictEqual(m1.回复时加一句, undefined);
  assert.strictEqual(m1.查看页, path.join(dir, '健康面板.html'));
  let data = viewData(dir).data;
  assert.strictEqual(data.档案.昵称, '测试甲');
  assert.deepStrictEqual(data.账本[D4].已摄入.各餐.map((x) => x.识别), ['占位的一餐', '补上的一餐']);
  assert.deepStrictEqual(tempFiles(dir), []);

  // (c) 已有健康面板时重建在半路失败（目标.json 的位置被占）：健康面板还是上一次的完整数据，记录照常写入
  const goalFile = path.join(ud(dir), '派生', '目标.json');
  const goodJs = fs.readFileSync(dataFile, 'utf8');
  const goodHtml = fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8');
  fs.unlinkSync(goalFile);
  fs.mkdirSync(goalFile);
  const m2 = meal('晚餐', '重建失败时记的晚餐', '18:00');
  assert.strictEqual(m2.查看页已更新, false);
  assert.strictEqual(m2.回复时加一句, NOT_UPDATED);
  assert.strictEqual(m2.查看页, path.join(dir, '健康面板.html'), '健康面板还在');
  assert.ok(m2.查看页未更新原因.includes('目标.json'), m2.查看页未更新原因);
  assert.strictEqual(m2.记录.识别, '重建失败时记的晚餐', '记录照常写入');
  assert.strictEqual(ok(['list', '--data-dir', dir, '--类型', '饮食'], now).条数, 3, '占位、补上、重建失败时记的晚餐，三条都在');
  assert.strictEqual(fs.readFileSync(dataFile, 'utf8'), goodJs, '数据文件没动：不会读到写了一半的文件');
  assert.strictEqual(fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8'), goodHtml);
  assert.ok(renderViewPage(dir).day.includes('补上的一餐') && !renderViewPage(dir).day.includes('重建失败时记的晚餐'), '页面还是上一次的完整数据');
  assert.deepStrictEqual(tempFiles(dir), []);
  ok(['validate', '--data-dir', dir]);

  // (d) 数据文件自己写不成（位置被占）：外壳和数据文件都不动
  fs.rmdirSync(goalFile);
  fs.unlinkSync(dataFile);
  fs.mkdirSync(dataFile);
  const m3 = meal('早餐', '又一次失败时记的早餐', '07:00');
  assert.strictEqual(m3.查看页已更新, false);
  assert.strictEqual(m3.回复时加一句, NOT_UPDATED);
  assert.strictEqual(m3.查看页, path.join(dir, '健康面板.html'));
  assert.strictEqual(fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8'), goodHtml, '外壳不换：换了就成了打不开的页面');
  assert.strictEqual(ok(['list', '--data-dir', dir, '--类型', '饮食'], now).条数, 4);
  assert.deepStrictEqual(tempFiles(dir), []);

  // (e) 同样的情况下手动兜底 view：报 view_rebuild_failed，说得出原因，数据文件不动
  const rawBefore = readTree(path.join(ud(dir), 'data'));
  const err = fail(['view', '--data-dir', dir], 'view_rebuild_failed', now);
  assert.ok(err.message.includes('健康面板没有重新生成') && err.message.includes('查看页数据.js'), err.message);
  assert.deepStrictEqual(readTree(path.join(ud(dir), 'data')), rawBefore, 'view 失败不碰 data/');
  assert.strictEqual(fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8'), goodHtml);

  // (f) 障碍拿掉，下一次写入全部补上：四条记录都在，和手动 view 的结果逐字一致
  fs.rmdirSync(dataFile);
  const m4 = meal('加餐', '障碍拿掉以后记的加餐', '16:00');
  assert.strictEqual(m4.查看页已更新, true);
  assert.strictEqual(m4.回复时加一句, undefined);
  data = viewData(dir).data;
  assert.deepStrictEqual(data.账本[D4].已摄入.各餐.map((x) => x.识别), ['又一次失败时记的早餐', '占位的一餐', '补上的一餐', '障碍拿掉以后记的加餐', '重建失败时记的晚餐']);
  const snapDerived = readTree(path.join(ud(dir), '派生'));
  const snapHtml = fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8');
  ok(['validate', '--data-dir', dir], now);
  h.rmStable(path.join(ud(dir), '派生'));
  ok(['view', '--data-dir', dir], now);
  assert.deepStrictEqual(readTree(path.join(ud(dir), '派生')), snapDerived, '补上的结果和手动 view 逐字一致');
  assert.strictEqual(fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8'), snapHtml);

  // (g) 上次写到一半留下的临时文件，下次重建时清掉；刚放下的不碰（可能是另一个进程正在写）
  const stale = path.join(ud(dir), '派生', '目标.json.bwh-tmp-9999-1');
  fs.writeFileSync(stale, 'half', 'utf8');
  const old = new Date(Date.now() - 60 * 1000);
  fs.utimesSync(stale, old, old);
  const fresh = path.join(ud(dir), '派生', '账本', D4 + '.json.bwh-tmp-9999-2');
  fs.writeFileSync(fresh, 'half', 'utf8');
  meal('加餐', '清临时文件时记的加餐', '20:00');
  assert.strictEqual(fs.existsSync(stale), false, '放了一会儿的临时文件被清掉');
  assert.strictEqual(fs.existsSync(fresh), true, '刚留下的临时文件不碰');
  fs.unlinkSync(fresh);
});

test('写入后自动重建：派生文件、查看页数据、外壳被删掉或改坏以后，下一次写入就原样恢复，和手动 view 逐字一致', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const now = { BWH_NOW: NOW };
  ok(profileBaseArgs(dir), now);
  const meal = (slot, name, hhmm) => ok(mealArgs(dir, slot, name, [3, 1, 1, 1, 1], ['--发生时间', D4 + 'T' + hhmm + ':00+08:00', '--时间来源', '用户说明']), now);
  meal('午餐', '第一餐', '12:00');
  // 改坏：数据文件只剩半截；外壳换成老写法（数据嵌在页面里）的页面；账本文件清空；摘要删掉；再放一个多余的旧文件
  fs.writeFileSync(dataFileOf(dir), 'window.BWH_VIEW_DATA = {"日期列表":["坏');
  fs.writeFileSync(path.join(dir, '健康面板.html'), '<!doctype html><html><body>老写法的页面</body></html>');
  fs.writeFileSync(path.join(ud(dir), '派生', '账本', D4 + '.json'), '');
  h.rmStable(path.join(ud(dir), '派生', '摘要', D4 + '.md'));
  fs.writeFileSync(path.join(ud(dir), '派生', '账本', '1999-01-01.json'), '{}');
  // 下一次写入：全部恢复
  const res = meal('晚餐', '第二餐', '18:00');
  assert.strictEqual(res.查看页已更新, true);
  const data = viewData(dir).data;
  assert.deepStrictEqual(data.账本[D4].已摄入.各餐.map((x) => x.识别), ['第一餐', '第二餐']);
  assert.strictEqual(fs.existsSync(path.join(ud(dir), '派生', '账本', '1999-01-01.json')), false, '多余的旧文件被清掉');
  assert.ok(fs.existsSync(path.join(ud(dir), '派生', '摘要', D4 + '.md')));
  const snapDerived = readTree(path.join(ud(dir), '派生'));
  const snapHtml = fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8');
  assert.ok(/<script src="[^"]+" charset="utf-8">/.test(snapHtml), '外壳换成了新写法（<script src> 载入数据文件）');
  assert.ok(snapHtml.includes('%E6%9F%A5%E7%9C%8B%E9%A1%B5%E6%95%B0%E6%8D%AE.js'), '数据文件路径指向用户文件夹（encodeURI 过的 派生/查看页数据.js）');

  // 全部删掉，用手动兜底 view 生成：和写入时恢复的结果逐字一致
  h.rmStable(path.join(ud(dir), '派生'));
  h.rmStable(path.join(dir, '健康面板.html'));
  ok(['view', '--data-dir', dir], { BWH_NOW: '2026-12-05T09:00:00+08:00' });
  assert.deepStrictEqual(readTree(path.join(ud(dir), '派生')), snapDerived);
  assert.strictEqual(fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8'), snapHtml);
  assert.deepStrictEqual(tempFiles(dir), []);
  ok(['validate', '--data-dir', dir], now);
});

test('健康面板的外壳和数据文件：外壳用 <script src> 载入数据文件，不用 fetch；数据文件是能直接执行的脚本，< 和换行符都转义；读不到数据时页头有一句提示', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const now = { BWH_NOW: NOW };
  ok(profileBaseArgs(dir), now);
  // 文字里故意放会提前关掉 script 的写法、JavaScript 里当换行用的两个字符、引号和反斜杠
  const LS = String.fromCharCode(0x2028);
  const PS = String.fromCharCode(0x2029);
  const BS = String.fromCharCode(92);
  const weird = '</script><img src=x onerror=alert(1)>' + LS + '分行' + PS + '再分行 & "引号" ' + BS + '反斜杠';
  ok(mealArgs(dir, '午餐', weird, [3, 1, 1, 1, 1], ['--发生时间', D4 + 'T12:00:00+08:00', '--时间来源', '用户说明']), now);
  const { html, js, data } = viewData(dir);

  // 外壳：数据文件那行 <script src> 指向当前用户文件夹里的数据文件（根目录外壳 → 用户/<昵称>_<短码>/派生/查看页数据.js，
  // 中文做 encodeURI），后面五个普通脚本块（规范包精灵 + 头像包、PixelUI、页面补充精灵 + 卡面、头像存储、页面脚本），不嵌数据，不用 fetch
  const srcTags = [...html.matchAll(/<script[^>]*>/g)].map((m) => m[0]);
  assert.strictEqual(srcTags.length, 6, '外壳应当恰有六个 <script> 开头');
  assert.deepStrictEqual(srcTags.slice(1), ['<script>', '<script>', '<script>', '<script>', '<script>']);
  const srcM = /^<script src="([^"]+)" charset="utf-8">$/.exec(srcTags[0]);
  assert.ok(srcM, '第一个脚本块应当是 <script src="…" charset="utf-8">：' + srcTags[0]);
  const srcRel = decodeURIComponent(srcM[1]);
  assert.ok(/^用户\/测试人_[a-z0-9]{4}\/派生\/查看页数据\.js$/.test(srcRel), '数据文件路径应当是 用户/<昵称>_<短码>/派生/查看页数据.js：' + srcRel);
  assert.ok(fs.existsSync(path.join(dir, ...srcRel.split('/'))), '外壳指的数据文件应当存在');
  assert.strictEqual(html.includes('bwh-data'), false, '外壳里不再嵌数据');
  assert.strictEqual((html.match(/application\/json/g) || []).length, 1, 'application/json 只在知识卡服务请求头里出现（数据不再嵌 JSON）');
  // 0.3.18 B1 起：知识卡面板的「学会了」用 fetch 打本地写入服务（http://127.0.0.1，B1 实测：file:// 页面
  // 带服务端 CORS 头可以发出并读到响应）；数据仍然只用 <script src> 载入，不许 fetch 字面相对路径
  const fetchUses = (html.match(/fetch\s*\(/g) || []).length;
  assert.strictEqual(fetchUses, 2, 'fetch 只在知识卡服务调用（postLearn / fetchNext）里用');
  assert.strictEqual(/fetch\s*\(\s*['"]/.test(html), false, 'fetch 不许打字面相对路径（数据走 <script src>）');
  assert.strictEqual(html.includes('XMLHttpRequest'), false);
  assert.strictEqual(EXTERNAL_REF_RE.test(html), false, '外壳不引外链资源');
  assert.strictEqual(EXTERNAL_REF_RE.test(js), false, '数据文件不引外链资源');
  // 外壳 = 模板，只把载入数据文件的那一行换成指向当前用户数据文件的相对路径（模板里没有那行时重建会报错）
  const template = readSkill('templates/健康面板.html');
  assert.strictEqual(html, template.replace('<script src="派生/查看页数据.js" charset="utf-8"></script>', '<script src="' + srcM[1] + '" charset="utf-8"></script>'));
  assert.strictEqual(html.includes('周对比'), false);
  assert.throws(() => VIEW_LIB.renderShell(template.replace('<script src="派生/查看页数据.js" charset="utf-8"></script>', '')), /载入数据文件的那一行/);

  // 数据文件：两行。第一行注释，第二行一句赋值
  const lines = js.split('\n');
  assert.deepStrictEqual(lines.length, 3, '两行，末尾一个换行');
  assert.ok(lines[0].startsWith('//'), '第一行是注释');
  assert.ok(lines[1].startsWith('window.BWH_VIEW_DATA = {') && lines[1].endsWith('};'), '第二行是 window.BWH_VIEW_DATA = {…};');
  assert.strictEqual(lines[2], '');
  // 当脚本能执行，执行出来的和解析出来的一样
  const sandbox = { window: {} };
  vm.runInNewContext(js, sandbox);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sandbox.window.BWH_VIEW_DATA)), data);
  // < 全部转义，U+2028、U+2029 转义：数据里的文字不会把脚本截断
  assert.strictEqual(js.includes('<'), false, '< 全部转义');
  assert.strictEqual(js.includes(LS), false, 'U+2028 转义');
  assert.strictEqual(js.includes(PS), false, 'U+2029 转义');
  assert.ok(js.includes(BS + 'u003c/script>' + BS + 'u003cimg src=x'), '转义的写法是反斜杠、u、003c');
  assert.ok(js.includes(BS + 'u2028') && js.includes(BS + 'u2029'));
  // 数据本身原样
  assert.strictEqual(data.账本[D4].已摄入.各餐[0].识别, weird);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(data, '周对比'), false, '默认不带周对比');
  assert.strictEqual(js.includes(BS + BS), true, '反斜杠本身也转义');
  // 真跑一遍页面脚本：那段文字原样显示成文字，没有变成标签
  const page = renderViewPage(dir);
  assert.ok(page.day.includes(weird));
  assert.strictEqual(page.findAll((e) => e.tag === 'img').length, 0, '<img …> 是文字，不是标签');
  assert.ok(page.day.includes('<img src=x onerror=alert(1)>'));
  // 原来的技术性 meta 行挪到了页脚（共 N 天有记录这一截去掉了）
  assert.strictEqual(page.foot, 'BlueWeight v' + JSON.parse(fs.readFileSync(path.join(SKILL_DIR, '..', '..', '.claude-plugin', 'plugin.json'), 'utf8')).version + ' · 数据截止 2026-12-04 10:00 · 本页离线可用，数据只存在这台电脑上 · 像素字体 Fusion Pixel（OFL-1.1） · 仅限个人非商业使用 · 版权与许可见说明页');

  // 数据文件读不到（丢了、坏了）：页面不弹错，页头说一句怎么办（新版提示语），里面不出现命令名和英文
  const broken = renderViewPage(dir, false);
  assert.ok(broken.headSub.includes('派生'), broken.headSub);
  assert.ok(broken.headSub.includes('打开健康面板'), broken.headSub);
  assert.strictEqual(/[A-Za-z]/.test(broken.headSub), false, '提示里不出现英文和命令名：' + broken.headSub);
  assert.strictEqual(fs.readFileSync(dataFileOf(dir), 'utf8'), js, '读的时候不改数据文件');
});

test('写入后自动重建的 Windows 环境：中文路径（带空格和全角括号）、数据文件和外壳被存成 CRLF、带 BOM 的旧数据文件，重建照常；写出来的数据文件是 UTF-8 无 BOM、LF', (root) => {
  // 路径里有中文、空格、全角括号（用户名、目录名可能是任何中文）
  const dir = path.join(root, '中文 目录（测试）', 'BWH健康记录');
  const now = { BWH_NOW: NOW };
  ok(profileBaseArgs(dir), now);
  ok(mealArgs(dir, '午餐', '中文路径的一餐', [3, 1, 1, 1, 1], ['--发生时间', D4 + 'T12:00:00+08:00', '--时间来源', '用户说明']), now);
  // 数据文件被别的软件（比如记事本）存成 CRLF，饮食那个文件开头还多了 BOM；外壳也被存成 CRLF
  for (const name of fs.readdirSync(path.join(ud(dir), 'data'))) {
    const file = path.join(ud(dir), 'data', name);
    const text = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, (name === '饮食.jsonl' ? String.fromCharCode(0xfeff) : '') + text.replace(/\r?\n/g, '\r\n'), 'utf8');
  }
  fs.writeFileSync(path.join(dir, '健康面板.html'), fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8').replace(/\r?\n/g, '\r\n'), 'utf8');
  // 照常记一条：读取不受影响（两条餐都在），查看页已更新
  const res = ok(mealArgs(dir, '晚餐', '存成 CRLF 以后记的一餐', [4, 1, 1, 1, 1], ['--发生时间', D4 + 'T18:00:00+08:00', '--时间来源', '用户说明']), now);
  assert.strictEqual(res.查看页已更新, true, JSON.stringify(res));
  const { html, js, data } = viewData(dir);
  assert.deepStrictEqual(data.账本[D4].已摄入.各餐.map((m) => m.识别), ['中文路径的一餐', '存成 CRLF 以后记的一餐']);
  assert.strictEqual(pageRenderedText(dir).includes('存成 CRLF 以后记的一餐'), true);
  // 数据文件：UTF-8 无 BOM，只用 LF，能当脚本执行（viewFiles 里已经编译过一遍）
  const buf = fs.readFileSync(dataFileOf(dir));
  assert.strictEqual(buf.slice(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), false, '数据文件不带 BOM');
  assert.strictEqual(buf.includes(0x0d), false, '数据文件只用 LF');
  assert.strictEqual(js.endsWith('\n'), true, '数据文件末尾一个换行');
  assert.strictEqual(js.split('\r').length, 1);
  // 外壳被改过（换行变成 CRLF）时，重建把它换回模板的样子：外壳归脚本管，数据目录里的那份永远是模板的内容
  // （只有载入数据文件的那一行按当前用户换成相对路径）
  const shellSrcM = /^<script src="([^"]+)" charset="utf-8">$/.exec([...html.matchAll(/<script[^>]*>/g)].map((m) => m[0])[0]);
  assert.strictEqual(html, readSkill('templates/健康面板.html').replace('<script src="派生/查看页数据.js" charset="utf-8"></script>', '<script src="' + shellSrcM[1] + '" charset="utf-8"></script>'), '外壳应当换回模板的内容');
  assert.deepStrictEqual(tempFiles(dir), [], '不留临时文件');
  // 手动 view：和自动重建逐字一致
  const files = viewData(dir);
  const ledgers = readTree(path.join(ud(dir), '派生'));
  h.rmStable(path.join(ud(dir), '派生'));
  h.rmStable(path.join(dir, '健康面板.html'));
  const view = ok(['view', '--data-dir', dir], now);
  assert.strictEqual(view.查看页已更新, undefined, 'view 自己不带「查看页已更新」这个标记（它就是重建）');
  assert.deepStrictEqual({ html: viewData(dir).html, js: viewData(dir).js }, { html: files.html, js: files.js });
  assert.deepStrictEqual(readTree(path.join(ud(dir), '派生')), ledgers);
  // 读取和重建不受 BOM、CRLF 影响；校验命令照旧把「文件开头有 BOM」报成一个问题（原来的规则，这里不改）
  const val = fail(['validate', '--data-dir', dir], 'data_invalid', now);
  assert.strictEqual(val.详情.问题.length, 1);
  assert.ok(String(val.详情.问题[0].问题).includes('BOM'));
});

test('两条写入命令同时跑（一次发来多张卡时）：重建写到一半，别的进程又写了一条，这一轮算的是旧数据，会再算一轮；没有同时写的只算一轮', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const now = { BWH_NOW: NOW };
  ok(profileBaseArgs(dir), now);
  ok(mealArgs(dir, '午餐', '先写的一餐', [3, 1, 1, 1, 1], ['--发生时间', D4 + 'T12:00:00+08:00', '--时间来源', '用户说明']), now);
  const dataFile = path.join(ud(dir), 'data', '饮食.jsonl');
  // 「别的进程写的那一餐」：照已有的一餐改编号、名字和时间
  const extra = JSON.parse(fs.readFileSync(dataFile, 'utf8').trim().split('\n').pop());
  extra.id = 'MEAL-20261204-100000-0a0a';
  extra.识别 = '重建期间别的进程写的';
  extra.发生时间 = D4 + 'T18:00:00+08:00';
  // 直接调重建模块（和 bw.js、view 用的是同一个）。数「目标.json」写了几次，就是算了几轮；
  // inject 为 true 时在第一轮写第一个文件的那一刻，往 饮食.jsonl 追加一餐，模拟另一个进程的写入
  const realWrite = fs.writeFileSync;
  const run = (inject) => {
    let rounds = 0;
    fs.writeFileSync = function (file, text, encoding) {
      if (String(file).includes('目标.json')) {
        rounds += 1;
        if (inject && rounds === 1) fs.appendFileSync(dataFile, JSON.stringify(extra) + '\n', 'utf8');
      }
      return realWrite.call(fs, file, text, encoding);
    };
    try {
      return { res: REBUILD_LIB.rebuild(SKILL_DIR, ud(dir), { rootDir: dir, 短码: null, 用户数: 1 }), rounds };
    } finally {
      fs.writeFileSync = realWrite;
    }
  };
  const first = run(true);
  assert.strictEqual(first.rounds, 2, '重建期间 data/ 变了，应当再算一轮');
  let data = viewData(dir).data;
  assert.deepStrictEqual(data.账本[D4].已摄入.各餐.map((m) => m.识别), ['先写的一餐', '重建期间别的进程写的'], '最后落盘的是算上了新记录的那一轮');
  assert.strictEqual(data.计算基准时间, NOW);
  const second = run(false);
  assert.strictEqual(second.rounds, 1, '没有同时写入时只算一轮');
  data = viewData(dir).data;
  assert.strictEqual(data.账本[D4].已摄入.餐数, 2);
  assert.strictEqual(fs.readFileSync(dataFile, 'utf8').trim().split('\n').length, 2, '重建不改 data/：文件里只多出测试追加的那一条');
  assert.deepStrictEqual(tempFiles(dir), []);
  ok(['validate', '--data-dir', dir], now);
});

// 饮食记录带一个「自检」字段。
// 自检是助手识别时自己做的核对（折算能量、和估的比、对不上重新评估一次），脚本只存不算。
// 这里盯四件事：存得下、读得出；缺 --自检-触发第二次 不写（每次必传），以前的记录没有这个字段照常能读；只存不算（估算、账本、健康面板都不受它影响）；写法不对不写。
test('识别自检：`--自检-…` 存得下、读得出；缺 `--自检-触发第二次` 不写、报 schema_invalid，以前的记录没有自检照常能读；只存不算；写法不对不写', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const now = { BWH_NOW: NOW };
  ok(profileBaseArgs(dir), now);
  const at = (h) => D4 + 'T' + String(h).padStart(2, '0') + ':00:00+08:00';
  const est = (能量) => [能量, 1, 1, 1, 1];
  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const file = path.join(ud(dir), 'data', '饮食.jsonl');

  // 缺 --自检-触发第二次：报 schema_invalid、不写入（每次必传；以前「不带就没有这个字段」的写入行为取消，
  // 旧记录没有这个字段照常能读，见下面「以前的记录」）。「怎么改」说清补哪个参数、怎么补
  const fileBefore = fs.readFileSync(file, 'utf8');
  const noFlag = (name) => ['meal', 'add', '--data-dir', dir, '--餐次', '早餐', '--识别', name,
    '--能量', '3', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '文字',
    '--份量状态', '完整', '--发生时间', at(7), '--时间来源', '用户说明'];
  const missing = fail(noFlag('没带自检的一餐'), 'schema_invalid', now);
  assert.deepStrictEqual(missing.详情.参数, ['--自检-触发第二次']);
  assert.ok(missing.详情.怎么改[0].startsWith('--自检-触发第二次 每次必传'), missing.message);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), fileBefore, '缺自检参数的调用不得写入');
  // 没触发第二次评估
  const kept = ok(mealArgs(dir, '午餐', '对得上的一餐', est(4), ['--发生时间', at(12), '--时间来源', '用户说明', '--自检-触发第二次', 'false']), now);
  assert.deepStrictEqual(kept.记录.自检, { 触发第二次: false });
  // 触发了：第一次、第二次评估的能量、蛋白都存下
  const rechecked = ok(mealArgs(dir, '晚餐', '重新评估过的一餐', est(5), ['--发生时间', at(18), '--时间来源', '用户说明',
    '--自检-触发第二次', 'true', '--自检-第一次能量', '9', '--自检-第一次蛋白', '1', '--自检-第二次能量', '5', '--自检-第二次蛋白', '2']), now);
  const selfCheck = { 触发第二次: true, 第一次: { 能量: 9, 蛋白: 1 }, 第二次: { 能量: 5, 蛋白: 2 } };
  assert.deepStrictEqual(rechecked.记录.自检, selfCheck);
  // 记录里的「估算」还是传来的那五个数：脚本不拿自检里的数去改它（第二次的蛋白和估算里的蛋白不一样，照样各存各的，不比对）
  assert.deepStrictEqual(rechecked.记录.估算, { 能量: 5, 蛋白: 1, 碳水: 1, 脂肪: 1, 膳食纤维: 1 });

  // 读得出：get、list 原样带出来
  assert.deepStrictEqual(ok(['get', '--data-dir', dir, '--id', rechecked.记录.id], now).记录.自检, selfCheck);
  const rows = ok(['list', '--data-dir', dir, '--类型', '饮食', '--日期', D4], now).记录.sort((x, y) => (x.发生时间 < y.发生时间 ? -1 : 1));
  assert.deepStrictEqual(rows.map((r) => r.自检), [{ 触发第二次: false }, selfCheck]);
  ok(['validate', '--data-dir', dir], now);

  // 只存不算：账本和健康面板只用「估算」，不读自检。两餐的能量是 4 + 5，自检里的 9 没有被加进去
  const book = ok(['ledger', '--data-dir', dir, '--日期', D4], now);
  assert.strictEqual(book.已摄入.合计.能量, 9);
  assert.strictEqual(book.已摄入.合计.蛋白, 2);
  const data = viewData(dir).data;
  assert.strictEqual(data.账本[D4].已摄入.合计.能量, 9);
  for (const m of [...book.已摄入.各餐, ...data.账本[D4].已摄入.各餐]) assert.strictEqual(has(m, '自检'), false);
  for (const text of [JSON.stringify(book), JSON.stringify(data)]) assert.strictEqual(text.includes('触发第二次'), false, '账本和健康面板的数据里不该出现自检');

  // 更正这一餐的能量：更正后的记录原样带着原来的自检；correct 不收这几个参数
  const fixed = ok(['correct', '--data-dir', dir, '--id', rechecked.记录.id, '--能量', '6'], now);
  assert.deepStrictEqual(fixed.记录.自检, selfCheck);
  assert.strictEqual(fixed.记录.估算.能量, 6);
  fail(['correct', '--data-dir', dir, '--id', fixed.记录.id, '--自检-触发第二次', 'false'], 'unknown_option', now);
  ok(['validate', '--data-dir', dir], now);

  // 以前的记录（没有这个字段）：往数据文件里追加一行老写法的（拷现在的第一行、去掉自检），照常能读、能校验、能算；
  // 它更正以后还是没有自检（correct 不收这几个参数，也不凭空造一个出来）
  const old = JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n')[0]);
  delete old.自检;
  old.id = 'MEAL-20261204-060000-0a0a';
  old.识别 = '以前写的一餐';
  fs.appendFileSync(file, JSON.stringify(old) + '\n', 'utf8');
  ok(['validate', '--data-dir', dir], now);
  assert.deepStrictEqual(ok(['get', '--data-dir', dir, '--id', old.id], now).记录.估算, { 能量: 4, 蛋白: 1, 碳水: 1, 脂肪: 1, 膳食纤维: 1 });
  const fixedOld = ok(['correct', '--data-dir', dir, '--id', old.id, '--能量', '3'], now);
  assert.strictEqual(has(fixedOld.记录, '自检'), false);
  // 这一天的能量：4 + 6（更正后）+ 3（老记录更正后）
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', D4], now).已摄入.合计.能量, 13);

  // 写法不对：不写（格式由 schema 那一层把关；内容不比对，见上面「各存各的」）
  const before = fs.readFileSync(file, 'utf8');
  const snack = (name, extra) => mealArgs(dir, '加餐', name, est(2), ['--发生时间', at(15), '--时间来源', '用户说明', ...extra]);
  fail(snack('只传了一半', ['--自检-触发第二次', 'true', '--自检-第一次能量', '9']), 'schema_invalid', now);
  fail(snack('负数', ['--自检-第二次能量', '-1', '--自检-第二次蛋白', '1']), 'schema_invalid', now);
  fail(snack('不是数字', ['--自检-第一次蛋白', '多']), 'invalid_arg', now);
  fail(snack('不是布尔', ['--自检-触发第二次', '对不上']), 'invalid_arg', now);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before, '被拒绝的调用不得改动数据文件');
});

// 「吃剩先问」从细则改成脚本硬卡：--份量状态 每次必传（完整 / 吃过）；传「吃过」没带 --进食比例 拒绝写入、先问拍照前吃了多少；
// 「拍照前吃了多少」存进数据格式 1.0 已有的 进食比例 / 份量依据，不新增记录字段。
test('份量状态：漏传或传错报 schema_invalid；--份量状态 吃过 没带 --进食比例 报 eaten_amount_required（不写入、不复制照片）；补齐后写进已有的进食比例和份量依据', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const now = { BWH_NOW: NOW };
  ok(profileBaseArgs(dir), now);
  const img = path.join(root, '吃过的午饭.jpg');
  fs.writeFileSync(img, makeJpeg('2026:12:04 08:30:00', 'eaten-half'));
  const file = path.join(ud(dir), 'data', '饮食.jsonl');
  const photoDir = path.join(ud(dir), '照片');
  const before = fs.readFileSync(file, 'utf8');
  const base = ['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '米饭鸡腿', '--能量', '400', '--蛋白', '20', '--碳水', '50', '--脂肪', '12', '--膳食纤维', '4',
    '--来源', '照片', '--照片', img, '--自检-触发第二次', 'false'];

  // ① 漏传 --份量状态：取时间以前就报 schema_invalid
  const missing = fail(base, 'schema_invalid', now);
  assert.deepStrictEqual(missing.详情.参数, ['--份量状态']);
  assert.deepStrictEqual(missing.详情.错误, [{ 字段: '份量状态', 问题: '缺少这个字段' }]);
  assert.ok(missing.详情.怎么改[0].startsWith('--份量状态 每次必传'), missing.message);

  // 非法值：不是「完整 / 吃过」也报 schema_invalid
  fail([...base, '--份量状态', '半份'], 'schema_invalid', now);

  // ② 传「吃过」没带 --进食比例：报 eaten_amount_required，带「拍照前吃了多少」的回复原话
  const noRatio = fail([...base, '--份量状态', '吃过'], 'eaten_amount_required', now);
  assert.ok(noRatio.message.includes('这一餐没有记'), noRatio.message);
  assert.ok(noRatio.详情.回复原话.includes('拍照前') && noRatio.详情.回复原话.includes('吃了多少'), noRatio.详情.回复原话);
  assert.deepStrictEqual(noRatio.详情.参数, ['--进食比例', '--份量依据']);

  // 两次拒绝都没写入、没复制照片
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
  assert.strictEqual(fs.existsSync(photoDir) ? fs.readdirSync(photoDir).length : 0, 0);

  // ③ 补齐 --进食比例 + --份量依据：写进已有的两个字段，不新增「份量状态」字段
  const rec = ok([...base, '--份量状态', '吃过', '--进食比例', '0.5', '--份量依据', '拍照前已吃约一半'], now).记录;
  assert.strictEqual(rec.进食比例, 0.5);
  assert.strictEqual(rec.份量依据, '拍照前已吃约一半');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(rec, '份量状态'), false, '记录里不新增份量状态字段（格式仍 1.0）');
  ok(['validate', '--data-dir', dir], now);

  // ④ 完整的一份：传 --份量状态 完整，不带 --进食比例 照常写入
  const img2 = path.join(root, '完整的一份.jpg');
  fs.writeFileSync(img2, makeJpeg('2026:12:04 09:30:00', 'full-portion'));
  const fullBase = base.map((x) => (x === '午餐' ? '晚餐' : x === img ? img2 : x));
  const full = ok([...fullBase, '--份量状态', '完整'], now).记录;
  assert.strictEqual(Object.prototype.hasOwnProperty.call(full, '进食比例'), false);
  ok(['validate', '--data-dir', dir], now);
});

// ---------- 首期验收里补成测试的几条 ----------
// 上面各段已经测过的验收项不重复写。这一段用的数都是假数。
const round2 = (v) => Math.round(v * 100) / 100;
const NUTS5 = ['能量', '蛋白', '碳水', '脂肪', '膳食纤维'];
// 课程例的档案（女 160 cm、75 kg、有规律运动、减重），目标算得出来，页面上「今天的三条」才有数
function courseProfileArgs(dir) {
  return ['profile', 'set', '--data-dir', dir, '--昵称', '课程例', '--性别', '女', '--出生年份', '1990',
    '--身高', '160', '--当前体重', '75', '--腰围', '80', '--运动习惯', '有规律运动', '--活动档', '有规律运动', '--目标方向', '减重',
    '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无', '--目标体重', '60', '--期望时间', '示例'];
}

// 「自检」里加两个字段。
//   第二次仍没对上：标记。第二次评估以后，折算的能量和自己估的仍对不上时写 true。「置信度降一档」先用它记一笔。
//   原因：一句话。重看以后判断蛋白、碳水、脂肪、纤维都没问题，能量按折算结果写的，记明原因。
// 两个都只在触发了第二次评估时才能写（写入和 validate 是同一条检查）。规则原文（project/营养卡.md 自检第 1～5 条）没改，由「入口文件自检」盯着。
test('识别自检的两个附加字段：「第二次仍没对上」的标记和「原因」存得下、读得出、更正时原样带着、只存不算；没触发第二次却传了被拒绝，不写入', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const now = { BWH_NOW: NOW };
  const at = (h) => D4 + 'T' + String(h).padStart(2, '0') + ':00:00+08:00';
  const est = [5, 1, 1, 1, 1];
  ok(profileBaseArgs(dir), now);
  const file = path.join(ud(dir), 'data', '饮食.jsonl');
  // 触发了第二次评估时一起传的四项：第一次、第二次评估的能量和蛋白
  const twice = ['--自检-触发第二次', 'true', '--自检-第一次能量', '9', '--自检-第一次蛋白', '1', '--自检-第二次能量', '5', '--自检-第二次蛋白', '2'];
  const add = (meal, hour, extra) => ok(mealArgs(dir, meal, '测试餐', est, ['--发生时间', at(hour), '--时间来源', '用户说明', ...extra]), now);

  // 第二次仍没对上：加一个标记。记录里的「估算」还是传来的那五个数
  const marked = add('早餐', 7, [...twice, '--自检-第二次仍没对上', 'true']);
  const marks = { 触发第二次: true, 第一次: { 能量: 9, 蛋白: 1 }, 第二次: { 能量: 5, 蛋白: 2 }, 第二次仍没对上: true };
  assert.deepStrictEqual(marked.记录.自检, marks);
  assert.deepStrictEqual(marked.记录.估算, { 能量: 5, 蛋白: 1, 碳水: 1, 脂肪: 1, 膳食纤维: 1 });
  // 重看后分项没问题、能量按折算结果写：记一句原因。原因照传的存，不改写
  const why = '重看后蛋白、碳水、脂肪、纤维都没问题，酱里的油原先看漏了，能量按折算结果写';
  const explained = add('午餐', 12, [...twice, '--自检-原因', why]);
  const withWhy = { 触发第二次: true, 第一次: { 能量: 9, 蛋白: 1 }, 第二次: { 能量: 5, 蛋白: 2 }, 原因: why };
  assert.deepStrictEqual(explained.记录.自检, withWhy);

  // 读得出；validate 通过（带这两个字段和不带，都能通过）
  assert.deepStrictEqual(ok(['get', '--data-dir', dir, '--id', marked.记录.id], now).记录.自检, marks);
  assert.deepStrictEqual(ok(['get', '--data-dir', dir, '--id', explained.记录.id], now).记录.自检, withWhy);
  ok(['validate', '--data-dir', dir], now);

  // 只存不算：账本只加了「估算」里的数（5 + 5）；账本、查看页数据、摘要文件里都不出现自检
  const book = ok(['ledger', '--data-dir', dir, '--日期', D4], now);
  assert.strictEqual(book.已摄入.合计.能量, 10);
  assert.strictEqual(book.已摄入.合计.蛋白, 2);
  const summary = fs.readFileSync(path.join(ud(dir), '派生', '摘要', D4 + '.md'), 'utf8');
  for (const text of [JSON.stringify(book), JSON.stringify(viewData(dir).data), summary]) {
    for (const s of ['触发第二次', '第二次仍没对上', '看漏了']) assert.strictEqual(text.includes(s), false, '账本、健康面板、摘要里不该出现自检：「' + s + '」');
  }

  // 更正：自检原样带过去（标记和原因都跟着走）；correct 不收这几个参数
  const fixedM = ok(['correct', '--data-dir', dir, '--id', marked.记录.id, '--能量', '6'], now).记录;
  const fixedE = ok(['correct', '--data-dir', dir, '--id', explained.记录.id, '--能量', '6'], now).记录;
  assert.deepStrictEqual(fixedM.自检, marks);
  assert.deepStrictEqual(fixedE.自检, withWhy);
  const raw = fs.readFileSync(file, 'utf8');
  fail(['correct', '--data-dir', dir, '--id', fixedM.id, '--自检-第二次仍没对上', 'false'], 'unknown_option', now);
  fail(['correct', '--data-dir', dir, '--id', fixedE.id, '--自检-原因', '改不了'], 'unknown_option', now);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), raw, '被拒绝的调用不得改动数据文件');

  // 没触发第二次却传了：拒绝，不写入。错误里指明是哪个字段
  const rejected = fail(mealArgs(dir, '加餐', '只传了标记', est, ['--发生时间', at(15), '--时间来源', '用户说明', '--自检-第二次仍没对上', 'true']), 'schema_invalid', now);
  assert.ok(rejected.详情.错误.some((e) => e.字段 === '自检.第二次仍没对上'), JSON.stringify(rejected.详情));
  const noTrigger = fail(mealArgs(dir, '加餐', '没触发却写了原因', est, ['--发生时间', at(15), '--时间来源', '用户说明', '--自检-触发第二次', 'false', '--自检-原因', '没触发却写了原因']), 'schema_invalid', now);
  assert.ok(noTrigger.详情.错误.some((e) => e.字段 === '自检.原因'), JSON.stringify(noTrigger.详情));
  // 空的原因、不是布尔的标记
  fail(mealArgs(dir, '加餐', '空的原因', est, ['--发生时间', at(15), '--时间来源', '用户说明', ...twice, '--自检-原因', '']), 'schema_invalid', now);
  fail(mealArgs(dir, '加餐', '标记不是布尔', est, ['--发生时间', at(15), '--时间来源', '用户说明', ...twice, '--自检-第二次仍没对上', '对不上']), 'invalid_arg', now);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), raw, '被拒绝的调用不得改动数据文件');

  // 手改数据才会出现的矛盾：标了「第二次仍没对上」，却没有触发第二次。validate 要认得
  const line = JSON.parse(raw.trim().split('\n')[0]);
  line.id = 'MEAL-20261204-060000-0b0b';
  line.识别 = '手改的一餐';
  line.自检 = { 触发第二次: false, 第二次仍没对上: true, 原因: '没触发却写了原因' };
  fs.appendFileSync(file, JSON.stringify(line) + '\n', 'utf8');
  const bad = fail(['validate', '--data-dir', dir], 'data_invalid', now);
  assert.ok(bad.详情.问题.some((p) => p.字段 === '自检.第二次仍没对上'), JSON.stringify(bad.详情));
  assert.ok(bad.详情.问题.some((p) => p.字段 === '自检.原因'), JSON.stringify(bad.详情));
});

// 补录、更正后，原记录仍在，读取以更正后为准。这里重演一次 12-06 午餐的更正：
// 那一餐原来是 900 / 30 / 80 / 35 / 4，更正成 860 / 38 / 126 / 21 / 2；那一天还拍了 1 份深蓝、2 份浅蓝。
// 每份产品的数从 config/calc.json 读；带产品的合计是照它加出来的。
test('更正以后原记录还在、读取以更正后的为准：重演那一次午餐更正，账本和「今天的三条」跟着变；之后再补录，已有的行不动', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const D = '2026-12-06';
  const at = (h) => D + 'T' + String(h).padStart(2, '0') + ':00:00+08:00';
  const thatDay = { BWH_NOW: D + 'T16:00:00+08:00' };
  const nextDay = { BWH_NOW: '2026-12-07T08:40:13+08:00' };
  const content = calcConf.产品含量;
  ok(courseProfileArgs(dir), thatDay);
  const file = path.join(ud(dir), 'data', '饮食.jsonl');
  const lunch = ok(mealArgs(dir, '午餐', '要更正的午餐', [900, 30, 80, 35, 4], ['--发生时间', at(12), '--时间来源', '用户说明']), thatDay).记录;
  const one = (n) => content.深蓝[n] + 2 * content.浅蓝[n];
  ok(servedArgs(dir, '深蓝', at(21)), thatDay);
  ok(servedArgs(dir, '浅蓝', at(10)), thatDay);
  ok(servedArgs(dir, '浅蓝', at(15)), thatDay);

  // 更正以前：只算食物是 900 / 30 / 80 / 35 / 4；加上产品是 1150.8 / 46.12 / 117.45 / 35.1 / 20
  const original = [900, 30, 80, 35, 4];
  const before = ok(['ledger', '--data-dir', dir, '--日期', D], nextDay);
  assert.deepStrictEqual(NUTS5.map((n) => before.已摄入.合计[n]), original);
  assert.deepStrictEqual(NUTS5.map((n) => round2(before.含产品摄入.全天[n])), original.map((v, i) => round2(v + one(NUTS5[i]))));
  assert.deepStrictEqual(NUTS5.map((n) => round2(before.含产品摄入.全天[n])), [1150.8, 46.12, 117.45, 35.1, 20]);
  assert.deepStrictEqual(before.产品.已服用, { 深蓝: 1, 浅蓝: 2 });
  const shownBefore = renderViewPage(dir).day;
  // 这一天只有一顿正餐，三条不画——同一组数看「当日账本」的五项合计（含已拍卡的产品）
  assert.ok(shownBefore.includes('不到两餐，这一天不画三条。'), '一顿正餐的日子写明不画三条');
  for (const s of ['合计 · 能量约 1150.8', '合计 · 蛋白约 46.12', '合计 · 膳食纤维约 20']) assert.ok(shownBefore.includes(s), '更正以前的账本合计应当有「' + s + '」');

  // 第二天更正这一餐：旧行一个字不动
  const rawBefore = fs.readFileSync(file, 'utf8');
  const fixed = ok(['correct', '--data-dir', dir, '--id', lunch.id, '--能量', '860', '--蛋白', '38', '--碳水', '126', '--脂肪', '21', '--膳食纤维', '2'], nextDay).记录;
  assert.strictEqual(fixed.更正自, lunch.id);
  assert.strictEqual(fs.readFileSync(file, 'utf8').startsWith(rawBefore), true, '更正时旧行一个字都不能动');

  // 原记录还在，读取以更正后的为准
  const old = ok(['get', '--data-dir', dir, '--id', lunch.id], nextDay);
  assert.strictEqual(old.记录.当前状态, '已更正');
  assert.strictEqual(old.最新有效编号, fixed.id);
  assert.deepStrictEqual(ok(['list', '--data-dir', dir, '--类型', '饮食', '--日期', D], nextDay).记录.map((r) => r.id), [fixed.id]);
  const corrected = [860, 38, 126, 21, 2];
  const after = ok(['ledger', '--data-dir', dir, '--日期', D], nextDay);
  assert.deepStrictEqual(NUTS5.map((n) => after.已摄入.合计[n]), corrected);
  assert.deepStrictEqual(NUTS5.map((n) => round2(after.含产品摄入.全天[n])), [1110.8, 54.12, 163.45, 21.1, 18]);
  assert.deepStrictEqual(after.产品.已服用, { 深蓝: 1, 浅蓝: 2 }, '产品的份数不受这一次更正影响');

  // 派生的当日账本、查看页数据是更正以后的；历史记录里列着原来那一条
  const { data } = viewData(dir);
  assert.deepStrictEqual(data.账本[D], JSON.parse(fs.readFileSync(path.join(ud(dir), '派生', '账本', D + '.json'), 'utf8')));
  assert.deepStrictEqual(data.账本[D].已摄入.各餐.map((m) => m.id), [fixed.id]);
  assert.strictEqual(data.账本[D].已摄入.各餐[0].估算.能量, 860);
  assert.deepStrictEqual(data.已更正[D].map((x) => [x.id, x.被更正为]), [[lunch.id, fixed.id]]);
  // 合计跟着变：1110.8 / 54.12 / 18（这一页的数看五项合计；三条这天还是只有一顿正餐，不画）
  const shownAfter = renderViewPage(dir).day;
  for (const s of ['合计 · 能量约 1110.8', '合计 · 蛋白约 54.12', '合计 · 膳食纤维约 18', '已更正的历史记录（不参与计算）', '午餐：要更正的午餐']) assert.ok(shownAfter.includes(s), '更正以后的页面应当有「' + s + '」');
  for (const s of ['1150.8', '46.12']) assert.strictEqual(shownAfter.includes(s), false, '更正以后的页面不应当再有「' + s + '」');

  // 之后再补录一餐：只在后面追加，已有的行不动；账本是更正后的那一餐加补录的这一餐
  const rawAfter = fs.readFileSync(file, 'utf8');
  ok(mealArgs(dir, '早餐', '后来补记的早餐', [2, 1, 1, 1, 1], ['--发生时间', at(7), '--时间来源', '用户说明']), nextDay);
  assert.strictEqual(fs.readFileSync(file, 'utf8').startsWith(rawAfter), true, '补录不能改动已有的行');
  assert.deepStrictEqual(ok(['list', '--data-dir', dir, '--类型', '饮食', '--日期', D], nextDay).记录.map((r) => [r.识别, r.估算.能量]), [['要更正的午餐', 860], ['后来补记的早餐', 2]]);
  const last = ok(['ledger', '--data-dir', dir, '--日期', D], nextDay);
  assert.strictEqual(last.已摄入.餐数, 2);
  assert.strictEqual(last.已摄入.合计.能量, 862);
  assert.strictEqual(round2(last.含产品摄入.全天.能量), 1112.8);
  ok(['validate', '--data-dir', dir], nextDay);
});

// 健康面板和摘要文件的两个小要求（照片显示、摘要只写给人看的话）早就修好了。这里盯修完的样子：
// 产品卡的照片显示出来；页头的「数据截止」写到分钟；表格宽过屏幕时在自己那一块里滑动；摘要和页面同一个口径，不列内部标签、不带小数尾巴。
test('健康面板和摘要文件：产品卡的照片显示出来，页头「数据截止」写到分钟，每张表都能在自己那一块里滑动；摘要只写给人看的话', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const D = '2026-12-03';
  const clock = { BWH_NOW: D + 'T21:04:00+08:00' };
  const at = (h) => D + 'T' + String(h).padStart(2, '0') + ':00:00+08:00';
  const card = path.join(root, '深蓝卡原图.jpg');
  const bowl = path.join(root, '午餐原图.jpg');
  fs.writeFileSync(card, makeJpeg('2026:12:03 15:20:00', 'card-photo'));
  fs.writeFileSync(bowl, makeJpeg('2026:12:03 12:10:00', 'meal-photo'));
  ok(courseProfileArgs(dir), clock);
  // 一餐带小数的估算，加一份浅蓝：合计算出来会带一长串小数尾巴，页面上和摘要里最多留两位小数
  // 纤维按单餐线（8 克）以上的 9 传：这条测的是摘要和页面的写法，不让这餐真触发单餐建议
  const meal = ok(mealArgs(dir, '午餐', '带图的午餐', [900.1, 30.2, 100, 20, 9], ['--来源', '照片', '--照片', bowl]), clock).记录;
  assert.strictEqual(meal.时间来源, '推定', '0.3.16 起不读拍摄时间，按收到消息的时间记');
  // 全天建议要有晚餐记录才写——补一小份晚餐（19 点），让窗口里的重算照常给出全天建议
  ok(mealArgs(dir, '晚餐', '一小份晚餐', [100, 12, 15, 3, 3], ['--发生时间', at(19), '--时间来源', '用户说明']), clock);
  const served = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', card], clock).记录;
  assert.strictEqual(served.时间来源, '推定', '收到时间推定');
  const lite = ok(servedArgs(dir, '浅蓝', at(16)), clock).记录;

  // 数据文件里带着照片的路径：R1 甲-1 起照片路径相对面板外壳（带用户文件夹前缀），按前缀在磁盘上能找到文件
  const { data, html } = viewData(dir);
  const prefix = path.relative(dir, ud(dir)).split(path.sep).join('/');
  const shellRel = (f) => prefix + '/' + f;
  // 0.3.16 起午餐按收到消息的时间（21:04）记，排在 19:00 的晚餐后面：按餐次找那行，不再取第一行
  const mealRel = data.账本[D].已摄入.各餐.find((m) => m.餐次 === '午餐').照片;
  assert.deepStrictEqual(mealRel, meal.照片.map(shellRel));
  for (const f of mealRel) assert.ok(fs.existsSync(path.join(dir, ...f.split('/'))), '照片按外壳相对路径应能找到文件：' + f);
  assert.deepStrictEqual(data.产品服用[D].map((p) => [p.产品, p.照片]), [['浅蓝', []], ['深蓝', served.照片.map(shellRel)]], '按发生时间排：16:00 的浅蓝在前、21:04 的深蓝在后');

  // 页面上：饭的照片、产品卡的照片都是小图（路径按段转义，和 photoSrc 一样）
  const page = renderViewPage(dir);
  const src = (rel) => rel.split('/').map(encodeURIComponent).join('/');
  assert.deepStrictEqual(page.findAll((e) => e.tag === 'img').map((i) => [i.src, i.alt]), [[src(mealRel[0]), '午餐的照片'], [src(shellRel(served.照片[0])), '深蓝卡的照片']]);
  // 每一张表都包在一层 .table-wrap 里（宽过屏幕时在这一层里左右滑动）
  const tables = page.findAll((e) => e.tag === 'table');
  const wraps = page.findAll((e) => e.tag === 'div' && e.className === 'table-wrap');
  assert.ok(tables.length >= 3, '这一页至少有各餐、当日账本、产品打卡三张表');
  assert.strictEqual(wraps.reduce((n, w) => n + w.children.filter((c) => c.tag === 'table').length, 0), tables.length, '每张表都包在 .table-wrap 里');
  // 页脚：固定的一句话，数据截止写到分钟
  assert.strictEqual(page.foot, 'BlueWeight v' + JSON.parse(fs.readFileSync(path.join(SKILL_DIR, '..', '..', '.claude-plugin', 'plugin.json'), 'utf8')).version + ' · 数据截止 2026-12-03 21:04 · 本页离线可用，数据只存在这台电脑上 · 像素字体 Fusion Pixel（OFL-1.1） · 仅限个人非商业使用 · 版权与许可见说明页');
  // 三条和账本是同一组数，最多两位小数（这一天午餐 + 晚餐两次正餐，三条照画）
  const total = data.账本[D].含产品摄入.全天;
  for (const s of [`合计 · 能量约 ${round2(total.能量)}`, `合计 · 蛋白约 ${round2(total.蛋白)}`, `合计 · 膳食纤维约 ${round2(total.膳食纤维)}`]) assert.ok(page.day.includes(s), '账本合计里应当有「' + s + '」');
  for (const s of [`能量 约 ${round2(total.能量)}`, `膳食纤维 约 ${round2(total.膳食纤维)}`]) assert.ok(page.day.includes(s), '三条的约数行和账本是同一组数');
  assert.ok(page.day.includes('这一天的三条'), '三条块标题在');
  assert.strictEqual(/约 -?\d+\.\d{3,}/.test(page.day), false, '页面上不留小数尾巴');

  // 模板源文件：防撑宽的两条样式在；不引外链；数据文件还是用 <script src> 载入
  const template = readSkill('templates/健康面板.html');
  for (const s of ['.table-wrap { overflow-x: auto; }', '#content { min-width: 0; }', '<script src="派生/查看页数据.js" charset="utf-8"></script>']) {
    assert.ok(template.includes(s), 'templates/健康面板.html 里应当有：「' + s + '」');
  }
  assert.strictEqual(EXTERNAL_REF_RE.test(template), false, '健康面板模板不得包含外链资源');
  assert.strictEqual(EXTERNAL_REF_RE.test(html), false, '数据目录里的健康面板不得包含外链资源');

  // 摘要文件（派生/摘要/日期.md）：和页面同一个口径
  const summary = fs.readFileSync(path.join(ud(dir), '派生', '摘要', D + '.md'), 'utf8');
  const c = calcConf.产品含量;
  // 这一天的合计：午餐加一小份晚餐（100/12/15/3/3）、一份深蓝、一份浅蓝
  const dinnerEst = { 能量: 100, 蛋白: 12, 碳水: 15, 脂肪: 3, 膳食纤维: 3 };
  const withProducts = (n) => round2(dinnerEst[n] + meal.估算[n] + c.深蓝[n] + c.浅蓝[n]);
  for (const s of [
    '# 2026-12-03 摘要', '- 数据截止：2026-12-03 21:04', '- 已记录餐数：2', '## 各餐（估算）',
    '- 21:04 午餐：带图的午餐', `  - 估算：能量 900.1、蛋白 30.2、碳水 100、脂肪 20、膳食纤维 9（估算）`, `  - 照片：${meal.照片[0]}`,
    '## 当日账本', '含已拍卡的产品。账本和「今天的三条」是同一组数。',
    `能量 约 ${withProducts('能量')}、蛋白 约 ${withProducts('蛋白')}、碳水 约 ${withProducts('碳水')}、脂肪 约 ${withProducts('脂肪')}、膳食纤维 约 ${withProducts('膳食纤维')}`,
    '## 今天的三条',
    `能量 约 ${withProducts('能量')}；蛋白 约 ${withProducts('蛋白')}；膳食纤维 约 ${withProducts('膳食纤维')}。`,
    '还没有确认这一天记全了，不做全天判断。',
    '## 产品打卡', '- 21:04 深蓝 1 份（自行服用）', `  - 照片：${served.照片[0]}`, '- 16:00 浅蓝 1 份（自行服用）', '  - 照片：无',
    '## 建议', '全天建议：2026-12-03'
  ]) {
    assert.ok(summary.includes(s), '摘要里应当有：「' + s + '」\n' + summary);
  }
  for (const s of ['参数还是占位', '暂未覆盖', '已建议：', '计划：', '完整：', '[已取消]', '[已建议]', '不含产品']) {
    assert.strictEqual(summary.includes(s), false, '摘要里不应当再有：「' + s + '」');
  }
  assert.strictEqual(/约 -?\d+\.\d{3,}/.test(summary), false, '摘要里不留小数尾巴');

  // 没有产品打卡的一天：账本写明不含产品；没有档案时三条只多说一句
  const dir2 = path.join(root, '没有产品');
  // 纤维按单餐线（8 克）以上的 9 传：这条目录里没有档案，蛋白线本来就不判，别让纤维再触发单餐建议
  ok(mealArgs(dir2, '早餐', '测试餐', [300, 10, 40, 5, 9], ['--发生时间', at(8), '--时间来源', '用户说明']));
  const sum2 = fs.readFileSync(path.join(ud(dir2), '派生', '摘要', D + '.md'), 'utf8');
  assert.ok(sum2.includes('## 当日账本\n不含产品（这一天没有产品打卡）。账本和「今天的三条」是同一组数。\n能量 约 300、蛋白 约 10、碳水 约 40、脂肪 约 5、膳食纤维 约 9\n'));
  assert.ok(sum2.includes('## 今天的三条\n能量 约 300；蛋白 约 10；膳食纤维 约 9。\n部分目标还没设定，这三条暂时画不出来。\n'), sum2);
  assert.ok(sum2.includes('## 产品打卡\n（这一天没有产品打卡）'));
  assert.ok(sum2.includes('- 数据截止：2026-12-04 10:00'), '没有另行指定「现在」时，数据截止是测试固定的那个时刻');
});

// 同一批照片换不同的发送顺序，记录结果相同。① 测的是文字记录；这里带上照片（餐食 4 张、产品卡 7 张），
// 按时间顺序、倒序、交错三种顺序各写一遍，比记录条数、归餐、份数、当日账本和派生文件。
// 记录编号里带随机数；同一时刻、同一产品拍了几张时，照片文件名带第几张的序号，先后写的会差一个序号。比较时只把这两样换成固定的写法。
test('同一批照片换三种发送顺序：条数、归餐、份数、当日账本和派生文件都相同', (root) => {
  const D = '2026-12-03';
  const exif = (h, m) => `2026:12:03 ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
  const photo = (name, dt) => { const f = path.join(root, name + '.jpg'); fs.writeFileSync(f, makeJpeg(dt, name)); return f; };
  // 11 条：4 餐 + 3 份深蓝 + 4 份浅蓝（正好都是单日上限）。
  // 0.3.16 起不读拍摄时间：每条显式传时间（用户说明），把记录钉在 12-03 的原钟点上，测试目的（顺序无关）不变
  const mealEntry = ([meal, name, est, img, t]) => ['meal', 'add', '--餐次', meal, '--识别', name, '--能量', est[0], '--蛋白', est[1], '--碳水', est[2], '--脂肪', est[3], '--膳食纤维', est[4], '--来源', '照片', '--照片', img, '--自检-触发第二次', 'false', '--份量状态', '完整', '--发生时间', D + 'T' + t + ':00+08:00', '--时间来源', '用户说明'];
  const meals = [
    ['早餐', '豆浆鸡蛋', [3, 1, 2, 1, 1], photo('早餐原图', exif(8, 0)), '08:00'],
    ['午餐', '米饭鸡肉', [5, 3, 4, 2, 2], photo('午餐原图', exif(12, 30)), '12:30'],
    ['加餐', '一个苹果', [1, 0, 1, 0, 1], photo('加餐原图', exif(15, 40)), '15:40'],
    ['晚餐', '面条青菜', [4, 2, 2, 1, 2], photo('晚餐原图', exif(19, 0)), '19:00']
  ];
  const cardNight = photo('深蓝卡原图', exif(21, 30));
  const cardAM = photo('浅蓝卡原图_上午', exif(10, 30));
  const cardPM = photo('浅蓝卡原图_下午', exif(16, 30));
  const prodEntry = (prod, img, t) => ['product', 'add', '--产品', prod, '--照片', img, '--发生时间', D + 'T' + t + ':00+08:00', '--时间来源', '用户说明'];
  const entries = [
    ...meals.map(mealEntry),
    ...[1, 2, 3].map(() => prodEntry('深蓝', cardNight, '21:30')),
    ...[1, 2].map(() => prodEntry('浅蓝', cardAM, '10:30')),
    ...[1, 2].map(() => prodEntry('浅蓝', cardPM, '16:30'))
  ];
  const orders = { 时间顺序: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 倒序: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0], 交错: [7, 2, 10, 0, 5, 8, 3, 9, 1, 6, 4] };
  const norm = (text) => text
    .replace(/[A-Z]+-\d{8}-\d{6}-[0-9a-f]{4}/g, 'ID')
    .replace(/_\d{2}\.jpg/g, '_NN.jpg')
    // 多用户：短码是每个数据目录随机生成的，跨目录比较时抹掉；外壳里数据文件的相对路径（encodeURI 过的用户文件夹）也一样
    .replace(/"短码":"[a-z0-9]{4}"/g, '"短码":"CODE"')
    .replace(/用户\/测试人_[a-z0-9]{4}\//g, '用户/测试人_CODE/')
    .replace(/%E7%94%A8%E6%88%B7\/[^/"]+\//g, 'USERDIR/');
  const snaps = {};
  for (const [label, order] of Object.entries(orders)) {
    const dir = path.join(root, label);
    for (const i of order) ok([...entries[i], '--data-dir', dir]);
    ok(['validate', '--data-dir', dir]);
    // 条数、份数、时间来源、照片文件都在
    const rows = ok(['list', '--data-dir', dir, '--日期', D]).记录;
    assert.strictEqual(rows.length, 11, label);
    assert.strictEqual(rows.filter((r) => r.类型 === '饮食').length, 4, label);
    assert.strictEqual(rows.filter((r) => r.产品 === '深蓝').length, 3, label);
    assert.strictEqual(rows.filter((r) => r.产品 === '浅蓝').length, 4, label);
    for (const r of rows) {
      assert.strictEqual(r.时间来源, '用户说明', label);
      assert.strictEqual(r.照片.length, 1, label);
      assert.ok(fs.existsSync(path.join(ud(dir), ...r.照片[0].split('/'))), label + '：' + r.照片[0]);
    }
    // 归餐：4 餐各归各的，记成「加餐」的那一餐按钟点说成下午加餐；产品按钟点表算在哪一餐
    const book = ok(['ledger', '--data-dir', dir, '--日期', D]);
    assert.deepStrictEqual(book.已摄入.各餐.map((m) => m.餐次说法 || m.餐次), ['早餐', '午餐', '下午加餐', '晚餐'], label);
    assert.deepStrictEqual(book.已摄入.合计, { 能量: 13, 蛋白: 6, 碳水: 9, 脂肪: 4, 膳食纤维: 6 }, label);
    assert.deepStrictEqual(book.产品.已服用, { 深蓝: 3, 浅蓝: 4 }, label);
    assert.deepStrictEqual(book.产品合计份数, { 深蓝: 3, 浅蓝: 4 }, label);
    const view = viewData(dir);
    // 健康面板产品行不再带「算在 / 只计入全天」，核对产品、份数和顺序
    assert.deepStrictEqual(view.data.产品服用[D].map((p) => [p.产品, p.份数]), [
      ['浅蓝', 1], ['浅蓝', 1], ['浅蓝', 1], ['浅蓝', 1],
      ['深蓝', 1], ['深蓝', 1], ['深蓝', 1]
    ], label);
    // 快照：记录（逐条换成固定写法后排好序）、当日账本、查看页数据、派生/ 下的全部文件、外壳
    const derived = readTree(path.join(ud(dir), '派生'));
    snaps[label] = {
      rows: rows.map((r) => norm(JSON.stringify(r))).sort(),
      ledger: norm(JSON.stringify(book)),
      view: norm(view.js),
      derived: Object.keys(derived).sort().map((k) => k + '\n' + norm(derived[k])),
      shell: norm(view.html)
    };
  }
  // 快照不是空的：11 条记录；派生/ 里有当日账本、摘要、查看页数据
  assert.strictEqual(snaps.时间顺序.rows.length, 11);
  const derivedNames = snaps.时间顺序.derived.map((x) => x.split('\n')[0]);
  for (const name of ['账本/2026-12-03.json', '摘要/2026-12-03.md', '查看页数据.js', '目标.json']) assert.ok(derivedNames.includes(name), '派生/ 里应当有 ' + name);
  assert.deepStrictEqual(snaps.倒序, snaps.时间顺序, '倒着发和时间顺序发，结果相同');
  assert.deepStrictEqual(snaps.交错, snaps.时间顺序, '交错着发和时间顺序发，结果相同');
});

// 中文路径、带空格路径、Windows（CRLF 环境）下读写正常。
// ⑨ 和上面「Windows 环境」那一条测的是数据文件是 CRLF；这里测两件还没覆盖到的：
//   1. 插件自己的文件是 CRLF（在会自动转换行符的环境里检出，或被别的软件存过）：把技能目录整份拷到临时目录、文本文件全改成 CRLF，
//      用拷贝里的 bw.js 把建档、记餐（带照片）、记产品、更正、生成健康面板、校验各走一遍，结果和仓库里的脚本一样；
//   2. 手工造一个 CRLF 行结尾的饮食记录文件：读得出、数得对、校验得过，以后在后面接着写也没问题。
// 数据目录放在含中文和空格的路径下。三套测试整体挪到中文路径下跑，见 helpers.js 的 BWH_TEST_TMP。
test('插件自己的文件是 CRLF 时照常读写；手工造的 CRLF 饮食记录文件读得出、校验得过、以后接着写也没问题', (root) => {
  const pluginCopy = path.join(root, 'plugin');
  const copy = path.join(pluginCopy, 'skills', 'bwh-blueweight');
  let converted = 0;
  const clone = (from, to) => {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) {
      const a = path.join(from, name);
      const b = path.join(to, name);
      if (fs.statSync(a).isDirectory()) clone(a, b);
      else if (/\.(js|json|md|html)$/.test(name)) {
        fs.writeFileSync(b, fs.readFileSync(a, 'utf8').replace(/\r?\n/g, '\r\n'), 'utf8');
        converted += 1;
      } else fs.copyFileSync(a, b);
    }
  };
  clone(SKILL_DIR, copy);
  fs.mkdirSync(path.join(pluginCopy, '.claude-plugin'), { recursive: true });
  fs.copyFileSync(path.join(SKILL_DIR, '..', '..', '.claude-plugin', 'plugin.json'), path.join(pluginCopy, '.claude-plugin', 'plugin.json'));
  assert.ok(converted >= 30, '技能目录里的文本文件都拷了');
  const target = fs.readFileSync(path.join(copy, 'scripts', 'lib', 'targets.js'), 'utf8');
  assert.strictEqual(target.includes('\r\n'), true, '拷贝里确实是 CRLF');
  assert.strictEqual(target.replace(/\r\n/g, '').includes('\n'), false, '拷贝里只有 CRLF 一种行尾');
  const runCopy = (args, env) => {
    const r = spawnSync(process.execPath, [path.join(copy, 'scripts', 'bw.js'), ...args], { encoding: 'utf8', env: Object.assign({}, process.env, { BWH_NOW: NOW, BWH_SERVE_OFF: '1' }, env || {}) });
    const j = JSON.parse(r.stdout.trim());
    assert.strictEqual(j.ok, true, '拷贝里的脚本应当成功: ' + r.stdout.slice(0, 300));
    return j.data;
  };

  const dir = path.join(root, '中文 目录（CRLF）', 'BWH健康记录');
  const img = path.join(root, '午餐 原图.jpg');
  fs.writeFileSync(img, makeJpeg('2026:12:03 12:10:00', 'crlf-plugin'));
  runCopy(['user', 'new', '--data-dir', dir, '--昵称', '测试人']); // 多用户：先有一位当前用户（相当于拍过身份卡）
  runCopy(profileBaseArgs(dir));
  const meal = runCopy(mealArgs(dir, '午餐', 'CRLF 插件记的一餐', [3, 1, 1, 1, 1], ['--来源', '照片', '--照片', img, '--发生时间', '2026-12-03T12:10:00+08:00', '--时间来源', '用户说明'])).记录;
  assert.strictEqual(meal.照片[0], '照片/2026-12-03/1210_午餐_01.jpg');
  runCopy(servedArgs(dir, '浅蓝', '2026-12-03T15:30:00+08:00'));
  runCopy(['correct', '--data-dir', dir, '--id', meal.id, '--能量', '4']);
  runCopy(['validate', '--data-dir', dir]);
  // 用拷贝生成的查看页数据文件和 派生/ 下的文件，和用仓库里的脚本生成的逐字一样（拷贝只改了行尾）；
  // 外壳是用哪一份模板生成的就像哪一份：拷贝生成的是 CRLF，仓库里的脚本再生成一次就换回 LF 的模板
  runCopy(['view', '--data-dir', dir]);
  const withCopy = viewData(dir);
  const derivedCopy = readTree(path.join(ud(dir), '派生'));
  assert.strictEqual(withCopy.html.includes('\r\n'), true, '拷贝的模板是 CRLF，生成的外壳也是 CRLF');
  assert.strictEqual(withCopy.js.includes('\r'), false, '数据文件永远只用 LF');
  ok(['view', '--data-dir', dir]);
  const withRepo = viewData(dir);
  assert.deepStrictEqual(withRepo.js, withCopy.js);
  assert.deepStrictEqual(readTree(path.join(ud(dir), '派生')), derivedCopy);
  assert.strictEqual(withRepo.html, withCopy.html.replace(/\r\n/g, '\n'));

  // 手工造 CRLF 行结尾的饮食记录文件：把换行全改成 CRLF（文件末尾也以 CRLF 结束）
  const file = path.join(ud(dir), 'data', '饮食.jsonl');
  const lf = fs.readFileSync(file, 'utf8');
  const crlf = lf.replace(/\n/g, '\r\n');
  assert.strictEqual(lf.replace(/\n/g, '').includes('\r'), false, '脚本自己写出来的是 LF');
  fs.writeFileSync(file, crlf, 'utf8');
  // 两行都是 CRLF：连已更正的那一行一起读，是两条；平时列出的只有更正后的那一条
  assert.deepStrictEqual(ok(['list', '--data-dir', dir, '--类型', '饮食', '--含已更正']).记录.map((r) => [r.识别, r.估算.能量, r.当前状态]), [['CRLF 插件记的一餐', 3, '已更正'], ['CRLF 插件记的一餐', 4, '有效']]);
  assert.deepStrictEqual(ok(['list', '--data-dir', dir, '--类型', '饮食']).记录.map((r) => r.估算.能量), [4]);
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']).已摄入.合计.能量, 4);
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']).产品.已服用.浅蓝, 1);
  ok(['validate', '--data-dir', dir]);
  // 接着写：新的一行是 LF，文件里两种行尾混用；原来 CRLF 的两行照样读得出，新的一行没有粘在上一行后面
  ok(mealArgs(dir, '晚餐', 'CRLF 以后记的晚餐', [2, 1, 1, 1, 1], ['--发生时间', '2026-12-03T18:00:00+08:00', '--时间来源', '用户说明']));
  assert.strictEqual(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length, 3);
  assert.deepStrictEqual(ok(['list', '--data-dir', dir, '--类型', '饮食']).记录.map((r) => [r.识别, r.估算.能量]), [['CRLF 插件记的一餐', 4], ['CRLF 以后记的晚餐', 2]]);
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']).已摄入.合计.能量, 6);
  ok(['validate', '--data-dir', dir]);
});

function pageRenderedText(dir) {
  return renderViewPage(dir).day;
}

// ---------- 记一餐快捷做法（references/记一餐速查.md；原记一餐技能已并进主技能）----------
// 一条命令写完一餐：速查能照抄、报错能照着改、成功的返回里带回复要用的内容。
// 识别规则（识别步骤、自检原文、约 15% 的触发线、最多两次）不改，由下面的静态检查盯着。这一段的数都是假数。

// 把一行命令拆成参数：单引号、双引号包住的各算一个参数（Bash 和 PowerShell 的规矩一样）
function shellSplit(line) {
  const out = [];
  let cur = '';
  let quote = null;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        out.push(cur);
        cur = '';
      }
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

// 速查里 ```bash 代码块里的命令
function quickSamples() {
  return [...readSkill('references/记一餐速查.md').matchAll(/```bash\r?\n(node [^\r\n]+)\r?\n```/g)].map((m) => m[1]);
}

// 速查里「from」那一行往后的第一张表：[[名字, [值…]], …]。跳过表头；名字里的反引号去掉，值按「 / 」拆开
function tableAfter(text, from) {
  const ls = text.split(/\r?\n/);
  const start = ls.findIndex((l) => l.includes(from));
  assert.ok(start >= 0, '速查里缺少这一行：' + from);
  const sep = ls.findIndex((l, i) => i > start && l.startsWith('|---'));
  assert.ok(sep > start && sep <= start + 3, '速查里「' + from + '」后面应当是一张表');
  const out = [];
  for (const line of ls.slice(sep + 1)) {
    const m = /^\| (.+?) \| (.+?) \|\s*$/.exec(line);
    if (!m) break;
    out.push([m[1].replace(/`/g, ''), m[2].split(' / ')]);
  }
  return out;
}

// Git 自带的 Bash 在哪（样例要在 Bash 下真跑一遍）。Windows 上从 Git 的安装位置找，别的系统用 PATH 上的 bash
function findGitBash() {
  if (process.platform !== 'win32') return 'bash';
  const candidates = [];
  if (process.env.EXEPATH) candidates.push(path.join(process.env.EXEPATH, 'bash.exe'));
  const where = spawnSync('where', ['git'], { encoding: 'utf8' });
  for (const line of (where.stdout || '').split(/\r?\n/)) {
    let d = path.dirname(line.trim());
    for (let i = 0; i < 3 && d; i++) {
      candidates.push(path.join(d, 'bash.exe'), path.join(d, 'bin', 'bash.exe'), path.join(d, 'usr', 'bin', 'bash.exe'));
      d = path.dirname(d);
    }
  }
  return candidates.find((p) => fs.existsSync(p)) || null;
}

test('记一餐速查：入口指向它；要写的句子都在；自检原文和细则一字不差；枚举值和 schema 一致；识别步骤是 12 步的合并做法（4 步）加一轮追问并预检', (root) => {
  const quick = readSkill('references/记一餐速查.md');
  const skill = readSkill('SKILL.md');
  const nutrition = readSkill('project/营养卡.md');
  const lines = (text) => text.split(/\r?\n/);
  const need = (text, s, where) => assert.ok(text.includes(s), where + ' 里缺少：「' + s + '」');

  // 开头一行状态；入口的卡片表指向它，正文里写明记一餐只读它、不读 scripts/
  const statusLine = lines(quick).find((l) => l.includes('**状态：'));
  assert.ok(statusLine && statusLine.includes('已开放'), '速查开头应当有一行「状态：已开放」');
  const row = lines(skill).find((l) => l.startsWith('| 营养卡 |'));
  assert.ok(row && row.includes('`references/记一餐速查.md`') && row.includes('`project/营养卡.md`'), '入口卡片表的营养卡一行应当列出速查和细则');
  // 0.3.14 守卫话术迁移：分流段去重（「营养卡记一餐（拍饭、食物照片，或者用文字说记一餐）只读…」一句
  // 与前半句重复，D 类删掉）——原来钉重复句的那条断言反转为钉去重，条数不变
  for (const s of ['**记一餐分流（最先看）**', '只读 `references/记一餐速查.md` 这一份，照它做，不加载其他 references', '**记一餐时不读 `scripts/`**', '命令格式以 `references/记一餐速查.md` 为准']) need(skill, s, 'SKILL.md');
  assert.strictEqual(skill.includes('营养卡记一餐（拍饭、食物照片，或者用文字说记一餐）只读'), false, 'SKILL.md 分流段的重复句应当已删（D 类）；删错了就是分流句本身丢了');

  // 要写进速查的句子
  for (const s of [
    '**记录时不读 `scripts/`、schema、`config/`。命令格式以本文件为准。**',
    '速查和原文冲突时以原文为准',
    '按报错改一次重试；第二次仍失败，告诉用户并停，不读代码。',
    '「一份」',
    '按你掌握的《中国居民膳食指南（2022）》标准份直接估，不查文件、不上网；拿不准的按最接近的整份或半份记',
    '只在用户报了连锁店或外卖平台上的店名、菜名时可以查资料，最多一次；查不到或和看图冲突，以看图为准',
    '「再看一遍照片」指看对话里已经有的这张图，不用工具裁切、放大或重新读取照片文件。',
    '热量折算心算完成，不调脚本、不调计算工具。',
    '占位符换成你自己估的数' // 样例的营养数全是占位符
  ]) need(quick, s, '速查');
  // 什么情况才去读原文（0.3.16 起这一节开头写明「只有这几种情况」），别的情况不读
  for (const s of ['什么时候才去读细则', '只有这几种情况', '共餐', '一餐分几次吃', '更正', '多张照片合并', '深蓝、浅蓝的包装', '药片、保健品、补剂', '晚餐后用户确认了「今天就这些了」', '这一餐吃了什么？发照片或者说一说都行']) need(quick, s, '速查');

  // 自检原文：细则里从「- **自检**」到「这一餐没有记。」那一段，速查里逐行都有、一字不差、顺序相同。
  // 细则里那段没有改字，约 15% 的触发线、最多两次都在里面。心算的两句跟在这一段后面
  const selfCheckBlock = (text) => {
    const ls = lines(text);
    const start = ls.findIndex((l) => l.startsWith('- **自检**'));
    assert.ok(start >= 0, '找不到自检那一段');
    const end = ls.findIndex((l, i) => i > start && l.includes('这一餐没有记。'));
    assert.ok(end > start, '找不到自检那一段的结尾');
    return { block: ls.slice(start, end + 1), end };
  };
  const block = selfCheckBlock(nutrition);
  assert.ok(block.block.length >= 8, '细则里自检那一段的行数不对');
  const quickBlock = selfCheckBlock(quick);
  assert.deepStrictEqual(quickBlock.block, block.block, '速查里的自检原文和细则不一致');
  const qLines = lines(quick);
  assert.ok(qLines[quickBlock.end + 1].includes('「再看一遍照片」指看对话里已经有的这张图'), '心算的两句要跟在自检原文后面');
  assert.ok(qLines[quickBlock.end + 2].includes('热量折算心算完成，不调脚本、不调计算工具'), '心算的两句要跟在自检原文后面');

  // 识别步骤是填空表做法（0.3.16，v1.0 §4.6）：模型只做「看」，每样食物一行；4 步一遍做完，回复里不展示。
  // 原 12 步的内容一项不少，按句子抽查
  const stepStart = qLines.findIndex((l) => l.startsWith('## 识别步骤'));
  const stepEnd = qLines.findIndex((l, i) => i > stepStart && l.startsWith('## '));
  const steps = qLines.slice(stepStart, stepEnd).filter((l) => /^\d+\. /.test(l));
  assert.deepStrictEqual(steps.map((l) => /^\d+\. \*\*(.+?)\*\*/.exec(l)[1]), ['看全、数清', '先看盘子', '认不准的先不认定', '营养估值'], '速查里的识别步骤是填空表后的 4 步，一步一行');
  assert.ok(qLines[stepStart].includes('回复里不展示'), '识别步骤不在回复里展开');
  assert.ok(qLines[stepStart].includes('填空表'), '识别步骤是填空表（模型只做「看」）');
  const quickSteps = qLines.slice(stepStart, stepEnd).join('\n');
  for (const s of ['每样食物一行', '混合菜拆成主要成分', '太暗、太糊就请用户重拍', '先数清个数', '先数总数', '放进追问，不要直接认定', '海带、木耳、紫菜', '参照《中国食物成分表》', '优先读表', '其他营养素不估', '标「推定」；用户说明的覆盖推定', '比例尺按顺序找', '不用餐后照片做前后对比', '默认全吃', '每次必传', '--进食比例']) {
    assert.ok(quickSteps.includes(s), '识别步骤里缺少原 12 步的内容：「' + s + '」');
  }
  // 一轮追问、答完不重想整餐；时间不在追问里（0.3.16：一律收到消息的时间，用户说了照实传参）
  for (const s of ['一餐最多一轮，问完就写入', '**问完这一轮就写入；不允许再问第二轮**', '时间不在追问里', '**用户答完不重想整餐**', '只改答案影响到的单品行，再照「自检」心算一次，直接写入', 'eaten_amount_required']) {
    assert.ok(quick.includes(s), '速查追问一节缺少：「' + s + '」');
  }
  // 多张照片餐次锁死（0.3.16，v1.0 §4.6；0.3.16 二批裁定①加写入门）：命令返回确认问句、占追问一个名额、
  // 不写入；只有用户原话带餐次字样（--餐次 + --餐次来源）才直接写入，不得按照片内容自判餐次
  for (const s of ['2 张及以上照片、用户没说餐次', '这一问占 3 个名额里的一个', '用户不答就按默认分开调', '同一餐的合并成一次 `meal add`', '不同餐的分开调', '--餐次来源', '不要按照片内容自己判餐次']) {
    assert.ok(quick.includes(s), '速查餐次锁死一节缺少：「' + s + '」');
  }
  // 记一餐不跑预检（0.3.16：时间一律是收到消息的时间，没有要预检的东西）；只有钟点还没到这一种要问时间
  assert.ok(quick.includes('也不跑预检命令'), '速查写明记一餐不跑预检命令');
  assert.ok(quick.includes('需要问时间'), '用户只说了还没到的钟点时，照返回的「需要问时间」问一句');
  assert.strictEqual(quick.includes('需要确认日期'), false, '0.3.16 起没有「需要确认日期」这一层');
  // 模型曾把样例里的路径占位符原样照抄发出去，被权限检查拦下，多跑了一次失败的命令。
  // 速查要教替换：<本技能目录> 换成这份速查所在技能的真实绝对路径
  for (const s of ['`<本技能目录>` 换成真实的绝对路径', '换成真实的绝对路径', '原样发出去权限检查过不了']) {
    assert.ok(quick.includes(s), '速查里缺少样例占位的替换说明：「' + s + '」');
  }
  // 主技能自己的 bw.js 样例也要教同样的替换
  for (const s of ['本技能目录', '换成真实的绝对路径', '原样发出去权限检查过不了']) {
    assert.ok(skill.includes(s), 'SKILL.md 里缺少 <本技能目录> 的替换说明：「' + s + '」');
  }
  // 聚餐怎么提问——份量压成一句、没答按人数平分、三问范例；不再按菜逐样问份量
  for (const s of [
    '这桌是几个人吃的？您大概吃了几分之一，哪样特别多或没吃，说一下就行。',
    '人数和自己吃了多少算**一个问题**',
    '每个单品按 1 ÷ 人数 记',
    '`--进食比例`',
    '`--份量依据`',
    '按人数平分（推定）',
    '**第一题必须是份量**',
    '不许先问认食物',
    '不按菜逐样问'
  ]) need(quick, s, '速查');
  assert.strictEqual(quick.includes('再问自己吃了几个'), false, '速查不按菜逐样问份量，旧的「再问自己吃了几个」要删掉');
  // 时间和餐次（0.3.16 新节）：脚本定、用户没说就什么都不传
  for (const s of ['时间一律用收到消息的时间', '日界线是凌晨 4 点', '1 张照片（或文字）= 当餐', '什么都没说就什么都不传', '`--钟点`']) need(quick, s, '速查');
  // 回复部分——照抄「回复稿」四句的后三句（v1.0 §4.6：确认句助手自己写；不带免责声明、搭配行、「接下来怎么吃」）
  for (const s of ['照抄 `回复稿`', '逐句照抄，不改写、不删句、不调换顺序', '不带免责声明、不带搭配行、不带「接下来怎么吃」', '加餐只有能量一句', '不说触发线的数', '不另加饮食建议或产品建议', '记为哪天的哪一餐']) need(quick, s, '速查');
  // 记一餐已并进主技能（09f）：bwh-meal 技能删除、速查移到 references/；effort: medium 沿用；
  // description 带记一餐触发词；分流写在正文开头。不再有单独的技能交接（原来的 Skill 工具调用省掉，记一餐少一次调用）
  assert.strictEqual(fs.existsSync(path.join(SKILL_DIR, '..', 'bwh-meal')), false, 'skills/bwh-meal/ 应当已经删除');
  assert.strictEqual(fs.existsSync(path.join(SKILL_DIR, 'project', '营养卡速查.md')), false, 'project/营养卡速查.md 应当已移到 references/记一餐速查.md');
  assert.ok(fs.existsSync(path.join(SKILL_DIR, 'references', '记一餐速查.md')), 'references/记一餐速查.md 应当存在');
  const skillFm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(skill);
  assert.ok(/(?:^|\n)effort: medium\r?\n/.test(skillFm[1]), '主技能的 effort 应当是 medium（记一餐沿用拆分前的推理档位）');
  const desc = /(?:^|\n)description:[ \t]*(.+)/.exec(skillFm[1])[1];
  for (const s of ['拍饭', '食物照片', '营养卡', '记一餐']) assert.ok(desc.includes(s), 'SKILL.md 的 description 里缺少记一餐触发词：「' + s + '」');
  for (const s of ['**记一餐分流（最先看）**', '不加载其他 references', '建档、看当天吃得怎么样、产品打卡、给建议、更正记录不走这一步']) need(skill, s, 'SKILL.md');
  // 全插件不再出现 bwh-meal（技能已合并；防止旧引用残留在文档、脚本或配置里）
  const walkFiles = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(d, e.name);
    return e.isDirectory() ? walkFiles(p) : [p];
  });
  for (const p of walkFiles(path.join(SKILL_DIR, '..', '..'))) {
    assert.strictEqual(fs.readFileSync(p, 'utf8').includes('bwh-meal'), false, '插件里不应再出现 bwh-meal：' + p);
  }

  // 枚举值和 schema 一致。--时间来源 现在只教「用户说明 / 推定」两种（「照片时间」「按餐次推定」是旧数据的
  // 来源、不再产生，速查写明不要传），都在 schema 的枚举里
  const schema = JSON.parse(readSkill('config/schema.json'));
  const scriptEnum = Object.fromEntries(tableAfter(quick, '传给脚本的：'));
  assert.deepStrictEqual(scriptEnum['--餐次'], schema.枚举.餐次, '餐次枚举和 schema 不一致');
  assert.deepStrictEqual(scriptEnum['--时间来源'], ['用户说明', '推定'], '时间来源速查里只教 用户说明 / 推定 两种');
  for (const k of ['用户说明', '推定']) assert.ok(schema.枚举.时间来源.includes(k), 'schema 的时间来源枚举里应当有：' + k);
  assert.deepStrictEqual(Object.fromEntries([['--餐次', scriptEnum['--餐次']], ['类别份数的五个参数', scriptEnum['类别份数的五个参数']], ['--提交方式', scriptEnum['--提交方式']], ['--蛋白节点', scriptEnum['--蛋白节点']], ['--照片类别', scriptEnum['--照片类别']], ['--折算来源', scriptEnum['--折算来源']]]), {
    '--餐次': schema.枚举.餐次,
    '类别份数的五个参数': Object.keys(schema.记录.饮食.专有字段.分类.字段),
    '--提交方式': schema.枚举.提交方式,
    '--蛋白节点': schema.枚举.蛋白节点,
    '--照片类别': schema.枚举.照片类别,
    '--折算来源': schema.枚举.折算来源
  }, '速查里传给脚本的枚举值和 schema.json 不一致');
  // 填表时自己用的分法照细则的单品表抄在这里。细则不在插件里，这里照抄一份对着（把握就是旧的「置信度」）
  assert.deepStrictEqual(Object.fromEntries(tableAfter(quick, '填表时自己用的分法')), {
    '单品的类别': ['蛋白类', '主食', '蔬菜', '水果', '乳制品', '油脂', '饮品', '零食', '其他'],
    '做法': ['生食', '蒸煮', '炖焖', '炒', '煎', '炸', '烤', '红烧', '凉拌', '汤', '未知'],
    '份量依据': ['餐具', '手', '卡片', '标签', '用户说明', '推定'],
    '把握（就是旧的「置信度」）': ['高', '中', '低'],
    '估算来源': ['模型', '标签', '用户说明'],
    '输入方式': ['照片', '文字描述', '营养成分表', '混合']
  }, '速查里识别时用的分法和细则不一致');

  // 「一份」「查资料」两句照速查原话同步进细则，查资料那条加了「最多一次」。
  // 这里逐字核对：同一句话在速查和细则里一字不差
  const syncSentences = [
    '按你掌握的《中国居民膳食指南（2022）》标准份直接估，不查文件、不上网；拿不准的按最接近的整份或半份记',
    '只在用户报了连锁店或外卖平台上的店名、菜名时可以查资料，最多一次；查不到或和看图冲突，以看图为准'
  ];
  for (const s of syncSentences) {
    need(quick, s, '速查');
    need(nutrition, s, 'project/营养卡.md');
  }
  need(nutrition, '用户报了店名、菜名的照记', 'project/营养卡.md');
  assert.strictEqual(nutrition.includes('模型可以自行查资料'), false, 'project/营养卡.md 的查资料那一条已换成「最多一次」的说法，旧的「可以自行查资料」要删掉');
  // 速查里不带 work/ 路径、不重复写卡片编号、不写 --自检-… 这种省略的参数名
  assert.strictEqual(quick.includes('work/'), false, '速查里不要带 work/ 路径');
  assert.strictEqual(/BWH-BLUEWEIGHT-0\d/.test(quick), false, '速查里不重复写卡片编号');
  assert.strictEqual(quick.includes('--自检-…'), false, '速查里的参数名要写全');
});

test('速查里的样例照抄就能用：营养数全是占位符、一个假数都不留（防锚定）；两条 meal add 样例不带时间参数（0.3.16 起时间由脚本定）、没有预检样例；Git Bash 和 PowerShell 5.1 下带引号的值都不被吞', (root) => {
  const samples = quickSamples();
  assert.strictEqual(samples.length, 2, '速查里应当有两条样例命令：meal add 两条（自检没触发、触发了第二次评估各一条）；0.3.16 起不再有预检样例');
  const addHead = 'node "<本技能目录>/scripts/bw.js" meal add ';
  const adds = samples.filter((c) => c.startsWith(addHead));
  assert.strictEqual(adds.length, 2, 'meal add 样例应当是两条');
  assert.ok(!samples.some((c) => c.includes('meal precheck')), '0.3.16 起速查不教预检（时间一律是收到消息的时间）');
  const required = ['--餐次', '--识别', '--来源', '--份量状态', '--自检-触发第二次'];
  const PLACEHOLDERS = ['<能量>', '<能量2>', '<蛋白>', '<蛋白2>', '<碳水>', '<碳水2>', '<脂肪>', '<脂肪2>', '<膳食纤维>', '<膳食纤维2>', '<蛋白类>', '<主食>', '<蔬菜>', '<水果>', '<乳制品>', '<第一次能量>', '<第一次蛋白>', '<第二次能量>', '<第二次蛋白>'];
  const argvs = adds.map((cmd) => {
    assert.ok(cmd.startsWith(addHead), '样例要以 node "<本技能目录>/scripts/bw.js" meal add 开头：' + cmd.slice(0, 80));
    // 占位符不是数：样例命令里一个数字都不该有（照片路径、识别、单品行里也不带数字）。
    // <…> 占位符先剥掉再扫（<能量2> 的 2 是序号不是假数；防锚定防的是数字被当营养值照抄）
    assert.strictEqual(/[0-9]/.test(cmd.replace(/<[^>]*>/g, '')), false, '样例命令里不应出现任何数字（营养数已改成占位符）：' + cmd.slice(0, 160));
    const argv = shellSplit(cmd);
    for (const f of required) assert.ok(argv.includes(f), '样例里缺少必填参数 ' + f);
    assert.strictEqual(argv.includes('--data-dir'), false, '样例里不传 --data-dir');
    // 0.3.16 起不教时间参数：时间用户说了才传，样例（用户没说）不传
    assert.strictEqual(argv.includes('--发生时间'), false, '样例不传 --发生时间（时间由脚本按收到消息的时间定）');
    assert.strictEqual(argv.includes('--时间来源'), false, '样例不传 --时间来源');
    // 合计参数不再出现在样例里：传了 --单品 就由脚本加总
    for (const f of ['--能量', '--蛋白', '--碳水', '--脂肪', '--膳食纤维']) assert.strictEqual(argv.includes(f), false, '样例里不该有合计参数 ' + f);
    return argv;
  });
  // 两条 meal add 都是两个单品（--单品 两次）；单品行是 8～9 格竖线分隔
  const val = (argv, f) => argv[argv.indexOf(f) + 1];
  for (const argv of argvs) {
    assert.strictEqual(argv.filter((x) => x === '--单品').length, 2, '样例应当有两条 --单品');
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] === '--单品') {
        const cells = argv[i + 1].split('|');
        assert.ok(cells.length >= 8 && cells.length <= 9, '单品行是 名称|份量|能量|蛋白|膳食纤维|碳水|脂肪|把握|拿不准在哪（最后一格选填）：' + argv[i + 1]);
      }
    }
  }
  assert.deepStrictEqual(argvs[0].slice(argvs[0].indexOf('--自检-触发第二次')), ['--自检-触发第二次', 'false']);
  assert.deepStrictEqual(argvs[1].slice(argvs[1].indexOf('--自检-触发第二次')), ['--自检-触发第二次', 'true', '--自检-第一次能量', '<第一次能量>', '--自检-第一次蛋白', '<第一次蛋白>', '--自检-第二次能量', '<第二次能量>', '--自检-第二次蛋白', '<第二次蛋白>']);
  // 出现的占位符都在登记表里，没有别的写法（单品行里的占位符逐个拆开查）
  for (const argv of argvs) {
    for (let i = 0; i < argv.length; i++) {
      if (argv[i].startsWith('--') && argv[i + 1] && argv[i + 1].includes('<')) {
        const tokens = argv[i + 1].match(/<[^>]+>/g) || [];
        for (const tk of tokens) assert.ok(PLACEHOLDERS.includes(tk), '样例里出现了没登记的占位符：' + tk);
      }
    }
  }

  // 「照抄真跑」：先把占位符替换成测试数再跑。测试数是原来的那组假数（只活在测试里，速查里已经没有）；
  // 折算的能量（细则自检用的四个系数）和估的能量差不到约 15%；<本技能目录> 换成仓库里这个技能的真实绝对路径
  const skillDir = SKILL_DIR.replace(/\\/g, '/');
  const cats = { '<蛋白类>': '1.5', '<主食>': '2', '<蔬菜>': '0', '<水果>': '0', '<乳制品>': '0' };
  const tables = [
    Object.assign({ '<能量>': '500', '<蛋白>': '25', '<碳水>': '60', '<脂肪>': '15', '<膳食纤维>': '5', '<能量2>': '200', '<蛋白2>': '30', '<碳水2>': '5', '<脂肪2>': '8', '<膳食纤维2>': '0' }, cats),
    Object.assign({ '<能量>': '650', '<蛋白>': '25', '<碳水>': '70', '<脂肪>': '22', '<膳食纤维>': '4', '<能量2>': '250', '<蛋白2>': '28', '<碳水2>': '8', '<脂肪2>': '6', '<膳食纤维2>': '0', '<第一次能量>': '800', '<第一次蛋白>': '20', '<第二次能量>': '650', '<第二次蛋白>': '25' }, cats)
  ];
  const fill = (cmd, table) => cmd.replace(/<[^>]+>/g, (ph) => {
    if (ph === '<本技能目录>') return skillDir;
    if (!(ph in table)) throw new Error('样例里的占位符没有测试数：' + ph);
    return table[ph];
  });
  const filled = samples.map((cmd, i) => fill(cmd, tables[i]));
  const kcal = ([e, p, c, f, fi]) => p * 4 + c * 4 + f * 9 + fi * 2;
  for (const argv of filled.map((cmd) => shellSplit(cmd))) {
    const n = ['--蛋白', '--碳水', '--脂肪', '--膳食纤维'].map((f) => 0); // 占位：单品行里的数在表格里，校验放在下面
  }
  // 单品行测试数自己要对得上：折算和估的差不到约 15%（每条 --单品 逐行校验后求和）。
  // 单品行是 名称|份量|能量|蛋白|膳食纤维|碳水|脂肪|…（0.3.16 填空表列序）：这里重排成 折算用的 [能量,蛋白,碳水,脂肪,纤维]
  for (const cmd of filled) {
    const argv = shellSplit(cmd);
    const rows = [];
    for (let i = 0; i < argv.length; i++) if (argv[i] === '--单品') rows.push(argv[i + 1].split('|'));
    const sum = rows.reduce((acc, r) => acc.map((v, j) => v + Number(r[[2, 3, 5, 6, 4][j]] || 0)), [0, 0, 0, 0, 0]);
    assert.ok(Math.abs((kcal(sum) / sum[0]) - 1) < 0.15, '替换用的测试数自己要对得上：折算和估的差不到约 15%');
  }

  // 照抄了真跑一遍：照片换成一张文件名带空格的中文测试照片，数据目录（名字也带空格）用 --data-dir 指到临时目录。
  // 「现在」定在下午 1 点；样例没传时间 → 脚本按收到消息的时间（13:00）记、标推定；餐次样例里显式传了 午餐
  const photo = path.join(root, '午饭 照片.jpg');
  fs.writeFileSync(photo, makeJpeg('2026:12:04 12:10:00', 'quick-sample'));
  const placeholder = "'C:/Users/用户名/Pictures/lunch.jpg'";
  for (const cmd of samples) assert.ok(cmd.includes(placeholder), '样例里的照片路径应当是 ' + placeholder);
  const env = Object.assign({}, process.env, { BWH_NOW: '2026-12-04T13:00:00+08:00' });
  delete env.BWH_DATA_DIR;
  const bash = findGitBash();
  assert.ok(bash, '找不到 Git Bash，没法验证样例在 Bash 下的引号');
  const shells = [
    ['Git Bash', (cmd) => spawnSync(bash, ['--noprofile', '--norc', '-c', cmd], { encoding: 'utf8', env })]
  ];
  if (process.platform === 'win32') shells.push(['PowerShell 5.1', (cmd) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd + '; exit $LASTEXITCODE'], { encoding: 'utf8', env })]);
  for (const [name, run] of shells) {
    filled.forEach((cmd, i) => {
      const dir = path.join(root, '样例数据 ' + (i + 1) + ' ' + name);
      // 多用户：meal add 是写入命令，先在这个数据目录里建一位用户（相当于拍过身份卡），和引导一致
      const mk = run('node "' + path.join(SKILL_DIR, 'scripts', 'bw.js') + '" user new --data-dir "' + dir + '" --昵称 测试人');
      assert.strictEqual(mk.status, 0, name + ' 下建用户应当成功：' + (mk.stdout || '').slice(0, 300));
      assert.strictEqual(JSON.parse(mk.stdout.trim()).ok, true, mk.stdout.slice(0, 300));
      const full = cmd.replace(placeholder, "'" + photo.replace(/\\/g, '/') + "'") + ' --data-dir "' + dir + '"';
      const r = run(full);
      assert.strictEqual(r.status, 0, name + ' 下样例 ' + (i + 1) + ' 应当成功，却退出 ' + r.status + '\nstdout: ' + (r.stdout || '').slice(0, 600) + '\nstderr: ' + (r.stderr || '').slice(0, 600));
      const j = JSON.parse(r.stdout.trim());
      assert.strictEqual(j.ok, true, name + ' 下样例 ' + (i + 1) + ' 的返回：' + r.stdout.slice(0, 300));
      // 两条都真写入：时间一律按收到消息的时间（13:00）标推定，餐次用样例里传的 午餐
      assert.strictEqual(j.data.记录.时间来源, '推定', name + ' 样例 ' + (i + 1) + ' 按收到时间推定');
      assert.strictEqual(j.data.记录.餐次, '午餐', name + ' 样例 ' + (i + 1) + ' 餐次照样例传的写');
      assert.ok(Array.isArray(j.data.记录.照片) && j.data.记录.照片.length === 1, '照片照存');
      assert.strictEqual(j.data.回复稿.length >= 1, true, '返回带回复稿');
    });
  }
});test('记一餐的返回里带回复要用的内容：「这一餐」的合计、类别份数、缺的类别和这一餐的槽，「当日」的全天判断和 bw ledger 的一样；加餐、睡前、目标算不出来各是一种；账算不出来也不影响已写入的记录', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const now = { BWH_NOW: NOW };
  const at = (h) => D4 + 'T' + String(h).padStart(2, '0') + ':00:00+08:00';
  const ledgerOf = (d) => ok(['ledger', '--data-dir', d, '--日期', D4], now).全天判断;
  ok(courseProfileArgs(dir), now);

  // 午餐：两个单品，有蛋白类和主食、没有蔬菜
  const lunch = ok(mealArgs(dir, '午餐', '米饭一碗；清蒸鲈鱼半条', [650, 25, 70, 22, 4], ['--发生时间', at(12), '--时间来源', '用户说明', '--蛋白类', '1.5', '--主食', '2']), now);
  assert.deepStrictEqual(lunch.这一餐, {
    能量: 650, 蛋白: 25,
    类别份数: { 蛋白类: 1.5, 主食: 2, 蔬菜: 0, 水果: 0, 乳制品: 0 },
    缺的类别: ['蔬菜'],
    槽: { 能量: lunch.这一餐.槽.能量, 蛋白: lunch.这一餐.槽.蛋白, 纤维: lunch.这一餐.槽.纤维 },
    槽的说明: null
  });
  // 槽的三项都是脚本用的字
  for (const k of ['能量', '蛋白', '纤维']) assert.ok(['在槽里', '没满', '溢出', '高于上限'].includes(lunch.这一餐.槽[k]), '槽的 ' + k + ' 应当是状态用词，现在是：' + lunch.这一餐.槽[k]);
  // 当日 = 这一天的「全天判断」，和 bw ledger 返回的是同一个对象；这一餐的槽就是其中午餐那一格
  assert.deepStrictEqual(lunch.当日, { 日期: D4, 全天判断: ledgerOf(dir) });
  for (const k of ['能量', '蛋白', '纤维']) assert.strictEqual(lunch.这一餐.槽[k], lunch.当日.全天判断.节点.午餐[k]);
  // 原来就有的键都还在
  for (const k of ['记录', '文件', '归属日期', '归到', '算在', '记在', '只计入全天', '查看页已更新', '查看页', '这一餐', '当日']) assert.ok(k in lunch, '返回里缺少 ' + k);
  assert.strictEqual(lunch.记在, '今天午餐');
  assert.strictEqual(lunch.只计入全天, false);

  // 同一顿午餐再记一大碗：午餐这一格是两餐加起来的状态
  const big = ok(mealArgs(dir, '午餐', '大碗牛肉面', [3000, 120, 300, 100, 6], ['--发生时间', at(12), '--时间来源', '用户说明', '--主食', '3', '--蛋白类', '3', '--蔬菜', '1']), now);
  assert.strictEqual(big.这一餐.槽.能量, '溢出');
  assert.deepStrictEqual(big.这一餐.缺的类别, []);
  assert.strictEqual(big.这一餐.槽.能量, ledgerOf(dir).节点.午餐.能量);
  assert.strictEqual(lunch.当日.全天判断.节点.午餐.能量, '没满', '第一餐返回里的状态是那时候的，不跟着变（存的是当时的返回）');

  // 睡前：只看蛋白
  const night = ok(mealArgs(dir, '睡前', '一杯牛奶', [200, 8, 20, 8, 0], ['--发生时间', at(23), '--时间来源', '用户说明', '--乳制品', '1']), now);
  assert.deepStrictEqual(Object.keys(night.这一餐.槽), ['蛋白']);
  assert.strictEqual(night.这一餐.槽.蛋白, ledgerOf(dir).节点.睡前.蛋白);
  assert.ok(night.这一餐.槽的说明.includes('睡前'), '睡前那一餐要带一句说明');
  assert.strictEqual(night.记在, '今天睡前');

  // 加餐：只计入全天，不进任何一槽
  const snack = ok(mealArgs(dir, '加餐', '一个苹果', [80, 0, 20, 0, 2], ['--发生时间', at(15), '--时间来源', '用户说明', '--水果', '1']), now);
  assert.strictEqual(snack.只计入全天, true);
  assert.strictEqual(snack.这一餐.槽, null);
  assert.ok(snack.这一餐.槽的说明.includes('只计入全天'), '加餐要带一句说明');
  assert.deepStrictEqual(snack.当日, { 日期: D4, 全天判断: ledgerOf(dir) });

  // 目标算不出来（档案的性别没填）：槽是 null，说明照账本的；当日、合计、类别份数照常
  const dir2 = path.join(root, '算不出目标');
  ok(profileBaseArgs(dir2), now);
  const none = ok(mealArgs(dir2, '午餐', '午饭', [400, 20, 50, 12, 4], ['--发生时间', at(12), '--时间来源', '用户说明']), now);
  assert.strictEqual(none.这一餐.槽, null);
  assert.deepStrictEqual(none.这一餐.类别份数, { 蛋白类: 0, 主食: 0, 蔬菜: 0, 水果: 0, 乳制品: 0 });
  assert.deepStrictEqual(none.这一餐.缺的类别, ['蛋白类', '主食', '蔬菜']);
  assert.strictEqual(none.当日.全天判断.已做全天判断, false);
  assert.strictEqual(none.这一餐.槽的说明, none.当日.全天判断.说明);
  assert.ok(typeof none.这一餐.槽的说明 === 'string' && none.这一餐.槽的说明.length > 0, '算不出目标时要带一句说明');
  // 连档案都没有
  const dir3 = path.join(root, '没有档案');
  const noProfile = ok(mealArgs(dir3, '晚餐', '晚饭', [400, 20, 50, 12, 4], ['--发生时间', at(18), '--时间来源', '用户说明']), now);
  assert.strictEqual(noProfile.这一餐.槽, null);
  assert.strictEqual(noProfile.这一餐.槽的说明, noProfile.当日.全天判断.说明);
  assert.deepStrictEqual(noProfile.当日, { 日期: D4, 全天判断: ledgerOf(dir3) });

  // 默认的「正常减重」放不下时，脚本按「体重维持」算，
  // 记一餐的返回里带「默认档说明」，全天判断照做；档案正常的人返回里这一项是 null
  const dirSlot = path.join(root, '默认档放不下');
  const slotArgs = courseProfileArgs(dirSlot).map((s) => (s === '160' ? '175' : s === '有规律运动' ? '没有规律运动' : s));
  ok(slotArgs, now);
  const fallback = ok(mealArgs(dirSlot, '午餐', '午饭', [400, 20, 50, 12, 4], ['--发生时间', at(12), '--时间来源', '用户说明']), now);
  assert.ok(fallback.默认档说明 && fallback.默认档说明.startsWith('「正常减重」这一档'), fallback.默认档说明);
  assert.ok(fallback.默认档说明.includes('加速减重'));
  // 全天判断做真的判断：能量有槽的状态，不再是一句「算不了」的说明（确认「今天就这些了」由用户说，这里还没确认）
  assert.ok(['在槽里', '没满', '溢出'].includes(fallback.当日.全天判断.能量), '回退以后全天判断做真的判断：' + fallback.当日.全天判断.能量);
  assert.strictEqual(lunch.默认档说明, null, '默认档在的人返回里不带这句');

  // 脚本算这一天的账时出错（参数文件读不到）：记录照常写入，返回里不带槽和当日，带一句说明
  const dir4 = path.join(root, '账算不出来');
  ok(courseProfileArgs(dir4), now);
  const still = ok(mealArgs(dir4, '午餐', '午饭', [400, 20, 50, 12, 4], ['--发生时间', at(12), '--时间来源', '用户说明']), Object.assign({ BWH_PARAMS_FILE: path.join(root, '没有这个参数文件.json') }, now));
  assert.strictEqual(still.当日, null);
  assert.strictEqual(still.这一餐.槽, null);
  assert.ok(still.这一餐.槽的说明.includes('脚本算这一天的账时出错了') && still.这一餐.槽的说明.includes('记录已经写入'), still.这一餐.槽的说明);
  assert.deepStrictEqual(still.这一餐.缺的类别, ['蛋白类', '主食', '蔬菜']);
  assert.strictEqual(still.记在, '今天午餐');
  assert.strictEqual(fs.readFileSync(path.join(ud(dir4), 'data', '饮食.jsonl'), 'utf8').trim().split('\n').length, 1, '记录应当已经写进去');
});

// 用药开场、默认档回退、三处「暂未覆盖」文案。
// 对话层测不了，这里把规则原文钉住；targets.js / ledger.js 里那几句人话的行为在 tests/营养卡/run.js 和上面记一餐的测试里。
test('静态检查：触发说明覆盖用药话题；用药决策不给倾向性意见、不写进助手记忆；三处「暂未覆盖」后面都跟人话；默认档回退写进三份细则', () => {
  const skill = readSkill('SKILL.md');
  const identity = readSkill('project/身份卡.md');
  const nutrition = readSkill('project/营养卡.md');
  const quick = readSkill('references/记一餐速查.md');
  const need = (text, s, where) => assert.ok(text.includes(s), where + ' 里缺少：「' + s + '」');

  // 技能的触发说明要覆盖用药话题，这类消息也能加载技能，免责语才说得出口
  const desc = /^description:[ \t]*(.+)$/m.exec(skill)[1];
  for (const s of ['要记录用药', '提到用药', 'GLP-1', '药物加减量']) {
    assert.ok(desc.includes(s), 'SKILL.md 的触发说明里缺少：「' + s + '」');
  }
  // 用药决策只指向医生：不给倾向性意见，也不给按情况分档的方案
  need(skill, '一律回答「这需要开药医生判断」', 'SKILL.md');
  need(skill, '不给倾向性意见：不说「可能需要减」「可以先加到」这类话，也不给按情况分档的方案', 'SKILL.md');
  // 助手自己的记忆也不写
  need(skill, '不写入数据（也不写进助手自己的记忆）', 'SKILL.md');
  need(skill, '不记录（也不写进助手自己的记忆）', 'SKILL.md');

  // 三处「暂未覆盖」：保留这个词，后面跟一句大白话——哪一项没覆盖、现在还能做什么，不带内部参数名
  need(skill, '这项功能还在开发中，暂未覆盖：这张卡记的内容还记不了。饮食记录和深蓝、浅蓝的打卡不受影响，照常用就行。', 'SKILL.md');
  need(nutrition, '缺了就照脚本返回的「提示」说——它已经把缺哪一项、怎么补、别的功能不受影响说成了大白话，不要只念「暂未覆盖」四个字，也不补数字。', 'project/营养卡.md');
  need(nutrition, '用户没选档而「正常减重」在他现在的情况下放不下时，脚本自动按「体重维持」算，返回的「默认档说明」带着要说明的那一句，回复里带上一次。', 'project/营养卡.md');

  // 默认档回退写进三份细则：建档细则两处（分轮提问、参数对照），速查的回复一节一处。
  // 0.3.8 起这两处在 project/建档.md（身份卡.md 只留新增 / 换人，不重复建档内容）。
  const setup = readSkill('project/建档.md');
  assert.ok(setup.split('默认档说明').length - 1 >= 2, 'project/建档.md 里回退的说明应当出现在两处（分轮提问、参数对照）');
  for (const s of ['脚本自动按「体重维持」算', '默认档说明']) {
    need(setup, s, 'project/建档.md');
  }
  need(quick, '返回里 `默认档说明` 不为空：是默认的「正常减重」这一档放不下、脚本改按「体重维持」算时要说明的那一句，回复里带上它，只说一次。', '速查');

  // 脚本里那几句人话原样钉住（行为测试锁返回的字段，这里锁句子本身）
  const targetsSrc = fs.readFileSync(path.join(SKILL_DIR, 'scripts', 'lib', 'targets.js'), 'utf8');
  const ledgerSrc = fs.readFileSync(path.join(SKILL_DIR, 'scripts', 'lib', 'ledger.js'), 'utf8');
  need(targetsSrc, '能量槽还算不出来：', 'targets.js');
  need(targetsSrc, '还没有设定。补上这几项就能算（拍身份卡补建档，或者在对话里告诉我）；已经记的饮食和打卡不受影响。', 'targets.js');
  need(targetsSrc, '先按「体重维持」算：按你现在的活动量，减重空间很小，建议先增加活动。', 'targets.js');
  need(targetsSrc, '「正常减重」这一档在你现在的情况下放不下，先按「体重维持」算；想要减重的目标，跟我说一声，我帮你改选「加速减重」。', 'targets.js');
  need(targetsSrc, '你选的那一档（', 'targets.js');
  need(targetsSrc, '）在现在的情况下放不下，重新选一档就能算，跟我说一声就行。', 'targets.js');
  need(ledgerSrc, '目标配置没读到，这一项暂时算不了；重新安装或更新 BlueWeight 再试，已经记的饮食和打卡不受影响。', 'ledger.js');
});

test('记一餐的报错能照着改：schema 没过时错误码不变，「怎么改」一条一句写着哪个参数、允许的值；餐次不对在取时间以前就报；照着改一次就能记上，不留半条记录和孤立照片', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const now = { BWH_NOW: NOW };
  const at = (h) => D4 + 'T' + String(h).padStart(2, '0') + ':00:00+08:00';
  const est = [2, 1, 1, 1, 1];
  const nothing = () => {
    assert.strictEqual(fs.statSync(mealFile).size, 0, '被拒绝的调用不得写入记录');
    assert.deepStrictEqual(fs.readdirSync(photoDir), [], '被拒绝的调用不得留下照片');
  };
  // 一张没有拍摄时间的 PNG（0.3.16 起不再读拍摄时间，照片只用于归档）
  const png = path.join(root, '没有时间.png');
  fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  ok(['init', '--data-dir', dir]);

  // 餐次不在枚举里：先报餐次（餐次不对就记不成，不用先看时间）
  const meal = fail(mealArgs(dir, '夜宵', '测试食物', est, ['--发生时间', at(12), '--时间来源', '用户说明']), 'schema_invalid', now);
  assert.ok(meal.message.startsWith('这一餐没有记。--餐次 只能是：早餐 / 午餐 / 晚餐 / 加餐 / 睡前'), meal.message);
  assert.ok(meal.message.includes('按钟点'), '餐次的报错里要提示可以写 按钟点');
  assert.deepStrictEqual(meal.详情.错误, [{ 字段: '餐次', 问题: '只能是：早餐 / 午餐 / 晚餐 / 加餐 / 睡前' }], '「错误」照旧列出字段和问题');
  assert.deepStrictEqual(meal.详情.参数, ['--餐次']);
  assert.deepStrictEqual(meal.详情.怎么改, [meal.message.slice('这一餐没有记。'.length)]);
  assert.strictEqual(meal.详情.下一步, '按报错改一次重试；第二次仍失败，告诉用户并停，不读代码。');
  assert.strictEqual(meal.详情.类型, '饮食');
  const mealFile = path.join(ud(dir), 'data', '饮食.jsonl');
  const photoDir = path.join(ud(dir), '照片');
  nothing();

  // 类别份数是负数；时间来源不在枚举里；两条一起报，一条一句
  const two = fail(mealArgs(dir, '午餐', '测试食物', est, ['--发生时间', at(12), '--时间来源', '猜的', '--蔬菜', '-1']), 'schema_invalid', now);
  assert.strictEqual(two.message, '这一餐没有记。--时间来源 只能是：用户说明 / 照片时间 / 推定 / 按餐次推定 / 截图日期；--蔬菜 不能小于 0：只写数字，不带单位');
  assert.deepStrictEqual(two.详情.参数, ['--时间来源', '--蔬菜']);
  assert.deepStrictEqual(two.详情.错误.map((e) => e.字段), ['时间来源', '分类.蔬菜']);
  nothing();
  // 能量是负数
  const neg = fail(mealArgs(dir, '午餐', '测试食物', [-1, 1, 1, 1, 1], ['--发生时间', at(12), '--时间来源', '用户说明']), 'schema_invalid', now);
  assert.strictEqual(neg.message, '这一餐没有记。--能量 不能小于 0：只写数字，不带单位');
  nothing();
  // 自检：第一次评估的能量、蛋白只传了一半
  const half = fail(mealArgs(dir, '午餐', '测试食物', est, ['--发生时间', at(12), '--时间来源', '用户说明', '--自检-触发第二次', 'true', '--自检-第一次能量', '9']), 'schema_invalid', now);
  assert.deepStrictEqual(half.详情.参数, ['--自检-第一次蛋白'], '参数里列的是出问题的那一个');
  assert.deepStrictEqual(half.详情.怎么改, ['--自检-第一次能量 和 --自检-第一次蛋白 要一起传，各一个数字'], half.message);
  nothing();
  // 自检：没触发第二次评估，却传了「第二次仍没对上」「原因」
  const early = fail(mealArgs(dir, '午餐', '测试食物', est, ['--发生时间', at(12), '--时间来源', '用户说明', '--自检-触发第二次', 'false', '--自检-第二次仍没对上', 'true', '--自检-原因', '看漏了酱']), 'schema_invalid', now);
  assert.deepStrictEqual(early.详情.参数, ['--自检-第二次仍没对上', '--自检-原因']);
  assert.ok(early.详情.怎么改[0] === '--自检-第二次仍没对上 说的是第二次评估里的事：没触发第二次评估就去掉它；触发了要先传 --自检-触发第二次 true', early.message);
  assert.ok(early.详情.怎么改[1] === '--自检-原因 说的是第二次评估里的事：没触发第二次评估就去掉它；触发了要先传 --自检-触发第二次 true', early.message);
  nothing();
  // 识别是空的
  const blank = fail(mealArgs(dir, '午餐', '  ', est, ['--发生时间', at(12), '--时间来源', '用户说明']), 'missing_arg', now);
  assert.deepStrictEqual(blank.详情, { 参数: '识别' });
  nothing();

  // 照着改一次：餐次、各项都对，照片没有拍摄时间也照记（0.3.16 收到时间推定）→ 记上了，只有这一条
  const fixed = ok(mealArgs(dir, '午餐', '测试食物', est, ['--来源', '照片', '--照片', png, '--自检-触发第二次', 'false']), now);
  assert.strictEqual(fixed.记录.时间来源, '推定', '照片不读拍摄时间，按收到消息的时间记');
  assert.strictEqual(fixed.记录.发生时间, NOW);
  assert.strictEqual(fixed.记录.照片.length, 1);
  assert.strictEqual(fs.readFileSync(mealFile, 'utf8').trim().split('\n').length, 1, '只写下改对以后的这一条');
  assert.strictEqual(fs.readdirSync(photoDir).length, 1, '只存下这一张照片');
});// --自检-触发第二次 每次必传（速查「自检做了就传」）。
// 缺了报 schema_invalid、照「怎么改」补；命令拼错先于问时间（照片读不到时间时也先报这一条）；补上以后照常记。
test('裁定：--自检-触发第二次 每次必传——缺了先于别的输入错报 schema_invalid、不写入；照「怎么改」补上以后照常记（0.3.16 起没有「需要问时间」这一层）', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const now = { BWH_NOW: NOW };
  const png = path.join(root, '没有时间.png');
  fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  // 第二张内容不同（sha 不同）：0.3.16 起第一次写入就成功，同一张照片再传一次会撞 duplicate_photo
  const png2 = path.join(root, '没有时间二.png');
  fs.writeFileSync(png2, Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), Buffer.from('second')]));
  ok(['init', '--data-dir', dir]);

  // 没带自检参数：先报缺参数这一条
  const noFlag = ['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '测试食物',
    '--能量', '2', '--蛋白', '1', '--碳水', '1', '--脂肪', '1', '--膳食纤维', '1', '--来源', '照片', '--照片', png, '--份量状态', '完整'];
  const missing = fail(noFlag, 'schema_invalid', now);
  assert.deepStrictEqual(missing.详情.参数, ['--自检-触发第二次']);
  assert.deepStrictEqual(missing.详情.错误, [{ 字段: '自检.触发第二次', 问题: '缺少这个字段' }]);
  assert.strictEqual(missing.详情.怎么改.length, 1);
  assert.ok(missing.详情.怎么改[0].startsWith('--自检-触发第二次 每次必传'), missing.message);
  assert.ok(missing.详情.怎么改[0].includes('没触发第二次评估传 --自检-触发第二次 false'), missing.message);
  assert.ok(missing.详情.怎么改[0].includes('--自检-第一次能量'), '触发了怎么补，「怎么改」里也要写清');
  assert.strictEqual(missing.详情.下一步, '按报错改一次重试；第二次仍失败，告诉用户并停，不读代码。');
  const mealFile = path.join(ud(dir), 'data', '饮食.jsonl'); // 第一条写入命令引导了用户，用户文件夹这时才定
  assert.strictEqual(fs.statSync(mealFile).size, 0, '缺自检参数的调用不得写入');
  // 餐次也不对时两条一起报，一条一句
  const both = fail(noFlag.map((x) => (x === '午餐' ? '夜宵' : x)), 'schema_invalid', now);
  assert.deepStrictEqual(both.详情.错误.map((e) => e.字段), ['餐次', '自检.触发第二次']);
  assert.deepStrictEqual(both.详情.参数, ['--餐次', '--自检-触发第二次']);
  assert.strictEqual(fs.statSync(mealFile).size, 0);

  // 照「怎么改」补上自检参数：照片没有拍摄时间也照记（0.3.16 起按收到消息的时间推定，没有「需要问时间」这一层）
  const guessed = ok([...noFlag, '--自检-触发第二次', 'false'], now);
  assert.strictEqual(guessed.记录.时间来源, '推定');
  assert.strictEqual(guessed.记录.发生时间, NOW);
  // 时间也显式补上（照片换第二张，同一张不能记两次）：照用户说的记，自检字段照存
  const done = ok([...noFlag.map((x) => (x === png ? png2 : x)), '--自检-触发第二次', 'false', '--发生时间', D4 + 'T12:00:00+08:00', '--时间来源', '用户说明'], now);
  assert.deepStrictEqual(done.记录.自检, { 触发第二次: false });
  assert.strictEqual(fs.readFileSync(mealFile, 'utf8').trim().split('\n').length, 2, '写下补对以后的两条');
  ok(['validate', '--data-dir', dir], now);
});test('记一餐的时间：没说时间按收到消息的时间记推定（EXIF 不再读）；用户说了时间用用户说的；--发生时间 不写时区也认', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const now = { BWH_NOW: NOW };
  const est = [400, 20, 50, 12, 4];
  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const png = path.join(root, '贴图.png');
  fs.writeFileSync(png, pngBytes);
  ok(profileBaseArgs(dir), now);
  const mealFile = path.join(ud(dir), 'data', '饮食.jsonl');

  // 1. 照片没有拍摄时间（贴进来的 PNG）：照记，按收到消息的时间标推定
  const m1 = ok(mealArgs(dir, '午餐', '午饭', est, ['--来源', '照片', '--照片', png]), now);
  assert.strictEqual(m1.记录.时间来源, '推定');
  assert.strictEqual(m1.记录.发生时间, NOW);
  assert.strictEqual(m1.记在, '今天午餐', '餐次照传的 午餐（用户说明优先于钟点）');
  assert.strictEqual(m1.只计入全天, false);
  // 照片按收到时间的归属日期归档
  assert.strictEqual(m1.记录.照片[0], '照片/2026-12-04/1000_午餐_01.png');
  // EXIF 里有时间的照片也一样：不读
  const soon = path.join(root, 'soon.jpg');
  fs.writeFileSync(soon, makeJpeg('2026:12:05 12:00:00', 'soon'));
  const m2 = ok(mealArgs(dir, '晚餐', '晚饭', est, ['--来源', '照片', '--照片', soon]), now);
  assert.strictEqual(m2.记录.时间来源, '推定');
  assert.strictEqual(m2.记录.发生时间, NOW);

  // 3. 只有文字，没传照片、也没传时间：同样推定
  const m3 = ok(mealArgs(dir, '午餐', '午饭', est), now);
  assert.strictEqual(m3.记录.时间来源, '推定');

  // 4. 照用户说的传：时间的写法照速查，不写时区（本机当地时间）也认
  const { parseDt } = require(path.join(SKILL_DIR, 'scripts', 'lib', 'time.js'));
  const fixed = ok(mealArgs(dir, '午餐', '午饭', est, ['--发生时间', '2026-12-04T12:00:00', '--时间来源', '用户说明']), now);
  assert.strictEqual(fixed.记录.发生时间, parseDt('2026-12-04T12:00:00'));
  assert.strictEqual(fixed.记录.时间来源, '用户说明');
  assert.strictEqual(fixed.记在, '今天午餐');
  // 旧枚举「按餐次推定」仍能传（兼容旧写法），但速查不再让它产生
  const guess = ok(mealArgs(dir, '加餐', '下午的奶茶', [300, 6, 50, 8, 0], ['--发生时间', '2026-12-04T15:30:00', '--时间来源', '按餐次推定']), now);
  assert.strictEqual(guess.记录.时间来源, '按餐次推定');
  assert.strictEqual(fs.readFileSync(mealFile, 'utf8').trim().split('\n').length, 5);

  // 5. 产品服用：用户没说时间 → 按收到消息的时间记推定（EXIF 有没有都一样），返回「时间一句」
  const card = path.join(root, '浅蓝卡.png');
  fs.writeFileSync(card, pngBytes);
  const p = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', card], now);
  assert.strictEqual(p.记录.时间来源, '推定');
  assert.strictEqual(p.记录.发生时间, NOW);
  assert.strictEqual(p.记在几点, '10:00');
  assert.strictEqual(p.推定原因, '用户没说时间，按收到消息的时间记');
  assert.ok(p.时间一句.includes('10:00'), '时间一句里带着钟点：' + p.时间一句);
  const p2 = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', soon], now);
  assert.strictEqual(p2.记录.时间来源, '推定');
  assert.strictEqual(p2.推定原因, '用户没说时间，按收到消息的时间记');
  assert.ok(p2.时间一句.includes('10:00'));
});// ---------- 记一餐第二轮提速 ----------
// 识别前先拿时间：meal precheck 只读预检，和 meal add 写入是同一份判断。
// 三种「结果」都要测到：有拍摄时间、没有拍摄时间、用户给了时间；早于前天的确认也在预检里给出。
test('meal precheck：0.3.16 起只剩「有时间」和「需要问时间（钟点还没到）」两种——收到时间 / 用户时间带归餐结果；参数不成对照旧报错；只读不建目录、不写任何东西', (root) => {
  // 不传 --data-dir 时预检只读时钟，根本不碰数据；但 bw.js 仍会解析数据目录位置，
  // 必须把解析结果钉在这个不存在的临时目录上，绝不能落到真实的默认数据目录
  const preDir = path.join(root, '预检数据目录');
  const now = { BWH_NOW: NOW, BWH_DATA_DIR: preDir };
  const withTime = path.join(root, '有时间.jpg');
  fs.writeFileSync(withTime, makeJpeg('2026:12:04 09:50:00', 'precheck-1'));

  // 1. 什么都没传（也没有照片可读的拍摄时间了）：按收到消息的时间，带归餐结果
  const t0 = ok(['meal', 'precheck'], now);
  assert.strictEqual(t0.结果, '有时间');
  assert.strictEqual(t0.发生时间, NOW);
  assert.strictEqual(t0.时间来源, '推定');
  assert.strictEqual(t0.归属日期, D4);
  assert.strictEqual(t0.归到, '上午加餐');
  assert.strictEqual(t0.记在, '今天上午加餐');
  // 有 EXIF 的照片也一样：不读
  const t1 = ok(['meal', 'precheck', '--照片', withTime], now);
  assert.strictEqual(t1.结果, '有时间');
  assert.strictEqual(t1.发生时间, NOW);
  assert.strictEqual(t1.时间来源, '推定', 'EXIF 不再参与（v1.0 §4.1）');
  assert.strictEqual(t1.归属日期, D4);

  // 2. 用户给了时间：校验写法、返回归餐结果，来源照传的写
  const t3 = ok(['meal', 'precheck', '--发生时间', '2026-12-04T12:00:00', '--时间来源', '用户说明'], now);
  assert.strictEqual(t3.结果, '有时间');
  assert.strictEqual(t3.发生时间, '2026-12-04T12:00:00+08:00');
  assert.strictEqual(t3.时间来源, '用户说明');
  assert.strictEqual(t3.记在, '今天午餐');
  const t3b = ok(['meal', 'precheck', '--发生时间', 'now', '--时间来源', '用户说明'], now);
  assert.strictEqual(t3b.发生时间, NOW, '预检的 now 由脚本换成本机当前时间');
  assert.strictEqual(t3b.记在, '今天上午加餐', 'now 是上午 10 点，按钟点表归「上午加餐」');

  // 3. 用户只说了还没到的钟点：需要问时间（仅剩的这一种）
  const t5 = ok(['meal', 'precheck', '--钟点', '23:00'], now);
  assert.strictEqual(t5.结果, '需要问时间');
  assert.ok(t5.原因.includes('还没到'));

  // 4. 参数不成对：和 meal add 同样的输入错误
  const e1 = fail(['meal', 'precheck', '--发生时间', '2026-12-04T12:00:00'], 'missing_arg', now);
  assert.strictEqual(e1.详情.参数, '时间来源');
  const e2 = fail(['meal', 'precheck', '--时间来源', '用户说明'], 'missing_arg', now);
  assert.strictEqual(e2.详情.参数, '发生时间');
  // --确认日期 已不是参数
  fail(['meal', 'precheck', '--确认日期', 'true'], 'unknown_option', now);
  // 不认识的参数照旧拒绝
  fail(['meal', 'precheck', '--能量', '5'], 'unknown_option', now);

  // 5. 只读：不建数据目录、不写任何东西（有 --data-dir 也不建）
  const fresh = path.join(root, '新目录');
  ok(['meal', 'precheck', '--data-dir', fresh], now);
  assert.strictEqual(fs.existsSync(fresh), false, '预检不得建数据目录');
  assert.strictEqual(fs.existsSync(preDir), false, '预检不得建数据目录（环境变量指过来的也一样）');
});// ---------- 单餐产品建议触发 + 聚餐平分 ----------
// （后改版：只对早餐、午餐判，新条件句、时间节点「不限」，晚餐走全天建议） ----------
// 触发线：蛋白 < 蛋白节点系数.下限 × 计算体重 → 深蓝一份；膳食纤维 < 单餐触发.纤维下限 → 浅蓝一份。
// 用例的档案：女 165 cm、60 kg、没有规律运动、减重 → 计算体重 60，蛋白线 = 0.4 × 60 = 24；纤维线按 config 是 8。
// 这些数只是让边界可分辨的假数，没有健康含义。全部写入走临时目录，不碰默认数据目录。
function mealTriggerProfileArgs(dir, allergyMilk) {
  return ['profile', 'set', '--data-dir', dir, '--昵称', '测试乙', '--性别', '女', '--出生年份', '1990',
    '--身高', '165', '--当前体重', '60', '--腰围', '75', '--运动习惯', '示例活动', '--活动档', '没有规律运动', '--目标方向', '减重',
    '--过敏-乳', allergyMilk ? 'true' : 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '55', '--期望时间', '示例'];
}
const TRIG_EST_LOW = [300, 12, 40, 10, 3];   // 蛋白 12（低于 24）、纤维 3（低于 8）：两条都触发
const TRIG_EST_EQ = [300, 24, 40, 10, 8];    // 正好在线上：都不触发
const TRIG_EST_HIGH = [300, 30, 40, 10, 10]; // 都高于线：不触发

test('只说钟点默认今天：--钟点 由脚本按当前时间算日期——已过去的钟点记当天、凌晨说昨晚的记归属日那天、还没到的返回需要问时间；和 --发生时间 / --时间来源 互斥；precheck 和 product add 是同一份判断', (root) => {
  const dir = path.join(root, '钟点默认今天');
  ok(courseProfileArgs(dir));
  const mealBase = ['meal', 'add', '--data-dir', dir, '--餐次', '按钟点', '--识别', '豆浆鸡蛋', '--能量', '300', '--蛋白', '15', '--碳水', '40', '--脂肪', '8', '--膳食纤维', '4', '--来源', '文字', '--自检-触发第二次', 'false', '--份量状态', '完整'];
  const nowA = { BWH_NOW: '2026-12-15T08:05:00+08:00' };
  // 08:05 说「08:00」→ 当天 08:00、用户说明、按钟点定成早餐
  const r = ok([...mealBase, '--钟点', '08:00'], nowA);
  assert.strictEqual(r.记录.发生时间, '2026-12-15T08:00:00+08:00');
  assert.strictEqual(r.记录.时间来源, '用户说明');
  assert.strictEqual(r.记录.餐次, '早餐');
  assert.strictEqual(r.归属日期, '2026-12-15');
  assert.strictEqual(r.记在, '今天早餐');
  // 02:30 说「23:00」→ 归属日前一天（12-15）的 23:00，归到睡前
  const r2 = ok([...mealBase, '--钟点', '23:00'], { BWH_NOW: '2026-12-16T02:30:00+08:00' });
  assert.strictEqual(r2.记录.发生时间, '2026-12-15T23:00:00+08:00');
  assert.strictEqual(r2.记录.餐次, '睡前');
  assert.strictEqual(r2.归属日期, '2026-12-15');
  assert.strictEqual(r2.归到, '睡前');
  // 钟点还没到 → time_required，详情带钟点
  const e = fail([...mealBase, '--钟点', '09:00'], 'time_required', nowA);
  assert.strictEqual(e.详情.钟点, '09:00');
  assert.ok(e.message.includes('还没到'));
  // 和 --发生时间 / --时间来源 互斥（互斥检查在入口最前面，三件套也卡）；写法不对报 invalid_arg
  fail([...mealBase, '--钟点', '08:00', '--发生时间', 'now', '--时间来源', '用户说明'], 'invalid_arg', nowA);
  fail([...mealBase, '--钟点', '08:00', '--时间来源', '用户说明'], 'invalid_arg', nowA);
  fail([...mealBase, '--钟点', '24:70'], 'invalid_arg', nowA);
  // precheck 同一份判断：有时间带算好的发生时间；还没到给需要问时间
  const p = ok(['meal', 'precheck', '--data-dir', dir, '--钟点', '07:30'], nowA);
  assert.strictEqual(p.结果, '有时间');
  assert.strictEqual(p.发生时间, '2026-12-15T07:30:00+08:00');
  assert.strictEqual(p.时间来源, '用户说明');
  const p2 = ok(['meal', 'precheck', '--data-dir', dir, '--钟点', '09:00'], nowA);
  assert.strictEqual(p2.结果, '需要问时间');
  assert.ok(p2.原因.includes('还没到'));
  // product add 同一份判断
  const pr = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--钟点', '07:40'], nowA);
  assert.strictEqual(pr.记录.发生时间, '2026-12-15T07:40:00+08:00');
  assert.strictEqual(pr.记录.时间来源, '用户说明');
  assert.strictEqual(pr.算在, '早餐');
});

test('单餐建议的触发线：蛋白、纤维各三条边界（低于/正好/高于）；加餐、睡前、补发不判；计算体重算不出时蛋白不判、纤维照判；建议写进账本、返回带条件句', (root) => {
  const now = { BWH_NOW: NOW };
  const at = (h) => D4 + 'T' + String(h).padStart(2, '0') + ':00:00';

  // 两条都触发：直接写进当日账本，返回的单子带产品、份数、时间节点和条件句原话
  const dir1 = path.join(root, '触发');
  ok(mealTriggerProfileArgs(dir1, false), now);
  const r1 = ok(mealArgs(dir1, '早餐', '测试餐', TRIG_EST_LOW, ['--发生时间', at(8), '--时间来源', '用户说明']), now);
  assert.strictEqual(r1.建议.结果, '已建议');
  assert.deepStrictEqual(r1.建议.单子.map((x) => x.产品), ['深蓝', '浅蓝']);
  const deep = r1.建议.单子[0];
  const light = r1.建议.单子[1];
  assert.strictEqual(deep.份数, 1);
  assert.strictEqual(deep.时间节点, '不限');
  assert.strictEqual(deep.条件句, '蛋白还没够，可以从饭菜里补，也可以选一份深蓝。');
  assert.strictEqual(light.时间节点, '不限');
  assert.strictEqual(light.条件句, '膳食纤维还没够，可以从饭菜里补，也可以选一份浅蓝。');
  assert.ok(r1.建议.记录编号, '写了建议要带记录编号');
  assert.deepStrictEqual(r1.建议.挡下的, []);
  const led1 = ok(['ledger', '--data-dir', dir1, '--日期', D4], now);
  assert.strictEqual(led1.产品.已建议['深蓝'], 1);
  assert.strictEqual(led1.产品.已建议['浅蓝'], 1);

  // 正好在线上、高于线：不触发，不写建议
  const dir2 = path.join(root, '在线上');
  ok(mealTriggerProfileArgs(dir2, false), now);
  const r2 = ok(mealArgs(dir2, '早餐', '测试餐', TRIG_EST_EQ, ['--发生时间', at(8), '--时间来源', '用户说明']), now);
  assert.strictEqual(r2.建议.结果, '无');
  assert.ok(r2.建议.原因.includes('不触发建议'), '正好在线上要说明不触发');
  const r2b = ok(mealArgs(dir2, '午餐', '测试餐', TRIG_EST_HIGH, ['--发生时间', at(12), '--时间来源', '用户说明']), now);
  assert.strictEqual(r2b.建议.结果, '无');

  // 加餐、睡前不判；补发不是当天的餐不给建议（上面 dir2 的几餐都没有触发，账本里已建议仍是 0）
  const r3 = ok(mealArgs(dir2, '加餐', '测试加餐', TRIG_EST_LOW, ['--发生时间', D4 + 'T10:30:00', '--时间来源', '用户说明']), now);
  assert.strictEqual(r3.建议.结果, '无');
  assert.ok(r3.建议.原因.includes('加餐'), '加餐要在原因里说明');
  const r3b = ok(mealArgs(dir2, '睡前', '测试睡前', TRIG_EST_LOW, ['--发生时间', D4 + 'T22:00:00', '--时间来源', '用户说明']), now);
  assert.strictEqual(r3b.建议.结果, '无');
  assert.ok(r3b.建议.原因.includes('睡前'), '睡前要在原因里说明');
  const r4 = ok(mealArgs(dir2, '早餐', '测试补发', TRIG_EST_LOW, ['--发生时间', '2026-12-03T08:00:00', '--时间来源', '用户说明']), now);
  assert.strictEqual(r4.建议.结果, '无');
  assert.ok(r4.建议.原因.includes('补发'), '补发要在原因里说明');
  const led2 = ok(['ledger', '--data-dir', dir2, '--日期', D4], now);
  assert.strictEqual(led2.产品.已建议['深蓝'], 0);
  assert.strictEqual(led2.产品.已建议['浅蓝'], 0);

  // 档案算不出计算体重（性别没填的那组基础档案）：蛋白不判、纤维照判
  const dir3 = path.join(root, '没体重');
  ok(profileBaseArgs(dir3), now);
  const r5 = ok(mealArgs(dir3, '早餐', '测试餐', TRIG_EST_LOW, ['--发生时间', at(8), '--时间来源', '用户说明']), now);
  assert.strictEqual(r5.建议.结果, '已建议');
  assert.deepStrictEqual(r5.建议.单子.map((x) => x.产品), ['浅蓝'], '蛋白不判时只建议浅蓝');
  assert.strictEqual(r5.建议.未判.length, 1);
  assert.strictEqual(r5.建议.未判[0].线, '蛋白');
  assert.ok(r5.建议.未判[0].原因.includes('计算体重'), '蛋白没判要说明是计算体重算不出');
});

test('单餐建议的前置：当天已提过挡下并写原因（每款一天最多提一次）；乳过敏不再挡深蓝（0.3.15）；超所选档上沿挡下；已记到推荐量也挡', (root) => {
  const now = { BWH_NOW: NOW };
  const at = (h) => D4 + 'T' + String(h).padStart(2, '0') + ':00:00';

  // 「提过」（深蓝 1）：先预置一条深蓝建议，两餐都低的——第一餐深蓝被挡（挡下的写明提过）、浅蓝照建议；
  // 第二餐深蓝还是被挡（一天最多提一次），浅蓝也不再提（浅蓝也提过了）
  const dir1 = path.join(root, '提过');
  ok(mealTriggerProfileArgs(dir1, false), now);
  ok(['suggest', 'add', '--data-dir', dir1, '--归属日期', D4, '--范围', '单餐', '--产品建议', '深蓝:1', '--依据', '测试预置一'], now);
  const r1 = ok(mealArgs(dir1, '早餐', '测试餐', TRIG_EST_LOW, ['--发生时间', at(8), '--时间来源', '用户说明']), now);
  assert.strictEqual(r1.建议.结果, '已建议', '浅蓝没提过、量也没到：照建议');
  assert.deepStrictEqual(r1.建议.单子.map((x) => x.产品), ['浅蓝']);
  assert.strictEqual(r1.建议.挡下的.length, 1);
  assert.strictEqual(r1.建议.挡下的[0].产品, '深蓝');
  assert.ok(r1.建议.挡下的[0].原因.includes('提过'), '挡下的原因要写明当天已提过');
  const r2 = ok(mealArgs(dir1, '午餐', '测试餐', TRIG_EST_LOW, ['--发生时间', at(12), '--时间来源', '用户说明']), now);
  assert.strictEqual(r2.建议.结果, '无', '两款都提过了：这一餐不再提');
  assert.strictEqual(r2.建议.挡下的.length, 2);
  const led1 = ok(['ledger', '--data-dir', dir1, '--日期', D4], now);
  assert.strictEqual(led1.产品.已建议['深蓝'], 1, '每款一天最多一条建议');

  // 乳过敏：过敏不再分支（0.3.15）——深蓝、浅蓝照常给建议，挡下的为空
  const dir2 = path.join(root, '乳过敏');
  ok(mealTriggerProfileArgs(dir2, true), now);
  const r3 = ok(mealArgs(dir2, '早餐', '测试餐', TRIG_EST_LOW, ['--发生时间', at(8), '--时间来源', '用户说明']), now);
  assert.deepStrictEqual(r3.建议.单子.map((x) => x.产品), ['深蓝', '浅蓝']);
  assert.strictEqual(r3.建议.挡下的.length, 0);

  // 已记到推荐量：拍过一份深蓝（推荐量 1）以后，蛋白再低也不提深蓝；浅蓝照旧
  const dir4 = path.join(root, '已记到量');
  ok(mealTriggerProfileArgs(dir4, false), now);
  ok(servedArgs(dir4, '深蓝', at(7)), now);
  const r5 = ok(mealArgs(dir4, '早餐', '测试餐', TRIG_EST_LOW, ['--发生时间', at(8), '--时间来源', '用户说明']), now);
  assert.deepStrictEqual(r5.建议.单子.map((x) => x.产品), ['浅蓝']);
  assert.strictEqual(r5.建议.挡下的.length, 1);
  assert.strictEqual(r5.建议.挡下的[0].产品, '深蓝');
  assert.ok(r5.建议.挡下的[0].原因.includes('推荐量'), '挡下的原因要写明已记到每日推荐量');

  // 所选档上沿：能量 1400 的一餐，加一份产品（79 / 85.9）都越过 1450 的上沿 → 两条都被挡，原因写明上沿
  const dir3 = path.join(root, '档上沿');
  ok(mealTriggerProfileArgs(dir3, false), now);
  const r4 = ok(mealArgs(dir3, '早餐', '测试大餐', [1400, 12, 150, 40, 3], ['--发生时间', at(8), '--时间来源', '用户说明']), now);
  assert.strictEqual(r4.建议.结果, '无');
  assert.strictEqual(r4.建议.挡下的.length, 2);
  for (const b of r4.建议.挡下的) assert.ok(b.原因.includes('上沿'), '挡下的原因要写明是所选档上沿');
});

test('更正重判：改蛋白到线上撤回建议（账本里不再算）；仍在线下保留、不追加状态变更；改成不是当天的、餐次改成加餐的撤回；已服用的不动', (root) => {
  const now = { BWH_NOW: NOW };
  const at = (h) => D4 + 'T' + String(h).padStart(2, '0') + ':00:00';
  const dir = path.join(root, '更正重判');
  ok(mealTriggerProfileArgs(dir, false), now);
  const sugFile = path.join(ud(dir), 'data', '建议.jsonl');

  // 撤回：早餐蛋白 12（纤维 9 在线上）→ 只建议深蓝；更正蛋白到 30 → 撤回，追加「已取消」
  const r1 = ok(mealArgs(dir, '早餐', '测试餐', [300, 12, 40, 10, 9], ['--发生时间', at(8), '--时间来源', '用户说明']), now);
  assert.deepStrictEqual(r1.建议.单子.map((x) => x.产品), ['深蓝']);
  const sugId1 = r1.建议.记录编号;
  const c1 = ok(['correct', '--data-dir', dir, '--id', r1.记录.id, '--蛋白', '30'], now);
  assert.strictEqual(c1.建议复查.撤回了.length, 1);
  assert.strictEqual(c1.建议复查.撤回了[0].编号, sugId1);
  assert.ok(c1.建议复查.撤回了[0].原因.includes('不在单餐线下'));
  const cancel1 = fs.readFileSync(sugFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.类型 === '建议状态变更');
  assert.strictEqual(cancel1.length, 1);
  assert.strictEqual(cancel1[0].新状态, '已取消');
  const led1 = ok(['ledger', '--data-dir', dir, '--日期', D4], now);
  assert.strictEqual(led1.产品.已建议['深蓝'], 0, '撤回后账本里不再算这条建议');

  // 保留：午餐纤维 3 → 建议浅蓝；更正纤维到 5（仍低于 8）→ 保留，不追加状态变更
  const r2 = ok(mealArgs(dir, '午餐', '测试餐', [300, 30, 40, 10, 3], ['--发生时间', at(12), '--时间来源', '用户说明']), now);
  assert.deepStrictEqual(r2.建议.单子.map((x) => x.产品), ['浅蓝']);
  const sugId2 = r2.建议.记录编号;
  // 写入命令会在餐后追加「饮食建议」（接下来怎么吃，同一个 建议.jsonl），行数不再固定；
  // 这里只数「建议状态变更」——保留时不追加状态变更这条行为不变
  const countChanges = () => fs.readFileSync(sugFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.类型 === '建议状态变更').length;
  const changesBefore = countChanges();
  const c2 = ok(['correct', '--data-dir', dir, '--id', r2.记录.id, '--膳食纤维', '5'], now);
  assert.strictEqual(c2.建议复查.保留了.length, 1);
  assert.strictEqual(c2.建议复查.保留了[0].编号, sugId2);
  assert.strictEqual(countChanges(), changesBefore, '保留时不追加状态变更');

  // 改成不是当天的：这一餐的建议在时间挪到昨天以后撤回，原因写明补发
  // （0.3.12 起每款每天最多提一次：换一位独立用户，避免上午已提过的建议挡住这里要测的建议）
  const dirBack = path.join(root, '更正重判-补发');
  ok(mealTriggerProfileArgs(dirBack, false), now);
  const r3 = ok(mealArgs(dirBack, '午餐', '测试餐', TRIG_EST_LOW, ['--发生时间', at(13), '--时间来源', '用户说明']), now);
  const sugId3 = r3.建议.记录编号;
  const c3 = ok(['correct', '--data-dir', dirBack, '--id', r3.记录.id, '--发生时间', '2026-12-03T13:00:00', '--时间来源', '用户说明'], now);
  assert.strictEqual(c3.建议复查.撤回了.length, 1);
  assert.strictEqual(c3.建议复查.撤回了[0].编号, sugId3);
  assert.ok(c3.建议复查.撤回了[0].原因.includes('补发'));

  // 餐次改出正餐：--餐次 加餐 → 单餐线不判，这一餐带来的建议撤回
  const dirSnack = path.join(root, '更正重判-加餐');
  ok(mealTriggerProfileArgs(dirSnack, false), now);
  const r3b = ok(mealArgs(dirSnack, '午餐', '测试餐', TRIG_EST_LOW, ['--发生时间', at(14), '--时间来源', '用户说明']), now);
  const sugId3b = r3b.建议.记录编号;
  const c3b = ok(['correct', '--data-dir', dirSnack, '--id', r3b.记录.id, '--餐次', '加餐'], now);
  assert.strictEqual(c3b.建议复查.撤回了.length, 1);
  assert.strictEqual(c3b.建议复查.撤回了[0].编号, sugId3b);
  assert.ok(c3b.建议复查.撤回了[0].原因.includes('加餐'), '餐次改出正餐的撤回原因要写明餐次');

  // 已服用的不动：打卡对上建议（自动变已服用），再改蛋白 → 不撤回，只在「没动」里说明
  const dirServed = path.join(root, '更正重判-已服用');
  ok(mealTriggerProfileArgs(dirServed, false), now);
  const r4 = ok(mealArgs(dirServed, '早餐', '测试餐', [300, 12, 40, 10, 9], ['--发生时间', at(7), '--时间来源', '用户说明']), now);
  const sugId4 = r4.建议.记录编号;
  ok(['product', 'add', '--data-dir', dirServed, '--产品', '深蓝', '--关联建议', sugId4, '--发生时间', D4 + 'T21:30:00', '--时间来源', '用户说明'], now);
  const ledCheck = ok(['ledger', '--data-dir', dirServed, '--日期', D4], now);
  assert.strictEqual(ledCheck.产品.已建议['深蓝'], 0, '打卡后这条建议是已服用，不再算已建议');
  const c4 = ok(['correct', '--data-dir', dirServed, '--id', r4.记录.id, '--蛋白', '30'], now);
  assert.strictEqual(c4.建议复查.撤回了.length, 0);
  assert.strictEqual(c4.建议复查.没动.length, 1);
  assert.strictEqual(c4.建议复查.没动[0].当前状态, '已服用');
});

test('聚餐平分：进食比例、份量依据能写入能读（记录和账本），合计就是平分后的数；比例越界被拒；更正也能改这两个字段', (root) => {
  const now = { BWH_NOW: NOW };
  const dir = path.join(root, '聚餐');

  // 整桌两个人吃：分类份数、估算传平分以后的数（蛋白 12 = 整桌 24 的一半），比例和依据跟着记录走
  const r1 = ok(mealArgs(dir, '早餐', '两人同桌的测试餐', [300, 12, 40, 10, 3], ['--进食比例', '0.5', '--份量依据', '按人数平分（推定）', '--发生时间', D4 + 'T08:00:00', '--时间来源', '用户说明']), now);
  assert.strictEqual(r1.记录.进食比例, 0.5);
  assert.strictEqual(r1.记录.份量依据, '按人数平分（推定）');
  const led = ok(['ledger', '--data-dir', dir, '--日期', D4], now);
  assert.strictEqual(led.已摄入.各餐[0].进食比例, 0.5);
  assert.strictEqual(led.已摄入.各餐[0].份量依据, '按人数平分（推定）');
  assert.strictEqual(led.已摄入.合计.蛋白, 12, '合计就是传进来的（平分后）的数');

  // 比例越界（大于 1）：schema 拒绝，不写入
  const e1 = fail(mealArgs(dir, '午餐', '测试餐', [300, 12, 40, 10, 3], ['--进食比例', '1.5', '--发生时间', D4 + 'T12:00:00', '--时间来源', '用户说明']), 'schema_invalid', now);
  assert.ok(e1.详情.错误.some((x) => x.字段 === '进食比例'), '越界的比例要在错误里点名进食比例');

  // 更正也能改这两个字段
  const c1 = ok(['correct', '--data-dir', dir, '--id', r1.记录.id, '--进食比例', '0.75', '--份量依据', '按三个人平分（推定）'], now);
  assert.strictEqual(c1.记录.进食比例, 0.75);
  assert.strictEqual(c1.记录.份量依据, '按三个人平分（推定）');
});

// ---------- 体重卡 ----------

// 体重卡测试用的档案（假数）：女 160 cm、75 kg（BMI 29.3，假数无健康含义）、减重、目标 60。
// 160 cm 下 BMI 每 1 = 体重 2.56 kg；28 线 = 71.68 kg、24 线 = 61.44 kg。
function weightProfile(dir, weight = 75) {
  return ok(['profile', 'set', '--data-dir', dir, '--昵称', '测试乙', '--性别', '女', '--出生年份', '1990',
    '--身高', '160', '--当前体重', String(weight), '--腰围', '80', '--运动习惯', '有规律运动', '--活动档', '有规律运动',
    '--目标方向', '减重', '--所选档', '正常减重',
    '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '60', '--期望时间', '示例'], { BWH_NOW: '2026-12-01T09:00:00+08:00' });
}

// 记一次称重：每天早上 8 点、用户说的
function WP(dir, weight, day) {
  return ['weight', 'add', '--data-dir', dir, '--体重', String(weight), '--报数单位', 'kg', '--读数来源', '用户说',
    '--发生时间', day + 'T08:00:00+08:00', '--时间来源', '用户说明'];
}

const readWeightDerived = (dir) => JSON.parse(fs.readFileSync(path.join(ud(dir), '派生', '体重.json'), 'utf8'));

test('体重卡：拍卡报一个数记一条，回复复述数字、日期和时间来源；联动不误触发；派生/体重.json 和查看页数据都带上体重', (root) => {
  const dir = path.join(root, '体重基础');
  weightProfile(dir);
  const r = ok(WP(dir, 74, '2026-12-02'), { BWH_NOW: '2026-12-02T10:00:00+08:00' });
  assert.ok(r.记录.id.startsWith('WEIGHT-'), '编号前缀 WEIGHT-');
  assert.strictEqual(r.记录.类型, '体重');
  assert.strictEqual(r.记录.体重, 74);
  assert.strictEqual(r.记录.报数单位, 'kg');
  assert.strictEqual(r.记录.读数来源, '用户说');
  assert.strictEqual(r.归属日期, '2026-12-02');
  assert.strictEqual(r.记在, '今天');
  // 回复：复述、和上次比（上一条是建档体重 75）、距目标、进度
  assert.strictEqual(r.回复.已记.体重, 74);
  assert.strictEqual(r.回复.已记.日期, '2026-12-02');
  assert.strictEqual(r.回复.已记.时间来源, '用户说明');
  assert.strictEqual(r.回复.已记.记在今天, false);
  assert.deepStrictEqual(r.回复.比上次, { 差: -1, 上次日期: '2026-12-01' });
  assert.strictEqual(r.回复.这是第一条, false);
  assert.strictEqual(r.回复.距目标, 14);
  // 起点锚体重序列（R1 甲-2）：当前目标（建档时设的）之后第一条有效体重记录 = 这一条 74，出处标「目标设定后首次称重」；
  // 进度按起点 74 算，刚记下时是 0（旧口径起点取建档快照 75、进度 7，已随甲-2 改）
  assert.strictEqual(r.回复.进度, 0);
  assert.deepStrictEqual(r.回复.起点, { 日期: '2026-12-02', 体重: 74, 出处: '目标设定后首次称重' });
  assert.strictEqual(r.回复.到目标了, null);
  // 联动：0.4 kg 的变化只有一次称重（要连续两次、不同的两天），不判
  assert.strictEqual(r.联动.已更新, false);
  assert.ok(r.联动.原因.includes('两个不同日期'), '没触发时原因写明还没有两个不同日期的称重');

  // 派生/体重.json：建档点 + 记录点
  const w = readWeightDerived(dir);
  assert.deepStrictEqual(w.每日值, [
    { 日期: '2026-12-01', 体重: 75, 体脂率: null, 时间来源: '建档' },
    { 日期: '2026-12-02', 体重: 74, 体脂率: null, 时间来源: '用户说明' }
  ]);
  assert.strictEqual(w.参考体重, 74.5, '参考体重 = 最近 7 天每日值的平均');
  assert.deepStrictEqual(w.基准体重, { 体重: 75, 来源: '建档', 生效日期: '2026-12-01' });
  assert.deepStrictEqual(w.起点, { 体重: 74, 日期: '2026-12-02', 出处: '目标设定后首次称重' });
  assert.strictEqual(w.目标, 60);
  assert.strictEqual(w.方向, '减重');
  assert.deepStrictEqual(w.当前, { 日期: '2026-12-02', 体重: 74, 体脂率: null });
  assert.strictEqual(w.距目标, 14);
  assert.strictEqual(w.进度, 0);
  assert.deepStrictEqual(w.上次变化, { 差: -1, 日期: '2026-12-02', 上次日期: '2026-12-01' });
  assert.strictEqual(w.记录天数, 1);
  assert.strictEqual(w.连续记录周数, 1);
  assert.strictEqual(w.待更新.满足, false);
  // 0.3.16 起联动只数体重卡来源的称重（建档体重不算）：只有一条称重判不了
  assert.strictEqual(w.待更新.可判, false);
  assert.ok(w.待更新.原因.includes('两个不同日期'), '单条称重判不了的原因写明还没有两个不同日期');

  // 查看页数据里带上体重模块，且记了体重的那天有当天记录；摘要有「## 体重」
  const data = viewFiles(dir).data;
  assert.strictEqual(data.体重.派生.当前.体重, 74);
  assert.strictEqual(data.体重.记录['2026-12-02'].length, 1);
  assert.strictEqual(data.体重.记录['2026-12-02'][0].体重, 74);
  const summary = fs.readFileSync(path.join(ud(dir), '派生', '摘要', '2026-12-02.md'), 'utf8');
  assert.ok(summary.includes('## 体重') && summary.includes('74 kg'), '摘要里有体重一节');
  // 体重不进账本：账本里没有体重带来的能量、蛋白
  const led = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-02'], { BWH_NOW: '2026-12-02T10:00:00+08:00' });
  assert.strictEqual(led.已摄入.餐数, 0);
});

test('体重卡：用「斤」报数按 ÷2 存 kg，回复里两个单位都说；没说单位时明显像斤的先问一句，不猜；离谱的数拒绝写入', (root) => {
  const dir = path.join(root, '体重单位');
  weightProfile(dir);
  // 斤 → ÷2
  const r = ok(['weight', 'add', '--data-dir', dir, '--体重', '130', '--报数单位', '斤', '--读数来源', '用户说',
    '--发生时间', '2026-12-02T08:00:00+08:00', '--时间来源', '用户说明']);
  assert.strictEqual(r.记录.体重, 65);
  assert.strictEqual(r.记录.报数单位, '斤');
  assert.ok(r.回复.已记.单位说明, '「斤」的回复里带单位说明，两个单位都说');
  // 没说单位、按 kg 超范围按斤正合适（520 kg 不在合理范围、520 斤 = 260 kg 正合适）→ unit_confirm，不写入
  const e1 = fail(['weight', 'add', '--data-dir', dir, '--体重', '520', '--读数来源', '用户说'], 'unit_confirm');
  assert.strictEqual(e1.详情.回复原话, '这个数是公斤还是斤？说一声我再记。');
  // 用户答了是斤 → 正常记
  const r2 = ok(['weight', 'add', '--data-dir', dir, '--体重', '520', '--报数单位', '斤', '--读数来源', '用户说',
    '--发生时间', '2026-12-03T08:00:00+08:00', '--时间来源', '用户说明']);
  assert.strictEqual(r2.记录.体重, 260);
  // 两种理解都超范围 → weight_out_of_range
  const e2 = fail(['weight', 'add', '--data-dir', dir, '--体重', '700', '--读数来源', '用户说'], 'weight_out_of_range');
  assert.ok(e2.详情.回复原话.includes('没有记错吧'), 'weight_out_of_range 带核对用的回复原话');
  // 带了单位但换算后超范围（10～400 kg）也一样拒
  const e3 = fail(['weight', 'add', '--data-dir', dir, '--体重', '500', '--报数单位', 'kg', '--读数来源', '用户说'], 'weight_out_of_range');
  const e4 = fail(['weight', 'add', '--data-dir', dir, '--体重', '5', '--报数单位', 'kg', '--读数来源', '用户说'], 'weight_out_of_range');
  assert.ok(e3 && e4);
});

test('体重卡：没有拍摄时间不问——记今天、标推定；01:30 称的归前一天；「刚称的」是用户说明；--读数来源 缺了拒', (root) => {
  const dir = path.join(root, '体重时间');
  weightProfile(dir);
  // 什么都不传：脚本取当前时间（BWH_NOW 冻结在 12-02 10:00），标推定，记在今天
  const r = ok(['weight', 'add', '--data-dir', dir, '--体重', '74', '--报数单位', 'kg', '--读数来源', '用户说'], { BWH_NOW: '2026-12-02T10:00:00+08:00' });
  assert.strictEqual(r.记录.发生时间, '2026-12-02T10:00:00+08:00');
  assert.strictEqual(r.记录.时间来源, '推定');
  assert.strictEqual(r.归属日期, '2026-12-02');
  assert.strictEqual(r.回复.已记.记在今天, true);
  assert.strictEqual(r.记在, '今天');
  // 01:30 称的归前一天（日界线凌晨 4 点）
  const r2 = ok(['weight', 'add', '--data-dir', dir, '--体重', '73.8', '--报数单位', 'kg', '--读数来源', '用户说',
    '--发生时间', '2026-12-03T01:30:00+08:00', '--时间来源', '用户说明']);
  assert.strictEqual(r2.归属日期, '2026-12-02');
  assert.strictEqual(r2.记在, '12 月 2 日');
  // 「刚称的」= now + 用户说明
  const r3 = ok(['weight', 'add', '--data-dir', dir, '--体重', '73.5', '--报数单位', 'kg', '--读数来源', '用户说',
    '--发生时间', 'now', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-03T09:00:00+08:00' });
  assert.strictEqual(r3.记录.发生时间, '2026-12-03T09:00:00+08:00');
  assert.strictEqual(r3.记录.时间来源, '用户说明');
  // 读数来源只在有体重时必填；缺了拒
  fail(['weight', 'add', '--data-dir', dir, '--体重', '73', '--报数单位', 'kg'], 'missing_arg');
});

test('体重卡：体脂率、腰围只在用户主动说时记——只说体脂率也记一条（体重为空、不问读数来源），三个数可以同一条；越界由 schema 拒', (root) => {
  const dir = path.join(root, '体脂率腰围');
  weightProfile(dir);
  const r = ok(['weight', 'add', '--data-dir', dir, '--体脂率', '24.5', '--发生时间', '2026-12-02T08:00:00+08:00', '--时间来源', '用户说明']);
  assert.strictEqual(r.记录.体脂率, 24.5);
  assert.strictEqual(r.记录.体重, undefined);
  assert.strictEqual(r.记录.读数来源, undefined);
  const r2 = ok(['weight', 'add', '--data-dir', dir, '--体重', '73', '--报数单位', 'kg', '--读数来源', '用户说',
    '--体脂率', '23', '--腰围', '85', '--发生时间', '2026-12-03T08:00:00+08:00', '--时间来源', '用户说明']);
  assert.strictEqual(r2.记录.体重, 73);
  assert.strictEqual(r2.记录.体脂率, 23);
  assert.strictEqual(r2.记录.腰围, 85);
  // 一个数都没有 → missing_arg；体脂率越界 → schema 拒
  fail(['weight', 'add', '--data-dir', dir], 'missing_arg');
  fail(['weight', 'add', '--data-dir', dir, '--体脂率', '120'], 'schema_invalid');
  fail(['weight', 'add', '--data-dir', dir, '--腰围', '0'], 'schema_invalid');
  // 每日值里体脂率跟着走；只有体脂率的那天体重是 null，参考体重不用它
  const w = readWeightDerived(dir);
  assert.deepStrictEqual(w.每日值.map((d) => d.体重), [75, null, 73]);
  assert.strictEqual(w.每日值[1].体脂率, 24.5);
});

test('体重卡：一天称几次都记、参考体重取当天最早一条；单条偏离大、7 天平均变化不到阈值时目标不变', (root) => {
  const dir = path.join(root, '一天多次');
  weightProfile(dir);
  ok(WP(dir, 74.5, '2026-12-02'));
  // 同一天晚些时候称出一个离谱的数：照记，但当天取最早的一条
  ok(['weight', 'add', '--data-dir', dir, '--体重', '40', '--报数单位', 'kg', '--读数来源', '用户说',
    '--发生时间', '2026-12-02T20:00:00+08:00', '--时间来源', '用户说明']);
  const list = ok(['list', '--data-dir', dir, '--类型', '体重'], { BWH_NOW: '2026-12-02T21:00:00+08:00' });
  assert.strictEqual(list.记录.length, 2, '两次都记在 data/ 里');
  const w = readWeightDerived(dir);
  assert.strictEqual(w.每日值.find((d) => d.日期 === '2026-12-02').体重, 74.5, '当天取最早一条');
  assert.strictEqual(w.参考体重, 74.75);
  assert.strictEqual(w.待更新.满足, false);
  // 单条比前几天低不少，但摊进 7 天平均变化不到阈值：目标不变
  for (const d of ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08']) ok(WP(dir, 74.5, d), { BWH_NOW: d + 'T09:00:00+08:00' });
  const last = ok(WP(dir, 73, '2026-12-09'), { BWH_NOW: '2026-12-09T09:00:00+08:00' });
  assert.strictEqual(last.联动.已更新, false, '单条偏离大、平均变化不到 1 个 BMI → 不更新');
  const w2 = readWeightDerived(dir);
  assert.strictEqual(w2.基准体重.体重, 75, '基准体重没动');
  assert.strictEqual(w2.每日值.find((d) => d.日期 === '2026-12-09').体重, 73);
});

test('体重卡：最近连续两次（不同两天）都到 BMI 变化条件 → 自动更新为两次平均值，当天起按新体重算；单次达标不触发；回复带新旧能量档和蛋白对照', (root) => {
  const dir = path.join(root, '阈值触发');
  weightProfile(dir);
  // 12-02 一条 72：BMI 差 1.17 已达条件，但只有一次称重（必须不同的两天）→ 不判
  const r1 = ok(WP(dir, 72, '2026-12-02'), { BWH_NOW: '2026-12-02T09:00:00+08:00' });
  assert.strictEqual(r1.联动.已更新, false);
  assert.ok(r1.联动.原因.includes('两个不同日期'), '单次达标也不判：' + r1.联动.原因);
  // 12-03 又一条 72：两次（不同两天）都达标 → 更新为两次平均值 72
  const r2 = ok(WP(dir, 72, '2026-12-03'), { BWH_NOW: '2026-12-03T09:00:00+08:00' });
  assert.strictEqual(r2.联动.已更新, true);
  assert.strictEqual(r2.联动.触发, '阈值');
  assert.strictEqual(r2.联动.新基准体重, 72);
  assert.ok(!('撤回' in r2.联动), '联动返回里没有撤回字段（v1.0 §4.3 不提供撤回）');
  assert.strictEqual(r2.联动.两次.length, 2, '两次明细在返回里');
  assert.strictEqual(r2.联动.两次[0].日期, '2026-12-02');
  assert.strictEqual(r2.联动.两次[1].满足, true);
  assert.strictEqual(r2.联动.基准BMI >= 28, true, '触发前的基准在 28 线上');
  assert.ok(typeof r2.联动.参考BMI === 'number');
  assert.ok(r2.联动.蛋白 !== null, '蛋白变了要在对照里列出来');
  assert.ok(r2.联动.蛋白.旧.下限 > r2.联动.蛋白.新.下限, '减重方向蛋白跟着体重往下走');
  if (r2.联动.能量档 !== null) {
    assert.ok(r2.联动.能量档.旧 && r2.联动.能量档.新, '能量档对照带旧、新两栏');
  }
  // 第二次没达标就不触发：12-04 回到 74（BMI 差 0.195）→ 两次里有一次没到 → 不更新
  const dirB = path.join(root, '阈值触发-第二次没到');
  weightProfile(dirB);
  ok(WP(dirB, 72, '2026-12-02'), { BWH_NOW: '2026-12-02T09:00:00+08:00' });
  const rB = ok(WP(dirB, 74, '2026-12-03'), { BWH_NOW: '2026-12-03T09:00:00+08:00' });
  assert.strictEqual(rB.联动.已更新, false, '只有一次达标不触发');
  assert.ok(rB.联动.原因.includes('还没有都达到更新条件'));
  // 档案快照：当前体重 = 两次平均值，体重来源 = 体重卡，触发 = 阈值
  const prof = ok(['profile', 'get', '--data-dir', dir], { BWH_NOW: '2026-12-03T09:30:00+08:00' });
  assert.strictEqual(prof.档案.当前体重, 72);
  assert.strictEqual(prof.档案.体重来源, '体重卡');
  assert.strictEqual(prof.档案.触发, '阈值');
  // 从触发那天起目标按新体重；前一天不变
  const now = { BWH_NOW: '2026-12-04T09:00:00+08:00' };
  const led2 = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-02'], now);
  const led3 = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03'], now);
  assert.notDeepStrictEqual(led3.能量槽, led2.能量槽, '12-03 起按新体重算');
  const led1 = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-01'], now);
  assert.deepStrictEqual(led1.能量槽, led2.能量槽, '之前的日子的目标不被改写');
  // 派生里的基准体重跟着走
  const w = readWeightDerived(dir);
  assert.deepStrictEqual(w.基准体重, { 体重: 72, 来源: '体重卡', 生效日期: '2026-12-03' });
});test('体重卡附加：BMI 变化恰好 1 触发、差一点不到 1 不触发——两侧各一条（两次、不同两天）', (root) => {
  // 160 cm 下 BMI 每 1 = 体重 2.56 kg。基准 75（BMI 29.296875）的「恰好差 1」体重 = 72.44，差一点 = 72.45（差 0.996）。
  const mk = (name, daily, expect) => {
    const dir = path.join(root, name);
    weightProfile(dir);
    ok(WP(dir, daily, '2026-12-02'), { BWH_NOW: '2026-12-02T09:00:00+08:00' });
    const r = ok(WP(dir, daily, '2026-12-03'), { BWH_NOW: '2026-12-03T09:00:00+08:00' });
    return { dir, r };
  };
  const exact = mk('恰好差1', 72.44);
  assert.strictEqual(exact.r.联动.已更新, true, 'BMI 差恰好 1（比较精度 6 位）要触发');
  assert.strictEqual(exact.r.联动.触发, '阈值');
  assert.strictEqual(exact.r.联动.新基准体重, 72.44, '更新为两次平均值');
  assert.strictEqual(exact.r.联动.两次[1].BMI差, 1);
  const under = mk('差一点', 72.45);
  assert.strictEqual(under.r.联动.已更新, false, 'BMI 差 0.996（差一点不到 1）不触发，不能被四舍五入抬成 1');
  assert.ok(under.r.联动.原因.includes('还没有都达到更新条件'), '不触发时原因写明两次没都到条件');
  const w = readWeightDerived(under.dir);
  assert.strictEqual(w.基准体重.体重, 75, '差一点不到 1：基准体重没动');
});test('体重卡：BMI 跨线（连续两次都跨）即使没到阈值也更新，触发标「BMI 跨线」；回复不出现人群名称；蛋白改按实际体重算', (root) => {
  const dir = path.join(root, '跨线触发');
  weightProfile(dir, 72); // BMI 28.125，压着 28 线
  // 12-02 一条 71.5（BMI 27.96875，已跨线）：只有一次，不判
  const r1 = ok(WP(dir, 71.5, '2026-12-02'));
  assert.strictEqual(r1.联动.已更新, false);
  assert.ok(r1.联动.原因.includes('两个不同日期'));
  // 12-03 又一条 71.5：两次都跨线 → 更新为平均值 71.5，BMI 差只有 0.156
  const r2 = ok(WP(dir, 71.5, '2026-12-03'));
  assert.strictEqual(r2.联动.已更新, true);
  assert.strictEqual(r2.联动.触发, 'BMI 跨线');
  assert.strictEqual(r2.联动.新基准体重, 71.5);
  assert.ok(r2.联动.参考BMI < 28 && r2.联动.基准BMI >= 28, '基准在线上、两次都在线下');
  assert.ok(r2.联动.两次.every((x) => x.跨过的线 === 28), '两次都标跨过的线');
  assert.ok(r2.联动.蛋白 !== null, '跨过 28 蛋白改按实际体重算，对照里列出来');
  // 人群名称不说：查的是给用户念的固定句（说明、原因）；能量档的「档名」（如「正常减重」）按 3.6.4 要列，不在禁语里
  const spoken = [r2.联动.说明, r2.联动.原因].filter(Boolean).join('；');
  assert.ok(!spoken.match(/肥胖|超重|不算/), '联动回复不出现人群名称');
  assert.ok(!JSON.stringify(r2.联动).match(/不算肥胖|已经不是肥胖|脱离肥胖/), '联动回复不出现人群判断句');
  const prof = ok(['profile', 'get', '--data-dir', dir]);
  assert.strictEqual(prof.档案.触发, 'BMI 跨线');
});test('体重卡：联动自动更新后没有撤回入口（v1.0 §4.3 不提供撤回）——「目标先不变」参数已删，基准体重不停在可撤回状态', (root) => {
  const dir = path.join(root, '无撤回');
  weightProfile(dir);
  // 两次（不同两天）都达标 → 自动更新为平均值
  ok(WP(dir, 72, '2026-12-02'), { BWH_NOW: '2026-12-02T09:00:00+08:00' });
  const trigger = ok(WP(dir, 72, '2026-12-03'), { BWH_NOW: '2026-12-03T09:00:00+08:00' });
  assert.strictEqual(trigger.联动.已更新, true);
  assert.strictEqual(trigger.联动.新基准体重, 72);
  // 「目标先不变」参数已删：传了报 unknown_option，基准不动
  fail(['weight', 'add', '--data-dir', dir, '--目标不变', 'true'], 'unknown_option');
  const prof = ok(['profile', 'get', '--data-dir', dir], { BWH_NOW: '2026-12-04T09:00:00+08:00' });
  assert.strictEqual(prof.档案.当前体重, 72, '基准体重保持更新值，没有撤回路径');
  assert.strictEqual(prof.档案.触发, '阈值');
  // 之后照常判：回到 75 附近两次也会再触发（涨回去同样按规则走）
  ok(WP(dir, 75, '2026-12-04'), { BWH_NOW: '2026-12-04T09:00:00+08:00' });
  const again = ok(WP(dir, 75, '2026-12-05'), { BWH_NOW: '2026-12-05T09:00:00+08:00' });
  assert.strictEqual(again.联动.已更新, true, '涨回去、两次都到条件也按规则更新');
  assert.strictEqual(again.联动.新基准体重, 75);
});test('体重卡附加：到达目标体重问一次（两周内不重复问），到达判断按参考体重', (root) => {
  const dir = path.join(root, '到达目标');
  ok(['profile', 'set', '--data-dir', dir, '--昵称', '测试丙', '--性别', '女', '--出生年份', '1990',
    '--身高', '160', '--当前体重', '65', '--腰围', '78', '--运动习惯', '有规律运动', '--活动档', '有规律运动',
    '--目标方向', '减重', '--所选档', '正常减重',
    '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '60', '--期望时间', '示例'], { BWH_NOW: '2026-12-01T09:00:00+08:00' });
  let asked = null;
  for (const d of ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08']) {
    const r = ok(WP(dir, 60, d), { BWH_NOW: d + 'T09:00:00+08:00' });
    if (r.回复.到目标了 && r.回复.到目标了.问) { asked = r; break; }
  }
  assert.ok(asked, '参考体重到达目标时要问');
  assert.strictEqual(asked.回复.到目标了.原话, '已经到了你设定的目标体重。要不要把目标改成维持，或者设一个新目标？');
  assert.strictEqual(asked.记录.问换目标, true);
  assert.strictEqual(asked.回复.距目标, 0);
  // 用户没回应，下次称重不再问（两周内）
  const day = String(Number(asked.归属日期.slice(8, 10)) + 1).padStart(2, '0');
  const next = ok(WP(dir, 60, asked.归属日期.slice(0, 8) + day), { BWH_NOW: asked.归属日期.slice(0, 8) + day + 'T09:00:00+08:00' });
  assert.strictEqual(next.回复.到目标了.问, false);
  assert.strictEqual(next.回复.到目标了.上次问过.slice(0, 10), asked.归属日期);
});

test('体重卡 附加：增重用户连续两次 BMI 升满 1 同样触发，更新为两次平均值', (root) => {
  const dir = path.join(root, '增重触发');
  ok(['profile', 'set', '--data-dir', dir, '--昵称', '测试丁', '--性别', '男', '--出生年份', '1990',
    '--身高', '170', '--当前体重', '55', '--腰围', '70', '--运动习惯', '有规律运动', '--活动档', '有规律运动',
    '--目标方向', '增重', '--所选档', '体重增加',
    '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '70', '--期望时间', '示例'], { BWH_NOW: '2026-12-01T09:00:00+08:00' });
  // 12-02 一条 58（BMI 差 1.03 已达标）：单次不判
  const r1 = ok(WP(dir, 58, '2026-12-02'), { BWH_NOW: '2026-12-02T09:00:00+08:00' });
  assert.strictEqual(r1.联动.已更新, false, '单次达标不触发');
  // 12-03 又一条 58：两次都达标 → 平均值 58
  const r = ok(WP(dir, 58, '2026-12-03'), { BWH_NOW: '2026-12-03T09:00:00+08:00' });
  assert.strictEqual(r.联动.已更新, true);
  assert.strictEqual(r.联动.触发, '阈值');
  assert.strictEqual(r.联动.新基准体重, 58);
  assert.ok(r.联动.蛋白.旧.下限 < r.联动.蛋白.新.下限, '增重方向蛋白跟着体重往上走');
});test('体重卡附加：更正、撤销照常——改体重必须带单位；更正后带联动复查；撤销后派生不再算那一条', (root) => {
  const dir = path.join(root, '更正撤销');
  weightProfile(dir);
  const r = ok(WP(dir, 72, '2026-12-02'));
  // 只改单位不改数 → 拦
  fail(['correct', '--data-dir', dir, '--id', r.记录.id, '--报数单位', '斤'], 'invalid_arg');
  // 改数：斤 → ÷2 存（149 斤 = 74.5 kg；此时只有一次称重，复查可判为 false）
  const c = ok(['correct', '--data-dir', dir, '--id', r.记录.id, '--体重', '149', '--报数单位', '斤']);
  assert.strictEqual(c.记录.体重, 74.5);
  assert.strictEqual(c.记录.报数单位, '斤');
  assert.ok(c.联动复查, '体重更正带联动复查');
  assert.strictEqual(c.联动复查.可判, false, '只有一次称重（不同的两天才判）');
  assert.strictEqual(c.联动复查.满足, false);
  // 再记一次 72（12-03）：74.5（BMI 差 0.195）与 72（1.172）两次里只有一次达标 → 不触发
  const r2 = ok(WP(dir, 72, '2026-12-03'), { BWH_NOW: '2026-12-03T09:00:00+08:00' });
  assert.strictEqual(r2.联动.已更新, false, '两次里只有一次到条件：不触发');
  const prof = ok(['profile', 'get', '--data-dir', dir]);
  assert.strictEqual(prof.档案.当前体重, 75, '基准体重没动');
  // 撤销多记的一条
  const r3 = ok(WP(dir, 70, '2026-12-04'), { BWH_NOW: '2026-12-04T10:00:00+08:00' });
  const u = ok(['correct', '--data-dir', dir, '--id', r3.记录.id, '--撤销', 'true']);
  assert.strictEqual(u.撤销的类型, '体重');
  const list = ok(['list', '--data-dir', dir, '--类型', '体重'], { BWH_NOW: '2026-12-04T10:00:00+08:00' });
  assert.strictEqual(list.记录.filter((x) => x.id === r3.记录.id).length, 0, '撤销的记录不再列出');
  const w = readWeightDerived(dir);
  assert.strictEqual(w.每日值.find((d) => d.日期 === '2026-12-04'), undefined, '撤销后当天没有每日值');
});test('体重卡：单位存疑先问后写——kg 超 130 没带 --单位确认 拒绝写入返回 unit_confirm，带了才写；没说单位超出公斤合理带（25～130）也先问；斤不用确认；更正成 kg 超 130 同一道', (root) => {
  const dir = path.join(root, '单位确认');
  weightProfile(dir);
  // 明确 kg、数超过 130：没带 --单位确认 → unit_confirm，不写入
  const e1 = fail(['weight', 'add', '--data-dir', dir, '--体重', '135', '--报数单位', 'kg', '--读数来源', '用户说'], 'unit_confirm');
  assert.strictEqual(e1.详情.回复原话, '这个数是公斤还是斤？说一声我再记。');
  assert.strictEqual(e1.详情.报的数, 135);
  assert.strictEqual(ok(['list', '--data-dir', dir, '--类型', '体重']).记录.length, 0, '拒绝时不写入');
  // 没说单位、超出公斤合理带（按斤正合适）→ unit_confirm
  const e2 = fail(['weight', 'add', '--data-dir', dir, '--体重', '135', '--读数来源', '用户说'], 'unit_confirm');
  assert.ok(e2.详情.情况.includes('按斤理解正合适'));
  // 用户确认是公斤 → 带 --单位确认 true 写入
  const r = ok(['weight', 'add', '--data-dir', dir, '--体重', '135', '--报数单位', 'kg', '--单位确认', 'true', '--读数来源', '用户说',
    '--发生时间', '2026-12-02T08:00:00+08:00', '--时间来源', '用户说明']);
  assert.strictEqual(r.记录.体重, 135);
  // 确认参数不越过硬范围：500 kg 带 --单位确认 一样拒（10～400 kg）
  fail(['weight', 'add', '--data-dir', dir, '--体重', '500', '--报数单位', 'kg', '--单位确认', 'true', '--读数来源', '用户说'], 'weight_out_of_range');
  // 斤从来不用确认：270 斤 = 135 kg 直接写
  const r2 = ok(['weight', 'add', '--data-dir', dir, '--体重', '270', '--报数单位', '斤', '--读数来源', '用户说',
    '--发生时间', '2026-12-03T08:00:00+08:00', '--时间来源', '用户说明']);
  assert.strictEqual(r2.记录.体重, 135);
  // 更正成 kg 超 130：同一道。原记录（74）没触发过联动快照，所以只复查、不恢复基准。
  // 0.3.16 的复查是「最近两次、不同两天」口径：两天都到条件才算满足——第二天也改成 135 才满足
  const dir2 = path.join(root, '单位确认更正');
  weightProfile(dir2);
  const w0 = ok(WP(dir2, 74, '2026-12-02'));
  const w1 = ok(WP(dir2, 74, '2026-12-03'), { BWH_NOW: '2026-12-03T09:00:00+08:00' });
  fail(['correct', '--data-dir', dir2, '--id', w0.记录.id, '--体重', '135', '--报数单位', 'kg'], 'unit_confirm');
  const c = ok(['correct', '--data-dir', dir2, '--id', w0.记录.id, '--体重', '135', '--报数单位', 'kg', '--单位确认', 'true']);
  assert.strictEqual(c.记录.体重, 135);
  assert.strictEqual(c.联动复查.可判, true);
  assert.strictEqual(c.联动复查.满足, false, '两天里只有一天（改过的 135）到条件，另一次 74 没到');
  const c2 = ok(['correct', '--data-dir', dir2, '--id', w1.记录.id, '--体重', '135', '--报数单位', 'kg', '--单位确认', 'true']);
  assert.strictEqual(c2.联动复查.可判, true);
  assert.strictEqual(c2.联动复查.满足, true, '两次（135、135）都远超基准 75');
  assert.strictEqual(c2.联动复查.触发, '阈值');
  assert.strictEqual(c.联动复查.已恢复基准, undefined, '原记录没触发过联动快照，不恢复基准');
});

test('体重卡：错记触发联动后更正——恢复基准（不再满足 → 恢复为该快照之前的基准体重，旧快照不动）；起点改锚体重序列', (root) => {
  const dir = path.join(root, '更正恢复');
  weightProfile(dir, 62); // 身高 160、建档 62（2026-12-01，BMI 24.219）
  // 错记：135 kg 连续两天（12-02、12-03）→ 两次都远超条件 → 12-03 自动追加快照、基准被抬到 135
  const bad1 = ok(['weight', 'add', '--data-dir', dir, '--体重', '135', '--报数单位', 'kg', '--单位确认', 'true', '--读数来源', '用户说',
    '--发生时间', '2026-12-02T08:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-02T09:00:00+08:00' });
  assert.strictEqual(bad1.联动.已更新, false, '第一次错记只有一次，不判');
  const bad2 = ok(['weight', 'add', '--data-dir', dir, '--体重', '135', '--报数单位', 'kg', '--单位确认', 'true', '--读数来源', '用户说',
    '--发生时间', '2026-12-03T08:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-03T09:00:00+08:00' });
  assert.strictEqual(bad2.联动.已更新, true, '两次错记触发联动，基准被污染');
  assert.strictEqual(bad2.联动.新基准体重, 135);
  // 更正第二条（12-03）为 135 斤 = 67.5 kg：按更正后的两次（135、67.5）对基准 135 判——只有一次达标 → 不再满足
  //   → 恢复为该快照之前的基准体重 62（v1.0 规则下恢复值 = 快照前的基准，不再是两次平均值）。
  //   「当初触发过」按记录时间对：联动快照的记录时间 = 第二次错记的记录时间，所以更正第二条才恢复
  const c = ok(['correct', '--data-dir', dir, '--id', bad2.记录.id, '--体重', '135', '--报数单位', '斤'], { BWH_NOW: '2026-12-04T10:00:00+08:00' });
  assert.strictEqual(c.记录.体重, 67.5);
  assert.strictEqual(c.联动复查.已恢复基准, true, '更正的这条当初触发过联动，恢复基准');
  assert.strictEqual(c.联动复查.恢复到, 62, '不再满足条件：恢复为该快照之前的基准体重');
  // 旧快照不动、新快照追加
  const snaps = fs.readFileSync(path.join(ud(dir), 'data', '档案.jsonl'), 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l)).filter((r) => r.类型 === '档案');
  const polluted = snaps.filter((r) => r.触发 === '阈值' || r.触发 === 'BMI 跨线');
  assert.strictEqual(polluted.length, 1, '被污染的旧快照原样保留');
  assert.strictEqual(polluted[0].当前体重, 135, '旧快照的值就是错记触发时的两次平均值');
  const restored = snaps.filter((r) => r.触发 === '更正恢复');
  assert.strictEqual(restored.length, 1, '追加了一条更正恢复快照');
  assert.strictEqual(restored[0].当前体重, 62);
  assert.ok(restored[0].变更说明.indexOf('按更正后的记录不再满足更新条件') === 0, '变更说明照规定的写法');
  // 再更正第一条：两次（67.5、67.5）对恢复后的基准 62 又到条件了——复查照报「满足」，
  // 但更正不自动更新基准（那是 weight add 的事），也不再追加快照（恢复快照不是「阈值 / BMI 跨线」，不在恢复判定里）
  const c2 = ok(['correct', '--data-dir', dir, '--id', bad1.记录.id, '--体重', '135', '--报数单位', '斤'], { BWH_NOW: '2026-12-04T11:00:00+08:00' });
  assert.strictEqual(c2.记录.体重, 67.5);
  assert.strictEqual(c2.联动复查.满足, true);
  assert.strictEqual(c2.联动复查.已恢复基准, undefined, '这次没恢复：更正不落快照');
  // 起点改锚体重序列：更正后的第一天 67.5，不再是被污染的快照值
  const w = readWeightDerived(dir);
  assert.deepStrictEqual(w.起点, { 体重: 67.5, 日期: '2026-12-02', 出处: '目标设定后首次称重' });
  assert.strictEqual(w.开始日期, '2026-12-01');
  // 之后再记一条，回复里的起点照实说
  const later = ok(WP(dir, 67.4, '2026-12-05'), { BWH_NOW: '2026-12-05T09:00:00+08:00' });
  assert.deepStrictEqual(later.回复.起点, { 日期: '2026-12-02', 体重: 67.5, 出处: '目标设定后首次称重' });
});test('体重卡：删掉派生重建，派生/体重.json 逐字节一致；健康面板体重区块随记录走', (root) => {
  const dir = path.join(root, '重建一致');
  weightProfile(dir);
  ok(WP(dir, 74, '2026-12-02'));
  ok(['weight', 'add', '--data-dir', dir, '--体脂率', '24', '--发生时间', '2026-12-02T20:00:00+08:00', '--时间来源', '用户说明']);
  ok(WP(dir, 73.4, '2026-12-03'));
  const before = fs.readFileSync(path.join(ud(dir), '派生', '体重.json'), 'utf8');
  h.rmStable(path.join(ud(dir), '派生'));
  ok(['view', '--data-dir', dir]);
  const after = fs.readFileSync(path.join(ud(dir), '派生', '体重.json'), 'utf8');
  assert.strictEqual(after, before, '派生/体重.json 重建后逐字节一致');
  const data = viewFiles(dir).data;
  assert.strictEqual(data.体重.派生.每日值.length, 3, '建档点 + 12-02（两条取最早）+ 12-03');
  assert.strictEqual(data.体重.派生.每日值[1].体重, 74);
  assert.strictEqual(data.体重.记录['2026-12-02'].length, 2, '健康面板当天记录两条都列');
  assert.strictEqual(data.体重.记录['2026-12-02'][1].体脂率, 24);
});

test('体重卡细则与入口：体重卡细则写明回复口径和禁语；SKILL.md、project/README、营养卡的体重更新提示都在', (root) => {
  const card = readSkill('project/体重卡.md');
  for (const s of [
    '**状态：已开放。**',
    '不问、不提醒、建档也不问',
    '数字只是复述和相减，不做判断',
    '不给饮食、运动指令',
    '不把体重变化和深蓝、浅蓝连在一起',
    '不评价体重、体脂率、BMI 高低',
    '只由用户改',
    '自动更新、不先问',
    '不提供撤回',
    '最近连续两次称重（必须是不同的两天',
    '两次的平均值',
    '不说人群名称',
    'bw weight add',
    'bw correct'
  ]) {
    assert.ok(card.includes(s), 'project/体重卡.md 里缺少：「' + s + '」');
  }
  // 禁语的反面也要写住：体重卡回复不推荐产品
  assert.ok(card.includes('体重卡回复里不推荐产品'));
  // 营养卡：体重更新提示
  const nutrition = readSkill('project/营养卡.md');
  assert.ok(nutrition.includes('体重更新提示') && nutrition.includes('今天起每日目标已按最新体重更新'), '营养卡.md 写明体重更新提示怎么说');
  // SKILL.md 卡片表、project/README、参数速查
  assert.ok(readSkill('SKILL.md').includes('| 体重卡 | 已开放 | `weight add`'), 'SKILL.md 卡片表有体重卡一行');
  assert.ok(readSkill('project/README.md').includes('`体重卡.md`'), 'project/README.md 列了体重卡细则');
  assert.ok(readSkill('references/记一餐速查.md').includes('体重卡'), '速查的照片类别里有体重卡');
});

// ---------- 健康面板 ----------
// 覆盖：「接下来怎么吃」的数据流、饮食建议记录、面板样式与四页（多样性、成就、第 N 天、近 7 天、体重页）、
// 格数口径，以及措辞和界面规则里脚本能测的部分。
const PANEL_LIB = require(path.join(SKILL_DIR, 'scripts', 'lib', 'panel.js'));

// 面板用的档案：和课程例同一人，只换目标方向和目标体重（假数）
function panelProfileArgs(dir, 方向, 目标) {
  return ['profile', 'set', '--data-dir', dir, '--昵称', '面板例', '--性别', '女', '--出生年份', '1990',
    '--身高', '160', '--当前体重', '75', '--腰围', '80', '--运动习惯', '有规律运动', '--活动档', '有规律运动', '--目标方向', 方向,
    '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无', '--目标体重', 目标, '--期望时间', '示例'];
}

// 某天某条的账本面板数据
function panelOf(dir, date, env) {
  return ok(['ledger', '--data-dir', dir, '--日期', date], env).面板;
}

test('多样性格子：克数照存、格数和评价由脚本算、保留到半格；不传按 0；产品不算进多样性；枚举外的折算来源和负数被拒；更正能改克数、没传的原样保留', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const D = '2026-12-03';
  const now = { BWH_NOW: D + 'T12:05:00+08:00' };
  ok(courseProfileArgs(dir), now);
  const m1 = ok(mealArgs(dir, '午餐', '多样的一餐', ['900', '120', '100', '20', '26'], ['--多样性-绿叶克数', '260', '--多样性-水果克数', '120', '--折干豆克数', '30', '--折算来源', '膳食指南互换', '--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明']), now);
  assert.deepStrictEqual(m1.记录.多样性, { 绿叶克数: 260, 水果克数: 120 });
  assert.strictEqual(m1.记录.折干豆克数, 30);
  assert.strictEqual(m1.记录.折算来源, '膳食指南互换');
  // 格数：260/100 → 2.5；120/50 → 2.5；30/25 → 1。评价：绿叶 ≥2 合格、水果 ≥2 优秀、豆制品 ≥1 合格
  let div = panelOf(dir, D, now).多样性;
  assert.strictEqual(div.绿叶.克, 260);
  assert.strictEqual(div.绿叶.格, 2.5);
  assert.deepStrictEqual(div.绿叶.评价, { 字: '合格', 色: 'in' });
  assert.strictEqual(div.水果.格, 2.5);
  assert.deepStrictEqual(div.水果.评价, { 字: '优秀', 色: 'hb' });
  assert.strictEqual(div.豆制品.格, 1);
  assert.deepStrictEqual(div.豆制品.评价, { 字: '合格', 色: 'in' });
  // 产品不算进多样性：拍一张深蓝，三样的格数都不动
  ok(servedArgs(dir, '深蓝', D + 'T15:00:00+08:00'), { BWH_NOW: D + 'T15:05:00+08:00' });
  div = panelOf(dir, D, now).多样性;
  assert.strictEqual(div.绿叶.克, 260);
  assert.strictEqual(div.豆制品.格, 1);
  // 枚举外的折算来源、负的克数：schema 拒绝、不写入
  fail(mealArgs(dir, '加餐', '错口径', ['100', '2', '20', '2', '2'], ['--折干豆克数', '25', '--折算来源', '按感觉', '--发生时间', D + 'T15:30:00+08:00', '--时间来源', '用户说明']), 'schema_invalid', { BWH_NOW: D + 'T15:35:00+08:00' });
  fail(mealArgs(dir, '加餐', '负克数', ['100', '2', '20', '2', '2'], ['--多样性-绿叶克数', '-1', '--发生时间', D + 'T15:30:00+08:00', '--时间来源', '用户说明']), 'schema_invalid', { BWH_NOW: D + 'T15:35:00+08:00' });
  // 更正：改绿叶、没传的水果和折干豆原样保留；格数和评价跟着变（400/100 = 4 格 → 推荐）
  const c1 = ok(['correct', '--data-dir', dir, '--id', m1.记录.id, '--多样性-绿叶克数', '400'], { BWH_NOW: D + 'T15:40:00+08:00' });
  assert.deepStrictEqual(c1.记录.多样性, { 绿叶克数: 400, 水果克数: 120 });
  assert.strictEqual(c1.记录.折干豆克数, 30);
  assert.strictEqual(c1.记录.折算来源, '膳食指南互换');
  div = panelOf(dir, D, now).多样性;
  assert.strictEqual(div.绿叶.格, 4);
  assert.deepStrictEqual(div.绿叶.评价, { 字: '推荐', 色: 'hb' });
  // 不传多样性的一餐：记录里没有这个字段，格数不变（合计还是这天的累计）
  const m2 = ok(mealArgs(dir, '晚餐', '普通的一餐', ['400', '30', '50', '10', '10'], ['--发生时间', D + 'T18:30:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D + 'T18:35:00+08:00' });
  assert.strictEqual(m2.记录.多样性, undefined);
  div = panelOf(dir, D, now).多样性;
  assert.strictEqual(div.绿叶.克, 400);
  assert.strictEqual(div.豆制品.克, 30);
  ok(['validate', '--data-dir', dir], { BWH_NOW: D + 'T18:40:00+08:00' });
});

test('三条：段和状态词逐字、正好到线算到、蛋白超过上限换说法不警示、增重不报吃多只有一条线、维持和减重各说各的', (root) => {
  const D = '2026-12-03';
  const mk = (name, 方向, 目标) => {
    const dir = path.join(root, name);
    const now = { BWH_NOW: D + 'T12:05:00+08:00' };
    ok(panelProfileArgs(dir, 方向, 目标), now);
    const slot = ok(['ledger', '--data-dir', dir, '--日期', D], now).能量槽;
    assert.strictEqual(slot.可用, true, name + '：档案齐全，能量槽可用');
    assert.strictEqual(typeof slot.纤维上端, 'number', name + '：纤维上端给出来');
    return { dir, now, slot };
  };
  // 写入时刻=发生时间+5 分钟（BWH_NOW 要写全 YYYY-MM-DDTHH:mm:ss+08:00，拼错一位脚本会静默退回真实时钟）
  const at5 = (hhmm) => { const p2 = (n) => String(n).padStart(2, '0'); const parts = hhmm.split(':').map(Number); return D + 'T' + p2(parts[0]) + ':' + p2(parts[1] + 5) + ':00+08:00'; };
  const meal = (d, est, hhmm) => ok(mealArgs(d.dir, '午餐', '边界餐', est.map(String), ['--发生时间', D + 'T' + hhmm + ':00+08:00', '--时间来源', '用户说明']), { BWH_NOW: at5(hhmm) });
  const round2 = (x) => Math.round(x * 100) / 100; // 和 panel.js 的 round2 同一口径，断言用
  const round4 = (x) => Math.round(x * 1e4) / 1e4; // 和 panel.js 的 round4 同一口径，断言用

  // 减重：正好吃到减重线 / 蛋白上限 / 纤维推荐量（分段槽：填充 = 摄入 ÷ 最后一条线，不封顶；线数组给页面画）
  const jian = mk('减重例', '减重', '60');
  const slot = jian.slot;
  const floorL = slot.不健康线;
  const hi = slot.所选.上沿;
  const keep = slot.档位['体重维持'].上沿;
  const plo = slot.蛋白.下限;
  const phi = slot.蛋白.上限;
  const flo = slot.纤维下限;
  assert.ok(floorL < hi && hi < keep, '前提：底线 < 减重线 < 超出线');
  meal(jian, [hi, phi, 100, 20, flo], '12:00');
  let t = panelOf(jian.dir, D, jian.now).三条;
  assert.strictEqual(t.能量.段, '减重', '正好到减重线还在「减重」段（边界含在低的一段）');
  assert.strictEqual(t.能量.词, '在减重范围里，还能吃一点');
  assert.strictEqual(t.能量.色, 'in');
  assert.strictEqual(t.能量.超出, false);
  assert.strictEqual(t.能量.填充, round2(hi / keep), '填充 = 摄入 ÷ 超出线（最后一条线）');
  assert.deepStrictEqual(t.能量.线, [round4(floorL / keep), round4(hi / keep), 1], '三条线 ÷ 超出线，从小到大，末位恒 1');
  assert.strictEqual(t.蛋白.段, '达标', '正好到蛋白上限也算达标（边界含在达标的一段）');
  assert.strictEqual(t.蛋白.词, '到目标了');
  assert.strictEqual(t.蛋白.色, 'full');
  assert.strictEqual(t.蛋白.超出, false, '正好到线不叠条纹');
  assert.strictEqual(t.蛋白.填充, 1);
  assert.deepStrictEqual(t.蛋白.线, [round4(plo / phi), 1], '蛋白两条线：目标线、上限线');
  assert.strictEqual(t.纤维.段, '达标', '纤维正好到推荐量算达标');
  assert.strictEqual(t.纤维.词, '够了');
  assert.strictEqual(t.纤维.超出, false);
  assert.strictEqual(t.纤维.填充, 1);
  assert.deepStrictEqual(t.纤维.线, [1], '纤维一条线：推荐量');
  assert.strictEqual(t.能量.说明, PANEL_LIB.BAR_NOTES.减重);
  assert.strictEqual(t.蛋白.说明, PANEL_LIB.BAR_NOTES.蛋白);
  assert.strictEqual(t.纤维.说明, PANEL_LIB.BAR_NOTES.纤维);
  // 再吃：能量过超出线（词吃多了、色还是灰蓝——警示只在线外条纹上）、蛋白严格超过（词换「超过上限了」、叠条纹、不警示）、纤维还是「够了」
  meal(jian, [keep - hi + 100, 1, 1, 1, flo], '15:00');
  t = panelOf(jian.dir, D, jian.now).三条;
  assert.strictEqual(t.能量.段, '超出', '过了超出线才是「超出」段');
  assert.strictEqual(t.能量.词, '吃多了，今天到不了减重目标');
  assert.strictEqual(t.能量.色, 'low');
  assert.strictEqual(t.能量.超出, true);
  assert.strictEqual(t.能量.填充, round2((keep + 100) / keep), '比例不封顶：超出的部分由线外条纹画');
  assert.strictEqual(t.蛋白.段, '超出');
  assert.strictEqual(t.蛋白.词, '超过上限了', '超过上限换说法，不配警告文字');
  assert.strictEqual(t.蛋白.色, 'low');
  assert.strictEqual(t.蛋白.超出, true, '超过蛋白上限叠条纹');
  assert.strictEqual(t.纤维.段, '达标', '纤维过了推荐量还是「够了」，没有上限档');
  assert.strictEqual(t.纤维.词, '够了');
  assert.strictEqual(t.纤维.超出, false);
  // 能量在所选下沿（底线之上）也是「减重」段；纤维正好到推荐量算「够了」；蛋白没到说「还没到目标」
  const guo = mk('过底线例', '减重', '60');
  meal(guo, [guo.slot.所选.下沿, 10, 40, 8, guo.slot.纤维下限], '12:00');
  t = panelOf(guo.dir, D, guo.now).三条;
  assert.strictEqual(t.能量.段, '减重', '下沿在底线之上，还是「减重」段');
  assert.strictEqual(t.纤维.段, '达标');
  assert.strictEqual(t.纤维.词, '够了');
  assert.strictEqual(t.纤维.填充, 1);
  assert.strictEqual(t.蛋白.段, '低');
  assert.strictEqual(t.蛋白.词, '还没到目标');

  // 减重没满：能量在线（不健康线）以下才是「低」段；底线到减重线之间已经是「减重」段（过底线例验过）
  const di1 = mk('没满例', '减重', '60');
  meal(di1, [di1.slot.不健康线 - 50, di1.slot.蛋白.下限 - 1, 1, 1, di1.slot.纤维下限 - 1], '12:00');
  t = panelOf(di1.dir, D, di1.now).三条;
  assert.strictEqual(t.能量.段, '低', '低于不健康线（底线）才是「低」段');
  assert.strictEqual(t.能量.词, '还没吃够');
  assert.strictEqual(t.能量.色, 'low');
  assert.strictEqual(t.能量.超出, false);
  assert.strictEqual(t.蛋白.词, '还没到目标');
  assert.strictEqual(t.蛋白.色, 'low');
  assert.strictEqual(t.纤维.词, '还没够');

  // 增重：只有一条线（线数组长度 1）；超过目标不提示，词还是「到增重目标了」，比例不封顶
  const zeng = mk('增重例', '增重', '80');
  assert.strictEqual(zeng.slot.所选.宽度, 0, '增重的档下沿 = 上沿，宽度 0');
  meal(zeng, [zeng.slot.所选.上沿, zeng.slot.蛋白.上限, 1, 1, zeng.slot.纤维下限], '12:00');
  t = panelOf(zeng.dir, D, zeng.now).三条;
  assert.strictEqual(t.能量.词, '到增重目标了');
  assert.strictEqual(t.能量.色, 'full');
  assert.deepStrictEqual(t.能量.线, [1], '增重一条线：增重目标');
  assert.strictEqual(t.能量.超出, false);
  meal(zeng, [100, 1, 1, 1, 1], '15:00');
  t = panelOf(zeng.dir, D, zeng.now).三条;
  assert.strictEqual(t.能量.词, '到增重目标了', '超过目标还是这一句');
  assert.strictEqual(t.能量.超出, false, '增重没有「吃多」');
  assert.strictEqual(t.能量.填充, round2((zeng.slot.所选.上沿 + 100) / zeng.slot.所选.上沿), '比例不封顶');
  assert.strictEqual(t.能量.说明, PANEL_LIB.BAR_NOTES.增重);

  // 维持：自己的两句话；两条线 = 维持带下沿、上沿
  const wei = mk('维持例', '维持', '75');
  meal(wei, [wei.slot.所选.下沿 + 10, wei.slot.蛋白.下限 + 1, 1, 1, wei.slot.纤维下限 + 1], '12:00');
  t = panelOf(wei.dir, D, wei.now).三条;
  assert.strictEqual(t.能量.词, '在维持范围里');
  assert.deepStrictEqual(t.能量.线, [round4(wei.slot.所选.下沿 / wei.slot.所选.上沿), 1], '维持两条线');
  assert.strictEqual(t.能量.说明, PANEL_LIB.BAR_NOTES.维持);
  meal(wei, [600, 1, 1, 1, 1], '15:00');
  t = panelOf(wei.dir, D, wei.now).三条;
  assert.strictEqual(t.能量.词, '吃多了');
  assert.strictEqual(t.能量.色, 'low');
  assert.strictEqual(t.能量.超出, true);

  // 近 7 天的格子：减重超出画「吃多了」、增重达标照「到位」画、维持超出画「吃多」、没满画「低」
  const cells = (d) => viewData(d.dir).data.近7天.各日.at(-1).能量;
  assert.strictEqual(cells(jian), 'over');
  assert.strictEqual(cells(zeng), 'in', '增重超过目标不画吃多的格子');
  assert.strictEqual(cells(wei), 'over');
  assert.strictEqual(cells(di1), 'low');
});

test('晚餐后的全天建议：只写产品建议记录（结果=是否落建议）、只给今天、窗口外不写；面板块在晚餐后窗口是「晚餐后」固定句；被核对挡下不写建议；缺口补上才结案', (root) => {
  const D = '2026-12-03';
  const 晚餐后句 = PANEL_LIB.NEXT_EAT_LINES.晚餐后;
  const evening = { BWH_NOW: D + 'T20:00:00+08:00' };

  // 甲：午餐（窗口外）已提过深蓝+浅蓝 → 晚餐（20 点）缺口仍在：两款都被 already_mentioned 挡下、不写建议记录；
  // 面板块照旧由 writeNextEatBlock 重新生成（晚餐后窗口 = 「晚餐后」固定句），单餐建议不标「已被替换」
  const dir = path.join(root, '甲');
  const morning = { BWH_NOW: D + 'T12:05:00+08:00' };
  ok(panelProfileArgs(dir, '减重', '60'), { BWH_NOW: D + 'T09:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], morning).能量槽;
  const r1 = ok(mealArgs(dir, '午餐', '中午的一餐', ['250', '10', '40', '8', '3'], ['--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明']), morning);
  assert.strictEqual(r1.全天建议.结果, '没有写入');
  assert.ok(r1.全天建议.原因.includes('窗口'), '原因写明不在窗口：' + r1.全天建议.原因);
  const lunchSugId = r1.建议.记录编号;
  const r2 = ok(mealArgs(dir, '晚餐', '缺口晚餐', [300, slot.蛋白.下限 - 60, 40, 5, slot.纤维下限 - 5].map(String), ['--发生时间', D + 'T18:30:00+08:00', '--时间来源', '用户说明']), evening);
  const adv2 = r2.全天建议;
  assert.strictEqual(adv2.结果, '没有写入', '午餐提过两款，晚餐重算一个建议都写不出');
  assert.deepStrictEqual(adv2.挡下的.map((x) => [x.产品, x.挡]), [['深蓝', 'already_mentioned'], ['浅蓝', 'already_mentioned']], '午餐提过，晚餐不再重复提');
  assert.deepStrictEqual(adv2.替代或取消, []);
  assert.deepStrictEqual(adv2.已被替换, [], '0.3.12 起单餐建议不再自动标已被替换');
  assert.strictEqual(adv2.建议, null, '当天两款都已提过，不再写新的全天建议');
  // 面板块：晚餐后窗口固定句，和「今天还剩」一起在落盘的饮食建议里
  const advBlock = r2.饮食建议;
  assert.deepStrictEqual(advBlock.行, [晚餐后句]);
  assert.deepStrictEqual(advBlock.今天还剩, ['睡前']);
  let data = viewData(dir).data;
  assert.deepStrictEqual(data.饮食建议[D].行, [晚餐后句], '查看页数据里的行照落盘原句给（固定句不上色）');
  assert.deepStrictEqual(data.饮食建议[D].今天还剩, ['睡前']);
  assert.strictEqual(data.饮食建议[D].关联建议.length, 0);
  const sugRows = () => ok(['list', '--data-dir', dir, '--类型', '建议', '--日期', D]).记录;
  assert.strictEqual(sugRows().find((s) => s.id === lunchSugId).当前状态, '已建议', '午餐单餐建议保持原状态，不被晚餐自动替换');

  // 丙：没提过任何产品的用户，晚餐缺口 → 写入全天建议（深蓝、浅蓝各一份）；随后打卡深蓝重算：
  // 蛋白缺口还在（深蓝只补一部分）、浅蓝已提过 → 两款都被挡、不写新建议，旧建议不动
  const dirC = path.join(root, '丙');
  ok(panelProfileArgs(dirC, '减重', '60'), { BWH_NOW: D + 'T09:00:00+08:00' });
  const slotC = ok(['ledger', '--data-dir', dirC, '--日期', D], evening).能量槽;
  const rc1 = ok(mealArgs(dirC, '晚餐', '缺口晚餐', [300, slotC.蛋白.下限 - 60, 40, 5, slotC.纤维下限 - 5].map(String), ['--发生时间', D + 'T18:30:00+08:00', '--时间来源', '用户说明']), evening);
  const advC1 = rc1.全天建议;
  assert.strictEqual(advC1.结果, '已写入');
  assert.deepStrictEqual(advC1.挡下的, []);
  assert.deepStrictEqual(advC1.建议.产品建议, [{ 产品: '深蓝', 份数: 1 }, { 产品: '浅蓝', 份数: 1 }]);
  const sugC1 = advC1.建议.记录编号;
  const rc2 = ok(servedArgs(dirC, '深蓝', D + 'T21:30:00+08:00'), { BWH_NOW: D + 'T21:30:00+08:00' });
  assert.strictEqual(rc2.全天建议.结果, '没有写入', '深蓝已记 1 份（daily_recommended）、浅蓝已提过：不再写新建议');
  assert.deepStrictEqual(rc2.全天建议.替代或取消, [], '蛋白缺口还在（深蓝只补一部分），旧建议不动');
  assert.strictEqual(rc2.全天建议.建议, null);
  data = viewData(dirC).data;
  assert.strictEqual(data.饮食建议[D].关联建议.length, 0);
  assert.strictEqual(ok(['list', '--data-dir', dirC, '--类型', '建议', '--日期', D]).记录.find((s) => s.id === sugC1).当前状态, '已建议');

  // 到位：能量在减重/维持/达标段、蛋白纤维都过目标 → 面板块给「都够了」固定句，不写建议
  const dir2 = path.join(root, '到位');
  ok(panelProfileArgs(dir2, '减重', '60'), { BWH_NOW: D + 'T09:00:00+08:00' });
  const slot2 = ok(['ledger', '--data-dir', dir2, '--日期', D], evening).能量槽;
  const r4 = ok(mealArgs(dir2, '晚餐', '到位晚餐', [slot2.所选.下沿 + 10, slot2.蛋白.下限 + 1, 1, 1, slot2.纤维下限 + 1].map(String), ['--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r4.全天建议.结果, '没有写入', '没有缺口就不写建议记录');
  assert.strictEqual(r4.全天建议.建议, null);
  assert.deepStrictEqual(r4.饮食建议.行, [PANEL_LIB.NEXT_EAT_LINES.都够了], '都到位时面板块是「都够了」固定句');
  data = viewData(dir2).data;
  assert.deepStrictEqual(data.饮食建议[D].行, [PANEL_LIB.NEXT_EAT_LINES.都够了]);
  assert.deepStrictEqual(ok(['list', '--data-dir', dir2, '--类型', '建议', '--日期', D]).记录, [], '到位时没有写建议记录');
  // 只给今天：窗口里补发昨天的餐，不写
  const r5 = ok(mealArgs(dir2, '晚餐', '昨天的晚餐', ['300', '120', '40', '5', '25'], ['--发生时间', '2026-12-02T19:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D + 'T20:05:00+08:00' });
  assert.strictEqual(r5.全天建议.结果, '没有写入');
  assert.ok(r5.全天建议.原因.includes('不是今天'));

  // 挡下：深蓝已记 3 份（记录层拍多少记多少）→ 到了每日推荐量 1，深蓝建议被 daily_recommended 挡下，浅蓝建议照给
  const dir3 = path.join(root, '挡下');
  ok(panelProfileArgs(dir3, '减重', '60'), { BWH_NOW: D + 'T08:00:00+08:00' });
  const slot3 = ok(['ledger', '--data-dir', dir3, '--日期', D], evening).能量槽;
  for (const hm of ['10:00', '11:00', '12:00']) ok(servedArgs(dir3, '深蓝', D + 'T' + hm + ':00+08:00'), morning);
  const r6 = ok(mealArgs(dir3, '晚餐', '缺口晚餐', [300, slot3.蛋白.下限 - 60, 1, 1, slot3.纤维下限 - 5].map(String), ['--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r6.全天建议.结果, '已写入', '浅蓝的建议照写');
  assert.strictEqual(r6.全天建议.挡下的.length, 1);
  assert.strictEqual(r6.全天建议.挡下的[0].产品, '深蓝');
  assert.strictEqual(r6.全天建议.挡下的[0].挡, 'daily_recommended');
  assert.deepStrictEqual(r6.全天建议.建议.产品建议, [{ 产品: '浅蓝', 份数: 1 }]);
  assert.ok(ok(['list', '--data-dir', dir3, '--类型', '建议', '--日期', D]).记录.find((s) => s.当前状态 === '已建议').依据.includes('另一条建议没能给出'));

  // 产品打卡也带全天建议；只有睡前、没有晚餐时不触发。21 点打卡（还没吃晚饭）→ 不写；
  // 记了晚餐（缺口都在）→ 21:30 再打卡 → 有晚餐记录，全天计算照做；撤销这份打卡 → 再算一次
  const dir4 = path.join(root, '产品与撤销');
  ok(panelProfileArgs(dir4, '减重', '60'), { BWH_NOW: D + 'T09:00:00+08:00' });
  const slot4 = ok(['ledger', '--data-dir', dir4, '--日期', D], { BWH_NOW: D + 'T12:00:00+08:00' }).能量槽;
  const p0 = ok(servedArgs(dir4, '深蓝', D + 'T21:00:00+08:00'), { BWH_NOW: D + 'T21:00:00+08:00' });
  assert.strictEqual(p0.全天建议.结果, '没有写入');
  assert.ok(p0.全天建议.原因.includes('晚餐'), '只有睡前、没有晚餐不触发：' + p0.全天建议.原因);
  assert.strictEqual(p0.全天建议.建议, null);
  // 记了晚餐（缺口都在）→ 21:05 重算照做：深蓝被 daily_recommended 挡下（已记 1 份），浅蓝的建议写进账本
  const m2 = ok(mealArgs(dir4, '晚餐', '缺口晚餐', [300, slot4.蛋白.下限 - 60, 40, 5, slot4.纤维下限 - 5].map(String), ['--发生时间', D + 'T18:30:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D + 'T21:05:00+08:00' });
  assert.strictEqual(m2.全天建议.结果, '已写入');
  assert.deepStrictEqual(m2.全天建议.建议.产品建议, [{ 产品: '浅蓝', 份数: 1 }]);
  // 21:30 再打卡深蓝、随后撤销这份打卡：两次重算都被挡（深蓝 daily_recommended、浅蓝 already_mentioned），不写建议
  const p1 = ok(servedArgs(dir4, '深蓝', D + 'T21:30:00+08:00'), { BWH_NOW: D + 'T21:30:00+08:00' });
  assert.strictEqual(p1.全天建议.结果, '没有写入');
  assert.deepStrictEqual(p1.全天建议.挡下的.map((x) => [x.产品, x.挡]), [['深蓝', 'daily_recommended'], ['浅蓝', 'already_mentioned']]);
  const u1 = ok(['correct', '--data-dir', dir4, '--id', p1.记录.id, '--撤销', 'true'], { BWH_NOW: D + 'T21:40:00+08:00' });
  assert.strictEqual(u1.全天建议.结果, '没有写入');
  ok(['validate', '--data-dir', dir4], evening);
});

test('记录成就、第 N 天、连续记录天数：只看有没有记录、断天归零；开始日期跟着目标走', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const at = (d, hm) => d + 'T' + hm + ':00+08:00';
  ok(panelProfileArgs(dir, '减重', '60'), { BWH_NOW: at('2026-12-01', '09:00') });
  const clockAt = (d) => ({ BWH_NOW: at(d, '12:05') });
  const dayMeal = (d) => ok(mealArgs(dir, '午餐', d + '的一餐', [500, 60, 60, 15, 26], ['--发生时间', at(d, '12:00'), '--时间来源', '用户说明']), clockAt(d));
  dayMeal('2026-12-01');
  ok(['weight', 'add', '--data-dir', dir, '--体重', '74', '--报数单位', 'kg', '--读数来源', '用户说', '--发生时间', at('2026-12-01', '08:30'), '--时间来源', '用户说明'], { BWH_NOW: at('2026-12-01', '09:05') });
  dayMeal('2026-12-02');
  dayMeal('2026-12-04');
  // 「今天」跟着最新一条记录的记录时间走（q.asOf）：补一条 12-05 的日确认把当天挪到 12-05（日确认不算「有记录的一天」，不影响连续天数）
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-05', '--完整', 'true'], { BWH_NOW: at('2026-12-05', '10:00') });
  let base = viewData(dir).data.面板基础;
  assert.strictEqual(base.开始日期, '2026-12-01', '开始日期 = 目标第一次生效那天');
  assert.strictEqual(base.第N天, 5, '12-05 是第 5 天');
  assert.strictEqual(base.连续记录天数, 1, '今天没记从昨天数：只有 12-04');
  assert.strictEqual(base.近7天启用, false, '近 7 天开关首期默认关');
  assert.deepStrictEqual(base.多样性每格, { 绿叶: '100 g 一格', 水果: '50 g 一格', 豆制品: '折干豆 25 g 一格' });
  assert.strictEqual(viewData(dir).data.体重.派生.开始日期, '2026-12-01', '体重模块的开始日期和面板同一个');
  // 补上 12-03：12-01 到 12-04 连续 4 天（今天 12-05 还没记，从昨天往前数）
  dayMeal('2026-12-03');
  assert.strictEqual(viewData(dir).data.面板基础.连续记录天数, 4);
  ok(['validate', '--data-dir', dir], { BWH_NOW: at('2026-12-05', '10:30') });
});

test('近 7 天：完整日按「够三餐」算（0.3.16 起，和确认全天分开）；增重不画吃多的格子；开关打开后页面才显示这一页', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const D = (n) => '2026-12-0' + n;
  ok(panelProfileArgs(dir, '减重', '60'), { BWH_NOW: D(1) + 'T08:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D(1)], { BWH_NOW: D(1) + 'T08:05:00+08:00' }).能量槽;
  const lo = slot.所选.下沿;
  const hi = slot.所选.上沿;
  const keep = slot.档位['体重维持'].上沿;
  const plo = slot.蛋白.下限;
  const phi = slot.蛋白.上限;
  const flo = slot.纤维下限;
  const fhi = slot.纤维上端;
  assert.ok(keep - hi >= 20, '前提：减重线和超出线之间放得下「过减重线」的那一天');
  // 12-01：能量在范围内、蛋白到目标、纤维够了；绿叶 2.5 格、水果 6 格（水果够了）；深蓝浅蓝各一份
  ok(mealArgs(dir, '午餐', '一号餐', [String((lo + hi) / 2), String(plo + 1), '1', '1', String(fhi)], ['--多样性-绿叶克数', '250', '--多样性-水果克数', '300', '--发生时间', D(1) + 'T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D(1) + 'T12:05:00+08:00' });
  ok(servedArgs(dir, '深蓝', D(1) + 'T10:00:00+08:00'), { BWH_NOW: D(1) + 'T12:06:00+08:00' });
  ok(servedArgs(dir, '浅蓝', D(1) + 'T10:30:00+08:00'), { BWH_NOW: D(1) + 'T12:07:00+08:00' });
  // 12-02：能量在不健康线以下、「低」格，蛋白没到、纤维够了（这餐不传多样性：老记录口径，格子「—」）
  ok(mealArgs(dir, '午餐', '二号餐', [String(slot.不健康线 - 50), String(plo - 1), '1', '1', String(fhi)], ['--发生时间', D(2) + 'T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D(2) + 'T12:05:00+08:00' });
  // 12-03：能量过超出线、蛋白正好到上限、纤维正好到推荐量；豆制品折干豆 100 g = 4 格
  ok(mealArgs(dir, '午餐', '三号餐', [String(keep + 60), String(phi), '1', '1', String(flo)], ['--折干豆克数', '100', '--折算来源', '膳食指南互换', '--发生时间', D(3) + 'T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D(3) + 'T12:05:00+08:00' });
  // 12-04：能量过减重线没到超出线、蛋白超过上限、纤维没到；不传多样性（格子「—」）
  ok(mealArgs(dir, '午餐', '四号餐', [String(hi + 10), String(phi + 2), '1', '1', String(flo - 1)], ['--发生时间', D(4) + 'T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D(4) + 'T12:05:00+08:00' });
  for (const n of [1, 2, 3, 4]) ok(['day', 'complete', '--data-dir', dir, '--日期', D(n), '--完整', 'true'], { BWH_NOW: D(n) + 'T21:00:00+08:00' });
  // 「今天」跟着最新一条记录的记录时间走：补一条 12-05 的加餐把当天挪到 12-05（这天只记了一餐，不算完整日）
  ok(mealArgs(dir, '加餐', '周五加餐', ['300', '120', '40', '5', '25'], ['--发生时间', '2026-12-05T09:30:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-05T10:00:00+08:00' });
  const wk = viewData(dir).data.近7天;
  assert.strictEqual(wk.启用, false, '数据总在，开关默认关');
  assert.deepStrictEqual(wk.各日.map((r) => r.日期), ['2026-11-29', '2026-11-30', ...[1, 2, 3, 4, 5].map(D)], '固定往前数 7 天');
  const byDate = {};
  for (const r of wk.各日) byDate[r.日期] = r;
  assert.strictEqual(byDate['2026-12-05'].是今天, true);
  // 完整日 = 早、午、晚三餐都有记录（0.3.16 起，v1.0 §6.1），和「今天就这些了」的确认分开——这些天各只有一餐，都不算完整日
  assert.deepStrictEqual([byDate['2026-12-01'].正餐数, byDate['2026-12-01'].够三餐], [1, false]);
  // 格子按分段槽的段名：能量 in/slow/over/low、蛋白 met/over/no、纤维 met/no
  assert.deepStrictEqual([byDate['2026-12-01'].能量, byDate['2026-12-01'].蛋白, byDate['2026-12-01'].纤维], ['in', 'met', 'met']);
  assert.deepStrictEqual([byDate['2026-12-02'].能量, byDate['2026-12-02'].蛋白, byDate['2026-12-02'].纤维], ['low', 'no', 'met']);
  assert.deepStrictEqual([byDate['2026-12-03'].能量, byDate['2026-12-03'].蛋白, byDate['2026-12-03'].纤维], ['over', 'met', 'met']);
  assert.deepStrictEqual([byDate['2026-12-04'].能量, byDate['2026-12-04'].蛋白, byDate['2026-12-04'].纤维], ['slow', 'over', 'no'], '过减重线、蛋白超上限、纤维没到各是一种格子');
  assert.strictEqual(byDate['2026-11-29'].能量, 'low', '没记录的日子三条照样算（能量没满），页面按「不到三餐」画格子');
  assert.deepStrictEqual([byDate['2026-11-29'].够三餐, byDate['2026-12-05'].够三餐], [false, false], '没记够三餐的和今天都不算完整日');
  assert.deepStrictEqual([byDate['2026-12-01'].深蓝, byDate['2026-12-01'].浅蓝, byDate['2026-12-02'].深蓝], [1, 1, 0]);
  // 多样性格子：没传多样性的日子（12-02、12-04）显示「—」，不是 0；记了的照格数给
  assert.deepStrictEqual([byDate['2026-12-01'].绿叶格, byDate['2026-12-01'].水果格], [2.5, 6]);
  assert.strictEqual(byDate['2026-12-02'].绿叶格, '—', '没记多样性的日子显示「—」');
  assert.strictEqual(byDate['2026-12-03'].豆制品格, 4);
  assert.strictEqual(byDate['2026-12-04'].豆制品格, '—', '没记多样性的日子显示「—」');
  // 旧版「周小结」统计随「这一周」面板一起删了，「明天怎么调整」取代它；数据里不再有「周小结」
  assert.strictEqual(wk.周小结, undefined, '周小结从查看页数据里删掉');
  assert.strictEqual(typeof wk.说明 === 'string' && wk.说明.length > 0, true, '近 7 天数据带着口径说明（材料，不下结论）');
  // 开关打开：改临时配置、重新 view → 数据标启用，页面按钮显示
  const page1 = renderViewPage(dir);
  assert.strictEqual(page1.ids['tab-week-btn'].hidden, true, '开关关着，页面不显示近 7 天');
  // 只记了一餐的日子画「不完整」表头和 c-unconf 底纹；第一行是「正餐打卡」的餐数
  const cells09 = page1.ids.week.querySelectorAll('.cell').map((e) => e.className);
  assert.ok(cells09.length > 0 && cells09.every((c) => c === 'cell c-unconf' || c === 'cell c-tbd'), '一餐的日子都画不完整底纹（今天列是占位）');
  assert.ok(page1.ids.week.textContent.includes('正餐打卡'), '第一行是正餐打卡');
  assert.ok(page1.ids.week.textContent.includes('不完整'), '不到两餐的表头标「不完整」');
  const calcTmp = path.join(root, 'calc-open.json');
  const cfg = JSON.parse(fs.readFileSync(path.join(SKILL_DIR, 'config', 'calc.json'), 'utf8'));
  cfg.面板.近7天页启用 = true;
  fs.writeFileSync(calcTmp, JSON.stringify(cfg), 'utf8');
  ok(['view', '--data-dir', dir], { BWH_NOW: '2026-12-05T10:05:00+08:00', BWH_CALC_FILE: calcTmp });
  const wk2 = viewData(dir).data;
  assert.strictEqual(wk2.近7天.启用, true);
  assert.strictEqual(wk2.面板基础.近7天启用, true);
  const page2 = renderViewPage(dir);
  assert.strictEqual(page2.ids['tab-week-btn'].hidden, false);
  assert.ok(page2.ids['week-range'].textContent.includes('11.29'), '近 7 天的范围写出来');
  assert.ok(page2.ids.week.textContent.includes('今天'), '表头有今天');
  assert.ok(page2.ids.week.textContent.includes('12.01'), '每列表头是日期');
  // 「明天怎么调整」面板取代「这一周」；这一阵没写过分析，画空态那句话
  assert.ok(page2.ids['week-sum'].textContent.includes('还没有分析'), '没有分析时空态那句话');
  assert.ok(page2.ids['week-sum-sub'].textContent === '', '没有分析时副行空着');
});

test('健康面板四页：今天页的状态词、接下来怎么吃、多样性格子、成就都照数据显示；记录页保留明细和「接下来怎么吃」的落盘记录；体重页在没有记录时说一句', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const D = '2026-12-03';
  const P = PANEL_LIB.DINNER_ADVICE_LINES;
  ok(panelProfileArgs(dir, '减重', '60'), { BWH_NOW: D + 'T09:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], { BWH_NOW: D + 'T12:05:00+08:00' }).能量槽;
  // 午餐只带一点蛋白和纤维，保证全天两条缺口都在；多样性克数放在晚餐那餐传。
  // 写入顺序照钟点排：浅蓝（19:35）在前、晚餐（20:00）在后，最后一条「接下来怎么吃」才是页面该显示的那条
  ok(mealArgs(dir, '午餐', '中午的一餐', ['250', '10', '40', '8', '3'], ['--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D + 'T12:05:00+08:00' });
  ok(servedArgs(dir, '浅蓝', D + 'T19:35:00+08:00'), { BWH_NOW: D + 'T19:35:00+08:00' });
  ok(mealArgs(dir, '晚餐', '缺口晚餐', [300, slot.蛋白.下限 - 60, 40, 5, 1].map(String), ['--多样性-绿叶克数', '260', '--多样性-水果克数', '120', '--折干豆克数', '30', '--折算来源', '膳食指南互换', '--发生时间', D + 'T18:30:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D + 'T20:00:00+08:00' });
  const page = renderViewPage(dir);
  // 页头和今天页（昵称进了页头的标签 chip）
  assert.ok(page.ids.chips.textContent.includes('面板例'), '昵称在页头的 chip 里');
  assert.strictEqual(page.ids['today-title'].textContent, '第 1 天');
  const barText = (id) => page.ids[id].textContent;
  assert.ok(barText('bar-energy').includes('还没吃够'), '能量条是脚本算的词');
  assert.ok(barText('bar-protein').includes('还没到目标'), '蛋白条是脚本算的词（蛋白说「目标」）');
  assert.ok(barText('bar-fiber').includes('还没够'), '纤维条是脚本算的词（纤维说「推荐量」，词是「还没够」）');
  // 接下来怎么吃（v1.0 §6.2）：晚餐写入重算生成的最新一条——晚餐后窗口给「晚餐后」固定句；
  // 副标题「根据 HH:MM X餐之后的记录」由 view 层按这条记录的发生时间拼
  assert.strictEqual(page.ids['advice-box'].hidden, false);
  assert.ok(page.ids['advice-time'].textContent.includes('根据 20:00 晚餐之后的记录'), '副标题照 v1.0 §6.2');
  assert.ok(page.ids['advice-lines'].textContent.includes(PANEL_LIB.NEXT_EAT_LINES.晚餐后), '晚餐后窗口的固定句在');
  assert.strictEqual(page.ids['advice-lines'].textContent.includes(PANEL_LIB.NEXT_EAT_LINES.都够了), false);
  // 多样性格子：格数和评价都是脚本算的，每格的说明照抄配置
  const varietyText = page.ids.variety.textContent;
  assert.ok(varietyText.includes('100 g 一格') && varietyText.includes('50 g 一格') && varietyText.includes('折干豆 25 g 一格'), '每格说明来自配置');
  assert.ok(varietyText.includes('合格'), '绿叶 2.5 格的评价字');
  assert.ok(varietyText.includes('优秀'), '水果 2.5 格的评价字');
  // 成就：只看记录行为
  const achvText = page.ids.achv.textContent;
  assert.ok(achvText.includes('连续记录') && achvText.includes('1 天'), '连续记录天数');
  assert.ok(achvText.includes('今天记了') && achvText.includes('3 条'), '今天记了 3 条（两餐 + 一份浅蓝）');
  // 记录格：按时间排一条一格——这一天的三格是 午餐(12:00)、晚餐(18:30)、浅蓝(19:35)，末尾补 2 个空格
  const slots = page.ids.hotbar.querySelectorAll('.px-slot');
  assert.deepStrictEqual(slots.map((s) => s.className), ['px-slot', 'px-slot', 'px-slot', 'px-slot empty', 'px-slot empty'], '三个记录格按时间排，末尾两个空格');
  assert.ok(page.ids.hotbar.textContent.includes('午') && page.ids.hotbar.textContent.includes('晚') && page.ids.hotbar.textContent.includes('浅'), '三个记录格的下标字都在');
  // 体重页：还没有记录时说一句，不说数
  assert.ok(page.ids.weight.textContent.includes('还没有体重记录'), '体重页空态');
  // 近 7 天按钮默认藏起来，页面还是画了数据
  assert.strictEqual(page.ids['tab-week-btn'].hidden, true);
  assert.ok(page.ids.week.textContent.includes('今天'), '近 7 天表照常画（按钮藏起来而已）');
  // 记录页：明细 + 五项合计；「接下来怎么吃」「建议」两块删掉了，落盘的行只在今天页
  assert.strictEqual(page.day.includes('接下来怎么吃（当时记下的）'), false, '记录页不再有「接下来怎么吃」');
  assert.strictEqual(page.day.includes(PANEL_LIB.NEXT_EAT_LINES.晚餐后), false, '记录页不再列建议的行');
  assert.ok(page.day.includes('含已拍卡的产品'), '账本写明含产品');
  assert.strictEqual(page.ids['day-title'].textContent, '12.03 今天', '默认打开最后一天');
  // 记录页的三条：分段画法（与今天页同款），数字「约」行保留
  const marks = page.findAll((e) => /px-bar__mark/.test(e.className));
  assert.strictEqual(marks.length, 6, '能量 3 线 + 蛋白 2 线 + 纤维 1 线');
  assert.ok(marks.every((m) => m.title !== '下限'), '线不再带「下限」提示');
  // 页面上不出现内部标记
  for (const s2 of ['暂未覆盖', '已建议', '被替代', '已取消', '产品服用', '面板基础']) {
    assert.strictEqual(page.day.includes(s2), false, '记录页不显示：「' + s2 + '」');
  }
});

test('文档与配置：速查、细则、产品卡、README、帮助、schema、calc、模板都写住了新东西', (root) => {
  const quick = readSkill('references/记一餐速查.md');
  // 速查「怎么回复」换成「照抄 回复稿」（v1.0 §4.6 四句的后三句），时间餐次由脚本定、填空表记识别
  for (const s of ['--多样性-绿叶克数', '--折干豆克数', '--折算来源', '膳食指南互换 / 食物成分表 / 蛋白折算 / 模型估计', '每样食物一行 `--单品`', '照抄 `回复稿`', '除「回复稿」外不另给具体的饮食指令', '认不出、估不稳就不传，不猜']) {
    assert.ok(quick.includes(s), '速查里缺少：「' + s + '」');
  }
  const detail = readSkill('project/营养卡.md');
  for (const s of ['多样性的克数', '--折算来源', '晚餐后窗口', '用户自己说「今天就这些了」时才做完整日确认']) {
    assert.ok(detail.includes(s), '营养卡细则里缺少：「' + s + '」');
  }
  const product = readSkill('project/产品卡.md');
  for (const s of ['全天建议', '全天蛋白还没到目标', '不自己改写行文、不报克数']) {
    assert.ok(product.includes(s), '产品卡细则里缺少：「' + s + '」');
  }
  const readme = fs.readFileSync(path.join(SKILL_DIR, 'scripts', 'README.md'), 'utf8');
  for (const s of ['lib/panel.js', '近7天页启用', '--多样性-绿叶克数', '全天建议']) {
    assert.ok(readme.includes(s), 'scripts/README.md 里缺少：「' + s + '」');
  }
  const help = ok(['help']);
  const mealHelp = help.命令.find((c) => c.命令 === 'meal add').说明;
  assert.ok(mealHelp.includes('--多样性-绿叶克数') && mealHelp.includes('按全天重算产品建议'), 'meal add 的帮助写了多样性和全天重算');
  assert.ok(help.命令.find((c) => c.命令 === 'product add').说明.includes('按全天重算产品建议'), 'product add 的帮助写了全天重算');
  const correctHelp = help.命令.find((c) => c.命令 === 'correct').说明;
  assert.ok(correctHelp.includes('多样性克数也可以更正') && correctHelp.includes('不再带全天状态行'), 'correct 的帮助写了多样性更正和新回复口径');
  const schema = JSON.parse(readSkill('config/schema.json'));
  assert.ok(schema.记录.饮食建议 && schema.记录.饮食建议.文件 === '建议.jsonl', 'schema 有饮食建议类型，落在 建议.jsonl');
  assert.deepStrictEqual(schema.枚举.折算来源, ['膳食指南互换', '食物成分表', '蛋白折算', '模型估计']);
  const calc = JSON.parse(readSkill('config/calc.json'));
  assert.strictEqual(calc.面板.绿叶每格克数, 100);
  assert.strictEqual(calc.面板.水果每格克数, 50);
  assert.strictEqual(calc.面板.折干豆每格克数, 25);
  assert.strictEqual(calc.面板.近7天页启用, false);
  assert.strictEqual(calc.纤维.无便秘提示上端, 30);
  const template = readSkill('templates/健康面板.html');
  for (const s of ['接下来怎么吃', '记完第一餐后这里会给出建议', '近 7 天', 'c-unconf', 'c-tbd', 'spriteValidate', 'Fusion Pixel 12px Proportional SC', '多样性每格', '这一天的三条', '不到两餐，这一天不画三条。', '明天怎么调整', '/*BWH:INLINE:PAGE_SPRITES:START*/']) {
    assert.ok(template.includes(s), '模板里缺少：「' + s + '」');
  }
  // 周对比整块从模板删掉了（素材包内联），这三个标记和被否掉的精灵不该再出现
  for (const s of ['<!--BWH_WEEK_START-->', '/*BWH_WEEK_JS_START*/', '/*BWH_WEEK_CALL_START*/', 'SPRITES.bed', 'SPRITES.jarNavy', 'SPRITES.bottleSky']) {
    assert.strictEqual(template.includes(s), false, '模板里不该再有：「' + s + '」');
  }
  // 字体以 base64 内联（font-display: block），不再靠用户装了字体；sha256 和演示页同源
  assert.ok(template.includes('@font-face'), '字体要内联：模板里应当有 @font-face');
  assert.ok(template.includes('data:font/woff2;base64,'), '字体 src 是 data:font/woff2 的 base64');
  assert.ok(template.includes('font-display: block'), '字体用 font-display: block');
  assert.ok(template.includes('sha256 043eae5e'), '内联字体要注明和演示页同源的 sha256（043eae5e…）');
});

// ---------- 单餐产品建议改版 ----------

test('单餐建议新句式：早餐、午餐照新条件句建议、时间节点「不限」；深蓝已记 1 份到每日推荐量后当天不再提；晚餐不判单餐线、原因写明走全天', (root) => {
  const now = { BWH_NOW: NOW };
  const at = (h) => D4 + 'T' + String(h).padStart(2, '0') + ':00:00';

  // 两条都触发：返回里是新句式，不再有「如果今天还没喝」和「睡前」
  const dir1 = path.join(root, '新句式');
  ok(mealTriggerProfileArgs(dir1, false), now);
  const r1 = ok(mealArgs(dir1, '早餐', '测试餐', TRIG_EST_LOW, ['--发生时间', at(8), '--时间来源', '用户说明']), now);
  assert.strictEqual(r1.建议.结果, '已建议');
  assert.strictEqual(r1.建议.单子[0].时间节点, '不限');
  assert.strictEqual(r1.建议.单子[0].条件句, '蛋白还没够，可以从饭菜里补，也可以选一份深蓝。');
  assert.strictEqual(r1.建议.单子[1].时间节点, '不限');
  assert.strictEqual(r1.建议.单子[1].条件句, '膳食纤维还没够，可以从饭菜里补，也可以选一份浅蓝。');
  for (const x of r1.建议.单子) {
    assert.strictEqual(x.条件句.includes('如果今天还没喝'), false, '新条件句去掉了「看今天有没有喝过」');
    assert.strictEqual(x.条件句.includes('睡前'), false, '新条件句去掉了时间指向');
  }

  // 深蓝今天已经拍过 1 份（到每日推荐量）：午餐蛋白低也不再提深蓝，只提浅蓝（0.3.12 定稿 §3.2）
  const dir2 = path.join(root, '拍过了');
  ok(mealTriggerProfileArgs(dir2, false), now);
  ok(servedArgs(dir2, '深蓝', D4 + 'T09:30:00'), now);
  const r2 = ok(mealArgs(dir2, '午餐', '测试餐', TRIG_EST_LOW, ['--发生时间', at(12), '--时间来源', '用户说明']), now);
  assert.deepStrictEqual(r2.建议.单子.map((x) => x.产品), ['浅蓝'], '深蓝已到每日推荐量，只提浅蓝');
  assert.strictEqual(r2.建议.挡下的[0].产品, '深蓝');

  // 晚餐不判单餐线：结果「无」，原因写明走全天
  const r3 = ok(mealArgs(dir2, '晚餐', '测试晚餐', TRIG_EST_LOW, ['--发生时间', at(19), '--时间来源', '用户说明']), now);
  assert.strictEqual(r3.建议.结果, '无');
  assert.ok(r3.建议.原因.includes('晚餐') && r3.建议.原因.includes('全天'), '晚餐不判的原因要写明走全天：' + r3.建议.原因);
});

test('晚餐的全天计算：记晚餐触发全天两条线、每项一份；正好到线不再建议那一项；都到线时面板块是「都够了」固定句', (root) => {
  const D = '2026-12-03';
  const evening = { BWH_NOW: D + 'T20:00:00+08:00' };

  // 全天蛋白正好 = 目标线：蛋白那项不算缺口；纤维还差 → 只建议浅蓝一份；面板块在晚餐后窗口给「晚餐后」固定句
  const dir1 = path.join(root, '正好到线');
  ok(panelProfileArgs(dir1, '减重', '60'), { BWH_NOW: D + 'T09:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir1, '--日期', D], evening).能量槽;
  const r1 = ok(mealArgs(dir1, '晚餐', '线上的晚餐', [300, slot.蛋白.下限, 40, 5, slot.纤维下限 - 5].map(String), ['--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r1.全天建议.结果, '已写入', '纤维缺口在 → 浅蓝的建议照写');
  assert.deepStrictEqual(r1.全天建议.建议.产品建议, [{ 产品: '浅蓝', 份数: 1 }], '蛋白正好到线不算缺口，只建议浅蓝');
  assert.deepStrictEqual(r1.全天建议.挡下的, []);
  assert.deepStrictEqual(r1.饮食建议.行, [PANEL_LIB.NEXT_EAT_LINES.晚餐后], '晚餐后窗口面板块是固定句');

  // 都到线、能量在槽里：不写建议记录，面板块给「都够了」固定句
  const dir2 = path.join(root, '到位');
  ok(panelProfileArgs(dir2, '减重', '60'), { BWH_NOW: D + 'T09:00:00+08:00' });
  const slot2 = ok(['ledger', '--data-dir', dir2, '--日期', D], evening).能量槽;
  const r2 = ok(mealArgs(dir2, '晚餐', '到位的晚餐', [(slot2.所选.下沿 + slot2.所选.上沿) / 2, slot2.蛋白.下限, 40, 5, slot2.纤维下限].map(String), ['--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r2.全天建议.结果, '没有写入', '没有缺口就不写建议');
  assert.strictEqual(r2.全天建议.建议, null);
  assert.deepStrictEqual(r2.全天建议.已被替换, []);
  assert.deepStrictEqual(r2.饮食建议.行, [PANEL_LIB.NEXT_EAT_LINES.都够了], '蛋白纤维都不缺、能量在段里 → 「都够了」固定句');
});

test('全天的纤维线按排便规律选档：不规律的档案全天线是 30 那一档，单餐线还是 8', (root) => {
  const D = '2026-12-03';
  const evening = { BWH_NOW: D + 'T20:00:00+08:00' };
  const profileNoRule = (dir) => panelProfileArgs(dir, '减重', '60').concat(['--排便规律', 'false']);

  const dir = path.join(root, '不规律');
  ok(profileNoRule(dir), { BWH_NOW: D + 'T09:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], evening).能量槽;
  assert.strictEqual(slot.纤维下限, 30, '不规律的档案全天纤维线是 30');
  // 全天纤维 28：规律档（25）够、不规律的档案不够 → 照样建议浅蓝
  const r1 = ok(mealArgs(dir, '晚餐', '二十八克纤维', [300, slot.蛋白.下限, 40, 5, 28].map(String), ['--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r1.全天建议.结果, '已写入', '28 在 30 的线下，浅蓝的建议在');
  assert.deepStrictEqual(r1.全天建议.建议.产品建议, [{ 产品: '浅蓝', 份数: 1 }]);
  // 单餐线还是 8：纤维 9 的一餐不触发单餐建议
  const r2 = ok(mealArgs(dir, '午餐', '九克纤维', [300, 30, 40, 10, 9], ['--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D + 'T12:05:00+08:00' });
  assert.strictEqual(r2.建议.结果, '无');
  assert.ok(r2.建议.原因.includes('不触发建议'));
  // 对照：规律的档案全天纤维 28 够了，能量在槽里 → 不写建议，面板块是「都够了」固定句
  const dir2 = path.join(root, '规律对照');
  ok(panelProfileArgs(dir2, '减重', '60'), { BWH_NOW: D + 'T09:00:00+08:00' });
  const slot2 = ok(['ledger', '--data-dir', dir2, '--日期', D], evening).能量槽;
  const r3 = ok(mealArgs(dir2, '晚餐', '二十八克纤维', [(slot2.所选.下沿 + slot2.所选.上沿) / 2, slot2.蛋白.下限, 40, 5, 28].map(String), ['--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r3.全天建议.结果, '没有写入', '规律的档案 28 过了 25 的线，纤维不算缺口');
  assert.strictEqual(r3.全天建议.建议, null);
  assert.deepStrictEqual(r3.饮食建议.行, [PANEL_LIB.NEXT_EAT_LINES.都够了], '都到位时面板块是「都够了」固定句');
});

test('不再自动标「已被替换」：每款每天最多提一次后，全天建议不再接手单餐建议，单餐建议保持原状态；夜里加餐重算也不动别人', (root) => {
  const now = { BWH_NOW: NOW };
  const at = (h) => D4 + 'T' + String(h).padStart(2, '0') + ':00:00';
  const D = D4;
  const evening = { BWH_NOW: D + 'T20:00:00+08:00' };

  const dir = path.join(root, '已被替换');
  ok(mealTriggerProfileArgs(dir, false), now);
  // 早餐 A：两条建议（深蓝+浅蓝）；早餐 B：当天两款都已提过 → 不再给建议
  const a1 = ok(mealArgs(dir, '早餐', 'A餐', TRIG_EST_LOW, ['--发生时间', at(7), '--时间来源', '用户说明']), now);
  const sugA = a1.建议.记录编号;
  const b1 = ok(mealArgs(dir, '早餐', 'B餐', TRIG_EST_LOW, ['--发生时间', at(8), '--时间来源', '用户说明']), now);
  assert.strictEqual(b1.建议.结果, '无', '当天两款都已提过，第二餐不再重复提');
  assert.strictEqual(b1.建议.挡下的.length, 2);

  // 晚餐记下（缺口都在）→ 全天重算：两款都被 already_mentioned 挡下、不写建议记录，sugA 保持「已建议」、不标「已被替换」
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], evening).能量槽;
  const r1 = ok(mealArgs(dir, '晚餐', '缺口晚餐', [300, slot.蛋白.下限 - 60, 40, 5, slot.纤维下限 - 15].map(String), ['--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r1.建议.结果, '无', '晚餐不判单餐线');
  const adv = r1.全天建议;
  assert.strictEqual(adv.结果, '没有写入', '当天两款都已提过，重算一个建议也写不出');
  assert.deepStrictEqual(adv.已被替换, []);
  assert.deepStrictEqual(adv.替代或取消, []);
  assert.strictEqual(adv.建议, null, '当天两款都已提过，不再写全天产品建议');
  assert.deepStrictEqual(adv.挡下的.map((x) => [x.产品, x.挡]), [['深蓝', 'already_mentioned'], ['浅蓝', 'already_mentioned']]);
  assert.deepStrictEqual(r1.饮食建议.行, [PANEL_LIB.NEXT_EAT_LINES.晚餐后], '面板块照旧重新生成：晚餐后窗口固定句');
  const rows = ok(['list', '--data-dir', dir, '--类型', '建议', '--日期', D]).记录;
  assert.strictEqual(rows.find((x) => x.id === sugA).当前状态, '已建议', 'sugA 保持已建议，不再被自动替换');

  // 之后夜里的加餐再触发重算：已被替换仍为空，不动任何人
  const r2 = ok(mealArgs(dir, '加餐', '夜里加餐', [50, 1, 10, 1, 1], ['--发生时间', D + 'T21:30:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D + 'T21:35:00+08:00' });
  assert.strictEqual(r2.全天建议.结果, '没有写入');
  assert.deepStrictEqual(r2.全天建议.已被替换, []);
  assert.deepStrictEqual(r2.全天建议.替代或取消, []);
});

test('晚餐后的重算：打卡补上纤维缺口 → 旧建议标已取消、不再出新建议；补记加餐把蛋白补过线 → 同样不再出', (root) => {
  const D = '2026-12-03';
  const evening = { BWH_NOW: D + 'T20:00:00+08:00' };
  const dir = path.join(root, '重算');
  ok(panelProfileArgs(dir, '减重', '60'), { BWH_NOW: D + 'T09:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], evening).能量槽;
  const r1 = ok(mealArgs(dir, '晚餐', '缺口晚餐', [300, slot.蛋白.下限 - 60, 40, 5, slot.纤维下限 - 5].map(String), ['--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r1.全天建议.结果, '已写入');
  const sug1 = r1.全天建议.建议.记录编号;
  // 打卡浅蓝：纤维缺口补上 → 旧建议「已取消」（缺口已补上）；深蓝当天已提过（且已记 0），因 already_mentioned 不再出新建议
  const p1 = ok(servedArgs(dir, '浅蓝', D + 'T21:30:00+08:00'), { BWH_NOW: D + 'T21:30:00+08:00' });
  assert.strictEqual(p1.全天建议.结果, '没有写入', '纤维缺口已补上、深蓝已提过：不写建议');
  assert.deepStrictEqual(p1.全天建议.替代或取消.map((x) => [x.建议编号, x.新状态]), [[sug1, '已取消']]);
  assert.strictEqual(p1.全天建议.建议, null, '深蓝今天已提过，不再写新建议');
  assert.deepStrictEqual(p1.全天建议.挡下的.map((x) => [x.产品, x.挡]), [['深蓝', 'already_mentioned']]);
  assert.deepStrictEqual(p1.饮食建议.行, [PANEL_LIB.NEXT_EAT_LINES.晚餐后], '面板块照旧重新生成：晚餐后窗口固定句');
  // 补记一份高蛋白加餐：蛋白缺口也补上 → 没有缺口、不写建议记录
  const r2 = ok(mealArgs(dir, '加餐', '蛋白加餐', [50, 80, 5, 1, 1], ['--发生时间', D + 'T21:45:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D + 'T21:50:00+08:00' });
  assert.strictEqual(r2.全天建议.结果, '没有写入', '蛋白缺口也补上了');
  assert.deepStrictEqual(r2.全天建议.替代或取消, []);
  assert.strictEqual(r2.全天建议.建议, null, '没有缺口就不写建议记录');
  assert.deepStrictEqual(r2.饮食建议.行, [PANEL_LIB.NEXT_EAT_LINES.晚餐后]);
});

test('全天建议的核对照旧：乳过敏不再挡深蓝（0.3.15）；能量贴着上沿时两条都被挡、不写建议；挡下的原因给助手看', (root) => {
  const D = '2026-12-03';
  const evening = { BWH_NOW: D + 'T20:00:00+08:00' };
  // 乳过敏：过敏不再分支——深蓝、浅蓝两条建议都给出（0.3.15 起）
  const dir1 = path.join(root, '乳过敏');
  ok(mealTriggerProfileArgs(dir1, true), { BWH_NOW: D + 'T09:00:00+08:00' });
  const slot1 = ok(['ledger', '--data-dir', dir1, '--日期', D], evening).能量槽;
  const r1 = ok(mealArgs(dir1, '晚餐', '缺口晚餐', [300, slot1.蛋白.下限 - 60, 40, 5, slot1.纤维下限 - 5].map(String), ['--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r1.全天建议.结果, '已写入');
  assert.deepStrictEqual(r1.全天建议.建议.产品建议, [{ 产品: '深蓝', 份数: 1 }, { 产品: '浅蓝', 份数: 1 }]);
  assert.strictEqual(r1.全天建议.挡下的.length, 0);
  // 档上沿：晚餐的能量贴着上沿，加上产品就越过 → 两条都被挡，不写建议；原因写在「挡下的」和「原因」里给助手看
  const dir2 = path.join(root, '档上沿');
  ok(mealTriggerProfileArgs(dir2, false), { BWH_NOW: D + 'T09:00:00+08:00' });
  const slot2 = ok(['ledger', '--data-dir', dir2, '--日期', D], evening).能量槽;
  const r2 = ok(mealArgs(dir2, '晚餐', '大能量晚餐', [slot2.所选.上沿, slot2.蛋白.下限 - 60, 40, 5, slot2.纤维下限 - 5].map(String), ['--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r2.全天建议.结果, '没有写入');
  assert.strictEqual(r2.全天建议.挡下的.length, 2);
  for (const b of r2.全天建议.挡下的) assert.ok(b.原因.includes('上沿'), '挡下的原因要写明是所选档上沿');
  assert.strictEqual(r2.全天建议.建议, null);
  assert.ok(r2.全天建议.原因.includes('挡下'), '原因写明有缺口但没能给出：' + r2.全天建议.原因);
});

test('补发和完整日流程：补发昨天的晚餐不给单餐建议、不做全天计算；全天产品推荐仍要「今天就这些了」确认后才给，且每天每款最多一次', (root) => {
  const D = '2026-12-03';
  const evening = { BWH_NOW: D + 'T20:00:00+08:00' };
  const dir = path.join(root, '补发与确认');
  ok(mealTriggerProfileArgs(dir, false), { BWH_NOW: D + 'T09:00:00+08:00' });
  // 补发昨天的晚餐：单餐建议「无」（晚餐本就不判单餐线），全天建议也不写（不是今天）
  const r1 = ok(mealArgs(dir, '晚餐', '昨天的晚餐', TRIG_EST_LOW, ['--发生时间', '2026-12-02T19:00:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r1.建议.结果, '无');
  assert.ok(r1.建议.原因, '没有单餐建议时给原因：' + r1.建议.原因);
  assert.strictEqual(r1.全天建议.结果, '没有写入');
  assert.ok(r1.全天建议.原因.includes('不是今天'));
  // 独立用户：完整日没确认时，手工 suggest add（范围 全天）照旧被 day_not_complete 拒
  const dirManual = path.join(root, '手工建议未确认');
  ok(mealTriggerProfileArgs(dirManual, false), { BWH_NOW: D + 'T09:00:00+08:00' });
  fail(['suggest', 'add', '--data-dir', dirManual, '--归属日期', D, '--范围', '全天', '--产品建议', '深蓝:1', '--依据', '测试'], 'day_not_complete', evening);
  // 晚上记今天的晚餐 → 全天建议自动写（深蓝、浅蓝各提一次）；这时完整日还没确认
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], evening).能量槽;
  const r2 = ok(mealArgs(dir, '晚餐', '今晚的晚餐', [300, slot.蛋白.下限 - 60, 40, 5, slot.纤维下限 - 5].map(String), ['--发生时间', D + 'T19:00:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r2.全天建议.结果, '已写入');
  let led = ok(['ledger', '--data-dir', dir, '--日期', D], evening);
  assert.strictEqual(led.全天判断.已做全天判断, false, '全天建议自动写，不等于完整日已确认');
  // 用户说「今天就这些了」→ 确认 → 完整日已确认；但当天两款已提过，手工再加被拒 already_mentioned（0.3.12 每天每款最多一次）
  ok(['day', 'complete', '--data-dir', dir, '--日期', D, '--完整', 'true'], { BWH_NOW: D + 'T21:00:00+08:00' });
  led = ok(['ledger', '--data-dir', dir, '--日期', D], { BWH_NOW: D + 'T21:05:00+08:00' });
  assert.strictEqual(led.全天判断.已做全天判断, true);
  fail(['suggest', 'add', '--data-dir', dir, '--归属日期', D, '--范围', '全天', '--产品建议', '深蓝:1', '--依据', '确认后测试'], 'already_mentioned', { BWH_NOW: D + 'T21:10:00+08:00' });
  // 另一位没提过产品的用户确认完整日后，手工 suggest add 放行
  ok(['day', 'complete', '--data-dir', dirManual, '--日期', D, '--完整', 'true'], { BWH_NOW: D + 'T21:00:00+08:00' });
  ok(['suggest', 'add', '--data-dir', dirManual, '--归属日期', D, '--范围', '全天', '--产品建议', '深蓝:1', '--依据', '确认后测试'], { BWH_NOW: D + 'T21:10:00+08:00' });
});

test('只有睡前、没有晚餐不触发全天计算——加餐、产品打卡都不触发，记了晚餐以后才恢复', (root) => {
  const D = '2026-12-03';
  const evening = { BWH_NOW: D + 'T22:00:00+08:00' };
  const dir = path.join(root, '只有睡前');
  ok(panelProfileArgs(dir, '减重', '60'), { BWH_NOW: D + 'T09:00:00+08:00' });
  // 21 点打卡浅蓝：睡前时段、没有晚餐 → 不写
  const p1 = ok(servedArgs(dir, '浅蓝', D + 'T21:00:00+08:00'), { BWH_NOW: D + 'T21:00:00+08:00' });
  assert.strictEqual(p1.全天建议.结果, '没有写入');
  assert.ok(p1.全天建议.原因.includes('晚餐'), '原因写明没有晚餐记录：' + p1.全天建议.原因);
  // 22 点补记一份加餐：还是没有晚餐 → 不写；加餐也不判单餐线
  const r1 = ok(mealArgs(dir, '加餐', '夜宵', [200, 5, 30, 3, 2], ['--发生时间', D + 'T21:40:00+08:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r1.全天建议.结果, '没有写入');
  assert.ok(r1.全天建议.原因.includes('晚餐'));
  assert.strictEqual(r1.建议.结果, '无', '加餐不判单餐线');
  // 23 点记下今天的晚餐 → 写入时就有晚餐记录了 → 全天计算照做
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], evening).能量槽;
  const r2 = ok(mealArgs(dir, '晚餐', '夜里的晚餐', [300, slot.蛋白.下限 - 60, 40, 5, slot.纤维下限 - 5].map(String), ['--发生时间', D + 'T22:30:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D + 'T23:00:00+08:00' });
  assert.strictEqual(r2.全天建议.结果, '已写入');
});

test('档案缺信息时：单餐线蛋白不判纤维照判（照旧）；全天计算因目标算不出而不写，原因说清缺什么', (root) => {
  const now = { BWH_NOW: NOW };
  const dir = path.join(root, '缺信息');
  ok(profileBaseArgs(dir), now);
  // 单餐：早餐纤维低 → 只建议浅蓝，蛋白这条线没判
  const r1 = ok(mealArgs(dir, '早餐', '测试餐', TRIG_EST_LOW, ['--发生时间', D4 + 'T08:00:00', '--时间来源', '用户说明']), now);
  assert.deepStrictEqual(r1.建议.单子.map((x) => x.产品), ['浅蓝']);
  assert.ok(r1.建议.未判[0].原因.includes('计算体重'));
  // 全天：晚餐记下（当天有晚餐记录），但档案算不出目标 → 不写，原因带提示
  const evening = { BWH_NOW: D4 + 'T20:00:00+08:00' };
  const r2 = ok(mealArgs(dir, '晚餐', '测试晚餐', TRIG_EST_LOW, ['--发生时间', D4 + 'T19:00:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r2.建议.结果, '无', '晚餐不判单餐线');
  assert.strictEqual(r2.全天建议.结果, '没有写入');
  assert.ok(r2.全天建议.原因.includes('算不出来'), '原因写明目标算不出：' + r2.全天建议.原因);
});

test('文档与配置：速查没有旧句式、有新口径；营养卡、产品卡、README、帮助、schema、calc、模板写住了新改动', (root) => {
  const quick = readSkill('references/记一餐速查.md');
  assert.strictEqual(quick.includes('如果今天还没喝'), false, '速查里不再有旧条件句');
  assert.strictEqual(quick.includes('先问一句是不是今天全部'), false, '速查里不再有「先问是不是今天全部」');
  assert.strictEqual(quick.includes('需要确认日期'), false, '速查里不再有「需要确认日期」这一层');
  for (const s of ['不先问今天喝没喝过', '晚餐后用户确认了「今天就这些了」', '先一句确认，然后**照抄 `回复稿`**', '时间一律用收到消息的时间']) {
    assert.ok(quick.includes(s), '速查里缺少：「' + s + '」');
  }
  const detail = readSkill('project/营养卡.md');
  for (const s of ['不用先问是不是今天全部摄入', '当天要有晚餐记录才写']) {
    assert.ok(detail.includes(s), '营养卡细则里缺少：「' + s + '」');
  }
  assert.strictEqual(detail.includes('晚餐后先问是不是今天全部摄入'), false, '营养卡细则里旧口径已删');
  const product = readSkill('project/产品卡.md');
  assert.ok(product.includes('当天要有晚餐记录才重算'), '产品卡里缺少新口径');
  const readme = fs.readFileSync(path.join(SKILL_DIR, 'scripts', 'README.md'), 'utf8');
  for (const s of ['已被替换', '只对早餐、午餐判', '当天要有晚餐记录']) {
    assert.ok(readme.includes(s), 'README 里缺少：「' + s + '」');
  }
  const help = ok(['help']);
  const mealHelp = help.命令.find((c) => c.命令 === 'meal add').说明;
  assert.ok(mealHelp.includes('每款一天最多提一次') && mealHelp.includes('当天有晚餐记录'), 'meal add 的帮助写了这两处');
  assert.strictEqual(mealHelp.includes('深蓝为睡前'), false, '帮助里不再有「深蓝为睡前」');
  const schema = JSON.parse(readSkill('config/schema.json'));
  assert.deepStrictEqual(schema.枚举.变更后状态, ['已服用', '已取消', '被替代', '已被替换']);
  const calc = JSON.parse(readSkill('config/calc.json'));
  assert.ok(calc.单餐触发.说明.includes('只对早餐、午餐判'), 'calc 的单餐触发说明写了新口径');
  // 记录页不再有建议块：已被替换的那句说明搬到摘要（lib/view.js 的 summaryMarkdown 里）
  const viewLib = fs.readFileSync(path.join(SKILL_DIR, 'scripts', 'lib', 'view.js'), 'utf8');
  assert.ok(viewLib.includes('已由晚餐后的全天建议接手'), '摘要里保留已被替换的说明');
});

// ---------- 健康面板对齐演示页（自动测试） ----------
// 用手工造的数据目录（外壳 = 现行模板，数据文件照 view.js 产出的形状手写）：几何、颜色类、格子排序这些
// 精确到像素/类名的断言，走真实写入命令凑不出刚好 0.72/0.85 这样的数，造数直给。

test('健康面板：能量条填充和竖线按 u 取整、饮食建议行新旧两种形状、记录格按时间排一条一格末尾两个空格、单餐建议进悬停', (root) => {
  const D = '2026-12-08';
  const dir = path.join(root, '对齐演示数据');
  fs.mkdirSync(path.join(ud(dir), '派生'), { recursive: true });
  fs.writeFileSync(path.join(dir, '健康面板.html'), readSkill('templates/健康面板.html'));
  const put = (d) => fs.writeFileSync(path.join(ud(dir), '派生', '查看页数据.js'), '// 测试数据\nwindow.BWH_VIEW_DATA = ' + JSON.stringify(d) + ';\n', 'utf8');
  const meal = (id, 时间, 餐次, 识别, est, extra) => Object.assign({
    id, 发生时间: D + 'T' + 时间 + ':00+08:00', 餐次, 餐次说法: 餐次, 识别,
    估算: { 能量: est[0], 蛋白: est[1], 碳水: est[2], 脂肪: est[3], 膳食纤维: est[4] },
    估算标注: '估算', 来源: '照片', 时间来源: '用户说明', 照片: []
  }, extra || {});
  const base = () => ({
    计算基准时间: D + 'T21:04:00+08:00',
    数据问题: 0,
    档案: { 昵称: '对齐例', 性别: '女', 身高: 160, 档案记录: 'PROF-1' },
    日期列表: [D],
    账本: {
      [D]: {
        完整: false,
        已摄入: { 餐数: 3, 各餐: [
          meal('MEAL-1', '08:10', '早餐', '豆浆和包子', [300, 8, 40, 5, 2], { 进食比例: 0.5 }),
          meal('MEAL-2', '12:00', '午餐', '饭堂一荤一素', [520, 18, 65, 12, 3]),
          meal('MEAL-3', '18:30', '晚餐', '缺口晚餐', [300, 12, 40, 8, 1])
        ] },
        含产品摄入: { 全天: { 能量: 900, 蛋白: 38, 碳水: 145, 脂肪: 25, 膳食纤维: 6 } },
        能量槽: { 可用: true, 所选: { 上沿: 550, 下沿: 440 }, 蛋白: { 下限: 40 }, 纤维下限: 25, 提示: null },
        面板: {
          三条: {
            能量: { 词: '吃多了', 色: 'over', 填充: 0.72, 竖线: 0.85, 超出: false, 说明: null },
            蛋白: { 词: '过了底线，离目标还差一点', 色: 'in', 填充: 0.5, 竖线: 0.4, 超出: false, 说明: null },
            纤维: { 词: '到目标了', 色: 'full', 填充: 1.25, 竖线: 0.5, 超出: true, 说明: null }
          },
          目标类型: '减重',
          多样性: { 绿叶: { 格: 2.5, 克: 250, 评价: { 字: '合格', 色: 'rg' } }, 水果: { 格: 1, 克: 60, 评价: { 字: '合格', 色: 'hb' } }, 豆制品: { 格: 0, 克: 0, 评价: null } },
          记录条数: 4,
          都到位: false
        },
        产品: { 已服用: { 深蓝: 0, 浅蓝: 1 } }
      }
    },
    建议: {},
    饮食建议: { [D]: { id: 'DIET-1', 建议时间: D + 'T20:05:00+08:00', 副标题: '根据 20:05 晚餐之后的记录', 今天还剩: ['睡前'], 关联建议: [], 行: [
      '（旧形状的一行，整句照抄不上色）',
      { 色: 'hp', 状态: '全天蛋白还没到底线', 后文: '：睡前一小时喝一份深蓝，喝完拍一下深蓝卡。' },
      { 色: null, 状态: '无色对象的一行', 后文: '照常接在后头。' }
    ] } },
    // 单餐建议按「关联记录」（餐记录 id）归位，不再是按餐次；旧建议没有这个字段就不进悬停
    单餐建议: { [D]: { 'MEAL-1': [{ 色: 'hp', 状态: '这一餐蛋白不足', 后文: '，建议补一份深蓝，随餐、饭后或两餐之间都可以，喝完拍一下深蓝卡。' }] } },
    产品服用: { [D]: [{ id: 'PROD-1', 发生时间: D + 'T15:00:00+08:00', 产品: '浅蓝', 份数: 1, 服用方式: '自行服用', 照片: [], 算在: '下午', 只计入全天: true }] },
    体重: { 派生: {
      说明: '', 记录天数: 4, 开始日期: '2026-12-05', 起点: { 体重: 74.7, 日期: '2026-12-05' }, 目标: 66, 方向: '减重',
      距目标: 8.7, 进度: 9.2, 连续记录周数: 1, 上次变化: { 差: -0.2 },
      每日值: [
        { 日期: '2026-12-05', 体重: 74.7, 体脂率: null },
        { 日期: '2026-12-06', 体重: 74.5, 体脂率: 31.2 },
        { 日期: '2026-12-07', 体重: 74.3, 体脂率: 31.0 },
        { 日期: '2026-12-08', 体重: 74.1, 体脂率: 30.8 }
      ],
      换算说明: '你说的是「133.6 斤」，助手换算成 66.8 kg 记下。'
    }, 记录: {} },
    已更正: {}, 已撤销: {},
    周对比: [],
    面板基础: { 版本: JSON.parse(fs.readFileSync(path.join(SKILL_DIR, '..', '..', '.claude-plugin', 'plugin.json'), 'utf8')).version, 今天日期: D, 开始日期: '2026-12-05', 第N天: 4, 连续记录天数: 4, 时段表: {}, 近7天启用: false, 多样性每格: { 绿叶: '100 g 一格', 水果: '50 g 一格', 豆制品: '折干豆 25 g 一格' } },
    知识卡片: [],
    近7天: { 说明: '', 启用: false, 今天日期: D, 各日: [], 周小结: {} }
  });

  // —— 能量条几何：这组数据只有旧「竖线」字段，正好当旧数据兼容的样例。
  // 假 DOM 里 u=2、轨道 200px（100 格），最后一条线固定在 80 格，右边 20% 是线外区；新形状（「线」数组）的几何在后面分段槽专测里。——
  put(base());
  const page = renderViewPage(dir, true, ({ make, document }) => {
    for (const id of ['bar-energy', 'bar-protein', 'bar-fiber']) {
      const node = document.getElementById(id);
      const track = make('div');
      track.className = 'px-bar__track';
      track.clientWidth = 200; // 100 个美术像素
      for (const cls of ['px-bar__fill', 'px-bar__over', 'px-bar__mark']) {
        const c = make('div');
        c.className = cls;
        track.appendChild(c);
      }
      const label = make('span');
      label.className = 'px-bar__label';
      node.appendChild(track);
      node.appendChild(label);
    }
  });
  const barOf = (id) => page.ids[id];
  assert.strictEqual(barOf('bar-energy').querySelector('.px-bar__fill').style.width, '116px', '0.72 × 80 格 × 2px，round(57.6) 不漂');
  assert.strictEqual(barOf('bar-energy').querySelector('.px-bar__over').style.width, '0px');
  const eMarks = barOf('bar-energy').querySelectorAll('.px-bar__mark');
  assert.strictEqual(eMarks.length, 2, '旧竖线 0.85 兼容成两根线：0.85 一根 + 最后一条');
  assert.strictEqual(eMarks[0].style.left, '136px', 'round(100 × 0.8 × 0.85) × 2px');
  assert.strictEqual(eMarks[1].className, 'px-bar__mark px-bar__mark--tgt', '最后一条线是粗线（--tgt）');
  assert.strictEqual(eMarks[1].style.left, '158px', '固定在 80 格再往回 1 格');
  assert.strictEqual(barOf('bar-energy').querySelector('.px-bar__label').children[0].className, 'st-over', '能量状态词的颜色类');
  assert.strictEqual(barOf('bar-protein').querySelector('.px-bar__fill').style.width, '80px');
  const pMarks = barOf('bar-protein').querySelectorAll('.px-bar__mark');
  assert.strictEqual(pMarks.length, 2, '旧竖线 0.4 兼容成两根线');
  assert.strictEqual(pMarks[0].style.left, '64px', 'round(100 × 0.8 × 0.4) × 2px');
  assert.strictEqual(barOf('bar-protein').querySelector('.px-bar__label').children[0].className, 'st-in');
  assert.strictEqual(barOf('bar-fiber').querySelector('.px-bar__fill').style.width, '160px', '填充只画到 80 格（80%），超出的部分给线外条纹');
  assert.strictEqual(barOf('bar-fiber').querySelector('.px-bar__over').style.width, '40px', '超出层从 80 格起：(1.25 − 1) × 80 格，最多画满线外区');
  assert.strictEqual(barOf('bar-fiber').querySelector('.px-bar__label').children[0].className, 'st-full-rg', '到目标的纤维词用纤维条自己的满格色');

  // —— 饮食建议行：旧字符串整行无色；对象形状「状态」段带色；色为 null 的对象不上色 ——
  const lines = page.ids['advice-lines'];
  assert.ok(lines.textContent.includes('（旧形状的一行，整句照抄不上色）'), '旧字符串原样显示');
  const colored = lines.querySelectorAll('span').filter((s) => /^(hp|rg|hb|dim)$/.test(s.className));
  assert.deepStrictEqual(colored.map((s) => [s.className, s.textContent]), [['hp', '全天蛋白还没到底线']], '只有对象形状且带色的段上色');
  assert.ok(lines.textContent.includes('无色对象的一行照常接在后头。'), '色为 null 的对象照常拼句');
  assert.ok(page.ids['advice-time'].textContent.includes('根据 20:05 晚餐之后的记录'), '副标题照 v1.0 §6.2 由 view 层拼进数据');

  // —— 记录格：按时间一条一格（早 08:10 → 午 12:00 → 浅蓝 15:00 → 晚 18:30），末尾 2 个空格；1/2 角标；悬停带单餐建议 ——
  const slots = page.ids.hotbar.querySelectorAll('.px-slot');
  assert.deepStrictEqual(slots.map((s) => s.className), ['px-slot', 'px-slot', 'px-slot', 'px-slot', 'px-slot empty', 'px-slot empty'], '4 条记录 + 末尾 2 个空格');
  assert.deepStrictEqual(slots.map((s) => s._parent.children[1].textContent), ['早', '午', '浅', '晚', '', ''], '格下标字按时间排');
  const countOf = (slot) => slot.querySelectorAll('.px-slot__count')[0]; // 不用 querySelector：假 DOM 对找不到的选择器会补一个空元素
  assert.strictEqual(countOf(slots[0]).textContent, '1/2', '进食比例的角标');
  for (const i of [1, 2, 3]) assert.strictEqual(countOf(slots[i]), undefined, '只有平分的格子有角标');
  const tip = page.ids.hotbar.children[0];
  slots[0].listeners.mouseenter();
  assert.strictEqual(tip.hidden, false, '悬停出提示');
  assert.ok(tip.textContent.includes('记这一餐时助手的建议'), '单餐建议在悬停里（模板照数据画；新数据里这一段恒为空，见「关联」那条测试）');
  assert.ok(tip.textContent.includes('这一餐蛋白不足'), '悬停里照数据画建议行');
  assert.ok(tip.textContent.includes('2 人同桌，每样按 1/2 记'), '平分的推定说明在');
  slots[1].listeners.mouseenter();
  assert.strictEqual(tip.hidden, false);
  assert.strictEqual(tip.textContent.includes('记这一餐时助手的建议'), false, '这份数据里午餐没有建议就不出这一段');
  slots[1].listeners.mouseleave();
  assert.strictEqual(tip.hidden, true, '移开就收起');

  // —— 条件显示：条目库空 → 知识卡片不显示；近 7 天开关关 → 按钮藏着、表照画；体脂有两个点 → 开关和面板都在 ——
  assert.strictEqual(page.ids['cards-panel'].hidden, true, '条目库空时知识卡片整块不显示');
  assert.strictEqual(page.ids['tab-week-btn'].hidden, true, '近 7 天开关关时按钮藏着');
  assert.ok(page.ids.week.textContent.includes('还没有数据'), '表照常画（没数据画空态）');
  // 体脂率小图没有显示 / 隐藏开关了——标题「体脂率」+ mute「选填 · 说了才记…」，两个点以上整块才显示
  const bfTitle = page.ids.weight.querySelectorAll('.px-panel__title').filter((t) => t.textContent.includes('体脂率'))[0];
  assert.ok(bfTitle, '体脂率小图的标题在');
  assert.strictEqual(bfTitle._parent.hidden, false, '有体脂点时体脂小图显示');
  assert.ok(bfTitle.textContent.includes('选填 · 说了才记，两个点以上才画线'), 'mute 说明是固定那句');
  assert.strictEqual(page.ids.weight.textContent.includes('体脂率：显示'), false, '体脂率显示 / 隐藏开关删了');
  assert.ok(page.ids.weight.textContent.includes('74.1'), '大数字是最新一次称的');
  assert.ok(page.ids.weight.textContent.includes('−0.2'), '比上次用减号原样');
  assert.ok(page.ids['wt-conv'].textContent.includes('133.6 斤'), '换算说明照演示页的话');
  assert.ok(page.ids['wt-achv'].textContent.includes('连续 1 周'), '连续称重的周');
  assert.ok(page.ids['bar-goal'].className.includes('px-bar--hb'), '减重且在降的目标条用 HERB 色');
  assert.ok(page.ids['bar-goal'].textContent.includes('还差约 8.7 kg'), '进度条只说还差多少');
  assert.ok(page.ids.chips.textContent.includes('对齐例 · 女 · 160 cm'), '页头 chip：昵称 · 性别 · 身高');
  assert.strictEqual(page.foot, 'BlueWeight v' + JSON.parse(fs.readFileSync(path.join(SKILL_DIR, '..', '..', '.claude-plugin', 'plugin.json'), 'utf8')).version + ' · 数据截止 2026-12-08 21:04 · 本页离线可用，数据只存在这台电脑上 · 像素字体 Fusion Pixel（OFL-1.1） · 仅限个人非商业使用 · 版权与许可见说明页');

  // —— 翻开关：条目库有 1 条 → 卡片显示但「换一张」藏着；体脂没了 → 开关和面板都不显示 ——
  const d2 = base();
  d2.知识卡片 = { 展示: { 知识点: 'KP-G-001', 标题: '示例知识点', 主题: '能量', 内容: '示例知识条目', 出处: '测试出处', 层: '起步', 来源: '默认顺序' }, 接下来: [], 已学数: 1, 主题进度: [{ 主题: '能量', 学过: 1, 还剩: 10 }, { 主题: '纤维', 学过: 8, 还剩: 0 }], 服务: null };
  d2.体重.派生.每日值 = d2.体重.派生.每日值.map((x) => Object.assign(x, { 体脂率: null }));
  put(d2);
  const page2 = renderViewPage(dir);
  assert.strictEqual(page2.ids['cards-panel'].hidden, false, '有可学条目时知识卡片显示');
  assert.ok(page2.ids['kb-title'].textContent.includes('示例知识点'), '标题画出来');
  assert.ok(page2.ids['kb-text'].textContent.includes('示例知识条目'), '摘要画出来');
  assert.ok(page2.ids['kb-src'].textContent.includes('测试出处'), '出处画出来');
  assert.strictEqual(page2.ids['kb-done'].hidden, true, '还没学完不出「都学完了」');
  assert.strictEqual(page2.ids['kb-strip-panel'].hidden, false, '已学数大于 0 时知识条显示');
  assert.ok(page2.ids['kb-count'].textContent.includes('已学 1 个'), '知识条计数');
  assert.strictEqual(page2.ids['kb-records-panel'].hidden, false, '有已学记录时记录页知识区显示');
  assert.strictEqual(page2.ids['kb-records'].textContent, '能量学过 1 个还剩 10 个纤维学过 8 个学完了', '记录页每个主题只写学过几个、还剩几个');
  assert.ok(!page2.ids['kb-src'].textContent.includes('摘自'), '出处前不带「摘自」');
  const bfTitle2 = page2.ids.weight.querySelectorAll('.px-panel__title').filter((t) => t.textContent.includes('体脂率'))[0];
  assert.ok(bfTitle2 && bfTitle2._parent.hidden === true, '没有体脂数据时体脂小图整块不显示');

  // —— 页面里不出现演示专用字样和被否掉的精灵（bed / jarNavy / bottleSky）——
  const tpl = readSkill('templates/健康面板.html');
  assert.strictEqual(/演示数据|模拟：/.test(tpl), false, '模板里没有演示专用字样');
  assert.strictEqual(/SPRITES\.(bed|jarNavy|bottleSky)\b/.test(tpl), false, '不画包装罐瓶和睡前床');
  // 防回归（截图目检发现）：标签页函数不能叫 show——和「暂未覆盖」字符串助手 show(v) 同名时，
  // 真浏览器里记录页一渲染 show(份数) 就把六页全 hidden，假 DOM 里 querySelectorAll 是空的看不出来
  assert.ok(tpl.includes('function switchTab(tab)'), '标签页函数是 switchTab');
  assert.strictEqual(tpl.includes('function show(tab)'), false, 'show 这个名字只留给字符串助手');
  const rendered = page.ids.hotbar.textContent + page.day + page.ids.weight.textContent + page.headSub + page.foot;
  assert.strictEqual(/演示数据|模拟：/.test(rendered), false, '页面上没有演示专用字样');
});

// ---------- 分段槽与数据补齐 ----------
// （旧数据兼容在上面的假 DOM 测试里：那组数据只有旧「竖线」字段；近 7 天的段名在「近 7 天」里）

// 账本侧的边界（正好到线各段）+「今天都到位了」按段算；维持/增重的线数与词在「三条」里
test('分段槽的边界段：能量正好在超出线是「过减重线」不算到位；蛋白正好到目标线、正好到上限线都算「到目标了」；纤维正好到推荐量是「够了」', (root) => {
  const D = '2026-12-03';
  const mk = (name, 方向, 目标) => {
    const dir = path.join(root, name);
    const now = { BWH_NOW: D + 'T12:05:00+08:00' };
    ok(panelProfileArgs(dir, 方向, 目标), now);
    const slot = ok(['ledger', '--data-dir', dir, '--日期', D], now).能量槽;
    assert.strictEqual(slot.可用, true, name + '：档案齐全，能量槽可用');
    return { dir, now, slot };
  };
  const at5 = (hhmm) => { const p2 = (n) => String(n).padStart(2, '0'); const parts = hhmm.split(':').map(Number); return D + 'T' + p2(parts[0]) + ':' + p2(parts[1] + 5) + ':00+08:00'; };
  const meal = (d, est, hhmm) => ok(mealArgs(d.dir, '午餐', '边界餐', est.map(String), ['--发生时间', D + 'T' + hhmm + ':00+08:00', '--时间来源', '用户说明']), { BWH_NOW: at5(hhmm) });

  // 能量正好吃到超出线（维持带上沿）：段「过减重线」，词里没有「吃多」，不叠条纹，「今天都到位了」不算数
  const guo = mk('过线例', '减重', '60');
  const hi = guo.slot.所选.上沿;
  const keep = guo.slot.档位['体重维持'].上沿;
  meal(guo, [keep, guo.slot.蛋白.下限 + 1, 1, 1, guo.slot.纤维下限 + 1], '12:00');
  let t = panelOf(guo.dir, D, guo.now).三条;
  assert.strictEqual(t.能量.段, '过减重线', '正好在超出线还是「过减重线」（边界含在低的一段）');
  assert.strictEqual(t.能量.词, '过了减重线，还不算吃多');
  assert.strictEqual(t.能量.词.includes('吃多了'), false, '过减重线的词不是「吃多了」的警示句');
  assert.strictEqual(t.能量.超出, false, '过减重线不叠条纹');
  assert.strictEqual(t.能量.填充, 1, '正好压在最后一条线上');
  assert.strictEqual(PANEL_LIB.allDone(t), false, '能量「过减重线」不算「今天都到位了」');

  // 蛋白正好到目标线 / 正好到上限线：都算「到目标了」（严格超过的那侧在「三条」里）
  const bai = mk('蛋白线例', '减重', '60');
  meal(bai, [300, bai.slot.蛋白.下限, 40, 10, bai.slot.纤维下限 + 1], '12:00');
  t = panelOf(bai.dir, D, bai.now).三条;
  assert.strictEqual(t.蛋白.段, '达标', '正好到目标线算「到目标了」');
  assert.strictEqual(t.蛋白.词, '到目标了');
  assert.strictEqual(t.蛋白.超出, false);
  const shang = mk('上限线例', '减重', '60');
  meal(shang, [300, shang.slot.蛋白.上限, 40, 10, shang.slot.纤维下限 + 1], '12:00');
  t = panelOf(shang.dir, D, shang.now).三条;
  assert.strictEqual(t.蛋白.段, '达标', '正好到上限线也算「到目标了」');
  assert.strictEqual(t.蛋白.词.includes('吃多'), false, '蛋白的词不出现「吃多」');

  // 纤维正好到推荐量：「够了」（不规律的档案用 30 那一档，专测已验，这里验规律档的边界）
  const gui = mk('纤维线例', '减重', '60');
  meal(gui, [300, gui.slot.蛋白.下限 + 1, 40, 10, gui.slot.纤维下限], '12:00');
  t = panelOf(gui.dir, D, gui.now).三条;
  assert.strictEqual(t.纤维.段, '达标');
  assert.strictEqual(t.纤维.词, '够了');

  // 「今天都到位了」的段口径：能量减重/维持/达标 + 蛋白达标或超出 + 纤维达标；段为 null 不算
  const 条 = (e, p, f) => ({ 能量: { 段: e }, 蛋白: { 段: p }, 纤维: { 段: f } });
  assert.strictEqual(PANEL_LIB.allDone(条('减重', '达标', '达标')), true);
  assert.strictEqual(PANEL_LIB.allDone(条('维持', '超出', '达标')), true, '维持段 + 蛋白超出也算到位');
  assert.strictEqual(PANEL_LIB.allDone(条('达标', '达标', '达标')), true, '增重达标也算到位');
  assert.strictEqual(PANEL_LIB.allDone(条('过减重线', '达标', '达标')), false, '能量过减重线不算到位');
  assert.strictEqual(PANEL_LIB.allDone(条('超出', '达标', '达标')), false);
  assert.strictEqual(PANEL_LIB.allDone(条('减重', '低', '达标')), false);
  assert.strictEqual(PANEL_LIB.allDone(条('减重', '达标', '低')), false);
  assert.strictEqual(PANEL_LIB.allDone(条(null, '达标', '达标')), false, '有算出来的不算到位');
});

// 新形状「线」数组的几何、填充 1.6 线外画满不溢出、端帽不压轨道（静态）
test('分段槽的画法：三根线位置 0.8W×a / 0.8W×b / 0.8W−1u 末根 2u；填充 1.6 线外画满线外区不溢出；端帽和轨道之间 4u', (root) => {
  const D = '2026-12-08';
  const dir = path.join(root, '分段几何');
  fs.mkdirSync(path.join(ud(dir), '派生'), { recursive: true });
  fs.writeFileSync(path.join(dir, '健康面板.html'), readSkill('templates/健康面板.html'));
  const 条 = (o) => Object.assign({ 填充: null, 线: null, 段: null, 词: null, 色: 'low', 超出: false, 说明: null }, o);
  const data = {
    计算基准时间: D + 'T21:04:00+08:00',
    数据问题: 0,
    档案: { 昵称: '分段例', 性别: '女', 身高: 160, 档案记录: 'PROF-1' },
    日期列表: [D],
    账本: { [D]: { 完整: false, 已摄入: null, 含产品摄入: { 全天: {} }, 能量槽: null,
      面板: { 三条: {
        能量: 条({ 填充: 1.6, 线: [0.5, 0.8, 1], 段: '超出', 词: '吃多了，今天到不了减重目标', 色: 'low', 超出: true }),
        蛋白: 条({ 填充: 0.3, 线: [0.75, 1], 段: '低', 词: '还没到目标', 色: 'low' }),
        纤维: 条({ 填充: 2, 线: [1], 段: '达标', 词: '够了', 色: 'full' })
      }, 目标类型: '减重', 多样性: null, 记录条数: 0, 都到位: false },
      产品: { 已服用: { 深蓝: 0, 浅蓝: 0 } } } },
    建议: {}, 饮食建议: {}, 单餐建议: {}, 产品服用: { [D]: [] },
    体重: { 派生: null, 记录: {} },
    已更正: {}, 已撤销: {}, 周对比: [],
    面板基础: { 今天日期: D, 开始日期: D, 第N天: 1, 连续记录天数: 0, 时段表: {}, 近7天启用: false, 多样性每格: {} },
    知识卡片: [],
    近7天: { 说明: '', 启用: false, 今天日期: D, 各日: [], 周小结: {} }
  };
  fs.writeFileSync(path.join(ud(dir), '派生', '查看页数据.js'), '// 测试数据\nwindow.BWH_VIEW_DATA = ' + JSON.stringify(data) + ';\n', 'utf8');
  const page = renderViewPage(dir, true, ({ make, document }) => {
    for (const id of ['bar-energy', 'bar-protein', 'bar-fiber']) {
      const node = document.getElementById(id);
      const track = make('div');
      track.className = 'px-bar__track';
      track.clientWidth = 200; // 100 个美术像素，u=2px
      for (const cls of ['px-bar__fill', 'px-bar__over']) {
        const c = make('div');
        c.className = cls;
        track.appendChild(c);
      }
      const label = make('span');
      label.className = 'px-bar__label';
      node.appendChild(track);
      node.appendChild(label);
    }
  });
  const barOf = (id) => page.ids[id];
  // 能量：线 [0.5, 0.8, 1] → round(80×0.5)=40、round(80×0.8)=64、最后一条 80−1=79（2u 粗线）；填充 1.6 → 线外层画满 20 格，不再变长
  const eMarks = barOf('bar-energy').querySelectorAll('.px-bar__mark');
  assert.strictEqual(eMarks.length, 3, '三根线一根不少');
  assert.deepStrictEqual(eMarks.map((m) => m.style.left), ['80px', '128px', '158px'], '0.8W×a、0.8W×b、0.8W−1u，u=2px');
  assert.strictEqual(eMarks[2].className, 'px-bar__mark px-bar__mark--tgt', '最后一条是 2u 粗线');
  assert.strictEqual(eMarks[2].style.width, undefined, '粗线宽度是 CSS 给的（--tgt），页面不写内联宽');
  assert.strictEqual(barOf('bar-energy').querySelector('.px-bar__fill').style.width, '160px', '填充只画到 80 格');
  assert.strictEqual(barOf('bar-energy').querySelector('.px-bar__over').style.width, '40px', '填充 1.6：线外层画满线外区（20 格）不溢出');
  // 蛋白：线 [0.75, 1] → round(60)=60 格；纤维：线 [1] → 只有粗线一根
  const pMarks = barOf('bar-protein').querySelectorAll('.px-bar__mark');
  assert.strictEqual(pMarks.length, 2);
  assert.deepStrictEqual(pMarks.map((m) => m.style.left), ['120px', '158px']);
  const fMarks = barOf('bar-fiber').querySelectorAll('.px-bar__mark');
  assert.strictEqual(fMarks.length, 1, '纤维只有推荐量一根线');
  assert.strictEqual(fMarks[0].className, 'px-bar__mark px-bar__mark--tgt');
  assert.strictEqual(barOf('bar-fiber').querySelector('.px-bar__over').style.width, '40px', '纤维过线后的部分画在线外区，是好事');

  // 端帽不压轨道（静态）：网格间距 3u + 端帽右边距 1u = 4u；覆盖规则要排在旧的「压住 −6u」规则后面（同优先级靠后赢）
  const tpl = readSkill('templates/健康面板.html');
  const capFix = tpl.indexOf('.px-bar__cap { margin-right: var(--px); }');
  const capOld = tpl.indexOf("margin-right: calc(var(--px) * -6)");
  assert.ok(capFix > 0, '模板里写着端帽右边距 1u');
  assert.ok(capOld > 0 && capFix > capOld, '端帽不压轨道的规则排在旧「压住 −6u」规则后面，照 CSS 覆盖');
  assert.ok(tpl.includes('grid-template-columns: auto 1fr auto; align-items: center; gap: calc(var(--px) * 3)'), '条内网格间距 3u + 端帽 1u = 4u');
  // 线外条纹配色：能量 Slate/Line 交替（警示）；蛋白、纤维本色阶亮部/固有色（不警示）
  assert.ok(/\.px-bar--nt \.px-bar__over \{[^}]*c-slate/.test(tpl), '能量的线外条纹用 Slate/Line');
  assert.ok(/\.bars \.px-bar__over \{[^}]*var\(--l\)[^}]*var\(--b\)/.test(tpl), '蛋白、纤维的线外条纹用亮部/固有色');
  // 线外区底纹一直画着：三条的轨道里各有一个 .px-bar__zone3，样式是 Navy 竖纹
  assert.strictEqual(tpl.split('<div class="px-bar__zone3">').length - 1, 3, '三条的轨道各有线外区底纹');
  assert.ok(/\.px-bar__zone3 \{[^}]*c-navy/.test(tpl), '底纹是 Navy 竖纹');
});

// 叫法：蛋白、纤维的输出不再出现「底线」，能量「底线」不受影响；页面上没有「便秘」「排便」
// 卡片：全套卡片 7 张（00、01、02、03、04、07、08），07 体重卡、08 健康面板卡一起、能点开放大
test('叫法与卡片：句子和页面不再对蛋白纤维说「底线」、能量「底线」保留、页面不提便秘；assets 九张卡、07/08/09 能放大', () => {
  // 建议句的出处（panel.js）里：蛋白说「目标」、纤维说「推荐量」；能量说明里「底线」保留
  const L = PANEL_LIB;
  for (const s of [L.DINNER_ADVICE_LINES.蛋白, L.DINNER_ADVICE_LINES.纤维, L.MEAL_ADVICE_SENTENCES.深蓝.条件句, L.MEAL_ADVICE_SENTENCES.浅蓝.条件句]) {
    assert.strictEqual(s.includes('底线'), false, '蛋白/纤维的句子不出现「底线」：「' + s + '」');
  }
  assert.ok(L.DINNER_ADVICE_LINES.蛋白.includes('目标'), '蛋白说「目标」');
  assert.ok(L.DINNER_ADVICE_LINES.纤维.includes('推荐量'), '纤维说「推荐量」');
  assert.ok(L.BAR_NOTES.减重.includes('底线'), '能量的「底线」不受影响');
  // 条的说明、状态词逐字（三段说明文字）
  assert.strictEqual(L.BAR_NOTES.减重, '能量三条线：底线、减重线、超出线。两条细线之间是减重范围，过了减重线还不算吃多，过了粗线（超出线）才是吃多了。');
  assert.strictEqual(L.BAR_NOTES.维持, '能量两条线：两线之间是维持范围，过了粗线是吃多了。');
  assert.strictEqual(L.BAR_NOTES.增重, '能量一条线：到了就是到增重目标了。');
  assert.strictEqual(L.BAR_NOTES.蛋白, '蛋白两条线：细线是目标，粗线是上限。到细线就到目标了，过了粗线说一声「超过上限了」。');
  assert.strictEqual(L.BAR_NOTES.纤维, '膳食纤维一条线：推荐量。没到是还没够，到了就够了。');
  // 文档、页面、CLI 一行里都不许「底线」挨着蛋白/纤维（防止旧叫法回潮；能量相关的「底线」不受限）
  const files = ['references/记一餐速查.md', 'project/营养卡.md', 'project/产品卡.md', 'SKILL.md',
    'scripts/bw.js', 'scripts/README.md', 'templates/健康面板.html'];
  for (const f of files) {
    const lines = readSkill(f).split('\n');
    lines.forEach((line, i) => {
      const hit = line.includes('底线') && (line.includes('蛋白') || line.includes('纤维') || line.includes('膳食纤维'));
      assert.strictEqual(hit, false, f + ':' + (i + 1) + ' 「底线」和蛋白/纤维出现在同一句');
    });
  }
  // 页面上不出现「便秘」「排便」（不规律的判断只在档案里，面板不提）
  const tpl = readSkill('templates/健康面板.html');
  assert.strictEqual(tpl.includes('便秘'), false, '页面上没有「便秘」');
  assert.strictEqual(tpl.includes('排便'), false, '页面上没有「排便」');
  // 近 7 天的新色格：c-e-slow（过减重线）、c-p-over（蛋白超上限）在（page.css 经内联注入模板）。
  // 旧的 c-p-floor、c-f-floor 已删：page.css、模板注入块、页面代码三处都没有了；
  // 旧派生文件里的 floor 桶值在 cellCls 兜底成 c-*-no（合成数据测试验过）。
  for (const s of ['c-e-slow', 'c-p-over']) assert.ok(tpl.includes(s), '模板有新色格：「' + s + '」');
  for (const s of ['c-p-floor', 'c-f-floor', 'rbar', 'bar-mark']) assert.strictEqual(tpl.includes(s), false, '模板里不再有：「' + s + '」');
  // 全套卡片：assets/cards 九张，编号对上；模板的 CARD_META 一一对应，每张可点开放大（灯箱）
  const cardsDir = path.join(path.dirname(SKILL_DIR), '..', 'assets', 'cards');
  const got = fs.readdirSync(cardsDir).map((f) => /BWH-BLUEWEIGHT-(\d{2})\.jpg/.exec(f)).filter(Boolean).map((m) => m[1]).sort();
  assert.deepStrictEqual(got, ['00', '01', '02', '03', '04', '06', '07', '08', '09'], 'assets/cards 九张：00–04 + 06 运动卡 + 07 体重卡 + 08 健康面板卡 + 09 知识卡');
  for (const id of got) assert.ok(tpl.includes("id: '" + id + "'"), 'CARD_META 里有 ' + id);
  assert.ok(tpl.includes("'放大 ' + c.name"), '每张卡可点开放大（aria-label）');
  assert.ok(tpl.includes("lb.querySelector('img')") && tpl.includes('lb.hidden = false'), '点卡片打开灯箱');
  // page.css 的色格已由内联注入模板，模板里查过即可
});

// 记录页三条改分段画法（与今天页一致）；page.css 的 floor 色格删除。
// 合成数据一次验四样：记录页分段条 + 标签按钮点击接线（改名 switchTab 时漏改的调用点）+ 切到记录页重画。
// 旧形状三条与 floor 桶值兜底在下一个测试里。
test('记录页三条与今天页同款分段画法（zone3/fill/over/端帽/线数组/词/说明，约数行保留）；标签按钮点击走 switchTab；切到记录页重画', (root) => {
  const D = '2026-12-08';
  const dir = path.join(root, '裁定续');
  fs.mkdirSync(path.join(ud(dir), '派生'), { recursive: true });
  fs.writeFileSync(path.join(dir, '健康面板.html'), readSkill('templates/健康面板.html'));
  const put = (d) => fs.writeFileSync(path.join(ud(dir), '派生', '查看页数据.js'), '// 测试数据\nwindow.BWH_VIEW_DATA = ' + JSON.stringify(d) + ';\n', 'utf8');
  put({
    计算基准时间: D + 'T21:00:00+08:00',
    数据问题: 0,
    档案: { 昵称: '裁定例', 性别: '女', 身高: 165, 档案记录: 'PROF-1' },
    日期列表: [D],
    账本: {
      [D]: {
        完整: false,
        已摄入: { 餐数: 2, 各餐: [{ 餐次: '早餐' }, { 餐次: '午餐' }] },
        含产品摄入: { 全天: { 能量: 1200, 蛋白: 70, 碳水: 150, 脂肪: 30, 膳食纤维: 15 } },
        能量槽: { 可用: true, 所选: { 上沿: 1450, 下沿: 1300 }, 蛋白: { 下限: 90 }, 纤维下限: 25, 提示: null },
        面板: {
          三条: {
            能量: { 填充: 0.78, 线: [0.6452, 0.9355, 1], 段: '减重', 词: '在减重范围里，还能吃一点', 色: 'in', 超出: false, 说明: '能量三条线：底线、减重线、超出线。两条细线之间是减重范围，过了减重线还不算吃多，过了粗线（超出线）才是吃多了。' },
            蛋白: { 填充: 0.58, 线: [0.75, 1], 段: '低', 词: '还没到目标', 色: 'low', 超出: false, 说明: '蛋白两条线：细线是目标，粗线是上限。到细线就到目标了，过了粗线说一声「超过上限了」。' },
            纤维: { 填充: 0.6, 线: [1], 段: '低', 词: '还没够', 色: 'low', 超出: false, 说明: '膳食纤维一条线：推荐量。没到是还没够，到了就够了。' }
          },
          目标类型: '减重',
          都到位: false,
          多样性: { 有数据: true, 绿叶: { 克: 100, 格: 1, 评价: { 字: '合格', 色: 'in' } }, 水果: { 克: 50, 格: 1, 评价: { 字: '合格', 色: 'in' } }, 豆制品: { 克: 0, 格: 0, 评价: null } },
          记录条数: 1
        },
        产品: { 已服用: { 深蓝: 0, 浅蓝: 0 } }
      }
    },
    建议: {}, 饮食建议: {}, 单餐建议: {}, 产品服用: {},
    体重: { 派生: { 说明: '', 记录天数: 1, 开始日期: D, 起点: { 体重: 60, 日期: D }, 目标: 55, 方向: '减重', 距目标: 5, 进度: 0, 上次变化: null, 每日值: [{ 日期: D, 体重: 60, 体脂率: null }], 换算说明: '' }, 记录: {} },
    已更正: {}, 已撤销: {}, 周对比: [],
    面板基础: { 今天日期: D, 开始日期: D, 第N天: 1, 连续记录天数: 1, 时段表: {}, 近7天启用: false, 多样性每格: { 绿叶: '100 g 一格', 水果: '50 g 一格', 豆制品: '折干豆 25 g 一格' } },
    知识卡片: [],
    近7天: { 说明: '', 启用: false, 今天日期: D, 各日: [], 周小结: { 完整天数: 0, 能量: { 低: 0, 减重: 0, 过减重线: 0, 维持: 0, 达标: 0, 超出: 0 }, 蛋白: { 到目标: 0, 超过上限: 0 }, 纤维: { 够了: 0 }, 绿叶: { 天数: 0, 格数: 0, 合格天数: 0, 推荐天数: 0 }, 水果: { 天数: 0, 格数: 0, 合格天数: 0, 优秀天数: 0 }, 豆制品: { 天数: 0, 格数: 0, 合格天数: 0, 优秀天数: 0 }, 水果够了: 0, 打卡: { 深蓝: 0, 浅蓝: 0 } } }
  });
  // 外壳的标签按钮和页签区块是静态结构，假 DOM 不解析（querySelectorAll 是空桩）：prep 里补桩并接线，
  // 才能真的「点一下」标签验证改名 switchTab 时漏改的调用点（点击原来调的是字符串助手 show，什么都不做）。
  const tabIds = ['today', 'weight', 'exercise', 'week', 'records', 'cards', 'about'];
  const page = renderViewPage(dir, true, ({ make, ids, document }) => {
    const buttons = tabIds.map((t) => {
      const b = make('button');
      b.className = 'px-btn px-t1';
      b.setAttribute('role', 'tab');
      b.setAttribute('data-tab', t);
      b.setAttribute('aria-selected', 'false');
      return b;
    });
    const screens = tabIds.map((t) => {
      const s = make('section');
      s.className = 'screen sec';
      s.id = 'tab-' + t;
      s.hidden = true;
      return s;
    });
    document.querySelectorAll = (sel) => (sel === '[data-tab]' ? buttons : sel === '.screen' ? screens : []);
    ids.__tabButtons = buttons;
    ids.__screens = screens;
  });

  // —— 1) 记录页三条：与今天页同款的分段画法 ——
  const day = page.day;
  assert.ok(day.includes('这一天的三条'), '块标题（看哪天就是哪天的三条）');
  assert.strictEqual(day.includes('能量条上的竖线是下限'), false, '旧画法的图例没有了');
  assert.ok(day.includes('能量 约 1200') && day.includes('蛋白 约 70') && day.includes('膳食纤维 约 15'), '「约」数行保留（和当日账本同一组数）');
  const bars = page.findAll((e) => /^px-bar px-bar--/.test(e.className));
  assert.strictEqual(bars.length, 3, '三根条都是 px-bar 组件');
  for (const b of bars) {
    assert.strictEqual(b.children[0].className, 'px-bar__cap', '端帽在条头');
    assert.strictEqual(b.querySelectorAll('.px-bar__zone3').length, 1, '线外区（zone3）在');
    assert.strictEqual(b.querySelectorAll('.px-bar__fill').length, 1, '填充层在');
    assert.strictEqual(b.querySelectorAll('.px-bar__over').length, 1, '超出层在');
    assert.strictEqual(b.querySelectorAll('.px-bar__label').length, 1, '词的占位在');
  }
  const marks = page.findAll((e) => /px-bar__mark/.test(e.className));
  assert.strictEqual(marks.length, 6, '能量 3 线 + 蛋白 2 线 + 纤维 1 线');
  assert.strictEqual(marks.filter((m) => /--tgt/.test(m.className)).length, 3, '每条最后一根线是粗线（--tgt）');
  assert.ok(day.includes('在减重范围里，还能吃一点') && day.includes('还没到目标') && day.includes('还没够'), '状态词照今天页显示');
  assert.ok(day.includes('能量三条线：底线、减重线、超出线。') && day.includes('蛋白两条线：细线是目标') && day.includes('膳食纤维一条线：推荐量。'), '说明区三条都在');

  // —— 2) 标签按钮点击：走 switchTab（漏改的调用点），切到记录页时重画 ——
  const recordsBtn = page.ids.__tabButtons.find((b) => b.dataset.tab === 'records');
  const screens = page.ids.__screens;
  assert.strictEqual(screens.find((s) => s.id === 'tab-records').hidden, true, '启动时记录页藏着');
  page.ids.day.textContent = '';
  recordsBtn.listeners.click();
  assert.strictEqual(recordsBtn['aria-selected'], 'true', '点中的按钮 aria-selected 翻成 true');
  assert.strictEqual(screens.find((s) => s.id === 'tab-records').hidden, false, '记录页显示出来');
  assert.ok(page.ids.day.textContent.includes('这一天的三条'), '切页重画了记录页（renderer 实化，不是空函数）');
});

// 旧数据兼容：旧派生文件 + 新外壳——三条只有旧「竖线」字段时，记录页照今天页的 [竖线, 1] 兼容画；
// 近 7 天格子里的旧桶名 floor 兜底成 c-*-no（page.css 的 floor 色格已删，类名不再出现在页面上）。
test('旧数据兼容——记录页三条按旧竖线画；近 7 天旧 floor 桶值兜底成 c-p-no / c-f-no', (root) => {
  const D = '2026-12-08';
  const dir = path.join(root, '裁定续旧数据');
  fs.mkdirSync(path.join(ud(dir), '派生'), { recursive: true });
  fs.writeFileSync(path.join(dir, '健康面板.html'), readSkill('templates/健康面板.html'));
  const put = (d) => fs.writeFileSync(path.join(ud(dir), '派生', '查看页数据.js'), '// 测试数据\nwindow.BWH_VIEW_DATA = ' + JSON.stringify(d) + ';\n', 'utf8');
  put({
    计算基准时间: D + 'T21:00:00+08:00',
    数据问题: 0,
    档案: { 昵称: '旧数据例', 性别: '女', 身高: 165, 档案记录: 'PROF-1' },
    日期列表: [D],
    账本: {
      [D]: {
        完整: false,
        已摄入: { 餐数: 2, 各餐: [{ 餐次: '早餐' }, { 餐次: '午餐' }] },
        含产品摄入: { 全天: { 能量: 1100, 蛋白: 66, 碳水: 140, 脂肪: 28, 膳食纤维: 12 } },
        能量槽: { 可用: true, 所选: { 上沿: 1450, 下沿: 1300 }, 蛋白: { 下限: 90 }, 纤维下限: 25, 提示: null },
        面板: {
          三条: {
            能量: { 词: '吃多了', 色: 'over', 填充: 0.72, 竖线: 0.85, 超出: false, 说明: null },
            蛋白: { 词: '过了底线，离目标还差一点', 色: 'in', 填充: 0.5, 竖线: 0.4, 超出: false, 说明: null },
            纤维: { 词: '到目标了', 色: 'full', 填充: 1.25, 竖线: 0.5, 超出: true, 说明: null }
          },
          目标类型: '减重',
          都到位: false,
          多样性: { 有数据: true, 绿叶: { 克: 100, 格: 1, 评价: { 字: '合格', 色: 'in' } }, 水果: { 克: 50, 格: 1, 评价: { 字: '合格', 色: 'in' } }, 豆制品: { 克: 0, 格: 0, 评价: null } },
          记录条数: 1
        },
        产品: { 已服用: { 深蓝: 0, 浅蓝: 0 } }
      }
    },
    建议: {}, 饮食建议: {}, 单餐建议: {}, 产品服用: {},
    体重: { 派生: { 说明: '', 记录天数: 1, 开始日期: D, 起点: { 体重: 60, 日期: D }, 目标: 55, 方向: '减重', 距目标: 5, 进度: 0, 上次变化: null, 每日值: [{ 日期: D, 体重: 60, 体脂率: null }], 换算说明: '' }, 记录: {} },
    已更正: {}, 已撤销: {}, 周对比: [],
    面板基础: { 今天日期: D, 开始日期: D, 第N天: 1, 连续记录天数: 1, 时段表: {}, 近7天启用: true, 多样性每格: { 绿叶: '100 g 一格', 水果: '50 g 一格', 豆制品: '折干豆 25 g 一格' } },
    知识卡片: [],
    近7天: { 说明: '', 启用: true, 今天日期: D, 各日: [
      { 日期: '2026-12-07', 是今天: false, 有记录: true, 确认: true, 能量: 'in', 蛋白: 'floor', 纤维: 'floor', 深蓝: 0, 浅蓝: 0, 绿叶格: 2, 水果格: 1, 豆制品格: 0 },
      { 日期: D, 是今天: true, 有记录: true, 确认: false, 能量: 'in', 蛋白: 'no', 纤维: 'no', 深蓝: 0, 浅蓝: 0, 绿叶格: 1, 水果格: 1, 豆制品格: 0 }
    ], 周小结: { 完整天数: 0, 能量: { 低: 0, 减重: 0, 过减重线: 0, 维持: 0, 达标: 0, 超出: 0 }, 蛋白: { 到目标: 0, 超过上限: 0 }, 纤维: { 够了: 0 }, 绿叶: { 天数: 0, 格数: 0, 合格天数: 0, 推荐天数: 0 }, 水果: { 天数: 0, 格数: 0, 合格天数: 0, 优秀天数: 0 }, 豆制品: { 天数: 0, 格数: 0, 合格天数: 0, 优秀天数: 0 }, 水果够了: 0, 打卡: { 深蓝: 0, 浅蓝: 0 } } }
  });
  const page = renderViewPage(dir);

  // 记录页：旧竖线按 [竖线, 1] 兼容（每条两根线，最后一根粗线）；旧词照显示；说明为 null 就没有说明段
  const day = page.day;
  const marks = page.findAll((e) => /px-bar__mark/.test(e.className));
  assert.strictEqual(marks.length, 6, '旧竖线各兼容成两根线 × 3 条');
  assert.strictEqual(marks.filter((m) => /--tgt/.test(m.className)).length, 3, '每条最后一根线是粗线');
  assert.ok(day.includes('吃多了') && day.includes('过了底线，离目标还差一点') && day.includes('到目标了'), '旧词照显示');
  assert.strictEqual(day.includes('能量三条线'), false, '旧数据说明为 null，不出现新说明');
  assert.strictEqual(day.includes('能量条上的竖线是下限'), false, '旧图例也不出现');

  // 近 7 天：旧 floor 桶值兜底成 c-p-no / c-f-no；floor 类名不再出现
  const cells = page.ids.week.querySelectorAll('.cell').map((e) => e.className);
  assert.strictEqual(cells.length, 6, '两行 × 三行（能量 / 蛋白 / 纤维）');
  assert.ok(cells.includes('cell c-e-in'), '旧桶能量 in 照画');
  assert.ok(cells.includes('cell c-p-no') && cells.includes('cell c-f-no'), '旧 floor 桶兜底成「还没到」的色格');
  assert.ok(cells.every((c) => !/floor/.test(c)), 'floor 类名不再出现在页面上');
  assert.strictEqual(cells.filter((c) => c === 'cell c-tbd').length, 3, '今天列照旧画占位');
});

// 依据句叫法 + 重建后三条逐字节一致
test('单餐建议挂到那一餐：建议记录带 关联记录、健康面板按餐记录 id 归位；更正这一餐建议撤回；全天建议关联为空、依据说「目标 / 推荐量」；删派生重建三条逐字节一致', (root) => {
  const D = '2026-12-03';
  const dir = path.join(root, '关联');
  ok(mealTriggerProfileArgs(dir, false), { BWH_NOW: D + 'T07:00:00+08:00' });
  // 早餐两条缺口 → 两份单餐建议，都带上这一餐的记录 id
  const r1 = ok(mealArgs(dir, '早餐', '测试餐', TRIG_EST_LOW, ['--发生时间', D + 'T08:00:00', '--时间来源', '用户说明']), { BWH_NOW: D + 'T08:05:00+08:00' });
  const mealId = r1.记录.id;
  assert.deepStrictEqual(r1.建议.单子.map((x) => x.产品), ['深蓝', '浅蓝']);
  let data = viewData(dir).data;
  // 落盘的建议记录带 关联记录（这里直读 data/建议.jsonl；查看页数据有意不带这个字段——页面按单餐建议的归位表用）
  const sugRec = fs.readFileSync(path.join(ud(dir), 'data', '建议.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((l) => l.id === r1.建议.记录编号);
  assert.strictEqual(sugRec.关联记录, mealId, '单餐建议带上这一餐的记录 id');
  assert.strictEqual(sugRec.范围, '单餐');
  // 查看页数据不再按餐记录 id 归位产品句（2026-12-18 起面板不出现产品行）：归位表恒为空；
  // 建议记录本身照旧带 关联记录（对账用）
  assert.deepStrictEqual(data.单餐建议, {}, '悬停的产品句下线，归位表恒为空');
  // 更正这一餐：蛋白、纤维都补到线上 → 整条建议撤回（两份产品在同一条记录里，重判照旧，
  // 看「依据」前缀、不看关联字段），悬停里空了
  const c1 = ok(['correct', '--data-dir', dir, '--id', mealId, '--蛋白', '30', '--膳食纤维', '9'], { BWH_NOW: D + 'T09:00:00+08:00' });
  assert.strictEqual(c1.建议复查.撤回了.length, 1, '两份产品在同一条建议记录里，整条撤回');
  assert.strictEqual(c1.建议复查.撤回了[0].编号, r1.建议.记录编号);
  data = viewData(dir).data;
  const gone = (data.单餐建议[D] || {})[mealId];
  assert.ok(gone === undefined || gone.length === 0, '撤回后悬停里没有了');
  // 晚餐缺口 → 全天重算：早餐虽撤回过建议，但「提过」记录仍在，当天不再重复提（建议为 null）；
  // 另起一位没提过产品的用户，验证全天建议关联为空、依据句说「低于目标 / 低于推荐量」。
  const evening = { BWH_NOW: D + 'T20:00:00+08:00' };
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], evening).能量槽;
  const r2 = ok(mealArgs(dir, '晚餐', '缺口晚餐', [300, slot.蛋白.下限 - 60, 40, 5, slot.纤维下限 - 20].map(String), ['--发生时间', D + 'T19:00:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(r2.全天建议.结果, '没有写入', '当天提过（含已取消）就不再重复提：一个建议也写不出');
  assert.strictEqual(r2.全天建议.建议, null, '当天提过（含已取消）就不再重复提');
  assert.deepStrictEqual(r2.全天建议.挡下的.map((x) => [x.产品, x.挡]), [['深蓝', 'already_mentioned'], ['浅蓝', 'already_mentioned']]);
  assert.deepStrictEqual(r2.饮食建议.行, [PANEL_LIB.NEXT_EAT_LINES.晚餐后], '面板块在晚餐后窗口是固定句，行里自然没有「底线」');

  const dirDinner = path.join(root, '关联-晚餐');
  ok(mealTriggerProfileArgs(dirDinner, false), { BWH_NOW: D + 'T07:00:00+08:00' });
  const slotD = ok(['ledger', '--data-dir', dirDinner, '--日期', D], evening).能量槽;
  const rd = ok(mealArgs(dirDinner, '晚餐', '缺口晚餐', [300, slotD.蛋白.下限 - 60, 40, 5, slotD.纤维下限 - 20].map(String), ['--发生时间', D + 'T19:00:00', '--时间来源', '用户说明']), evening);
  assert.strictEqual(rd.全天建议.结果, '已写入');
  const sug2Rec = fs.readFileSync(path.join(ud(dirDinner), 'data', '建议.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((l) => l.id === rd.全天建议.建议.记录编号);
  assert.strictEqual(sug2Rec.关联记录, null, '全天建议不挂哪一餐');
  assert.strictEqual(sug2Rec.范围, '全天');
  assert.ok(sug2Rec.依据.includes('低于目标') && sug2Rec.依据.includes('低于推荐量'), '依据句叫法：' + sug2Rec.依据);
  assert.strictEqual(sug2Rec.依据.includes('低于底线'), false, '依据里不再出现「低于底线」');
  data = viewData(dirDinner).data;
  assert.ok(data.饮食建议[D].行.every((x) => !JSON.stringify(x).includes('底线')), '「接下来怎么吃」的行里没有「底线」');
  // 删掉派生重建，三条逐字节一致（数据文件整体的一致性由 ⑧ 把关，这里点名字段）
  const before = JSON.stringify(data.账本[D].面板.三条);
  h.rmStable(path.join(ud(dirDinner), '派生'));
  ok(['view', '--data-dir', dirDinner], { BWH_NOW: D + 'T20:05:00+08:00' });
  assert.strictEqual(JSON.stringify(viewData(dirDinner).data.账本[D].面板.三条), before, '重建后三条逐字节一致');
});

// ---------- 体重页三档时间段与最近记录、近 7 天「够两餐」、「明天怎么调整」（plan / plan add）、记录页改版、素材包 ----------

// 30/90/180 三档、体脂率开关删了、少于两个点小图不显示、窗口固定不随记录多少伸缩
test('体重页：30/90/180 天三档按钮；体脂率开关删了，少于两个点小图不显示；窗口固定不拉伸', (root) => {
  const dir = path.join(root, '体重页');
  weightProfile(dir, 75);
  const wt = (day, w, fat) => {
    const args = ['weight', 'add', '--data-dir', dir, '--发生时间', day + 'T08:00:00+08:00', '--时间来源', '用户说明'];
    if (w !== null) args.push('--体重', String(w), '--报数单位', 'kg', '--读数来源', '用户说');
    if (fat !== null) args.push('--体脂率', String(fat));
    return ok(args, { BWH_NOW: day + 'T08:05:00+08:00' });
  };
  wt('2026-12-02', 74, null); // 只有体重，体脂率只有一个点也没有
  const page1 = renderViewPage(dir);
  const rangeBox1 = page1.ids.weight.children.find((e) => e.className === 'row sec');
  assert.deepStrictEqual(rangeBox1.children.map((b) => [b.textContent, b['aria-pressed']]),
    [['30 天', 'true'], ['90 天', 'false'], ['180 天', 'false']], '三档单选，默认 30 天');
  assert.strictEqual(page1.ids.weight.textContent.includes('显示 / 隐藏'), false, '体脂率的显示 / 隐藏开关删了');
  const bfT1 = page1.ids.weight.querySelectorAll('.px-panel__title').filter((t) => t.textContent.includes('体脂率'))[0];
  assert.ok(bfT1 && bfT1._parent.hidden === true, '窗口里体脂率少于两个点，小图整块不显示');
  // 再记两天带体脂率的：小图出现；窗口按今天往前数，记录只有几天也照整档开窗（左边空着，不拉伸）
  wt('2026-12-04', 73.4, 24.5);
  wt('2026-12-05', 73.2, 24.1);
  const page2 = renderViewPage(dir);
  const bfT2 = page2.ids.weight.querySelectorAll('.px-panel__title').filter((t) => t.textContent.includes('体脂率'))[0];
  assert.ok(bfT2 && bfT2._parent.hidden === false, '两个点以上小图显示');
  const winStart = (n) => { const t = new Date('2026-12-05T00:00:00'); t.setDate(t.getDate() - (n - 1)); return String(t.getMonth() + 1).padStart(2, '0') + '.' + String(t.getDate()).padStart(2, '0'); };
  const axesOf = () => page2.ids.weight.querySelectorAll('.axis');
  assert.strictEqual(axesOf()[0].children[0].textContent, winStart(30), '30 天窗口从 30 天前起');
  assert.strictEqual(axesOf()[1].children[0].textContent, winStart(30), '体脂小图和大图同一窗口、同一 X 坐标');
  page2.ids.weight.children.find((e) => e.className === 'row sec').children[2].listeners.click();
  assert.strictEqual(axesOf()[0].children[0].textContent, winStart(180), '180 天窗口从 180 天前起（记录只有几天，左边空着不拉伸）');
  assert.strictEqual(axesOf()[1].children[0].textContent, winStart(180), '体脂小图跟着同一个 180 天窗口');
  page2.ids.weight.children.find((e) => e.className === 'row sec').children[1].listeners.click();
  assert.strictEqual(axesOf()[0].children[0].textContent, winStart(90), '90 天窗口');
});

// 最近记录两栏
test('最近记录：体重、体脂率各取最近 6 次、新的在上、带 MM.DD 周X HH:MM；斤的有「斤换算」；只报体脂率的那次在右栏', (root) => {
  const dir = path.join(root, '最近记录');
  weightProfile(dir, 75);
  const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'];
  const wVals = [74, 73.8, null, 73.4, 146, 73, 72.8, 72.6]; // 146 是报「斤」的那次（÷2 存 kg 73）；12-03 只报体脂率
  const fVals = [25, 24.9, 24.8, 24.7, 24.6, 24.5, 24.4, 24.3];
  days.forEach((d, i) => {
    const args = ['weight', 'add', '--data-dir', dir, '--发生时间', d + 'T08:00:00+08:00', '--时间来源', '用户说明'];
    if (wVals[i] !== null) args.push('--体重', String(wVals[i]), '--报数单位', i === 4 ? '斤' : 'kg', '--读数来源', '用户说');
    args.push('--体脂率', String(fVals[i]));
    ok(args, { BWH_NOW: d + 'T08:05:00+08:00' });
  });
  const data = viewData(dir).data;
  const recent = data.体重.最近;
  assert.strictEqual(recent.体重.length, 6, '体重最多 6 条');
  assert.deepStrictEqual(recent.体重.map((r) => r.时间.slice(0, 10)),
    ['2026-12-08', '2026-12-07', '2026-12-06', '2026-12-05', '2026-12-04', '2026-12-02'], '新的在上（12-03 没称体重，不在左栏）');
  assert.strictEqual(recent.体脂率.length, 6, '体脂率最多 6 条');
  assert.deepStrictEqual(recent.体脂率.map((r) => r.时间.slice(0, 10)),
    ['2026-12-08', '2026-12-07', '2026-12-06', '2026-12-05', '2026-12-04', '2026-12-03'], '各取各的最近 6 次，只报体脂率的那天在右栏');
  const jin = recent.体重.find((r) => r.报数单位 === '斤');
  assert.ok(jin && jin.值 === 73, '报斤的按 ÷2 存 kg（146 斤 = 73）');
  const page = renderViewPage(dir);
  const recW = page.ids['rec-w'].children;
  assert.strictEqual(recW.length, 12, '左栏 6 行 ×（时间 + 值）');
  assert.strictEqual(recW[0].textContent, '12.08 周二 08:00');
  assert.strictEqual(recW[1].textContent, '72.6 kg');
  const jinRow = recW.findIndex((e) => e.textContent.indexOf('斤换算') >= 0);
  assert.ok(jinRow > 0, '斤的那条带「斤换算」');
  assert.strictEqual(recW[jinRow].textContent, '73.0 kg 斤换算', '斤的那条显示换算后的 kg（和页面上其他体重一样一位小数）');
  const recBF = page.ids['rec-bf'].children;
  assert.strictEqual(recBF[0].textContent, '12.08 周二 08:00');
  assert.strictEqual(recBF[1].textContent, '24.3%');
  assert.ok(recW.every((e) => e.textContent.indexOf('12.03') < 0), '只报体脂率的那次只在右栏');
  // 这句在外壳 #rec-wrap 里（rec-bf 之后）；假 DOM 不解析外壳，所以对模板 HTML 查位置
  const html09 = viewData(dir).html;
  const iWrap09 = html09.indexOf('id="rec-wrap"');
  const iBf09 = html09.indexOf('id="rec-bf"');
  const iMute09 = html09.indexOf('体脂率建档时不问，你顺口说一句助手才记，和体重分开列。');
  assert.ok(iWrap09 >= 0 && iBf09 > iWrap09 && iMute09 > iBf09, '右栏下面那句 mute 说明在外壳「最近记录」面板里、rec-bf 之后');
});

// 0.3.16 起完整日 = 三餐都有记录，加餐、深蓝浅蓝不算餐数；「今天就这些了」的确认照旧、两个概念分开
test('近 7 天完整日：三餐才算完整日、加餐和深蓝浅蓝不算餐数、「今天就这些了」的确认照旧、两者分开', (root) => {
  const dir = path.join(root, '够三餐');
  ok(panelProfileArgs(dir, '减重', '60'), { BWH_NOW: '2026-12-01T08:00:00+08:00' });
  const at = (d, hm) => d + 'T' + hm + ':00+08:00';
  // 12-01：三餐齐（早午晚各一份，三条都在段里）→ 完整日，不用等确认
  const slot0 = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-01'], { BWH_NOW: at('2026-12-01', '12:05') }).能量槽;
  const mid = String((slot0.所选.下沿 + slot0.所选.上沿) / 2);
  const plo0 = String(slot0.蛋白.下限 + 1);
  const flo0 = String(slot0.纤维下限 + 1);
  for (const [m, hm] of [['早餐', '08:00'], ['午餐', '12:00'], ['晚餐', '19:00']]) {
    ok(mealArgs(dir, m, '一号' + m, [mid, plo0, '40', '5', flo0], ['--发生时间', at('2026-12-01', hm), '--时间来源', '用户说明']), { BWH_NOW: at('2026-12-01', hm === '08:00' ? '08:05' : hm === '12:00' ? '12:05' : '19:05') });
  }
  // 12-02：一餐正餐 + 一餐加餐 + 深蓝浅蓝 → 正餐数 1；但「今天就这些了」确认了（账本完整 = true）
  ok(mealArgs(dir, '午餐', '只有一餐', ['300', '10', '40', '5', '3'], ['--发生时间', at('2026-12-02', '12:00'), '--时间来源', '用户说明']), { BWH_NOW: at('2026-12-02', '12:05') });
  ok(mealArgs(dir, '加餐', '下午加餐', ['100', '2', '10', '1', '1'], ['--发生时间', at('2026-12-02', '15:00'), '--时间来源', '用户说明']), { BWH_NOW: at('2026-12-02', '15:05') });
  ok(servedArgs(dir, '深蓝', at('2026-12-02', '10:00')), { BWH_NOW: at('2026-12-02', '10:05') });
  ok(servedArgs(dir, '浅蓝', at('2026-12-02', '10:30')), { BWH_NOW: at('2026-12-02', '10:35') });
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-02', '--完整', 'true'], { BWH_NOW: at('2026-12-02', '21:00') });
  // 12-03：两餐、不确认 → 三餐口径下不算完整日
  ok(mealArgs(dir, '早餐', '三号的早餐', ['300', '10', '40', '5', '3'], ['--发生时间', at('2026-12-03', '08:00'), '--时间来源', '用户说明']), { BWH_NOW: at('2026-12-03', '08:05') });
  ok(mealArgs(dir, '晚餐', '三号的晚餐', ['400', '20', '50', '10', '6'], ['--发生时间', at('2026-12-03', '19:00'), '--时间来源', '用户说明']), { BWH_NOW: at('2026-12-03', '19:05') });
  const data = viewData(dir).data;
  const byDate = {};
  for (const r of data.近7天.各日) byDate[r.日期] = r;
  assert.deepStrictEqual([byDate['2026-12-01'].正餐数, byDate['2026-12-01'].够三餐], [3, true], '三餐齐就是完整日，不用等确认');
  assert.deepStrictEqual([byDate['2026-12-02'].正餐数, byDate['2026-12-02'].够三餐], [1, false], '加餐、深蓝浅蓝不算餐数：只有一餐正餐');
  assert.strictEqual(data.账本['2026-12-02'].已摄入.餐数, 2, '账本的餐数照旧把加餐数进去（两个概念分开）');
  assert.strictEqual(data.账本['2026-12-02'].完整, true, '「今天就这些了」的确认照旧生效');
  assert.deepStrictEqual([byDate['2026-12-03'].正餐数, byDate['2026-12-03'].够三餐], [2, false], '两餐不算完整日（三餐才算），不用等确认');
  assert.strictEqual(data.账本['2026-12-03'].完整, null, '没确认就是没确认，不跟完整日混');
  const page = renderViewPage(dir);
  const cells = page.ids.week.querySelectorAll('.cell').map((e) => e.className);
  assert.strictEqual(cells.filter((c) => c === 'cell c-unconf').length, 15, '不够三餐的 5 天 × 三行色格都是不完整底纹（12-01 三餐齐画数值格）');
  assert.strictEqual(cells.filter((c) => c === 'cell c-tbd').length, 3, '今天列照旧画占位');
  const d0 = byDate['2026-12-01'];
  assert.deepStrictEqual(
    [cells.filter((c) => c === 'cell c-e-' + d0.能量).length, cells.filter((c) => c === 'cell c-p-' + d0.蛋白).length, cells.filter((c) => c === 'cell c-f-' + d0.纤维).length],
    [1, 1, 1], '完整日的 12-01 按数值画格子（能量 / 蛋白 / 纤维各一格）');
  assert.ok(page.ids.week.textContent.includes('不完整'), '不到三餐的表头标「不完整」');
  assert.ok(page.ids.week.textContent.includes('正餐打卡'), '第一行是正餐打卡');
});

// bw plan 只算事实、不下结论（0.3.16 v1.0 §6.1）；同一组数据输出稳定
test('bw plan：门槛 3 天完整（早午晚三餐）——不够只回门槛句；够了给五块结构化事实；同一组数据输出稳定（名字沿用 plan，week 已被周报占用）', (root) => {
  const dir = path.join(root, '材料');
  ok(panelProfileArgs(dir, '减重', '60'), { BWH_NOW: '2026-12-01T08:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-01'], { BWH_NOW: '2026-12-01T08:00:00+08:00' }).能量槽;
  const plo = slot.蛋白.下限;
  const flo = slot.纤维下限;
  // 12-01 只有早餐 + 晚餐两餐：三餐口径下不算完整日 → 门槛未到
  ok(mealArgs(dir, '早餐', '一号早餐', ['300', String(plo + 1), '40', '5', String(flo + 1)], ['--发生时间', '2026-12-01T08:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-01T08:05:00+08:00' });
  ok(mealArgs(dir, '晚餐', '一号晚餐', ['400', String(plo + 2), '50', '10', String(flo + 2)], ['--多样性-绿叶克数', '250', '--发生时间', '2026-12-01T19:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-01T19:05:00+08:00' });
  ok(servedArgs(dir, '深蓝', '2026-12-01T15:00:00+08:00'), { BWH_NOW: '2026-12-01T15:05:00+08:00' });
  ok(mealArgs(dir, '午餐', '二号午餐', ['500', String(plo + 1), '60', '12', String(flo + 1)], ['--发生时间', '2026-12-02T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-02T12:05:00+08:00' });
  const m1 = ok(['plan', '--data-dir', dir], { BWH_NOW: '2026-12-03T10:00:00+08:00' });
  const m2 = ok(['plan', '--data-dir', dir], { BWH_NOW: '2026-12-05T23:00:00+08:00' });
  assert.deepStrictEqual(noUser(m2), noUser(m1), '同一个数据目录输出完全一样（今天按数据截止时间，不按当前钟）');
  for (const k of ['说明', '今天', '依据日期', '完整日天数', '完整日', '门槛未到', '门槛说明']) assert.ok(k in m1, '输出里有「' + k + '」');
  assert.ok(Object.keys(m1).every((k) => ['说明', '今天', '依据日期', '完整日天数', '完整日', '门槛未到', '门槛说明', '数据问题', '提示', '用户', '用户数'].includes(k)), '门槛未到时输出只有材料这些字段（外加多用户的用户/用户数）');
  assert.strictEqual(m1.今天, '2026-12-02');
  assert.deepStrictEqual(m1.依据日期, ['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'], '最近 7 天、含今天');
  assert.deepStrictEqual([m1.完整日天数, m1.完整日], [0, []], '12-01 只有两餐，三餐口径下不算完整日');
  assert.strictEqual(m1.门槛未到, true);
  assert.strictEqual(m1.门槛说明, '再记满 3 天完整的记录就能看了');
  assert.ok(m1.说明.includes('完整 = 早、午、晚三餐都有记录') && m1.说明.includes('不读分析框架'), '说明写明口径和写法');
  assert.strictEqual('事实' in m1, false, '门槛未到时没有五块事实');
  for (const k of ['周小结', '建议', '小结', '结论']) assert.strictEqual(k in m1, false, '材料里没有「' + k + '」这样的结论字段');

  // 门槛到了：三个完整日 → 五块的结构化事实（能量 / 蛋白 / 膳食纤维 / 多样 / 打卡）
  const dir2 = path.join(root, '门槛到了');
  ok(panelProfileArgs(dir2, '减重', '60'), { BWH_NOW: '2026-11-28T08:00:00+08:00' });
  const slot2 = ok(['ledger', '--data-dir', dir2, '--日期', '2026-11-28'], { BWH_NOW: '2026-11-28T08:00:00+08:00' }).能量槽;
  const plo2 = slot2.蛋白.下限;
  const flo2 = slot2.纤维下限;
  // 一餐是档位下沿的三分之一：三餐加起来正好在减重范围里（事实的三条段按全天算）
  const mid2 = String(Math.round(slot2.所选.下沿 / 3));
  for (const d of ['2026-11-28', '2026-11-29', '2026-11-30']) {
    ok(mealArgs(dir2, '早餐', d + '早餐', [mid2, String(plo2 + 1), '40', '5', String(flo2 + 1)], ['--发生时间', d + 'T08:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: d + 'T08:05:00+08:00' });
    ok(mealArgs(dir2, '午餐', d + '午餐', [mid2, String(plo2 + 1), '40', '5', String(flo2 + 1)], ['--发生时间', d + 'T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: d + 'T12:05:00+08:00' });
    ok(mealArgs(dir2, '晚餐', d + '晚餐', [mid2, String(plo2 + 1), '40', '5', String(flo2 + 1)], ['--多样性-绿叶克数', '150', '--发生时间', d + 'T19:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: d + 'T19:05:00+08:00' });
  }
  const m3 = ok(['plan', '--data-dir', dir2], { BWH_NOW: '2026-12-01T10:00:00+08:00' });
  assert.strictEqual(m3.门槛未到, undefined, '门槛到了没有「门槛未到」');
  assert.deepStrictEqual([m3.完整日天数, m3.完整日], [3, ['2026-11-28', '2026-11-29', '2026-11-30']]);
  // 「今天」跟数据截止时间走：最新一条记录是 11-30 19:05，窗口 = 11-24～11-30
  assert.strictEqual(m3.今天, '2026-11-30');
  const f = m3.事实;
  assert.deepStrictEqual(Object.keys(f).sort(), ['打卡', '多样', '蛋白', '能量', '膳食纤维'].sort(), '五块的事实都在');
  assert.deepStrictEqual(Object.keys(f.能量).sort(), ['在范围里', '超出', '没吃够', '明天方向'].sort());
  assert.strictEqual(f.能量.明天方向, '照常', '三天都在范围里 → 照常');
  assert.deepStrictEqual(f.能量.在范围里, { 天数: 3, 日期: ['2026-11-28', '2026-11-29', '2026-11-30'] });
  for (const k of ['蛋白', '膳食纤维']) {
    assert.deepStrictEqual(Object.keys(f[k]).sort(), ['够了天数', '完整日天数', '缺口天数', '缺口日期', '缺口最常在哪一餐', '带产品句', '产品'].sort());
    assert.deepStrictEqual([f[k].够了天数, f[k].缺口天数], [3, 0], '三天都够');
    assert.strictEqual(f[k].带产品句, false);
  }
  assert.deepStrictEqual(Object.keys(f.多样).sort(), ['绿叶', '豆制品', '水果多的日子'].sort());
  assert.deepStrictEqual(Object.keys(f.打卡).sort(), ['没记全的日子'].sort());
  assert.deepStrictEqual(f.打卡.没记全的日子, ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'], '窗口里三餐不齐的日子列在打卡块');
});

// bw plan add 落盘（0.3.16 五块）、页面显示与色标、单位词拒绝、门槛没到只收「打卡」、过期副行变化
test('bw plan add：五块落盘、页面显示与色标；单位词拒绝；门槛没到只收「打卡」；过期分析副行变化', (root) => {
  const dir = path.join(root, '分析');
  ok(panelProfileArgs(dir, '减重', '60'), { BWH_NOW: '2026-11-27T08:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', '2026-11-27'], { BWH_NOW: '2026-11-27T08:00:00+08:00' }).能量槽;
  const plo = slot.蛋白.下限;
  const flo = slot.纤维下限;
  // 三个完整日（三餐齐）放在 11-27～11-29，12-01 记一条加餐把「今天」推到 12-01 → 最近 7 天（含今天）= 11-25～12-01，完整日 3 天、门槛到
  const lo3 = String(Math.round(slot.所选.下沿 / 3));
  for (const d of ['2026-11-27', '2026-11-28', '2026-11-29']) {
    ok(mealArgs(dir, '早餐', d + '早餐', [lo3, String(plo + 1), '40', '5', String(flo + 1)], ['--发生时间', d + 'T08:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: d + 'T08:05:00+08:00' });
    ok(mealArgs(dir, '午餐', d + '午餐', [lo3, String(plo + 1), '40', '5', String(flo + 1)], ['--发生时间', d + 'T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: d + 'T12:05:00+08:00' });
    ok(mealArgs(dir, '晚餐', d + '晚餐', [lo3, String(plo + 1), '40', '5', String(flo + 1)], ['--多样性-绿叶克数', '150', '--发生时间', d + 'T19:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: d + 'T19:05:00+08:00' });
  }
  ok(mealArgs(dir, '加餐', '二号加餐', ['100', '2', '10', '1', '1'], ['--发生时间', '2026-12-01T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-01T12:05:00+08:00' });
  const evening = { BWH_NOW: '2026-12-01T20:00:00+08:00' };
  const r = ok(['plan', 'add', '--data-dir', dir,
    '--能量', '前几天大多在减重范围里，明天照这个安排',
    '--蛋白', '[hp]蛋白到目标的日子不少，明天照常随餐补',
    '--膳食纤维', '[rg]有两天没够，明天午晚餐各带一份蔬菜',
    '--吃得多样吗', '[hb]绿叶够格数的日子不多，正餐里再加一点，水果放到加餐',
    '--打卡', '[mute]有一天只记了一餐，每餐都拍一下，喝完拍卡'], evening);
  assert.deepStrictEqual(r.依据日期, ['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01'], '最近 7 天、含今天');
  assert.deepStrictEqual(r.完整日, ['2026-11-27', '2026-11-28', '2026-11-29']);
  assert.strictEqual(r.文件, 'data/分析.jsonl');
  assert.strictEqual(r.记录.类型, '分析');
  assert.deepStrictEqual(Object.keys(r.记录.块).sort(), ['能量', '蛋白', '膳食纤维', '吃得多样吗', '打卡'].sort(), '落盘的是五块（「明天的深蓝浅蓝」已并入蛋白和纤维）');
  const data = viewData(dir).data;
  assert.strictEqual(data.分析.写于, '2026-12-01T20:00:00+08:00');
  assert.deepStrictEqual(data.分析.依据日期, r.依据日期);
  const page = renderViewPage(dir);
  assert.ok(page.ids['week-sum-sub'].textContent.includes('助手 20:00 写的'), '副行：助手 HH:MM 写的');
  assert.ok(page.ids['week-sum-sub'].textContent.includes('记满 3 天就能看调整建议'), '副行照新门槛的说法');
  const hp = page.ids['week-sum'].querySelectorAll('span.hp');
  assert.ok(hp.some((s) => s.textContent === '蛋白到目标的日子不少，明天照常随餐补'), '行首色标拆掉，整行上色');
  assert.strictEqual(page.ids['week-sum'].textContent.includes('明天的深蓝浅蓝'), false, '页面上没有「明天的深蓝浅蓝」这一块');
  // 单位词拒绝（脚本侧检查）：命中不写入
  const linesBefore = fs.readFileSync(path.join(ud(dir), 'data', '分析.jsonl'), 'utf8').trim().split('\n').length;
  fail(['plan', 'add', '--data-dir', dir, '--能量', '明天能量控制在 1500 千卡以内', '--蛋白', '照常', '--膳食纤维', '照常', '--吃得多样吗', '照常', '--打卡', '照常'], 'unit_word_found', evening);
  assert.strictEqual(fs.readFileSync(path.join(ud(dir), 'data', '分析.jsonl'), 'utf8').trim().split('\n').length, linesBefore, '被拒的没写入');
  // 「打卡」一块不能少；不认识的块拒
  fail(['plan', 'add', '--data-dir', dir, '--能量', '照常', '--蛋白', '照常', '--膳食纤维', '照常', '--吃得多样吗', '照常'], 'missing_arg', evening);
  fail(['plan', 'add', '--data-dir', dir, '--打卡', '照常', '--体重', '照常'], 'unknown_option', evening);
  fail(['plan', 'add', '--data-dir', dir, '--打卡', '照常', '--明天的深蓝浅蓝', '照常'], 'unknown_option', evening);
  // 门槛没到的数据目录：只收「打卡」，其余四块传了就拒
  const dir2 = path.join(root, '门槛没到');
  ok(['init', '--data-dir', dir2]);
  fail(['plan', 'add', '--data-dir', dir2, '--能量', '照常', '--打卡', '先从每餐都记起来'], 'no_complete_day');
  const r2 = ok(['plan', 'add', '--data-dir', dir2, '--打卡', '先从每餐都记起来'], { BWH_NOW: '2026-12-03T21:00:00+08:00' });
  assert.deepStrictEqual(r2.记录.块, { 能量: [], 蛋白: [], 膳食纤维: [], 吃得多样吗: [], 打卡: ['先从每餐都记起来'] }, '门槛没到只落「打卡」一块，其余四块空数组');
  // 过期：写于早于昨天 → 副行换说法
  ok(mealArgs(dir, '午餐', '四号的午餐', [lo3, String(plo + 1), '40', '5', String(flo + 1)], ['--发生时间', '2026-12-04T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-04T12:05:00+08:00' });
  const page2 = renderViewPage(dir);
  assert.ok(page2.ids['week-sum-sub'].textContent.includes('助手 12.01 写的'), '过期：助手 MM.DD 写的');
  assert.ok(page2.ids['week-sum-sub'].textContent.includes('已经过了一天，确认今天全天后会更新'));
});

// 记录页改版
test('记录页：顺序 各餐→产品→当日账本→体重→历史；「建议」「接下来怎么吃」不出现；搜索只搜食物和产品', (root) => {
  const dir = path.join(root, '记录页');
  const D = '2026-12-03';
  ok(panelProfileArgs(dir, '减重', '60'), { BWH_NOW: D + 'T08:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], { BWH_NOW: D + 'T08:00:00+08:00' }).能量槽;
  const plo = slot.蛋白.下限;
  const flo = slot.纤维下限;
  ok(mealArgs(dir, '早餐', '小米粥和鸡蛋', ['300', String(plo + 1), '40', '5', String(flo + 1)], ['--发生时间', D + 'T08:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D + 'T08:05:00+08:00' });
  ok(mealArgs(dir, '晚餐', '清汤面', ['400', String(plo + 2), '50', '10', String(flo + 2)], ['--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D + 'T19:05:00+08:00' });
  ok(servedArgs(dir, '深蓝', D + 'T15:00:00+08:00'), { BWH_NOW: D + 'T15:05:00+08:00' });
  ok(['weight', 'add', '--data-dir', dir, '--体重', '146', '--报数单位', '斤', '--读数来源', '用户说', '--发生时间', D + 'T07:30:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: D + 'T07:35:00+08:00' });
  // 一条建议、一条更正：数据里建议在，页面上建议不出现；历史放最后（撤销只支持产品记录，这里走更正）
  ok(['suggest', 'add', '--data-dir', dir, '--归属日期', D, '--范围', '单餐', '--依据', '蛋白没满', '--产品建议', '浅蓝:1'], { BWH_NOW: D + 'T09:00:00+08:00' });
  const r1 = ok(mealArgs(dir, '加餐', '要更正的加餐', ['100', '2', '10', '1', '1'], ['--发生时间', D + 'T16:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D + 'T16:05:00+08:00' });
  ok(['correct', '--data-dir', dir, '--id', r1.记录.id, '--识别', '改过的加餐'], { BWH_NOW: D + 'T17:00:00+08:00' });
  const page = renderViewPage(dir);
  const titles = page.ids.day.children.filter((e) => e.className.indexOf('px-panel') >= 0).map((b) => b.children[0].children[0].textContent);
  assert.deepStrictEqual(titles, ['各餐', '产品', '当日账本', '体重', '已更正的历史记录（不参与计算）'], '顺序固定，建议不在其中');
  assert.strictEqual(page.day.includes('接下来怎么吃（当时记下的）'), false, '「接下来怎么吃」不在记录页');
  assert.strictEqual(page.day.includes('今天还剩'), false);
  assert.strictEqual(page.day.includes('周对比'), false, '页首没有周对比');
  assert.ok(page.day.includes('报的是斤，换算后记'), '体重行对斤的措辞');
  assert.strictEqual(page.ids['day-title'].textContent, '12.03 今天');
  assert.strictEqual(page.ids['day-sub'].textContent, '今天还没结束');
  // 搜索只搜食物和产品
  page.ids.search.value = '深蓝';
  page.ids.search.listeners.input();
  assert.strictEqual(page.ids.days.children.length, 1, '产品名搜得到这一天');
  page.ids.search.value = '蛋白没满';
  page.ids.search.listeners.input();
  assert.strictEqual(page.ids.days.children[0].textContent, '没有匹配的日期', '建议里的字搜不到');
  page.ids.search.value = '小米粥';
  page.ids.search.listeners.input();
  assert.strictEqual(page.ids.days.children.length, 1, '食物名搜得到');
  page.ids.search.value = '';
  page.ids.search.listeners.input();
  assert.strictEqual(page.ids.days.children.length, 1, '清空恢复全部日期');
});

// 素材包
test('素材包：页面精灵来自内联的 page-sprites、每个都过 validate、bed/jarNavy/bottleSky 不存在', () => {
  const template = readSkill('templates/健康面板.html');
  const region = (name) => {
    const m = template.match(new RegExp('/\\*BWH:INLINE:' + name + ':START\\*/([\\s\\S]*?)\\/\\*BWH:INLINE:' + name + ':END\\*/'));
    assert.ok(m, '内联区 ' + name + ' 在模板里');
    return m[1];
  };
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(region('SPRITES_JS'), sandbox); // 基础精灵包（sprites.js）
  vm.runInContext(region('PAGE_SPRITES'), sandbox); // 页面补充精灵包（素材包 page-sprites.js）
  const B = sandbox.window.BWHPixel;
  assert.ok(B && B.SPRITES && B.SPRITES.leaf, 'BWHPixel 挂上了，leaf 在');
  for (const n of ['leaf', 'fruit', 'tofu', 'mealB', 'mealL', 'mealD', 'snack', 'bolt', 'cupNavy', 'cupSky']) {
    // vm 环境里的数组是另一个 realm 的，deepStrictEqual 比 prototype 会误报，这里比 JSON
    assert.strictEqual(JSON.stringify(B.validate(n)), '[]', '精灵 ' + n + ' 校验无错');
  }
  for (const n of ['bed', 'jarNavy', 'bottleSky']) assert.strictEqual(B.SPRITES[n], undefined, n + ' 已取消，不存在');
  // 外壳里没有手抄的这 10 个精灵：名字只出现在内联区里
  const outside = template.replace(/\/\*BWH:INLINE:PAGE_SPRITES:START\*\/[\s\S]*?\/\*BWH:INLINE:PAGE_SPRITES:END\*\//, '');
  for (const n of ['SPRITES.leaf', 'SPRITES.fruit', 'SPRITES.tofu', 'SPRITES.mealB', 'SPRITES.mealL', 'SPRITES.mealD', 'SPRITES.snack', 'SPRITES.cupNavy', 'SPRITES.cupSky', 'SPRITES.bolt']) {
    assert.strictEqual(outside.includes(n), false, '外壳不手抄精灵，只由 page-sprites 内联提供：' + n);
  }
});

// 合成数据共用：写外壳 + 数据文件（形状照 view.js 的产出，数值是假数）
function putViewData(dir, d) {
  fs.mkdirSync(path.join(ud(dir), '派生'), { recursive: true });
  fs.writeFileSync(path.join(dir, '健康面板.html'), readSkill('templates/健康面板.html'));
  fs.writeFileSync(path.join(ud(dir), '派生', '查看页数据.js'), '// 测试数据\nwindow.BWH_VIEW_DATA = ' + JSON.stringify(d) + ';\n', 'utf8');
}
function makeViewData() {
  const D = '2026-12-08';
  return {
    计算基准时间: D + 'T21:00:00+08:00',
    数据问题: 0,
    档案: { 昵称: '标签例', 性别: '女', 身高: 165, 档案记录: 'PROF-1' },
    日期列表: [D],
    账本: {
      [D]: {
        完整: false,
        已摄入: { 餐数: 2, 各餐: [{ 餐次: '早餐' }, { 餐次: '午餐' }] },
        含产品摄入: { 全天: { 能量: 1200, 蛋白: 70, 碳水: 150, 脂肪: 30, 膳食纤维: 15 } },
        能量槽: { 可用: true, 所选: { 上沿: 1450, 下沿: 1300 }, 蛋白: { 下限: 90 }, 纤维下限: 25, 提示: null },
        面板: { 三条: null, 目标类型: '减重', 都到位: false, 多样性: null, 记录条数: 2 },
        产品: { 已服用: { 深蓝: 0, 浅蓝: 0 } }
      }
    },
    建议: {}, 饮食建议: {}, 单餐建议: {}, 产品服用: {},
    体重: { 派生: null, 记录: {}, 最近: { 体重: [], 体脂率: [] } },
    已更正: {}, 已撤销: {},
    面板基础: { 今天日期: D, 开始日期: D, 第N天: 1, 连续记录天数: 1, 时段表: {}, 近7天启用: false, 多样性每格: { 绿叶: '100 g 一格', 水果: '50 g 一格', 豆制品: '折干豆 25 g 一格' } },
    知识卡片: [],
    近7天: { 说明: '', 启用: false, 今天日期: D, 各日: [] },
    分析: null
  };
}

// 标签点击：逐个点七个
test('标签点击：逐个点七个标签，对应的 .screen 显示、其余隐藏', (root) => {
  const dir = path.join(root, '标签');
  putViewData(dir, makeViewData());
  const tabIds = ['today', 'weight', 'exercise', 'week', 'records', 'cards', 'about'];
  const page = renderViewPage(dir, true, ({ make, ids, document }) => {
    const buttons = tabIds.map((t) => {
      const b = make('button');
      b.className = 'px-btn px-t1';
      b.setAttribute('role', 'tab');
      b.setAttribute('data-tab', t);
      b.setAttribute('aria-selected', 'false');
      return b;
    });
    const screens = tabIds.map((t) => {
      const s = make('section');
      s.className = 'screen sec';
      s.id = 'tab-' + t;
      s.hidden = true;
      return s;
    });
    document.querySelectorAll = (sel) => (sel === '[data-tab]' ? buttons : sel === '.screen' ? screens : []);
    ids.__tabButtons = buttons;
    ids.__screens = screens;
  });
  for (const t of tabIds) {
    const btn = page.ids.__tabButtons.find((b) => b.dataset.tab === t);
    btn.listeners.click();
    for (const s of page.ids.__screens) {
      assert.strictEqual(s.hidden, s.id !== 'tab-' + t, '点「' + t + '」时只有它的页签显示（' + s.id + '）');
    }
  }
});

// 删掉派生重建，逐字节一致（数据里带「分析」和「够三餐」，不带「周对比」「建议」）
test('重建：删掉派生和健康面板再重建，逐字节一致；数据里带「分析」和「够三餐」，不带「周对比」「建议」', (root) => {
  const dir = path.join(root, '重建');
  ok(panelProfileArgs(dir, '减重', '60'), { BWH_NOW: '2026-12-02T08:00:00+08:00' });
  ok(mealArgs(dir, '早餐', '二号早餐', ['300', '10', '40', '5', '2'], ['--发生时间', '2026-12-02T08:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-02T08:05:00+08:00' });
  // 门槛没到（最近 7 天没有三餐齐的日子）→ 分析只写「打卡」一块
  ok(['plan', 'add', '--data-dir', dir, '--打卡', '先从每餐都记起来'], { BWH_NOW: '2026-12-02T21:00:00+08:00' });
  const snapD = readTree(path.join(ud(dir), '派生'));
  const snapH = fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8');
  h.rmStable(path.join(ud(dir), '派生'));
  h.rmStable(path.join(dir, '健康面板.html'));
  ok(['view', '--data-dir', dir], { BWH_NOW: '2026-12-04T09:00:00+08:00' });
  assert.deepStrictEqual(readTree(path.join(ud(dir), '派生')), snapD, '重建的派生/ 逐字一致');
  assert.strictEqual(fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8'), snapH, '重建的外壳逐字一致');
  const data = viewData(dir).data;
  assert.ok(data.分析 && data.分析.块, '「分析」在查看页数据里');
  assert.ok(data.近7天.各日.every((r) => typeof r.够三餐 === 'boolean'), '近 7 天每行带「够三餐」');
  assert.strictEqual('周对比' in data, false, '数据里没有「周对比」');
  assert.strictEqual('建议' in data, false, '数据里没有「建议」');
});

// ============================================================================
// 头像包。
// 验收：1 新建档案自动有头像、同一首条 id 复现；2 说一句能换；3 健康面板显示与优先级；
// 4 老档案没字段正常显示、非法 id 回落；5 avatars.js 12 个精灵 BWHPixel.validate 全过；6 全部测试 + plugin validate --strict。
// 另：suggest status 的人工入口禁止写「已被替换」，补了测试。
// ============================================================================

// schema 的「头像id」枚举是 id 清单的单一出处（写入命令、头像包、测试三方都对着它核）
const AVATAR_SCHEMA = JSON.parse(fs.readFileSync(path.join(SKILL_DIR, 'config', 'schema.json'), 'utf8'));
const AV_IDS = AVATAR_SCHEMA.枚举['头像id'];
const AV_NAMES = ['小猫', '小兔', '小狐', '小狗', '猫头鹰', '企鹅', '小鹿', '考拉', '水獭', '小鸟', '刺猬', '小鼠'];
// 散列算法这里独立再写一遍，和写入命令 defaultAvatarId、头像包 BWHAvatar.pickDefault 三方对照
function avHash(seed) { let h = 0; for (const ch of String(seed)) h = (h * 31 + ch.codePointAt(0)) >>> 0; return h; }
const avExpected = (seed) => AV_IDS[avHash(seed) % AV_IDS.length];

// 手工造一份「老档案」行（没有「头像」字段的旧形状），直接追加进 data/档案.jsonl
function putLegacyProfile(dir, id, iso, weight, height) {
  const rec = {
    id, 类型: '档案', 发生时间: iso, 记录时间: iso, 时间来源: null, 状态: '有效', 更正自: null, 照片: [],
    子项目: 'BLUEWEIGHT', schema: '1.0',
    昵称: '旧档案', 性别: '女', 出生年份: 1990, 身高: height, 当前体重: weight, 腰围: 75,
    运动习惯: '示例活动', 过敏: { 乳: false, 乳糖不耐受: false, 大豆: false, 其他: '无' },
    目标体重: weight - 10, 期望时间: '示例周期', 活动档: '没有规律运动', 目标方向: '减重', 所选档: '正常减重', 体重来源: '建档'
  };
  fs.mkdirSync(path.join(ud(dir), 'data'), { recursive: true });
  fs.appendFileSync(path.join(ud(dir), 'data', '档案.jsonl'), JSON.stringify(rec) + '\n', 'utf8');
  return rec;
}

test('头像素材包：AVATARS_JS 紧跟 SPRITES_JS、12 个 id 与 schema 同序、BWHPixel.validate 全过、pickDefault/resolve 照规则', () => {
  const template = readSkill('templates/健康面板.html');
  const region = (name) => {
    const m = template.match(new RegExp('/\\*BWH:INLINE:' + name + ':START\\*/([\\s\\S]*?)\\/\\*BWH:INLINE:' + name + ':END\\*/'));
    assert.ok(m, '内联区 ' + name + ' 在模板里');
    return m[1];
  };
  // 头像精灵依赖 BWHPixel：注入位置必须在 SPRITES_JS 之后、PIXEL_UI_JS 之前（构建脚本只管回填，顺序由模板定）
  const iSpr = template.indexOf('/*BWH:INLINE:SPRITES_JS:END*/');
  const iAv = template.indexOf('/*BWH:INLINE:AVATARS_JS:START*/');
  const iAvE = template.indexOf('/*BWH:INLINE:AVATARS_JS:END*/');
  const iUi = template.indexOf('/*BWH:INLINE:PIXEL_UI_JS:START*/');
  assert.ok(iSpr >= 0 && iSpr < iAv && iAv < iAvE && iAvE < iUi, 'AVATARS_JS 在 SPRITES_JS 之后、PIXEL_UI_JS 之前');
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(region('SPRITES_JS'), sandbox);
  vm.runInContext(region('AVATARS_JS'), sandbox);
  const P = sandbox.window.BWHPixel;
  const AV = sandbox.window.BWHAvatar;
  assert.ok(P && P.validate, 'BWHPixel 挂上了');
  assert.ok(AV && AV.list && AV.pickDefault && AV.has && AV.resolve && AV.sprite, 'BWHAvatar 挂上了');
  assert.strictEqual(JSON.stringify(AV.list.map((x) => x.id)), JSON.stringify(AV_IDS), '12 个 id 和 schema「头像id」同序');
  assert.strictEqual(JSON.stringify(AV.list.map((x) => x.name)), JSON.stringify(AV_NAMES), '12 个名称照规则');
  for (const a of AV.list) assert.strictEqual(JSON.stringify(P.validate('av-' + a.id)), '[]', '精灵 av-' + a.id + ' 校验无错');
  // 散列：h = h*31 + 码点，无符号 32 位，取模——测试里独立算一遍
  for (const seed of ['PROFILE-20261204-100000-ab12', '', '测试档案', 'PROFILE-20261208-080000-a1b2']) {
    assert.strictEqual(AV.pickDefault(seed), avExpected(seed), 'pickDefault(' + JSON.stringify(seed) + ') 与规则一致');
  }
  assert.strictEqual(AV.has('fox'), true);
  assert.strictEqual(AV.has('dragon'), false);
  assert.strictEqual(AV.resolve('owl', 'seed'), 'owl', '认识的 id 原样返回');
  assert.strictEqual(AV.resolve('dragon', 'seed'), AV.pickDefault('seed'), '不认识的 id 回落到默认分配，不报错');
  assert.strictEqual(AV.sprite('fox'), 'av-fox', '精灵键带 av- 前缀');
});

test('defaultAvatarId：与头像包 pickDefault 同一个算法；id 只从 schema 枚举拿；枚举缺失返回 undefined 不报错', () => {
  const writeLib = require(path.join(SKILL_DIR, 'scripts', 'lib', 'write.js'));
  const template = readSkill('templates/健康面板.html');
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);
  const region = (name) => template.match(new RegExp('/\\*BWH:INLINE:' + name + ':START\\*/([\\s\\S]*?)\\/\\*BWH:INLINE:' + name + ':END\\*/'))[1];
  vm.runInContext(region('SPRITES_JS'), sandbox);
  vm.runInContext(region('AVATARS_JS'), sandbox);
  const AV = sandbox.window.BWHAvatar;
  for (const seed of ['PROFILE-20261201-090000-ff01', 'a', '长一点的种子字符串，带空格 和 中文']) {
    assert.strictEqual(writeLib.defaultAvatarId(AVATAR_SCHEMA, seed), AV.pickDefault(seed), '写入命令和头像包对同一个种子同值：' + JSON.stringify(seed));
  }
  assert.strictEqual(writeLib.defaultAvatarId({}, 'x'), undefined, '没有枚举 → undefined（调用方就不写字段）');
  assert.strictEqual(writeLib.defaultAvatarId({ 枚举: {} }, 'x'), undefined, '空枚举 → undefined');
});

test('建档自动配头像：第一次建档就有、按首条档案 id 复现；--不继承 重建同一个；--头像 显式传用传的；枚举外拒绝；换头像追加快照、旧快照不动', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const p1 = ok(panelProfileArgs(dir, '减重', '60'));
  assert.ok(AV_IDS.includes(p1.记录.头像), '新档案带了 12 个之一的头像');
  assert.strictEqual(p1.记录.头像, avExpected(p1.记录.id), '第一次建档用这条快照自己的 id 当种子');
  // 同一首条 id → 同一个头像：--不继承 从头重建不删旧记录，首条档案还是 p1，散列同种子
  const p2 = ok([...panelProfileArgs(dir, '减重', '60'), '--不继承', 'true', '--变更说明', '从头重建']);
  assert.strictEqual(p2.记录.头像, p1.记录.头像, '同一首条 id 得到同一个头像');
  // 显式 --头像 用传的（建档时就能指定）
  const dir2 = path.join(root, '显式头像');
  const p3 = ok([...panelProfileArgs(dir2, '维持', '70'), '--头像', 'fox']);
  assert.strictEqual(p3.记录.头像, 'fox', '传了 --头像 用传的，不被自动分配盖掉');
  // 枚举外拒绝，不写入
  fail([...panelProfileArgs(dir2, '维持', '70'), '--头像', 'dragon', '--变更说明', '换个不存在的'], 'schema_invalid');
  // 换头像：追加完整快照，旧快照不动
  const p4 = ok(['profile', 'set', '--data-dir', dir2, '--头像', 'deer', '--变更说明', '换头像']);
  assert.strictEqual(p4.记录.头像, 'deer', '换成小鹿');
  const rows = fs.readFileSync(path.join(ud(dir2), 'data', '档案.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.strictEqual(rows.length, 2, '只有两条快照（被拒的那次没有写入）');
  assert.strictEqual(rows[0].头像, 'fox', '旧快照不动');
  assert.strictEqual(rows[1].头像, 'deer', '新快照是新头像');
  ok(['validate', '--data-dir', dir]);
  ok(['validate', '--data-dir', dir2]);
});

test('老档案补头像：老档案没字段照常能读；有真实修改时跟着写入；只差头像不算改动；体重联动快照也一起补', (root) => {
  // 老档案：手工放一行没有「头像」的档案
  const dir = path.join(root, '老档案');
  ok(['init', '--data-dir', dir]);
  ok(['user', 'new', '--data-dir', dir, '--昵称', '测试人']); // 先有一位用户，档案才写得进用户文件夹
  const legacy = putLegacyProfile(dir, 'PROFILE-20261201-090000-cafe', '2026-12-01T09:00:00+08:00', 60, 165);
  // 只差头像不算「改动」：什么都没传照旧 nothing_changed
  fail(['profile', 'set', '--data-dir', dir], 'nothing_changed');
  // 有真实修改：跟着这次修改一起写入，种子是首条档案 id
  const p = ok(['profile', 'set', '--data-dir', dir, '--排便规律', 'true', '--变更说明', '补充选填']);
  assert.strictEqual(p.记录.头像, avExpected(legacy.id), '老档案按首条档案 id 补头像');
  ok(['validate', '--data-dir', dir]);
  // 体重联动快照也是「档案有修改」：联动追加的那份快照同样带头像
  const dir2 = path.join(root, '老档案体重');
  ok(['init', '--data-dir', dir2]);
  ok(['user', 'new', '--data-dir', dir2, '--昵称', '测试人']);
  const legacy2 = putLegacyProfile(dir2, 'PROFILE-20261201-090000-beef', '2026-12-01T09:00:00+08:00', 75, 160);
  // 0.3.16 联动（两次、不同两天）：12-02 起每天 72，12-03 起两次达标 → 12-03 自动更新为两次平均值 72
  const r = ok(WP(dir2, 72, '2026-12-02'), { BWH_NOW: '2026-12-02T09:00:00+08:00' });
  assert.strictEqual(r.联动.已更新, false, '单次达标不判');
  const r2 = ok(WP(dir2, 72, '2026-12-03'), { BWH_NOW: '2026-12-03T09:00:00+08:00' });
  assert.strictEqual(r2.联动.已更新, true, '联动触发（两次、不同两天都到 BMI 差 ≥ 1）');
  const rows = fs.readFileSync(path.join(ud(dir2), 'data', '档案.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const linked = rows.find((x) => x.体重来源 === '体重卡');
  assert.ok(linked, '联动追加的快照在');
  assert.strictEqual(linked.头像, avExpected(legacy2.id), '联动快照也补了头像');
  ok(['validate', '--data-dir', dir2]);
});

test('suggest status 人工禁写「已被替换」：传了报 invalid_arg、没有任何写入；别的状态照旧', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  ok(panelProfileArgs(dir, '减重', '60'));
  const s = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '全天', '--依据', '示例依据']);
  const sugId = s.记录.id;
  const statusRows = () => fs.readFileSync(path.join(ud(dir), 'data', '建议.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => r.类型 === '建议状态变更');
  assert.strictEqual(statusRows().length, 0, '开始时没有状态变更');
  fail(['suggest', 'status', '--data-dir', dir, '--id', sugId, '--新状态', '已被替换'], 'invalid_arg');
  assert.strictEqual(statusRows().length, 0, '人工传「已被替换」不产生任何写入');
  const err = fail(['suggest', 'status', '--data-dir', dir, '--id', sugId, '--新状态', '已被替换'], 'invalid_arg');
  assert.ok(err.message.includes('不由人工写入'), '报错话里说清这一状态不由人工写入');
  // 别的状态照旧能用（自动路径 writeDinnerAdvice 不走这里，前面的测试已覆盖）
  ok(['suggest', 'status', '--data-dir', dir, '--id', sugId, '--新状态', '已服用']);
  const rows = statusRows();
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].新状态, '已服用');
  ok(['validate', '--data-dir', dir]);
});

test('查看页数据与外壳：数据带「头像」「首条档案记录」；外壳带选择框与先藏着的按钮、提示话术、存储标记', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const p1 = ok(panelProfileArgs(dir, '减重', '60'));
  const p2 = ok(['profile', 'set', '--data-dir', dir, '--头像', 'koala', '--变更说明', '换头像']);
  const data = viewData(dir).data;
  assert.strictEqual(data.档案.头像, 'koala', '「头像」是当前档案的值');
  assert.strictEqual(data.档案.首条档案记录, p1.记录.id, '「首条档案记录」是首条档案快照的 id（页面算默认头像用它当种子）');
  assert.strictEqual(data.档案.档案记录, p2.记录.id, '「档案记录」还是当前档案');
  // 老档案：头像给 null，页面自己按种子算
  const dir2 = path.join(root, '老档案');
  ok(['init', '--data-dir', dir2]);
  ok(['user', 'new', '--data-dir', dir2, '--昵称', '测试人']);
  putLegacyProfile(dir2, 'PROFILE-20261201-090000-add1', '2026-12-01T09:00:00+08:00', 60, 165);
  const data2 = (() => { ok(['view', '--data-dir', dir2]); return viewData(dir2).data; })();
  assert.strictEqual(data2.档案.头像, null, '老档案没有字段 → null');
  assert.strictEqual(data2.档案.首条档案记录, 'PROFILE-20261201-090000-add1', '种子给首条档案 id');
  // 静态外壳
  const html = viewData(dir).html;
  assert.ok(html.includes('<button class="px-slot av-slot" id="av-btn" type="button" hidden'), '按钮在标记里先藏着（JS 起来才露出）');
  for (const id of ['av-picker', 'av-grid', 'av-sync', 'av-close']) assert.ok(html.includes('id="' + id + '"'), '外壳带 ' + id);
  assert.ok(html.includes('对助手说一句「把头像换成'), '提示话术在');
  assert.ok(html.includes('档案就记住了'), '提示话术后半句在');
  const storeBlock = html.match(/\/\*BWH:AVATAR_STORE_JS:START\*\/([\s\S]*?)\/\*BWH:AVATAR_STORE_JS:END\*\//);
  assert.ok(storeBlock, '头像存储标记在');
  assert.strictEqual(html.split('/*BWH:AVATAR_STORE_JS:START*/').length, 2, '存储标记只出现一次');
  for (const fn of ['keyFor', 'get', 'set', 'clear']) assert.ok(storeBlock[1].includes(fn + ':'), '存储接口带 ' + fn);
});

test('头像存储接口：按用户分开的键、读写清、localStorage 坏了照常降级', () => {
  const html = readSkill('templates/健康面板.html');
  const code = html.match(/\/\*BWH:AVATAR_STORE_JS:START\*\/([\s\S]*?)\/\*BWH:AVATAR_STORE_JS:END\*\//)[1];
  const mkLs = (initial) => {
    const data = new Map(initial || []);
    return { data, getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
  };
  const ls = mkLs();
  const sandbox = { window: { localStorage: ls }, console };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  const S = sandbox.window.BWHAvatarStore;
  assert.ok(S, 'BWHAvatarStore 挂上了');
  assert.strictEqual(S.keyFor(null), 'bwh-avatar-local', '单用户键不带后缀');
  assert.strictEqual(S.keyFor(undefined), 'bwh-avatar-local');
  assert.strictEqual(S.keyFor('u1'), 'bwh-avatar-local:u1', '键按用户分开');
  assert.strictEqual(S.keyFor(42), 'bwh-avatar-local:42');
  S.set(null, 'fox');
  S.set('u1', 'deer');
  S.set('u2', 'owl');
  assert.strictEqual(S.get(null), 'fox');
  assert.strictEqual(S.get('u1'), 'deer', 'u1 的不串到别人');
  assert.strictEqual(S.get('u2'), 'owl');
  assert.deepStrictEqual([...ls.data.keys()].sort(), ['bwh-avatar-local', 'bwh-avatar-local:u1', 'bwh-avatar-local:u2'], 'localStorage 里就是这三个键');
  S.clear('u1');
  assert.strictEqual(S.get('u1'), null, '清掉就是没有');
  assert.strictEqual(S.get('u2'), 'owl', 'clear 只清自己的');
  S.set(null, 5);
  assert.strictEqual(S.get(null), '5', 'set 存成字符串');
  // localStorage 抛错（浏览器禁用等）：get 拿 null、set/clear 不抛
  const bad = { getItem: () => { throw new Error('禁用'); }, setItem: () => { throw new Error('禁用'); }, removeItem: () => { throw new Error('禁用'); } };
  const sandbox2 = { window: { localStorage: bad }, console };
  vm.createContext(sandbox2);
  vm.runInContext(code, sandbox2);
  assert.strictEqual(sandbox2.window.BWHAvatarStore.get(null), null, '读不到 → null');
  assert.doesNotThrow(() => sandbox2.window.BWHAvatarStore.set(null, 'fox'), '写不进也不抛');
  assert.doesNotThrow(() => sandbox2.window.BWHAvatarStore.clear(null), '清不掉也不抛');
  // localStorage 整个没有：照常降级（读不到时照常按档案显示）
  const sandbox3 = { window: {}, console };
  vm.createContext(sandbox3);
  vm.runInContext(code, sandbox3);
  const S3 = sandbox3.window.BWHAvatarStore;
  assert.strictEqual(S3.get('u1'), null);
  assert.doesNotThrow(() => { S3.set('u1', 'fox'); S3.clear('u1'); });
});

// 面板头像接线用的假数据：合成数据 + 档案里的头像两字段；localStorage 桩；假 body（toast 要往 body 上挂）
function putAvatarData(dir, 档案头像) {
  const d = makeViewData();
  d.档案 = Object.assign({}, d.档案, { 头像: 档案头像, 首条档案记录: 'PROFILE-20261208-080000-a1b2' });
  putViewData(dir, d);
}
function avatarLs(initial) {
  const data = new Map(initial ? [['bwh-avatar-local', initial]] : []);
  return { data, getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
}
function withBody(stub) {
  return ({ window, document }) => {
    document.body = document.createElement('body');
    if (stub) window.localStorage = stub;
  };
}

test('面板头像接线：优先级 本机＞档案＞默认；一致清本机；点选本机生效并提示；老档案与没有 localStorage 都照常', (root) => {
  const SEED = 'PROFILE-20261208-080000-a1b2';
  // ① 档案有头像、本机没选：显示档案值，按钮 JS 起来才露出，选择框 12 个
  const dir1 = path.join(root, '面板头像1');
  putAvatarData(dir1, 'deer');
  const page1 = renderViewPage(dir1, true, withBody(avatarLs(null)));
  assert.strictEqual(page1.ids['av-btn'].hidden, false, '按钮露出来了');
  assert.strictEqual(page1.ids['av-grid'].children.length, 12, '选择框 12 个');
  assert.strictEqual(page1.ids['av-face'].children.length, 1, '页头画了头像');
  assert.ok(page1.ids['av-sync'].textContent.includes('现在档案里记的头像是「小鹿」'), 'sync 说的是档案值');
  // ② 本机选了别的：本机生效、提示对助手说；再点一个，存储和提示跟着走
  const dir2 = path.join(root, '面板头像2');
  putAvatarData(dir2, 'deer');
  const ls2 = avatarLs('fox');
  const page2 = renderViewPage(dir2, true, withBody(ls2));
  assert.ok(page2.ids['av-sync'].textContent.includes('对助手说一句「把头像换成小狐」'), '本机覆盖时给提示话术');
  const owlBtn = page2.ids['av-grid'].children.filter((b) => b['data-id'] === 'owl')[0];
  assert.ok(owlBtn, '12 个里找得到猫头鹰');
  owlBtn.listeners.click();
  assert.strictEqual(ls2.data.get('bwh-avatar-local'), 'owl', '点选写进本机存储');
  assert.ok(page2.ids['av-sync'].textContent.includes('把头像换成猫头鹰'), '提示跟着新选择');
  // ③ 本机值与档案值一致：清掉本机值
  const dir3 = path.join(root, '面板头像3');
  putAvatarData(dir3, 'deer');
  const ls3 = avatarLs('deer');
  renderViewPage(dir3, true, withBody(ls3));
  assert.strictEqual(ls3.data.has('bwh-avatar-local'), false, '一致 → 本机值清掉');
  // ④ 老档案（数据里连头像两字段都没有，旧形状）：按种子算默认，不报错
  const dir4 = path.join(root, '面板头像4');
  putViewData(dir4, makeViewData()); // 档案只有 档案记录 → 种子退到它
  const page4 = renderViewPage(dir4, true, withBody(avatarLs(null)));
  assert.strictEqual(page4.ids['av-btn'].hidden, false, '老档案照常显示');
  assert.ok(page4.ids['av-sync'].textContent.includes('档案里还没记头像'), 'sync 说的是老档案的情况');
  // ⑤ localStorage 整个没有（不塞桩）：照常按档案显示
  const dir5 = path.join(root, '面板头像5');
  putAvatarData(dir5, 'penguin');
  const page5 = renderViewPage(dir5, true, withBody(null));
  assert.strictEqual(page5.ids['av-btn'].hidden, false, 'localStorage 读不到也照常');
  assert.ok(page5.ids['av-sync'].textContent.includes('现在档案里记的头像是「企鹅」'), '按档案显示');
});

// ---------- 记录 id 查重（0.3.18，修订单 §17） ----------
// makeId 的 4 位十六进制随机后缀只有 65,536 个，同一秒批量写入偶发撞 id。
// store.append 落盘前与「目标文件既有 id + 本次命令已分配过的 id」比对，撞上就只重掷这 4 位后缀。

test('记录 id 查重：撞上文件既有 id 重掷后缀、格式不变；批量同写批内唯一；无碰撞 id 不动；跨 append 同命令不撞；写入id 日志记最终 id', (root) => {
  const store = require(path.join(SKILL_DIR, 'scripts', 'lib', 'store.js'));
  const rec = (id) => ({ id, 类型: '饮食', 状态: '有效' });
  const readIds = (file) => fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l).id);

  // ① 撞上文件既有 id：重掷后缀，前缀、日期、钟点保持，仍是 4 位十六进制
  const f1 = path.join(root, 'a.jsonl');
  fs.writeFileSync(f1, JSON.stringify(rec('MEAL-20261203-120000-83f1')) + '\n', 'utf8');
  store.append(f1, [rec('MEAL-20261203-120000-83f1')]);
  const ids1 = readIds(f1);
  assert.strictEqual(ids1.length, 2);
  assert.notStrictEqual(ids1[1], 'MEAL-20261203-120000-83f1', '撞上既有 id 要重掷');
  assert.ok(/^MEAL-20261203-120000-[0-9a-f]{4}$/.test(ids1[1]), '重掷后仍是「前缀-日期-钟点-4 位十六进制」');

  // ①b 写入id 日志（capture）记的是最终写入的 id，与文件一致
  store.startCapture();
  store.append(f1, [rec('MEAL-20261203-120000-83f1')]);
  const capIds = store.stopCapture();
  const ids1b = readIds(f1);
  assert.deepStrictEqual(capIds, [ids1b[ids1b.length - 1]], 'capture 应记最终落盘的 id');
  assert.notStrictEqual(ids1b[ids1b.length - 1], 'MEAL-20261203-120000-83f1');

  // ② 批量同写：三条同 id 全部落成唯一（A0.5 par2 同秒 30 条的场景）
  const f2 = path.join(root, 'b.jsonl');
  store.append(f2, [
    rec('PRODUCT-20261204-100000-00ff'),
    rec('PRODUCT-20261204-100000-00ff'),
    rec('PRODUCT-20261204-100000-00ff')
  ]);
  const ids2 = readIds(f2);
  assert.strictEqual(new Set(ids2).size, 3, '同批同秒三条要各得唯一 id');
  for (const id of ids2) assert.ok(/^PRODUCT-20261204-100000-[0-9a-f]{4}$/.test(id));

  // ③ 无碰撞：id 一个字节都不动；再 append 别的 id 后，第一行的 id 保持原样
  const f3 = path.join(root, 'c.jsonl');
  store.append(f3, [rec('WEIGHT-20261205-080000-abcd')]);
  assert.ok(fs.readFileSync(f3, 'utf8').includes('"id":"WEIGHT-20261205-080000-abcd"'), '无碰撞不改 id');
  store.append(f3, [rec('WEIGHT-20261205-080001-eeee')]);
  assert.strictEqual(readIds(f3)[0], 'WEIGHT-20261205-080000-abcd');

  // ④ 跨多次 append（同一次命令里先后两笔写入）：第二次撞上第一次的 id 也重掷
  const f4 = path.join(root, 'd.jsonl');
  store.append(f4, [rec('SUGGEST-20261205-090000-1234')]);
  store.append(f4, [rec('SUGGEST-20261205-090000-1234')]);
  const ids4 = readIds(f4);
  assert.strictEqual(new Set(ids4).size, 2, '同命令跨两次 append 撞上也要重掷');
});

// 插件校验：claude plugin validate --strict 通过（本机没有 claude 命令就跳过，不算失败）
test('插件校验：claude plugin validate --strict 通过', () => {
  const r = spawnSync('claude', ['plugin', 'validate', 'plugins/bwh-blueweight', '--strict'], { encoding: 'utf8', shell: process.platform === 'win32', cwd: REPO_ROOT });
  if (r.error || r.status === null) {
    assert.ok(true, '本机没有 claude 命令（' + (r.error && r.error.code) + '），跳过这一条');
    return;
  }
  assert.strictEqual(r.status, 0, 'validate --strict 应当通过：' + (r.stdout || '') + (r.stderr || ''));
  assert.ok((r.stdout + r.stderr).includes('Validation passed'), '输出带「Validation passed」');
});

t.done();

