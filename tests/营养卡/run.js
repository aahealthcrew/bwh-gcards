#!/usr/bin/env node
'use strict';
// 营养卡能量槽。身高体重用讨论稿里已经算过的人，不另造预期值。
// 运行：node tests/营养卡/run.js

const h = require('../helpers');
const fs = require('fs');
const { assert, path, ok, fail, suite, SKILL_DIR } = h;
const targets = require(path.join(SKILL_DIR, 'scripts', 'lib', 'targets'));
const t = suite('BlueWeight 营养卡能量槽');
const test = t.test;
const calc = targets.loadCalc(SKILL_DIR);

function person(sex, height, weight, activity, extra) {
  return Object.assign({
    性别: sex, 身高: height, 当前体重: weight, 活动档: activity, 目标方向: '减重'
  }, extra || {});
}

test('课程例：女 160 cm、75 kg、有规律运动。极速窄档并入加速', () => {
  const r = targets.computeTargets(person('女', 160, 75, '有规律运动'), calc);
  assert.strictEqual(r.可用, true);
  assert.strictEqual(r.人群, '肥胖');
  assert.strictEqual(r.计算体重, 60);
  assert.strictEqual(r.平衡热量, 2100);
  assert.strictEqual(r.是否封顶, true);
  assert.strictEqual(r.蛋白.下限, 90);
  assert.strictEqual(r.蛋白.上限, 120);
  assert.deepStrictEqual(
    [r.档位.体重维持.下沿, r.档位.体重维持.上沿],
    [2050, 2150]
  );
  assert.deepStrictEqual(
    [r.档位.正常减重.下沿, r.档位.正常减重.上沿],
    [1680, 2050]
  );
  assert.strictEqual(r.档位.极速减重, undefined);
  assert.deepStrictEqual(
    [r.档位.加速减重.下沿, r.档位.加速减重.上沿],
    [1100, 1680]
  );
  assert.ok(r.合并.some((s) => s.includes('极速减重并入加速减重')));
  assert.strictEqual(r.所选档, '正常减重');
  assert.strictEqual(r.所选档来源, '默认');
  assert.strictEqual(r.节点.早餐.蛋白.下沿, 24);
  assert.strictEqual(r.节点.早餐.蛋白.上沿, 30);
  assert.strictEqual(r.节点.早餐.能量.下沿, 1680 * 0.3);
  assert.strictEqual(r.纤维下限, 25);
});

test('极端例：女 175 cm、150 kg，极速被宏量底线取消，加速下沿 1325', () => {
  const r = targets.computeTargets(person('女', 175, 150, '有规律运动'), calc);
  assert.strictEqual(r.平衡热量, 2100);
  assert.strictEqual(r.宏量底线, 1325);
  assert.strictEqual(r.档位.极速减重, undefined);
  assert.deepStrictEqual([r.档位.加速减重.下沿, r.档位.加速减重.上沿], [1325, 1680]);
});

test('极端例：男 190 cm、180 kg。最大缺口先于合并，极速不再被拉到宏量底线以下', () => {
  const r = targets.computeTargets(person('男', 190, 180, '有规律运动'), calc);
  assert.strictEqual(r.平衡热量, 2550);
  assert.ok(Math.abs(r.宏量底线 - 1465.625) < 1e-9);
  assert.strictEqual(r.档位.极速减重, undefined);
  assert.strictEqual(r.档位.加速减重.下沿, 1550);
  assert.strictEqual(r.档位.正常减重.下沿, 2040);
  assert.strictEqual(r.档位.正常减重.上沿, 2500);
});

test('极端例：女 150 cm、63 kg、系数 25。加速窄于 150，并入正常，正常下沿停在 1200', () => {
  const r = targets.computeTargets(person('女', 150, 63, '没有规律运动'), calc);
  assert.strictEqual(r.平衡热量, 1575);
  assert.strictEqual(r.是否封顶, false);
  assert.deepStrictEqual([r.档位.体重维持.下沿, r.档位.体重维持.上沿], [1525, 1625]);
  assert.strictEqual(r.档位.加速减重, undefined);
  assert.strictEqual(r.档位.正常减重.下沿, 1200);
  assert.strictEqual(r.档位.正常减重.上沿, 1525);
});

test('极端例：男 175 cm、90 kg、系数 25。正常和加速与分档表一致，极速下沿被宏量底线抬起', () => {
  const r = targets.computeTargets(person('男', 175, 90, '没有规律运动'), calc);
  assert.strictEqual(r.平衡热量, 2150);
  assert.deepStrictEqual([r.档位.正常减重.下沿, r.档位.正常减重.上沿], [1720, 2100]);
  assert.deepStrictEqual([r.档位.加速减重.下沿, r.档位.加速减重.上沿], [1500, 1720]);
  assert.ok(r.档位.极速减重);
  assert.strictEqual(r.档位.极速减重.下沿, r.宏量底线);
  assert.strictEqual(r.档位.极速减重.上沿, 1500);
});

test('女 150 cm、45 kg、系数 25：平衡热量是 1125，不是低于下限；减重档宽度不够，不给', () => {
  const r = targets.computeTargets(person('女', 150, 45, '没有规律运动'), calc);
  assert.strictEqual(r.平衡热量, 1125);
  assert.ok(r.平衡热量 > r.不健康线);
  assert.strictEqual(r.档位.正常减重, undefined);
  assert.strictEqual(r.档位.加速减重, undefined);
  assert.strictEqual(r.档位.极速减重, undefined);
  assert.ok(r.提示 && r.提示.includes('建议先增加活动'));
});

test('缺活动档或性别不是男/女：暂未覆盖，不从运动习惯猜', () => {
  const noActivity = targets.computeTargets({ 性别: '女', 身高: 160, 当前体重: 75, 运动习惯: '每周跑三次', 目标方向: '减重' }, calc);
  assert.strictEqual(noActivity.可用, false);
  assert.ok(noActivity.暂未覆盖.includes('活动档'));
  const otherSex = targets.computeTargets(person('其他', 160, 75, '有规律运动'), calc);
  assert.strictEqual(otherSex.可用, false);
  assert.ok(otherSex.暂未覆盖.includes('性别'));
});

// 负责人 2026-12-06《第 6 步收尾修复指令》修第 1 条：建档时问一句「最近排便规律吗？」，只用于膳食纤维提醒。
// 两档的数从 config/calc.json 读，测试里不另写。
test('纤维下限按档案选档：没问过、跳过、答规律用一档；答不规律、或旧档案标了便秘用另一档', (root) => {
  const who = (extra) => targets.computeTargets(person('女', 160, 75, '有规律运动', extra), calc);
  const regular = calc.纤维.无便秘下限;
  const other = calc.纤维.有便秘下限;
  assert.notStrictEqual(regular, other, '两档的数应当不一样，不然测不出选档');
  // 没问过、跳过（档案里没有这一项）：常规那一档
  assert.strictEqual(who({}).纤维下限, regular);
  assert.strictEqual(who({}).排便规律, null);
  // 答规律
  assert.strictEqual(who({ 排便规律: true }).纤维下限, regular);
  assert.strictEqual(who({ 排便规律: true }).排便规律, true);
  // 答不规律：换一档，各餐节点的纤维下限跟着走
  const irregular = who({ 排便规律: false });
  assert.strictEqual(irregular.纤维下限, other);
  assert.strictEqual(irregular.排便规律, false);
  assert.strictEqual(irregular.节点.早餐.纤维下限, other * calc.三餐比.早餐);
  // 旧档案的便秘标记照旧有效；两项都有时，标了的那个优先
  assert.strictEqual(who({ 便秘: true }).纤维下限, other);
  assert.strictEqual(who({ 便秘: false }).纤维下限, regular);
  assert.strictEqual(who({ 便秘: true, 排便规律: true }).纤维下限, other);

  // 走脚本：建档时答「不规律」，账本里的纤维下限就是另一档
  const dir = path.join(root, '档案');
  const profile = [
    'profile', 'set', '--data-dir', dir,
    '--昵称', '课程例', '--性别', '女', '--出生年份', '1990',
    '--身高', '160', '--当前体重', '75', '--腰围', '80',
    '--运动习惯', '有规律运动', '--活动档', '有规律运动', '--目标方向', '减重',
    '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '60', '--期望时间', '示例'
  ];
  ok(profile);
  assert.strictEqual(ok(['ledger', '--data-dir', dir]).能量槽.纤维下限, regular);
  // 档案有两条时以发生时间靠后的那条为准，所以第二次写入把「现在」往后挪几分钟
  ok([...profile, '--排便规律', 'false', '--变更说明', '补充选填'], { BWH_NOW: '2026-12-04T10:05:00+08:00' });
  assert.strictEqual(ok(['ledger', '--data-dir', dir]).能量槽.纤维下限, other);
  assert.strictEqual(ok(['ledger', '--data-dir', dir]).能量槽.排便规律, false);
});

test('未确认完整日不做全天产品推荐；单日上限先到先停；未制定 UL 的项不比较', (root) => {
  const dir = path.join(root, '营养卡');
  ok([
    'profile', 'set', '--data-dir', dir,
    '--昵称', '课程例', '--性别', '女', '--出生年份', '1990',
    '--身高', '160', '--当前体重', '75', '--腰围', '80',
    '--运动习惯', '有规律运动', '--活动档', '有规律运动', '--目标方向', '减重',
    '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '60', '--期望时间', '示例'
  ]);
  fail(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '全天', '--产品建议', '浅蓝:1', '--依据', '还没确认'], 'day_not_complete');
  ok(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '单餐', '--产品建议', '深蓝:1', '--依据', '单餐可以']);
  fail(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '单餐', '--产品建议', '深蓝:3', '--依据', '超上限'], 'daily_cap');
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-03', '--完整', 'true']);
  const day = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']);
  assert.strictEqual(day.全天判断.已做全天判断, true);
  assert.strictEqual(day.能量槽.平衡热量, 2100);
  const ul = ok(['check-ul', '--data-dir', dir, '--日期', '2026-12-03']);
  const skipped = ul.逐项.filter((x) => x.处理 === '不比较').map((x) => x.营养素).sort();
  assert.deepStrictEqual(skipped, ['维生素B1', '维生素B12', '维生素B2', '钾', '镁']);
  assert.ok(ul.补剂说明 && ul.补剂说明.includes('按「无」计算'));
});

test('默认查看页不出现周对比', (root) => {
  const dir = path.join(root, '查看页');
  ok(['init', '--data-dir', dir]);
  ok(['view', '--data-dir', dir]);
  const html = fs.readFileSync(path.join(dir, '查看记录.html'), 'utf8');
  assert.strictEqual(html.includes('周对比'), false, '默认生成的查看页不得出现周对比');
  assert.strictEqual(html.includes('weeks-section'), false);
  assert.ok(html.includes('今天的三条'));
  const m = /<script type="application\/json" id="bwh-data">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m, '查看页应当嵌有 bwh-data');
  const data = JSON.parse(m[1]);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(data, '周对比'), false);
});

t.done();
