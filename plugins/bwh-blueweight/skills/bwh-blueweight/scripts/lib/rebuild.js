// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 派生文件和查看页的重建。
//   写入命令成功以后，bw.js 在同一次调用里调用这里的 afterWrite：全量重建目标、所有日期的账本和摘要、周报、查看页数据。
//   bw view 也走这里的 rebuild，作手动兜底。两条路是同一段代码，只从 data/ 算、不含系统时钟，所以得到的文件逐字节一样。
//   每个文件都先写临时文件（同一个目录里），再改名替换，页面不会读到写了一半的文件。
//   重建失败不影响记录：记录已经写进 data/。afterWrite 不往外抛，只在返回里标「查看页已更新: false」；
//   下一次写入时又是全量重建，自然补上。

const fs = require('fs');
const path = require('path');
const q = require('./query');
const { loadParams } = require('./params');
const ledger = require('./ledger');
const weight = require('./weight');
const exercise = require('./exercise');
const knowledge = require('./knowledge');
const exerciseEnergy = require('./exercise_energy');
const { loadCalc } = require('./targets');
const view = require('./view');
const analysis = require('./analysis');
const serve = require('./serve');
const { DataError, DATA_FILES } = require('./datadir');

// 健康面板外壳的名字（2026-12-09 起由 查看记录.html 改名，改名逻辑见 LEGACY_SHELL_NAME）；
// 多用户（0.3.8 起）外壳只有一份、放数据根目录，内容是当前用户的：数据文件还在各用户文件夹的
// 派生/查看页数据.js（view.DATA_FILE_REL），外壳用 <script src> 按相对路径载入（见 shellDataSrc）。
const SHELL_NAME = '健康面板.html';
const TEMPLATE = path.join('templates', SHELL_NAME);
// 旧名字的外壳：老数据目录里还有叫这个名字的文件。重建成功后把它删掉，不让两份并存
// （它是派生文件，可删可重建），并在返回里带「改名提示」让助手说一次。
const LEGACY_SHELL_NAME = '查看记录.html';
const RENAMED_SENTENCE = '查看记录.html 已改名为健康面板.html。';
// 「健康面板这次没更新」时让助手加的那一句。返回里的字段名是「回复时加一句」。
const NOT_UPDATED_SENTENCE = '健康面板这次没更新，下次记录时会自动补上。';

// 临时文件的名字里带这一段。目标被别的程序占着时（Windows 上改名会报 EPERM / EBUSY / EACCES）稍等再试几次。
const TMP_MARK = '.bwh-tmp-';
const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RETRIES = 4;
const STALE_TEMP_MS = 10000;
// 重建期间 data/ 又被别的进程写过时，最多重算几轮
const MAX_ROUNDS = 3;

function jsonText(obj) {
  return JSON.stringify(obj, null, 2) + '\n';
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

let tmpSeq = 0;

// 先写临时文件，再改名替换。label 是这个文件在数据目录里的相对路径，报错时用它，不报用户的主目录名。
function writeAtomic(file, text, label) {
  const tmp = path.join(path.dirname(file), path.basename(file) + TMP_MARK + process.pid + '-' + (tmpSeq += 1));
  let replaced = false;
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    for (let attempt = 0; ; attempt++) {
      try {
        fs.renameSync(tmp, file);
        replaced = true;
        return;
      } catch (e) {
        if (attempt >= RETRIES || !RETRY_CODES.has(e && e.code)) throw e;
        sleepMs(25 * (attempt + 1));
      }
    }
  } catch (e) {
    throw new DataError('rebuild_failed', '写不进 ' + label + '（' + reasonOf(e) + '）', { 文件: label, 错误: reasonOf(e) });
  } finally {
    if (!replaced) {
      try { fs.unlinkSync(tmp); } catch (e) { /* 临时文件已经不在了 */ }
    }
  }
}

// 清掉上次留下的临时文件（写到一半进程被结束才会留下）。只在这个工具自己管的目录里找，只删文件，只删放了一会儿的
// （另有一个进程正在写的不碰）。prefix 限定文件名的开头；传 null 不限。
function cleanTempFiles(dir, prefix) {
  let names;
  try { names = fs.readdirSync(dir); } catch (e) { return; }
  const now = Date.now();
  for (const name of names) {
    if (!name.includes(TMP_MARK) || (prefix && !name.startsWith(prefix))) continue;
    const file = path.join(dir, name);
    try {
      const st = fs.statSync(file);
      if (st.isFile() && now - st.mtimeMs > STALE_TEMP_MS) fs.unlinkSync(file);
    } catch (e) { /* 删不掉就留着，不影响重建 */ }
  }
}

// 把目录里后缀是 ext、名字不在 keep 里的文件删掉，返回删掉的名字。删不掉的（被别的程序占着）不报错，记在 failed 里。
function syncDir(dir, keep, ext, failed) {
  const removed = [];
  let names;
  try { names = fs.readdirSync(dir); } catch (e) { return removed; }
  for (const name of names) {
    const file = path.join(dir, name);
    if (!name.endsWith(ext) || keep.includes(name)) continue;
    try {
      if (fs.statSync(file).isFile()) {
        fs.unlinkSync(file);
        removed.push(name);
      }
    } catch (e) {
      failed.push(name);
    }
  }
  return removed;
}

// 给人看的一句原因：错误码或原话，不带本机的完整路径
function reasonOf(e) {
  if (!e) return '未知原因';
  if (e instanceof DataError) return e.message;
  const code = e.code || (e.cause && e.cause.code);
  const text = code ? String(code) : String(e.message || e).split('\n')[0];
  return text.length > 200 ? text.slice(0, 200) + '…' : text;
}

function sameContent(file, text) {
  try { return fs.readFileSync(file, 'utf8') === text; } catch (e) { return false; }
}

// 查看页数据文件的完整路径（数据目录下的 派生/查看页数据.js）
function dataFilePath(dir) {
  return path.join(dir, ...view.DATA_FILE_REL.split('/'));
}

// data/ 五个固定文件加上 分析.jsonl（不在 DATA_FILES 里）的大小和修改时间。重建期间它变了，
// 说明别的进程刚写了一条记录，这一轮算的是旧数据。分析.jsonl 不在就记 '-'。
function dataStamp(dir) {
  const parts = [];
  for (const f of [...DATA_FILES, analysis.ANALYSIS_FILE]) {
    try {
      const st = fs.statSync(path.join(dir, 'data', f));
      parts.push(f + ':' + st.size + ':' + st.mtimeMs);
    } catch (e) {
      parts.push(f + ':-');
    }
  }
  return parts.join('|');
}

// 全量重建。skillDir 是技能目录，userDir 是当前用户文件夹（已建好）。只从 data/ 算。
// opts: { rootDir（数据根目录）, 短码（当前用户）, 用户数 }：外壳写进根目录，数据路径指向用户文件夹。
// 失败时抛 DataError（rebuild_failed 或计算里的错），调用方决定怎么报。
// 重建期间可能有别的写入命令同时跑（一次发来多张卡时，几条命令是分开发的）：写完以后 data/ 和开始时不一样，就再算一轮，
// 最多 MAX_ROUNDS 轮。不加锁：进程被结束以后锁文件还得清理；多算一轮没有这个问题，最坏也只是查看页晚到下一次写入才更新。
function rebuild(skillDir, userDir, opts) {
  const 派生 = path.join(userDir, '派生');
  const dirs = { 账本: path.join(派生, '账本'), 周报: path.join(派生, '周报'), 摘要: path.join(派生, '摘要') };
  const rootDir = opts && opts.rootDir ? opts.rootDir : userDir;
  // 派生/ 被删掉过也能重建：目录不在就建
  for (const d of [派生, dirs.账本, dirs.周报, dirs.摘要]) fs.mkdirSync(d, { recursive: true });
  // 临时文件的前缀不限：外壳改过名（查看记录.html → 健康面板.html），旧名字的临时文件也要清；
  // 这里只删数据目录根下放了一会儿的 .bwh-tmp- 文件，和下面的派生目录清理互不干扰。
  cleanTempFiles(userDir, null);
  cleanTempFiles(派生, null);
  for (const d of Object.values(dirs)) cleanTempFiles(d, null);
  const template = fs.readFileSync(path.join(skillDir, TEMPLATE), 'utf8');
  // 目录前缀：从面板外壳（数据根目录）到当前用户文件夹的相对路径（正斜杠）。外壳在根目录、照片在用户文件夹的 照片/ 下，
  // 查看页数据里的照片路径要带上它才能找到文件（R1 甲-1）；单层布局（数据目录就是用户文件夹）时是空串，不加前缀。
  const 目录前缀 = path.relative(rootDir, userDir).split(path.sep).join('/');
  const who = { 短码: opts && opts.短码 ? opts.短码 : null, 用户数: opts && opts.用户数 ? opts.用户数 : 1, 目录前缀 };
  let res = null;
  for (let round = 1; ; round++) {
    const stamp = dataStamp(userDir);
    res = rebuildOnce(skillDir, userDir, 派生, dirs, template, rootDir, who);
    if (dataStamp(userDir) === stamp || round >= MAX_ROUNDS) break;
  }
  // 新外壳已经写成，才清旧名字的外壳：不让两份并存。它是派生文件，可删可重建。
  // 被别的程序占着（用户正开着旧页面）删不掉就算了，不报错，下一次写入再试。根目录和用户文件夹都清。
  const legacyFile = path.join(rootDir, LEGACY_SHELL_NAME);
  try {
    if (fs.existsSync(legacyFile) && fs.statSync(legacyFile).isFile()) {
      fs.unlinkSync(legacyFile);
      res.改名提示 = RENAMED_SENTENCE;
    }
  } catch (e) { /* 删不掉就留着，不影响这次的重建结果 */ }
  return res;
}

// 外壳里 <script src> 的相对路径：从根目录到当前用户的数据文件。正斜杠 + encodeURI（文件夹名可能带中文）。
function shellDataSrc(rootDir, userDir) {
  const rel = path.relative(rootDir, userDir).split(path.sep).join('/') + '/' + view.DATA_FILE_REL;
  return encodeURI(rel);
}

// 一轮：读 data/（和 data/分析.jsonl），在内存里算好全部内容，再落盘
function rebuildOnce(skillDir, userDir, 派生, dirs, template, rootDir, who) {
  const loaded = q.loadData(userDir);
  const all = q.withStatus(loaded.records);
  const params = loadParams(skillDir);
  const asOf = q.asOf(all);
  // 分析记录（「明天怎么调整」）不在 DATA_FILES 里，单独读；坏行的问题和 data/ 的问题一起给页面
  const analyses = analysis.loadAnalyses(userDir);
  const problems = loaded.problems.concat(analyses.problems);

  // 先在内存里算好全部内容，再落盘
  // 面板写入服务信息（0.3.18 B1）：服务在跑时把一次性口令带进面板数据；服务文件不在就是 null
  let 服务Info = null;
  try {
    const si = serve.readServeInfo(userDir);
    if (si) 服务Info = { 地址: 'http://127.0.0.1:' + si.端口, 口令: si.口令, 用户键: si.用户键 };
  } catch (e) { 服务Info = null; }
  const page = view.pageData(all, params, asOf, problems, analyses.records, who, { 服务Info });
  const embedded = Object.assign({}, page);
  // 不嵌进查看页数据的两块：「周对比」（记录页删了页首周对比；派生/周报照旧生成）和
  // 「建议」（记录页删了「建议」区块；派生/摘要还在用，page.建议 保留）。周对比的旧开关 BWH_SHOW_WEEK 一并取消。
  delete embedded.周对比;
  delete embedded.建议;
  // 甲-1（R1）：查看页数据里的照片路径改为相对面板外壳。记录里存的是用户文件夹内的相对路径（照片/…），
  // 外壳在数据根目录，直接拼会 404；这里只给嵌进查看页数据的副本补上用户文件夹前缀（页面 photoSrc 已按路径段
  // 做 URL 编码，前缀存原样）。派生/账本、派生/摘要、派生/体重.json 里的照片路径保持记录原样——那些文件在
  // 用户文件夹里，按原路径就能找到照片；所以这里的副本要单独拷贝，不能动 page 里的对象。
  if (who.目录前缀) {
    const prefix = who.目录前缀 + '/';
    const withPrefix = (list) => (list || []).map((x) => {
      if (!Array.isArray(x.照片) || !x.照片.length) return x;
      const copy = JSON.parse(JSON.stringify(x));
      copy.照片 = copy.照片.map((f) => prefix + f);
      return copy;
    });
    // embedded 和 page 共享各段对象（浅拷贝），这里整段克隆后再改，page（→ 派生/账本、派生/摘要）不受影响
    const 账本副本 = {};
    for (const d of Object.keys(embedded.账本 || {})) {
      const day = embedded.账本[d];
      if (day && day.已摄入 && Array.isArray(day.已摄入.各餐)) {
        账本副本[d] = Object.assign({}, day, { 已摄入: Object.assign({}, day.已摄入, { 各餐: withPrefix(day.已摄入.各餐) }) });
      } else {
        账本副本[d] = day;
      }
    }
    embedded.账本 = 账本副本;
    const 产品副本 = {};
    for (const d of Object.keys(embedded.产品服用 || {})) 产品副本[d] = withPrefix(embedded.产品服用[d]);
    embedded.产品服用 = 产品副本;
    const 体重记录副本 = {};
    const 体重记录 = (embedded.体重 || {}).记录 || {};
    for (const d of Object.keys(体重记录)) 体重记录副本[d] = withPrefix(体重记录[d]);
    embedded.体重 = Object.assign({}, embedded.体重, { 记录: 体重记录副本 });
  }
  const plan = [{ file: path.join(派生, '目标.json'), text: jsonText(ledger.buildGoal(all, params)), label: '派生/目标.json' }];
  // 派生/体重.json（可删可重建）
  plan.push({ file: path.join(派生, '体重.json'), text: jsonText(weight.buildDerived(all)), label: '派生/体重.json' });
  // 派生/运动.json（可删可重建，纯函数不含系统时钟）
  plan.push({ file: path.join(派生, '运动.json'), text: jsonText(exercise.buildExerciseDerived(all, loadCalc(skillDir), exerciseEnergy.loadExerciseCfg(skillDir))), label: '派生/运动.json' });
  // 派生/知识路径.json（0.3.18 知识卡，可删可重建）：时期、待讲信号、队列、本周焦点，全部由 data/ 记录全量重放
  plan.push({ file: path.join(派生, '知识路径.json'), text: jsonText(knowledge.pathSnapshot(all, skillDir, asOf)), label: '派生/知识路径.json' });
  const ledgerNames = [];
  const summaryNames = [];
  for (const d of page.日期列表) {
    const l = `${d}.json`;
    const s = `${d}.md`;
    plan.push({ file: path.join(dirs.账本, l), text: jsonText(page.账本[d]), label: `派生/账本/${l}` });
    plan.push({ file: path.join(dirs.摘要, s), text: view.summaryMarkdown(page.账本[d], page.建议[d], page.产品服用[d], (page.体重.记录 || {})[d]), label: `派生/摘要/${s}` });
    ledgerNames.push(l);
    summaryNames.push(s);
  }
  const weekNames = [];
  for (const w of page.周对比) {
    const name = `${w.起}_${w.止}.json`;
    plan.push({ file: path.join(dirs.周报, name), text: jsonText(w), label: `派生/周报/${name}` });
    weekNames.push(name);
  }
  // 查看页数据排在派生文件后面：账本都写好了，页面才换到新数据
  plan.push({ file: dataFilePath(userDir), text: view.renderDataFile(embedded), label: view.DATA_FILE_REL });

  // 外壳放在最后一个写：前面的文件没写成都不算「查看页更新了」。旧的查看页（包括数据嵌在页面里的老写法）留到这时才换，
  // 重建失败时用户打开的还是上一次的完整页面，不会读到写了一半的文件。
  // 外壳基本不变：内容一样就不重写。外壳在根目录，数据路径指向当前用户文件夹。
  const shellText = view.renderShell(template, shellDataSrc(rootDir, userDir));

  const written = [];
  for (const item of plan) {
    writeAtomic(item.file, item.text, item.label);
    written.push(item.label);
  }
  const shellFile = path.join(rootDir, SHELL_NAME);
  if (!sameContent(shellFile, shellText)) {
    writeAtomic(shellFile, shellText, SHELL_NAME);
    written.push(SHELL_NAME);
  }
  // 多余的旧文件（记录被更正到别的日子、撤销以后那一天没有记录了）删掉
  const failed = [];
  const removed = [
    ...syncDir(dirs.账本, ledgerNames, '.json', failed).map((n) => `派生/账本/${n}`),
    ...syncDir(dirs.周报, weekNames, '.json', failed).map((n) => `派生/周报/${n}`),
    ...syncDir(dirs.摘要, summaryNames, '.md', failed).map((n) => `派生/摘要/${n}`)
  ];
  const res = { 写入的文件: written, 删除的旧文件: removed, 日期数: page.日期列表.length, 周数: page.周对比.length, 计算基准时间: asOf };
  if (failed.length) res.没能删除的旧文件 = failed;
  if (loaded.problems.length) res.数据问题 = loaded.problems;
  return res;
}

// 写入命令成功以后调用（bw.js）。重建成功返回 { 查看页已更新: true, 查看页 }（查看页 = 根目录的外壳）；
// 数据目录里有旧名字的外壳（查看记录.html）并且这次删掉了时，另带「改名提示」（让助手说一次）；
// 失败不抛：返回 { 查看页已更新: false, 查看页, 查看页未更新原因, 回复时加一句 }，记录不受影响。
function afterWrite(ctx) {
  const page = path.join(ctx.rootDir, SHELL_NAME);
  try {
    const res = rebuild(ctx.skillDir, ctx.dataDir, { rootDir: ctx.rootDir, 短码: ctx.userCode, 用户数: ctx.userCount });
    const out = { 查看页已更新: true, 查看页: page };
    if (res.改名提示) out.改名提示 = res.改名提示;
    return out;
  } catch (e) {
    if (process.env.BWH_DEBUG && e && e.stack) process.stderr.write(e.stack + '\n');
    let exists = false;
    try { exists = fs.existsSync(page); } catch (e2) { exists = false; }
    return { 查看页已更新: false, 查看页: exists ? page : null, 查看页未更新原因: reasonOf(e), 回复时加一句: NOT_UPDATED_SENTENCE };
  }
}

// ———— 多用户（0.3.8）：根目录唯一的外壳 ————
// refreshRootShell：按注册表把根目录外壳刷成当前用户的内容；没有当前用户时写提示页。
// 换人（user use/new）、删除、迁移之后调用；返回 { 查看页 }，失败不抛（下一次写入再补）。
function refreshRootShell(skillDir, rootDir, reg) {
  const entry = (reg.用户 || []).find((u) => u.短码 === reg.当前) || null;
  const page = path.join(rootDir, SHELL_NAME);
  if (!entry) {
    writePromptShell(rootDir);
    return { 查看页: page, 提示页: true };
  }
  const userDir = path.join(rootDir, ...entry.目录.split('/'));
  rebuild(skillDir, userDir, { rootDir, 短码: entry.短码, 用户数: (reg.用户 || []).length });
  return { 查看页: page };
}

// 没有当前用户时的根目录外壳：只显示「请拍身份卡」。
function writePromptShell(rootDir) {
  fs.mkdirSync(rootDir, { recursive: true });
  const html = '<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>健康面板</title>\n<style>\n:root { --abyss:#050F1F; --navy:#0B2244; --sky:#A9CBE8; --mist:#E9F0F6; --steel:#2F6BA8; }\nhtml,body { margin:0; padding:0; background:var(--abyss); color:var(--mist);\n  font-family:"Fusion Pixel","Noto Sans SC",system-ui,sans-serif; }\nmain { max-width:560px; margin:0 auto; padding:64px 24px; }\nh1 { font-size:24px; color:var(--sky); margin:0 0 24px; }\n.box { background:var(--navy); border:2px solid var(--steel); padding:24px; line-height:1.8; }\n</style>\n</head>\n<body>\n<main>\n<h1>BlueWeight · 健康面板</h1>\n<div class="box">\n还没有当前用户。<br>\n请拍一下<b>身份卡</b>（写上你的昵称），发给 AI 助手；助手会按身份卡建好你的档案，这里就会显示你的健康面板。\n</div>\n</main>\n</body>\n</html>\n';
  writeAtomic(path.join(rootDir, SHELL_NAME), html, SHELL_NAME);
}

module.exports = { rebuild, afterWrite, refreshRootShell, writePromptShell, writeAtomic, dataFilePath, reasonOf, SHELL_NAME, LEGACY_SHELL_NAME, RENAMED_SENTENCE, NOT_UPDATED_SENTENCE };
