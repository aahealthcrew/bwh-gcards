// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 按 config/schema.json 校验一条记录。结构是自己定的简单结构（字段名、类型、是否必填、枚举），不是标准 JSON Schema。
// 字段规格可以写：类型、必填、可空、枚举（引用 schema.枚举）、格式（编号 / 日期时间 / 日期）、定值、最小、最大、字段（对象）、值类型（自由键的对象）、元素（数组）。

const fs = require('fs');
const path = require('path');
const { parseDt, parseDate } = require('./time');

const ID_RE = /^[A-Z]+-\d{8}-\d{6}-[0-9a-f]{4}$/;
// 饮食记录「自检」里只能在做了第二次评估时才写的两个字段
const SELF_CHECK_SECOND_ONLY = ['第二次仍没对上', '原因'];
const cache = {};

function loadSchema(skillDir) {
  const file = path.join(skillDir, 'config', 'schema.json');
  if (!cache[file]) cache[file] = JSON.parse(fs.readFileSync(file, 'utf8'));
  return cache[file];
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function enumOf(schema, spec) {
  if (spec.取本文件的) {
    const obj = schema[spec.取本文件的];
    if (!obj || typeof obj !== 'object') throw new Error('schema.json 里没有「' + spec.取本文件的 + '」');
    return Object.keys(obj);
  }
  const e = schema.枚举[spec.枚举];
  if (!e) throw new Error('schema.json 里没有枚举「' + spec.枚举 + '」');
  return e;
}

// 校验一个值。errors 里累加 { 字段, 问题 }。label 是字段的完整路径。
function checkValue(schema, spec, value, label, errors) {
  if (value === undefined) return true;
  if (value === null) {
    if (spec.可空) return true;
    errors.push({ 字段: label, 问题: '不能是 null' });
    return false;
  }
  let ok = true;
  switch (spec.类型) {
    case '字符串':
      if (typeof value !== 'string') {
        errors.push({ 字段: label, 问题: '应当是字符串' });
        return false;
      }
      if (spec.格式 === '编号' && !ID_RE.test(value)) {
        errors.push({ 字段: label, 问题: '不是记录编号的写法（类型前缀-年月日-时分秒-4 位十六进制）' });
        ok = false;
      }
      break;
    case '整数':
      if (!Number.isInteger(value)) {
        errors.push({ 字段: label, 问题: '应当是整数' });
        ok = false;
      }
      break;
    case '小数':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        errors.push({ 字段: label, 问题: '应当是数字' });
        ok = false;
      }
      break;
    case '布尔':
      if (typeof value !== 'boolean') {
        errors.push({ 字段: label, 问题: '应当是 true 或 false' });
        ok = false;
      }
      break;
    case '日期':
      if (parseDate(value) === null) {
        errors.push({ 字段: label, 问题: '日期应当写成 YYYY-MM-DD，并且是真实存在的日期' });
        ok = false;
      }
      break;
    case '日期时间':
      if (parseDt(value) === null) {
        errors.push({ 字段: label, 问题: '时间应当写成 YYYY-MM-DDTHH:mm:ss±HH:MM' });
        ok = false;
      }
      break;
    case '枚举': {
      const choices = enumOf(schema, spec);
      if (!choices.includes(value)) {
        errors.push({ 字段: label, 问题: '只能是：' + choices.join(' / ') });
        ok = false;
      }
      break;
    }
    case '数组':
      if (!Array.isArray(value)) {
        errors.push({ 字段: label, 问题: '应当是数组' });
        return false;
      }
      value.forEach((item, i) => checkValue(schema, spec.元素 || {}, item, `${label}[${i}]`, errors));
      break;
    case '对象':
      if (!isPlainObject(value)) {
        errors.push({ 字段: label, 问题: '应当是对象' });
        return false;
      }
      if (spec.字段) {
        checkObjectFields(schema, spec.字段, value, label, errors);
      } else if (spec.值类型) {
        for (const k of Object.keys(value)) checkValue(schema, { 类型: spec.值类型 }, value[k], `${label}.${k}`, errors);
      }
      break;
    default:
      throw new Error('schema.json 里有不认识的字段类型：' + spec.类型);
  }
  if (!ok) return false;
  if (spec.定值 !== undefined && value !== spec.定值) {
    errors.push({ 字段: label, 问题: '只能写「' + spec.定值 + '」' });
    ok = false;
  }
  if (typeof spec.最小 === 'number' && typeof value === 'number' && value < spec.最小) {
    errors.push({ 字段: label, 问题: '不能小于 ' + spec.最小 });
    ok = false;
  }
  // 最大：2026-12-06 加的，给「体脂率」用（百分比不会超过一百）。只对数字生效，别的类型写了也不起作用。
  if (typeof spec.最大 === 'number' && typeof value === 'number' && value > spec.最大) {
    errors.push({ 字段: label, 问题: '不能大于 ' + spec.最大 });
    ok = false;
  }
  if (spec.类型 === '字符串' && value.trim() === '' && !(spec.可空 || spec.可空串)) {
    errors.push({ 字段: label, 问题: '不能是空的' });
    ok = false;
  }
  return ok;
}

function checkObjectFields(schema, fields, value, label, errors) {
  for (const [name, spec] of Object.entries(fields)) {
    const key = label ? `${label}.${name}` : name;
    if (value[name] === undefined) {
      if (spec.必填) errors.push({ 字段: key, 问题: '缺少这个字段' });
      continue;
    }
    checkValue(schema, spec, value[name], key, errors);
  }
  for (const name of Object.keys(value)) {
    if (!(name in fields)) errors.push({ 字段: label ? `${label}.${name}` : name, 问题: 'schema.json 里没有这个字段' });
  }
}

// 某种类型的记录允许写的「状态」
function allowedStatuses(schema, type) {
  return schema.各类型的状态取值[type] || schema.各类型的状态取值['其他'];
}

// 校验一条记录。返回问题列表，空数组就是通过。
function validateRecord(schema, type, rec) {
  const errors = [];
  const typeSpec = schema.记录[type];
  if (!typeSpec) return [{ 字段: '类型', 问题: 'schema.json 里没有这种记录类型：' + type }];
  if (!isPlainObject(rec)) return [{ 字段: '', 问题: '记录不是对象' }];
  const allFields = Object.assign({}, schema.共有字段, typeSpec.专有字段);
  checkObjectFields(schema, allFields, rec, '', errors);
  if (rec.类型 !== undefined && rec.类型 !== type) errors.push({ 字段: '类型', 问题: `这条记录${typeSpec.文件 ? `应当在 ${typeSpec.文件} 里、` : ''}类型是「${type}」，现在写的是「${rec.类型}」` });
  if (rec.状态 !== undefined && !allowedStatuses(schema, type).includes(rec.状态)) {
    errors.push({ 字段: '状态', 问题: type + ' 记录的状态只能写：' + allowedStatuses(schema, type).join(' / ') });
  }
  if (type === '饮食' && Array.isArray(rec.照片) && Array.isArray(rec.照片摘要) && rec.照片.length !== rec.照片摘要.length) {
    errors.push({ 字段: '照片摘要', 问题: '「照片」和「照片摘要」的个数要一样' });
  }
  // 识别自检的「第二次仍没对上」「原因」说的是第二次评估里的事：只在做了第二次评估（触发第二次是 true）时才能写。
  // 写入和 validate 走的是同一条检查
  if (type === '饮食' && isPlainObject(rec.自检)) {
    for (const name of SELF_CHECK_SECOND_ONLY) {
      if (rec.自检[name] !== undefined && rec.自检.触发第二次 !== true) {
        errors.push({ 字段: '自检.' + name, 问题: '说的是第二次评估里的事，「自检.触发第二次」是 true 时才能写' });
      }
    }
  }
  // 饮食、产品服用等记录的发生时间必须写明来源；只有「时间来源为空的类型」里列的可以写 null
  const nullSource = Boolean(schema.时间来源为空的类型 && Array.isArray(schema.时间来源为空的类型.类型) && schema.时间来源为空的类型.类型.includes(type));
  if (!nullSource && (rec.时间来源 === undefined || rec.时间来源 === null)) {
    errors.push({ 字段: '时间来源', 问题: type + ' 记录必须写明时间来源' });
  }
  return errors;
}

module.exports = { loadSchema, validateRecord, ID_RE };
