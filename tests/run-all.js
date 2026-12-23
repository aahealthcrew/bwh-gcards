#!/usr/bin/env node
'use strict';
// 总跑器：七套原测试 + 真进程冒烟套件。
// 用法：
//   node tests/run-all.js                         默认并行跑全部套件（每套件内部再用 worker 并行）
//   node tests/run-all.js --serial                套件串行、每套件 BWH_TEST_WORKERS=1 完全串行
//   node tests/run-all.js --parallel 3            同时最多跑 3 个套件进程
//   node tests/run-all.js --workers 2             每个套件内部用 2 个 worker 线程（默认并行时 2、--serial 时 1）
//   node tests/run-all.js --only root,营养卡       只跑指定 label 的套件
//   node tests/run-all.js --out <目录>             结果与日志写到指定目录（默认系统临时目录下唯一目录）
//   node tests/run-all.js --no-smoke               不跑真进程冒烟套件（原 7 套严格对照用）
// 环境变量原样透传给各套件子进程（如 BWH_TEST_FORCE_SPAWN=1 走旧跑法子进程对照）。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BASE_SUITES = [
  { label: 'root', rel: 'tests/run.js' },
  { label: '营养卡', rel: 'tests/营养卡/run.js' },
  { label: '单餐回复稿', rel: 'tests/单餐回复稿/run.js' },
  { label: '多用户', rel: 'tests/多用户/run.js' },
  { label: '导出', rel: 'tests/导出/run.js' },
  { label: '技能瘦身', rel: 'tests/技能瘦身/run.js' },
  { label: '第二期', rel: 'tests/第二期/run.js' },
  { label: '运动卡', rel: 'tests/运动卡/run.js' },
  { label: '知识卡', rel: 'tests/知识卡/run.js' }
];
const SMOKE = { label: '进程冒烟', rel: 'tests/进程冒烟/run.js' };

function parseArgs(argv) {
  const o = { serial: false, parallel: null, workers: null, only: null, out: null, smoke: true, filter: null };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--serial') o.serial = true;
    else if (a === '--parallel') o.parallel = Number(argv[++i]);
    else if (a === '--workers') o.workers = Number(argv[++i]);
    else if (a === '--filter') o.filter = String(argv[++i]);
    else if (a === '--only') o.only = new Set(String(argv[++i]).split(',').map((s) => s.trim()).filter(Boolean));
    else if (a === '--out') o.out = path.resolve(argv[++i]);
    else if (a === '--no-smoke') o.smoke = false;
    else { console.error('未知参数：' + a); process.exit(2); }
  }
  return o;
}

function runOne(suite, opts, outDir, workers) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const env = Object.assign({}, process.env, {
      BWH_TEST_SUITE_LABEL: suite.label,
      BWH_TEST_WORKERS: String(workers),
      BWH_SERVE_OFF: '1' // 默认不拉起知识卡面板写入服务的守护进程；个别用例自己在 env 里删掉它
    });
    delete env.BWH_DATA_DIR;
    if (opts.filter) env.BWH_TEST_FILTER = opts.filter;
    else delete env.BWH_TEST_FILTER;
    const child = spawn(process.execPath, [path.join(ROOT, ...suite.rel.split('/'))], {
      cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', (err) => {
      stderr += '\n[runner spawn error] ' + (err && err.stack || err);
    });
    child.on('exit', (code, signal) => {
      const durationMs = Date.now() - t0;
      const logText = stdout + (stderr ? '\n' + stderr : '');
      fs.writeFileSync(path.join(outDir, suite.label + '.log'), logText, 'utf8');
      const cases = [];
      for (const line of logText.split(/\r?\n/)) {
        const m = /^\s*(PASS|FAIL)\s+(.*)$/.exec(line);
        if (m) cases.push({ status: m[1], name: m[2] });
      }
      resolve({
        label: suite.label,
        rel: suite.rel,
        durationMs,
        exitCode: code,
        signal: signal || null,
        pass: cases.filter((c) => c.status === 'PASS').length,
        fail: cases.filter((c) => c.status === 'FAIL').length,
        tail: stdout.trim().split(/\r?\n/).slice(-3),
        cases
      });
    });
  });
}

async function main() {
  const opts = parseArgs(process.argv);
  let suites = BASE_SUITES.slice();
  if (opts.smoke) suites.push(SMOKE);
  if (opts.only) suites = suites.filter((s) => opts.only.has(s.label));
  const outDir = opts.out || fs.mkdtempSync(path.join(os.tmpdir(), 'bwh-runall-'));
  fs.mkdirSync(outDir, { recursive: true });

  const suiteParallel = opts.serial ? 1 : (opts.parallel || suites.length);
  const defaultWorkers = opts.serial ? 1 : 2;
  const workers = opts.workers !== null ? opts.workers : defaultWorkers;

  const startedAt = Date.now();
  const results = new Array(suites.length);
  let next = 0;
  async function poolWorker() {
    for (;;) {
      const i = next++;
      if (i >= suites.length) return;
      results[i] = await runOne(suites[i], opts, outDir, workers);
      const r = results[i];
      process.stdout.write(`[${r.label}] ${r.pass} 通过，${r.fail} 失败，${(r.durationMs / 1000).toFixed(1)}s（退出码 ${r.exitCode}）\n`);
      fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify({ totalMs: Date.now() - startedAt, finished: false, results: results.filter(Boolean) }, null, 2), 'utf8');
    }
  }
  await Promise.all(Array.from({ length: Math.min(suiteParallel, suites.length) || 1 }, () => poolWorker()));

  const totalMs = Date.now() - startedAt;
  const sumSerialMs = results.reduce((s, r) => s + r.durationMs, 0);
  const totalPass = results.reduce((s, r) => s + r.pass, 0);
  const totalFail = results.reduce((s, r) => s + r.fail, 0);
  const badExit = results.filter((r) => r.exitCode !== 0);
  const summary = { totalMs, sumSuiteMs: sumSerialMs, finished: true, wallParallel: suiteParallel > 1 && !opts.serial, suiteParallel, workersPerSuite: workers, totalPass, totalFail, results };
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');

  process.stdout.write('\n—— 按套件耗时（wall） ——\n');
  for (const r of results) process.stdout.write(`${r.label}: ${(r.durationMs / 1000).toFixed(1)}s（${r.pass} 过 / ${r.fail} 败）\n`);
  process.stdout.write(`总墙钟 ${(totalMs / 1000).toFixed(1)}s；各套件耗时之和 ${(sumSerialMs / 1000).toFixed(1)}s；合计 ${totalPass} 过 ${totalFail} 败；结果目录 ${outDir}\n`);
  process.exitCode = badExit.length > 0 ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 2; });
