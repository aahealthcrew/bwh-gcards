#!/usr/bin/env node
'use strict';
// 测试：单餐回复稿（0.3.16 起按互动类型与数据流 v1.0 §4.6 的四句格式）。
// 测试用假数，没有健康含义。运行：node tests/单餐回复稿/run.js。
// 覆盖：1～5（蛋白 / 纤维 / 能量三句的各情况、产品句并法、推荐量与过敏）、6（晚餐按全天判）、
// 7（加餐只有能量句、产品打卡无回复稿）、8（睡前）、9（补发）、10（没档案）、11（correct）、
// 12（措辞约束与句式一致性）、13（接下来怎么吃写进面板块、不出回复稿）、14（写法与取整）、15（速查文本）、
// 16（照片整份兜底句已删）。
// 旧格式的段落断言（【这一餐】四行、【今天的能量】、【深蓝 / 浅蓝】、【接下来怎么吃】、方向句、兜底句）
// 随 v1.0 §4.6 一并退役；旧的「今天都到位了。」面板句换成 NEXT_EAT_LINES 的三种固定句。

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const h = require('../helpers');
const { assert: _a, ok, fail, suite, path: P, readSkill, ud } = h;
const PANEL_LIB = require(P.join(h.SKILL_DIR, 'scripts', 'lib', 'panel.js'));
const REPLY_LIB = require(P.join(h.SKILL_DIR, 'scripts', 'lib', 'reply.js'));
const t = suite('单餐回复稿测试（v1.0 §4.6 四句）');
const test = t.test;

const D = '2026-12-03';
const SENT = PANEL_LIB.MEAL_ADVICE_SENTENCES;
const NEXT = PANEL_LIB.NEXT_EAT_LINES;
const MEAL_ENOUGH = { 蛋白: '这一餐蛋白够了。', 纤维: '这一餐膳食纤维够了。' };
const ALLDAY_ENOUGH = { 蛋白: '全天蛋白到目标了。', 纤维: '全天膳食纤维够了。' };
// 偏少句（产品给 / 不给两种并法；给的时候和 MEAL_ADVICE_SENTENCES 的逐字句一致）
const SHORT = {
  蛋白_产品: '蛋白还没够，可以从饭菜里补，也可以选一份深蓝。',
  蛋白_食物: '蛋白还没够，可以从饭菜里补。',
  纤维_产品: '膳食纤维还没够，可以从饭菜里补，也可以选一份浅蓝。',
  纤维_食物: '膳食纤维还没够，可以从饭菜里补。',
  全天蛋白_产品: '全天蛋白还没到目标，可以从饭菜里补，也可以选一份深蓝。',
  全天纤维_产品: '全天膳食纤维还没到推荐量，可以从饭菜里补，也可以选一份浅蓝。'
};
const ENERGY_RE = /^这一餐能量(在范围里|少了一些|多了一些)，今天已记约 \d+ 千卡，(还剩|已超出)约 \d+ 千卡。$/;
const ENERGY_ALLODAY_RE = /^今天已记约 \d+ 千卡，(还剩|已超出)约 \d+ 千卡。$/;

function profileArgs(dir, extra) {
  // extra 里的同名参数覆盖基础值（如 --过敏-乳 true），不重复传（脚本会拒绝 duplicate_option）
  const base = ['profile', 'set', '--data-dir', dir, '--昵称', '回复稿例', '--性别', '女', '--出生年份', '1990',
    '--身高', '160', '--当前体重', '75', '--腰围', '80', '--运动习惯', '有规律运动', '--活动档', '有规律运动', '--目标方向', '减重',
    '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无', '--目标体重', '62', '--期望时间', '示例'];
  const ex = extra || [];
  const exKeys = new Set(ex.filter((x) => String(x).indexOf('--') === 0));
  const out = [];
  for (let i = 0; i < base.length; i++) {
    if (String(base[i]).indexOf('--') === 0 && exKeys.has(base[i])) { i += 1; continue; } // 连值一起跳过被覆盖的参数
    out.push(base[i]);
  }
  return [...out, ...ex];
}

function meal(dir, 餐次, name, est, extra, env) {
  const ex = extra || [];
  const portion = ex.includes('--份量状态') ? [] : ['--份量状态', '完整'];
  const source = ex.includes('--来源') ? [] : ['--来源', '文字'];
  const args = ['meal', 'add', '--data-dir', dir, '--餐次', 餐次, '--识别', name,
    '--能量', String(est[0]), '--蛋白', String(est[1]), '--碳水', String(est[2]), '--脂肪', String(est[3]), '--膳食纤维', String(est[4]),
    ...source, '--自检-触发第二次', 'false', ...portion, ...ex];
  return ok(args, env);
}

function served(dir, name, time, env) {
  return ok(['product', 'add', '--data-dir', dir, '--产品', name, '--发生时间', time, '--时间来源', '用户说明'], env);
}

// ---------- 1～3：三句的各情况 ----------
test('早餐蛋白纤维都低：蛋白句、纤维句（产品句并入）+ 能量句；产品句与 MEAL_ADVICE_SENTENCES 逐字一致', (root) => {
  const dir = path.join(root, '甲');
  const env = { BWH_NOW: D + 'T09:30:00+08:00' };
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const r = meal(dir, '早餐', '包子豆浆', [452, 18, 55, 16, 3], ['--主食', '1', '--发生时间', D + 'T08:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  assert.ok(Array.isArray(稿) && 稿.length === 3, '三句：' + JSON.stringify(稿));
  assert.strictEqual(稿[0], SHORT.蛋白_产品);
  assert.strictEqual(稿[1], SHORT.纤维_产品);
  assert.ok(ENERGY_RE.test(稿[2]), '能量句带这一餐比较 + 已记 / 还剩：' + 稿[2]);
  assert.strictEqual(稿[0], SENT.深蓝.条件句, '产品句并入后和定稿 v0.2 的逐字句一致');
  assert.strictEqual(稿[1], SENT.浅蓝.条件句);
  assert.ok(r.建议.结果 === '已建议' && r.建议.单子.length === 2);
  // 不再有的段
  for (const bad of ['【这一餐】', '【今天的能量】', '【今天到现在】', '【深蓝 / 浅蓝】', '【接下来怎么吃】', '搭配：', '免责声明']) {
    assert.ok(!稿.some((l) => l.includes(bad)), '回复稿不出现旧段「' + bad + '」');
  }
});

test('午餐两项都够：蛋白、纤维各一句够了句（不再合并），加能量句；单餐建议「无」', (root) => {
  const dir = path.join(root, '乙');
  const env = { BWH_NOW: D + 'T12:30:00+08:00' };
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], { BWH_NOW: D + 'T08:00:00+08:00' }).能量槽;
  meal(dir, '早餐', '大早餐', [slot.所选.下沿 + 100, slot.蛋白.下限 + 20, 60, 10, slot.纤维下限 + 3], ['--蛋白类', '2', '--主食', '1', '--发生时间', D + 'T08:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: D + 'T08:30:00+08:00' });
  const r = meal(dir, '午餐', '鸡腿饭青菜', [680, slot.蛋白.下限 + 25, 70, 20, slot.纤维下限 + 2], ['--蛋白类', '1', '--主食', '1', '--蔬菜', '1', '--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  assert.deepStrictEqual([稿[0], 稿[1]], [MEAL_ENOUGH.蛋白, MEAL_ENOUGH.纤维], '够了句各一行，按蛋白 → 纤维');
  assert.ok(ENERGY_RE.test(稿[2]), '能量句：' + 稿[2]);
  assert.strictEqual(r.建议.结果, '无');
});

test('一项够一项低：够了句在前（蛋白）、产品句在后（浅蓝），顺序按蛋白 → 纤维', (root) => {
  const dir = path.join(root, '丙');
  const env = { BWH_NOW: D + 'T12:30:00+08:00' };
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const r = meal(dir, '午餐', '一项够', [500, 45, 50, 12, 0], ['--蛋白类', '1', '--主食', '1', '--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  assert.deepStrictEqual([稿[0], 稿[1]], [MEAL_ENOUGH.蛋白, SENT.浅蓝.条件句]);
});

// ---------- 4～5：上限、过敏 ----------
test('深蓝已记到每日推荐量：蛋白句不带产品从句（只说从饭菜里补），浅蓝照常；挡下的带错误码', (root) => {
  const dir = path.join(root, '丁');
  const env = { BWH_NOW: D + 'T12:30:00+08:00' };
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const cap = JSON.parse(readSkill('config/calc.json')).每日推荐量.深蓝;
  const serveEnv = { BWH_NOW: D + 'T12:00:00+08:00' };
  for (let i = 1; i <= cap; i++) served(dir, '深蓝', D + 'T' + ('0' + (8 + i)).slice(-2) + ':30:00+08:00', serveEnv);
  const r = meal(dir, '午餐', '低蛋白午餐', [500, 10, 60, 12, 3], ['--主食', '1', '--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  assert.strictEqual(稿[0], SHORT.蛋白_食物, '深蓝被挡（已记到推荐量）→ 蛋白句只说从饭菜里补');
  assert.strictEqual(稿[1], SENT.浅蓝.条件句);
  assert.strictEqual(r.建议.挡下的[0].挡, 'daily_recommended', '挡下的带错误码给助手用');
  for (const bad of ['上限', '记满', '不再加', '不再建议', '今天已经喝了']) assert.ok(!稿.join('').includes(bad), '回复稿不出现：「' + bad + '」');
});

test('乳过敏不再分支（0.3.15）：蛋白、纤维的产品句照出，无 allergy_conflict', (root) => {
  const dir = path.join(root, '戊');
  const env = { BWH_NOW: D + 'T12:30:00+08:00' };
  ok(profileArgs(dir, ['--过敏-乳', 'true']), { BWH_NOW: D + 'T08:00:00+08:00' });
  const r = meal(dir, '午餐', '低蛋白午餐', [500, 10, 60, 12, 3], ['--主食', '1', '--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明'], env);
  assert.deepStrictEqual([r.回复稿[0], r.回复稿[1]], [SENT.深蓝.条件句, SENT.浅蓝.条件句], '深蓝、浅蓝两条照常给（过敏不再挡）');
  assert.strictEqual(r.建议.挡下的.length, 0, '没有 allergy_conflict 这道了');
});

// ---------- 6：晚餐（按全天判） ----------
test('晚餐：蛋白、纤维句是全天口径（缺口在 → 全天句 + 产品），能量句只说全天已记 / 还剩；全天建议写入', (root) => {
  const dir = path.join(root, '己');
  const evening = { BWH_NOW: D + 'T20:00:00+08:00' };
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const r = meal(dir, '晚餐', '缺口晚餐', [400, 10, 50, 10, 3], ['--主食', '1', '--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明'], evening);
  const 稿 = r.回复稿;
  assert.strictEqual(稿[0], SHORT.全天蛋白_产品, '全天蛋白句：' + 稿[0]);
  assert.strictEqual(稿[1], SHORT.全天纤维_产品, '全天纤维句：' + 稿[1]);
  assert.ok(ENERGY_ALLODAY_RE.test(稿[2]), '晚餐能量句不比「这一餐」：' + 稿[2]);
  assert.strictEqual(r.全天建议.结果, '已写入', '晚餐后全天产品建议照写账本');
  assert.ok(!稿.some((l) => l.includes('【')), '没有段标题');
});

// ---------- 7：加餐、产品打卡 ----------
test('加餐只有能量一句（今天已记 / 还剩）；产品打卡没有回复稿字段', (root) => {
  const dir = path.join(root, '庚');
  const env = { BWH_NOW: D + 'T15:30:00+08:00' };
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const r = meal(dir, '加餐', '一根香蕉', [90, 1, 23, 0, 3], ['--水果', '1', '--发生时间', D + 'T15:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  assert.strictEqual(稿.length, 1, '加餐只有能量句：' + JSON.stringify(稿));
  assert.ok(ENERGY_ALLODAY_RE.test(稿[0]), '能量句：' + 稿[0]);
  assert.ok(!稿.some((l) => l.includes('深蓝') || l.includes('浅蓝') || l.includes('蛋白') || l.includes('膳食纤维')), '加餐不出蛋白 / 纤维句');
  // 窗口外的产品打卡：没有回复稿字段（v1.0 §4.2 的回复稿只有记了一份、记在几点、不对可以改）
  const p = served(dir, '深蓝', D + 'T16:30:00+08:00', { BWH_NOW: D + 'T16:30:00+08:00' });
  assert.strictEqual(p.回复稿, undefined, '产品打卡不带回复稿');
  assert.ok(p.算在 && p.记在几点, '产品打卡带算在、记在几点');
});

// ---------- 8：睡前 ----------
test('睡前（不判单餐线）：只有能量句', (root) => {
  const dir = path.join(root, '辛');
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const evening = { BWH_NOW: D + 'T20:00:00+08:00' };
  const night = { BWH_NOW: D + 'T22:30:00+08:00' };
  const r1 = meal(dir, '晚餐', '缺口晚餐', [400, 10, 50, 10, 3], ['--主食', '1', '--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明'], evening);
  assert.strictEqual(r1.全天建议.结果, '已写入');
  const r2 = meal(dir, '睡前', '睡前一小口', [0, 0, 0, 0, 0], ['--发生时间', D + 'T22:00:00+08:00', '--时间来源', '用户说明'], night);
  const 稿 = r2.回复稿;
  assert.strictEqual(稿.length, 1, '睡前只有能量句：' + JSON.stringify(稿));
  assert.ok(ENERGY_ALLODAY_RE.test(稿[0]));
});

// ---------- 9：补发 ----------
test('补发昨天：没有日期行、没有「今天已记」；蛋白纤维句照给、建议「无」、饮食建议不写', (root) => {
  const dir = path.join(root, '壬');
  const env = { BWH_NOW: D + 'T08:30:00+08:00' };
  ok(profileArgs(dir), env);
  const r = meal(dir, '早餐', '昨天的早饭', [720, 20, 80, 22, 5], ['--主食', '2', '--发生时间', '2026-12-02T08:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  assert.ok(!稿.some((l) => l.includes('只做分析') || l.includes('补的是')), '补发日期行删了（哪天哪一餐由确认句说）');
  assert.ok(!稿.some((l) => ENERGY_ALLODAY_RE.test(l)), '补发不出「今天已记」');
  assert.ok(稿.some((l) => l === MEAL_ENOUGH.蛋白 || l === SHORT.蛋白_产品 || l === SHORT.蛋白_食物), '蛋白句照给');
  assert.strictEqual(r.建议.结果, '无');
  assert.ok(r.建议.原因.includes('补发'));
  assert.strictEqual(r.饮食建议.结果, '没有写入', '补发不写面板的接下来怎么吃块');
  const sug = ok(['list', '--data-dir', dir, '--类型', '饮食建议']).记录;
  assert.strictEqual(sug.length, 0, '饮食建议.jsonl 没有写入');
});

// ---------- 10：没档案 ----------
test('没有档案：蛋白不判不出句，纤维句照给（产品照判）；能量句两句都拿不到就不出', (root) => {
  const dir = path.join(root, '癸');
  const env = { BWH_NOW: D + 'T12:30:00+08:00' };
  const r = meal(dir, '午餐', '无档案午餐', [500, 10, 60, 12, 3], ['--主食', '1', '--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  assert.strictEqual(稿[0], SENT.浅蓝.条件句, '只有纤维句（蛋白没判）：' + JSON.stringify(稿));
  assert.strictEqual(r.建议.单子.length, 1);
  assert.strictEqual(r.建议.单子[0].产品, '浅蓝');
  assert.ok(r.建议.未判.some((x) => x.线 === '蛋白'), '未判里写蛋白');
});

// ---------- 11：correct ----------
test('correct 改高蛋白纤维：回复稿跟着变（够了句）；晚餐后拍浅蓝：产品打卡没有回复稿、全天建议照写', (root) => {
  const dir = path.join(root, '子');
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], { BWH_NOW: D + 'T08:00:00+08:00' }).能量槽;
  const morning = { BWH_NOW: D + 'T09:30:00+08:00' };
  const r1 = meal(dir, '早餐', '低蛋白早餐', [400, 10, 50, 10, 3], ['--主食', '1', '--发生时间', D + 'T08:00:00+08:00', '--时间来源', '用户说明'], morning);
  const sugId = r1.建议.记录编号;
  assert.ok(sugId, '早餐触发了单餐建议');
  const c1 = ok(['correct', '--data-dir', dir, '--id', r1.记录.id, '--蛋白', '40', '--膳食纤维', String(slot.纤维下限 + 3), '--蛋白类', '2'], morning);
  const 稿1 = c1.回复稿;
  assert.strictEqual(稿1[0], MEAL_ENOUGH.蛋白, '更正后蛋白够了：' + 稿1[0]);
  assert.strictEqual(稿1[1], MEAL_ENOUGH.纤维, '纤维够了：' + 稿1[1]);
  assert.strictEqual(c1.建议复查.撤回了.length, 1, '旧建议撤回');
  assert.strictEqual(c1.建议复查.撤回了[0].编号, sugId);
  const evening = { BWH_NOW: D + 'T20:30:00+08:00' };
  const r2 = meal(dir, '晚餐', '缺口晚餐', [400, 10, 50, 10, 3], ['--主食', '1', '--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明'], evening);
  // 晚餐缺口在，但深蓝当天已经提过一次（早餐那条建议虽然撤回，「提过」含已取消的历史——每款一天最多提一次）：
  // 全天建议不落账，挡下的带 already_mentioned 给助手看
  assert.strictEqual(r2.全天建议.结果, '没有写入');
  assert.strictEqual(r2.全天建议.挡下的[0].挡, 'already_mentioned');
  const p1 = served(dir, '浅蓝', D + 'T20:00:00+08:00', evening);
  assert.strictEqual(p1.全天建议.结果, '没有写入', '晚餐后拍浅蓝：蛋白缺口还在但深蓝已提过，不落账');
  assert.strictEqual(p1.回复稿, undefined, '产品打卡不再带全天状态行回复稿（v1.0 §4.2）');
  assert.ok(p1.算在 && p1.记在几点, '产品打卡带算在、记在几点（不对可以改）');
});

// ---------- 12：措辞约束（源码扫描 + 句式一致性） ----------
test('措辞约束：reply.js 无禁词；偏少句 + 产品从句与 panel.MEAL_ADVICE_SENTENCES 逐字一致；无上限话术', (root) => {
  const replySrc = fs.readFileSync(P.join(h.SKILL_DIR, 'scripts', 'lib', 'reply.js'), 'utf8');
  for (const bad of ['底线', '便秘', '通便', '排便', '减重', '上限', '记满', '不再加', '不再建议', '今天已经喝了', '睡前一小时', '随餐、饭后']) {
    assert.ok(!replySrc.includes(bad), 'reply.js 不出现「' + bad + '」');
  }
  assert.ok(!/约 \d+ 千卡/.test(replySrc), 'reply.js 不写死千卡数值');
  assert.ok(!/\d+ 克[，。]/.test(replySrc.replace(/（肉、鱼、蛋或豆腐）/, '')), 'reply.js 不写死克数');
  // 偏少句 + 产品从句 === 定稿 v0.2 §3.2 的逐字句（panel.js 单一出处）
  assert.strictEqual(REPLY_LIB.nutrientLine({ 营养素: '蛋白', 状态: '偏少', 产品: true, 全天: false }), PANEL_LIB.MEAL_ADVICE_SENTENCES.深蓝.条件句);
  assert.strictEqual(REPLY_LIB.nutrientLine({ 营养素: '纤维', 状态: '偏少', 产品: true, 全天: false }), PANEL_LIB.MEAL_ADVICE_SENTENCES.浅蓝.条件句);
  assert.strictEqual(REPLY_LIB.nutrientLine({ 营养素: '蛋白', 状态: '偏少', 产品: false, 全天: false }), SHORT.蛋白_食物);
  assert.strictEqual(REPLY_LIB.nutrientLine({ 营养素: '蛋白', 状态: '够了', 全天: false }), MEAL_ENOUGH.蛋白);
  assert.strictEqual(REPLY_LIB.nutrientLine({ 营养素: '蛋白', 状态: '够了', 全天: true }), ALLDAY_ENOUGH.蛋白);
  assert.strictEqual(REPLY_LIB.nutrientLine({ 营养素: '纤维', 状态: null, 产品: true, 全天: false }), null, '判不出不出句');
  // 能量句：槽词映射与已记 / 还剩 / 超出
  assert.strictEqual(REPLY_LIB.energySentence({ 槽词: '在槽里', 全天能量: 1200, 上沿: 1500 }), '这一餐能量在范围里，今天已记约 1200 千卡，还剩约 300 千卡。');
  assert.strictEqual(REPLY_LIB.energySentence({ 槽词: '溢出', 全天能量: 1600, 上沿: 1500 }), '这一餐能量多了一些，今天已记约 1600 千卡，已超出约 100 千卡。');
  assert.strictEqual(REPLY_LIB.energySentence({ 槽词: '没满', 全天能量: 900, 上沿: 1500 }), '这一餐能量少了一些，今天已记约 900 千卡，还剩约 600 千卡。');
  assert.strictEqual(REPLY_LIB.energySentence({ 槽词: null, 全天能量: 900, 上沿: 1500 }), '今天已记约 900 千卡，还剩约 600 千卡。', '没有槽词（加餐 / 晚餐 / 判不出）只有已记 / 还剩');
  assert.strictEqual(REPLY_LIB.energySentence({ 槽词: null, 全天能量: null, 上沿: null }), null, '都拿不到就不出');
});

// ---------- 13：接下来怎么吃（面板块） ----------
test('接下来怎么吃随 meal add 写进 data/饮食建议.jsonl（面板块）；行 ≤2、不出产品、不出克数千卡；重建逐字节一致', (root) => {
  const dir = path.join(root, '丑');
  const env = { BWH_NOW: D + 'T09:30:00+08:00' };
  ok(profileArgs(dir), env);
  const r = meal(dir, '早餐', '低蛋白早餐', [400, 10, 50, 10, 3], ['--主食', '1', '--发生时间', D + 'T08:00:00+08:00', '--时间来源', '用户说明'], env);
  assert.strictEqual(r.饮食建议.结果, '已写入');
  assert.ok(r.饮食建议.行.length <= 2, '最多 2 行');
  assert.ok(r.饮食建议.行.every((l) => !l.includes('深蓝') && !l.includes('浅蓝')), '食物行不出现产品');
  assert.ok(r.饮食建议.行.every((l) => !/克|千卡/.test(l)), '只说食物类别和份数，不说克数千卡');
  // 回复稿里不再有这一段（#10 删【接下来怎么吃】）
  assert.ok(!r.回复稿.some((l) => l.includes('接下来怎么吃')), '回复稿不带接下来怎么吃');
  const dataFile = P.join(ud(dir), '派生', '查看页数据.js');
  const before = fs.readFileSync(dataFile, 'utf8');
  ok(['view', '--data-dir', dir], env);
  const after = fs.readFileSync(dataFile, 'utf8');
  assert.strictEqual(before, after, '重建查看页数据逐字节一致');
});

test('三项都到位：面板块写「今天三项都够了，下一餐照常吃」；记一餐全程不出现 advice add 命令', (root) => {
  const dir = path.join(root, '寅');
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], { BWH_NOW: D + 'T08:00:00+08:00' }).能量槽;
  const env = { BWH_NOW: D + 'T12:30:00+08:00' };
  const r = meal(dir, '午餐', '都在线上的午餐', [slot.所选.下沿 + 200, slot.蛋白.下限 + 40, 70, 15, slot.纤维下限 + 5], ['--蛋白类', '2', '--主食', '1', '--蔬菜', '1', '--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明'], env);
  assert.strictEqual(r.饮食建议.结果, '已写入');
  assert.deepStrictEqual(r.饮食建议.行, [NEXT.都够了], '三项到位只有这一句（v1.0 §6.2）');
  assert.ok(!r.回复稿.some((l) => l.includes('都够了') || l.includes('都到位')), '面板句不进回复稿');
  const help = ok(['help'], env);
  assert.ok(!help.命令.some((c) => c.命令.startsWith('advice')), '没有 advice 命令');
});

// ---------- 14：写法 ----------
test('写法：正文就是 2～3 句；千卡取到十位、都带约；没有方向句、没有免责声明；回复稿不含开头确认', (root) => {
  const dir = path.join(root, '卯');
  const env = { BWH_NOW: D + 'T09:30:00+08:00' };
  ok(profileArgs(dir), env);
  const r = meal(dir, '早餐', '低蛋白早餐', [433, 18.6, 55, 16, 3], ['--主食', '1', '--发生时间', D + 'T08:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  assert.ok(稿.length >= 2 && 稿.length <= 3, '正文 2～3 句：' + JSON.stringify(稿));
  assert.ok(!稿.some((l) => l.startsWith('【')), '没有段标题');
  assert.ok(稿.some((l) => l.includes('约 430 千卡')), '千卡取到十位：' + JSON.stringify(稿));
  assert.ok(!稿.some((l) => ['后面几餐正常吃。', '晚餐正常吃。', '今天到这儿就好。', '后面清淡点就好。'].some((d) => l.endsWith(d))), '方向句删了');
  assert.ok(!稿.some((l) => l.includes('健康科普') || l.includes('诊疗建议')), '记一餐回复不带免责声明');
  assert.ok(!稿[0].includes('已记') && !稿[0].includes('记在'), '开头确认留给助手');
});

// ---------- 15：速查文本 ----------
test('速查文本：有「照抄 回复稿」那段；产品卡同步；帮助文本提到回复稿', (root) => {
  const 速查 = readSkill('references/记一餐速查.md');
  assert.ok(速查.includes('照抄 `回复稿`'), '速查有照抄回复稿');
  assert.ok(速查.includes('不改写、不删句、不调换顺序'), '速查有照抄规则全文（0.3.16 起是「句」不是「段」）');
  assert.ok(!速查.includes('不改写、不删段'), '旧的「删段」说法换掉了');
  assert.ok(!速查.includes('advice add'), '速查不再提 advice add');
  const 产品卡 = readSkill('project/产品卡.md');
  // 0.3.16 起产品回复不带回复稿（v1.0 §4.2：记了一份、记在几点、不对可以改）——产品卡不再有「照抄 回复稿」
  assert.ok(!产品卡.includes('照抄 `回复稿`'), '产品卡不再承诺照抄回复稿（产品回复没有回复稿）');
  assert.ok(产品卡.includes('回复里**没有**「全天蛋白还没到目标」这类全天状态行'), '产品卡写明回复不带全天状态行');
  const bwSrc = fs.readFileSync(P.join(h.SKILL_DIR, 'scripts', 'bw.js'), 'utf8');
  assert.ok(bwSrc.includes('回复稿'), 'bw.js 帮助写了回复稿');
  const skill = readSkill('SKILL.md');
  assert.ok(skill.includes('回复稿'), 'SKILL.md 提到回复稿');
});

// ---------- 16：照片整份兜底句（已删） ----------
test('照片按整份估不再出兜底句（0.3.16 删）；文字 / 吃过的记录同样没有', (root) => {
  const dir = path.join(root, '照片兜底');
  const env = { BWH_NOW: D + 'T12:30:00+08:00' };
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const img = path.join(root, '午饭.jpg');
  fs.writeFileSync(img, h.makeJpeg('2026:12:03 12:00:00', 'reply-fallback'));
  const full = meal(dir, '午餐', '鸡腿饭', [650, 30, 70, 18, 5], ['--蛋白类', '1', '--主食', '1', '--蔬菜', '1', '--来源', '照片', '--照片', img], env);
  assert.ok(!full.回复稿.some((l) => l.includes('按照片里的量估')), '兜底句删了');
  const img2 = path.join(root, '晚饭吃过.jpg');
  fs.writeFileSync(img2, h.makeJpeg('2026:12:03 18:00:00', 'reply-no-fallback'));
  const eaten = meal(dir, '晚餐', '鸡腿饭', [350, 16, 35, 10, 3], ['--蛋白类', '0.5', '--主食', '0.5', '--来源', '照片', '--照片', img2, '--份量状态', '吃过', '--进食比例', '0.5', '--份量依据', '拍照前已吃约一半', '--发生时间', D + 'T18:00:00+08:00', '--时间来源', '用户说明'], env);
  assert.ok(!eaten.回复稿.some((l) => l.includes('按照片里的量估')));
  const textMeal = meal(dir, '加餐', '苹果', [80, 0, 20, 0, 2], ['--水果', '1', '--发生时间', D + 'T15:00:00+08:00', '--时间来源', '用户说明'], env);
  assert.ok(!textMeal.回复稿.some((l) => l.includes('按照片里的量估')));
});

t.done();
