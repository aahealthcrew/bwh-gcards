// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 多用户：数据根目录 + 每人一个文件夹 + 注册表（用户.json）+ 自动迁移 + bw user 子命令。
// 依据《多用户管理开发说明 v1.0》：
//   定位链（--data-dir → BWH_DATA_DIR → ~/.bwh/settings.json → 默认）找到的从此是「数据根目录」；
//   根目录下放注册表、布局版本 VERSION（2.0）、唯一的健康面板外壳（显示当前用户）、用户文件夹；
//   用户文件夹 = 原单用户数据目录，内部结构一字不变（data/ 照片/ 派生/ 日志/ 导出/ VERSION 1.0）。
//   拍身份卡 = 换人；当前用户只由 bw user use / bw user new / 迁移 / 删除当前来改。
//   旧单用户布局在任何命令启动时自动迁移（迁移中.json 断点续做）；data/ 只改名挪动、逐字节不变。
// 注册表只由本模块写：写前加锁（根目录 .lock，30 秒超时），写临时文件再改名。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DataError, readJson, DATA_VERSION } = require('./datadir');
const store = require('./store');
const q = require('./query');

const LAYOUT_VERSION = '2.0'; // 根目录 VERSION：布局版本。旧插件（支持数据格式 1.0）看到它比自己新 → 只读不写
const REGISTRY_NAME = '用户.json';
const USERS_DIR = '用户';
const LOCK_NAME = '.lock';
const MIGRATING_NAME = '迁移中.json';
const LOCK_TIMEOUT_MS = 30000;
const LOCK_STALE_MS = 30000;
const CODE_LEN = 4;
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789'; // 无 0 o 1 l
const CONFIRM_TTL_MS = 10 * 60 * 1000; // 删除确认码 10 分钟有效

function localIso(d) {
  const pad = (n, w) => String(n).padStart(w || 2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const oh = pad(Math.floor(Math.abs(off) / 60));
  const om = pad(Math.abs(off) % 60);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + sign + oh + ':' + om;
}

function nowIso() {
  return localIso(new Date());
}

// ———— 锁 ————
// 加锁做一件事：锁文件存在且 30 秒内（mtime 新）→ 等到超时；锁文件是旧的（进程留下的）→ 删掉重来。
// 超时报 lock_timeout。release 必须调（finally）。
function acquireLock(root) {
  const lockFile = path.join(root, LOCK_NAME);
  fs.mkdirSync(root, { recursive: true });
  const start = Date.now();
  for (;;) {
    try {
      fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, time: nowIso() }), { flag: 'wx' });
      return function release() {
        try { fs.unlinkSync(lockFile); } catch (e) { /* 锁已经不在了（极罕见：别人清了旧锁恰好清到它） */ }
      };
    } catch (e) {
      if (e && e.code !== 'EEXIST') throw e;
      let stale = false;
      try {
        stale = Date.now() - fs.statSync(lockFile).mtimeMs > LOCK_STALE_MS;
      } catch (e2) { /* 读不到就当旧的 */ stale = true; }
      if (stale) {
        try { fs.unlinkSync(lockFile); } catch (e2) { /* 删不掉就继续等 */ }
        continue;
      }
      if (Date.now() - start > LOCK_TIMEOUT_MS) {
        throw new DataError('lock_timeout', '数据根目录正被另一个命令使用，等了一会儿还在用，这次没有执行。请稍等再试', null);
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

// ———— 注册表 ————
function emptyRegistry() {
  return { 布局版本: LAYOUT_VERSION, 当前: null, 当前设定时间: null, 用户: [], 已用短码: [], 待删除: null };
}

function registryFile(root) {
  return path.join(root, REGISTRY_NAME);
}

// 读注册表。文件不在 → null（表示还没建布局）。
function readRegistry(root) {
  if (!fs.existsSync(registryFile(root))) return null;
  const res = readJson(registryFile(root));
  if (!res.ok || !res.json || typeof res.json !== 'object' || Array.isArray(res.json)) {
    return { 坏了: true };
  }
  return res.json;
}

// 写注册表（调用方必须已持有锁）：临时文件 + 改名。
function saveRegistry(root, reg) {
  reg.布局版本 = LAYOUT_VERSION;
  const file = registryFile(root);
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(reg, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

// 注册表坏了：扫描 用户/*/ 重建。昵称以各人 data/档案.jsonl 最新快照为准，短码从文件夹名后缀取；
// 当前置空（下次拍身份卡再定），validate 会看到「注册表曾损坏并已重建」。
function rebuildRegistry(root) {
  const reg = emptyRegistry();
  const usersDir = path.join(root, USERS_DIR);
  try {
    for (const name of fs.readdirSync(usersDir)) {
      const dir = path.join(usersDir, name);
      if (!fs.statSync(dir).isDirectory()) continue;
      const m = /_([a-z2-9]{4})$/i.exec(name);
      const code = m ? m[1].toLowerCase() : null;
      if (!code) continue;
      reg.用户.push({ 短码: code, 目录: USERS_DIR + '/' + name, 建立时间: null });
      reg.已用短码.push(code);
    }
  } catch (e) { /* 用户/ 目录不在：注册表就是空的 */ }
  reg.重建 = { 时间: nowIso(), 说明: '注册表损坏，按用户文件夹扫描重建；当前用户已置空，拍身份卡时再定。' };
  const release = acquireLock(root);
  try {
    saveRegistry(root, reg);
    writeLayoutVersion(root);
  } finally {
    release();
  }
  return reg;
}

// 读注册表，坏了自动重建。返回 { 注册表, 重建过 }。
function loadRegistry(root) {
  const reg = readRegistry(root);
  if (reg === null) return { 注册表: null, 重建过: false };
  if (reg.坏了) return { 注册表: rebuildRegistry(root), 重建过: true };
  return { 注册表: reg, 重建过: false };
}

function writeLayoutVersion(root) {
  fs.writeFileSync(path.join(root, 'VERSION'), LAYOUT_VERSION + '\n', 'utf8');
}

function layoutVersionOf(root) {
  try {
    const text = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
    return text || null;
  } catch (e) {
    return null;
  }
}

// ———— 布局确认 / 自动迁移 ————
// 任何命令启动时调用（bw.js）。返回 { 注册表, 迁移: bool, 新建: bool, 重建过: bool }；
// 目录还不存在且 create=false → null（只读命令按「不存在」处理）。
// 目录在、没有注册表、有 data/ → 自动迁移；有别的东西没有 data/ → 不是数据目录，不碰。
function ensureLayout(root, opts) {
  const o = opts || {};
  const exists = fs.existsSync(root);
  if (exists && !fs.statSync(root).isDirectory()) {
    throw new DataError('not_a_data_dir', '这个路径是一个文件，不是目录', { dir: root });
  }
  const had = loadRegistry(root);
  if (had.注册表) return { 注册表: had.注册表, 迁移: false, 新建: false, 重建过: had.重建过 };

  // 没有注册表：是不是旧单用户布局（根下有 data/）？或上一次迁移中断了（根下有 迁移中.json，按清单续做）
  const hasData = exists && fs.existsSync(path.join(root, 'data'));
  if (hasData || (exists && fs.existsSync(path.join(root, MIGRATING_NAME)))) {
    return { 注册表: migrate(root, o.skillDir), 迁移: true, 新建: false, 重建过: false };
  }

  // 空目录 / 目录不在：建一个空的多用户布局（写命令才建）
  const entries = exists ? fs.readdirSync(root).filter((n) => n !== LOCK_NAME && !n.endsWith('.tmp-' + process.pid)) : [];
  if (entries.length === 0) {
    if (!o.create) return null;
    fs.mkdirSync(root, { recursive: true });
    const reg = emptyRegistry();
    const release = acquireLock(root);
    try {
      saveRegistry(root, reg);
      writeLayoutVersion(root);
    } finally {
      release();
    }
    return { 注册表: reg, 迁移: false, 新建: true, 重建过: false };
  }
  throw new DataError('not_a_data_dir', '这个目录非空，且没有 ' + REGISTRY_NAME + ' 和 data/，不是 BWH 数据目录，不往里写', { dir: root });
}

// 旧单用户布局 → 多用户布局（说明 7.2）。data/ 只改名挪动、逐字节不变。
// 中途中断：下次启动看到 迁移中.json 就按里面的清单续做。
function migrate(root, skillDir) {
  const release = acquireLock(root);
  try {
    const planFile = path.join(root, MIGRATING_NAME);
    let plan = null;
    const prev = readJson(planFile);
    if (prev.ok && prev.json && typeof prev.json === 'object') plan = prev.json;

    if (!plan) {
      // 第一步：定昵称和短码，写好计划。根目录的 VERSION 是旧布局的数据格式版本，随其他条目挪进用户文件夹
      // （说明 7.2 第 3 条列了 VERSION）；挪完第 4 步在根目录另写布局版本 2.0。
      const nick = latestProfileNickname(root) || '用户';
      const reg0 = emptyRegistry();
      const code = genCode(reg0);
      const folderName = sanitizeFolder(nick) + '_' + code;
      const moves = fs.readdirSync(root).filter((n) => !['用户.json', MIGRATING_NAME, LOCK_NAME, '健康面板.html', '查看记录.html'].includes(n));
      plan = { 时间: nowIso(), 自: '单用户', 昵称: nick, 短码: code, 目录: USERS_DIR + '/' + folderName, 挪入: moves };
      fs.writeFileSync(planFile, JSON.stringify(plan, null, 2) + '\n', 'utf8');
    } else {
      // 续做：注册表已经写好（上一次在写完注册表之后中断）→ 计划已经执行完，清掉计划文件就收工
      const existing = readRegistry(root);
      if (existing && !existing.坏了) {
        try { fs.unlinkSync(planFile); } catch (e) { /* 删不掉下次再来 */ }
        writeLayoutVersion(root);
        refreshView(skillDir, root, existing);
        return existing;
      }
    }

    // 第二步：建文件夹，按清单挪（挪完一项少一项；已经挪过的不在清单/不在根目录就跳过）
    const userDir = path.join(root, ...plan.目录.split('/'));
    fs.mkdirSync(userDir, { recursive: true });
    for (const name of plan.挪入) {
      const from = path.join(root, name);
      if (!fs.existsSync(from)) continue; // 已经挪过 / 中间被删了
      fs.renameSync(from, path.join(userDir, name));
    }
    // 根目录下的旧外壳删掉（查看页由第 4 步重建，且只放根目录）
    for (const legacy of ['健康面板.html', '查看记录.html']) {
      const f = path.join(root, legacy);
      try {
        if (fs.existsSync(f) && fs.statSync(f).isFile()) fs.unlinkSync(f);
      } catch (e) { /* 被别的程序占着就算了；派生文件，可删可重建 */ }
    }

    // 第三步：注册表、根目录布局版本、查看页重建，删计划文件
    const reg = emptyRegistry();
    reg.当前 = plan.短码;
    reg.当前设定时间 = nowIso();
    reg.用户 = [{ 短码: plan.短码, 目录: plan.目录, 建立时间: plan.时间 }];
    reg.已用短码 = [plan.短码];
    reg.迁移 = { 时间: nowIso(), 自: plan.自, 插件版本: o_skillVersion() };
    saveRegistry(root, reg);
    writeLayoutVersion(root);
    refreshView(skillDir, root, reg);
    try { fs.unlinkSync(planFile); } catch (e) { /* 删不掉下次会按已完成的状态续做（幂等） */ }
    return reg;
  } finally {
    release();
  }
}

// 插件版本：bw.js 所在包的 plugin.json；读不到就写「未知」。
function o_skillVersion() {
  try {
    const pkg = path.resolve(__dirname, '..', '..', '..', '.claude-plugin', 'plugin.json');
    const res = readJson(pkg);
    if (res.ok && res.json && typeof res.json.version === 'string') return res.json.version;
  } catch (e) { /* 读不到就写未知 */ }
  return '未知';
}

// 读根目录 data/档案.jsonl 最新一条档案快照的昵称（迁移时给文件夹起名用）
function latestProfileNickname(root) {
  try {
    const res = store.readFile(path.join(root, 'data', '档案.jsonl'));
    let nick = null;
    for (const r of res.records) {
      if (r && r.类型 === '档案' && typeof r.昵称 === 'string' && r.昵称.trim()) nick = r.昵称;
    }
    return nick;
  } catch (e) {
    return null;
  }
}

// 换人 / 删除当前 / 迁移之后重建查看页：当前用户有内容就重建那一份并刷新根目录外壳；
// 没有当前用户就写提示页。失败不往外抛（说明：查看页晚一次写入再补）；返回是否成功给调用方放在结果里。
function refreshView(skillDir, root, reg) {
  const rebuild = require('./rebuild'); // 晚加载：rebuild 不依赖本模块，直接 require 无环；晚加载只为让本文件顶部清爽
  return rebuild.refreshRootShell(skillDir, root, reg);
}

// ———— 短码与文件夹名 ————
function genCode(reg) {
  for (let i = 0; i < 100; i++) {
    let code = '';
    const bytes = crypto.randomBytes(CODE_LEN);
    for (let j = 0; j < CODE_LEN; j++) code += CODE_CHARS[bytes[j] % CODE_CHARS.length];
    if (!(reg.已用短码 || []).includes(code) && !(reg.用户 || []).some((u) => u.短码 === code)) return code;
  }
  throw new DataError('code_exhausted', '短码分完了，请联系维护者', null);
}

// 文件夹名的昵称段：去掉 Windows 不允许的字符和首尾空格、点；最长 16 个字；清完空了用「用户」
function sanitizeFolder(nick) {
  let s = String(nick);
  s = s.replace(/[<>:"/\|?*]/g, '').replace(/[\u0000-\u001f]/g, '');
  s = s.replace(/^[\s.]+/, '').replace(/[\s.]+$/, '');
  if (!s) s = '用户';
  return s.slice(0, 16);
}

// ———— 用户摘要（list / current / 找人 / 删前预览共用） ————
function userDirOf(root, entry) {
  return path.join(root, ...entry.目录.split('/'));
}

// 每人一行：短码、昵称、头像、建档时间、最近记录日期、记录条数、是否当前。昵称以档案最新快照为准。
function summaries(root, reg) {
  const out = [];
  for (const entry of reg.用户 || []) {
    const dir = userDirOf(root, entry);
    const row = { 短码: entry.短码, 昵称: null, 头像: null, 建档时间: entry.建立时间 === undefined ? null : entry.建立时间, 最近记录日期: null, 记录条数: 0, 是否当前: reg.当前 === entry.短码 };
    try {
      const loaded = q.loadData(dir);
      const all = q.withStatus(loaded.records);
      row.记录条数 = all.length;
      let latest = null;
      for (const r of all) {
        const day = q.belongDay(r);
        if (day && (latest === null || day > latest)) latest = day;
      }
      row.最近记录日期 = latest;
      const prof = q.currentProfile(all);
      if (prof) {
        row.昵称 = typeof prof.昵称 === 'string' && prof.昵称.trim() ? prof.昵称 : null;
        row.头像 = prof.头像 === undefined ? null : prof.头像;
      }
      const timeline = q.profileTimeline(all);
      row.用户键 = timeline.length ? timeline[0].r.id : null; // 首条档案 id：导出包的用户键，本机唯一按人
    } catch (e) { /* 文件夹读不了就留空字段，不让整个 list 挂掉 */ }
    out.push(row);
  }
  return out;
}

function findUser(rows, name) {
  const key = String(name).trim().toLowerCase();
  if (!key) return null;
  return rows.find((r) => (r.昵称 !== null && String(r.昵称).trim().toLowerCase() === key) || r.短码.toLowerCase() === key) || null;
}

function nicknameList(rows) {
  return rows.map((r) => r.昵称 || r.短码);
}

// ———— bw user 子命令 ————
function userListCmd(ctx) {
  if (!ctx.registry) return { 用户: [], 当前: null, 当前昵称: null, 用户数: 0 };
  const rows = summaries(ctx.rootDir, ctx.registry);
  return { 用户: rows, 当前: ctx.registry.当前, 当前昵称: ctx.registry.当前 ? (findUser(rows, ctx.registry.当前) || {}).昵称 || null : null, 用户数: rows.length };
}

function userCurrentCmd(ctx) {
  if (!ctx.registry) return { 当前: null, 用户数: 0, 用户: [] };
  const rows = summaries(ctx.rootDir, ctx.registry);
  const cur = ctx.registry.当前 ? findUser(rows, ctx.registry.当前) : null;
  return { 当前: cur, 用户数: rows.length, 用户: nicknameList(rows) };
}

function userUseCmd(ctx, opts) {
  const a = require('./args');
  a.checkAllowed(opts, ['用户']);
  const name = a.reqStr(opts, '用户');
  if (!ctx.registry) throw noCurrentUserError(ctx);
  const rows = summaries(ctx.rootDir, ctx.registry);
  const hit = findUser(rows, name);
  if (!hit) {
    throw new DataError('user_not_found', '本机没有叫「' + name + '」的用户', { 名单: nicknameList(rows), 短码: rows.map((r) => r.短码) });
  }
  const release = acquireLock(ctx.rootDir);
  try {
    const reg = loadRegistry(ctx.rootDir).注册表;
    reg.当前 = hit.短码;
    reg.当前设定时间 = nowIso();
    saveRegistry(ctx.rootDir, reg);
  } finally {
    release();
  }
  refreshView(ctx.skillDir, ctx.rootDir, loadRegistry(ctx.rootDir).注册表);
  return { 用户: { 短码: hit.短码, 昵称: hit.昵称 }, 用户数: rows.length };
}

function userNewCmd(ctx, opts) {
  const a = require('./args');
  a.checkAllowed(opts, ['昵称']);
  if (!ctx.registry) {
    // 根目录布局还没有（新装的机器）：先建空的布局，再开第一个用户
    const layout = ensureLayout(ctx.rootDir, { create: true, skillDir: ctx.skillDir });
    ctx.registry = layout.注册表;
    ctx.rootDir = ctx.rootDir;
  }
  const nickRaw = a.reqStr(opts, '昵称');
  const nick = nickRaw.trim();
  if (!nick) throw new DataError('invalid_arg', '昵称不能为空', null);
  const rows = summaries(ctx.rootDir, ctx.registry);
  if (findUser(rows, nick)) {
    throw new DataError('user_exists', '本机已经有叫「' + nick + '」的人了：请换一个昵称，或拍那位用户的身份卡换人', { 名单: nicknameList(rows) });
  }
  const release = acquireLock(ctx.rootDir);
  let code;
  let entry;
  try {
    const reg = loadRegistry(ctx.rootDir).注册表;
    code = genCode(reg);
    entry = { 短码: code, 目录: USERS_DIR + '/' + sanitizeFolder(nick) + '_' + code, 建立时间: nowIso() };
    reg.用户.push(entry);
    reg.已用短码.push(code);
    reg.当前 = code;
    reg.当前设定时间 = nowIso();
    fs.mkdirSync(path.join(ctx.rootDir, ...entry.目录.split('/')), { recursive: true });
    fs.writeFileSync(path.join(ctx.rootDir, ...entry.目录.split('/'), 'VERSION'), DATA_VERSION + '\n', 'utf8');
    saveRegistry(ctx.rootDir, reg);
  } finally {
    release();
  }
  refreshView(ctx.skillDir, ctx.rootDir, loadRegistry(ctx.rootDir).注册表);
  return { 用户: { 短码: code, 昵称: nick }, 目录: entry.目录, 用户数: rows.length + 1 };
}

// 删除两步（说明 5.4）：第一步只预览 + 发 6 位确认码（10 分钟），不删任何东西；
// 第二步确认码对、昵称一字不差才删。删除不可恢复，不进回收站。
function userDeleteCmd(ctx, opts) {
  const a = require('./args');
  a.checkAllowed(opts, ['用户', '确认码', '昵称确认']);
  const name = a.reqStr(opts, '用户');
  if (!ctx.registry) throw noCurrentUserError(ctx);
  const rows = summaries(ctx.rootDir, ctx.registry);
  const hit = findUser(rows, name);
  if (!hit) {
    throw new DataError('user_not_found', '本机没有叫「' + name + '」的用户', { 名单: nicknameList(rows), 短码: rows.map((r) => r.短码) });
  }

  const entryOf = (reg) => (reg.用户 || []).find((u) => u.短码 === hit.短码) || null;

  // 第一步：预览 + 确认码
  if (!a.has(opts, '确认码') && !a.has(opts, '昵称确认')) {
    const dir = userDirOf(ctx.rootDir, entryOf(ctx.registry));
    const 预览 = { 记录条数: hit.记录条数, 照片数: countFiles(path.join(dir, '照片')), 导出包数: countFiles(path.join(dir, '导出')) };
    const code6 = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const release = acquireLock(ctx.rootDir);
    try {
      const reg = loadRegistry(ctx.rootDir).注册表;
      reg.待删除 = { 短码: hit.短码, 确认码: code6, 建立: nowIso(), 过期: localIso(new Date(Date.now() + CONFIRM_TTL_MS)) };
      saveRegistry(ctx.rootDir, reg);
    } finally {
      release();
    }
    return { 预览, 确认码: code6, 过期时间: localIso(new Date(Date.now() + CONFIRM_TTL_MS)), 用户: { 短码: hit.短码, 昵称: hit.昵称 }, 用户数: rows.length };
  }

  // 第二步：确认码 + 手打昵称
  const code6 = a.reqStr(opts, '确认码');
  const typed = a.reqStr(opts, '昵称确认').trim();
  const release = acquireLock(ctx.rootDir);
  try {
    const reg = loadRegistry(ctx.rootDir).注册表;
    const pend = reg.待删除;
    if (!pend || pend.短码 !== hit.短码 || pend.确认码 !== code6) {
      throw new DataError('confirm_invalid', '确认码不对或已经不是最新的确认码：请重新说「删除 ' + (hit.昵称 || hit.短码) + '」，我会再发一个新的确认码', null);
    }
    if (Date.now() > Date.parse(pend.过期.replace(/([+-]\d\d):(\d\d)$/, '$1$2'))) {
      throw new DataError('confirm_expired', '确认码过期了（发码 10 分钟内有效）：请重新说「删除 ' + (hit.昵称 || hit.短码) + '」', null);
    }
    if (typed !== (hit.昵称 || '')) {
      throw new DataError('nickname_mismatch', '昵称不一致：你打的是「' + typed + '」，要删的是「' + hit.昵称 + '」。没有删除任何东西；确认删除请一字不差地打出「' + hit.昵称 + '」', null);
    }
    const target = entryOf(reg);
    if (!target) throw new DataError('user_not_found', '注册表里找不到这位用户', null);
    removeDirStable(userDirOf(ctx.rootDir, target), path.join(ctx.rootDir, '.bwh-rm-' + hit.短码 + '-' + Date.now()));
    reg.用户 = reg.用户.filter((u) => u.短码 !== hit.短码);
    if (!reg.已用短码.includes(hit.短码)) reg.已用短码.push(hit.短码); // 短码删除后也不复用
    reg.待删除 = null;
    if (reg.当前 === hit.短码) {
      reg.当前 = null;
      reg.当前设定时间 = null;
    }
    saveRegistry(ctx.rootDir, reg);
  } finally {
    release();
  }
  refreshView(ctx.skillDir, ctx.rootDir, loadRegistry(ctx.rootDir).注册表);
  return { 已删除: { 短码: hit.短码 }, 当前: ctx.registry.当前 === hit.短码 ? null : ctx.registry.当前, 用户数: rows.length - 1 };
}

// 删除用户目录：Windows 实时防护/索引器偶发让 rmSync 后目录处于「删除挂起」（仍存在、unlink 无效、rename 可用）。
// 先正常删并重试约 2 秒；仍挂起就改名挪到数据根目录下的点开头的临时目录（让出 用户/ 下的原路径），再尽力删一次。
function removeDirStable(dir, trashPath) {
  const deadline = Date.now() + 2000;
  for (;;) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* force 下 ENOENT 已忽略 */ }
    if (!fs.existsSync(dir)) return;
    if (Date.now() > deadline) break;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
  try {
    fs.renameSync(dir, trashPath);
  } catch (e) {
    throw new DataError('delete_failed', '用户文件夹被占用，没能删掉：请关掉打开这个文件夹的窗口后再试一次', null);
  }
  try { fs.rmSync(trashPath, { recursive: true, force: true }); } catch (e) { /* 垃圾目录留在根目录，不影响使用 */ }
}

function countFiles(dir) {
  let n = 0;
  let names;
  try { names = fs.readdirSync(dir); } catch (e) { return 0; }
  for (const name of names) {
    const f = path.join(dir, name);
    try {
      const st = fs.statSync(f);
      if (st.isFile()) n += 1;
      else if (st.isDirectory()) n += countFiles(f);
    } catch (e) { /* 读不到就跳过 */ }
  }
  return n;
}

// 没有当前用户时写入命令的报错（说明 4）：附名单，助手请用户拍身份卡
function noCurrentUserError(ctx) {
  const rows = ctx.registry ? summaries(ctx.rootDir, ctx.registry) : [];
  return new DataError('NO_CURRENT_USER', '还没有当前用户：请拍一下身份卡（要写档案先拍身份卡新建用户）。', { 名单: nicknameList(rows), 用户数: rows.length });
}

module.exports = {
  LAYOUT_VERSION, REGISTRY_NAME, USERS_DIR, MIGRATING_NAME,
  ensureLayout, migrate, loadRegistry, saveRegistry, acquireLock, writeLayoutVersion, layoutVersionOf,
  summaries, findUser, userDirOf, noCurrentUserError, refreshView, localIso, sanitizeFolder,
  userListCmd, userCurrentCmd, userUseCmd, userNewCmd, userDeleteCmd
};
