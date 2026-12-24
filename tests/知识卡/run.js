#!/usr/bin/env node
'use strict';
// 知识卡（0.3.18）测试：库与配置校验、四层排序与候选、待讲信号五个标签、时期、
// show/重复 show/撤销、主题请求、面板说明句、派生重建一致、发布包完整性。
// 运行：node tests/知识卡/run.js
// 数值说明：测试人物身高体重都是假数，没有健康含义。

const h = require('../helpers');
const { assert, fs, path, ok, SKILL_DIR, runBw, suite, profileBaseArgs, ud, rmStable } = h;
const knowledge = require(path.join(SKILL_DIR, 'scripts', 'lib', 'knowledge'));
const t = suite('BlueWeight 知识卡');
const test = t.test;

const NOW = '2026-12-14T09:00:00+08:00'; // 2026-12-14 周一
const KB = knowledge.loadBase(SKILL_DIR);
const SEL = knowledge.loadSelection(SKILL_DIR);

// 造一位档案齐全的减重用户（假数）；opts 可覆盖 方向/出生年份/目标体重/建档时刻
function setup(dir, opts) {
  const o = opts || {};
  const args = [
    'profile', 'set', '--data-dir', dir,
    '--昵称', '测试甲', '--性别', o.性别 || '女', '--出生年份', String(o.出生年份 || 1990),
    '--身高', '160', '--当前体重', '70', '--腰围', '4',
    '--运动习惯', o.运动习惯 || '没有', '--活动档', o.活动档 || '没有规律运动',
    '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false',
    '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', o.目标体重 || '65', '--目标方向', o.方向 || '减重',
    '--期望时间', '示例周期'
  ];
  ok(args, { BWH_NOW: o.建档时刻 || NOW });
  return ok(['profile', 'get', '--data-dir', dir], { BWH_NOW: o.建档时刻 || NOW }).档案;
}

// 精简版建档参数（profileBaseArgs 的默认项对知识卡用例够用，方向显式给）
function profileArgs(dir, extra) {
  return [
    'profile', 'set', '--data-dir', dir,
    '--昵称', '测试甲', '--性别', '女', '--出生年份', '1990',
    '--身高', '160', '--当前体重', '70', '--腰围', '4',
    '--运动习惯', '没有', '--活动档', '没有规律运动',
    '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false',
    '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '65', '--目标方向', extra && extra.方向 ? extra.方向 : '减重',
    '--期望时间', '示例周期'
  ];
}

function candidates(dir, now, extra) {
  return ok(['know', 'candidates', '--data-dir', dir].concat(extra || []), { BWH_NOW: now });
}

function show(dir, id, now, extra) {
  return ok(['know', 'show', '--data-dir', dir, '--id', id].concat(extra || []), { BWH_NOW: now });
}

function knowLines(dir) {
  const f = path.join(ud(dir), 'data', '知识.jsonl');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

// ---------- 库与配置（B2） ----------

test('库：正好 95 条、编号连续、全是通用库、全审核通过；每条一段内容一个出处、不超长、不带内部编号', () => {
  assert.strictEqual(KB.list.length, 95);
  KB.list.forEach((e, i) => assert.strictEqual(e.id, 'KP-G-' + String(i + 1).padStart(3, '0'), '第 ' + (i + 1) + ' 条编号应连续'));
  assert.strictEqual(new Set(KB.list.map((e) => e.标题)).size, 95, '标题不重复');
  for (const e of KB.list) {
    assert.strictEqual(e.库, '通用');
    assert.ok(e.审核状态.startsWith('审核通过'), e.id + ' 应审核通过');
    assert.ok(e.标题.length <= 15 && e.内容.length <= 70 && e.出处.length <= 28, e.id + ' 超长');
    assert.ok(!/KP-|\n/.test(e.标题 + e.内容 + e.出处), e.id + ' 不带内部编号、不换行');
    assert.ok(e.依据.length >= 1 && e.依据.every((s) => s.原文 && s.出处), e.id + ' 依据齐全');
    for (const p of e.前置) assert.strictEqual(KB.byId.get(p).前置.length, 0, e.id + ' 前置最多一层');
  }
  // 定稿抽查：热量缺口按指南（负责人 2026-12-24）、每餐先吃蛋白质按课程第 7 讲
  assert.ok(KB.byId.get('KP-G-002').内容.includes('每天减少 500 到 1000 千卡'));
  assert.ok(KB.byId.get('KP-G-002').出处.includes('体重管理指导原则'));
  assert.strictEqual(KB.byId.get('KP-G-019').内容, '每餐先吃蛋白质，再吃主食和蔬菜，有助于增加饱腹感。');
  // 面板说明句只留口径不同的那一条
  assert.deepStrictEqual(KB.list.filter((e) => e.面板说明).map((e) => e.id), ['KP-G-038']);
  // 首讲都没有前置：信号来了直接讲到
  for (const tag of Object.keys(SEL.首讲)) {
    const e = KB.byId.get(SEL.首讲[tag]);
    assert.strictEqual(e.前置.length, 0, tag + ' 首讲没有前置');
    assert.ok(e.触发标签.includes(tag), tag + ' 首讲带这个标签');
  }
});

test('库校验：缺字段、前置不存在、依据无出处、超长、带内部编号、适用条件不对、时期格不对、未审核——一律报错', () => {
  const clone = (e) => JSON.parse(JSON.stringify(e));
  const base = KB.byId.get('KP-G-001');
  const cases = [
    ['缺字段', (e) => { delete e.适用条件; }],
    ['前置不存在', (e) => { e.前置 = ['KP-G-999']; }],
    ['依据无出处', (e) => { delete e.依据[0].出处; }],
    ['没有出处', (e) => { delete e.出处; }],
    ['内容超长', (e) => { e.内容 = '字'.repeat(71); }],
    ['带内部编号', (e) => { e.内容 = '见 KP-G-010'; }],
    ['适用条件不对', (e) => { e.适用条件 = '所有人'; }],
    ['时期格缺', (e) => { delete e.适用时期.平台; }],
    ['时期格值不对', (e) => { e.适用时期.准备 = '选学'; }],
    ['未审核', (e) => { e.审核状态 = '草稿'; }],
    ['主题不对', (e) => { e.主题 = '睡眠'; }]
  ];
  for (const [name, mutate] of cases) {
    const bad = { 说明: 'x', 课程显示名: 'x', 课程原名: 'x', 主题顺序: knowledge.TOPICS, 条目: (() => { const e = clone(base); mutate(e); return e; })() };
    const errors = knowledge.validateBase(bad);
    assert.ok(errors.length > 0, name + ' 应被校验拦下');
  }
  // 合法的不报错
  assert.deepStrictEqual(knowledge.validateBase({ 说明: 'x', 课程显示名: 'x', 课程原名: 'x', 主题顺序: knowledge.TOPICS, 条目: [clone(base)] }), []);
});

test('选题配置：起步包 8 条、五个首讲齐全；GLP-1 库与未审核条目进不了候选（校验拦截）', () => {
  assert.strictEqual(SEL.起步包.length, 8);
  assert.strictEqual(SEL.首讲['首次记体重'], 'KP-G-028');
  assert.strictEqual(SEL.首讲['开始运动记录'], 'KP-G-035');
  assert.strictEqual(SEL.首讲['力量测试下降'], 'KP-G-037');
  assert.strictEqual(SEL.首讲['记录中断后回来'], 'KP-G-045');
  assert.strictEqual(SEL.首讲['体重连续 3 周不降'], 'KP-G-031');
  assert.strictEqual(SEL.信号有效天数, 14);
  assert.strictEqual(SEL.记录中断天数, 7);
  // GLP-1 库：当前库内没有 GLP-1 条目；候选层再挡一道（buildRanking 只认 通用）——这里校验加载层不会放进非通用条目
  for (const e of KB.list) assert.notStrictEqual(e.库, 'GLP-1');
});

// ---------- 候选与起步（B4 / B9.1 / B9.10 / B9.16） ----------

test('新建档减重用户：准备期；候选从起步包开始且两次调用完全一致；近况摘要没有千卡克数体重数与活动系数', (root) => {
  const dir = path.join(root, 'K1');
  setup(dir);
  const c1 = candidates(dir, NOW);
  const c2 = candidates(dir, NOW);
  assert.deepStrictEqual(c1, c2, '同样的档案和记录，候选必须完全一样（B9.1）');
  assert.strictEqual(c1.候选[0].知识点, 'KP-G-001');
  assert.strictEqual(c1.候选[0].层, '起步');
  assert.strictEqual(c1.近况.时期, '准备');
  // 逐字（B9.16）：千卡/克数/体重数字/成绩数字/产品份数都不出现；活动系数不对用户说（B9.17 后半）
  const text = JSON.stringify(c1.近况);
  assert.ok(!/千卡|大卡|kcal/i.test(text), '近况不含能量数');
  assert.ok(!/公斤|kg/i.test(text), '近况不含体重数字');
  assert.ok(!/次|下/.test(JSON.stringify(c1.近况.力量测试方向)) , '力量测试只给方向不给成绩');
  assert.ok(!/活动系数|24|28/.test(text), '活动系数与系数值不出现');
});

test('起步包顺序：新用户连讲四次依次是 001、018、008、013（B9.10 的前几次）', (root) => {
  const dir = path.join(root, 'K2');
  setup(dir);
  const seq = [];
  let now = NOW;
  for (let i = 0; i < 4; i++) {
    const c = candidates(dir, now);
    seq.push(c.候选[0].知识点);
    show(dir, c.候选[0].知识点, now);
  }
  assert.deepStrictEqual(seq, ['KP-G-001', 'KP-G-018', 'KP-G-008', 'KP-G-013']);
});

// ---------- show / 重复 / 撤销（B5 / B9.3） ----------

test('show 写入已学；重复 show 不重复记；撤销最近一条（复习记录不算已学）；撤销后能重学', (root) => {
  const dir = path.join(root, 'K3');
  setup(dir);
  show(dir, 'KP-G-001', NOW);
  assert.strictEqual(knowLines(dir).length, 1);
  assert.strictEqual(knowLines(dir)[0].方式, '拍卡');
  assert.strictEqual(knowLines(dir)[0].挑选来源, '模型');
  // 重复 show：已学过，不再写
  const again = show(dir, 'KP-G-001', NOW);
  assert.strictEqual(again.已学过, true);
  assert.strictEqual(knowLines(dir).length, 1, '重复 show 不新增记录');
  // 讲第二条（队列头）后撤销最近一条
  const c = candidates(dir, NOW);
  show(dir, c.候选[0].知识点, NOW);
  assert.strictEqual(knowLines(dir).length, 2);
  ok(['know', 'undo', '--data-dir', dir], { BWH_NOW: NOW });
  const lines = knowLines(dir);
  assert.strictEqual(lines.length, 3);
  assert.strictEqual(lines[2].类型, '撤销');
  const stats = ok(['know', 'stats', '--data-dir', dir], { BWH_NOW: NOW });
  assert.strictEqual(stats.已学, 1);
  // 撤销的是第二条（018）；001 仍已学。撤销后能重学被撤销的那条
  show(dir, 'KP-G-018', NOW);
  assert.strictEqual(knowLines(dir).length, 4);
  assert.strictEqual(ok(['know', 'stats', '--data-dir', dir], { BWH_NOW: NOW }).已学, 2);
});

test('show 回复稿：标题、内容、出处和面板逐字相同，不带理由；收尾「已记进你的学习记录」；主题请求层=主题请求', (root) => {
  const dir = path.join(root, 'K4');
  setup(dir);
  const r = show(dir, 'KP-G-001', NOW, ['--理由', '起步第一条']);
  const e = KB.byId.get('KP-G-001');
  assert.deepStrictEqual(r.回复稿, ['【' + e.标题 + '】', e.内容, e.出处, '已记进你的学习记录。']);
  assert.strictEqual(knowLines(dir)[0].理由, '起步第一条', '理由只存进记录');
  assert.strictEqual(r.条目.依据[0].原文, e.依据[0].原文, '依据原文随条目返回，用户追问时用');
  ok(['view', '--data-dir', dir], { BWH_NOW: NOW });
  const shown = h.viewFiles(dir).data.知识卡片.展示;
  const se = KB.byId.get(shown.知识点);
  assert.strictEqual(shown.内容, se.内容, '面板和对话用同一段内容');
  assert.strictEqual(shown.出处, se.出处);
  // 主题请求
  const c = candidates(dir, NOW, ['--主题', '蛋白']);
  assert.ok(c.候选.length > 0, '讲讲蛋白相关：返回非空（B9.14）');
  const r2 = show(dir, c.候选[0].知识点, NOW, ['--主题', '蛋白', '--理由', '用户点名']);
  assert.strictEqual(r2.层, '主题请求');
});

// ---------- candidates 的「下一步」show 命令（2026-12-24 第四次裁定①） ----------

test('candidates 带 --主题：返回「下一步」show 完整命令，--主题 已填好，说明写明照抄、不要省略', (root) => {
  const dir = path.join(root, 'K19');
  setup(dir);
  const c = candidates(dir, NOW, ['--主题', '蛋白']);
  assert.ok(c.候选.length > 0, '主题候选非空');
  assert.ok(c.下一步, '主题请求候选应带「下一步」');
  assert.strictEqual(c.下一步.命令, 'bw know show --id ' + c.候选[0].知识点 + ' --主题 蛋白', '完整命令、--主题 已填好');
  assert.ok(c.下一步.说明.includes('照抄'), '说明写明照抄');
  assert.ok(c.下一步.说明.includes('不要省略'), '说明写明不要省略');
  assert.ok(c.下一步.说明.includes('--id'), '说明写明换讲其他候选时替换 --id');
});

test('candidates 默认（不带 --主题）：同样带「下一步」，但命令里不出现主题参数', (root) => {
  const dir = path.join(root, 'K20');
  setup(dir);
  const c = candidates(dir, NOW);
  assert.ok(c.下一步, '默认候选也带「下一步」');
  assert.strictEqual(c.下一步.命令, 'bw know show --id ' + c.候选[0].知识点, '完整命令指向候选第一条');
  assert.ok(!c.下一步.命令.includes('--主题'), '默认流程命令不出现主题参数');
  assert.ok(c.下一步.说明.includes('照抄'));
  assert.ok(c.下一步.说明.includes('不要省略'));
});

// ---------- 按返回命令原样执行的落盘链路（2026-12-24 第四次裁定②，0 token） ----------

// 把「下一步.命令」拆成参数（命令不含 --data-dir，测试补上；id 与主题值都不含空格，可安全按空格拆）
function nextArgs(ret) {
  return ret.下一步.命令.replace(/^bw know show/, '').trim().split(/\s+/);
}

test('主题请求链路：按 candidates 返回的命令原样执行 show——层=主题请求、候选列表是该主题的、已学只记 1 条', (root) => {
  const dir = path.join(root, 'K21');
  setup(dir);
  const c = candidates(dir, NOW, ['--主题', '食物选择']);
  const themeIds = c.候选.map((x) => x.知识点);
  ok(['know', 'show', '--data-dir', dir].concat(nextArgs(c)), { BWH_NOW: NOW });
  const lines = knowLines(dir);
  assert.strictEqual(lines.length, 1, '已学只记 1 条');
  assert.strictEqual(lines[0].层, '主题请求', '层记为主题请求');
  assert.strictEqual(lines[0].挑选来源, '模型');
  assert.deepStrictEqual(lines[0].候选列表.map((x) => x.知识点), themeIds, '落盘候选列表=该主题的候选（非默认候选）');
});

test('默认流程与「再来一个」不变：按默认候选命令执行层=起步、不是主题请求；队列头 show 挑选来源=队列', (root) => {
  const dir = path.join(root, 'K22');
  setup(dir);
  const c = candidates(dir, NOW);
  ok(['know', 'show', '--data-dir', dir].concat(nextArgs(c)), { BWH_NOW: NOW });
  const lines = knowLines(dir);
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0].层, '起步', '默认第一条=起步层');
  assert.notStrictEqual(lines[0].层, '主题请求');
  assert.deepStrictEqual(lines[0].候选列表.map((x) => x.知识点), c.候选.map((x) => x.知识点), '默认路径落盘候选列表=默认候选（不变）');
  // 「再来一个」：show 返回的队列头，不带 --主题，挑选来源=队列
  const again = ok(['know', 'show', '--data-dir', dir, '--id', lines[0].接下来[0].知识点], { BWH_NOW: NOW });
  assert.strictEqual(again.挑选来源, '队列');
  assert.notStrictEqual(again.层, '主题请求');
  assert.strictEqual(knowLines(dir).length, 2);
});

// ---------- 事件标签（B4.3 / B9.5 / B9.7 / B9.8 / B9.9） ----------

test('首次记体重：命中 → 首讲 KP-G-028；撤销体重后信号消失', (root) => {
  const dir = path.join(root, 'K5');
  setup(dir);
  ok(['weight', 'add', '--data-dir', dir, '--体重', '68.5', '--报数单位', 'kg', '--读数来源', '用户说'], { BWH_NOW: NOW });
  const c = candidates(dir, NOW);
  assert.strictEqual(c.候选[0].知识点, 'KP-G-028', '首讲 028');
  assert.strictEqual(c.候选[0].层, '及时');
  assert.strictEqual(c.候选[0].理由, '刚开始记体重');
  // 撤销体重 → 信号消失（B9.5：撤销后信号消失）
  const weightId = ok(['list', '--data-dir', dir, '--类型', '体重'], { BWH_NOW: NOW }).记录[0].id;
  ok(['correct', '--data-dir', dir, '--撤销', 'true', '--id', weightId], { BWH_NOW: NOW });
  const c2 = candidates(dir, NOW);
  assert.notStrictEqual(c2.候选[0] && c2.候选[0].知识点, 'KP-G-028', '撤销后信号消失');
});

test('开始运动记录：首条运动命中 KP-G-035；力量测试不算（B9.8：队列有 2 条时登记信号下一次讲 035）', (root) => {
  const dir = path.join(root, 'K6');
  setup(dir);
  // 先讲掉两条，让队列里有 2 条（B9.8 场景：KP-G-035 还没学、队列里还有 2 条）
  show(dir, 'KP-G-001', NOW);
  show(dir, 'KP-G-018', NOW);
  const before = candidates(dir, NOW);
  assert.notStrictEqual(before.候选[0].知识点, 'KP-G-035');
  // 力量测试先来：不算开始运动记录
  ok(['exercise', 'add', '--data-dir', dir, '--记录', '测试|坐立|14'], { BWH_NOW: NOW });
  const c1 = candidates(dir, NOW);
  assert.notStrictEqual(c1.候选[0] && c1.候选[0].知识点, 'KP-G-035', '力量测试不算开始运动记录');
  // 第一条真运动：命中
  ok(['exercise', 'add', '--data-dir', dir, '--记录', '有氧|快走|30|中'], { BWH_NOW: NOW });
  const c2 = candidates(dir, NOW);
  assert.strictEqual(c2.候选[0].知识点, 'KP-G-035', '登记新信号清队列，下一次讲 035（B9.8）');
  assert.strictEqual(c2.候选[0].层, '及时');
});

test('力量测试下降：退步命中 KP-G-037；首测不算；持平不算（坐立单位是秒，越小越好）', (root) => {
  const dir = path.join(root, 'K7');
  setup(dir);
  ok(['exercise', 'add', '--data-dir', dir, '--记录', '测试|坐立|14'], { BWH_NOW: NOW });
  assert.notStrictEqual(candidates(dir, NOW).候选[0].知识点, 'KP-G-037', '首次测试没有下降');
  ok(['exercise', 'add', '--data-dir', dir, '--记录', '测试|坐立|14', '--确认重复', 'true'], { BWH_NOW: NOW });
  assert.notStrictEqual(candidates(dir, NOW).候选[0].知识点, 'KP-G-037', '持平不算退步');
  ok(['exercise', 'add', '--data-dir', dir, '--记录', '测试|坐立|16', '--确认重复', 'true'], { BWH_NOW: NOW });
  // 退步信号：首讲 037 没有前置，直接讲到
  const c = candidates(dir, NOW);
  assert.strictEqual(c.候选[0].知识点, 'KP-G-037', '直接讲首讲');
  assert.strictEqual(c.候选[0].层, '及时');
  assert.strictEqual(c.候选[0].理由, '力量测试有一项比上次退步了');
});

test('记录中断后回来：隔 7 天以上命中 KP-G-045；不满 7 天不命中；都学过时改为复习且不计数（B9.9）', (root) => {
  const dir = path.join(root, 'K8');
  setup(dir);
  ok(['weight', 'add', '--data-dir', dir, '--体重', '68', '--报数单位', 'kg', '--读数来源', '用户说'], { BWH_NOW: '2026-12-01T09:00:00+08:00' });
  // 隔 6 天：不命中
  ok(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '饭', '--能量', '2', '--蛋白', '1', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '1', '--来源', '文字', '--份量状态', '完整', '--自检-触发第二次', 'false', '--发生时间', '2026-12-07T12:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-07T12:30:00+08:00' });
  assert.notStrictEqual(candidates(dir, '2026-12-07T13:00:00+08:00').候选[0].知识点, 'KP-G-045', '不满 7 天不命中');
  // 隔 8 天：命中
  ok(['weight', 'add', '--data-dir', dir, '--体重', '67.8', '--报数单位', 'kg', '--读数来源', '用户说'], { BWH_NOW: '2026-12-15T09:00:00+08:00' });
  const c = candidates(dir, '2026-12-15T09:30:00+08:00');
  assert.strictEqual(c.候选[0].知识点, 'KP-G-045', '隔 8 天命中「记录中断后回来」首讲');
  // 满 14 天作废：信号登记于 12-15，到 12-29 还在、12-30 作废
  assert.ok(candidates(dir, '2026-12-29T09:00:00+08:00').候选.some((x) => x.知识点 === 'KP-G-045' && x.层 === '及时'), '有效期内还在');
  assert.notStrictEqual(candidates(dir, '2026-12-30T09:00:00+08:00').候选[0] && candidates(dir, '2026-12-30T09:00:00+08:00').候选[0].知识点, 'KP-G-045', '满 14 天作废');
  // B9.9：带「记录中断后回来」的知识点都学过时再中断 → 复习，已学数不变
  show(dir, 'KP-G-045', '2026-12-15T10:00:00+08:00');
  const e46 = KB.byId.get('KP-G-046');
  const e28 = KB.byId.get('KP-G-028');
  // 回来标签：045、046（前置 045 已学）、028
  const tag46 = (e46.触发标签 || []).includes('记录中断后回来');
  const tag28 = (e28.触发标签 || []).includes('记录中断后回来');
  assert.ok(tag46, '046 应带「记录中断后回来」标签');
  if (tag46) show(dir, 'KP-G-046', '2026-12-15T10:02:00+08:00', ['--主题', '生活习惯', '--理由', '标签覆盖']);
  if (tag28) show(dir, 'KP-G-028', '2026-12-15T10:05:00+08:00', ['--主题', '体重与身体变化', '--理由', '标签覆盖']);
  for (const e of KB.list.filter((x) => x.触发标签.includes('记录中断后回来') && !['KP-G-045', 'KP-G-046', 'KP-G-028'].includes(x.id))) {
    show(dir, e.id, '2026-12-15T10:06:00+08:00', ['--主题', e.主题, '--理由', '标签覆盖']);
  }
  const learnedBefore = ok(['know', 'stats', '--data-dir', dir], { BWH_NOW: '2026-12-15T10:10:00+08:00' }).已学;
  // 再中断一次回来（12-23 距 12-15 满 7 天以上；用户在这天有记录动作）
  ok(['weight', 'add', '--data-dir', dir, '--体重', '67.5', '--报数单位', 'kg', '--读数来源', '用户说'], { BWH_NOW: '2026-12-24T09:00:00+08:00' });
  const c2 = candidates(dir, '2026-12-24T09:30:00+08:00');
  assert.strictEqual(c2.候选[0].层, '复习', '都学过 → 这次是复习');
  assert.strictEqual(c2.候选[0].知识点, 'KP-G-045', '复习讲首讲');
  show(dir, 'KP-G-045', '2026-12-24T09:35:00+08:00');
  const stats = ok(['know', 'stats', '--data-dir', dir], { BWH_NOW: '2026-12-24T09:40:00+08:00' });
  assert.strictEqual(stats.已学, learnedBefore, '复习不改变已学数（B9.9）');
});

test('体重连续 3 周不降：整 14～21 天窗口有记录且本周不低于前者才命中；只登记一次；漏一周照样判；直接讲 031', (root) => {
  const dir = path.join(root, 'K9');
  setup(dir);
  const w = (kg, when) => ok(['weight', 'add', '--data-dir', dir, '--体重', String(kg), '--报数单位', 'kg', '--读数来源', '用户说'], { BWH_NOW: when });
  // 第 1 周：70.0（11-30 周一）；之后三周全平在 69.2
  w(70.0, '2026-11-30T09:00:00+08:00');
  w(69.2, '2026-12-07T09:00:00+08:00');
  assert.notStrictEqual(candidates(dir, '2026-12-07T10:00:00+08:00').候选[0].知识点, 'KP-G-031', '窗口（11-16～11-23）没记录，不判');
  w(69.2, '2026-12-14T09:00:00+08:00');
  w(69.2, '2026-12-21T09:00:00+08:00');
  assert.notStrictEqual(candidates(dir, '2026-12-21T10:00:00+08:00').候选[0].知识点, 'KP-G-031', '本周平均仍低于 14～21 天前平均，不命中');
  // 12-28 再记 69.2：本周平均 69.2，14～21 天前窗口（12-07～12-14）平均 69.2 → 不低于 → 命中（不设容差，等于也算）
  w(69.2, '2026-12-28T09:00:00+08:00');
  const c = candidates(dir, '2026-12-28T10:00:00+08:00');
  assert.strictEqual(c.候选[0].知识点, 'KP-G-031', '平台命中，直接讲首讲 031');
  assert.strictEqual(c.候选[0].层, '及时');
  show(dir, 'KP-G-031', '2026-12-28T10:25:00+08:00');
  assert.notStrictEqual(candidates(dir, '2026-12-28T10:30:00+08:00').候选[0].知识点, 'KP-G-031', '讲到信号目标，信号清掉');
  // 同一段平台只登记一次：再记一条持平，不重复命中其它条
  w(69.2, '2026-12-29T09:00:00+08:00');
  assert.notStrictEqual(candidates(dir, '2026-12-29T10:00:00+08:00').候选[0] && candidates(dir, '2026-12-29T10:00:00+08:00').候选[0].知识点, 'KP-G-037', '不误触其它信号');
});

test('体重连续 3 周不降：14～21 天前没有记录时不判、不补数', (root) => {
  const dir3 = path.join(root, 'K9c');
  setup(dir3);
  ok(['weight', 'add', '--data-dir', dir3, '--体重', '69.2', '--报数单位', 'kg', '--读数来源', '用户说'], { BWH_NOW: '2026-12-28T09:00:00+08:00' });
  assert.notStrictEqual(candidates(dir3, '2026-12-28T10:00:00+08:00').候选[0].知识点, 'KP-G-031', '窗口没记录不判');
});

test('「记录中断后回来」和「体重连续 3 周不降」同时在时先讲回来', (root) => {
  const dir = path.join(root, 'K10');
  setup(dir);
  const w = (kg, when) => ok(['weight', 'add', '--data-dir', dir, '--体重', String(kg), '--报数单位', 'kg', '--读数来源', '用户说'], { BWH_NOW: when });
  w(70.0, '2026-11-30T09:00:00+08:00');
  w(69.5, '2026-12-07T09:00:00+08:00');
  w(69.2, '2026-12-14T09:00:00+08:00');
  w(69.2, '2026-12-21T09:00:00+08:00');
  // 12-30 回来（距 12-21 满 7 天以上）且平台仍在
  w(69.2, '2026-12-30T09:00:00+08:00');
  const c = candidates(dir, '2026-12-30T10:00:00+08:00');
  assert.strictEqual(c.候选[0].知识点, 'KP-G-045', '先讲「回来」');
  assert.strictEqual(c.候选[0].层, '及时');
});

// ---------- 时期与硬过滤（B4.1 / B4.2 / B9.6） ----------

test('时期：格是「—」的不出现；维持期用户看不到只给减重的条目；增重用户可学的正好 48 条、012/036 不被不适用前置挡住', (root) => {
  const dir = path.join(root, 'K11');
  // 维持期
  ok(profileArgs(dir, { 方向: '维持' }), { BWH_NOW: NOW });
  const c = candidates(dir, NOW);
  for (const x of c.候选) {
    const e = KB.byId.get(x.知识点);
    assert.notStrictEqual(e.适用时期['维持'], '—', x.知识点 + ' 维持格是—，不该出现');
  }
  assert.ok(!c.候选.some((x) => x.知识点 === 'KP-G-001'), '001 维持格是—');
  // 准备期格检查
  const dir2 = path.join(root, 'K11b');
  ok(profileArgs(dir2), { BWH_NOW: NOW });
  const c2 = candidates(dir2, NOW);
  for (const x of c2.候选) {
    const e = KB.byId.get(x.知识点);
    assert.notStrictEqual(e.适用时期['准备'], '—', x.知识点 + ' 准备格是—');
  }
  // 增重：硬过滤后可学条目正好 48（直接用过滤函数数）
  const learned = new Set();
  const zengProfile = { 目标方向: '增重' };
  const count = KB.list.filter((e) => {
    // 复制 hardOk 的增重分支（模块内函数不导出，用行为等价断言）
    return !e.适用年龄 && e.库 === '通用' && e.适用条件 === '所有目标';
  }).length;
  assert.strictEqual(count, 48, '增重（未满 65 岁）可学的正好 48 条');
  void zengProfile;
  void learned;
  // 增重用户行为：012（前置 007 只给减重 → 前置不适用）和 036（前置 003 减重维持 → 不适用）直接可学
  const dir3 = path.join(root, 'K11c');
  ok(profileArgs(dir3, { 方向: '增重', 目标体重: '75' }), { BWH_NOW: NOW });
  const c3 = candidates(dir3, NOW);
  assert.ok(!c3.候选.some((x) => ['KP-G-001', 'KP-G-002', 'KP-G-014', 'KP-G-029'].includes(x.知识点)), '增重看不到 001/002/014/029');
  // 036 的前置 003 对增重不适用 → 036 应能进候选（轮到运动主题时）
  show(dir3, 'KP-G-035', NOW, ['--主题', '运动', '--理由', '铺']);
  show(dir3, 'KP-G-036', NOW, ['--主题', '运动', '--理由', '验证前置不适用']);
  // 012 的前置 007 只给减重 → 不适用 → 学完 011 后 012 可学
  show(dir3, 'KP-G-011', NOW, ['--主题', '蛋白', '--理由', '铺']);
  const r = show(dir3, 'KP-G-012', NOW, ['--主题', '蛋白', '--理由', '前置不适用验证']);
  assert.strictEqual(r.层, '主题请求', '012 没有被不适用的前置挡住（B9.6）');
});

// ---------- 本周焦点（B4.3 第 2 层 / B9.12） ----------

test('上周蛋白没满天数最多：本周第一次讲蛋白主题；讲过 1 条焦点后回到起步/轮换（B9.12）', (root) => {
  const dir = path.join(root, 'K12');
  // 建档在上上周（12-07 那周），让 12-14 这周是「第 2 周」
  ok(profileArgs(dir), { BWH_NOW: '2026-12-07T08:00:00+08:00' });
  const meal = (when, protein) => ok(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '饭', '--能量', '400', '--蛋白', String(protein), '--碳水', '50', '--脂肪', '10', '--膳食纤维', '20', '--来源', '文字', '--份量状态', '完整', '--自检-触发第二次', 'false', '--发生时间', when, '--时间来源', '用户说明'], { BWH_NOW: when });
  // 上周（12-07～12-13）：每天早餐蛋白足、纤维足；午餐蛋白 5 天远低于全天线（全天蛋白不过线）、2 天足够——
  // 全天账本：蛋白没满 5 天、纤维 0 天、早餐不空缺、能量不吃多 → 焦点 = 蛋白没满
  const breakfast = (when) => ok(['meal', 'add', '--data-dir', dir, '--餐次', '早餐', '--识别', '蛋奶', '--能量', '400', '--蛋白', '40', '--碳水', '50', '--脂肪', '10', '--膳食纤维', '10', '--来源', '文字', '--份量状态', '完整', '--自检-触发第二次', 'false', '--发生时间', when, '--时间来源', '用户说明'], { BWH_NOW: when });
  breakfast('2026-12-07T08:00:00+08:00');
  breakfast('2026-12-08T08:00:00+08:00');
  breakfast('2026-12-09T08:00:00+08:00');
  breakfast('2026-12-10T08:00:00+08:00');
  breakfast('2026-12-11T08:00:00+08:00');
  breakfast('2026-12-12T08:00:00+08:00');
  breakfast('2026-12-13T08:00:00+08:00');
  meal('2026-12-07T12:00:00+08:00', 1);
  meal('2026-12-08T12:00:00+08:00', 1);
  meal('2026-12-09T12:00:00+08:00', 1);
  meal('2026-12-10T12:00:00+08:00', 1);
  meal('2026-12-11T12:00:00+08:00', 1);
  meal('2026-12-12T12:00:00+08:00', 80);
  meal('2026-12-13T12:00:00+08:00', 80);
  // 本周（12-14）没有信号
  const c = candidates(dir, NOW);
  assert.strictEqual(c.候选[0].层, '本周焦点', '焦点层排第一');
  assert.strictEqual(c.候选[0].主题, '蛋白', '焦点主题是蛋白');
  assert.strictEqual(c.候选[0].理由, '上周有 5 天蛋白没满');
  show(dir, c.候选[0].知识点, NOW);
  const c2 = candidates(dir, NOW);
  assert.notStrictEqual(c2.候选[0].层, '本周焦点', '讲过 1 条焦点后本周这一层不再出现（每周最多 1 条）');
  assert.ok(['起步', '轮换'].includes(c2.候选[0].层), '回到起步或轮换');
});

// ---------- 老年重点标签（B4.4 / B9.13） ----------

test('老年用户按主题请求生活习惯时，排最前的是带「老年」标签的那条（B9.13）', (root) => {
  const dir = path.join(root, 'K13');
  // 运动不少（有规律运动），排除「运动少」标签干扰，只看「老年」
  setup(dir, { 出生年份: 1950, 运动习惯: '有', 活动档: '有规律运动' });
  const c = candidates(dir, NOW, ['--主题', '生活习惯']);
  assert.ok(c.候选.length > 0);
  const first = KB.byId.get(c.候选[0].知识点);
  assert.ok(first.重点标签.includes('老年'), '第一条应带「老年」标签，实际 ' + c.候选[0].知识点);
  assert.strictEqual(c.候选[0].知识点, 'KP-G-094', '65 岁及以上的睡眠时长');
  // 没到 65 岁的用户看不到这一条
  const dir2 = path.join(root, 'K13b');
  setup(dir2);
  assert.ok(!candidates(dir2, NOW, ['--主题', '生活习惯']).候选.some((x) => x.知识点 === 'KP-G-094'));
});

// ---------- 面板说明句与口径（B3.4 / B9.17） ----------

test('面板说明句：×× 从 config 现取；输出里没有活动系数；「升级」只指五级阶梯的用词红线在数据里（B9.17）', (root) => {
  const dir = path.join(root, 'K14');
  setup(dir);
  const r = show(dir, 'KP-G-038', NOW, ['--主题', '运动', '--理由', '面板说明']);
  assert.ok(r.回复稿.includes('BlueWeight 面板目前按每周 150 分钟计算。有氧和力量合计。'), '150 从 exercise.json 来');
  assert.ok(!r.回复稿.join('').includes('活动系数'));
  const r2 = show(dir, 'KP-G-002', NOW, ['--主题', '能量', '--理由', '面板说明']);
  assert.ok(!r2.回复稿.join('').includes('BlueWeight 面板目前'), '其余条目不带面板说明句');
});

// ---------- 记录页：每个主题学过几个、还剩几个（负责人 2026-12-24） ----------

test('主题进度：只给个数不给标题；还剩只数适合这位用户的；学过加还剩对得上；全学完时还剩 0', (root) => {
  const dir = path.join(root, 'K23');
  setup(dir);
  show(dir, 'KP-G-001', NOW);
  ok(['view', '--data-dir', dir], { BWH_NOW: NOW });
  const d = h.viewFiles(dir).data.知识卡片;
  assert.strictEqual(d.记录, undefined, '面板数据不带学过的标题');
  assert.deepStrictEqual(d.主题进度.map((x) => x.主题), knowledge.TOPICS);
  assert.deepStrictEqual(d.主题进度[0], { 主题: '能量', 学过: 1, 还剩: 10 });
  assert.strictEqual(d.主题进度.reduce((a, x) => a + x.学过 + x.还剩, 0), 94, '减重、未满 65 岁：95 条里去掉 1 条');
  const dir2 = path.join(root, 'K23b');
  ok(profileArgs(dir2, { 方向: '增重', 目标体重: '75' }), { BWH_NOW: NOW });
  ok(['view', '--data-dir', dir2], { BWH_NOW: NOW });
  const z = h.viewFiles(dir2).data.知识卡片.主题进度;
  assert.ok(!z.some((x) => x.主题 === '能量'), '增重用户没有能量主题的条目，不列');
  assert.strictEqual(z.reduce((a, x) => a + x.还剩, 0), 48);
});

// ---------- 派生重建一致（B9.19） ----------

test('删掉 派生/ 和外壳后 view 重建：知识路径.json、队列、信号、时期、焦点逐字一致', (root) => {
  const dir = path.join(root, 'K15');
  setup(dir);
  ok(['weight', 'add', '--data-dir', dir, '--体重', '68.5', '--报数单位', 'kg', '--读数来源', '用户说'], { BWH_NOW: NOW });
  show(dir, 'KP-G-028', NOW);
  const udir = ud(dir);
  const before = fs.readFileSync(path.join(udir, '派生', '知识路径.json'), 'utf8');
  rmStable(path.join(udir, '派生'));
  rmStable(path.join(dir, '健康面板.html'));
  ok(['view', '--data-dir', dir], { BWH_NOW: NOW });
  const after = fs.readFileSync(path.join(udir, '派生', '知识路径.json'), 'utf8');
  assert.strictEqual(after, before, '重建后知识路径逐字一致');
  const c = candidates(dir, NOW);
  assert.strictEqual(c.候选[0].知识点, 'KP-G-001', '起步包下一条照旧（028 已学，及时层已清）');
});

// ---------- 记一餐/报体重/记运动不受影响（§三.7 / B9.18 的脚本层部分） ----------

test('知识卡不改变记录类回复：记一餐的回复稿字段仍在、字节不含知识路由之外的新内容', (root) => {
  const dir = path.join(root, 'K16');
  setup(dir);
  const meal = ok(['meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '饭', '--能量', '3', '--蛋白', '9', '--碳水', '2', '--脂肪', '1', '--膳食纤维', '2', '--来源', '文字', '--份量状态', '完整', '--自检-触发第二次', 'false'], { BWH_NOW: NOW });
  assert.ok(meal.回复稿 && meal.回复稿.length >= 1, '记一餐回复稿照旧');
  const w = ok(['weight', 'add', '--data-dir', dir, '--体重', '68.5', '--报数单位', 'kg', '--读数来源', '用户说'], { BWH_NOW: NOW });
  assert.ok(w.记录 && w.记录.体重 === 68.5, '报体重写入照旧');
  const ex = ok(['exercise', 'add', '--data-dir', dir, '--记录', '有氧|快走|30|中'], { BWH_NOW: NOW });
  assert.ok(ex.写入 && ex.写入.length === 1, '记运动写入照旧');
});

// ---------- 面板写入服务（B1；负责人裁定：来源只放行面板实际来源、口令每次校验、被拒不写入） ----------
// HTTP 断言在独立 node 子进程里跑（场景脚本，事件循环可用），套件用例本身保持同步。
const { spawnSync } = require('child_process');
const SERVE_LIB = path.join(SKILL_DIR, 'scripts', 'lib', 'serve');

const SCENARIO_PRELUDE = [
  'const h = require(' + JSON.stringify(path.join(h.REPO_ROOT, 'tests', 'helpers.js')) + ');',
  'const serve = require(' + JSON.stringify(SERVE_LIB) + ');',
  'const assert = h.assert; const fs = h.fs; const path = h.path; const ok = h.ok; const ud = h.ud;',
  'const http = require("http");',
  'function req(port, method, p, body, headers) {',
  '  return new Promise((resolve, reject) => {',
  '    const data = body === undefined ? null : Buffer.from(JSON.stringify(body), "utf8");',
  '    const r = http.request({ host: "127.0.0.1", port, method, path: p, headers: Object.assign({}, data ? { "Content-Type": "application/json", "Content-Length": data.length } : {}, headers || {}) }, (res) => {',
  '      let b = ""; res.on("data", (d) => { b += d.toString("utf8"); });',
  '      res.on("end", () => { let j = null; try { j = JSON.parse(b); } catch (e) { /* 保留原文 */ } resolve({ status: res.statusCode, headers: res.headers, json: j, text: b }); });',
  '    });',
  '    r.on("error", reject);',
  '    if (data) r.write(data);',
  '    r.end();',
  '  });',
  '}',
  'function knowLines(dir) { const f = path.join(ud(dir), "data", "知识.jsonl"); return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\\n").filter(Boolean) : []; }',
  'function setup(dir) { ok(["profile", "set", "--data-dir", dir, "--昵称", "测试甲", "--性别", "女", "--出生年份", "1990", "--身高", "160", "--当前体重", "70", "--腰围", "4", "--运动习惯", "没有", "--活动档", "没有规律运动", "--过敏-乳", "false", "--过敏-乳糖不耐受", "false", "--过敏-大豆", "false", "--过敏-其他", "无", "--目标体重", "65", "--目标方向", "减重", "--期望时间", "示例周期"], { BWH_NOW: h.NOW }); }',
  ''
].join('\n');

function runScenario(root, name, bodyLines) {
  const file = path.join(root, name + '.scenario.js');
  const src = SCENARIO_PRELUDE + '\n(async () => {\nconst root = ' + JSON.stringify(root) + ';\n' + bodyLines.join('\n') + '\n})().catch((e) => { process.stdout.write(JSON.stringify({ pass: false, message: String(e && e.message), stack: String(e && e.stack) }) + "\\n"); });\n';
  fs.writeFileSync(file, src);
  const r = spawnSync(process.execPath, [file], { encoding: 'utf8', timeout: 120000 });
  let out = null;
  for (const l of (r.stdout || '').trim().split('\n')) {
    try { const j = JSON.parse(l); if (j && typeof j.pass === 'boolean') out = j; } catch (e) { /* 非判定行忽略 */ }
  }
  assert.ok(out, name + '：场景脚本没有输出判定（退出码 ' + r.status + '）\nstdout=' + (r.stdout || '') + '\nstderr=' + (r.stderr || ''));
  assert.strictEqual(out.pass, true, name + '：' + (out.message || '') + (out.stack ? '\n' + out.stack : ''));
}

// 场景公用准备：建档 + 用户键（= 首条档案记录 id，和面板数据同一个）+ 排序第一条 + 起服务
function serveFixup(dirName) {
  return [
    'const dir = path.join(root, ' + JSON.stringify(dirName) + ');',
    'setup(dir);',
    'const udir = ud(dir);',
    'const userKey = JSON.parse(fs.readFileSync(path.join(udir, "data", "档案.jsonl"), "utf8").split("\\n")[0]).id;',
    'const kid = ok(["know", "candidates", "--data-dir", dir], { BWH_NOW: h.NOW }).候选[0].知识点;',
    'const srv = await serve.startServer({ userDir: udir, rootDir: dir, skillDir: h.SKILL_DIR, userKey, userCode: "t0", userCount: 1 });'
  ];
}

test('面板写入服务：来源对但没口令 / 口令错 / 陌生来源 / 用户键不对 → 一律 403 且一条都不写（裁定补充测试）', (root) => {
  runScenario(root, 'S1', serveFixup('S1').concat([
    'const before = knowLines(dir).length;',
    'const noTok = await req(srv.port, "POST", "/learn", { 用户键: userKey, 知识点: kid }, { Origin: "null" });',
    'assert.strictEqual(noTok.status, 403, "没带口令应 403，实际 " + noTok.status);',
    'assert.strictEqual(noTok.json.error.code, "token_invalid");',
    'assert.strictEqual(noTok.json.error.详情["带了口令"], false);',
    'const badTok = await req(srv.port, "POST", "/learn", { 口令: "f".repeat(32), 用户键: userKey, 知识点: kid }, { Origin: "null" });',
    'assert.strictEqual(badTok.status, 403, "口令不对应 403");',
    'assert.strictEqual(badTok.json.error.code, "token_invalid");',
    'assert.strictEqual(badTok.json.error.详情["带了口令"], true, "详情区分「没带」与「不对」");',
    'const evil = await req(srv.port, "POST", "/learn", { 口令: srv.token, 用户键: userKey, 知识点: kid }, { Origin: "http://evil.example" });',
    'assert.strictEqual(evil.status, 403, "陌生来源应 403");',
    'assert.strictEqual(evil.json.error.code, "forbidden_origin");',
    'assert.strictEqual(evil.headers["access-control-allow-origin"], undefined, "陌生来源响应不带放行头");',
    'const other = await req(srv.port, "POST", "/learn", { 口令: srv.token, 用户键: "别人", 知识点: kid }, { Origin: "null" });',
    'assert.strictEqual(other.status, 403);',
    'assert.strictEqual(other.json.error.code, "user_mismatch");',
    'assert.strictEqual(knowLines(dir).length, before, "被拒的请求一条都不写入");',
    'await srv.shutdown();',
    'process.stdout.write(JSON.stringify({ pass: true }) + "\\n");'
  ]));
});

test('面板写入服务：来源放行 + 口令对 → 写入成功（方式=面板、来源=默认顺序）；重复学会不重复记；/next 反映已学数', (root) => {
  runScenario(root, 'S2', serveFixup('S2').concat([
    'const good = await req(srv.port, "POST", "/learn", { 口令: srv.token, 用户键: userKey, 知识点: kid }, { Origin: "null" });',
    'assert.strictEqual(good.status, 200, "应写入成功，实际 " + good.status + " " + good.text);',
    'assert.strictEqual(good.json.ok, true);',
    'assert.ok(good.json.data.写入, "应返回写入 id");',
    'assert.strictEqual(knowLines(dir).length, 1);',
    'const rec = JSON.parse(knowLines(dir)[0]);',
    'assert.strictEqual(rec.方式, "面板");',
    'assert.strictEqual(rec.挑选来源, "默认顺序");',
    'const again = await req(srv.port, "POST", "/learn", { 口令: srv.token, 用户键: userKey, 知识点: kid }, { Origin: "null" });',
    'assert.strictEqual(again.status, 200);',
    'assert.strictEqual(again.json.data.已学过, true, "重复学会不重复记");',
    'assert.strictEqual(knowLines(dir).length, 1, "仍只有一条记录");',
    'const nos = await req(srv.port, "GET", "/next?" + encodeURIComponent("口令") + "=" + encodeURIComponent(srv.token) + "&" + encodeURIComponent("用户键") + "=" + encodeURIComponent(userKey), undefined, { Origin: "null" });',
    'assert.strictEqual(nos.status, 200);',
    'assert.strictEqual(nos.json.ok, true);',
    'assert.strictEqual(nos.json.data.已学数, 1, "/next 反映已学数");',
    'const nosBad = await req(srv.port, "GET", "/next?" + encodeURIComponent("口令") + "=" + encodeURIComponent("错的口令") + "&" + encodeURIComponent("用户键") + "=" + encodeURIComponent(userKey), undefined, { Origin: "null" });',
    'assert.strictEqual(nosBad.status, 403);',
    'await srv.shutdown();',
    'process.stdout.write(JSON.stringify({ pass: true }) + "\\n");'
  ]));
});

test('面板写入服务：OPTIONS 预检回显来源不用星号；服务在跑时重建后面板数据带口令，退出后清掉', (root) => {
  runScenario(root, 'S3', serveFixup('S3').concat([
    'serve.writeInfoFile(udir, { 端口: srv.port, 口令: srv.token, 用户键: userKey, 进程: process.pid, 启动于: h.NOW });',
    'const opt = await req(srv.port, "OPTIONS", "/learn", undefined, { Origin: "null", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" });',
    'assert.strictEqual(opt.status, 204);',
    'assert.strictEqual(opt.headers["access-control-allow-origin"], "null", "回显来源（file:// 的 Origin 是字符串 null）");',
    'assert.notStrictEqual(opt.headers["access-control-allow-origin"], "*", "不用通配符");',
    'assert.ok(String(opt.headers["access-control-allow-methods"]).includes("POST"));',
    'const optEvil = await req(srv.port, "OPTIONS", "/learn", undefined, { Origin: "http://evil.example", "Access-Control-Request-Method": "POST" });',
    'assert.strictEqual(optEvil.status, 403);',
    'assert.strictEqual(optEvil.headers["access-control-allow-origin"], undefined, "陌生来源预检不放行");',
    'ok(["view", "--data-dir", dir], { BWH_NOW: h.NOW });',
    'let vd = h.viewFiles(dir).data;',
    'assert.ok(vd.知识卡片 && vd.知识卡片.服务, "重建后服务字段在");',
    'assert.strictEqual(vd.知识卡片.服务.口令, srv.token, "口令进了面板数据");',
    'assert.ok(String(vd.知识卡片.服务.地址).indexOf("http://127.0.0.1:") === 0, "只听 127.0.0.1");',
    'assert.strictEqual(vd.知识卡片.服务.用户键, userKey);',
    'await srv.shutdown();',
    'ok(["view", "--data-dir", dir], { BWH_NOW: h.NOW });',
    'vd = h.viewFiles(dir).data;',
    'assert.strictEqual(vd.知识卡片.服务, null, "服务退出后服务字段清掉");',
    'process.stdout.write(JSON.stringify({ pass: true }) + "\\n");'
  ]));
});

test('面板写入服务：bw serve 拉起守护进程（跨进程存活）→ 复用 → 口令随面板数据生效 → 跨进程写入成功', (root) => {
  runScenario(root, 'S4', [
    'process.env.BWH_SERVE_IDLE_MS = "20000";',
    'const dir = path.join(root, "S4");',
    'setup(dir);',
    'const udir = ud(dir);',
    'const userKey = JSON.parse(fs.readFileSync(path.join(udir, "data", "档案.jsonl"), "utf8").split("\\n")[0]).id;',
    'const kid = ok(["know", "candidates", "--data-dir", dir], { BWH_NOW: h.NOW }).候选[0].知识点;',
    'const r1 = ok(["serve", "--data-dir", dir], { BWH_NOW: h.NOW, BWH_SERVE_OFF: null });',
    'assert.strictEqual(r1.已启动, true, "第一次应拉起：" + JSON.stringify(r1));',
    'let info = null;',
    'for (let i = 0; i < 100 && !info; i++) { await new Promise((res) => setTimeout(res, 100)); info = serve.readServeInfo(udir); }',
    'assert.ok(info, "服务文件应出现");',
    'assert.strictEqual(info.用户键, userKey);',
    'const r2 = ok(["serve", "--data-dir", dir], { BWH_NOW: h.NOW, BWH_SERVE_OFF: null });',
    'assert.strictEqual(r2.已启动, true);',
    'assert.strictEqual(r2.复用, true, "已在跑就复用");',
    'assert.strictEqual(r2.端口, info.端口);',
    'ok(["view", "--data-dir", dir], { BWH_NOW: h.NOW });',
    'const vd = h.viewFiles(dir).data;',
    'assert.ok(vd.知识卡片.服务 && vd.知识卡片.服务.口令 === info.口令, "口令随重建进面板数据");',
    'const good = await req(info.端口, "POST", "/learn", { 口令: info.口令, 用户键: userKey, 知识点: kid }, { Origin: "null" });',
    'assert.strictEqual(good.status, 200, "跨进程写入应成功，实际 " + good.status + " " + good.text);',
    'assert.strictEqual(knowLines(dir).length, 1);',
    'try { process.kill(info.进程); } catch (e) { /* 已退出 */ }',
    'let dead = false;',
    'for (let i = 0; i < 50 && !dead; i++) { await new Promise((res) => setTimeout(res, 100)); dead = !serve.pidAlive(info.进程); }',
    'try { fs.unlinkSync(serve.infoFile(udir)); } catch (e) { /* 没有就算了 */ }',
    'process.stdout.write(JSON.stringify({ pass: true }) + "\\n");'
  ]);
});

test('面板写入服务：BWH_SERVE_OFF=1 时不拉起；用户还没建档时不拉起', (root) => {
  const dir = path.join(root, 'S5');
  setup(dir);
  const r = ok(['serve', '--data-dir', dir], { BWH_NOW: NOW });
  assert.strictEqual(r.已启动, false, '默认环境（BWH_SERVE_OFF=1）不拉起');
  assert.strictEqual(r.复用, false);
  assert.ok(r.原因, '应给原因');
  assert.strictEqual(fs.existsSync(path.join(ud(dir), '派生', '服务.json')), false, '不写服务文件');
  const dir2 = path.join(root, 'S6');
  ok(['user', 'new', '--data-dir', dir2, '--昵称', '无档案人'], { BWH_NOW: NOW });
  const r2 = ok(['serve', '--data-dir', dir2], { BWH_NOW: NOW, BWH_SERVE_OFF: null });
  assert.strictEqual(r2.已启动, false, '还没建档不拉起');
  assert.strictEqual(r2.原因, '还没有建档');
});

test('老年阈值从 config 读（重点标签阈值.老年岁数=65，附依据）；阈值坏了配置校验拦下', () => {
  assert.strictEqual(SEL.重点标签阈值.老年岁数, 65);
  assert.ok(SEL.重点标签阈值.老年岁数依据.indexOf('体重管理指导原则') >= 0, '配置里注明依据');
  const bad = JSON.parse(JSON.stringify(SEL));
  delete bad.重点标签阈值;
  assert.ok(knowledge.validateSelection(bad, KB).some((x) => x.indexOf('老年岁数') >= 0), '阈值缺失要报错');
  bad.重点标签阈值 = { 老年岁数: '六十五' };
  assert.ok(knowledge.validateSelection(bad, KB).length > 0, '阈值不是数要报错');
  assert.deepStrictEqual(knowledge.validateSelection(SEL, KB), [], '现行配置校验通过');
});

test('主题请求「讲讲食物选择」返回非空（B9.14）；起步包学完每次都讲已学最少的主题、起步加轮换 8 个主题都讲到（B9.11，负责人 2026-12-23 裁定①改期望）', (root) => {
  const dir = path.join(root, 'K17');
  setup(dir);
  assert.ok(candidates(dir, NOW, ['--主题', '食物选择']).候选.length > 0, '食物选择主题请求非空');
  // 负责人裁定③（2026-12-24）：默认候选返回里必须有点名主题的提示——要带 --主题 重取，
  // 不能从默认候选里挑，也不能直接说没有（先写失败用例再改）
  const cHint = candidates(dir, NOW);
  const hint = (cHint.推送原则 || []).find((s2) => s2.includes('--主题'));
  assert.ok(hint, '默认候选返回里有主题请求提示');
  assert.ok(hint.includes('不能从默认候选里挑'), '提示写明不能从默认候选里挑');
  assert.ok(hint.includes('不能直接说没有'), '提示写明不能直接说没有');
  // 负责人裁定①（2026-12-23）：不改起步包、不改算法，期望改为——起步包学完、没有信号和焦点时，
  // 每次都讲已学最少的主题（并列按配置主题顺序）；起步包加上之后的轮换，8 个主题都讲到
  // （「体重与身体变化」在起步包里有 028、032 两条，由起步包覆盖，不要求轮换再讲到）。
  const counts = {}; // 主题 → 本用例内已学条数
  const bump = (id) => { const tp = KB.byId.get(id).主题; counts[tp] = (counts[tp] || 0) + 1; return tp; };
  const starterTopics = [];
  for (let i = 0; i < 8; i++) {
    const c = candidates(dir, NOW);
    assert.strictEqual(c.候选[0].层, '起步', '第 ' + (i + 1) + ' 条还是起步包（无信号无焦点）');
    const id0 = c.候选[0].知识点;
    show(dir, id0, NOW);
    starterTopics.push(bump(id0));
  }
  const order = SEL.主题顺序;
  const rotationTopics = [];
  for (let i = 0; i < 8; i++) {
    const c = candidates(dir, NOW);
    assert.strictEqual(c.候选[0].层, '轮换', '起步讲完后按主题轮换');
    const available = c.候选.filter((x) => x.层 === '轮换').map((x) => x.主题);
    const expected = available.slice()
      .sort((a, b) => ((counts[a] || 0) - (counts[b] || 0)) || (order.indexOf(a) - order.indexOf(b)))[0];
    assert.strictEqual(c.候选[0].主题, expected,
      '第 ' + (i + 1) + ' 轮应讲已学最少的主题（并列按主题顺序）：可讲 ' + available.join('、') +
      '，已学 ' + JSON.stringify(counts) + '，实际讲 ' + c.候选[0].主题);
    const id1 = c.候选[0].知识点;
    show(dir, id1, NOW);
    rotationTopics.push(bump(id1));
  }
  const covered = new Set(starterTopics.concat(rotationTopics));
  assert.deepStrictEqual(covered, new Set(knowledge.TOPICS),
    '起步包加上之后的轮换，8 个主题都讲到（缺 ' + knowledge.TOPICS.filter((tp) => !covered.has(tp)).join('、') + '）');
});

test('改配置里的起步包或首讲表，排序跟着变，不用改代码（B9.15；在技能目录拷贝里改，不动发布包）', (root) => {
  const { spawnSync } = require('child_process');
  const skillCopy = path.join(root, 'skill');
  fs.cpSync(SKILL_DIR, skillCopy, { recursive: true });
  const cfgFile = path.join(skillCopy, 'config', '知识选题.json');
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  // 起步包：首位 001 换成 018（001 撤下）→ 第一候选不再是 001
  cfg.起步包 = ['KP-G-018'].concat(cfg.起步包.filter((id) => id !== 'KP-G-018' && id !== 'KP-G-001'));
  // 首讲表：「首次记体重」换成另一条带这个标签、准备期不是「—」的条目
  const alt = KB.list.find((e) => (e.触发标签 || []).includes('首次记体重') && e.id !== 'KP-G-028' && e.适用时期.准备 !== '—');
  assert.ok(alt, '应存在另一条带「首次记体重」标签的条目');
  cfg.首讲['首次记体重'] = alt.id;
  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  const dataDir = path.join(root, 'K18');
  const env = Object.assign({}, process.env, { BWH_NOW: NOW, BWH_SERVE_OFF: '1' });
  const run = (args) => {
    const r = spawnSync(process.execPath, [path.join(skillCopy, 'scripts', 'bw.js'), ...args], { encoding: 'utf8', env });
    assert.strictEqual(r.status, 0, '拷贝里的脚本应当成功: ' + r.stdout);
    const j = JSON.parse(r.stdout);
    assert.strictEqual(j.ok, true, r.stdout);
    return j.data;
  };
  run(['user', 'new', '--data-dir', dataDir, '--昵称', '配置人']);
  run(['profile', 'set', '--data-dir', dataDir, '--昵称', '配置人', '--性别', '女', '--出生年份', '1990', '--身高', '160', '--当前体重', '70', '--腰围', '4', '--运动习惯', '没有', '--活动档', '没有规律运动', '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无', '--目标体重', '65', '--目标方向', '减重', '--期望时间', '示例周期']);
  let c = run(['know', 'candidates', '--data-dir', dataDir]);
  assert.strictEqual(c.候选[0].知识点, 'KP-G-018', '起步包首位换成交，排序跟着变（实际 ' + c.候选[0].知识点 + '）');
  assert.notStrictEqual(c.候选[0].知识点, 'KP-G-001', '001 已撤出起步包');
  run(['weight', 'add', '--data-dir', dataDir, '--体重', '68.5', '--报数单位', 'kg', '--读数来源', '用户说']);
  c = run(['know', 'candidates', '--data-dir', dataDir]);
  assert.strictEqual(c.候选[0].知识点, alt.id, '首讲表换成交，信号后讲新首讲（实际 ' + c.候选[0].知识点 + '）');
});

t.done();
