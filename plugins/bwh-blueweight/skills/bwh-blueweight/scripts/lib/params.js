// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 参数和 UL 配置的读取。健康参数一律从 config 读，脚本里不写死数字。

const fs = require('fs');
const path = require('path');
const { stripBom } = require('./datadir');

function readJson(file) {
  return JSON.parse(stripBom(fs.readFileSync(file, 'utf8')));
}

// 占位参数表（config/params.json 的「参数」）。测试可以用环境变量 BWH_PARAMS_FILE 指到另一份文件。
function loadParams(skillDir) {
  const file = process.env.BWH_PARAMS_FILE || path.join(skillDir, 'config', 'params.json');
  return readJson(file).参数;
}

function loadUl(skillDir) {
  const file = process.env.BWH_UL_FILE || path.join(skillDir, 'config', 'ul.json');
  return readJson(file);
}

function isPlaceholder(v) {
  return v === null || v === undefined;
}

// 取一个参数的值。是占位就登记到 missing（一个 Set）并返回 null。
function take(params, name, missing) {
  const entry = params[name];
  const v = entry ? entry.值 : null;
  if (isPlaceholder(v)) {
    missing.add(name);
    return null;
  }
  return v;
}

// 某个参数在等什么（待导入 / 待决策）和对应的条目名；没有这一项时返回 null
function paramMeta(params, name) {
  const entry = params[name];
  if (!entry) return null;
  return { 参数: name, 状态: entry.状态 === undefined ? null : entry.状态, 条目: entry.条目 === undefined ? null : entry.条目 };
}

module.exports = { loadParams, loadUl, isPlaceholder, take, paramMeta };
