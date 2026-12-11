// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 定位和建立数据目录。整个脚本只有这里知道数据目录在哪（做成一个独立模块，只有一个入口）。
// 查找顺序：
//   1. 命令行参数 --data-dir（只给测试用）
//   2. 环境变量 BWH_DATA_DIR
//   3. 用户主目录下的指针文件 ~/.bwh/settings.json 里的 data_dir
//   4. 默认值：插件里 config/settings.json 的 data_dir（~/BWH健康记录）

const fs = require('fs');
const os = require('os');
const path = require('path');

const DATA_VERSION = '1.0'; // 本脚本支持的数据格式版本
const DATA_FILES = ['档案.jsonl', '饮食.jsonl', '产品服用.jsonl', '体重.jsonl', '补剂.jsonl', '建议.jsonl'];
const DIRS = ['data', '照片', path.join('派生', '账本'), path.join('派生', '周报'), path.join('派生', '摘要')];

class DataError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

function expandHome(p) {
  if (p === '~') return os.homedir();
  if (p.startsWith('~' + '/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function readJson(file) {
  try {
    return { ok: true, json: JSON.parse(stripBom(fs.readFileSync(file, 'utf8'))) };
  } catch (e) {
    return { ok: false, error: e };
  }
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// 版本号比较：只比点分开的整数。a>b 返回 1，相等 0，a<b 返回 -1
function compareVersion(a, b) {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function readVersion(dir) {
  const file = path.join(dir, 'VERSION');
  if (!fs.existsSync(file)) return null;
  const text = stripBom(fs.readFileSync(file, 'utf8')).trim();
  return text || null;
}

// 解析数据目录在哪。只读，不建任何东西。skillDir 是技能目录（本文件的上一级的上一级）。
function resolveDataDir(opts, skillDir) {
  if (opts['data-dir']) return { dir: path.resolve(expandHome(String(opts['data-dir']))), 来源: '命令行参数' };
  if (process.env.BWH_DATA_DIR) return { dir: path.resolve(expandHome(process.env.BWH_DATA_DIR)), 来源: '环境变量' };
  const pointerFile = path.join(os.homedir(), '.bwh', 'settings.json');
  if (fs.existsSync(pointerFile)) {
    const pointer = readJson(pointerFile);
    if (!pointer.ok || !pointer.json || typeof pointer.json !== 'object') {
      throw new DataError('pointer_broken', '读不出来 ' + pointerFile + '（格式不对），请检查这个文件', { file: pointerFile });
    }
    if (typeof pointer.json.data_dir === 'string' && pointer.json.data_dir.trim()) {
      return { dir: path.resolve(expandHome(pointer.json.data_dir.trim())), 来源: '指针文件 ' + pointerFile };
    }
  }
  const settings = readJson(path.join(skillDir, 'config', 'settings.json'));
  if (!settings.ok || !settings.json || typeof settings.json.data_dir !== 'string') {
    throw new DataError('settings_broken', '读不到 config/settings.json 里的 data_dir', { file: path.join(skillDir, 'config', 'settings.json') });
  }
  return { dir: path.resolve(expandHome(settings.json.data_dir)), 来源: '默认值' };
}

// 需要写数据时调用：目录不存在或为空就建；已存在就核对版本。
// 返回 { dir, dataDir, 派生Dir, version, created }
function ensureDataDir(dir) {
  const versionFile = path.join(dir, 'VERSION');
  const exists = fs.existsSync(dir);
  if (exists && !fs.statSync(dir).isDirectory()) {
    throw new DataError('not_a_data_dir', '这个路径是一个文件，不是目录', { dir });
  }
  if (!exists || fs.readdirSync(dir).length === 0) {
    for (const d of DIRS) fs.mkdirSync(path.join(dir, d), { recursive: true });
    for (const f of DATA_FILES) fs.writeFileSync(path.join(dir, 'data', f), '', 'utf8');
    fs.writeFileSync(versionFile, DATA_VERSION + '\n', 'utf8');
    return { dir, dataDir: path.join(dir, 'data'), 派生Dir: path.join(dir, '派生'), version: DATA_VERSION, created: true };
  }
  let version = readVersion(dir);
  if (version === null) {
    // 目录在、没有 VERSION：只有它确实是我们建的结构（有 data/ 目录）才补写版本号；别的目录不碰。
    if (!fs.existsSync(path.join(dir, 'data'))) {
      throw new DataError('not_a_data_dir', '这个目录非空，且没有 VERSION 和 data/，不是 BWH 数据目录，不往里写', { dir });
    }
    fs.writeFileSync(versionFile, DATA_VERSION + '\n', 'utf8');
    version = DATA_VERSION;
  }
  if (!/^\d+(\.\d+)*$/.test(version)) {
    throw new DataError('version_invalid', 'VERSION 文件里的版本号看不懂：' + version, { dir, version });
  }
  const cmp = compareVersion(version, DATA_VERSION);
  if (cmp > 0) {
    throw new DataError('data_version_newer', '数据目录的格式版本比插件新，请先更新插件；现在只能读，不能写', { 数据版本: version, 插件支持: DATA_VERSION });
  }
  if (cmp < 0) {
    throw new DataError('migration_needed', '数据目录的格式版本比插件旧，要先整体备份再迁移，暂不写入', { 数据版本: version, 插件支持: DATA_VERSION });
  }
  for (const d of DIRS) fs.mkdirSync(path.join(dir, d), { recursive: true });
  for (const f of DATA_FILES) {
    const file = path.join(dir, 'data', f);
    if (!fs.existsSync(file)) fs.writeFileSync(file, '', 'utf8');
  }
  return { dir, dataDir: path.join(dir, 'data'), 派生Dir: path.join(dir, '派生'), version, created: false };
}

// 只读时调用：目录不存在或版本对不上都不抛错，把情况报给调用方
function inspectDataDir(dir) {
  const info = { dir, 存在: fs.existsSync(dir), version: null, 可写: false, 问题: null };
  if (!info.存在) {
    info.问题 = '数据目录还不存在';
    return info;
  }
  info.version = readVersion(dir);
  if (info.version === null) {
    info.问题 = '没有 VERSION 文件';
  } else {
    const cmp = compareVersion(info.version, DATA_VERSION);
    if (cmp > 0) info.问题 = '数据格式版本比插件新，请更新插件';
    else if (cmp < 0) info.问题 = '数据格式版本比插件旧，需要迁移';
  }
  info.可写 = info.问题 === null;
  return info;
}

module.exports = { DataError, DATA_VERSION, DATA_FILES, DIRS, expandHome, stripBom, compareVersion, resolveDataDir, ensureDataDir, inspectDataDir, readJson };
