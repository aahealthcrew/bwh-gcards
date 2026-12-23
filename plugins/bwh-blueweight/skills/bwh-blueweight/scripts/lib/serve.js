// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 知识卡面板写入服务（0.3.18，开发文档 B1）：本地 HTTP 服务，唯一写入口「学会某个知识点」。
//   · 只听 127.0.0.1（随机端口）；每次启动生成一次性口令，写进用户文件夹 派生/服务.json，
//     每次重建面板数据时读它带进数据文件——口令只走本地文件，不进命令行输出。
//   · 没有口令 / 口令不对 / 用户键对不上 / 来源不对的请求一律拒绝、不写任何数据。
//   · 来源只放行面板实际的来源（负责人 2026-12-23 裁定）：file:// 打开的页面 Origin 是字符串 "null"，
//     以及服务自己（127.0.0.1 / localhost 的本端口）。本地任何网页的 Origin 都可能是 "null"，
//     所以来源只挡陌生站点，真正把关的是口令——每次请求都校验，不靠来源判断身份。
//   · 跨域响应头回显请求自己的 Origin，不用通配符「*」。
//   · 写入和命令行走同一套校验与落盘（knowledge.learnFromPanel），成功后照常重建面板数据。
//   · 空闲一段时间自动退出（默认 30 分钟；BWH_SERVE_IDLE_MS 可调，测试用），不常驻、不开机自启；
//     退出时删服务文件并重算面板数据，把服务字段清掉。服务没开时面板把点击先存在浏览器里，下次打开补交。
//
// 结构：startServer（纯 HTTP 服务，可测试）→ runDaemon（守护进程：复用检查、写服务文件、重算、空闲退出）
// → ensureServeCmd（bw serve / bw panel / bw view 调：已在跑就复用，没在跑就拉起守护进程）。

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DataError } = require('./datadir');
const q = require('./query');
const timeLib = require('./time');

// 服务信息文件：用户文件夹下的 派生/服务.json（派生文件，删掉可重建）
const INFO_REL = path.join('派生', '服务.json');
const DEFAULT_IDLE_MS = 30 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;

function infoFile(userDir) {
  return path.join(userDir, INFO_REL);
}

// 读服务信息：字段齐才认（端口、口令、用户键、进程号）；没有或坏了都返回 null（= 视作服务没开）
function readServeInfo(userDir) {
  try {
    const obj = JSON.parse(fs.readFileSync(infoFile(userDir), 'utf8'));
    if (obj && typeof obj.端口 === 'number' && obj.端口 > 0 && typeof obj.口令 === 'string' && obj.口令 && typeof obj.用户键 === 'string' && obj.用户键) return obj;
  } catch (e) { /* 没有服务或文件坏了 */ }
  return null;
}

function writeInfoFile(userDir, info) {
  fs.mkdirSync(path.join(userDir, '派生'), { recursive: true });
  fs.writeFileSync(infoFile(userDir), JSON.stringify(info, null, 2) + '\n', 'utf8');
}

// 进程还活着吗（pid 0 信号探测；Windows / POSIX 都可用）
function pidAlive(pid) {
  if (typeof pid !== 'number' || pid <= 0 || pid === process.pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return false; }
}

// 空闲超时：默认 30 分钟；BWH_SERVE_IDLE_MS 可覆盖（测试与自动化回归用它把守护进程变短命）
function idleMsFromEnv() {
  const n = Number(process.env.BWH_SERVE_IDLE_MS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_IDLE_MS;
}

// 来源放行判定（导出供测试）。没有 Origin 头（非浏览器客户端）放行；"null"（file:// 页面）放行；
// 服务自己的地址放行。其余（陌生站点）不放行。
function originAllowed(origin, ownOrigins) {
  if (origin === undefined || origin === null) return true;
  if (origin === 'null') return true;
  return ownOrigins.has(String(origin));
}

// —— 起一个服务。解析后返回 { port, token, state, server, shutdown }；state.lastRequestAt 供空闲判断 ——
// opts: { userDir, rootDir, skillDir, userKey, userCode, userCount, port? }
function startServer(opts) {
  const schemaMod = require('./schema');
  const knowledge = require('./knowledge');
  const rebuildMod = require('./rebuild');
  const schema = schemaMod.loadSchema(opts.skillDir);
  const ctx = { skillDir: opts.skillDir, schema, rootDir: opts.rootDir, dataDir: opts.userDir, userCode: opts.userCode || null, userCount: opts.userCount || 1 };
  const token = crypto.randomBytes(16).toString('hex');
  const ownOrigins = new Set();
  const state = { startedAt: Date.now(), lastRequestAt: Date.now(), requests: 0, writes: 0 };

  const send = (res, status, obj, cors) => {
    const headers = Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, cors || {});
    res.writeHead(status, headers);
    res.end(JSON.stringify(obj));
  };

  const server = http.createServer((req, res) => {
    state.lastRequestAt = Date.now();
    state.requests += 1;
    const origin = req.headers.origin;
    // 来源不对：一律拒绝，且响应不带任何放行头（浏览器读不到响应）
    if (origin !== undefined && !originAllowed(origin, ownOrigins)) {
      send(res, 403, { ok: false, error: { code: 'forbidden_origin', message: '请求来源不在放行范围，已拒绝' } });
      return;
    }
    // 放行的来源回显它自己的 Origin；没有 Origin 头（本机命令行）不需要跨域头。不用通配符「*」。
    const cors = origin ? { 'Access-Control-Allow-Origin': String(origin), Vary: 'Origin' } : { Vary: 'Origin' };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, Object.assign({
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': String(req.headers['access-control-request-headers'] || 'Content-Type'),
        'Access-Control-Max-Age': '600'
      }, cors));
      res.end();
      return;
    }
    const u = new URL(req.url, 'http://127.0.0.1');
    // —— 唯一写入口：学会某个知识点（和命令行同一套校验与落盘） ——
    if (req.method === 'POST' && u.pathname === '/learn') {
      const chunks = [];
      let size = 0;
      let tooBig = false;
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY_BYTES) { tooBig = true; chunks.length = 0; send(res, 413, { ok: false, error: { code: 'payload_too_large', message: '请求体太大，已拒绝' } }, cors); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        if (tooBig) return;
        let body = null;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { send(res, 400, { ok: false, error: { code: 'invalid_json', message: '请求体不是合法 JSON' } }, cors); return; }
        const tok = body && typeof body.口令 === 'string' ? body.口令 : '';
        // 口令每次请求都校验（来源可能是 "null"，不能靠来源判断身份）
        if (!tok) { send(res, 403, { ok: false, error: { code: 'token_invalid', message: '没有口令，已拒绝。口令随面板数据一起给出', 详情: { 带了口令: false } } }, cors); return; }
        if (tok !== token) { send(res, 403, { ok: false, error: { code: 'token_invalid', message: '口令不对，已拒绝', 详情: { 带了口令: true } } }, cors); return; }
        if (!body || body.用户键 !== opts.userKey) { send(res, 403, { ok: false, error: { code: 'user_mismatch', message: '用户键对不上，已拒绝（只写当前面板对应的人）' } }, cors); return; }
        let out;
        try {
          // args.js 的取参约定：值是数组（CLI 解析的形状），这里照它的约定传
          out = knowledge.learnFromPanel(ctx, { 知识点: [body.知识点] });
        } catch (e) {
          if (e instanceof DataError) { send(res, 400, { ok: false, error: { code: e.code, message: e.message, 详情: e.details } }, cors); return; }
          send(res, 500, { ok: false, error: { code: 'internal_error', message: String((e && e.message) || e) } }, cors);
          return;
        }
        state.writes += 1;
        const data = { 写入: out.写入 || null, 已学过: Boolean(out.已学过) };
        if (out.提示) data.提示 = out.提示;
        // 写入成功照常重建面板数据（口令不变，队列/知识条马上更新）；重算失败不影响写入
        try { rebuildMod.afterWrite(ctx); } catch (e) { /* 服务照常 */ }
        send(res, 200, { ok: true, data }, cors);
      });
      return;
    }
    // —— 只读：面板点完「学会了」后取当前的展示与接下来（页面本地推进对不上时兜底） ——
    if (req.method === 'GET' && u.pathname === '/next') {
      const tok = u.searchParams.get('口令') || '';
      if (!tok || tok !== token) { send(res, 403, { ok: false, error: { code: 'token_invalid', message: '口令不对或没有口令，已拒绝', 详情: { 带了口令: Boolean(tok) } } }, cors); return; }
      if ((u.searchParams.get('用户键') || '') !== opts.userKey) { send(res, 403, { ok: false, error: { code: 'user_mismatch', message: '用户键对不上，已拒绝' } }, cors); return; }
      try {
        const loaded = q.loadData(opts.userDir);
        const all = q.withStatus(loaded.records);
        const sel = knowledge.loadSelection(opts.skillDir);
        const now = timeLib.nowIso();
        const kpath = knowledge.replayPath(all, opts.skillDir, now, sel);
        const block = knowledge.panelBlock(all, kpath, q.currentProfile(all) || null, opts.skillDir, now, sel, null);
        send(res, 200, { ok: true, data: { 展示: block.展示, 接下来: block.接下来, 已学数: block.已学数, 总数: block.总数, 各主题: block.各主题, 学完的主题: block.学完的主题 } }, cors);
      } catch (e) {
        if (e instanceof DataError) { send(res, 400, { ok: false, error: { code: e.code, message: e.message } }, cors); return; }
        send(res, 500, { ok: false, error: { code: 'internal_error', message: String((e && e.message) || e) } }, cors);
      }
      return;
    }
    send(res, 404, { ok: false, error: { code: 'not_found', message: '只有 POST /learn（学会某个知识点）和 GET /next（当前展示）' } }, cors);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port || 0, '127.0.0.1', () => {
      const port = server.address().port;
      for (const host of ['127.0.0.1', 'localhost', '[::1]']) ownOrigins.add('http://' + host + ':' + port);
      resolve({
        port,
        token,
        state,
        server,
        // 退出：关监听、删服务文件、重算面板数据把服务字段清掉。重算失败不影响退出。
        shutdown: () => new Promise((done) => {
          try { fs.unlinkSync(infoFile(opts.userDir)); } catch (e) { /* 没有就算了 */ }
          try { rebuildMod.rebuild(opts.skillDir, opts.userDir, { rootDir: opts.rootDir, 短码: opts.userCode || null, 用户数: opts.userCount || 1 }); } catch (e) { /* 下次重建自然清掉 */ }
          server.close(() => done());
        })
      });
    });
  });
}

// —— 守护进程主体（serve-child.js 调）。已有活着的实例 → 返回 {复用:true}，调用方静默退出 ——
async function runDaemon(opts) {
  const existing = readServeInfo(opts.userDir);
  if (existing && pidAlive(existing.进程) && existing.进程 !== process.pid) return { 复用: true, 端口: existing.端口 };
  const srv = await startServer(opts);
  const idleMs = opts.idleMs || idleMsFromEnv();
  writeInfoFile(opts.userDir, { 端口: srv.port, 口令: srv.token, 用户键: opts.userKey, 进程: process.pid, 启动于: timeLib.nowIso() });
  // 口令随重建进面板数据；重算失败不影响服务（下一次写入命令重建时自然带上）
  try { require('./rebuild').rebuild(opts.skillDir, opts.userDir, { rootDir: opts.rootDir, 短码: opts.userCode || null, 用户数: opts.userCount || 1 }); } catch (e) { /* 下次重建补上 */ }
  let stopping = false;
  const stop = async (reason) => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    await srv.shutdown();
    if (opts.onExit) { try { opts.onExit(reason); } catch (e) { /* 回调失败不影响退出 */ } }
    process.exit(0);
  };
  const timer = setInterval(() => {
    if (Date.now() - srv.state.lastRequestAt >= idleMs) stop('空闲退出');
  }, Math.max(1000, Math.min(60000, Math.floor(idleMs / 4))));
  process.on('SIGINT', () => { stop('signal'); });
  process.on('SIGTERM', () => { stop('signal'); });
  return { 复用: false, 端口: srv.port, idleMs };
}

// —— bw serve / 打开面板顺带调用：已在跑就复用，没在跑就拉起守护进程（不等待、失败不影响调用方） ——
// 返回 { 已启动, 复用, 端口?, 原因? }。BWH_SERVE_OFF=1 时只报不启（自动化测试与回放用）。
function ensureServeCmd(ctx, opts) {
  void opts;
  if (process.env.BWH_SERVE_OFF === '1') return { 已启动: false, 复用: false, 原因: '本环境关闭了后台服务' };
  if (!ctx || !ctx.dataDir || !ctx.rootDir) return { 已启动: false, 复用: false, 原因: '还没有当前用户' };
  const existing = readServeInfo(ctx.dataDir);
  if (existing && pidAlive(existing.进程)) return { 已启动: true, 复用: true, 端口: existing.端口, 用户键: existing.用户键 };
  // 用户键 = 首条档案记录 id（和面板数据「用户键」同一个）；还没建档就没有服务
  let userKey = null;
  try {
    const tl = q.profileTimeline(q.withStatus(q.loadData(ctx.dataDir).records));
    userKey = tl.length ? tl[0].r.id : null;
  } catch (e) { userKey = null; }
  if (!userKey) return { 已启动: false, 复用: false, 原因: '还没有建档' };
  try {
    const { spawn } = require('child_process');
    const args = [
      path.join(__dirname, '..', 'serve-child.js'),
      '--root-dir', ctx.rootDir,
      '--user-dir', ctx.dataDir,
      '--skill-dir', ctx.skillDir,
      '--用户键', userKey,
      '--用户数', String(ctx.userCount || 1),
      '--空闲毫秒', String(idleMsFromEnv())
    ];
    if (ctx.userCode) args.push('--用户码', ctx.userCode);
    const p = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true });
    p.unref();
    return { 已启动: true, 复用: false, 端口: null, 说明: '端口与口令由服务进程写进面板数据文件' };
  } catch (e) {
    return { 已启动: false, 复用: false, 原因: '启动失败：' + String((e && e.message) || e) };
  }
}

module.exports = { startServer, runDaemon, ensureServeCmd, readServeInfo, writeInfoFile, pidAlive, originAllowed, infoFile, DEFAULT_IDLE_MS };
