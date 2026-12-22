#!/usr/bin/env node
'use strict';
// 真起 node 子进程跑 bw.js 的冒烟测试（进程内提速之外，保留少量真进程覆盖）。
// 覆盖：命令行入口、参数与退出码、中文带空格路径下的建档、记一餐、出面板。
// 运行：node tests/进程冒烟/run.js
const assert = require('assert');
const h = require('../helpers');
const { suite, fs, path, ud } = h;

const t = suite('BlueWeight 真进程冒烟测试（命令行入口 / 退出码 / 中文带空格路径）');
const test = t.test;

function makeParent() {
  const os = require('os');
  const base = process.env.BWH_TEST_TMP ? path.resolve(process.env.BWH_TEST_TMP) : os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, 'bwh-smoke-'));
}

function profileArgs(dir) {
  return [
    'profile', 'set', '--data-dir', dir, '--昵称', '冒烟 甲', '--性别', '女', '--出生年份', '1990',
    '--身高', '160', '--当前体重', '75', '--腰围', '80', '--运动习惯', '有规律运动', '--目标方向', '减重',
    '--便秘', 'false', '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '62', '--期望时间', '示例'
  ];
}

test('命令行入口 --version：退出码 0，stdout 为版本号文本', () => {
  const { spawnSync } = require('child_process');
  const r = spawnSync(process.execPath, [h.BW, '--version'], { encoding: 'utf8', env: Object.assign({}, process.env, { BWH_NOW: h.NOW }) });
  assert.strictEqual(r.status, 0, `status=${r.status}, stderr=${r.stderr}`);
  assert.ok(/^\d+\.\d+\.\d+\s*$/.test(r.stdout), `版本输出不符：${JSON.stringify(r.stdout)}`);
});

test('命令行参数与退出码：未知命令非零退出且输出 ok:false 的 JSON；无参数时给用法不崩溃', () => {
  const r = h.runBwProcess(['no-such-cmd-xyz'], undefined, true);
  assert.notStrictEqual(r.status, 0, `未知命令应非零退出：${r.stdout}`);
  assert.strictEqual(r.json.ok, false);
  assert.ok(r.json.error && r.json.error.code, '应带 error.code');

  const r0 = h.runBwProcess([], undefined, true);
  assert.ok(typeof r0.status === 'number', '无参数也应正常退出（非信号杀死）');
});

test('中文带空格路径：user new + profile set 建档，data 与档案落盘且版本 1.0', () => {
  const tmp = makeParent();
  try {
    const dir = path.join(tmp, '中文 测试 数据根');
    const r1 = h.runBwProcess(['user', 'new', '--data-dir', dir, '--昵称', '冒烟 甲'], { BWH_NOW: h.NOW });
    assert.strictEqual(r1.status, 0, r1.stdout + r1.stderr);
    const r2 = h.runBwProcess(profileArgs(dir), { BWH_NOW: h.NOW });
    assert.strictEqual(r2.status, 0, r2.stdout + r2.stderr);
    assert.strictEqual(r2.json.ok, true);
    const udir = ud(dir);
    assert.ok(udir.includes('中文 测试 数据根'), '数据目录应在中文带空格路径下');
    assert.ok(fs.existsSync(path.join(udir, 'VERSION')), 'VERSION 文件存在');
  } finally {
    h.rmStable(tmp);
  }
});

test('中文带空格路径：记一餐写入 jsonl，ledger 只读能读到这条餐', () => {
  const tmp = makeParent();
  try {
    const dir = path.join(tmp, '带 空格 的 目录');
    assert.strictEqual(h.runBwProcess(['user', 'new', '--data-dir', dir, '--昵称', '冒烟 甲'], { BWH_NOW: h.NOW }).status, 0);
    assert.strictEqual(h.runBwProcess(profileArgs(dir), { BWH_NOW: h.NOW }).status, 0);
    const m = h.runBwProcess([
      'meal', 'add', '--data-dir', dir, '--餐次', '午餐', '--识别', '鸡胸肉饭',
      '--能量', '600', '--蛋白', '30', '--碳水', '70', '--脂肪', '15', '--膳食纤维', '6',
      '--来源', '文字', '--份量状态', '完整', '--自检-触发第二次', 'false'
    ], { BWH_NOW: h.NOW });
    assert.strictEqual(m.status, 0, m.stdout + m.stderr);
    assert.strictEqual(m.json.ok, true);
    const l = h.runBwProcess(['ledger', '--data-dir', dir, '--日期', '2026-12-04'], { BWH_NOW: h.NOW });
    assert.strictEqual(l.status, 0, l.stdout + l.stderr);
    assert.ok(JSON.stringify(l.json.data).includes('鸡胸肉饭'), '账本里应出现刚记的一餐');
  } finally {
    h.rmStable(tmp);
  }
});

test('中文带空格路径：出面板（view 与 panel）生成外壳 html 与 派生/查看页数据.js，数据可解析', () => {
  const tmp = makeParent();
  try {
    const dir = path.join(tmp, '面板 输出 测试');
    assert.strictEqual(h.runBwProcess(['user', 'new', '--data-dir', dir, '--昵称', '冒烟 甲'], { BWH_NOW: h.NOW }).status, 0);
    assert.strictEqual(h.runBwProcess(profileArgs(dir), { BWH_NOW: h.NOW }).status, 0);
    const v = h.runBwProcess(['view', '--data-dir', dir], { BWH_NOW: h.NOW });
    assert.strictEqual(v.status, 0, v.stdout + v.stderr);
    const p = h.runBwProcess(['panel', '--data-dir', dir, '--页', '今天'], { BWH_NOW: h.NOW });
    assert.strictEqual(p.status, 0, p.stdout + p.stderr);
    assert.ok(fs.existsSync(path.join(dir, '健康面板.html')), '外壳 html 应存在');
    const vf = h.viewFiles(dir);
    assert.ok(vf.data && typeof vf.data === 'object', '查看页数据可解析');
  } finally {
    h.rmStable(tmp);
  }
});

t.done();
