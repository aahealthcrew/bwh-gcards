#!/usr/bin/env node
'use strict';
// 测试用假数，没有健康含义。
// BWH BlueWeight 第二期的测试：周报月报、补剂、建议状态流转，另有当日账本、UL 核对的几项。
// 分期以 `bw.js` 每个命令的「期」为准：week、month、supplement add 是「第二期，首期不调用」，代码已经写好、测试能过就留着；
// ledger、check-ul、suggest … 从营养卡起是首期命令，这里留着它们和第二期挨着的用例。首期不必跑这个文件。
// 运行：node tests/第二期/run.js

const h = require('../helpers');
const { assert, fs, path, ok, fail, makeJpeg, readTree, suite, profileBaseArgs, ud } = h;
const t = suite('BlueWeight 第二期测试（周报、月报、补剂是第二期；当日账本、UL 核对、建议是首期）');
const test = t.test;

// 一餐的参数（假数）。est 是 [能量, 蛋白, 碳水, 脂肪, 膳食纤维]；extra 接在后面。
// --自检-触发第二次 每次必传：这里默认带上没触发的值；extra 里自己写了就不重复加。
function mealArgs(dir, meal, name, est, extra) {
  const [en, pr, ca, fa, fi] = est;
  const rest = extra || [];
  const source = rest.includes('--来源') ? [] : ['--来源', '文字'];
  const selfCheck = rest.includes('--自检-触发第二次') ? [] : ['--自检-触发第二次', 'false'];
  const portion = rest.includes('--份量状态') ? [] : ['--份量状态', '完整'];
  return ['meal', 'add', '--data-dir', dir, '--餐次', meal, '--识别', name,
    '--能量', en, '--蛋白', pr, '--碳水', ca, '--脂肪', fa, '--膳食纤维', fi, ...source, ...rest, ...selfCheck, ...portion];
}

test('更正以后，当日账本按更正后的算', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const m1 = ok(mealArgs(dir, '午餐', '原午餐', [3, 1, 1, 1, 1], ['--发生时间', '2026-12-03T12:00:00+08:00', '--时间来源', '用户说明']));
  ok(['correct', '--data-dir', dir, '--id', m1.记录.id, '--能量', '8', '--识别', '改后午餐']);
  const ld = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']);
  assert.strictEqual(ld.已摄入.餐数, 1);
  assert.strictEqual(ld.已摄入.合计.能量, 8);
});

test('补剂的来源不接受产品名「深蓝」（深蓝、浅蓝走产品服用记录，不记在补剂里）', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  ok(['init', '--data-dir', dir]);
  fail(['supplement', 'add', '--data-dir', dir, '--名称', '测试补剂', '--成分', '钙:1:份', '--每日用量', '1', '--用量单位', '粒', '--开始日期', '2026-12-03', '--来源', '深蓝'], 'schema_invalid');
  assert.strictEqual(fs.statSync(path.join(ud(dir), 'data', '补剂.jsonl')).size, 0);
});

test('产品卡不去重：同一张深蓝卡发 3 次、浅蓝卡 1 次，当日账本里已服用 3 份和 1 份', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const cardExif = path.join(root, '深蓝卡原图.jpg');
  const cardNoExif = path.join(root, '无时间产品卡.jpg');
  fs.writeFileSync(cardExif, makeJpeg('2026:12:03 15:20:00', 'card-1'));
  fs.writeFileSync(cardNoExif, makeJpeg(null, 'card-2'));

  // 0.3.16 起（v1.0 §4.1）不读照片拍摄时间：一律记收到消息的时间（EXIF 里的 12-03 15:20 不再用），
  // 归属日期以第一条返回的为准。
  const first = ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', cardExif]);
  const day0 = first.归属日期;
  assert.strictEqual(first.时间来源, '推定');
  for (let i = 2; i <= 3; i++) ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--照片', cardExif]);
  ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--照片', cardNoExif, '--发生时间', day0 + 'T16:00:00+08:00', '--时间来源', '用户说明']);

  const day = ok(['ledger', '--data-dir', dir, '--日期', day0]);
  assert.strictEqual(day.产品.已服用.深蓝, 3);
  assert.strictEqual(day.产品.已服用.浅蓝, 1);
  ok(['validate', '--data-dir', dir]);
});

test('建议：同日同款只提一次（already_mentioned）、计划保护、多份关联打卡、更正建议文案、纯食物建议不互相替代', (root) => {
  const dir = path.join(root, 'BWH健康记录');

  // 同日同款只提一次：第一条写得进；第二条（含人工叠加）报 already_mentioned。旧行仍不改写。
  const s1 = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '单餐', '--缺口', '蛋白:1', '--产品建议', '深蓝:1', '--依据', '示例依据一'], { BWH_NOW: '2026-12-03T12:30:00+08:00' });
  const sugBefore = fs.readFileSync(path.join(ud(dir), 'data', '建议.jsonl'), 'utf8');
  fail(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '单餐', '--缺口', '蛋白:2', '--产品建议', '深蓝:2', '--依据', '份数超推荐量'], 'daily_recommended', { BWH_NOW: '2026-12-03T13:00:00+08:00' });
  fail(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '单餐', '--缺口', '蛋白:2', '--产品建议', '深蓝:1', '--依据', '示例依据二'], 'already_mentioned', { BWH_NOW: '2026-12-03T13:00:00+08:00' });
  assert.strictEqual(fs.readFileSync(path.join(ud(dir), 'data', '建议.jsonl'), 'utf8').startsWith(sugBefore), true, '被挡的调用不写建议、旧行不改写');
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']).产品.已建议.深蓝, 1, '每款一天最多一条建议');

  // 多份建议关联打卡（浅蓝推荐量 2，一条建议可以带 2 份）：打卡第 1 份不重复计、未完结；打卡第 2 份后自动变「已服用」
  const s2 = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-05', '--范围', '单餐', '--缺口', '膳食纤维:1', '--产品建议', '浅蓝:2', '--依据', '示例依据三'], { BWH_NOW: '2026-12-05T12:00:00+08:00' });
  const pr1 = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--关联建议', s2.记录.id, '--发生时间', '2026-12-05T13:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-05T13:00:00+08:00' });
  assert.strictEqual(pr1.建议状态变更, null);
  assert.deepStrictEqual(pr1.该建议尚余份数, { 浅蓝: 1 });
  const ldMid = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-05']);
  assert.strictEqual(ldMid.产品.已服用.浅蓝, 1);
  assert.strictEqual(ldMid.产品.已建议.浅蓝, 1, 's2 还剩 1 份');
  assert.strictEqual(ldMid.产品合计份数.浅蓝, 2);

  const pr2 = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--关联建议', s2.记录.id, '--发生时间', '2026-12-05T17:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-05T17:00:00+08:00' });
  assert.strictEqual(pr2.建议状态变更.新状态, '已服用');
  assert.strictEqual(ok(['get', '--data-dir', dir, '--id', s2.记录.id]).记录.当前状态, '已服用');

  // 更正一条「已服用」的建议文案，不能让它退回「已建议」
  const s2Fix = ok(['correct', '--data-dir', dir, '--id', s2.记录.id, '--依据', '修改后的依据'], { BWH_NOW: '2026-12-05T17:05:00+08:00' });
  assert.strictEqual(ok(['get', '--data-dir', dir, '--id', s2Fix.记录.id]).记录.当前状态, '已服用');

  // 计划保护：已标「计划」的建议挡住新的建议入口（plan_exists 在前置检查之前）
  const plan = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-04', '--范围', '周期', '--状态', '计划', '--产品建议', '深蓝:1', '--依据', '周期计划'], { BWH_NOW: '2026-12-04T08:00:00+08:00' });
  fail(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-04', '--范围', '单餐', '--产品建议', '深蓝:1', '--依据', '单餐新建议'], 'plan_exists', { BWH_NOW: '2026-12-04T09:00:00+08:00' });
  // 不同产品（浅蓝）不受深蓝计划影响
  const other = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-04', '--范围', '单餐', '--产品建议', '浅蓝:1', '--依据', '浅蓝建议'], { BWH_NOW: '2026-12-04T09:05:00+08:00' });
  assert.strictEqual(ok(['get', '--data-dir', dir, '--id', plan.记录.id]).记录.当前状态, '计划');
  // 取消浅蓝建议
  ok(['suggest', 'status', '--data-dir', dir, '--id', other.记录.id, '--新状态', '已取消', '--原因', '用户取消'], { BWH_NOW: '2026-12-04T09:10:00+08:00' });
  assert.strictEqual(ok(['get', '--data-dir', dir, '--id', other.记录.id]).记录.当前状态, '已取消');
  // 用户确认替换计划也绕不过「每款一天最多提一次」：计划记录本身就是那一次「提过」
  fail(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-04', '--范围', '单餐', '--产品建议', '深蓝:1', '--依据', '用户确认调整', '--替换计划'], 'already_mentioned', { BWH_NOW: '2026-12-04T09:15:00+08:00' });

  // 同日纯食物建议（无产品建议）：午餐和晚餐单餐不互相自动替代
  const food1 = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-04', '--范围', '单餐', '--食物建议', '午餐加蔬菜', '--依据', '午餐示例'], { BWH_NOW: '2026-12-04T12:00:00+08:00' });
  const food2 = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-04', '--范围', '单餐', '--食物建议', '晚餐加蛋白', '--依据', '晚餐示例'], { BWH_NOW: '2026-12-04T18:00:00+08:00' });
  assert.deepStrictEqual(food2.替代了, []);
  assert.strictEqual(ok(['get', '--data-dir', dir, '--id', food1.记录.id]).记录.当前状态, '已建议');

  // 建议和状态也能用 suggest list 列出来（12-04：plan 计划、other 已取消、food1 / food2 已建议）
  const sugList = ok(['suggest', 'list', '--data-dir', dir, '--日期', '2026-12-04']);
  assert.deepStrictEqual(sugList.记录.map((x) => x.当前状态).sort(), ['已建议', '已建议', '已取消', '计划'].sort());

  // validate 认得这些引用关系；已更正的只有 s2 那一条
  const valRes = ok(['validate', '--data-dir', dir]);
  assert.strictEqual(valRes.记录总数, 11);
  assert.strictEqual(valRes.已更正条数, 1);
  assert.strictEqual(valRes.有效记录数, 10);
});

// 撤销和第二期的关系：
// 对上了建议的那一份暂不支持撤销（撤销以后建议的份数怎么对上，第二期再定）；自己拍卡记的那一份撤销以后，周报、月报都不再算它。
test('撤销：对上建议的那一份不能撤销；撤销以后周报、月报不再算这一份', (root) => {
  const dir = path.join(root, 'BWH健康记录');
  const sug = ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '单餐', '--缺口', '蛋白:1', '--产品建议', '浅蓝:2', '--依据', '示例依据'], { BWH_NOW: '2026-12-03T12:30:00+08:00' });
  const linked = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--关联建议', sug.记录.id, '--发生时间', '2026-12-03T14:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-03T14:00:00+08:00' });
  const e = fail(['correct', '--data-dir', dir, '--id', linked.记录.id, '--撤销', 'true'], 'undo_unsupported');
  assert.strictEqual(e.详情.关联建议编号, sug.记录.id);
  assert.strictEqual(ok(['get', '--data-dir', dir, '--id', linked.记录.id]).记录.当前状态, '有效');
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']).产品.已服用.浅蓝, 1);

  // 自己拍卡记的两份：撤销一份，当日账本、周报、月报都不再算它
  ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--发生时间', '2026-12-03T15:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-03T15:00:00+08:00' });
  const p2 = ok(['product', 'add', '--data-dir', dir, '--产品', '浅蓝', '--发生时间', '2026-12-03T15:30:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-03T15:30:00+08:00' });
  ok(['correct', '--data-dir', dir, '--id', p2.记录.id, '--撤销', 'true'], { BWH_NOW: '2026-12-03T16:00:00+08:00' });
  assert.deepStrictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']).产品.已服用, { 深蓝: 0, 浅蓝: 2 });
  assert.deepStrictEqual(ok(['week', '--data-dir', dir, '--日期', '2026-12-03']).实际服用份数, { 深蓝: 0, 浅蓝: 2 });
  assert.deepStrictEqual(ok(['month', '--data-dir', dir, '--月份', '2026-12']).实际服用份数, { 深蓝: 0, 浅蓝: 2 });
  const val = ok(['validate', '--data-dir', dir]);
  assert.strictEqual(val.记录总数, 5); // 建议 1 + 产品服用 3 + 撤销 1
  assert.strictEqual(val.已撤销条数, 1);
  assert.strictEqual(val.有效记录数, 4);
});

test('同一批记录换不同写入顺序，当日账本相同', (root) => {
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

  const lA = ok(['ledger', '--data-dir', dirA, '--日期', '2026-12-03']);
  const lB = ok(['ledger', '--data-dir', dirB, '--日期', '2026-12-03']);
  const stripIds = (l) => {
    const o = Object.assign({}, l, {
      已摄入: Object.assign({}, l.已摄入, { 各餐: l.已摄入.各餐.map((m) => Object.assign({}, m, { id: 'X' })) })
    });
    delete o.用户; // 多用户：短码每个数据目录随机生成，跨目录比较时剥掉
    delete o.用户数;
    return o;
  };
  assert.deepStrictEqual(stripIds(lA), stripIds(lB));
  assert.deepStrictEqual(lA.已摄入.各餐.map((m) => m.餐次), ['早餐', '午餐', '晚餐']);
  assert.deepStrictEqual(lA.已摄入.合计, { 能量: 9, 蛋白: 6, 碳水: 5, 脂肪: 3, 膳食纤维: 4 });
});

test('占位参数、UL 核对（默认占位 + 假数核对）、周报月报、补剂停用、派生重建、健康面板与 week 一致', (root) => {
  const dir = path.join(root, 'BWH健康记录_派生测试');
  const img = path.join(root, '餐食.jpg');
  fs.writeFileSync(img, makeJpeg('2026:12:01 12:00:00', 'view-1'));
  ok(profileBaseArgs(dir), { BWH_NOW: '2026-12-01T08:00:00+08:00' });

  // 12-01（完整日）：两餐 + 深蓝 1 份 + 文本里故意带 </script> 测试转义
  // （三餐的纤维都按单餐线（8 克）以上的假数传：这条测的是占位参数、UL、周报月报和派生，
  // 只留 12-02 那一条人造建议，别让正餐真的触发单餐建议，把产品营养合计和「建议.提出」也改了）
  ok(mealArgs(dir, '午餐', '鸡肉</script>米饭', [4, 2, 3, 1, 9], ['--蛋白类', '2', '--来源', '照片', '--照片', img]), { BWH_NOW: '2026-12-01T12:05:00+08:00' });
  ok(mealArgs(dir, '晚餐', '青菜', [2, 1, 1, 1, 9], ['--蔬菜', '2', '--发生时间', '2026-12-01T18:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-01T18:05:00+08:00' });
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-01', '--完整', 'true'], { BWH_NOW: '2026-12-01T21:00:00+08:00' });
  ok(['product', 'add', '--data-dir', dir, '--产品', '深蓝', '--发生时间', '2026-12-01T15:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-01T15:05:00+08:00' });

  // 12-02（未确认完整）：不参与周报/月报总量统计；另记一条未打卡的建议，不能算进实际服用
  ok(mealArgs(dir, '早餐', '豆浆', [10, 10, 10, 10, 10], ['--发生时间', '2026-12-02T08:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-02T08:05:00+08:00' });
  ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-02', '--范围', '单餐', '--产品建议', '浅蓝:2', '--依据', '示例'], { BWH_NOW: '2026-12-02T08:10:00+08:00' });

  // 12-03（完整日）
  ok(mealArgs(dir, '午餐', '鱼肉', [4, 3, 2, 1, 9], ['--发生时间', '2026-12-03T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-03T12:05:00+08:00' });
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-03', '--完整', 'true'], { BWH_NOW: '2026-12-03T21:00:00+08:00' });

  // 补剂（12-01 起吃，12-03 停用）
  const sup = ok(['supplement', 'add', '--data-dir', dir, '--名称', '示例钙片', '--成分', '钙:2:份', '--成分', '镁:3:份', '--每日用量', '1', '--用量单位', '粒', '--开始日期', '2026-12-01', '--来源', '自购'], { BWH_NOW: '2026-12-01T09:00:00+08:00' });
  ok(['correct', '--data-dir', dir, '--id', sup.记录.id, '--停用日期', '2026-12-03'], { BWH_NOW: '2026-12-03T09:00:00+08:00' });

  // 占位参数下 ledger 和 check-ul 都不报错
  const ld1 = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-01']);
  assert.strictEqual(ld1.目标.能量.下限, null);
  assert.strictEqual(ld1.产品营养合计.蛋白, 16);
  assert.ok(!ld1.暂未覆盖.includes('深蓝每份含量'));

  const ul1 = ok(['check-ul', '--data-dir', dir, '--日期', '2026-12-01']);
  assert.strictEqual(ul1.说明, '这项核对没有算食物，实际摄入会更高。');
  assert.strictEqual(ul1.补剂.length, 1);
  const noUlNames = ul1.逐项.filter((x) => x.处理 === '不比较').map((x) => x.营养素).sort();
  assert.deepStrictEqual(noUlNames, ['维生素B1', '维生素B12', '维生素B2', '钾', '镁']);
  assert.strictEqual(ul1.逐项.find((x) => x.营养素 === '钙').状态, '未超过');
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

  // 周报的每个统计数字都能由当周每日账本重新算出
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

  // 生成派生文件和健康面板。上面每一步写入都已自动重建过；这里用手动兜底 view 再生成一次。
  // 周对比不再进健康面板（BWH_SHOW_WEEK 环境变量已删，外壳里没有那一块，数据里也没有这个键）；派生/周报/ 仍照旧生成
  ok(['view', '--data-dir', dir]);
  const first = h.viewFiles(dir);
  // 外链按「真正的资源引用」查（pixel.css 注释里的 CDN 网址是纯文本，不算资源引用）
  assert.strictEqual(/((src|href)\s*=\s*["']?\s*https?:|url\(\s*["']?https?:|@import\s+["']?https?:)/i.test(first.html), false, '离线健康面板不得包含外链资源引用');
  const embedded = first.data;
  assert.strictEqual(embedded.账本['2026-12-01'].已摄入.各餐[0].识别, '鸡肉</script>米饭');
  assert.strictEqual(first.html.includes('weeks-section'), false, '外壳里不再有周对比那一块');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(embedded, '周对比'), false, '数据里不再带周对比');

  // 派生/周报照旧生成，数字和 week 命令的输出完全一致（命令输出多带「用户/用户数」，派生文件不带，剥掉再比）
  const weekFile = JSON.parse(fs.readFileSync(path.join(ud(dir), '派生', '周报', wk.起 + '_' + wk.止 + '.json'), 'utf8'));
  const wkNoUser = Object.assign({}, wk);
  delete wkNoUser.用户; delete wkNoUser.用户数;
  assert.deepStrictEqual(weekFile, wkNoUser);

  // 放一个多余旧文件，再删掉派生/和健康面板，重新生成，完全一致
  const snapDerived1 = readTree(path.join(ud(dir), '派生'));
  const snapHtml1 = first.html;
  fs.writeFileSync(path.join(ud(dir), '派生', '账本', '1999-01-01.json'), '{}', 'utf8');
  // 顺带验证 ledger/week 不读被改坏的派生文件
  fs.writeFileSync(path.join(ud(dir), '派生', '账本', '2026-12-01.json'), '{"坏":true}', 'utf8');
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-01']).已摄入.合计.能量, 6);
  assert.strictEqual(ok(['week', '--data-dir', dir, '--日期', '2026-12-03']).合计.能量, 10);

  h.rmStable(path.join(ud(dir), '派生'));
  h.rmStable(path.join(dir, '健康面板.html'));
  // 换一个 BWH_NOW 再次运行 view，结果仍然应当一模一样（不依赖系统当前时钟）
  ok(['view', '--data-dir', dir], { BWH_NOW: '2026-12-04T23:59:59+08:00' });
  const snapDerived2 = readTree(path.join(ud(dir), '派生'));
  const snapHtml2 = fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8');
  assert.deepStrictEqual(snapDerived2, snapDerived1, '重建后的派生/ 应当和删除前逐字一致');
  assert.strictEqual(snapHtml2, snapHtml1, '重建后的健康面板.html 应当和删除前逐字一致');
  ok(['validate', '--data-dir', dir]);
});

test('只读命令（ledger、check-ul、week、month）在数据目录不存在时不建目录', (root) => {
  const fakeHome = path.join(root, '假主目录');
  fs.mkdirSync(fakeHome);
  const envBase = { USERPROFILE: fakeHome, HOME: fakeHome };
  for (const cmd of [['ledger', '--日期', '2026-12-03'], ['check-ul', '--日期', '2026-12-03'], ['week', '--日期', '2026-12-03'], ['month', '--月份', '2026-12']]) {
    ok(cmd, envBase);
  }
  assert.strictEqual(fs.existsSync(path.join(fakeHome, 'BWH健康记录')), false);
});

test('day complete 先 true 再改 false，周报的完整天数跟着变（以最后一条确认为准）', (root) => {
  const dir = path.join(root, '翻改');
  ok(mealArgs(dir, '午餐', '测试餐', [2, 1, 1, 1, 1], ['--发生时间', '2026-12-03T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-03T12:05:00+08:00' });
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-03', '--完整', 'true'], { BWH_NOW: '2026-12-03T22:00:00+08:00' });
  assert.strictEqual(ok(['week', '--data-dir', dir, '--日期', '2026-12-03']).完整天数, 1);
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-03', '--完整', 'false'], { BWH_NOW: '2026-12-03T22:05:00+08:00' });
  assert.strictEqual(ok(['week', '--data-dir', dir, '--日期', '2026-12-03']).完整天数, 0);
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']).完整, false);
  ok(['validate', '--data-dir', dir]);
});

t.done();
