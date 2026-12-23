'use strict';
// 测试公用的小工具。测试里用的数都是假数，没有健康含义。
// 数据一律写在临时目录里（目录名以 bwh-test- 开头），测完删掉，不碰真实的数据目录。只用 Node 自带模块。
// 运行：node tests/run.js（首期）；node tests/营养卡/run.js；node tests/第二期/run.js。
// 设了环境变量 BWH_TEST_TMP，临时目录就建在它下面（数据目录放在含中文和空格的路径下，把三套测试各跑一遍）。

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const { Worker, workerData } = require('worker_threads');

const REPO_ROOT = path.resolve(__dirname, '..');
const SKILL_DIR = path.join(REPO_ROOT, 'plugins', 'bwh-blueweight', 'skills', 'bwh-blueweight');
const BW = path.join(SKILL_DIR, 'scripts', 'bw.js');
// 测试里固定的「现在」
const NOW = '2026-12-04T10:00:00+08:00';
// 健康面板分两个文件：外壳 健康面板.html，数据文件 派生/查看页数据.js（数据目录下的相对路径）
const VIEW_DATA_REL = '派生/查看页数据.js';

function buildBwEnv(envExtra) {
  // 默认关掉知识卡面板写入服务的后台守护进程（0.3.18）：测试与回归不拉起常驻进程；
  // 需要真拉起的用例在 envExtra 里传 BWH_SERVE_OFF: null 删掉它。
  const env = Object.assign({}, process.env, { BWH_NOW: NOW, BWH_SERVE_OFF: '1' }, envExtra || {});
  delete env.BWH_DATA_DIR;
  if (envExtra && envExtra.BWH_DATA_DIR) env.BWH_DATA_DIR = envExtra.BWH_DATA_DIR;
  // envExtra 里传 null 表示「把这个变量从环境里删掉」，用来模拟没有某环境标记的机器（如非 Claude Code 环境）
  for (const k of Object.keys(env)) if (env[k] === null) delete env[k];
  return env;
}

function fullArgs(args, raw) {
  // 0.3.13 输出精简：命令默认只给精简字段，--详细 恢复 0.3.12 的全量输出。
  // 既有断言都建立在全量字段上，这里统一注入 --详细；测「默认精简」的用例传 raw=true 自己控制。
  return raw || args.includes('--详细') ? args : [...args, '--详细'];
}

function parseBwResult(status, stdout, stderr) {
  let json = null;
  try {
    json = JSON.parse((stdout || '').trim());
  } catch (e) {
    throw new Error(`命令输出不是合法 JSON（退出码 ${status}）:\nstdout=${stdout}\nstderr=${stderr}`);
  }
  return { status, json, stdout, stderr };
}

// 真起 node 子进程跑 bw.js（旧跑法；冒烟用例与 BWH_TEST_FORCE_SPAWN=1 对照用）
function runBwProcess(args, envExtra, raw) {
  const env = buildBwEnv(envExtra);
  const full = fullArgs(args, raw);
  const r = spawnSync(process.execPath, [BW, ...full], { encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
  return parseBwResult(r.status, r.stdout || '', r.stderr || '');
}

function replaceEnv(target, source) {
  for (const k of Object.keys(target)) delete target[k];
  for (const k of Object.keys(source)) target[k] = String(source[k]);
}

// 每次调用前清掉技能脚本模块缓存，保证进程内调用和独立 node 进程一样：模块级状态全部全新
function clearSkillRequireCache() {
  const prefix = path.join(SKILL_DIR, 'scripts') + path.sep;
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(prefix)) delete require.cache[key];
  }
}

function runBwInProcess(args, envExtra, raw) {
  const env = buildBwEnv(envExtra);
  const full = fullArgs(args, raw);
  const prevEnvCopy = Object.assign({}, process.env);
  const prevArgv = process.argv;
  const prevExit = process.exitCode;
  const prevOutWrite = process.stdout.write;
  const prevErrWrite = process.stderr.write;
  const prevHomedir = os.homedir;
  let stdout = '';
  let stderr = '';
  replaceEnv(process.env, env);
  // 子进程里 os.homedir() 读的是子进程环境变量；worker 线程里原生调用读的是进程级环境块，
  // 所以按注入后的 env 包装 os.homedir，跑完恢复原函数。
  os.homedir = function () {
    return (process.platform === 'win32' ? (process.env.USERPROFILE || process.env.HOME) : process.env.HOME) || prevHomedir();
  };
  process.argv = [process.execPath, BW, ...full.map(String)];
  process.exitCode = 0;
  process.stdout.write = function (chunk, enc, cb) {
    stdout += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    if (typeof enc === 'function') enc();
    else if (typeof cb === 'function') cb();
    return true;
  };
  process.stderr.write = function (chunk, enc, cb) {
    stderr += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    if (typeof enc === 'function') enc();
    else if (typeof cb === 'function') cb();
    return true;
  };
  let status = 0;
  try {
    clearSkillRequireCache();
    const bw = require(BW);
    bw.runMain();
    status = process.exitCode === undefined || process.exitCode === null ? 0 : Number(process.exitCode);
  } catch (e) {
    stderr += (e && e.stack) || String(e);
    status = 1;
  } finally {
    os.homedir = prevHomedir;
    replaceEnv(process.env, prevEnvCopy);
    process.argv = prevArgv;
    process.exitCode = prevExit === undefined || prevExit === null ? 0 : prevExit;
    process.stdout.write = prevOutWrite;
    process.stderr.write = prevErrWrite;
  }
  return parseBwResult(status, stdout, stderr);
}

function runBw(args, envExtra, raw) {
  if (process.env.BWH_TEST_FORCE_SPAWN === '1') return runBwProcess(args, envExtra, raw);
  return runBwInProcess(args, envExtra, raw);
}

// 多用户（0.3.8）：测试里的写入命令默认有一位用户（模拟先拍过身份卡）。
// 第一次对某个数据根目录跑写入类命令时，先 bw user new --昵称 测试人；user/init/export/只读命令不引导。
// 只认写动词：同名的只读命令（profile get / meal precheck / suggest list / plan 材料）绝不能引导，否则「不建目录」类断言全破。
const bootstrapped = new Set();
const WRITE_VERBS = {
  profile: new Set(['set']),
  meal: new Set(['add']),
  day: new Set(['complete']),
  product: new Set(['add']),
  supplement: new Set(['add']),
  suggest: new Set(['add', 'status']),
  weight: new Set(['add']),
  exercise: new Set(['add', 'hold']),
  know: new Set(['show', 'undo']),
  correct: null, // correct 本身就是写命令
  plan: new Set(['add']),
  view: null
};
function maybeBootstrapUser(args, envExtra) {
  const cmd = args[0];
  const verbs = WRITE_VERBS[cmd];
  if (verbs === undefined) return;
  if (verbs !== null && !verbs.has(args[1])) return;
  const i = args.indexOf('--data-dir');
  if (i < 0 || !args[i + 1]) return;
  const dir = args[i + 1];
  if (bootstrapped.has(dir)) return;
  bootstrapped.add(dir);
  try {
    // 布局里已经有当前用户就不动；有布局没有当前用户（比如 init 刚建过）也补一位
    try {
      const reg = JSON.parse(fs.readFileSync(path.join(dir, '用户.json'), 'utf8'));
      if ((reg.用户 || []).some((u) => u.短码 === reg.当前)) return;
    } catch (e) { /* 读不到注册表就往下新建 */ }
    runBwInProcess(['user', 'new', '--data-dir', dir, '--昵称', '测试人'], { BWH_NOW: NOW }, true);
  } catch (e) { /* 引导失败就交给命令自己报错 */ }
}

function ok(args, envExtra) {
  maybeBootstrapUser(args, envExtra);
  const r = runBw(args, envExtra);
  assert.strictEqual(r.status, 0, `应当成功，却退出 ${r.status}: ${r.stdout}`);
  assert.strictEqual(r.json.ok, true, `ok 应当为 true: ${r.stdout}`);
  return r.json.data;
}

function fail(args, expectedCode, envExtra) {
  maybeBootstrapUser(args, envExtra);
  const r = runBw(args, envExtra);
  assert.notStrictEqual(r.status, 0, `应当失败，却返回退出码 0: ${r.stdout}`);
  assert.strictEqual(r.json.ok, false, `ok 应当为 false: ${r.stdout}`);
  if (expectedCode) {
    assert.strictEqual(r.json.error.code, expectedCode, `错误码应当是 ${expectedCode}，实际是 ${r.json.error.code} (${r.json.error.message})`);
  }
  return r.json.error;
}

// 构造一张极小的合法 JPEG。exifDt 形如 '2026:12:03 12:34:56' 时写进标准 EXIF DateTimeOriginal；不传则没有 EXIF。
function makeJpeg(exifDt, extraTag) {
  const parts = [Buffer.from([0xff, 0xd8])];
  if (exifDt) {
    const dtBuf = Buffer.from(exifDt + '\0', 'ascii'); // 20 字节
    // TIFF 头 (8) + IFD0 (2 + 12 + 4 = 18) + ExifIFD (2 + 12 + 4 = 18) + DateTimeOriginal 字符串 (20) = 64 字节
    const tiff = Buffer.alloc(64);
    tiff.write('II', 0, 'ascii');
    tiff.writeUInt16LE(42, 2);
    tiff.writeUInt32LE(8, 4);        // IFD0 偏移
    tiff.writeUInt16LE(1, 8);        // IFD0 条数
    tiff.writeUInt16LE(0x8769, 10);  // ExifIFDPointer
    tiff.writeUInt16LE(4, 12);       // LONG
    tiff.writeUInt32LE(1, 14);
    tiff.writeUInt32LE(26, 18);      // ExifIFD 偏移
    tiff.writeUInt32LE(0, 22);       // 下一个 IFD = 0
    tiff.writeUInt16LE(1, 26);       // ExifIFD 条数
    tiff.writeUInt16LE(0x9003, 28);  // DateTimeOriginal
    tiff.writeUInt16LE(2, 30);       // ASCII
    tiff.writeUInt32LE(dtBuf.length, 32);
    tiff.writeUInt32LE(44, 36);      // 值偏移
    tiff.writeUInt32LE(0, 40);
    dtBuf.copy(tiff, 44);
    const payload = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
    const len = Buffer.alloc(2);
    len.writeUInt16BE(payload.length + 2, 0);
    parts.push(Buffer.from([0xff, 0xe1]), len, payload);
  }
  // 用注释段放区分字节，让不同测试图有不同的 sha256
  if (extraTag) {
    const com = Buffer.from(extraTag, 'utf8');
    const len = Buffer.alloc(2);
    len.writeUInt16BE(com.length + 2, 0);
    parts.push(Buffer.from([0xff, 0xfe]), len, com);
  }
  parts.push(Buffer.from([0xff, 0xd9]));
  return Buffer.concat(parts);
}

// 把一个目录读成 { 相对路径: 文本 }，用来比较两次生成的结果是否逐字一致
function readTree(dir) {
  const out = {};
  function walk(cur, rel) {
    for (const name of fs.readdirSync(cur).sort()) {
      const full = path.join(cur, name);
      const key = rel ? `${rel}/${name}` : name;
      if (fs.statSync(full).isDirectory()) walk(full, key);
      else out[key] = fs.readFileSync(full, 'utf8');
    }
  }
  walk(dir, '');
  return out;
}

// 读技能目录里的一个文件（文本）
function readSkill(rel) {
  return fs.readFileSync(path.join(SKILL_DIR, rel), 'utf8');
}

// 多用户（0.3.8）：dir 是数据根目录；ud(dir) 是当前用户文件夹（注册表 当前 指向的那个）。
// 测试都只有一位用户，取 用户/ 下唯一一个文件夹。
function ud(dir) {
  const regFile = path.join(dir, '用户.json');
  try {
    const reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
    const cur = (reg.用户 || []).filter((u) => u.短码 === reg.当前)[0] || (reg.用户 || [])[0];
    if (cur) return path.join(dir, ...cur.目录.split('/'));
  } catch (e) { /* 读不到就退回扫描 */ }
  const usersDir = path.join(dir, '用户');
  try {
    const names = fs.readdirSync(usersDir).filter((n) => fs.statSync(path.join(usersDir, n)).isDirectory());
    if (names.length) return path.join(usersDir, names[0]);
  } catch (e) { /* 没有 用户/ 就返回根目录本身（旧布局断言会按原样失败，便于发现问题） */ }
  return dir;
}

// 读出健康面板的外壳、数据文件，和数据文件里的数据
// 多用户：外壳在根目录（dir），数据文件在当前用户文件夹（ud(dir)）
function viewFiles(dir) {
  const html = fs.readFileSync(path.join(dir, '健康面板.html'), 'utf8');
  const js = fs.readFileSync(path.join(ud(dir), ...VIEW_DATA_REL.split('/')), 'utf8');
  return { html, js, data: parseViewData(js) };
}

// 数据文件里的数据。数据文件的写法是固定的：第一行注释，第二行 window.BWH_VIEW_DATA = {…};
// 这里按写法取出中间的 JSON 来解析（得到的是普通对象，可以直接比较），再把整个文件当脚本编译一遍，证明浏览器能执行
function parseViewData(js) {
  const lines = js.split('\n');
  assert.ok(lines[0].startsWith('//'), '数据文件第一行应当是注释');
  const m = /^window\.BWH_VIEW_DATA = (\{.*\});$/.exec(lines[1]);
  assert.ok(m, '数据文件第二行应当是 window.BWH_VIEW_DATA = {…};');
  new vm.Script(js);
  return JSON.parse(m[1]);
}

// 临时目录建在哪一个目录下面：默认是系统临时目录；设了环境变量 BWH_TEST_TMP 就建在它下面（先把它建出来）。
// 所有测试都只通过这里拿临时目录，所以换一个上一级目录就能把全部测试挪到别的路径下跑
// 稳健删除：个别机器（实时防护/索引器长期持有新写文件句柄）上 rmSync 后文件会长期处于
// 「删除挂起」状态——名字还看得见、unlink 无效、rename 却能成功。策略：
//   ① 先按普通办法删（最多 5 秒）；② 还在就把整棵树改名挪到旁边的 .bwh-rm- 垃圾名下（立刻让出原路径），
//   再尽力删一次垃圾件，删不掉就留着（Temp 里的孤儿，不占原路径、不重名）。
function rmStable(p) {
  const deadline = Date.now() + 5000;
  for (;;) {
    try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* force 下 ENOENT 已忽略 */ }
    if (!fs.existsSync(p)) return;
    if (Date.now() > deadline) break;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
  // 删除被长期挂起：改名挪到系统临时目录下的垃圾区（不能留在原目录旁边，否则 readTree 对比派生目录会多出垃圾件）
  const trashDir = path.join(os.tmpdir(), 'bwh-test-trash');
  fs.mkdirSync(trashDir, { recursive: true });
  const junk = path.join(trashDir, path.basename(p) + '.bwh-rm-' + Date.now() + '-' + Math.floor(Math.random() * 1e6));
  try {
    fs.renameSync(p, junk);
  } catch (e) {
    throw new Error('rmStable：删除挂起且改名也失败（' + e.code + '）：' + p);
  }
  try { fs.rmSync(junk, { recursive: true, force: true }); } catch (e) { /* 垃圾件留在系统临时目录，无碍 */ }
}

function tmpBase() {
  if (!process.env.BWH_TEST_TMP) return os.tmpdir();
  const base = path.resolve(process.env.BWH_TEST_TMP);
  fs.mkdirSync(base, { recursive: true });
  return base;
}

// 单条用例执行：独立临时目录、跑完清掉、引导缓存与进程内命令状态按例隔离
function runOneCase(fn) {
  bootstrapped.clear();
  const base = tmpBase();
  const root = fs.mkdtempSync(path.join(base, 'bwh-test-'));
  try {
    fn(root);
    return { ok: true, message: '', stack: '' };
  } catch (e) {
    return { ok: false, message: e && e.message !== undefined ? e.message : String(e), stack: e && e.stack ? String(e.stack) : String(e) };
  } finally {
    rmStable(root);
    bootstrapped.clear();
  }
}

// 用例结果打印格式与旧版完全一致（按用例声明顺序）
function reportResults(results) {
  let passed = 0;
  let failed = 0;
  const failures = [];
  for (const r of results) {
    if (r.ok) {
      passed += 1;
      process.stdout.write(`  PASS  ${r.name}\n`);
    } else {
      failed += 1;
      failures.push(r);
      process.stdout.write(`  FAIL  ${r.name}\n        ${r.message}\n`);
    }
  }
  process.stdout.write(`\n合计：${passed} 通过，${failed} 失败\n`);
  if (failed > 0) {
    for (const f of failures) process.stderr.write(`\n--- ${f.name} ---\n${f.stack}\n`);
    process.exitCode = 1;
  }
}

function workerCount() {
  if (process.env.BWH_TEST_FORCE_SPAWN === '1') {
    // 旧跑法子进程很重，默认少开 worker，指定了 BWH_TEST_WORKERS 则照指定
    if (process.env.BWH_TEST_WORKERS) return Math.max(1, Number(process.env.BWH_TEST_WORKERS));
    return 1;
  }
  if (process.env.BWH_TEST_WORKERS !== undefined && process.env.BWH_TEST_WORKERS !== '') {
    return Math.max(1, Number(process.env.BWH_TEST_WORKERS));
  }
  return Math.min(8, os.cpus().length || 4);
}

// 一组测试。test() 先收集，done() 统一执行：默认 worker 线程池并行，BWH_TEST_WORKERS=1 进程内串行。
// worker 收集模式下（workerData.bwhCollect）：只把 {name, fn} 收进 collectList，由 worker.js 跑指定下标。
const collectList = [];
function getCollectList() {
  return collectList;
}

function suite(title) {
  // 收集模式（worker 线程里）：不打印标题、不执行，收集顺序与主进程完全一致
  if (workerData && workerData.bwhCollect) {
    return {
      test(name, fn) {
        if (process.env.BWH_TEST_FILTER && !name.includes(process.env.BWH_TEST_FILTER)) return;
        collectList.push({ name, fn });
      },
      done() { /* worker.js 在 require 完测试文件后统一驱动执行 */ }
    };
  }

  const cases = [];
  return {
    test(name, fn) {
      // 调试用过滤器：BWH_TEST_FILTER 设了关键字时只跑名字带它的用例（正式跑不设，全部都跑）
      if (process.env.BWH_TEST_FILTER && !name.includes(process.env.BWH_TEST_FILTER)) return;
      cases.push({ name, fn });
    },
    done() {
      process.stdout.write(title + '\n');
      const w = workerCount();
      if (w <= 1 || cases.length <= 1) {
        const results = cases.map((c) => Object.assign({ name: c.name }, runOneCase(c.fn)));
        reportResults(results);
        return;
      }
      const shardCount = Math.min(w, cases.length);
      const shards = Array.from({ length: shardCount }, () => []);
      cases.forEach((c, i) => shards[i % shardCount].push(i));
      const results = new Array(cases.length);
      const suiteFile = require.main ? require.main.filename : '';
      const workerPath = path.join(__dirname, 'worker.js');
      let remaining = shardCount;
      let finished = false;
      const finishOnce = () => {
        if (finished) return;
        finished = true;
        for (let i = 0; i < cases.length; i++) {
          if (!results[i]) results[i] = { name: cases[i].name, ok: false, message: 'worker 未返回这条用例的结果', stack: '' };
        }
        reportResults(results);
      };
      shards.forEach((indices, shardIdx) => {
        const worker = new Worker(workerPath, {
          workerData: { bwhCollect: true, suiteFile, indices, shardIdx }
        });
        worker.on('message', (msg) => {
          if (msg && msg.type === 'case') {
            results[msg.index] = Object.assign({ name: cases[msg.index].name }, msg.result);
          }
        });
        worker.on('error', (err) => {
          for (const idx of indices) {
            if (!results[idx]) results[idx] = { name: cases[idx].name, ok: false, message: 'worker 异常：' + (err && err.message), stack: (err && err.stack) || '' };
          }
        });
        worker.on('exit', (code) => {
          if (code !== 0) {
            for (const idx of indices) {
              if (!results[idx]) results[idx] = { name: cases[idx].name, ok: false, message: `worker 退出码 ${code}，未跑完该用例`, stack: '' };
            }
          }
          remaining -= 1;
          if (remaining === 0) finishOnce();
        });
      });
    }
  };
}

// 一份必填项齐全的档案（假数）
function profileBaseArgs(dir) {
  return [
    'profile', 'set', '--data-dir', dir,
    '--昵称', '测试甲', '--性别', '未填', '--出生年份', '2000',
    '--身高', '10', '--当前体重', '5', '--腰围', '4',
    '--运动习惯', '示例活动', '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false',
    '--过敏-大豆', 'false', '--过敏-其他', '无',
    '--目标体重', '4', '--期望时间', '示例周期'
  ];
}

module.exports = { rmStable, assert, fs, os, path, vm, REPO_ROOT, SKILL_DIR, BW, NOW, VIEW_DATA_REL, runBw, runBwProcess, runBwInProcess, ok, fail, makeJpeg, readTree, readSkill, viewFiles, parseViewData, suite, profileBaseArgs, ud, runOneCase, getCollectList };
