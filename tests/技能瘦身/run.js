#!/usr/bin/env node
'use strict';
// 测试：技能瘦身 0.3.13（bw start / bw onboard、product add 不再问时间、输出精简 --详细、--version）。
// 测试用假数，没有健康含义。运行：node tests/技能瘦身/run.js。
// 依据：《技能瘦身方案 v0.2》《技能瘦身_0.3.13执行指令_2026-12-19》（work/ 下，CardS 仓库）。

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const h = require('../helpers');
const { runBw, makeJpeg, readSkill, ok, fail, suite, SKILL_DIR, BW, NOW } = h;
const onboardLib = require(path.join(SKILL_DIR, 'scripts', 'lib', 'onboard'));
const t = suite('BlueWeight 技能瘦身 0.3.13');
const test = t.test;

// 不带 --详细 的调用（测「默认精简」）。helpers.runBw 默认给既有断言注入 --详细，这里 raw=true 关掉。
function slim(args, envExtra) {
  return runBw(args, envExtra, true);
}

// slim + 断言成功（测「默认精简」的写入用例用这个，不用 ok()——ok 会注入 --详细）
function okSlim(args, envExtra) {
  const r = slim(args, envExtra);
  assert.strictEqual(r.status, 0, `应当成功，却退出 ${r.status}: ${r.stdout}${r.stderr}`);
  assert.strictEqual(r.json.ok, true, `ok 应当为 true: ${r.stdout}`);
  return r.json.data;
}

// 一次建档带全必填（假数）。extra 接在后面。
// 0.3.15 v3（负责人 2026-12-20 裁定②③）：必填 = 性别、出生年份、身高、当前体重、运动习惯、目标体重；
// 运动习惯用固定问法答「有 / 没有」，答案映射 --活动档（有 → 有规律运动）。
// 0.3.16（互动类型与数据流 v1.0 §3.1）：必填加第 7 项「最近有没有便秘」，答有 / 没有；
// 脚本把它记成档案的「排便规律」（没有 = 规律 true）。
function onboardArgs(extra) {
  return ['onboard', '--昵称', '小蓝', '--性别', '女', '--出生年份', '1994', '--身高', '173',
    '--当前体重', '68', '--运动习惯', '有规律运动', '--活动档', '有规律运动', '--目标体重', '60', '--便秘', '没有', ...(extra || [])];
}

// —— --version（丙级问题：只打印版本号） ——
test('--version 只打印版本号，和 plugin.json 一致', () => {
  const bw = path.join(SKILL_DIR, 'scripts', 'bw.js');
  const r = spawnSync(process.execPath, [bw, '--version'], { encoding: 'utf8', env: Object.assign({}, process.env, { BWH_NOW: NOW }) });
  assert.strictEqual(r.status, 0, `退出码应当是 0: ${r.stdout}${r.stderr}`);
  const version = JSON.parse(fs.readFileSync(path.join(SKILL_DIR, '..', '..', '.claude-plugin', 'plugin.json'), 'utf8')).version;
  assert.strictEqual(r.stdout.trim(), version, `应当只打印版本号 ${version}，实际输出：${r.stdout}`);
});

// —— bw start ——
test('start：空目录 → 下一步是建档，「缺项」是要问的全部项', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-start-'));
  try {
    const d = slim(['start', '--data-dir', path.join(root, 'data')]).json.data;
    assert.strictEqual(d.存在, false);
    assert.strictEqual(d.用户数, 0);
    assert.strictEqual(d.档案, null);
    assert.strictEqual(d.下一步.indexOf('建档'), 0, '下一步应当是建档：' + d.下一步);
    const items = d.缺项.map((x) => x.项);
    for (const name of ['昵称', '性别', '出生年份', '身高', '当前体重', '运动习惯', '目标体重', '便秘']) {
      assert.ok(items.includes(name), '缺项里应当有 ' + name);
    }
    assert.ok(!items.includes('活动档'), '活动档跟运动习惯的答案走，不再是单独一问（0.3.15 v3 裁定③）');
    assert.ok(!fs.existsSync(path.join(root, 'data')), 'start 是只读命令，不能建目录');
  } finally {
    h.rmStable ? h.rmStable(root) : fs.rmSync(root, { recursive: true, force: true });
  }
});

test('start：建档后 → 可以直接记；档案是精简的（没有内部字段）', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-start2-'));
  try {
    const dir = path.join(root, 'data');
    ok(onboardArgs(['--目标方向', '减重', '--所选档', '正常减重', '--data-dir', dir]));
    const d = slim(['start', '--data-dir', dir]).json.data;
    assert.strictEqual(d.下一步, '可以直接记');
    assert.deepStrictEqual(d.缺项, []);
    assert.strictEqual(d.档案.昵称, '小蓝');
    assert.ok(!('id' in d.档案) && !('发生时间' in d.档案) && !('触发' in d.档案) && !('体重来源' in d.档案),
      '精简档案不该带内部字段：' + JSON.stringify(Object.keys(d.档案)));
    assert.ok(d.名单.length === 1 && d.名单[0].昵称 === '小蓝' && d.名单[0].是否当前 === true);
  } finally {
    h.rmStable(root);
  }
});

test('start：允许规则状态在返回里（非 Claude Code 环境标「跳过」，Claude Code 环境给建议规则）', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-start3-'));
  try {
    const dir = path.join(root, 'data');
    // 非 Claude Code：不读设置文件，标跳过
    const d1 = slim(['start', '--data-dir', dir], { CLAUDECODE: null, CLAUDE_CONFIG_DIR: null }).json.data;
    assert.strictEqual(d1.允许规则.已配, false);
    assert.strictEqual(d1.允许规则.跳过, true);
    assert.ok(!('建议规则' in d1.允许规则), '跳过时不需要建议规则');
    // Claude Code（配置目录指到空临时目录）：没配 → 给建议规则
    const cfg = path.join(root, 'cfg');
    fs.mkdirSync(cfg);
    const d2 = slim(['start', '--data-dir', dir], { CLAUDECODE: '1', CLAUDE_CONFIG_DIR: cfg }).json.data;
    assert.strictEqual(d2.允许规则.已配, false);
    assert.ok(!d2.允许规则.跳过);
    assert.ok(Array.isArray(d2.允许规则.建议规则) && d2.允许规则.建议规则.length === 9, '应当给九条建议规则（8 种 bw.js 写法 + 1 条读细则）');
  } finally {
    h.rmStable(root);
  }
});

// —— bw onboard：缺项不写 ——
test('onboard：缺必填项 → 什么都没有写，返回缺哪几项', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-ob1-'));
  try {
    const dir = path.join(root, 'data');
    const r = slim(['onboard', '--昵称', '小蓝', '--data-dir', dir]);
    assert.strictEqual(r.status, 0);
    const d = r.json.data;
    assert.strictEqual(d.写入, false);
    const items = d.缺项.map((x) => x.项);
    for (const name of ['性别', '出生年份', '身高', '当前体重', '运动习惯', '目标体重', '便秘', '目标方向']) {
      assert.ok(items.includes(name), '缺项里应当有 ' + name);
    }
    assert.ok(!items.includes('活动档'), '活动档跟运动习惯的答案走，不算缺项（0.3.15 v3 裁定③）');
    assert.ok(!fs.existsSync(path.join(root, 'data', '用户.json')), '缺项时不该建用户（注册表不该出现）');
    assert.ok(!fs.existsSync(dir) || fs.readdirSync(dir).length === 0, '缺项时不该写任何数据');
  } finally {
    h.rmStable(root);
  }
});

// 0.3.15 v3（负责人 2026-12-20 裁定②）+ 0.3.16（v1.0 §3.1 第 7 项）：必填写入门——缺任一项不写，返回缺项。
test('onboard：缺 7 项中任一项 → 拒写，缺项指到那一项，不建用户不写档案', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-ob8-'));
  try {
    const dir = path.join(root, 'data');
    const seven = { 性别: '女', 出生年份: '1994', 身高: '173', 当前体重: '68', 运动习惯: '有', 目标体重: '60', 便秘: '没有' };
    for (const k of Object.keys(seven)) {
      const args = ['onboard', '--昵称', '小缺'];
      for (const k2 of Object.keys(seven)) if (k2 !== k) args.push('--' + k2, seven[k2]);
      const r = slim([...args, '--data-dir', dir]);
      assert.strictEqual(r.status, 0);
      const d = r.json.data;
      assert.strictEqual(d.写入, false, '缺 ' + k + ' 应当拒写');
      assert.ok(d.缺项.some((x) => x.项 === k), '缺项里应当有 ' + k + '：' + JSON.stringify(d.缺项));
    }
    assert.ok(!fs.existsSync(path.join(dir, '用户.json')), '缺项时不该建用户');
    assert.ok(!fs.existsSync(dir) || fs.readdirSync(dir).length === 0, '缺项时不该写任何数据');
  } finally {
    h.rmStable(root);
  }
});

// 0.3.16（v1.0 §3.1）：--便秘 只收 有 / 没有；答「有」记成排便规律 false（纤维档走高的一档）。
test('onboard：--便秘 有 → 排便规律 false；非法值 → invalid_arg', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-ob13-'));
  try {
    const dir = path.join(root, 'data');
    const d = ok(['onboard', '--昵称', '小秘', '--性别', '女', '--出生年份', '1994', '--身高', '173',
      '--当前体重', '68', '--运动习惯', '有', '--活动档', '有规律运动', '--目标体重', '60', '--便秘', '有', '--目标方向', '减重', '--所选档', '正常减重', '--data-dir', dir]);
    assert.strictEqual(d.档案.排便规律, false, '便秘有 = 排便不规律（false）');
    fail(['onboard', '--昵称', '小秘2', '--性别', '女', '--出生年份', '1994', '--身高', '173',
      '--当前体重', '68', '--运动习惯', '有', '--目标体重', '60', '--便秘', '偶尔', '--data-dir', dir], 'invalid_arg');
  } finally {
    h.rmStable(root);
  }
});

// 0.3.16（v1.0 §3.1）：称呼 + 6 项（缺便秘）→ 拒写；7 项齐 → 写入且运动习惯照写。
test('onboard：缺便秘拒写、7 项齐写入；目标方向自动减重', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-ob9-'));
  try {
    const dir = path.join(root, 'data');
    const r = slim(['onboard', '--昵称', '小六', '--性别', '女', '--出生年份', '1994', '--身高', '173',
      '--当前体重', '68', '--运动习惯', '有', '--目标体重', '60', '--data-dir', dir]);
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.json.data.写入, false, '缺便秘应当拒写（0.3.16 第 7 项必填）');
    assert.ok(r.json.data.缺项.some((x) => x.项 === '便秘'), '缺项里应当有 便秘');
    const d = ok(['onboard', '--昵称', '小六', '--性别', '女', '--出生年份', '1994', '--身高', '173',
      '--当前体重', '68', '--运动习惯', '有', '--目标体重', '60', '--便秘', '没有', '--data-dir', dir]);
    assert.strictEqual(d.写入, true, '7 项齐写入');
    assert.strictEqual(d.档案.目标方向, '减重', '目标体重低于当前体重自动按减重');
    assert.strictEqual(d.档案.运动习惯, '有', '运动习惯照用户说的写');
    assert.strictEqual(d.档案.排便规律, true, '便秘没有 = 排便规律 true');
    assert.ok(!('活动档' in d.档案), '没传 --活动档 就不写活动档（映射是助手按答案传的）');
    assert.ok(!('还要问的一句' in d), '0.3.15 v3 起没有「还要问的一句」');
  } finally {
    h.rmStable(root);
  }
});

// 0.3.15 v3（裁定②）：选填项建档不问，之后对话里提到就 bw profile set 记下。
test('选填项（腰围 / 过敏 / 排便 / 期望时间）建档不问，之后 profile set 随时补（裁定②）', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-ob10-'));
  try {
    const dir = path.join(root, 'data');
    ok(['onboard', '--昵称', '小补', '--性别', '女', '--出生年份', '1994', '--身高', '173',
      '--当前体重', '68', '--运动习惯', '没有', '--活动档', '没有规律运动', '--目标体重', '65', '--目标方向', '减重', '--所选档', '正常减重', '--便秘', '没有', '--data-dir', dir]);
    const d = slim(['profile', 'set', '--腰围', '80', '--过敏-乳', 'true', '--排便规律', 'true',
      '--期望时间', '三个月', '--变更说明', '补充选填', '--data-dir', dir]).json.data;
    assert.strictEqual(d.档案.腰围, 80);
    assert.strictEqual(d.档案.过敏.乳, true);
    assert.strictEqual(d.档案.排便规律, true);
    assert.strictEqual(d.档案.期望时间, '三个月');
  } finally {
    h.rmStable(root);
  }
});

// 0.3.15 v3（裁定④）：出生年份可以直接答年龄，脚本按当前年份换算；两项同传报错。
test('onboard：--年龄 30 → 出生年份 1996（BWH_NOW=2026）；--出生年份 与 --年龄 同传 → invalid_arg（裁定④）', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-ob11-'));
  try {
    const dir = path.join(root, 'data');
    const d = ok(['onboard', '--昵称', '小龄', '--性别', '女', '--年龄', '30', '--身高', '173',
      '--当前体重', '68', '--运动习惯', '有', '--目标体重', '60', '--便秘', '没有', '--data-dir', dir]);
    assert.strictEqual(d.档案.出生年份, 1996, '2026 − 30 = 1996');
    fail(['onboard', '--昵称', '小龄2', '--性别', '女', '--出生年份', '1994', '--年龄', '30', '--身高', '173',
      '--当前体重', '68', '--运动习惯', '有', '--目标体重', '60', '--便秘', '没有', '--data-dir', dir], 'invalid_arg');
  } finally {
    h.rmStable(root);
  }
});

// 0.3.15 v3（裁定④）：目标体重可以答「减多少斤 / 公斤」或「保持」，脚本换算；互斥冲突报错。
test('onboard：--减重 10 斤 → 63、--减重 8 公斤 → 60、--保持 → 68+维持；冲突与缺单位 → invalid_arg（裁定④）', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-ob12-'));
  try {
    const dir = path.join(root, 'data');
    const d1 = ok(['onboard', '--昵称', '小减1', '--性别', '女', '--出生年份', '1994', '--身高', '173',
      '--当前体重', '68', '--运动习惯', '有', '--减重', '10', '--减重单位', '斤', '--便秘', '没有', '--data-dir', dir]);
    assert.strictEqual(d1.档案.目标体重, 63, '68 − 10/2 = 63');
    assert.strictEqual(d1.档案.目标方向, '减重');
    const d2 = ok(['onboard', '--昵称', '小减2', '--性别', '男', '--出生年份', '1990', '--身高', '175',
      '--当前体重', '80', '--运动习惯', '没有', '--活动档', '没有规律运动', '--减重', '8', '--减重单位', '公斤', '--目标方向', '减重', '--所选档', '正常减重', '--便秘', '没有', '--data-dir', dir]);
    assert.strictEqual(d2.档案.目标体重, 72, '80 − 8 = 72');
    const d3 = ok(['onboard', '--昵称', '小持', '--性别', '男', '--出生年份', '1988', '--身高', '178',
      '--当前体重', '75', '--运动习惯', '有', '--活动档', '有规律运动', '--保持', 'true', '--便秘', '没有', '--data-dir', dir]);
    assert.strictEqual(d3.档案.目标体重, 75, '保持 = 当前体重');
    assert.strictEqual(d3.档案.目标方向, '维持', '保持记 维持');
    assert.ok(!('所选档' in d3.档案), '维持不该有所选档');
    fail(['onboard', '--昵称', '小冲1', '--性别', '女', '--出生年份', '1994', '--身高', '173',
      '--当前体重', '68', '--运动习惯', '有', '--目标体重', '60', '--减重', '10', '--减重单位', '斤', '--便秘', '没有', '--data-dir', dir], 'invalid_arg');
    fail(['onboard', '--昵称', '小冲2', '--性别', '女', '--出生年份', '1994', '--身高', '173',
      '--当前体重', '68', '--运动习惯', '有', '--保持', 'true', '--减重', '10', '--减重单位', '斤', '--便秘', '没有', '--data-dir', dir], 'invalid_arg');
    fail(['onboard', '--昵称', '小冲3', '--性别', '女', '--出生年份', '1994', '--身高', '173',
      '--当前体重', '68', '--运动习惯', '有', '--减重', '10', '--便秘', '没有', '--data-dir', dir], 'invalid_arg', {});
  } finally {
    h.rmStable(root);
  }
});

test('onboard：减重且没选档 → 不写，返回 bw pace 的问话和档对照', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-ob2-'));
  try {
    const dir = path.join(root, 'data');
    const d = slim(onboardArgs(['--data-dir', dir])).json.data;
    assert.strictEqual(d.写入, false);
    // 女 173cm / 68kg（BMI < 24）有规律运动在新系数 28 下 E1=1904（原 30 为 2040），极速减重窄于最小档宽，按原 mergeNarrow 规则并入加速减重
    assert.ok(Array.isArray(d.问话) && d.问话.length === 3, '问话应当是剩余两档加末行');
    assert.strictEqual(d.问话[2], '之后随时可以改。');
    assert.deepStrictEqual(d.档.map((x) => x.字母), ['A', 'B']);
    assert.deepStrictEqual(d.档.map((x) => x.档名), ['正常减重', '加速减重']);
    assert.ok(!fs.existsSync(path.join(root, 'data', '用户.json')), '没选档时不该建用户');
    // 答了 A（照「档」对照传档名）→ 这次写入
    const d2 = okSlim(onboardArgs(['--所选档', '正常减重', '--data-dir', dir]));
    assert.strictEqual(d2.写入, true);
    assert.strictEqual(d2.档案.所选档, '正常减重');
    assert.strictEqual(d2.档案.目标方向, '减重');
  } finally {
    h.rmStable(root);
  }
});

test('onboard：目标体重不低于当前体重 → 问「想维持还是增重」，不给自己推方向', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-ob3-'));
  try {
    const dir = path.join(root, 'data');
    const miss = slim(['onboard', '--昵称', '小乙', '--性别', '男', '--出生年份', '1990', '--身高', '175',
      '--当前体重', '70', '--目标体重', '75', '--运动习惯', '没有', '--活动档', '没有规律运动', '--便秘', '没有', '--data-dir', dir]).json.data;
    assert.strictEqual(miss.写入, false);
    const item = miss.缺项.find((x) => x.项 === '目标方向');
    assert.ok(item, '应当缺「目标方向」');
    assert.ok(item.说明.indexOf('想维持还是增重') >= 0, '说明里应当有问法：' + item.说明);
    const d = slim(['onboard', '--昵称', '小乙', '--性别', '男', '--出生年份', '1990', '--身高', '175',
      '--当前体重', '70', '--目标体重', '75', '--运动习惯', '没有', '--活动档', '没有规律运动', '--目标方向', '增重', '--便秘', '没有', '--data-dir', dir]).json.data;
    assert.strictEqual(d.写入, true);
    assert.strictEqual(d.档案.目标方向, '增重');
    assert.ok(!('所选档' in d.档案), '维持/增重不该有所选档');
  } finally {
    h.rmStable(root);
  }
});

// —— bw onboard：写入 ——
test('onboard：一次建用户并写入档案；返回头像名称、首次评估句、收尾提示', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-ob4-'));
  try {
    const dir = path.join(root, 'data');
    const d = ok(onboardArgs(['--目标方向', '减重', '--所选档', '正常减重', '--排便规律', 'true', '--data-dir', dir]));
    assert.strictEqual(d.写入, true);
    assert.ok(d.用户 && d.用户.短码 && d.用户.昵称 === '小蓝');
    assert.strictEqual(d.档案.运动习惯, '有规律运动', '运动习惯照用户说的写（0.3.15 v3 起必填，答「有 / 没有」）');
    assert.strictEqual(d.首次评估句, onboardLib.FIRST_ASSESS);
    assert.ok(d.头像 && d.头像.id && d.头像.名称 === onboardLib.AVATAR_NAMES[d.头像.id], '头像名称应当对上对照表');
    assert.ok(!('还要问的一句' in d), '排便规律答了就不再问');
    assert.strictEqual(d.查看页已更新, true, '建档写入后健康面板应当自动更新');
    // 档案真的写进去了
    const profFile = path.join(h.ud(dir), 'data', '档案.jsonl');
    assert.ok(fs.existsSync(profFile) && fs.statSync(profFile).size > 0, '档案.jsonl 应当有内容');
    // 体重来源是脚本自动填的「建档」
    const r = runBw(['profile', 'get', '--data-dir', dir]);
    assert.strictEqual(r.json.data.档案.体重来源, '建档');
  } finally {
    h.rmStable(root);
  }
});

test('onboard：乳过敏 → 首次评估句也是普通句（0.3.15 统一，不按过敏分支）；建档不再问排便（0.3.15 v3 裁定②）', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-ob5-'));
  try {
    const dir = path.join(root, 'data');
    const d = ok(onboardArgs(['--目标方向', '减重', '--所选档', '正常减重', '--过敏-乳', 'true', '--data-dir', dir]));
    assert.strictEqual(d.首次评估句, onboardLib.FIRST_ASSESS);
    assert.strictEqual(d.首次评估句, '蛋白和膳食纤维不够的时候，可以从饭菜里补，也可以选深蓝、浅蓝。');
    assert.ok(!('还要问的一句' in d), '0.3.15 v3 起建档不问排便 / 便秘（裁定②：便秘改选填、建档不问）');
  } finally {
    h.rmStable(root);
  }
});

test('onboard：重名照 user new 现有规则拒绝（user_exists）', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-ob6-'));
  try {
    const dir = path.join(root, 'data');
    ok(onboardArgs(['--目标方向', '减重', '--所选档', '正常减重', '--data-dir', dir]));
    // 昵称带首尾空格也算重名（user new 同一口径：去首尾空格、不分大小写）
    const r = slim(['onboard', '--昵称', ' 小蓝 ', '--性别', '女', '--出生年份', '1994', '--身高', '173',
      '--当前体重', '68', '--运动习惯', '有规律运动', '--活动档', '有规律运动', '--目标体重', '60', '--目标方向', '减重', '--所选档', '正常减重', '--便秘', '没有', '--data-dir', dir]);
    assert.notStrictEqual(r.status, 0, '重名应当失败');
    assert.strictEqual(r.json.error.code, 'user_exists', '错误码应当是 user_exists：' + r.json.error.code);
  } finally {
    h.rmStable(root);
  }
});

// —— product add：不再问时间 ——
test('product add：没照片没时间 → 记当前时间、标推定，返回「时间一句」给回复用', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-pa1-'));
  try {
    const dir = path.join(root, 'data');
    ok(onboardArgs(['--目标方向', '减重', '--所选档', '正常减重', '--data-dir', dir]));
    const d = ok(['product', 'add', '--产品', '深蓝', '--data-dir', dir]);
    assert.strictEqual(d.时间来源, '推定');
    assert.strictEqual(d.记在几点, '10:00'); // BWH_NOW 固定为 2026-12-04T10:00
    assert.ok(d.时间一句.indexOf('10:00') >= 0, '时间一句里应当有钟点：' + d.时间一句);
    assert.strictEqual(d.记在, '今天上午加餐');
  } finally {
    h.rmStable(root);
  }
});

test('product add：照片没有拍摄时间 → 同样按当前时间记（不再返回 time_required）', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-pa2-'));
  try {
    const dir = path.join(root, 'data');
    ok(onboardArgs(['--目标方向', '减重', '--所选档', '正常减重', '--data-dir', dir]));
    const photo = path.join(root, 'noexif.jpg');
    fs.writeFileSync(photo, makeJpeg()); // 没有 EXIF
    const d = ok(['product', 'add', '--产品', '浅蓝', '--照片', photo, '--data-dir', dir]);
    assert.strictEqual(d.时间来源, '推定');
    assert.ok(d.时间一句.indexOf('10:00') >= 0);
  } finally {
    h.rmStable(root);
  }
});

test('product add：照片有拍摄时间 → 0.3.16 起不再读，按收到时间记推定（EXIF 代码保留不调用）', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-pa3-'));
  try {
    const dir = path.join(root, 'data');
    ok(onboardArgs(['--目标方向', '减重', '--所选档', '正常减重', '--data-dir', dir]));
    const photo = path.join(root, 'exif.jpg');
    fs.writeFileSync(photo, makeJpeg('2026:12:04 08:05:00'));
    const d = ok(['product', 'add', '--产品', '深蓝', '--照片', photo, '--data-dir', dir]);
    assert.strictEqual(d.时间来源, '推定', '不再读照片拍摄时间（v1.0 §4.1）');
    assert.strictEqual(d.记在几点, '10:00', '按收到消息的时间（BWH_NOW 10:00）记');
    assert.ok(d.时间一句.indexOf('10:00') >= 0, '时间一句照旧给');
    assert.strictEqual(d.算在, '上午加餐', '10 点段按收到时间归（不再是照片的 08:05 早餐）');
  } finally {
    h.rmStable(root);
  }
});

test('product add：显式传时间的行为不变（用户说明照记；钟点还没到照旧先问）', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-pa4-'));
  try {
    const dir = path.join(root, 'data');
    ok(onboardArgs(['--目标方向', '减重', '--所选档', '正常减重', '--data-dir', dir]));
    const d = ok(['product', 'add', '--产品', '浅蓝', '--发生时间', 'now', '--时间来源', '用户说明', '--data-dir', dir]);
    assert.strictEqual(d.时间来源, '用户说明');
    assert.ok(!('时间一句' in d), '用户说明了时间不该带「时间一句」');
    const e = fail(['product', 'add', '--产品', '浅蓝', '--钟点', '23:00', '--data-dir', dir], 'time_required');
    assert.ok(e.详情.原因.indexOf('还没到') >= 0, '钟点还没到的报错照旧');
  } finally {
    h.rmStable(root);
  }
});

test('product add：照片早于前天 → 0.3.16 起不再确认日期，按收到时间记推定（photo_date_confirm 删除）', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-pa5-'));
  try {
    const dir = path.join(root, 'data');
    ok(onboardArgs(['--目标方向', '减重', '--所选档', '正常减重', '--data-dir', dir]));
    const photo = path.join(root, 'old.jpg');
    fs.writeFileSync(photo, makeJpeg('2026:11:20 09:00:00'));
    const d = ok(['product', 'add', '--产品', '深蓝', '--照片', photo, '--data-dir', dir]);
    assert.strictEqual(d.时间来源, '推定', '不读拍摄时间、不问确认（v1.0 §4.1）');
    assert.strictEqual(d.记在, '今天上午加餐');
  } finally {
    h.rmStable(root);
  }
});

// —— 输出精简 ——
test('product add 默认不带「记录」；--详细 恢复全量', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-c1-'));
  try {
    const dir = path.join(root, 'data');
    ok(onboardArgs(['--目标方向', '减重', '--所选档', '正常减重', '--data-dir', dir]));
    const slimData = okSlim(['product', 'add', '--产品', '深蓝', '--data-dir', dir]);
    assert.ok(!('记录' in slimData) && !('文件' in slimData), '精简输出不该带记录体');
    const full = runBw(['product', 'add', '--产品', '浅蓝', '--data-dir', dir]).json.data;
    assert.ok(full.记录 && full.文件, '--详细 应当恢复记录体');
    assert.strictEqual(full.记在几点, slimData.记在几点);
  } finally {
    h.rmStable(root);
  }
});

test('weight add 默认带「回复」「联动」不带「记录」；--详细 恢复；凌晨归前一天照旧', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-c2-'));
  try {
    const dir = path.join(root, 'data');
    ok(onboardArgs(['--目标方向', '减重', '--所选档', '正常减重', '--data-dir', dir]));
    const slimData = okSlim(['weight', 'add', '--体重', '67.8', '--读数来源', '用户说', '--data-dir', dir]);
    assert.ok(slimData.回复 && slimData.回复.已记.体重 === 67.8, '回复块应当保留');
    assert.ok(slimData.联动, '联动应当保留');
    assert.ok(!('记录' in slimData) && !('文件' in slimData), '精简输出不该带记录体');
    const full = runBw(['weight', 'add', '--体重', '67.9', '--读数来源', '用户说', '--data-dir', dir]).json.data;
    assert.ok(full.记录 && full.文件, '--详细 应当恢复记录体');
    // 凌晨 2:30 归前一天（既有时间规则，不被瘦身改动）
    const early = ok(['weight', 'add', '--体重', '68.2', '--读数来源', '用户说', '--data-dir', dir],
      { BWH_NOW: '2026-12-05T02:30:00+08:00' });
    assert.strictEqual(early.归属日期, '2026-12-04', '凌晨 0 点到 3:59 归前一天');
  } finally {
    h.rmStable(root);
  }
});

test('where / profile get / profile set / user list 默认精简，--详细 全量', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-c3-'));
  try {
    const dir = path.join(root, 'data');
    ok(onboardArgs(['--目标方向', '减重', '--所选档', '正常减重', '--data-dir', dir]));
    const w = slim(['where', '--data-dir', dir]).json.data;
    assert.ok(!('插件目录' in w) && !('布局版本' in w), '精简 where 不带内部字段');
    const wFull = runBw(['where', '--data-dir', dir]).json.data;
    assert.ok('插件目录' in wFull && '布局版本' in wFull, '--详细 恢复');
    const g = slim(['profile', 'get', '--data-dir', dir]).json.data;
    assert.ok(g.档案 && !('id' in g.档案) && !('记录时间' in g.档案), '精简档案不带内部字段');
    const s = slim(['profile', 'set', '--腰围', '80', '--变更说明', '补腰围', '--data-dir', dir]).json.data;
    assert.ok(!('记录' in s), '精简 profile set 不带记录体');
    assert.ok(s.档案 && s.档案.腰围 === 80, '精简 profile set 带档案投影');
    assert.strictEqual(s.头像, g.档案.头像, '换头像场景要能看到头像 id');
    const l = slim(['user', 'list', '--data-dir', dir]).json.data;
    assert.ok(l.名单.length === 1 && !('建档时间' in l.名单[0]), '精简名单不带建档时间');
    const lFull = runBw(['user', 'list', '--data-dir', dir]).json.data;
    assert.ok('建档时间' in lFull.用户[0], '--详细 恢复全名单');
  } finally {
    h.rmStable(root);
  }
});

test('记一餐不在精简范围：meal add 默认输出照旧带「记录」和「回复稿」', () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bwh-c4-'));
  try {
    const dir = path.join(root, 'data');
    ok(onboardArgs(['--目标方向', '减重', '--所选档', '正常减重', '--data-dir', dir]));
    const d = ok(['meal', 'add', '--餐次', '早餐', '--识别', '测试餐', '--能量', '2', '--蛋白', '1', '--碳水', '2',
      '--脂肪', '1', '--膳食纤维', '1', '--来源', '文字', '--发生时间', '2026-12-04T08:00:00+08:00', '--时间来源', '用户说明',
      '--自检-触发第二次', 'false', '--份量状态', '完整', '--data-dir', dir]);
    assert.ok(d.记录, 'meal add 默认输出照旧带记录体');
    assert.ok(d.回复稿, 'meal add 默认输出照旧带回复稿');
  } finally {
    h.rmStable(root);
  }
});

// —— 文字守卫：头像对照表和建档.md 一致 ——
test('onboard 的头像名称对照和 project/建档.md 的表逐项一致', () => {
  const md = readSkill('project/建档.md');
  const rows = [...md.matchAll(/^\| ([a-z]+) \| ([^|]+) \| ([a-z]+) \| ([^|]+) \|$/gm)]
    .filter((m) => m[1] !== 'id');
  assert.ok(rows.length >= 6, '建档.md 里应当有头像对照表');
  const seen = {};
  for (const m of rows) {
    seen[m[1]] = m[2].trim();
    seen[m[3]] = m[4].trim();
  }
  for (const [id, name] of Object.entries(onboardLib.AVATAR_NAMES)) {
    assert.strictEqual(seen[id], name, `建档.md 的 ${id} 应当是 ${name}，实际 ${seen[id]}`);
  }
  assert.strictEqual(Object.keys(seen).length, 12, '对照表应当正好 12 个 id');
});

// 0.3.15（负责人 2026-12-20 裁定③）：过敏确认话定为「记下了。」，守卫同步——不再承诺「会避开」。
test('建档.md：过敏确认话是「记下了。」，不再有「以后给建议时会避开」', () => {
  const md = readSkill('project/建档.md');
  assert.ok(md.indexOf('说一句「记下了。」') >= 0, '过敏确认话应当是「记下了。」');
  assert.ok(md.indexOf('会避开') === -1, '建档.md 不该再承诺「以后给建议时会避开」');
});

// 收集后统一执行（进程内/并行测试驱动需要 done 触发）
t.done();
