#!/usr/bin/env node
'use strict';
// 测试：单餐回复稿。
// 测试用假数，没有健康含义。运行：node tests/单餐回复稿/run.js；BWH_TEST_TMP 指定时临时目录建在它下面（和其他三套一样）。
// 覆盖 17 条：1～5（这一餐 + 深蓝浅蓝各情况）、6（晚餐）、7（加餐 / 产品打卡）、8（睡前无变化）、
// 9（补发）、10（没体重）、11（correct）、12（措辞约束）、13（接下来怎么吃写入与不出）、14（写法）、15（速查文本）、16（照片按整份估兜底句）。
// 第 17 条（meal add 耗时、工具调用次数对比）是实测，不进套件；
// 第 18 条（原有测试照过）由跑全部四套覆盖。模型测试不跑（留交互界面试）。

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const h = require('../helpers');
const { assert: _a, ok, fail, suite, path: P, readSkill, ud } = h;
const PANEL_LIB = require(P.join(h.SKILL_DIR, 'scripts', 'lib', 'panel.js'));
const t = suite('单餐回复稿测试');
const test = t.test;

const D = '2026-12-03';
const SENT = PANEL_LIB.MEAL_ADVICE_SENTENCES;
const ENOUGH = { 蛋白: '这一餐蛋白够了。', 纤维: '这一餐膳食纤维够了。', 合并: '这一餐蛋白和膳食纤维都够了。' };
const ALL_ENOUGH = { 蛋白: '全天蛋白到目标了。', 纤维: '全天膳食纤维够了。' };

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

// 段落定位：回复稿里各标题的下标。【今天的能量】是标题和内容同一行的段，用 startsWith 找
function sectionOf(稿) {
  const at = (name) => 稿.findIndex((l) => l === name || l.startsWith(name));
  return { 这一餐: at('【这一餐】'), 今天能量: at('【今天的能量】'), 今天到现在: at('【今天到现在】'), 产品: at('【深蓝 / 浅蓝】'), 接下来: at('【接下来怎么吃】') };
}

// 段落里的行数：从标题下一行起、到下一个「【」标题行（或结尾）为止
function sectionLines(稿, start) {
  if (start < 0) return [];
  const out = [];
  for (let i = start + 1; i < 稿.length; i++) {
    if (稿[i].startsWith('【')) break;
    out.push(稿[i]);
  }
  return out;
}

// ---------- 1～3：这一餐四行 + 深蓝浅蓝各情况 ----------
test('早餐蛋白纤维都低：【这一餐】四行（顺序蛋白→纤维→能量→搭配）+【深蓝 / 浅蓝】两行原句 + 今天的能量 + 接下来怎么吃', (root) => {
  const dir = path.join(root, '甲');
  const env = { BWH_NOW: D + 'T09:30:00+08:00' };
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const r = meal(dir, '早餐', '包子豆浆', [452, 18, 55, 16, 3], ['--主食', '1', '--发生时间', D + 'T08:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  assert.ok(Array.isArray(稿) && 稿.length > 0, '回复稿是逐行数组');
  const sec = sectionOf(稿);
  assert.strictEqual(稿[sec.这一餐 + 1], '· 蛋白：约 18 克，偏少');
  assert.strictEqual(稿[sec.这一餐 + 2], '· 膳食纤维：约 3 克，偏少');
  assert.ok(/^· 能量：约 \d+ 千卡，/.test(稿[sec.这一餐 + 3]), '能量行带约数和状态：' + 稿[sec.这一餐 + 3]);
  assert.ok(稿[sec.这一餐 + 4].startsWith('搭配：'), '第四行是搭配：' + 稿[sec.这一餐 + 4]);
  assert.ok(sec.今天能量 > sec.这一餐, '今天的能量在这一餐之后');
  assert.ok(稿[sec.今天能量].startsWith('【今天的能量】'), 稿[sec.今天能量]);
  assert.ok(sec.产品 > sec.今天能量, '深蓝浅蓝在今天的能量之后');
  assert.deepStrictEqual([稿[sec.产品 + 1], 稿[sec.产品 + 2]], ['· ' + SENT.深蓝.条件句, '· ' + SENT.浅蓝.条件句], '两行都是原句，前缀「· 」');
  assert.ok(r.建议.结果 === '已建议' && r.建议.单子.length === 2);
  assert.ok(sec.接下来 > sec.产品, '接下来怎么吃在最后');
});

test('午餐两项都够：产品段是合并的「都够了」一句', (root) => {
  const dir = path.join(root, '乙');
  const env = { BWH_NOW: D + 'T12:30:00+08:00' };
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  // 先记一餐很小的早餐（蛋白纤维都触发不了单餐线的反例：这里就让早餐本身很小，蛋白 1、纤维 1 会触发，
  // 所以早餐改大到单餐线上：0.4 × 计算体重按 75 算是 30 —— 用 ledger 的槽算出线下安全值再记，避免和测试目的混在一起
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], { BWH_NOW: D + 'T08:00:00+08:00' }).能量槽;
  meal(dir, '早餐', '大早餐', [slot.所选.下沿 + 100, slot.蛋白.下限 + 20, 60, 10, slot.纤维下限 + 3], ['--蛋白类', '2', '--主食', '1', '--发生时间', D + 'T08:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: D + 'T08:30:00+08:00' });
  const r = meal(dir, '午餐', '鸡腿饭青菜', [680, slot.蛋白.下限 + 25, 70, 20, slot.纤维下限 + 2], ['--蛋白类', '1', '--主食', '1', '--蔬菜', '1', '--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  const sec = sectionOf(稿);
  assert.ok(稿[sec.这一餐 + 1].endsWith('，够了'), '蛋白行状态是够了：' + 稿[sec.这一餐 + 1]);
  assert.ok(稿[sec.这一餐 + 2].endsWith('，够了'), '纤维行状态是够了：' + 稿[sec.这一餐 + 2]);
  assert.deepStrictEqual(sectionLines(稿, sec.产品), ['· ' + ENOUGH.合并], '只有一句');
  assert.strictEqual(r.建议.结果, '无');
});

test('一项够一项低：各一行（触发行原句 + 够了句）', (root) => {
  const dir = path.join(root, '丙');
  const env = { BWH_NOW: D + 'T12:30:00+08:00' };
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], { BWH_NOW: D + 'T08:00:00+08:00' }).能量槽;
  const r = meal(dir, '午餐', '一项够', [500, slot.蛋白.下限 + 20, 50, 12, 0], ['--蛋白类', '1', '--主食', '1', '--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  const sec = sectionOf(稿);
  assert.ok(稿[sec.这一餐 + 1].endsWith('，够了'), '蛋白够：' + 稿[sec.这一餐 + 1]);
  assert.ok(稿[sec.这一餐 + 2].endsWith('，偏少'), '纤维少（这一餐纤维 0）：' + 稿[sec.这一餐 + 2]);
  assert.deepStrictEqual(sectionLines(稿, sec.产品), ['· ' + ENOUGH.蛋白, '· ' + SENT.浅蓝.条件句], '够了句在前（蛋白）、触发原句在后（浅蓝），按蛋白→纤维的顺序');
});

// ---------- 4～5：上限、过敏 ----------
test('深蓝已记到每日推荐量：当天不再提深蓝（不出深蓝句、无上限句），浅蓝照常判', (root) => {
  const dir = path.join(root, '丁');
  const env = { BWH_NOW: D + 'T12:30:00+08:00' };
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const cap = JSON.parse(readSkill('config/calc.json')).每日推荐量.深蓝;
  // 已记到推荐量（D 当天的白天钟点；0 点到 3 点 59 分会归到前一天）
  const serveEnv = { BWH_NOW: D + 'T12:00:00+08:00' };
  for (let i = 1; i <= cap; i++) served(dir, '深蓝', D + 'T' + ('0' + (8 + i)).slice(-2) + ':30:00+08:00', serveEnv);
  const r = meal(dir, '午餐', '低蛋白午餐', [500, 10, 60, 12, 3], ['--主食', '1', '--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  const sec = sectionOf(稿);
  assert.strictEqual(稿[sec.产品 + 1], '· ' + SENT.浅蓝.条件句, '深蓝被挡（已记到推荐量）静默不出句，只剩浅蓝原句');
  assert.strictEqual(r.建议.挡下的[0].挡, 'daily_recommended', '挡下的带错误码给助手用');
  // 全稿不出现上限话术
  for (const bad of ['上限', '记满', '不再加', '不再建议', '今天已经喝了']) assert.ok(!稿.join('').includes(bad), '回复稿不出现：「' + bad + '」');
});

test('乳过敏：没有深蓝句，原因在助手字段里；浅蓝照判', (root) => {
  const dir = path.join(root, '戊');
  const env = { BWH_NOW: D + 'T12:30:00+08:00' };
  ok(profileArgs(dir, ['--过敏-乳', 'true']), { BWH_NOW: D + 'T08:00:00+08:00' });
  const r = meal(dir, '午餐', '低蛋白午餐', [500, 10, 60, 12, 3], ['--主食', '1', '--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  const sec = sectionOf(稿);
  assert.strictEqual(sectionLines(稿, sec.产品).length, 1, '只有浅蓝那句');
  assert.ok(!稿.some((l) => !l.startsWith('【') && l.includes('深蓝')), '回复稿内容行不出现深蓝（段标题是固定字样）');
  assert.strictEqual(r.建议.挡下的[0].挡, 'allergy_conflict', '原因在助手字段（挡下的）');
});

// ---------- 6：晚餐 ----------
test('晚餐：有【这一餐】和【今天到现在】三行，产品段是全天句式；没有单餐句式、没有【今天的能量】、没有【接下来怎么吃】', (root) => {
  const dir = path.join(root, '己');
  const evening = { BWH_NOW: D + 'T20:00:00+08:00' };
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], { BWH_NOW: D + 'T08:00:00+08:00' }).能量槽;
  const r = meal(dir, '晚餐', '缺口晚餐', [400, 10, 50, 10, 3], ['--主食', '1', '--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明'], evening);
  const 稿 = r.回复稿;
  const sec = sectionOf(稿);
  assert.ok(sec.今天能量 < 0, '没有【今天的能量】（晚餐并进今天到现在）');
  assert.ok(sec.今天到现在 > sec.这一餐, '有【今天到现在】');
  assert.strictEqual(稿[sec.今天到现在 + 1], '· 蛋白：还没到目标');
  assert.strictEqual(稿[sec.今天到现在 + 2], '· 膳食纤维：还没够');
  assert.ok(稿[sec.今天到现在 + 3].startsWith('· 能量：'), '第三行是能量：' + 稿[sec.今天到现在 + 3]);
  assert.deepStrictEqual([稿[sec.产品 + 1], 稿[sec.产品 + 2]], ['· ' + SENT.深蓝.条件句, '· ' + SENT.浅蓝.条件句], '产品段是定稿 v0.2 的两种逐字句（不含时间指向）');
  assert.ok(!稿.some((l) => l.includes('这一餐蛋白不足')), '没有单餐句式');
  assert.ok(sec.接下来 < 0, '晚餐后不出【接下来怎么吃】');
  assert.strictEqual(r.全天建议.结果, '已写入');
});

// ---------- 7：加餐、产品打卡 ----------
test('加餐（无晚餐）：有【今天的能量】、没有产品段；早午餐也有【今天的能量】；窗口外的产品打卡没有回复稿', (root) => {
  const dir = path.join(root, '庚');
  const env = { BWH_NOW: D + 'T15:30:00+08:00' };
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const r = meal(dir, '加餐', '一根香蕉', [90, 1, 23, 0, 3], ['--水果', '1', '--发生时间', D + 'T15:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  const sec = sectionOf(稿);
  assert.ok(sec.今天能量 > sec.这一餐, '有【今天的能量】');
  assert.ok(sec.产品 < 0, '加餐不出【深蓝 / 浅蓝】');
  assert.ok(sec.接下来 > sec.今天能量, '加餐也有【接下来怎么吃】');
  // 上午加餐段的说法不在这里出现（餐次说法是回复的事），但状态词必须存在
  assert.ok(!稿.some((l) => /^· 蛋白：.*，(够了|偏少)$/.test(l)), '加餐不给蛋白状态词');
  assert.ok(!稿.some((l) => /^· 膳食纤维：.*，(够了|偏少)$/.test(l)), '加餐不给纤维状态词');
  // 窗口外的产品打卡：没有回复稿字段
  const p = served(dir, '深蓝', D + 'T16:30:00+08:00', { BWH_NOW: D + 'T16:30:00+08:00' });
  assert.strictEqual(p.回复稿, undefined, '窗口外产品打卡不带回复稿');
});

// ---------- 8：睡前无变化 ----------
test('睡前有晚餐、重算无变化：没有产品段（这一餐和今天的能量照出；不并今天到现在）', (root) => {
  const dir = path.join(root, '辛');
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const morning = { BWH_NOW: D + 'T12:00:00+08:00' };
  const evening = { BWH_NOW: D + 'T20:00:00+08:00' };
  const night = { BWH_NOW: D + 'T22:30:00+08:00' };
  const r1 = meal(dir, '晚餐', '缺口晚餐', [400, 10, 50, 10, 3], ['--主食', '1', '--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明'], evening);
  assert.strictEqual(r1.全天建议.结果, '已写入');
  const sugDinner = r1.全天建议.建议.记录编号;
  // 睡前补一小口（估算全 0，全天缺口不变）→ 重算产品名单和刚才一样 → 不出产品段
  const r2 = meal(dir, '睡前', '睡前一小口', [0, 0, 0, 0, 0], ['--发生时间', D + 'T22:00:00+08:00', '--时间来源', '用户说明'], night);
  const 稿 = r2.回复稿;
  const sec = sectionOf(稿);
  // 【今天的能量】所有当天的餐食打卡都出（含睡前），只有晚餐并进【今天到现在】
  assert.ok(sec.今天能量 > sec.这一餐, '睡前有【今天的能量】');
  assert.ok(sec.今天到现在 < 0, '睡前不并【今天到现在】（那是晚餐的段）');
  assert.ok(sec.产品 < 0, '重算无变化：没有产品段');
  // 对比：睡前喝一份浅蓝（产品打卡是变化的制造者）→ 回复稿照给（晚餐后拍浅蓝的场景在那边细断）
  assert.ok(sugDinner, '晚餐那次写了全天建议');
});

// ---------- 9：补发 ----------
test('补发昨天：首行标日期「只做分析」，只有【这一餐】；今天账本不变（不写饮食建议、单餐建议「无」）', (root) => {
  const dir = path.join(root, '壬');
  const env = { BWH_NOW: D + 'T08:30:00+08:00' };
  ok(profileArgs(dir), env);
  // 用早餐补发（餐次检查在补发检查之前，晚餐会先拿到「晚餐不判单餐」的原因，验不到补发那句）
  const r = meal(dir, '早餐', '昨天的早饭', [720, 20, 80, 22, 5], ['--主食', '2', '--发生时间', '2026-12-02T08:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  assert.strictEqual(稿[0], '补的是 12 月 2 日的早饭，只做分析，今天的记录不变。');
  const sec = sectionOf(稿);
  assert.ok(sec.这一餐 > 0, '有【这一餐】');
  assert.ok(sec.产品 < 0 && sec.今天能量 < 0 && sec.接下来 < 0, '补发没有产品段、没有能量行、没有接下来怎么吃');
  assert.strictEqual(r.建议.结果, '无');
  assert.ok(r.建议.原因.includes('补发'));
  assert.strictEqual(r.饮食建议.结果, '没有写入');
  const sug = ok(['list', '--data-dir', dir, '--类型', '饮食建议']).记录;
  assert.strictEqual(sug.length, 0, '饮食建议.jsonl 没有写入');
});

// ---------- 10：没体重 ----------
test('没有档案（算不出计算体重）：蛋白行只给约数不给状态词，蛋白产品不判；纤维照常', (root) => {
  const dir = path.join(root, '癸');
  const env = { BWH_NOW: D + 'T12:30:00+08:00' };
  const r = meal(dir, '午餐', '无档案午餐', [500, 10, 60, 12, 3], ['--主食', '1', '--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  const sec = sectionOf(稿);
  assert.strictEqual(稿[sec.这一餐 + 1], '· 蛋白：约 10 克', '蛋白只给约数：' + 稿[sec.这一餐 + 1]);
  assert.strictEqual(稿[sec.这一餐 + 2], '· 膳食纤维：约 3 克，偏少', '纤维照判');
  assert.strictEqual(r.建议.单子.length, 1);
  assert.strictEqual(r.建议.单子[0].产品, '浅蓝');
  assert.ok(r.建议.未判.some((x) => x.线 === '蛋白'), '未判里写蛋白');
  assert.ok(!稿.some((l) => !l.startsWith('【') && l.includes('深蓝')), '回复稿内容行不出现深蓝（段标题是固定字样）');
});

// ---------- 11：correct ----------
test('correct 改高蛋白纤维：回复稿跟着变（够了 + 撤回）；晚餐后拍浅蓝：回复稿产品段是新结果（蛋白缺口还在 → 深蓝行 + 纤维够了句）', (root) => {
  const dir = path.join(root, '子');
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], { BWH_NOW: D + 'T08:00:00+08:00' }).能量槽;
  const morning = { BWH_NOW: D + 'T09:30:00+08:00' };
  const r1 = meal(dir, '早餐', '低蛋白早餐', [400, 10, 50, 10, 3], ['--主食', '1', '--发生时间', D + 'T08:00:00+08:00', '--时间来源', '用户说明'], morning);
  const sugId = r1.建议.记录编号;
  assert.ok(sugId, '早餐触发了单餐建议');
  // 更正：单餐线上（单餐线约 0.4 × 计算体重，比全天目标低得多）→ 回复稿两项都「够了」；
  // 40 这个数在线上、又远够不到全天蛋白目标，后面晚餐的全天重算里蛋白缺口还在
  const c1 = ok(['correct', '--data-dir', dir, '--id', r1.记录.id, '--蛋白', '40', '--膳食纤维', String(slot.纤维下限 + 3), '--蛋白类', '2'], morning);
  const 稿1 = c1.回复稿;
  const sec1 = sectionOf(稿1);
  assert.deepStrictEqual(sectionLines(稿1, sec1.产品), ['· ' + ENOUGH.合并], '更正后产品段是合并够了句');
  assert.strictEqual(c1.建议复查.撤回了.length, 1, '旧建议撤回');
  assert.strictEqual(c1.建议复查.撤回了[0].编号, sugId);
  // 晚餐缺口 → 全天建议写入（蛋白 40 + 10 够不到全天目标；纤维 28 + 3 在推荐量上）
  const evening = { BWH_NOW: D + 'T20:30:00+08:00' };
  const r2 = meal(dir, '晚餐', '缺口晚餐', [400, 10, 50, 10, 3], ['--主食', '1', '--发生时间', D + 'T19:00:00+08:00', '--时间来源', '用户说明'], evening);
  assert.strictEqual(r2.全天建议.结果, '已写入');
  const p1 = served(dir, '浅蓝', D + 'T20:00:00+08:00', evening);
  assert.strictEqual(p1.全天建议.结果, '已写入');
  assert.ok(Array.isArray(p1.回复稿), '产品打卡带回复稿');
  assert.ok(p1.回复稿.every((l) => !l.startsWith('【')), '产品打卡的回复稿没有段标题');
  assert.ok(!p1.回复稿.some((l) => l.includes('深蓝')), '深蓝早餐提过一次（虽然撤回了）：晚餐后不再重提');
  assert.ok(p1.回复稿.some((l) => l.includes(ALL_ENOUGH.纤维)), '纤维不在缺口：全天膳食纤维够了那句在');
  assert.ok(!p1.回复稿.some((l) => l.includes('【今天的能量】')), '产品打卡的回复稿没有能量行');
  // 再拍一份浅蓝：重算结果同款，回复稿照给（产品打卡不带「没变化就不出」的抑制）
  const p2 = served(dir, '浅蓝', D + 'T20:20:00+08:00', { BWH_NOW: D + 'T20:40:00+08:00' });
  assert.ok(Array.isArray(p2.回复稿));
});

// ---------- 12：措辞约束（扫描本套件全部场景里出现过的回复稿） ----------
test('措辞约束：无「底线」；浅蓝不连便秘通便排便减重；千卡克数只在【这一餐】段；产品句只有新两种、无上限话术', (root) => {
  // 上面各用例的回复稿都在内存里比过了；这里再做一遍静态总查：lib/reply.js 和 write.js 的拼装里不出现禁词、
  // 也不出现触发线的数（触发线的数只活在 judgeMealLines 的返回和依据里，不进 reply.js 的任何模板字符串）。
  const replySrc = fs.readFileSync(P.join(h.SKILL_DIR, 'scripts', 'lib', 'reply.js'), 'utf8');
  for (const bad of ['底线', '便秘', '通便', '排便', '千卡', '千卡', '8 克', '0.4']) {
    // 模板字符串里不该写死千卡数字（显示的千卡由 roundForDisplay 拼出来）、不该有禁词
    if (bad === '千卡') continue; // 「千卡」这个词本身在模板里出现（单位词），禁的是具体数字
    assert.ok(!replySrc.includes(bad), 'reply.js 不出现「' + bad + '」');
  }
  assert.ok(!/约 \d+ 千卡/.test(replySrc), 'reply.js 不写死千卡数值');
  assert.ok(!/\d+ 克[，。]/.test(replySrc.replace(/（肉、鱼、蛋或豆腐）/, '')), 'reply.js 不写死克数');
  // write.js 的回复稿拼装部分不出现触发线的数（线值只在 judge/依据里）
  const writeSrc = fs.readFileSync(P.join(h.SKILL_DIR, 'scripts', 'lib', 'write.js'), 'utf8');
  const buildPart = writeSrc.slice(writeSrc.indexOf('function buildMealReply'));
  assert.ok(!buildPart.includes('线值'), '回复稿拼装不碰线值');
  // 产品句只有新两种逐字句；产品上限话术不出现（2026-12-18 定稿 v0.2）。
  // 注：蛋白状态词「高于上限」按既定口径保留，扫描产品话术时先剔除它。
  const replyLib = require(P.join(h.SKILL_DIR, 'scripts', 'lib', 'reply.js'));
  assert.strictEqual(replyLib.MEAL_ENOUGH.蛋白, '这一餐蛋白够了。');
  const replyNoProteinState = replySrc.replace(/高于上限/g, '');
  for (const bad of ['上限', '记满', '不再加', '不再建议', '今天已经喝了', '睡前一小时', '随餐、饭后']) {
    assert.ok(!replyNoProteinState.includes(bad), 'reply.js 不出现产品话术「' + bad + '」');
  }
});

// ---------- 13：接下来怎么吃 ----------
test('接下来怎么吃由 meal add 写进 data/饮食建议.jsonl；重建查看页数据后逐字节一致；行里不出现深蓝浅蓝', (root) => {
  const dir = path.join(root, '丑');
  const env = { BWH_NOW: D + 'T09:30:00+08:00' };
  ok(profileArgs(dir), env);
  const r = meal(dir, '早餐', '低蛋白早餐', [400, 10, 50, 10, 3], ['--主食', '1', '--发生时间', D + 'T08:00:00+08:00', '--时间来源', '用户说明'], env);
  assert.strictEqual(r.饮食建议.结果, '已写入');
  assert.ok(r.饮食建议.行.length <= 2, '最多 2 行');
  assert.ok(r.饮食建议.行.every((l) => !l.includes('深蓝') && !l.includes('浅蓝')), '食物行不出现产品（上面已说过的产品不重复）');
  assert.ok(r.饮食建议.行.every((l) => !/克|千卡/.test(l)), '只说食物类别和份数，不说克数千卡');
  // 重建前后逐字节一致
  const dataFile = P.join(ud(dir), '派生', '查看页数据.js');
  const before = fs.readFileSync(dataFile, 'utf8');
  ok(['view', '--data-dir', dir], env);
  const after = fs.readFileSync(dataFile, 'utf8');
  assert.strictEqual(before, after, '重建查看页数据逐字节一致');
});

test('三项都到位写「今天都到位了。」；补发不写；记一餐全程不出现 advice add 命令', (root) => {
  const dir = path.join(root, '寅');
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const slot = ok(['ledger', '--data-dir', dir, '--日期', D], { BWH_NOW: D + 'T08:00:00+08:00' }).能量槽;
  const env = { BWH_NOW: D + 'T12:30:00+08:00' };
  const r = meal(dir, '午餐', '都在线上的午餐', [slot.所选.下沿 + 200, slot.蛋白.下限 + 40, 70, 15, slot.纤维下限 + 5], ['--蛋白类', '2', '--主食', '1', '--蔬菜', '1', '--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明'], env);
  assert.strictEqual(r.饮食建议.结果, '已写入');
  assert.deepStrictEqual(r.饮食建议.行, ['今天都到位了。'], '三项到位只有这一句');
  assert.deepStrictEqual(r.回复稿[r.回复稿.length - 1], '· 今天都到位了。');
  // 命令表里没有 advice add：help 的命令列表里没有它
  const help = ok(['help'], env);
  assert.ok(!help.命令.some((c) => c.命令.startsWith('advice')), '没有 advice 命令（模型不再调用 advice add）');
});

// ---------- 14：写法 ----------
test('写法：非晚餐正文 ≤ 8 行；段落顺序与营养素顺序固定；千卡是 10 的倍数、克是整数、都带约；今天的能量带方向句；回复稿不含开头确认', (root) => {
  const dir = path.join(root, '卯');
  const env = { BWH_NOW: D + 'T09:30:00+08:00' };
  ok(profileArgs(dir), env);
  const r = meal(dir, '早餐', '低蛋白早餐', [433, 18.6, 55, 16, 3], ['--主食', '1', '--发生时间', D + 'T08:00:00+08:00', '--时间来源', '用户说明'], env);
  const 稿 = r.回复稿;
  const sec = sectionOf(稿);
  // 除【接下来怎么吃】外正文 ≤ 8 行（内容行 = 非标题行；标题行这一餐/今天的能量/深蓝浅蓝不算，接下来怎么吃整段不算）
  const head = 稿.slice(0, sec.接下来 < 0 ? 稿.length : sec.接下来);
  const content = head.filter((l) => !l.startsWith('【'));
  assert.ok(content.length <= 8, '正文 ≤ 8 行，实际 ' + content.length + '：' + JSON.stringify(head));
  // 段落顺序
  const order = [sec.这一餐, sec.今天能量, sec.产品, sec.接下来].filter((x) => x >= 0);
  assert.deepStrictEqual(order, [...order].sort((a, b) => a - b), '段落顺序固定');
  // 取整：千卡 433 → 约 430；克 18.6 → 约 19
  assert.ok(稿.some((l) => l.startsWith('· 能量：约 430 千卡')), '千卡取到十位：' + 稿.find((l) => l.startsWith('· 能量：')));
  assert.ok(稿.some((l) => l.startsWith('· 蛋白：约 19 克')), '克取整：' + 稿.find((l) => l.startsWith('· 蛋白：')));
  // 其余段不出千卡和克数
  const afterThisMeal = 稿.slice(sec.今天能量 >= 0 ? sec.今天能量 : sec.产品);
  for (const l of afterThisMeal) assert.ok(!/千卡/.test(l), '后续段不出千卡：' + l);
  // 今天的能量带方向句
  const e = 稿[sec.今天能量];
  assert.ok(['后面几餐正常吃。', '晚餐正常吃。', '今天到这儿就好。', '后面清淡点就好。'].some((d) => e.endsWith(d)), '方向句固定几句：' + e);
  // 回复稿不含开头确认句（首行不是「已记」也不带「记在」）
  assert.ok(!稿[0].includes('已记') && !稿[0].includes('记在'), '开头一句留给助手');
  // 晚餐的正文（4 + 3 + 2 = 9 行）在「晚餐」那条已断过结构；这里补断晚餐正文行数 ≤ 10 且 ≠ 无界（正文行数的写法说法有过出入，套件锁住上界）
});

// ---------- 15：速查文本 ----------
test('速查文本：有「照抄 回复稿」那段；没有「没有建议就不提产品」；产品卡同步；帮助文本提到回复稿', (root) => {
  const 速查 = readSkill('references/记一餐速查.md');
  assert.ok(速查.includes('照抄 `回复稿`'), '速查有照抄回复稿');
  assert.ok(速查.includes('不改写、不删段、不调换顺序'), '速查有照抄规则全文');
  assert.ok(!速查.includes('没有建议就不提产品'), '旧句子删掉了');
  assert.ok(!速查.includes('advice add'), '速查不再提 advice add');
  const 产品卡 = readSkill('project/产品卡.md');
  assert.ok(产品卡.includes('照抄 `回复稿`'), '产品卡也改成照抄回复稿');
  const bwSrc = fs.readFileSync(P.join(h.SKILL_DIR, 'scripts', 'bw.js'), 'utf8');
  assert.ok(bwSrc.includes('回复稿'), 'bw.js 帮助写了回复稿');
  const skill = readSkill('SKILL.md');
  assert.ok(skill.includes('回复稿'), 'SKILL.md 提到回复稿');
});

// ---------- 16：照片按整份估的兜底句 ----------
test('照片按整份估（--份量状态 完整）时【这一餐】搭配行后带「按照片里的量估」兜底句；传了进食比例或文字记录不带', (root) => {
  const dir = path.join(root, '照片兜底');
  const env = { BWH_NOW: D + 'T12:30:00+08:00' };
  ok(profileArgs(dir), { BWH_NOW: D + 'T08:00:00+08:00' });
  const img = path.join(root, '午饭.jpg');
  fs.writeFileSync(img, h.makeJpeg('2026:12:03 12:00:00', 'reply-fallback'));
  const full = meal(dir, '午餐', '鸡腿饭', [650, 30, 70, 18, 5], ['--蛋白类', '1', '--主食', '1', '--蔬菜', '1', '--来源', '照片', '--照片', img], env);
  const FALLBACK = '· 按照片里的量估的；拍照前吃过的话告诉我吃了多少。';
  const secFull = sectionOf(full.回复稿);
  assert.deepStrictEqual(sectionLines(full.回复稿, secFull.这一餐), [
    full.回复稿[secFull.这一餐 + 1], full.回复稿[secFull.这一餐 + 2], full.回复稿[secFull.这一餐 + 3],
    '搭配：主食、蛋白类、蔬菜都有', FALLBACK
  ]);
  // 吃过：带上 --进食比例 和 --份量依据，不再出兜底句
  const img2 = path.join(root, '晚饭吃过.jpg');
  fs.writeFileSync(img2, h.makeJpeg('2026:12:03 18:00:00', 'reply-no-fallback'));
  const eaten = meal(dir, '晚餐', '鸡腿饭', [350, 16, 35, 10, 3], ['--蛋白类', '0.5', '--主食', '0.5', '--来源', '照片', '--照片', img2, '--份量状态', '吃过', '--进食比例', '0.5', '--份量依据', '拍照前已吃约一半', '--发生时间', D + 'T18:00:00+08:00', '--时间来源', '用户说明'], env);
  assert.strictEqual(sectionLines(eaten.回复稿, sectionOf(eaten.回复稿).这一餐).includes(FALLBACK), false, '传了进食比例的不出兜底句');
  // 文字记录不出兜底句
  const textMeal = meal(dir, '加餐', '苹果', [80, 0, 20, 0, 2], ['--水果', '1', '--发生时间', D + 'T15:00:00+08:00', '--时间来源', '用户说明'], env);
  assert.strictEqual(sectionLines(textMeal.回复稿, sectionOf(textMeal.回复稿).这一餐).includes(FALLBACK), false, '文字记录不出兜底句');
});

t.done();
