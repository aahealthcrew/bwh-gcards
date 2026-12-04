'use strict';
// 只读、计算、派生和校验命令：where / init / photo time / profile get / list / get / ledger / check-ul / week / month / view / validate。
// 所有只读命令都不建目录、不写文件；计算命令只从 data/ 算，不读派生文件。
// 分期（开发说明 v1.3 第 1、10.6 节）：ledgerCmd、checkUlCmd、weekCmd、monthCmd 是第二期命令（第二期，首期不调用），
// 代码已经写好、测试能过，留着不删；其余是首期和首期辅助的命令。

const fs = require('fs');
const os = require('os');
const path = require('path');
const { DataError, DATA_VERSION, DATA_FILES, ensureDataDir, inspectDataDir, compareVersion, readJson } = require('./datadir');
const { validateRecord } = require('./schema');
const photos = require('./photos');
const q = require('./query');
const { loadParams, loadUl } = require('./params');
const ledger = require('./ledger');
const ulLib = require('./ul');
const viewLib = require('./view');
const { today, weekRange, monthRange } = require('./time');
const a = require('./args');

function cleanRecord(r) {
  const out = Object.assign({}, r);
  delete out._file;
  return out;
}

// 只读加载 data/。目录不存在时不报错、不建目录，返回空数据。
function readAll(dataDir) {
  const inspect = inspectDataDir(dataDir);
  if (!inspect.存在) {
    return { inspect, all: [], raw: [], problems: [], 提示: null };
  }
  const loaded = q.loadData(dataDir);
  const all = q.withStatus(loaded.records);
  let tip = null;
  if (inspect.version && compareVersion(inspect.version, DATA_VERSION) > 0) {
    tip = '数据格式版本比插件新，请更新插件；当前只能读，不能写';
  }
  return { inspect, all, raw: loaded.records, problems: loaded.problems, files: loaded.文件, 提示: tip };
}

// ---------- 用户级允许规则的检测（只读：不建文件、不改文件） ----------
// 背景（第 4、5 步实测）：SKILL.md 的 allowed-tools 只在调用技能的那一轮生效，不跨用户回合。
// 多轮对话里，之后回合要运行 bw.js（Bash）和读卡片细则（Read），靠用户级 settings.json 的
// permissions.allow 放行。这里只回答「配了没有、建议配什么」，写不写由用户决定。

const HOME_POSIX = os.homedir().replace(/\\/g, '/');
const IS_WIN = process.platform === 'win32';

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 路径通配符转成正则片段：** 跨目录，* 只匹配一段之内，? 匹配单个字符（按 gitignore 的习惯）
function globToRegexSource(pattern) {
  const marked = pattern.replace(/\*\*/g, '\u0000');
  let out = '';
  for (let i = 0; i < marked.length; i++) {
    const ch = marked[i];
    if (ch === '\u0000') {
      if (i === 0 && marked[i + 1] === '/') {
        out += '(?:.*/)?';
        i++;
      } else if (marked[i - 1] === '/' && marked[i + 1] === '/') {
        out = out.slice(0, -1) + '(?:/.*)?/';
        i++;
      } else {
        out += '.*';
      }
    } else if (ch === '*') {
      out += '[^/]*';
    } else if (ch === '?') {
      out += '[^/]';
    } else {
      out += escapeRegex(ch);
    }
  }
  return out;
}

// 把 Read 规则里的路径写成统一形式：正斜杠、~/ 换成主目录、去掉开头的 //、相对路径按主目录补全
function normalizeRulePath(p) {
  let s = p.trim().replace(/\\/g, '/');
  if (s.startsWith('~/')) return HOME_POSIX + s.slice(1);
  if (s.startsWith('//')) s = s.slice(1);
  if (!s.startsWith('/') && !/^[A-Za-z]:\//.test(s)) s = HOME_POSIX + '/' + s;
  return s.replace(/\/+$/, '');
}

function ruleBody(rule, tool) {
  if (typeof rule !== 'string') return null;
  const m = new RegExp('^' + tool + '\\((\\S[\\s\\S]*)\\)$', 'i').exec(rule.trim());
  return m ? m[1].trim() : null;
}

// Bash(node "<bw.js 路径>" *)：路径可以带通配符（市场安装的路径里版本号目录写成 *）
function bashRuleMatches(rule, normScript) {
  const body = ruleBody(rule, 'Bash');
  if (!body) return false;
  const m = /^node\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s*\*$/.exec(body.replace(/\\/g, '/'));
  if (!m) return false;
  return new RegExp('^' + globToRegexSource(normalizeRulePath(m[1] || m[2] || m[3])) + '$', IS_WIN ? 'i' : '').test(normScript);
}

// Read(<技能目录>/**)：只认以 ** 结尾的写法；不带 ** 的目录规则不保证能放行目录里的文件
function readRuleMatches(rule, normDir) {
  const body = ruleBody(rule, 'Read');
  if (!body) return false;
  const pattern = body.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!pattern.endsWith('**')) return false;
  return new RegExp('^' + globToRegexSource(normalizeRulePath(pattern)) + '$', IS_WIN ? 'i' : '').test(normDir + '/x');
}

// 建议的两条规则原文。市场安装的路径里版本号目录换成 *，以后升级插件不用重配。
// Bash 规则里的路径要和模型实际敲的命令一致，所以写完整路径；Read 规则在主目录下时写成 ~/ 开头。
function suggestedRules(skillDir) {
  const normScript = path.join(skillDir, 'scripts', 'bw.js').replace(/\\/g, '/');
  const marketRe = /(\/bwh-blueweight\/)[^/]+(\/skills\/bwh-blueweight)/i;
  const dir = normScript.replace(marketRe, '$1*$2').replace(/\/scripts\/bw\.js$/, '');
  const homePrefix = HOME_POSIX + '/';
  const underHome = IS_WIN ? dir.toLowerCase().startsWith(homePrefix.toLowerCase()) : dir.startsWith(homePrefix);
  const shown = underHome ? '~' + dir.slice(HOME_POSIX.length) : dir;
  return [`Bash(node "${dir}/scripts/bw.js" *)`, `Read(${shown}/**)`];
}

function inspectAllowRule(skillDir) {
  const normScript = path.join(skillDir, 'scripts', 'bw.js').replace(/\\/g, '/');
  const normDir = path.join(skillDir).replace(/\\/g, '/');
  const suggested = suggestedRules(skillDir);

  const configDir = process.env.CLAUDE_CONFIG_DIR
    ? path.resolve(process.env.CLAUDE_CONFIG_DIR)
    : path.join(os.homedir(), '.claude');
  const settingsFile = path.join(configDir, 'settings.json');
  const base = { 设置文件: settingsFile, 建议规则: suggested, 已配规则: [], 提示: null };
  if (!fs.existsSync(settingsFile)) {
    return Object.assign(base, { 已配: false });
  }
  const parsed = readJson(settingsFile);
  if (!parsed.ok || !parsed.json || typeof parsed.json !== 'object' || Array.isArray(parsed.json)) {
    return Object.assign(base, { 已配: false, 提示: '用户级设置文件读不出来（JSON 格式不对）' });
  }
  const perms = parsed.json.permissions;
  const allow = perms && Array.isArray(perms.allow) ? perms.allow : [];
  const hasBash = allow.some((r) => bashRuleMatches(r, normScript));
  const hasRead = allow.some((r) => readRuleMatches(r, normDir));
  return Object.assign(base, { 已配: hasBash && hasRead, 已配规则: allow.filter((r) => bashRuleMatches(r, normScript) || readRuleMatches(r, normDir)) });
}

function whereCmd(ctx, opts) {
  a.checkAllowed(opts, []);
  const inspect = inspectDataDir(ctx.dataDir);
  const perm = inspectAllowRule(ctx.skillDir);
  const out = {
    数据目录: ctx.dataDir,
    来源: ctx.dataDirSource,
    插件目录: ctx.skillDir,
    存在: inspect.存在,
    数据版本: inspect.version,
    插件支持版本: DATA_VERSION,
    可写: inspect.可写,
    问题: inspect.问题,
    用户级设置: perm.设置文件,
    允许规则已配: perm.已配,
    建议允许规则: perm.建议规则
  };
  if (perm.已配规则.length) out.已配规则 = perm.已配规则;
  if (perm.提示) out.设置读取提示 = perm.提示;
  return out;
}

function initCmd(ctx, opts) {
  a.checkAllowed(opts, []);
  const info = ensureDataDir(ctx.dataDir);
  return {
    数据目录: info.dir,
    来源: ctx.dataDirSource,
    数据版本: info.version,
    新建: info.created
  };
}

function photoTimeCmd(ctx, opts) {
  a.checkAllowed(opts, ['文件']);
  const file = a.reqStr(opts, '文件');
  const res = photos.photoTime(file);
  if (!res.ok) throw new DataError(res.code, '找不到照片文件：' + file, { 文件: file });
  return { 文件: res.file, sha256: res.sha256, 字节: res.字节, 拍摄时间: res.拍摄时间, 说明: res.说明 };
}

function profileGet(ctx, opts) {
  a.checkAllowed(opts, ['历史']);
  const showHistory = a.flagBool(opts, '历史', false);
  const state = readAll(ctx.dataDir);
  const list = q.effective(state.all, '档案')
    .sort((x, y) => q.compareTime(x.发生时间, y.发生时间) || q.compareTime(x.记录时间, y.记录时间) || (x.id < y.id ? -1 : 1));
  const current = list.length ? cleanRecord(list[list.length - 1]) : null;
  const out = { 数据目录存在: state.inspect.存在, 档案: current, 历史条数: list.length };
  if (showHistory) out.历史 = list.map(cleanRecord);
  if (state.提示) out.提示 = state.提示;
  return out;
}

function listCmd(ctx, opts) {
  a.checkAllowed(opts, ['类型', '日期', '含已更正']);
  const type = a.one(opts, '类型');
  const date = a.has(opts, '日期') ? a.parseDateArg(a.one(opts, '日期'), '--日期') : null;
  const includeCorrected = a.flagBool(opts, '含已更正', false);
  const state = readAll(ctx.dataDir);
  let rows = state.all;
  if (!includeCorrected) rows = rows.filter((r) => r.当前状态 !== '已更正');
  if (type) rows = rows.filter((r) => r.类型 === type);
  if (date) {
    rows = rows.filter((r) => (r.类型 === '建议' ? r.归属日期 === date : q.dayOf(r) === date));
  }
  const out = { 数据目录存在: state.inspect.存在, 条数: rows.length, 记录: rows.map(cleanRecord) };
  if (state.提示) out.提示 = state.提示;
  return out;
}

function getCmd(ctx, opts) {
  a.checkAllowed(opts, ['id']);
  const id = a.reqStr(opts, 'id');
  const state = readAll(ctx.dataDir);
  const rec = q.findById(state.all, id);
  if (!rec) throw new DataError('record_not_found', '找不到这条记录：' + id, { id });
  const latest = q.currentOf(state.all, id);
  const out = { 记录: cleanRecord(rec) };
  if (latest && latest.id !== rec.id) out.最新有效编号 = latest.id;
  if (state.提示) out.提示 = state.提示;
  return out;
}

// ---------- 以下四个是第二期命令：第二期，首期不调用 ----------

function ledgerCmd(ctx, opts) {
  a.checkAllowed(opts, ['日期']);
  const date = a.has(opts, '日期') ? a.parseDateArg(a.one(opts, '日期'), '--日期') : today();
  const state = readAll(ctx.dataDir);
  const params = loadParams(ctx.skillDir);
  const res = ledger.buildDay(state.all, date, params);
  if (state.problems.length) res.数据问题 = state.problems;
  if (state.提示) res.提示 = state.提示;
  return res;
}

function checkUlCmd(ctx, opts) {
  a.checkAllowed(opts, ['日期']);
  const date = a.has(opts, '日期') ? a.parseDateArg(a.one(opts, '日期'), '--日期') : today();
  const state = readAll(ctx.dataDir);
  const params = loadParams(ctx.skillDir);
  const ul = loadUl(ctx.skillDir);
  const res = ulLib.checkUl(state.all, date, params, ul);
  if (state.problems.length) res.数据问题 = state.problems;
  if (state.提示) res.提示 = state.提示;
  return res;
}

function weekCmd(ctx, opts) {
  a.checkAllowed(opts, ['日期', '起', '止']);
  let start;
  let end;
  if (a.has(opts, '起') || a.has(opts, '止')) {
    if (a.has(opts, '日期')) throw new DataError('invalid_arg', '--日期 和 --起/--止 不能同时传', null);
    start = a.reqDate(opts, '起');
    end = a.reqDate(opts, '止');
    if (end < start) throw new DataError('invalid_arg', '结束日期不能早于开始日期', { 起: start, 止: end });
  } else {
    const ref = a.has(opts, '日期') ? a.parseDateArg(a.one(opts, '日期'), '--日期') : today();
    const r = weekRange(ref);
    start = r.起;
    end = r.止;
  }
  const state = readAll(ctx.dataDir);
  const res = ledger.buildPeriod(state.all, '周', start, end);
  if (state.problems.length) res.数据问题 = state.problems;
  if (state.提示) res.提示 = state.提示;
  return res;
}

function monthCmd(ctx, opts) {
  a.checkAllowed(opts, ['月份']);
  const ym = a.has(opts, '月份') ? a.one(opts, '月份') : today().slice(0, 7);
  const r = monthRange(ym);
  if (!r) throw new DataError('invalid_arg', '月份应当写成 YYYY-MM，现在是：' + ym, { 月份: ym });
  const state = readAll(ctx.dataDir);
  const res = ledger.buildPeriod(state.all, '月', r.起, r.止);
  if (state.problems.length) res.数据问题 = state.problems;
  if (state.提示) res.提示 = state.提示;
  return res;
}

// ---------- 以上四个是第二期命令；以下是首期命令 ----------

function viewCmd(ctx, opts) {
  a.checkAllowed(opts, []);
  const info = ensureDataDir(ctx.dataDir);
  const loaded = q.loadData(info.dir);
  const all = q.withStatus(loaded.records);
  const params = loadParams(ctx.skillDir);
  const template = fs.readFileSync(path.join(ctx.skillDir, 'templates', '查看记录.html'), 'utf8');
  const res = viewLib.regenerate(info, all, params, template, loaded.problems);
  res.数据目录 = info.dir;
  res.查看页 = path.join(info.dir, '查看记录.html');
  if (loaded.problems.length) res.数据问题 = loaded.problems;
  return res;
}

function validateCmd(ctx, opts) {
  a.checkAllowed(opts, []);
  const problems = [];
  const inspect = inspectDataDir(ctx.dataDir);
  const counts = {};
  let total = 0;

  if (!inspect.存在) {
    throw new DataError('data_dir_not_found', '数据目录不存在：' + ctx.dataDir, { 数据目录: ctx.dataDir });
  }
  if (inspect.问题) {
    problems.push({ 文件: 'VERSION', 问题: inspect.问题, 数据版本: inspect.version, 插件支持版本: DATA_VERSION });
  }

  // 允许放在每个文件里的记录类型
  const allowedInFile = {};
  for (const [type, spec] of Object.entries(ctx.schema.记录)) {
    if (!allowedInFile[spec.文件]) allowedInFile[spec.文件] = [];
    allowedInFile[spec.文件].push(type);
  }

  const loaded = q.loadData(ctx.dataDir);
  for (const p of loaded.problems) problems.push(p);

  const byId = new Map();
  const correctedBy = new Map();
  const resolvedRoot = path.resolve(ctx.dataDir);

  for (const f of DATA_FILES) {
    const key = f.replace('.jsonl', '');
    const fileRes = loaded.文件[key];
    counts[f] = fileRes.records.length;
    total += fileRes.records.length;

    fileRes.records.forEach((rec, idx) => {
      const loc = { 文件: f, 序号: idx + 1, id: rec.id === undefined ? null : rec.id };
      if (typeof rec.类型 !== 'string' || !ctx.schema.记录[rec.类型]) {
        problems.push(Object.assign({}, loc, { 问题: '不认识的记录类型：' + String(rec.类型) }));
        return;
      }
      if (!(allowedInFile[f] || []).includes(rec.类型)) {
        problems.push(Object.assign({}, loc, { 问题: `类型为「${rec.类型}」的记录不应当放在 ${f} 里` }));
      }
      const errs = validateRecord(ctx.schema, rec.类型, rec);
      for (const e of errs) {
        problems.push(Object.assign({}, loc, { 字段: e.字段, 问题: e.问题 }));
      }
      if (typeof rec.id === 'string') {
        if (byId.has(rec.id)) {
          problems.push(Object.assign({}, loc, { 问题: 'id 重复：' + rec.id }));
        } else {
          byId.set(rec.id, { file: f, rec });
        }
      }
      // 检查照片文件是否存在，且路径不越出数据目录
      if (Array.isArray(rec.照片)) {
        for (const rel of rec.照片) {
          if (typeof rel !== 'string') continue;
          const abs = path.resolve(photos.absPhotoPath(ctx.dataDir, rel));
          if (!abs.startsWith(resolvedRoot + path.sep)) {
            problems.push(Object.assign({}, loc, { 字段: '照片', 问题: '照片路径越出了数据目录：' + rel }));
          } else if (!fs.existsSync(abs)) {
            problems.push(Object.assign({}, loc, { 字段: '照片', 问题: '找不到照片文件：' + rel }));
          }
        }
      }
    });
  }

  // 跨记录引用检查
  for (const { file, rec } of byId.values()) {
    const loc = { 文件: file, id: rec.id };
    if (typeof rec.更正自 === 'string') {
      const target = byId.get(rec.更正自);
      if (!target) {
        problems.push(Object.assign({}, loc, { 字段: '更正自', 问题: '找不到被更正的记录：' + rec.更正自 }));
      } else {
        if (target.rec.类型 !== rec.类型) {
          problems.push(Object.assign({}, loc, { 字段: '更正自', 问题: `不能用「${rec.类型}」去更正「${target.rec.类型}」` }));
        }
        if (correctedBy.has(rec.更正自)) {
          problems.push(Object.assign({}, loc, { 字段: '更正自', 问题: `同一条记录 ${rec.更正自} 被更正了两次（还有 ${correctedBy.get(rec.更正自)}）` }));
        } else {
          correctedBy.set(rec.更正自, rec.id);
        }
      }
      // 环检测
      const seen = new Set([rec.id]);
      let cur = rec.更正自;
      while (typeof cur === 'string') {
        if (seen.has(cur)) {
          problems.push(Object.assign({}, loc, { 字段: '更正自', 问题: '更正链成环' }));
          break;
        }
        seen.add(cur);
        const next = byId.get(cur);
        cur = next ? next.rec.更正自 : null;
      }
    }
    if (rec.类型 === '建议状态变更') {
      const t = byId.get(rec.建议编号);
      if (!t || t.rec.类型 !== '建议') {
        problems.push(Object.assign({}, loc, { 字段: '建议编号', 问题: '找不到对应的建议：' + rec.建议编号 }));
      }
      if (typeof rec.替代它的建议编号 === 'string') {
        const rep = byId.get(rec.替代它的建议编号);
        if (!rep || rep.rec.类型 !== '建议') {
          problems.push(Object.assign({}, loc, { 字段: '替代它的建议编号', 问题: '找不到替代它的建议：' + rec.替代它的建议编号 }));
        }
      }
    }
    if (rec.类型 === '产品服用' && typeof rec.关联建议编号 === 'string') {
      const t = byId.get(rec.关联建议编号);
      if (!t || t.rec.类型 !== '建议') {
        problems.push(Object.assign({}, loc, { 字段: '关联建议编号', 问题: '找不到关联的建议：' + rec.关联建议编号 }));
      }
    }
  }

  const allWithStatus = q.withStatus(loaded.records);
  const correctedIds = allWithStatus.filter((r) => r && r.当前状态 === '已更正').map((r) => ({
    id: r.id,
    类型: r.类型,
    当前状态: '已更正',
    被更正为: correctedBy.get(r.id) || null
  }));

  const summary = {
    通过: problems.length === 0,
    数据目录: ctx.dataDir,
    数据版本: inspect.version,
    记录总数: total,
    有效记录数: total - correctedIds.length,
    已更正条数: correctedIds.length,
    已更正记录: correctedIds,
    各文件条数: counts,
    问题数: problems.length,
    问题: problems
  };
  if (problems.length > 0) {
    throw new DataError('data_invalid', `校验没通过：发现 ${problems.length} 处问题`, summary);
  }
  return summary;
}

module.exports = { whereCmd, initCmd, photoTimeCmd, profileGet, listCmd, getCmd, ledgerCmd, checkUlCmd, weekCmd, monthCmd, viewCmd, validateCmd };
