// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 只读、计算、派生和校验命令：where / rules add / init / photo time / meal precheck / profile get / list / get / ledger / check-ul / plan / week / month / view / validate。
// 所有只读命令都不建目录、不写文件；计算命令只从 data/ 算，不读派生文件。
// rules add 不碰数据目录，只在用户同意后往用户级设置文件里追加一组允许规则（8 条 Bash 写法 + 1 条 Read；写前备份，不输出文件内容）。
// view 重建派生文件和健康面板（落盘在 lib/rebuild.js）；写入命令成功以后的自动重建由 bw.js 调用同一个模块。
// 分期（以 `bw.js` 每个命令的「期」一栏为准）：ledgerCmd、checkUlCmd（营养卡）是首期命令；
// weekCmd、monthCmd 是第二期命令（第二期，首期不调用），代码已经写好、测试能过，留着不删；其余是首期和首期辅助的命令。

const fs = require('fs');
const os = require('os');
const path = require('path');
const util = require('util');
const { DataError, DATA_VERSION, DATA_FILES, ensureDataDir, inspectDataDir, compareVersion, readJson } = require('./datadir');
const { validateRecord } = require('./schema');
const photos = require('./photos');
const q = require('./query');
const { loadParams, loadUl } = require('./params');
const ledger = require('./ledger');
const ulLib = require('./ul');
const rebuild = require('./rebuild');
const write = require('./write');
const users = require('./users');
const analysis = require('./analysis');
const targets = require('./targets');
const { today, weekRange, monthRange } = require('./time');
const a = require('./args');

// 输出给调用方以前去掉脚本内部用的两个字段：_file（在哪个文件里）、_line（在文件里的第几行，同一秒写下的两条档案比先后时用）
function cleanRecord(r) {
  const out = Object.assign({}, r);
  delete out._file;
  delete out._line;
  return out;
}

// 只读加载 data/。目录不存在时不报错、不建目录，返回空数据。dataDir 为 null（没有当前用户）也返回空数据。
function readAll(dataDir) {
  if (!dataDir) {
    return { inspect: { dir: null, 存在: false, version: null, 可写: false, 问题: '还没有当前用户' }, all: [], raw: [], problems: [], 提示: null };
  }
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

// ---------- 用户级允许规则：检测（只读）与追加（rules add） ----------
// 背景（第 4、5 步实测）：SKILL.md 的 allowed-tools 只在调用技能的那一轮生效，不跨用户回合。
// 多轮对话里，之后回合要运行 bw.js（Bash）和读卡片细则（Read），靠用户级 settings.json 的
// permissions.allow 放行。where 只回答「配了没有、建议配什么」；rules add 在用户同意后把这组规则里缺的追加进去。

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

// bw.js 路径的 4 种分隔符组合。模型抄写路径时分隔符不统一（实测把目录写成反斜杠、
// 尾巴照文档写成正斜杠，命令被权限检查整条拒掉），四种都放行，同一命令同一脚本，不扩围。
function bwPathForms(dirWithWildcard) {
  const dirsF = dirWithWildcard;
  const dirsN = dirWithWildcard.replace(/\//g, '\\');
  return [
    dirsF + '/scripts/bw.js',
    dirsN + '/scripts/bw.js',
    dirsN + '\\scripts\\bw.js',
    dirsF + '\\scripts\\bw.js',
  ];
}

// 建议的规则原文（9 条 = 4 种分隔符组合 × {双引号, 裸} 共 8 条 Bash + 1 条 Read）。
// 市场安装的路径里版本号目录换成 *，以后升级插件不用重配。
// Bash 规则里的路径要和模型实际敲的命令逐字符一致（含分隔符和引号），所以每种写法各一条；
// Read 规则在主目录下时写成 ~/ 开头。
function suggestedRules(skillDir) {
  const normScript = path.join(skillDir, 'scripts', 'bw.js').replace(/\\/g, '/');
  const marketRe = /(\/bwh-blueweight\/)[^/]+(\/skills\/bwh-blueweight)/i;
  const dir = normScript.replace(marketRe, '$1*$2').replace(/\/scripts\/bw\.js$/, '');
  const homePrefix = HOME_POSIX + '/';
  const underHome = IS_WIN ? dir.toLowerCase().startsWith(homePrefix.toLowerCase()) : dir.startsWith(homePrefix);
  const shown = underHome ? '~' + dir.slice(HOME_POSIX.length) : dir;
  const bash = [];
  for (const f of bwPathForms(dir)) {
    bash.push(`Bash(node "${f}" *)`, `Bash(node ${f} *)`);
  }
  return [...bash, `Read(${shown}/**)`];
}

// 用户级设置文件的位置：CLAUDE_CONFIG_DIR/settings.json；没有这个环境变量时是 ~/.claude/settings.json（和 Claude Code 读的是同一个文件）
function settingsFilePath() {
  const configDir = process.env.CLAUDE_CONFIG_DIR
    ? path.resolve(process.env.CLAUDE_CONFIG_DIR)
    : path.join(os.homedir(), '.claude');
  return path.join(configDir, 'settings.json');
}

// 「这里是不是 Claude Code」：它的 Bash / PowerShell 工具给子进程带 CLAUDECODE=1；
// CLAUDE_CONFIG_DIR 是显式指定用户级设置目录的写法（测试、自定义装法）也当作是。
// 两个都没有 → 视为别的 AI 助手或普通终端：用户级权限规则这一步整个跳过（别的助手不读这份
// 设置文件），rules add 不读、不建、不写任何文件，where 只说明跳过。判断只看环境变量，不碰文件系统。
function isClaudeCodeEnv() {
  return process.env.CLAUDECODE === '1' || Boolean(process.env.CLAUDE_CONFIG_DIR);
}

// 分隔符敏感的逐条覆盖判断：Claude Code 对命令是逐字符匹配，正斜杠规则放行不了反斜杠写法的命令，
// 所以「这条建议规则已配」必须引号形态和每个 / 或 \ 都一致才算（路径里的 * 通配、Windows 不分大小写）。
function bashRuleCoversVariant(rule, suggested) {
  const body = ruleBody(rule, 'Bash');
  const want = /^Bash\(node\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s*\*\)$/.exec(suggested);
  if (!body || !want) return false;
  const m = /^node\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s*\*$/.exec(body);
  if (!m) return false;
  const quote = m[1] !== undefined ? 'double' : m[2] !== undefined ? 'single' : 'bare';
  const wantQuote = want[1] !== undefined ? 'double' : want[2] !== undefined ? 'single' : 'bare';
  if (quote !== wantQuote) return false;
  const have = m[1] || m[2] || m[3];
  const path = want[1] || want[2] || want[3];
  return new RegExp('^' + globToRegexSource(have) + '$', IS_WIN ? 'i' : '').test(path);
}

// 建议的每条规则各自有没有被 allow 里现成的规则放行（Bash 逐形态核对，Read 沿用等价判断）。
// where 的检测和 rules add 的「原本就有」都用这一个判断，两处口径一致。
function coveredFlags(skillDir, allow) {
  const normDir = path.join(skillDir).replace(/\\/g, '/');
  return suggestedRules(skillDir).map((rule) => {
    if (ruleBody(rule, 'Read')) return allow.some((e) => readRuleMatches(e, normDir));
    return allow.some((e) => bashRuleCoversVariant(e, rule));
  });
}

function inspectAllowRule(skillDir) {
  const normScript = path.join(skillDir, 'scripts', 'bw.js').replace(/\\/g, '/');
  const normDir = path.join(skillDir).replace(/\\/g, '/');
  const suggested = suggestedRules(skillDir);

  const settingsFile = settingsFilePath();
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
  const covered = coveredFlags(skillDir, allow);
  return Object.assign(base, { 已配: covered.length > 0 && covered.every(Boolean), 已配规则: allow.filter((r) => bashRuleMatches(r, normScript) || readRuleMatches(r, normDir)) });
}

function whereCmd(ctx, opts) {
  a.checkAllowed(opts, []);
  const rootExists = ctx.rootDir ? fs.existsSync(ctx.rootDir) : false;
  const inCC = isClaudeCodeEnv();
  const perm = inCC ? inspectAllowRule(ctx.skillDir) : Object.assign(
    { 设置文件: settingsFilePath(), 建议规则: suggestedRules(ctx.skillDir), 已配规则: [], 提示: '这里不是 Claude Code（没有检测到它的运行环境）：用户级权限规则这一步跳过，设置文件没有读。命令的放行按所用 AI 助手自己的权限机制处理；首次运行弹授权时同意一次即可。' },
    { 已配: false, 权限规则跳过: true }
  );
  // 根目录的 VERSION 是布局版本（2.0），不能直接按数据版本比对；可写性看当前用户文件夹。
  // 没有当前用户：只读命令照常，写入命令会报 NO_CURRENT_USER，所以这里「可写」报 false 并说明原因。
  let writable = false;
  let problem = null;
  if (!rootExists) {
    problem = '数据目录还不存在';
  } else if (!ctx.dataDir) {
    problem = '还没有当前用户（写入请先拍身份卡）';
  } else {
    const ui = inspectDataDir(ctx.dataDir);
    writable = ui.可写;
    problem = ui.问题;
  }
  const out = {
    数据目录: ctx.rootDir, // 数据根目录（定位链找到的就是它；用户文件夹在它下面的 用户/ 里）
    来源: ctx.dataDirSource,
    插件目录: ctx.skillDir,
    存在: rootExists,
    布局版本: ctx.layoutVersion,
    数据版本: ctx.layoutVersion, // 旧键名沿用：根目录 VERSION 现在是布局版本
    插件支持版本: DATA_VERSION,
    可写: writable,
    问题: problem,
    用户数: ctx.userCount,
    当前用户: ctx.user,
    用户级设置: perm.设置文件,
    允许规则已配: perm.已配,
    建议允许规则: perm.建议规则
  };
  if (ctx.dataDir) {
    // 当前用户文件夹的数据格式版本（用户文件夹内部还是 1.x）
    const ui = inspectDataDir(ctx.dataDir);
    out.当前用户数据版本 = ui.version;
    out.当前用户可写 = ui.可写;
    if (ui.问题) out.当前用户问题 = ui.问题;
  }
  if (perm.权限规则跳过) out.权限规则跳过 = true;
  if (perm.已配规则.length) out.已配规则 = perm.已配规则;
  if (perm.提示) out.设置读取提示 = perm.提示;
  // 健康面板（外壳）在哪。记过东西或跑过 view 就有；还没有时是 null。数据文件在当前用户文件夹的 派生/查看页数据.js，不用打开
  out.查看页 = fs.existsSync(path.join(ctx.rootDir, rebuild.SHELL_NAME)) ? path.join(ctx.rootDir, rebuild.SHELL_NAME) : null;
  return out;
}

// ---------- rules add：往用户级设置文件的 permissions.allow 追加建议规则里还缺的条目 ----------
// 规则改由脚本写入：只追加缺的条目、写前备份、不把设置文件的内容输出给模型。
// 做法：
//   1. 读出用户级设置文件，按严格 JSON 解析；解析不了（带注释、多余逗号等）或结构不对，一律拒绝，文件不动。
//   2. 只在原文本里插入缺的那几条规则，别的一个字符不动（缩进、换行、键的顺序、别的内容都原样保留）。
//   3. 写之前先把原文件原样复制成备份（settings.json.bak-时间）；落盘前核对「新文件 = 原内容 + 追加的规则」，核对不过就不写。
//   4. 返回里只有设置文件的位置、追加了哪几条、原本就有哪几条、备份在哪；不返回文件里的任何别的内容。

function settingsInvalid(file, why, text, err) {
  const details = { 文件: file };
  // JSON.parse 的报错信息里带着原文片段，不能原样往外发：只取出出错的位置，换算成行列
  const posMatch = err ? /\bposition (\d+)/.exec(String(err.message)) : null;
  if (posMatch && typeof text === 'string') {
    const pos = Number(posMatch[1]);
    const before = text.slice(0, pos);
    details.行 = before.split('\n').length;
    details.列 = pos - before.lastIndexOf('\n');
  }
  return new DataError('settings_invalid', '用户级设置文件' + why + '，没有改动。请手动把这组规则加进它的 permissions.allow', details);
}

function backupStamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// 走一遍严格 JSON 文本，记下每个容器（对象、数组）的位置。下标都是 JS 字符串下标。
// 返回 { root, found }：found 是 Map，键是路径（各层的键用 \u0000 连接），值是 { kind, start, end, firstChildStart, lastChildEnd }。
// 文本不是严格 JSON 时抛错（调用方已经用 JSON.parse 校验过，走到抛错说明这里看错了结构）。
function locateJsonContainers(text) {
  const found = new Map();
  let i = 0;
  const bad = () => { throw new Error('not strict JSON'); };
  const ws = () => { while (i < text.length && ' \t\r\n'.includes(text[i])) i += 1; };
  const str = () => {
    i += 1;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '"') { i += 1; return; } // 返回时 i 已经越过收尾的引号
      if (ch === '\\') { i += 2; continue; }
      if (ch < ' ') bad();
      i += 1;
    }
    bad();
  };
  function value(keyPath) {
    ws();
    const start = i;
    const open = text[i];
    if (open === '{' || open === '[') {
      const close = open === '{' ? '}' : ']';
      const node = { kind: open === '{' ? 'object' : 'array', start, end: -1, firstChildStart: null, lastChildEnd: null };
      // 同名的键出现两次时后一个为准，和 JSON.parse 一致
      found.set(keyPath.join('\u0000'), node);
      i += 1;
      ws();
      if (text[i] === close) { i += 1; node.end = i; return node; }
      for (;;) {
        ws();
        let childPath = keyPath.concat('[]'); // 数组元素不单独记
        if (open === '{') {
          if (text[i] !== '"') bad();
          const keyStart = i;
          str();
          const key = JSON.parse(text.slice(keyStart, i));
          ws();
          if (text[i] !== ':') bad();
          i += 1;
          ws();
          childPath = keyPath.concat(key);
        }
        const child = value(childPath);
        if (node.firstChildStart === null) node.firstChildStart = child.start;
        node.lastChildEnd = child.end;
        ws();
        if (text[i] === ',') { i += 1; continue; }
        if (text[i] === close) { i += 1; break; }
        bad();
      }
      node.end = i;
      return node;
    }
    if (open === '"') { str(); return { kind: 'string', start, end: i }; }
    const rest = text.slice(i);
    if (/^(?:true|false|null)/.test(rest)) { i += rest.search(/[^a-z]/); return { kind: 'literal', start, end: i }; }
    const num = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(rest);
    if (!num) bad();
    i += num[0].length;
    return { kind: 'literal', start, end: i };
  }
  const root = value([]);
  ws();
  if (i !== text.length) bad();
  return { root, found };
}

// 文件的排版：单行紧凑写法（整个文件没有换行）、用哪种换行、一层缩进多宽
function detectFormat(text) {
  const indents = [...text.matchAll(/\r?\n([ \t]+)\S/g)].map((m) => m[1]);
  return { compact: !/\r?\n/.test(text), nl: text.includes('\r\n') ? '\r\n' : '\n', unit: indents.length ? indents.reduce((a, b) => (b.length < a.length ? b : a)) : '  ' };
}

// idx 所在那一行开头的空白
function lineIndent(text, idx) {
  const lineStart = text.lastIndexOf('\n', idx) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart))[0];
}

function onSameLine(text, a, b) {
  return text.lastIndexOf('\n', a) === text.lastIndexOf('\n', b);
}

// 新加的那一段怎么写：多行文件按文件的缩进一层层缩进去，单行写法不留空白
function renderFresh(value, indent, fmt) {
  if (fmt.compact) return JSON.stringify(value);
  if (Array.isArray(value)) {
    return '[' + value.map((s) => fmt.nl + indent + fmt.unit + JSON.stringify(s)).join(',') + fmt.nl + indent + ']';
  }
  const entries = Object.entries(value);
  if (!entries.length) return '{}';
  return '{' + entries.map(([k, v]) => fmt.nl + indent + fmt.unit + JSON.stringify(k) + ': ' + renderFresh(v, indent + fmt.unit, fmt)).join(',') + fmt.nl + indent + '}';
}

// 往对象 node 里加一个成员 key: value。只在插入点加了字符，返回新的全文
function insertMember(text, node, key, value, fmt) {
  if (node.lastChildEnd !== null) {
    const inline = fmt.compact || onSameLine(text, node.start, node.firstChildStart);
    const at = node.lastChildEnd;
    const member = JSON.stringify(key) + ': ' + (inline ? JSON.stringify(value) : renderFresh(value, lineIndent(text, node.firstChildStart), fmt));
    return text.slice(0, at) + ',' + (inline ? (fmt.compact ? '' : ' ') : fmt.nl) + member + text.slice(at);
  }
  const at = node.start + 1;
  if (fmt.compact) return text.slice(0, at) + JSON.stringify(key) + ': ' + JSON.stringify(value) + text.slice(at);
  const closeIndent = lineIndent(text, node.start);
  const inner = text.slice(node.start + 1, node.end - 1);
  const closing = /\r?\n/.test(inner) ? '' : fmt.nl + closeIndent;
  return text.slice(0, at) + fmt.nl + JSON.stringify(key) + ': ' + renderFresh(value, closeIndent + fmt.unit, fmt) + closing + text.slice(at);
}

// 往数组 node 的末尾追加 items（字符串）
function appendToArray(text, node, items, fmt) {
  const quoted = items.map((s) => JSON.stringify(s));
  if (node.lastChildEnd !== null) {
    const inline = fmt.compact || onSameLine(text, node.start, node.firstChildStart);
    const at = node.lastChildEnd;
    if (inline) return text.slice(0, at) + ',' + (fmt.compact ? '' : ' ') + quoted.join(fmt.compact ? ',' : ', ') + text.slice(at);
    const ind = lineIndent(text, node.firstChildStart);
    return text.slice(0, at) + ',' + quoted.map((s) => fmt.nl + ind + s).join(',') + text.slice(at);
  }
  const at = node.start + 1;
  if (fmt.compact) return text.slice(0, at) + quoted.join(',') + text.slice(at);
  const closeIndent = lineIndent(text, node.start);
  const inner = text.slice(node.start + 1, node.end - 1);
  const closing = /\r?\n/.test(inner) ? '' : fmt.nl + closeIndent;
  return text.slice(0, at) + fmt.nl + quoted.map((s) => closeIndent + fmt.unit + s).join(',' + fmt.nl) + closing + text.slice(at);
}

function rulesAddCmd(ctx, opts) {
  a.checkAllowed(opts, []);
  // 不在 Claude Code 里：别的助手不读 ~/.claude/settings.json，这一步整个跳过——
  // 不读、不建、不写任何文件，照常成功返回，由返回里的说明告诉助手怎么跟用户讲。
  if (!isClaudeCodeEnv()) {
    return {
      权限规则跳过: true, 设置文件: null, 追加: [], 已有: [], 备份文件: null, 设置文件改动: false,
      提示: '这里不是 Claude Code（没有检测到它的运行环境）：用户级权限规则这一步跳过，没有读、没有写任何设置文件。不需要配规则；首次运行记录工具如果弹授权，同意一次即可，也可以按所用 AI 助手自己的权限机制放行。'
    };
  }
  const file = settingsFilePath();
  // 设置文件是个链接时（比如指向别处的配置仓库），改的是链接指向的那个文件，不把链接换成普通文件
  const lst = fs.lstatSync(file, { throwIfNoEntry: false });
  const isLink = Boolean(lst && lst.isSymbolicLink());
  const existed = fs.existsSync(file);
  let target = file;
  if (isLink) {
    if (!existed) throw new DataError('settings_invalid', '用户级设置文件是个链接，但它指向的文件不存在，没有改动', { 文件: file });
    target = fs.realpathSync.native(file);
  }
  const shown = isLink ? { 设置文件: file, 实际文件: target } : { 设置文件: file };
  const rules = suggestedRules(ctx.skillDir);
  let original = null;
  let text = '';
  let bom = false;
  if (existed) {
    if (!fs.statSync(target).isFile()) throw new DataError('settings_invalid', '用户级设置文件的位置不是一个文件，没有改动', { 文件: file });
    original = fs.readFileSync(target);
    try {
      // ignoreBOM: true 让开头的 BOM 留在字符串里，由下面自己认出来（默认写法会悄悄把它去掉，写回时就丢了）
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(original);
    } catch (e) {
      throw settingsInvalid(file, '不是 UTF-8 编码', null, null);
    }
    bom = text.charCodeAt(0) === 0xfeff;
    if (bom) text = text.slice(1);
  }

  let obj = {};
  if (text.trim() !== '') {
    try {
      obj = JSON.parse(text);
    } catch (e) {
      throw settingsInvalid(file, '不是合法的 JSON（可能带有注释或多余的逗号）', text, e);
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw settingsInvalid(file, '最外层不是一个对象', null, null);
  const perms = obj.permissions;
  const allow = perms ? perms.allow : undefined;
  if (perms !== undefined && (perms === null || typeof perms !== 'object' || Array.isArray(perms))) throw settingsInvalid(file, '里的 permissions 不是对象', null, null);
  if (allow !== undefined && (allow === null || !Array.isArray(allow))) throw settingsInvalid(file, '里的 permissions.allow 不是数组', null, null);

  const covered = coveredFlags(ctx.skillDir, Array.isArray(allow) ? allow.filter((r) => typeof r === 'string') : []);
  const missing = rules.filter((_, i) => !covered[i]);
  const had = rules.filter((_, i) => covered[i]);
  if (!missing.length) {
    return Object.assign(shown, {
      追加: [], 已有: had, 备份文件: null, 设置文件改动: false,
      允许规则已配: inspectAllowRule(ctx.skillDir).已配,
      提示: '这组规则原本都在，设置文件没有改动'
    });
  }

  let newText;
  if (text.trim() === '') {
    // 文件不存在，或者是空文件：写一个只有这组规则的设置
    newText = JSON.stringify({ permissions: { allow: missing } }, null, 2) + '\n';
  } else {
    let located;
    try {
      located = locateJsonContainers(text);
    } catch (e) {
      throw new DataError('settings_merge_failed', '没看懂用户级设置文件的结构，没有写入（原文件没有改动）', { 文件: file });
    }
    const fmt = detectFormat(text);
    if (perms === undefined) newText = insertMember(text, located.root, 'permissions', { allow: missing }, fmt);
    else if (allow === undefined) newText = insertMember(text, located.found.get('permissions'), 'allow', missing, fmt);
    else newText = appendToArray(text, located.found.get('permissions\u0000allow'), missing, fmt);

    // 核对两件事：① 新文件只比原文件多出插入的那一段（原来的每个字符都还在，顺序不变）；② 新文件的内容 = 原内容 + 追加的规则
    let prefix = 0;
    while (prefix < text.length && text[prefix] === newText[prefix]) prefix += 1;
    let suffix = 0;
    while (suffix < text.length - prefix && text[text.length - 1 - suffix] === newText[newText.length - 1 - suffix]) suffix += 1;
    const expected = JSON.parse(text);
    if (expected.permissions === undefined) expected.permissions = {};
    if (expected.permissions.allow === undefined) expected.permissions.allow = [];
    expected.permissions.allow = expected.permissions.allow.concat(missing);
    let parsedNew = null;
    try {
      parsedNew = JSON.parse(newText);
    } catch (e) {
      parsedNew = null;
    }
    if (prefix + suffix !== text.length || parsedNew === null || !util.isDeepStrictEqual(parsedNew, expected)) {
      throw new DataError('settings_merge_failed', '核对没通过：追加后的文件和预期不一致，没有写入（原文件没有改动）', { 文件: file });
    }
  }

  const dir = path.dirname(target);
  let backup = null;
  let tmp = null;
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (existed) {
      const stamp = backupStamp(new Date());
      let candidate = `${target}.bak-${stamp}`;
      for (let n = 2; fs.existsSync(candidate); n += 1) candidate = `${target}.bak-${stamp}-${n}`;
      fs.writeFileSync(candidate, original, { flag: 'wx' });
      if (!fs.readFileSync(candidate).equals(original)) throw new Error('backup mismatch');
      backup = candidate;
    }
    tmp = path.join(dir, `${path.basename(target)}.bwh-tmp-${process.pid}`);
    const body = [Buffer.from(newText, 'utf8')];
    if (bom) body.unshift(Buffer.from([0xef, 0xbb, 0xbf])); // 原文件带 BOM 时照旧带上
    const bytes = Buffer.concat(body);
    fs.writeFileSync(tmp, bytes);
    // 写完读回来核对：临时文件的内容就是准备写入的内容（写不全就不往下走）
    if (!fs.readFileSync(tmp).equals(bytes)) throw new Error('E_SHORT_WRITE');
    // 落盘前再核对一次：原文件在这期间没有被别的程序改过（是链接时，链接也还指着同一个文件）
    if (existed ? !fs.readFileSync(target).equals(original) : fs.existsSync(file)) {
      throw new DataError('settings_changed', '用户级设置文件在写入前被别的程序改过了，这次没有写入。请重新运行', { 文件: file, 备份文件: backup });
    }
    if (isLink && fs.realpathSync.native(file) !== target) {
      throw new DataError('settings_changed', '用户级设置文件这个链接在写入前指向别处了，这次没有写入。请重新运行', { 文件: file, 备份文件: backup });
    }
    fs.renameSync(tmp, target);
    tmp = null;
  } catch (e) {
    if (tmp) { try { fs.unlinkSync(tmp); } catch (e2) { /* 临时文件已经不在了 */ } }
    if (e instanceof DataError) throw e;
    throw new DataError('settings_write_failed', '用户级设置文件没有写进去' + (e && e.code ? '（' + e.code + '）' : '') + '，原文件没有改动', { 文件: file, 备份文件: backup });
  }
  return Object.assign(shown, {
    追加: missing, 已有: had, 备份文件: backup,
    设置文件改动: true, 新建了设置文件: !existed,
    允许规则已配: inspectAllowRule(ctx.skillDir).已配
  });
}

function initCmd(ctx, opts) {
  a.checkAllowed(opts, []);
  // 多用户：init 只建根目录布局（注册表 + 布局版本），不建用户——建档先拍身份卡（bw user new）。
  // 「新建」以 bw.js 主流程这次启动时的判断为准（initCmd 自己再跑一次布局已经在那里了）。
  const layout = users.ensureLayout(ctx.rootDir, { create: true, skillDir: ctx.skillDir });
  return {
    数据目录: ctx.rootDir,
    来源: ctx.dataDirSource,
    布局版本: users.layoutVersionOf(ctx.rootDir),
    插件支持版本: DATA_VERSION,
    新建: ctx.layoutCreated === null ? layout.新建 : ctx.layoutCreated,
    迁移: ctx.layoutMigrated === true,
    用户数: (layout.注册表.用户 || []).length
  };
}

function photoTimeCmd(ctx, opts) {
  a.checkAllowed(opts, ['文件']);
  const file = a.reqStr(opts, '文件');
  const res = photos.photoTime(file);
  if (!res.ok) throw new DataError(res.code, '找不到照片文件：' + file, { 文件: file });
  return { 文件: res.file, sha256: res.sha256, 字节: res.字节, 拍摄时间: res.拍摄时间, 说明: res.说明 };
}

// 记一餐预检（只读）：识别以前先拿照片拍摄时间和归餐结果，
// 读不到时间好把「时间」作为一个问题并进那一轮追问，不单独多出一轮、也不让写入卡在缺时间上。
// 不建目录、不写文件、不复制照片；判断和 meal add 写入是同一份（write.js 的 mealPrecheckData → resolveEventTimeDecision）。
// 约 1 秒：只读一张照片的 EXIF，算一次钟点表。
function mealPrecheckCmd(ctx, opts) {
  a.checkAllowed(opts, ['照片', '发生时间', '钟点', '时间来源']);
  const photoFiles = a.many(opts, '照片');
  return write.mealPrecheckData(opts, photoFiles, ctx.skillDir);
}

function profileGet(ctx, opts) {
  a.checkAllowed(opts, ['历史']);
  const showHistory = a.flagBool(opts, '历史', false);
  const state = readAll(ctx.dataDir);
  // 先后和「当前档案」是同一个排法（query.js 的 profileTimeline：先按记录时间，同一秒写的按文件里的行号），所以 --历史 的最后一条就是当前档案
  const list = q.profileTimeline(state.all).map((item) => item.r);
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
  // 平时只列还起作用的记录：已被更正的、已被撤销的都不列；要查历史时加 --含已更正，两种都列出来，看「当前状态」区分
  if (!includeCorrected) rows = rows.filter((r) => q.isLive(r));
  if (type) rows = rows.filter((r) => r.类型 === type);
  if (date) {
    // 饮食、产品服用按归属日期筛（日界线凌晨 4 点，见 query.js 的 belongDay）；别的类型按发生时间的日期
    rows = rows.filter((r) => (r.类型 === '建议' ? r.归属日期 === date : q.belongDay(r) === date));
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

// ---------- 以下四个是计算命令：ledger、check-ul 是首期命令；week、month 是第二期（首期不调用） ----------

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

// bw plan：前 6 天（不含今天）的逐日材料，给助手按固定框架（references/近7天分析框架.md）写
// 「明天怎么调整」用。只给材料，不下结论；只算不写。示例名 bw week 已被第二期周报的命令占用
// （bw.js：子命令一经发布不再改名），所以这组命令叫 plan / plan add。
// 「今天」按数据截止时间的归属日期算，同一个数据目录每次得到的材料完全一样。
function planCmd(ctx, opts) {
  a.checkAllowed(opts, []);
  const state = readAll(ctx.dataDir);
  const params = loadParams(ctx.skillDir);
  const timeline = q.profileTimeline(state.all);
  const res = analysis.materialFor(state.all, params, q.asOf(state.all), timeline);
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

// bw pace：建档第二轮「节奏」一问的三档问话（只算不写，不读 data/）。
// 数由脚本按现有三档规则现算：合成的「减重」档案走同一份 computeTargets（targets.js，档位公式不另写），
// 每档「每天少吃约 X 千卡」= 平衡热量 E1 − 档位区间中点，四舍五入到整数（不换算周数、不写每周减重量，2026-12-09 负责人定）。
// 字母 A/B/C 按「每天少吃」从小到大编，正好是 正常减重 → 加速减重 → 极速减重 的顺序；档被合并时剩下的照此顺序编。
// 问话逐字在返回的「问话」里（末行「之后随时可以改。」），助手照抄发出；「档」里带字母 → 档名的对照，选完映射到 --所选档。
// 目标体重 ≥ 当前体重：不出三档，方向是「维持或增重」，由助手问「想维持还是增重」。
function paceCmd(ctx, opts) {
  a.checkAllowed(opts, ['性别', '身高', '当前体重', '活动档', '目标体重']);
  const sex = a.reqStr(opts, '性别');
  const height = a.reqNum(opts, '身高');
  const weight = a.reqNum(opts, '当前体重');
  const activity = a.reqStr(opts, '活动档');
  const goalWeight = a.reqNum(opts, '目标体重');
  if (activity !== '没有规律运动' && activity !== '有规律运动') {
    throw new DataError('invalid_arg', '--活动档 只能是 没有规律运动 / 有规律运动，现在是：' + activity, { 参数: '--活动档', 值: activity });
  }
  if (goalWeight >= weight) {
    return { 方向: '维持或增重', 说明: '目标体重不低于当前体重：不出三档，由助手问用户想维持还是增重。' };
  }
  const calc = targets.loadCalc(ctx.skillDir);
  const t = targets.computeTargets({ 性别: sex, 身高: height, 当前体重: weight, 活动档: activity, 活动系数: calc.活动系数[activity], 目标方向: '减重' }, calc);
  if (!t.可用) return { 方向: null, 说明: t.提示 };
  if (t.没有减重空间) {
    return { 方向: '减重', 没有减重空间: true, 说明: t.提示 || '按你现在的活动量，减重空间很小，建议先增加活动。' };
  }
  const names = ['正常减重', '加速减重', '极速减重'].filter((n) => t.档位[n]);
  const letters = ['A', 'B', 'C'];
  const 难度 = ['较低', '中等', '较高'];
  const 档 = names.map((n, i) => {
    const b = t.档位[n];
    const mid = (b.下沿 + b.上沿) / 2;
    return { 字母: letters[i], 档名: n, 每天少吃约千卡: Math.round(t.平衡热量 - mid), 难度: 难度[i] };
  });
  const 问话 = 档.map((d) => '• ' + d.字母 + '　每天少吃约 ' + d.每天少吃约千卡 + ' 千卡，执行难度' + d.难度).concat(['之后随时可以改。']);
  return { 方向: '减重', 没有减重空间: false, 问话, 档 };
}

// ---------- 以上四个是计算命令（week、month 是第二期）；以下是首期命令 ----------

// 手动兜底：写入命令成功以后已经自动重建，平时不必运行；
// 健康面板打不开、数据文件丢了或内容不对时运行一次。和自动重建是同一段代码（lib/rebuild.js），得到的文件逐字节一样。
// 多用户：重建当前用户的派生文件，外壳写进根目录；没有当前用户时只写提示页。
function viewCmd(ctx, opts) {
  a.checkAllowed(opts, []);
  const shell = path.join(ctx.rootDir, rebuild.SHELL_NAME);
  if (!ctx.dataDir) {
    rebuild.writePromptShell(ctx.rootDir);
    return { 数据目录: ctx.rootDir, 查看页: shell, 提示页: true, 用户数: ctx.userCount };
  }
  const info = ensureDataDir(ctx.dataDir);
  let res;
  try {
    res = rebuild.rebuild(ctx.skillDir, info.dir, { rootDir: ctx.rootDir, 短码: ctx.userCode, 用户数: ctx.userCount });
  } catch (e) {
    throw new DataError('view_rebuild_failed', '健康面板没有重新生成：' + rebuild.reasonOf(e), e instanceof DataError ? e.details : null);
  }
  res.数据目录 = ctx.rootDir;
  res.用户目录 = info.dir;
  res.查看页 = shell;
  res.查看页数据 = rebuild.dataFilePath(info.dir);
  // 生成面板时顺带拉起知识卡面板写入服务（B1：已在跑就复用；拉起失败不影响面板）
  try { require('./serve').ensureServeCmd(ctx, {}); } catch (e) { /* 服务没起来就用「先存浏览器、下次打开补交」的老路 */ }
  return res;
}

// —— 健康面板卡（08）的命令：只看，不记 ——
// bw panel [--页 今天|建议|记录|体重|运动]：返回健康面板的路径（带锚点）、今天的三项状态词、当前用户。
// 面板文件 missing 时重建一次再返回。只读：不建目录、不改 data/（重建只写派生文件和外壳）。
const PANEL_TABS = { '今天': 'today', '建议': 'week', '记录': 'records', '体重': 'weight', '运动': 'exercise' };

function panelCmd(ctx, opts) {
  a.checkAllowed(opts, ['页']);
  let 页 = null;
  if (a.has(opts, '页')) {
    页 = a.reqStr(opts, '页');
    if (!PANEL_TABS[页]) {
      throw new DataError('invalid_arg', '--页 只收这五个之一：今天 / 建议 / 记录 / 体重 / 运动', { 收到: 页, 可用: Object.keys(PANEL_TABS) });
    }
  }
  if (!ctx.dataDir) throw users.noCurrentUserError(ctx);
  const shell = path.join(ctx.rootDir, rebuild.SHELL_NAME);
  if (!fs.existsSync(shell)) {
    try {
      rebuild.rebuild(ctx.skillDir, ctx.dataDir, { rootDir: ctx.rootDir, 短码: ctx.userCode, 用户数: ctx.userCount });
    } catch (e) {
      throw new DataError('panel_rebuild_failed', '健康面板还没生成出来：' + rebuild.reasonOf(e) + '。记录没有受影响，请再试一次', e instanceof DataError ? e.details : null);
    }
  }
  // 今天的三项状态词：和 bw ledger 当天同一个口径（ledger.buildDay 的 面板.三条）
  const state = readAll(ctx.dataDir);
  let 今天 = null;
  if (state.all.length) {
    const params = loadParams(ctx.skillDir);
    const day = ledger.buildDay(state.all, today(), params);
    const 三条 = day.面板 && day.面板.三条 ? day.面板.三条 : null;
    if (三条) {
      今天 = Object.keys(三条).map((k) => ({ 项: k, 词: 三条[k].词 === undefined ? null : 三条[k].词, 色: 三条[k].色 === undefined ? null : 三条[k].色 }));
    }
  }
  // 打开面板时顺带拉起知识卡面板写入服务（B1：已在跑就复用；拉起失败不影响面板）
  try { require('./serve').ensureServeCmd(ctx, {}); } catch (e) { /* 服务没起来就用「先存浏览器、下次打开补交」的老路 */ }
  return {
    查看页: shell + (页 ? '#' + PANEL_TABS[页] : ''),
    锚点: 页 ? PANEL_TABS[页] : null,
    打开页: 页,
    今天: 今天,
    用户: ctx.user,
    用户数: ctx.userCount
  };
}

function validateCmd(ctx, opts) {
  a.checkAllowed(opts, []);
  const problems = [];
  if (!ctx.dataDir) throw users.noCurrentUserError(ctx);
  const inspect = inspectDataDir(ctx.dataDir);
  const counts = {};
  let total = 0;

  if (!inspect.存在) {
    throw new DataError('data_dir_not_found', '当前用户的数据目录不存在：' + ctx.dataDir, { 数据目录: ctx.dataDir });
  }
  if (inspect.问题) {
    problems.push({ 文件: 'VERSION', 问题: inspect.问题, 数据版本: inspect.version, 插件支持版本: DATA_VERSION });
  }

  // 允许放在每个文件里的记录类型。撤销记录没有固定的文件（和被撤销的记录放在一起），放到哪儿在下面跨记录检查里核对
  const allowedInFile = {};
  for (const [type, spec] of Object.entries(ctx.schema.记录)) {
    if (!spec.文件) continue;
    if (!allowedInFile[spec.文件]) allowedInFile[spec.文件] = [];
    allowedInFile[spec.文件].push(type);
  }

  const loaded = q.loadData(ctx.dataDir);
  for (const p of loaded.problems) problems.push(p);

  const byId = new Map();
  const correctedBy = new Map();
  const undoneBy = new Map();
  const resolvedRoot = path.resolve(ctx.dataDir);

  const checkOneFile = (f, fileRes) => {
    counts[f] = fileRes.records.length;
    total += fileRes.records.length;

    fileRes.records.forEach((rec, idx) => {
      const loc = { 文件: f, 序号: idx + 1, id: rec.id === undefined ? null : rec.id };
      if (typeof rec.类型 !== 'string' || !ctx.schema.记录[rec.类型]) {
        problems.push(Object.assign({}, loc, { 问题: '不认识的记录类型：' + String(rec.类型) }));
        return;
      }
      if (!(allowedInFile[f] || []).includes(rec.类型) && rec.类型 !== '撤销') {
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
  };

  for (const f of DATA_FILES) checkOneFile(f, loaded.文件[f.replace('.jsonl', '')]);
  // 运动.jsonl 为可选文件（老目录没有不报错）；文件存在才计文件数和记录数
  if (loaded.文件['运动.jsonl']) checkOneFile('运动.jsonl', loaded.文件['运动.jsonl']);
  // 知识.jsonl（0.3.18 知识卡）同为可选文件：文件在才校验
  if (loaded.文件['知识.jsonl']) checkOneFile('知识.jsonl', loaded.文件['知识.jsonl']);

  // data/分析.jsonl：不在 DATA_FILES 里（老数据目录没有它不算问题），文件在就照 schema 校验一遍。
  // 编号查重共用上面的 byId；分析不能被更正、不能被撤销，更正自 / 撤销记录指向它会在上面的跨记录检查里报
  const analyses = analysis.loadAnalyses(ctx.dataDir);
  for (const p of analyses.problems) problems.push(p);
  counts[analysis.ANALYSIS_FILE] = analyses.records.length;
  total += analyses.records.length;
  analyses.records.forEach((rec, idx) => {
    const loc = { 文件: analysis.ANALYSIS_FILE, 序号: idx + 1, id: rec.id === undefined ? null : rec.id };
    if (rec.类型 !== '分析') {
      problems.push(Object.assign({}, loc, { 问题: '类型不是「分析」' }));
    } else {
      for (const e of validateRecord(ctx.schema, '分析', rec)) {
        problems.push(Object.assign({}, loc, { 字段: e.字段, 问题: e.问题 }));
      }
    }
    if (typeof rec.id === 'string') {
      if (byId.has(rec.id)) {
        problems.push(Object.assign({}, loc, { 问题: 'id 重复：' + rec.id }));
      } else {
        byId.set(rec.id, { file: analysis.ANALYSIS_FILE, rec });
      }
    }
  });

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

  // 撤销记录的引用检查（放在上面一轮之后：要知道被撤销的那条有没有被更正过）
  for (const { file, rec } of byId.values()) {
    const loc = { 文件: file, id: rec.id };
    if (typeof rec.更正自 === 'string' && rec.类型 === '撤销') {
      problems.push(Object.assign({}, loc, { 字段: '更正自', 问题: '撤销记录不能被更正' }));
    }
    if (rec.类型 !== '撤销') continue;
    const t = typeof rec.撤销的记录 === 'string' ? byId.get(rec.撤销的记录) : null;
    if (!t) {
      problems.push(Object.assign({}, loc, { 字段: '撤销的记录', 问题: '找不到被撤销的记录：' + String(rec.撤销的记录) }));
      continue;
    }
    if (t.file !== file) problems.push(Object.assign({}, loc, { 字段: '撤销的记录', 问题: `撤销记录和它撤销的「${t.rec.类型}」记录不在同一个文件里` }));
    if (t.rec.类型 === '撤销') problems.push(Object.assign({}, loc, { 字段: '撤销的记录', 问题: '不能用「撤销」去撤销「撤销」' }));
    if (correctedBy.has(t.rec.id)) problems.push(Object.assign({}, loc, { 字段: '撤销的记录', 问题: `记录 ${t.rec.id} 已经被更正过了，不能再撤销` }));
    if (undoneBy.has(t.rec.id)) {
      problems.push(Object.assign({}, loc, { 字段: '撤销的记录', 问题: `同一条记录 ${t.rec.id} 被撤销了两次（还有 ${undoneBy.get(t.rec.id)}）` }));
    } else {
      undoneBy.set(t.rec.id, rec.id);
    }
  }

  const allWithStatus = q.withStatus(loaded.records);
  const correctedIds = allWithStatus.filter((r) => r && r.当前状态 === '已更正').map((r) => ({
    id: r.id,
    类型: r.类型,
    当前状态: '已更正',
    被更正为: correctedBy.get(r.id) || null
  }));
  const undoneIds = allWithStatus.filter((r) => r && r.当前状态 === '已撤销').map((r) => ({
    id: r.id,
    类型: r.类型,
    当前状态: '已撤销',
    撤销记录: undoneBy.get(r.id) || null
  }));

  const summary = {
    通过: problems.length === 0,
    数据目录: ctx.rootDir,
    用户目录: ctx.dataDir,
    用户: ctx.user,
    布局版本: ctx.layoutVersion,
    数据版本: inspect.version,
    记录总数: total,
    有效记录数: total - correctedIds.length - undoneIds.length,
    已更正条数: correctedIds.length,
    已更正记录: correctedIds,
    已撤销条数: undoneIds.length,
    已撤销记录: undoneIds,
    各文件条数: counts,
    问题数: problems.length,
    问题: problems
  };
  // 注册表曾损坏并重建过：validate 报告出来（不判为不通过）
  if (ctx.registry && ctx.registry.重建) summary.注册表 = '注册表曾损坏，已按用户文件夹扫描重建；当前用户已置空，拍身份卡时再定。';
  if (problems.length > 0) {
    throw new DataError('data_invalid', `校验没通过：发现 ${problems.length} 处问题`, summary);
  }
  return summary;
}

// 给导出包的环境层用：只回「这组允许规则配齐了没有」，不输出设置文件内容。
function allowRuleStatus(skillDir) {
  try {
    return inspectAllowRule(skillDir).已配;
  } catch (e) {
    return null;
  }
}

module.exports = { whereCmd, rulesAddCmd, initCmd, photoTimeCmd, mealPrecheckCmd, profileGet, listCmd, getCmd, ledgerCmd, checkUlCmd, planCmd, paceCmd, panelCmd, weekCmd, monthCmd, viewCmd, validateCmd, allowRuleStatus };
