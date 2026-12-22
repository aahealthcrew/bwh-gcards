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

// 持久化老快照（从 档案.jsonl 读出、类型为「档案」且没有「活动系数」字段）走历史 25/30 计算
function legacyPerson(sex, height, weight, activity, extra) {
  return person(sex, height, weight, activity, Object.assign({ 类型: '档案' }, extra || {}));
}

test('课程例：女 160 cm、75 kg、有规律运动。极速窄档并入加速（老快照系数 30）', () => {
  const r = targets.computeTargets(legacyPerson('女', 160, 75, '有规律运动'), calc);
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

test('极端例：女 150 cm、63 kg、老快照系数 25。加速窄于 150，并入正常，正常下沿停在 1200', () => {
  const r = targets.computeTargets(legacyPerson('女', 150, 63, '没有规律运动'), calc);
  assert.strictEqual(r.平衡热量, 1575);
  assert.strictEqual(r.是否封顶, false);
  assert.deepStrictEqual([r.档位.体重维持.下沿, r.档位.体重维持.上沿], [1525, 1625]);
  assert.strictEqual(r.档位.加速减重, undefined);
  assert.strictEqual(r.档位.正常减重.下沿, 1200);
  assert.strictEqual(r.档位.正常减重.上沿, 1525);
});

test('极端例：男 175 cm、90 kg、老快照系数 25。正常和加速与分档表一致，极速下沿被宏量底线抬起', () => {
  const r = targets.computeTargets(legacyPerson('男', 175, 90, '没有规律运动'), calc);
  assert.strictEqual(r.平衡热量, 2150);
  assert.deepStrictEqual([r.档位.正常减重.下沿, r.档位.正常减重.上沿], [1720, 2100]);
  assert.deepStrictEqual([r.档位.加速减重.下沿, r.档位.加速减重.上沿], [1500, 1720]);
  assert.ok(r.档位.极速减重);
  assert.strictEqual(r.档位.极速减重.下沿, r.宏量底线);
  assert.strictEqual(r.档位.极速减重.上沿, 1500);
});

test('女 150 cm、45 kg、老快照系数 25：平衡热量是 1125，不是低于下限；减重档宽度不够，不给', () => {
  const r = targets.computeTargets(legacyPerson('女', 150, 45, '没有规律运动'), calc);
  assert.strictEqual(r.平衡热量, 1125);
  assert.ok(r.平衡热量 > r.不健康线);
  assert.strictEqual(r.档位.正常减重, undefined);
  assert.strictEqual(r.档位.加速减重, undefined);
  assert.strictEqual(r.档位.极速减重, undefined);
  assert.ok(r.提示 && r.提示.includes('建议先增加活动'));
});

test('新系数 24/28 下的极端例：75kg 规律 2100 恰好不封；63kg 新 24 极速留 1021.25 下沿；90kg 封 2150；45kg 仍无减重档', () => {
  const course = targets.computeTargets(person('女', 160, 75, '有规律运动'), calc);
  assert.strictEqual(course.系数, 28);
  assert.strictEqual(course.平衡热量, 2100);
  assert.strictEqual(course.是否封顶, false); // 75 × 28 = 2100，等于上端不算超过
  assert.deepStrictEqual([course.档位.正常减重.下沿, course.档位.正常减重.上沿], [1680, 2050]);
  assert.deepStrictEqual([course.档位.加速减重.下沿, course.档位.加速减重.上沿], [1100, 1680]);
  assert.strictEqual(course.档位.极速减重, undefined);

  const f63 = targets.computeTargets(person('女', 150, 63, '没有规律运动'), calc);
  assert.strictEqual(f63.系数, 24);
  assert.strictEqual(f63.平衡热量, 1512);
  assert.deepStrictEqual([f63.档位.体重维持.下沿, f63.档位.体重维持.上沿], [1462, 1562]);
  assert.strictEqual(f63.档位.加速减重, undefined);
  assert.deepStrictEqual([f63.档位.正常减重.下沿, f63.档位.正常减重.上沿], [1200, 1462]);
  assert.deepStrictEqual([f63.档位.极速减重.下沿, f63.档位.极速减重.上沿], [1021.25, 1200]);

  const m90 = targets.computeTargets(person('男', 175, 90, '没有规律运动'), calc);
  assert.strictEqual(m90.平衡热量, 2150); // 90 × 24 = 2160，封顶到 2150
  assert.strictEqual(m90.是否封顶, true);
  assert.deepStrictEqual([m90.档位.正常减重.下沿, m90.档位.正常减重.上沿], [1720, 2100]);
  assert.deepStrictEqual([m90.档位.加速减重.下沿, m90.档位.加速减重.上沿], [1500, 1720]);
  assert.deepStrictEqual([m90.档位.极速减重.下沿, m90.档位.极速减重.上沿], [1212.5, 1500]);

  const f45 = targets.computeTargets(person('女', 150, 45, '没有规律运动'), calc);
  assert.strictEqual(f45.平衡热量, 1080);
  assert.ok(f45.平衡热量 > f45.不健康线);
  assert.strictEqual(f45.档位.正常减重, undefined);
  assert.strictEqual(f45.档位.加速减重, undefined);
  assert.strictEqual(f45.档位.极速减重, undefined);
  assert.ok(f45.提示 && f45.提示.includes('建议先增加活动'));
});

// ---------- 两条专门的验收：课程例子、档位顺序 ----------

const val = (entry) => (entry && Object.prototype.hasOwnProperty.call(entry, '值') ? entry.值 : entry);
const EPS = 1e-6;
const LOSS_BANDS = ['极速减重', '加速减重', '正常减重'];

// 课程例：计算结果和课上的例子逐项一致。
// 例子是课上的那一位：女、身高 1 米 6、75 公斤；现行活动系数 28（75 × 28 = 2100 正好到表 1 上端，各档区间与课程一致）。
// 断言里等号右边的数都是课上原样写的，哪一行写在断言上面。出处：课程讲义（07 讲、09 讲）。
// 课上另有两个数卡片没有照用，这里只对配置、不写课上的数：热量下限（09 讲第 24 行）、
// 膳食纤维（09 讲第 30 行）。
test('课程例子逐项对得上：女 160 cm、75 kg、现行系数 28', (root) => {
  const r = targets.computeTargets(person('女', 160, 75, '有规律运动'), calc);
  // 07 讲第 32 行：理想体重大约是 55 公斤（身高厘米数减 105）；实际体重 75 公斤，超重 20 公斤
  assert.strictEqual(r.理想体重, 55);
  assert.strictEqual(75 - r.理想体重, 20);
  // 07 讲第 30 行：调整体重等于理想体重加上超重部分的四分之一。第 32 行：四分之一就是 5 公斤，调整体重就是 60 公斤
  assert.strictEqual((75 - r.理想体重) / 4, 5);
  assert.strictEqual(r.调整体重, 60);
  // 07 讲第 28 行：肥胖人群按调整体重计算
  assert.strictEqual(r.人群, '肥胖');
  assert.strictEqual(r.计算体重, 60);
  assert.strictEqual(r.系数, 28);
  // 07 讲第 32 行：按每公斤 1.5 到 2.0 克算，每天的蛋白质目标大约是 90 到 120 克
  assert.deepStrictEqual([r.蛋白.下限, r.蛋白.上限], [90, 120]);
  // 07 讲第 34 行：四个摄入点，三餐再加睡前；每个点每公斤调整体重 0.4 到 0.5 克，一个点就是 24 到 30 克
  assert.deepStrictEqual(Object.keys(r.节点), ['早餐', '午餐', '晚餐', '睡前']);
  for (const name of ['早餐', '午餐', '晚餐', '睡前']) {
    assert.deepStrictEqual([r.节点[name].蛋白.下沿, r.节点[name].蛋白.上沿], [24, 30], name);
  }
  // 09 讲第 28 行：一天碳水低于 130 克，通常就算低碳水饮食了
  assert.strictEqual(r.碳水下限, 130);
  // 课上的另外两个数没有照用：热量下线是配置里的不健康线，纤维是配置里没有便秘的那一档
  assert.strictEqual(r.不健康线, calc.不健康线.女);
  assert.strictEqual(r.纤维下限, calc.纤维.无便秘下限);

  // 走脚本：建这份档案以后，账本里的能量槽是同一组数
  const dir = path.join(root, '课程例');
  ok([
    'profile', 'set', '--data-dir', dir, '--昵称', '课程例', '--性别', '女', '--出生年份', '1990',
    '--身高', '160', '--当前体重', '75', '--腰围', '80',
    '--运动习惯', '有规律运动', '--活动档', '有规律运动', '--目标方向', '减重',
    '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '60', '--期望时间', '示例'
  ]);
  const D = '2026-12-03';
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D]).能量槽;
  for (const key of ['人群', '理想体重', '调整体重', '计算体重', '蛋白', '碳水下限', '纤维下限']) assert.deepStrictEqual(slot[key], r[key], key);
  for (const name of ['早餐', '午餐', '晚餐', '睡前']) assert.deepStrictEqual(slot.节点[name].蛋白, r.节点[name].蛋白, name);
  // 「低于 130 克算低碳水」用到全天判断上：129 克提示接近低碳水，130 克不算。全天判断要用户确认记全了以后才做。
  const meal = ok([
    'meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '测试餐',
    '--能量', '600', '--蛋白', '30', '--碳水', '129', '--脂肪', '20', '--膳食纤维', '5',
    '--来源', '文字', '--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明', '--自检-触发第二次', 'false', '--份量状态', '完整'
  ]).记录;
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', D]).全天判断.已做全天判断, false);
  ok(['day', 'complete', '--data-dir', dir, '--日期', D, '--完整', 'true']);
  const verdict = ok(['ledger', '--data-dir', dir, '--日期', D]).全天判断;
  assert.strictEqual(verdict.已做全天判断, true);
  assert.strictEqual(verdict.碳水, '提示接近低碳水');
  ok(['correct', '--data-dir', dir, '--id', meal.id, '--碳水', '130']);
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', D]).全天判断.碳水, '在槽里');
});

// 档位顺序在极端例子里都正确。极端例子是能量分档验算里的五个人（都是肥胖人群），
// 加上「没有减重空间」那一位（女 150 cm、45 kg）。验算的结论是「各档顺序在所有例子里都正确」，这里把它锁成测试。
// 「顺序正确」按 orderProblems 验，每一条都是既定的规则，这里不另立规矩。
function orderProblems(r) {
  const bands = r.档位;
  const problems = [];
  const maintain = val(calc.维持带);
  const top = r.平衡热量 - maintain;
  // 体重维持是平衡热量上下各一个维持带；体重增加是一个点，在体重维持上面
  if (Math.abs(bands.体重维持.下沿 - top) > EPS || Math.abs(bands.体重维持.上沿 - (r.平衡热量 + maintain)) > EPS) problems.push('体重维持不是平衡热量上下各一个维持带');
  if (!(bands.体重增加.下沿 === bands.体重增加.上沿 && bands.体重增加.下沿 > bands.体重维持.上沿)) problems.push('体重增加不在体重维持上面');
  // 减重档从极速、加速、正常到体重维持，从低到高排好，相邻两档首尾相接（不重叠、不留空档）
  const present = LOSS_BANDS.filter((name) => bands[name]);
  for (let i = 0; i < present.length - 1; i++) {
    const low = bands[present[i]];
    const high = bands[present[i + 1]];
    if (low.上沿 > high.下沿 + EPS) problems.push(present[i] + '压过' + present[i + 1]);
    else if (Math.abs(low.上沿 - high.下沿) > EPS) problems.push(present[i] + '和' + present[i + 1] + '之间有空档');
  }
  if (present.length) {
    const last = bands[present[present.length - 1]].上沿;
    const name = present[present.length - 1];
    if (last > top + EPS) problems.push(name + '压过体重维持');
    else if (Math.abs(last - top) > EPS) problems.push(name + '和体重维持之间有空档');
  }
  for (const name of present) {
    const b = bands[name];
    // 底线：不健康线、最大缺口、宏量底线（既定的保护规则）
    if (b.下沿 < r.不健康线 - EPS) problems.push(name + '的下沿低于不健康线');
    if (b.下沿 < r.平衡热量 - val(calc.最大缺口) - EPS) problems.push(name + '的下沿低于最大缺口');
    if (b.下沿 < r.宏量底线 - EPS) problems.push(name + '的下沿低于宏量底线');
    if (b.宽度 <= 0) problems.push(name + '的宽度不是正数');
    // 窄于最小档宽的并进上一档；最上面那一档没处并，留着的要在「合并」里说明
    if (b.宽度 < val(calc.最小档宽) - EPS && !r.合并.some((s) => s.startsWith(name + '窄于最小档宽'))) problems.push(name + '窄于最小档宽，没并进去也没说明');
  }
  // 有减重档时默认选的档要选得到；一个减重档都没有时，一定给了「减重空间很小」的提示
  if (present.length && !r.所选) problems.push('有减重档却选不出');
  if (present.length && r.没有减重空间) problems.push('有减重档却说没有减重空间');
  if (!present.length && !(r.没有减重空间 && r.提示)) problems.push('没有减重档却不提示');
  return problems;
}

// 这个人的档位什么样，用在断言的失败信息里
function bandText(r) {
  const text = ['极速减重', '加速减重', '正常减重', '体重维持'].filter((name) => r.档位[name]);
  return text.map((name) => `${name} ${r.档位[name].下沿}~${r.档位[name].上沿}`).join('；') + `；合并：${r.合并.join('、') || '无'}；选到 ${r.所选档实际}`;
}

test('档位顺序：各极端例子（个头体重的上下极、含课程例），从极速减重到体重维持排好、首尾相接、不越过底线', () => {
  const examples = [
    ['女', 150, 63, '没有规律运动'],   // 验算例：BMI 28.0、系数 25
    ['女', 160, 75, '有规律运动'],    // 课程例：系数 30
    ['女', 175, 150, '有规律运动'],
    ['男', 175, 90, '没有规律运动'],
    ['男', 190, 180, '有规律运动'],
    ['女', 150, 45, '没有规律运动']    // 没有减重空间的那一位
  ];
  for (const [sex, height, weight, activity] of examples) {
    for (const legacy of [false, true]) {
      const r = targets.computeTargets(legacy ? legacyPerson(sex, height, weight, activity) : person(sex, height, weight, activity), calc);
      const who = `${sex} ${height} cm、${weight} kg、${activity}（${legacy ? '老快照' : '现行'}）`;
      assert.deepStrictEqual(orderProblems(r), [], who);
      // 各餐节点的能量是所选档乘三餐比；睡前不单列能量
      if (r.所选) {
        for (const meal of ['早餐', '午餐', '晚餐']) {
          const ratio = calc.三餐比[meal];
          assert.deepStrictEqual(r.节点[meal].能量, { 下沿: r.所选.下沿 * ratio, 上沿: r.所选.上沿 * ratio }, who + ' ' + meal);
        }
        assert.strictEqual(r.节点.睡前.能量, null, who);
      }
    }
  }
});

// 三处已知的边界。既定的处理：不动档位的公式，默认选不出档时
// 回退到「体重维持」并给一句「默认档说明」。档形的三处边界照旧存在，开关保持 true——命中它们的人档位仍允许乱序，
// 别的人一律不许。哪一天公式改了，把对应的一项改成 false，那一处就变成「不许乱序」。
const KNOWN_GAPS = {
  超重正常减重倒挂: true,
  肥胖加速减重倒挂: true,
  下沿低于不健康线: true
};

// 这个人命中的是哪几处已知原因。三处都是分支公式在边界上的空隙（超重、肥胖两段）：
//   超重正常减重倒挂：超重那一段，正常减重的下沿是「调整体重 × 系数」（不高于平衡热量）。个头高、体重刚过线的人，这个数不低于
//     「平衡热量 − 维持带」，正常减重没有宽度，被底线检查取消；加速减重的上沿压过体重维持。默认选的正常减重选不到——
//     这一半由「回退体重维持」兜住，档形那一半仍是已知边界，开关保持 true。
//   肥胖加速减重倒挂：肥胖那一段，加速减重的下沿是「平衡热量 − 最大缺口」和「限能量上端」里较高的那个。个头矮的人它高于上沿
//     （平衡热量 × 肥胖摄入比例），加速减重被取消；极速减重的上沿压过正常减重的下沿。
//   下沿低于不健康线：超重、肥胖两段算下沿时没有拿不健康线当底线，另外两道底线（最大缺口、宏量底线）也没把它托上来。
// 没有减重空间的人（平衡热量 − 维持带不高于不健康线）减重档全不给、给提示，是对的，不算命中。
function knownGaps(r, sex) {
  const hits = [];
  const maintain = val(calc.维持带);
  if (r.人群 === '正常或偏低' || r.平衡热量 - maintain <= r.不健康线) return hits;
  const overweightLow = Math.min(r.调整体重 * r.系数, r.平衡热量);
  if (r.人群 === '超重' && overweightLow >= r.平衡热量 - maintain - EPS) hits.push('超重正常减重倒挂');
  const fastLow = Math.max(r.平衡热量 - val(calc.最大缺口), calc.限能量上端[sex]);
  const eighty = r.平衡热量 * val(calc.肥胖摄入比例);
  if (r.人群 === '肥胖' && fastLow > eighty + EPS) hits.push('肥胖加速减重倒挂');
  const low = Math.max(r.人群 === '肥胖' ? eighty : overweightLow, r.平衡热量 - val(calc.最大缺口), r.宏量底线);
  if (low < r.不健康线 - EPS) hits.push('下沿低于不健康线');
  return hits;
}

test('档位顺序：全网格扫描（身高 140 到 200 cm、BMI 18 到 52、男女、两档活动量），乱序只出在上面三处已知的边界上', () => {
  const keys = Object.keys(KNOWN_GAPS);
  let people = 0;
  let excused = 0;
  const seen = {};
  for (const legacy of [false, true]) {
    for (const sex of ['女', '男']) {
      for (const activity of ['没有规律运动', '有规律运动']) {
        for (let height = 140; height <= 200; height++) {
          for (let bmi = 18; bmi <= 52; bmi += 0.25) {
            const weight = Math.round(bmi * Math.pow(height / 100, 2) * 100) / 100;
            const p = { 性别: sex, 身高: height, 当前体重: weight, 活动档: activity, 目标方向: '减重' };
            if (legacy) p.类型 = '档案';
            const r = targets.computeTargets(p, calc);
            people += 1;
            const who = `${sex} ${height} cm、${weight} kg、${activity}（${legacy ? '老快照' : '现行'}）：${bandText(r)}`;
            const problems = orderProblems(r);
            const hits = knownGaps(r, sex);
            for (const k of hits) seen[k] = true;
            if (problems.length) {
              // 乱了一定要说得出是哪一处已知原因
              assert.ok(hits.length, '这个人的档位乱了，但不属于已知的三处：' + who + '；' + problems.join('、'));
              // 这一处已经处理过（开关是 false）的，不许再乱
              assert.ok(hits.some((k) => KNOWN_GAPS[k]), '这一处已经处理过，档位还乱：' + who + '；' + problems.join('、'));
              excused += 1;
            }
            // 命中了已知的一处，档位却齐了：这一处可能已经修好，把开关改成 false
            if (hits.length) assert.ok(problems.length, '命中了已知的一处，档位却是齐的：' + who);
          }
        }
      }
    }
  }
  assert.strictEqual(people, 2 * 2 * 2 * 61 * 137);
  // 三处都真的扫到了；被放行的只是一小部分人（现在不到一成），放行的范围不许悄悄变大
  assert.deepStrictEqual(Object.keys(seen).sort(), [...keys].sort());
  assert.ok(excused > 0);
  assert.ok(excused * 10 < people, `被放行的有 ${excused} 人，超过全网格的一成`);

  // 三处各拿一个人，看用户实际会碰到的样子（扫描里挑出来的三个人，只比大小，不写数）
  if (KNOWN_GAPS.超重正常减重倒挂) {
    const tall = targets.computeTargets(person('女', 175, 75, '没有规律运动'), calc);
    assert.strictEqual(tall.人群, '超重');
    assert.strictEqual(tall.档位.正常减重, undefined);
    // 默认选的正常减重不存在：回退到「体重维持」，带一句「默认档说明」
    assert.strictEqual(tall.所选档实际, '体重维持');
    assert.strictEqual(tall.所选, tall.档位.体重维持);
    assert.ok(tall.默认档说明 && tall.默认档说明.includes('体重维持'));
    // 全天判断做真的判断，不再停在「暂未覆盖」
    const none = targets.accumulateIntake([], [], calc, {});
    const vd = targets.dayVerdict(tall, none, true, calc, {});
    assert.strictEqual(vd.已做全天判断, true);
    assert.strictEqual(vd.能量, '没满');
    // 自己选「加速减重」选得到，但它的上沿压过体重维持；自己选的档不回退
    const picked = targets.computeTargets(person('女', 175, 75, '没有规律运动', { 所选档: '加速减重' }), calc);
    assert.strictEqual(picked.所选档实际, '加速减重');
    assert.strictEqual(picked.默认档说明, null);
    assert.ok(picked.所选.上沿 > picked.档位.体重维持.下沿);
  }
  if (KNOWN_GAPS.肥胖加速减重倒挂) {
    const short = targets.computeTargets(person('男', 160, 72, '没有规律运动'), calc);
    assert.strictEqual(short.人群, '肥胖');
    assert.strictEqual(short.档位.加速减重, undefined);
    assert.ok(short.档位.极速减重.上沿 > short.档位.正常减重.下沿);
  }
  if (KNOWN_GAPS.下沿低于不健康线) {
    const low = targets.computeTargets(person('男', 150, 56, '没有规律运动'), calc);
    assert.strictEqual(low.人群, '超重');
    assert.ok(low.档位.正常减重.下沿 < low.不健康线);
  }
});

// 默认档放不下时的回退：默认的正常减重选不到时按「体重维持」算，
// 「默认档说明」带着要说明的那一句；减重空间很小的换「先增加活动」那一句；用户自己选的档不回退，全天判断给一句人话。
test('默认档放不下：回退到体重维持并带说明；用户自己选的档不回退', () => {
  // 边界 1（超重、个头高）：正常减重放不下，说明里指路「加速减重」
  const tall = targets.computeTargets(person('女', 175, 75, '没有规律运动'), calc);
  assert.strictEqual(tall.所选档, '正常减重');
  assert.strictEqual(tall.所选档来源, '默认');
  assert.strictEqual(tall.所选档实际, '体重维持');
  assert.ok(tall.默认档说明.startsWith('「正常减重」这一档'));
  assert.ok(tall.默认档说明.includes('加速减重'));
  // 没有减重空间的（女 150 cm、45 kg）：减重档全没有，说明换成「先增加活动」，提示照旧
  const noRoom = targets.computeTargets(person('女', 150, 45, '没有规律运动'), calc);
  assert.strictEqual(noRoom.没有减重空间, true);
  assert.strictEqual(noRoom.所选档实际, '体重维持');
  assert.ok(noRoom.默认档说明.startsWith('先按「体重维持」算'));
  assert.ok(noRoom.默认档说明.includes('先增加活动'));
  assert.strictEqual(noRoom.提示, '按你现在的活动量，减重空间很小，建议先增加活动');
  assert.strictEqual(noRoom.默认档说明, '先按「体重维持」算：按你现在的活动量，减重空间很小，建议先增加活动。');
  // 用户自己选的档放不下时不回退；全天判断只说这一句，不再出现「暂未覆盖」
  const stuck = targets.computeTargets(person('女', 150, 45, '没有规律运动', { 所选档: '正常减重' }), calc);
  assert.strictEqual(stuck.所选档, '正常减重');
  assert.strictEqual(stuck.所选档实际, null);
  assert.strictEqual(stuck.所选, null);
  assert.strictEqual(stuck.默认档说明, null);
  const v = targets.dayVerdict(stuck, targets.accumulateIntake([], [], calc, {}), true, calc, {});
  assert.strictEqual(v.已做全天判断, false);
  assert.strictEqual(v.说明, '你选的那一档（正常减重）在现在的情况下放不下，重新选一档就能算，跟我说一声就行。');
  // 不缺档的人没有回退句
  const normal = targets.computeTargets(person('女', 160, 75, '有规律运动'), calc);
  assert.strictEqual(normal.所选档实际, '正常减重');
  assert.strictEqual(normal.默认档说明, null);
});

test('缺活动档或性别不是男/女：暂未覆盖，提示是句人话，不从运动习惯猜', () => {
  const noActivity = targets.computeTargets({ 性别: '女', 身高: 160, 当前体重: 75, 运动习惯: '每周跑三次', 目标方向: '减重' }, calc);
  assert.strictEqual(noActivity.可用, false);
  assert.ok(noActivity.暂未覆盖.includes('活动档'));
  // 提示把缺哪一项、怎么补、别的功能不受影响说成一句人话
  assert.strictEqual(noActivity.提示, '能量槽还算不出来：活动档还没有设定。补上这几项就能算（拍身份卡补建档，或者在对话里告诉我）；已经记的饮食和打卡不受影响。');
  const otherSex = targets.computeTargets(person('其他', 160, 75, '有规律运动'), calc);
  assert.strictEqual(otherSex.可用, false);
  assert.ok(otherSex.暂未覆盖.includes('性别'));
  // 全天判断也用提示那句，不再出现内部参数名
  const v = targets.dayVerdict(otherSex, targets.accumulateIntake([], [], calc, {}), true, calc, {});
  assert.strictEqual(v.已做全天判断, false);
  assert.strictEqual(v.说明, otherSex.提示);
});

// 建档时问一句「最近排便规律吗？」，只用于膳食纤维提醒。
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

test('未确认完整日不收全天产品建议；每款一天最多提一次；未制定 UL 的项不比较', (root) => {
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
  fail(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '单餐', '--产品建议', '深蓝:3', '--依据', '份数一次到位也超推荐量'], 'daily_recommended');
  fail(['suggest', 'add', '--data-dir', dir, '--归属日期', '2026-12-03', '--范围', '单餐', '--产品建议', '深蓝:1', '--依据', '提过一次就不再提'], 'already_mentioned');
  ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-03', '--完整', 'true']);
  const day = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03']);
  assert.strictEqual(day.全天判断.已做全天判断, true);
  assert.strictEqual(day.能量槽.平衡热量, 2100);
  const ul = ok(['check-ul', '--data-dir', dir, '--日期', '2026-12-03']);
  const skipped = ul.逐项.filter((x) => x.处理 === '不比较').map((x) => x.营养素).sort();
  assert.deepStrictEqual(skipped, ['维生素B1', '维生素B12', '维生素B2', '钾', '镁']);
  assert.ok(ul.补剂说明 && ul.补剂说明.includes('按「无」计算'));
});

test('默认健康面板不出现周对比', (root) => {
  const dir = path.join(root, '健康面板');
  ok(['init', '--data-dir', dir]);
  ok(['view', '--data-dir', dir]);
  const page = h.viewFiles(dir);
  assert.strictEqual(page.html.includes('周对比'), false, '默认生成的健康面板不得出现周对比');
  assert.strictEqual(page.html.includes('weeks-section'), false);
  assert.strictEqual(page.js.includes('周对比'), false, '数据文件里也没有周对比');
  assert.ok(page.html.includes('这一天的三条'), '三条块在（叫「这一天的三条」，画法与今天页同款）');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(page.data, '周对比'), false);
});

// ---------- 活动系数 24 / 28（定义 5.2.2） ----------

test('活动系数 24/28：新快照四人表平衡热量、老快照无活动系数字段按 25/30 与历史封顶表', () => {
  const rows = [
    ['女', 160, 70, 1680, 1960, 1700, 2100],
    ['女', 160, 55, 1320, 1540, 1375, 1650],
    ['男', 175, 85, 2040, 2380, 2125, 2550],
    ['女', 160, 80, 1700, 2100, 1700, 2100] // 两档都封顶：不变
  ];
  for (const [sex, height, weight, e24, e28, e25, e30] of rows) {
    const who = `${sex} ${height} cm、${weight} kg`;
    assert.strictEqual(targets.computeTargets(person(sex, height, weight, '没有规律运动', { 活动系数: 24 }), calc).平衡热量, e24, who + ' 新 24');
    assert.strictEqual(targets.computeTargets(person(sex, height, weight, '有规律运动', { 活动系数: 28 }), calc).平衡热量, e28, who + ' 新 28');
    // 老快照不带「活动系数」字段（从 档案.jsonl 读出，类型为「档案」）：哪怕 config 的活动系数已是 24/28，也按历史 25/30 算
    assert.strictEqual(targets.computeTargets(legacyPerson(sex, height, weight, '没有规律运动'), calc).平衡热量, e25, who + ' 老 25');
    assert.strictEqual(targets.computeTargets(legacyPerson(sex, height, weight, '有规律运动'), calc).平衡热量, e30, who + ' 老 30');
    assert.strictEqual(targets.computeTargets(legacyPerson(sex, height, weight, '没有规律运动'), calc).系数, 25, who + ' 老快照系数取 25');
  }
  assert.strictEqual(calc.不健康线.女, 1000, '不健康下限女 1000 不变');
  assert.strictEqual(calc.不健康线.男, 1200, '不健康下限男 1200 不变');
});

test('活动系数 24/28：BMI 24 以下无规律运动能选减重档的最低体重边界（女 50、男 58.34）', () => {
  const p24 = (sex, height, weight) => person(sex, height, weight, '没有规律运动', { 活动系数: 24 });
  const f49 = targets.computeTargets(p24('女', 160, 49.99), calc);
  const f50 = targets.computeTargets(p24('女', 160, 50), calc);
  for (const r of [f49, f50]) assert.ok(r.BMI < 24, '测试前提 BMI < 24');
  assert.strictEqual(f49.没有减重空间, true);
  assert.strictEqual(f49.档位.正常减重, undefined);
  assert.ok(f50.没有减重空间 === false && f50.所选, '女 50 kg 起可选减重档：' + JSON.stringify(f50.档位));

  const m5833 = targets.computeTargets(p24('男', 175, 58.33), calc);
  const m5834 = targets.computeTargets(p24('男', 175, 58.34), calc);
  for (const r of [m5833, m5834]) assert.ok(r.BMI < 24, '测试前提 BMI < 24');
  assert.strictEqual(m5833.没有减重空间, true);
  assert.strictEqual(m5833.档位.正常减重, undefined);
  assert.ok(m5834.没有减重空间 === false && m5834.所选, '男 58.34 kg 起可选减重档：' + JSON.stringify(m5834.档位));
});

test('活动系数 24/28：新写档案快照锁定活动系数与活动档来源，显式改活动档不继承旧系数', (root) => {
  const dir = path.join(root, '锁定');
  const base = [
    'profile', 'set', '--data-dir', dir, '--昵称', '系数锁定', '--性别', '女', '--出生年份', '1994',
    '--身高', '160', '--当前体重', '70', '--运动习惯', '没有规律运动', '--目标方向', '维持', '--目标体重', '65', '--期望时间', '示例', '--排便规律', 'true'
  ];
  const r1 = ok([...base, '--活动档', '没有规律运动'], { BWH_NOW: '2026-12-03T10:00:00+08:00' });
  assert.strictEqual(r1.记录.活动系数, 24);
  assert.strictEqual(r1.记录.活动档来源, '建档自选');
  // 改目标体重不传 --活动档：继承 24 与建档自选，且不再带系数升级句
  const r2 = ok(['profile', 'set', '--data-dir', dir, '--目标体重', '64', '--变更说明', '改目标体重'], { BWH_NOW: '2026-12-03T11:00:00+08:00' });
  assert.strictEqual(r2.记录.活动系数, 24);
  assert.strictEqual(r2.记录.活动档来源, '建档自选');
  assert.strictEqual(r2.升级提示, undefined);
  // 显式改 --活动档：系数改成 28、来源改成用户自选
  const r3 = ok(['profile', 'set', '--data-dir', dir, '--活动档', '有规律运动', '--运动习惯', '每周 150 分钟'], { BWH_NOW: '2026-12-04T10:00:00+08:00' });
  assert.strictEqual(r3.记录.活动系数, 28);
  assert.strictEqual(r3.记录.活动档来源, '用户自选');
  assert.strictEqual(r3.升级提示, undefined);
});

test('活动系数 24/28：老用户升级当天首次写入迁移并给一次逐字说明句，历史账本不改、只读不写快照', (root) => {
  // 另建一个普通目录用 bw 正常生成 12-03 的档案与一餐，再把原始记录拷进「老用户」目录并抹掉锁定字段，
  // 这样 12-03 的数据不经过迁移写入，真实还原 0.3.16 存量数据目录。
  const src = path.join(root, '升级前源');
  ok([
    'profile', 'set', '--data-dir', src, '--昵称', '老用户甲', '--性别', '女', '--出生年份', '1994',
    '--身高', '160', '--当前体重', '70', '--运动习惯', '没有规律运动', '--活动档', '没有规律运动',
    '--目标方向', '维持', '--目标体重', '65', '--期望时间', '示例', '--排便规律', 'true'
  ], { BWH_NOW: '2026-12-03T10:00:00+08:00' });
  ok([
    'meal', 'add', '--data-dir', src, '--餐次', '午餐', '--识别', '测试午餐',
    '--能量', '600', '--蛋白', '30', '--碳水', '60', '--脂肪', '20', '--膳食纤维', '6',
    '--来源', '文字', '--发生时间', '2026-12-03T12:00:00+08:00', '--时间来源', '用户说明', '--自检-触发第二次', 'false', '--份量状态', '完整'
  ], { BWH_NOW: '2026-12-03T12:05:00+08:00' });

  const dir = path.join(root, '老用户');
  ok(['user', 'new', '--data-dir', dir, '--昵称', '测试人'], { BWH_NOW: '2026-12-03T09:00:00+08:00' });
  const srcData = path.join(h.ud(src), 'data');
  const dstData = path.join(h.ud(dir), 'data');
  fs.mkdirSync(dstData, { recursive: true });
  for (const f of fs.readdirSync(srcData)) {
    if (!f.endsWith('.jsonl')) continue;
    let raw = fs.readFileSync(path.join(srcData, f), 'utf8');
    if (f === '档案.jsonl') {
      raw = raw.trim().split('\n').filter(Boolean).map((l) => {
        const r = JSON.parse(l);
        delete r.活动系数;
        delete r.活动档来源;
        return JSON.stringify(r);
      }).join('\n') + '\n';
    }
    fs.writeFileSync(path.join(dstData, f), raw, 'utf8');
  }
  const profFile = path.join(dstData, '档案.jsonl');
  const readProfLines = () => fs.readFileSync(profFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const legacyLines = readProfLines().map((r) => JSON.stringify(r));
  const histBefore = ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03'], { BWH_NOW: '2026-12-04T09:00:00+08:00' }).能量槽;
  assert.strictEqual(histBefore.平衡热量, 1700, '老快照当天按 25 且封顶 1700');

  // 只读命令：不写迁移快照、不返回升级提示
  const beforeCount = readProfLines().length;
  const view = ok(['profile', 'get', '--data-dir', dir], { BWH_NOW: '2026-12-04T09:30:00+08:00' });
  assert.strictEqual(view.升级提示, undefined);
  assert.strictEqual(readProfLines().length, beforeCount, '只读查看不改 data/档案.jsonl');

  // 升级后第一次写命令：迁移 + 逐字说明句（默认精简模式下也要保住升级提示）
  const w1 = h.runBw(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-04', '--完整', 'true'], { BWH_NOW: '2026-12-04T10:00:00+08:00' }, true);
  assert.strictEqual(w1.status, 0, w1.stdout);
  const sentence = '每日目标的算法更新了，你的每日能量从约 1650～1750 千卡调到约 1630～1730 千卡。';
  assert.strictEqual(w1.json.data.升级提示, sentence, '第一次写命令返回逐字升级句');

  const profAfter = readProfLines();
  assert.strictEqual(profAfter.length, beforeCount + 1, '迁移只追加一条档案快照');
  const mig = profAfter[profAfter.length - 1];
  const schemaJson = JSON.parse(h.readSkill('config/schema.json'));
  const schemaLib = require(path.join(SKILL_DIR, 'scripts', 'lib', 'schema'));
  assert.deepStrictEqual(schemaLib.validateRecord(schemaJson, '档案', mig), [], '迁移快照过 schema 校验');
  assert.strictEqual(mig.活动系数, 24);
  assert.strictEqual(mig.触发, '系数更新');
  assert.ok(schemaLib.validateRecord(schemaJson, '档案', JSON.parse(legacyLines[0])), '老格式快照本身仍合法');

  // 历史日期账本仍是 1700；迁移当天起用新系数 1680
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-03'], { BWH_NOW: '2026-12-04T10:05:00+08:00' }).能量槽.平衡热量, 1700, '历史日期账本不改');
  assert.strictEqual(ok(['ledger', '--data-dir', dir, '--日期', '2026-12-04'], { BWH_NOW: '2026-12-04T10:06:00+08:00' }).能量槽.平衡热量, 1680, '迁移当天起用 24');

  // 第二次写命令不再带升级句
  const w2 = ok(['day', 'complete', '--data-dir', dir, '--日期', '2026-12-05', '--完整', 'true'], { BWH_NOW: '2026-12-05T10:00:00+08:00' });
  assert.strictEqual(w2.升级提示, undefined, '第二次写命令不再带升级句');
});

t.done();
