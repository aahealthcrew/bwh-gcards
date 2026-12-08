'use strict';
// 健康面板的显示层计算（批次 09，负责人 2026-12-06《健康面板规则落地_修订单》第 3 节、2026-12-07 §10；
// 批次 09c 按负责人 2026-12-08《分段槽与数据补齐_修订指令_09c》改三条为分段槽，主依据《分段槽规则 v1.1》）。
// 只从 data/ 和 config/calc.json 算，不含系统时钟；页面上的字（状态词、格数、评价、「接下来怎么吃」的行）
// 都从这里出，页面（templates/查看记录.html）只画不算（核对表 A16、P9「面板不另算」）。
// 健康数值不在这里：底线、目标的数都在 config/calc.json 和 lib/targets.js，这里只做比较和措辞。
// 措辞的出处：能量三种状态核对表 A3 + Q5（维持、增重）；蛋白、纤维 A9（超过目标不配警告）；
// 「今天都到位了」Q6、09c（能量在减重/维持/达标段 + 蛋白达标或超出 + 纤维达标）；多样性评价 Q7（水果 3 格及以上写「水果够了」，不写超标）。

const q = require('./query');
const targets = require('./targets');
const weight = require('./weight');
const { addDays } = require('./time');

// 多样性的三样和评价用的色（页面 CSS 类）：hb = HERB 青绿（优秀/推荐），low = 灰蓝（水果够了），in = 白
const DIVERSITY_KINDS = ['绿叶', '水果', '豆制品'];

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function round4(x) {
  return Math.round(x * 1e4) / 1e4;
}

function round2(x) {
  return Math.round(x * 100) / 100;
}

// ---------- 三条（能量、蛋白、膳食纤维） ----------
// 批次 09c（负责人 2026-12-08《分段槽与数据补齐_修订指令_09c》§2.1，主依据《分段槽规则 v1.1》），
// 取代批次 09 的 { 状态, 词, 色, 填充, 竖线, 超出, 说明 }。每条：{ 填充, 线, 段, 词, 色, 超出, 说明 }
//   填充：摄入 ÷ 最后一条线，不封顶，两位小数（页面画到 min(填充,1)×80%，线外部分画超出区，最多到 125%）；
//   线：数组，每条线 ÷ 最后一条线，从小到大，最后一个是 1。能量减重 3 条线、维持 2 条、增重 1 条；蛋白 2 条；纤维 1 条；
//   段：规则 v1.1 §2 的段名。比较用原始值（不用四舍五入后的数），边界含在低的一段（正好到线算到了）；
//   词、色：规则 v1.1 §2 的表（mute→'low'，白→'in'，HP / RAGE 亮部→'full'）。只有能量的「超出」段是警示；
//   超出：保留，= 段 == '超出'，给旧页面兼容；纤维没有超出段，恒 false；
//   说明：条下的固定说明文字（规则 v1.1 §5，按目标类型换）。
// 竖线字段删除，用「线」代替；页面读到旧数据按 [竖线, 1] 兼容（规则 v1.1 §4）。
// 算不出来（档案缺项、配置读不到）：填充、线、段为 null，词给兜底句，页面画空槽（规则 v1.1 §4）。
const FALLBACK_NOTE = '这条暂时算不出来（档案补全就有）';

const BAR_NOTES = {
  减重: '能量三条线：底线、减重线、超出线。两条细线之间是减重范围，过了减重线还不算吃多，过了粗线（超出线）才是吃多了。',
  维持: '能量两条线：两线之间是维持范围，过了粗线是吃多了。',
  增重: '能量一条线：到了就是到增重目标了。',
  蛋白: '蛋白两条线：细线是目标，粗线是上限。到细线就到目标了，过了粗线说一声「超过上限了」。',
  纤维: '膳食纤维一条线：推荐量。没到是还没够，到了就够了。'
};

const ENERGY_WORDS = {
  减重: { 低: ['还没吃够', 'low'], 减重: ['在减重范围里，还能吃一点', 'in'], 过减重线: ['过了减重线，还不算吃多', 'low'], 超出: ['吃多了，今天到不了减重目标', 'low'] },
  维持: { 低: ['还没吃够', 'low'], 维持: ['在维持范围里', 'in'], 超出: ['吃多了', 'low'] },
  // 增重只有「还没吃够 / 到增重目标了」两种说法，超过目标不提示（核对表 Q5）
  增重: { 低: ['还没吃够', 'low'], 达标: ['到增重目标了', 'full'] }
};

// 蛋白、纤维超出都不警示（规则 v1.1 §2）：蛋白「超过上限了」、纤维没有超出段
const PROTEIN_WORDS = { 低: ['还没到目标', 'low'], 达标: ['到目标了', 'full'], 超出: ['超过上限了', 'low'] };
const FIBER_WORDS = { 低: ['还没够', 'low'], 达标: ['够了', 'full'] };

function goalKindOf(slot) {
  const name = slot.所选档实际 || slot.所选档 || '';
  if (name === '体重增加') return '增重';
  if (name === '体重维持') return '维持';
  return '减重';
}

// 一条线的数组 → 页面用的「线」比例数组（每条线 ÷ 最后一条线，round4，最后一条恒 1）
function lineRatios(lines) {
  const last = lines[lines.length - 1];
  return lines.map((v) => round4(v / last));
}

// 算不出来的一条：填充、线、段为 null，词给兜底句（规则 v1.1 §4）。说明没有（目标类型多半也不知道）
function fallbackBar() {
  return { 填充: null, 线: null, 段: null, 词: FALLBACK_NOTE, 色: 'low', 超出: false, 说明: null };
}

function barStates(slot, intake) {
  const got = (intake && intake.全天) || {};
  const out = { 能量: fallbackBar(), 蛋白: fallbackBar(), 纤维: fallbackBar() };
  if (!slot || !slot.可用) return out;
  const energy = num(got.能量);
  const protein = num(got.蛋白);
  const fiber = num(got.膳食纤维);
  // 能量（规则 v1.1 §1）：减重三条线 = 不健康线（底线）、所选档上沿（减重线）、维持带上沿（超出线）；
  // 维持两条线 = 维持带下沿、上沿；增重一条线 = 所选档上沿（增重目标）。
  // 数都来自 lib/targets.js 已有的字段（09c 指令 §2.1：不另算新的数）。
  if (slot.所选 && energy !== null) {
    const kind = goalKindOf(slot);
    let lines = null;
    if (kind === '减重') {
      const keep = slot.档位 && slot.档位['体重维持'] ? num(slot.档位['体重维持'].上沿) : null;
      const floorLine = num(slot.不健康线);
      const lossLine = num(slot.所选.上沿);
      if (floorLine !== null && lossLine !== null && keep !== null && keep > 0) lines = [floorLine, lossLine, keep];
    } else {
      const top = num(slot.所选.上沿);
      const low = kind === '维持' ? num(slot.所选.下沿) : null;
      if (top !== null && top > 0 && (kind !== '维持' || low !== null)) lines = kind === '维持' ? [low, top] : [top];
    }
    if (lines) {
      const lastLine = lines[lines.length - 1];
      let 段;
      if (kind === '减重') 段 = energy < lines[0] ? '低' : energy <= lines[1] ? '减重' : energy <= lines[2] ? '过减重线' : '超出';
      else if (kind === '维持') 段 = energy < lines[0] ? '低' : energy <= lines[1] ? '维持' : '超出';
      else 段 = energy < lines[0] ? '低' : '达标';
      const word = ENERGY_WORDS[kind][段] || ['', 'in'];
      out.能量 = {
        填充: round2(energy / lastLine),
        线: lineRatios(lines),
        段,
        词: word[0],
        色: word[1],
        超出: 段 === '超出',
        说明: BAR_NOTES[kind]
      };
    }
  }
  // 蛋白（规则 v1.1 §1）：两条线 = 目标线 1.5 × 计算体重、上限线 2.0 × 计算体重（slot.蛋白 的下限、上限，数不变）。
  // 正好到上限线也算「达标」，严格超过才是「超出」（边界含在低的一段）。
  const pLo = slot.蛋白 ? num(slot.蛋白.下限) : null;
  const pHi = slot.蛋白 ? num(slot.蛋白.上限) : null;
  if (pLo !== null && pHi !== null && pHi > 0 && protein !== null) {
    const 段 = protein < pLo ? '低' : protein <= pHi ? '达标' : '超出';
    const word = PROTEIN_WORDS[段] || ['', 'in'];
    out.蛋白 = {
      填充: round2(protein / pHi),
      线: lineRatios([pLo, pHi]),
      段,
      词: word[0],
      色: word[1],
      超出: 段 === '超出',
      说明: BAR_NOTES.蛋白
    };
  }
  // 纤维（规则 v1.1 §1）：一条线 = 推荐量（规律 25 g / 不规律 30 g，slot.纤维下限）。原来「30 / 35」那一端不再画。
  const fLo = num(slot.纤维下限);
  if (fLo !== null && fLo > 0 && fiber !== null) {
    const 段 = fiber < fLo ? '低' : '达标';
    const word = FIBER_WORDS[段] || ['', 'in'];
    out.纤维 = {
      填充: round2(fiber / fLo),
      线: [1],
      段,
      词: word[0],
      色: word[1],
      超出: false,
      说明: BAR_NOTES.纤维
    };
  }
  return out;
}

// 「今天都到位了」（规则 v1.1 §2）：能量在「减重」段（维持：维持段；增重：达标），蛋白达标或超出，纤维达标。
// 能量「过减重线」不算到位。三条里有算不出来的（段为 null）不算到位。
function allDone(三条) {
  const e = 三条.能量;
  const p = 三条.蛋白;
  const f = 三条.纤维;
  if (!e || !p || !f || e.段 === null || p.段 === null || f.段 === null) return false;
  const eOk = e.段 === '减重' || e.段 === '维持' || e.段 === '达标';
  const pOk = p.段 === '达标' || p.段 === '超出';
  return Boolean(eOk && pOk && f.段 === '达标');
}

// ---------- 多样性格子（§3.4） ----------
// 克数加总（一餐一行的「多样性」「折干豆克数」字段）→ 每样格数：克数 ÷ 每格克数，保留到半格（§4.4）。
// 多样性不算深蓝、浅蓝（D6）——这里只看饮食记录，产品根本不进来。
// 配置读不到时返回 null（页面整块不显示），不把每格克数写死在代码里。
function diversityOf(meals, calc) {
  const cfg = calc && calc.面板;
  const per = cfg && [cfg.绿叶每格克数, cfg.水果每格克数, cfg.折干豆每格克数].every((x) => typeof x === 'number' && x > 0)
    ? { 绿叶: cfg.绿叶每格克数, 水果: cfg.水果每格克数, 豆制品: cfg.折干豆每格克数 }
    : null;
  if (!per) return null;
  const grams = { 绿叶: 0, 水果: 0, 豆制品: 0 };
  // 有没有多样性数据（09c 指令 §2.5 G4）：多样性字段上线以前的老记录一个字段都没有，
  // 近 7 天的格子要显示「—」（没记），不能和「记了但 0 格」混在一起
  let hasData = false;
  for (const m of meals) {
    const d = m.多样性;
    if (d) {
      const g1 = num(d.绿叶克数);
      const g2 = num(d.水果克数);
      if (g1 !== null || g2 !== null) hasData = true;
      grams.绿叶 += g1 || 0;
      grams.水果 += g2 || 0;
    }
    const bean = num(m.折干豆克数);
    if (bean !== null) hasData = true;
    grams.豆制品 += bean || 0;
  }
  const out = { 有数据: hasData };
  for (const k of DIVERSITY_KINDS) {
    const 克 = Math.round(grams[k] * 10) / 10;
    const 格 = Math.round((克 / per[k]) * 2) / 2;
    // 评价字在这里算好（Q7），页面照抄：绿叶 2 格「合格」、4 格「推荐」；水果 1「合格」、2「优秀」、3 格及以上「水果够了」；
    // 豆制品 1「合格」、2 格及以上「优秀」。不到线的没有评价字（null）
    out[k] = { 克, 格, 评价: grade(k, 格) };
  }
  return out;
}

// 右边的评价字（Q7）：绿叶 2 格「合格」、4 格「推荐」；水果 1「合格」、2「优秀」、3 格及以上「水果够了」（灰蓝）；
// 豆制品 1「合格」、2 格及以上「优秀」。不到线的没有评价字（返回 null）。
function grade(kind, cells) {
  if (typeof cells !== 'number') return null;
  if (kind === '绿叶') {
    if (cells >= 4) return { 字: '推荐', 色: 'hb' };
    if (cells >= 2) return { 字: '合格', 色: 'in' };
    return null;
  }
  if (kind === '水果') {
    if (cells >= 3) return { 字: '水果够了', 色: 'low' };
    if (cells >= 2) return { 字: '优秀', 色: 'hb' };
    if (cells >= 1) return { 字: '合格', 色: 'in' };
    return null;
  }
  if (cells >= 2) return { 字: '优秀', 色: 'hb' };
  if (cells >= 1) return { 字: '合格', 色: 'in' };
  return null;
}

// ---------- 「接下来怎么吃」的行（§10.6，09c §2.3 改叫法） ----------
// 晚餐后显示全天计算的结果。行文逐字固定（负责人 2026-12-07 在展示面板线程里定的三句；09c 按分段槽规则 v1.1 §6
// 改叫法：蛋白说「目标」、纤维说「推荐量」，不再说「底线」——触发数不变，还是蛋白目标线 1.5 × 计算体重、
// 纤维推荐量 25 / 30 g）：
//   全天蛋白还没到目标 → 睡前一小时喝一份深蓝；全天膳食纤维还没到推荐量 → 晚餐后喝一份浅蓝；
//   都到位（能量在减重/维持/达标段 + 蛋白达标或超出 + 纤维达标）→ 只有一句「今天都到位了。」。
// 顺序先蛋白、再纤维（P6）。不出现千卡和克数（P10、Q2）。
// 行里有产品缺口但产品建议被核对挡下（单日上限、所选档上沿、UL、过敏）时，那一行不出现（建议被挡下就不能再念那句
// 话），原因由 write.js 记在返回的「挡下的」里给助手看。
const DINNER_ADVICE_LINES = {
  蛋白: '全天蛋白还没到目标：睡前一小时喝一份深蓝，喝完拍一下深蓝卡。',
  纤维: '全天膳食纤维还没到推荐量：晚餐后喝一份浅蓝，喝完拍一下浅蓝卡。',
  到位: '今天都到位了。'
};

// gaps: { 蛋白: true=还没到目标, 纤维: 同 }；energyOk: 能量在「减重 / 维持 / 达标」段（09c：不再用「在槽里」）。
// 返回逐行文字（可能为空数组）。
function dinnerAdviceLines(gaps, energyOk) {
  if (!gaps.蛋白 && !gaps.纤维) return energyOk ? [DINNER_ADVICE_LINES.到位] : [];
  const 行 = [];
  if (gaps.蛋白) 行.push(DINNER_ADVICE_LINES.蛋白);
  if (gaps.纤维) 行.push(DINNER_ADVICE_LINES.纤维);
  return 行;
}

// 单餐建议的两句逐字话（补丁 v0.2 第 2 节原话；07h §1）。原来定义在 write.js，09b 上移到这里：
// 查看页悬停（09b §2.8）要用同一句话，回复和页面共用一个出处，不许漂移。write.js 从这里取。
const MEAL_ADVICE_SENTENCES = {
  深蓝: { 时间节点: '不限', 条件句: '这一餐蛋白不足，建议补一份深蓝，随餐、饭后或两餐之间都可以，喝完拍一下深蓝卡。' },
  浅蓝: { 时间节点: '不限', 条件句: '这一餐膳食纤维不足，建议补一份浅蓝，什么时候喝都可以，喝完拍一下浅蓝卡。' }
};

// 建议行 → 查看页的显示对象（修订单 09b §2.7）：{ 色: 'hp'|'rg'|'hb'|'dim'|null, 状态, 后文 }，
// 「状态」段上色，冒号（或逗号）留在「后文」开头。只认 DINNER_ADVICE_LINES 和 MEAL_ADVICE_SENTENCES
// 里的原句（逐字相等才拆，不模糊匹配）；认不出的返回 null，调用方把原字符串照给页面，整行不上色（旧数据照这样画）。
// 已是对象的行（09b 以后落盘的新形状）由调用方直接放行，不过这里。
function dietLineToObject(line) {
  if (typeof line !== 'string') return null;
  if (line === DINNER_ADVICE_LINES.到位) return { 色: 'hb', 状态: DINNER_ADVICE_LINES.到位, 后文: '' };
  for (const [原文, 色] of [[DINNER_ADVICE_LINES.蛋白, 'hp'], [DINNER_ADVICE_LINES.纤维, 'rg']]) {
    if (line === 原文) {
      const i = line.indexOf('：');
      return i < 0 ? { 色, 状态: line, 后文: '' } : { 色, 状态: line.slice(0, i), 后文: line.slice(i) };
    }
  }
  for (const 产品 of ['深蓝', '浅蓝']) {
    const 原文 = MEAL_ADVICE_SENTENCES[产品].条件句;
    if (line === 原文) {
      const i = line.indexOf('，');
      return { 色: 产品 === '深蓝' ? 'hp' : 'rg', 状态: i < 0 ? line : line.slice(0, i), 后文: i < 0 ? '' : line.slice(i) };
    }
  }
  return null;
}

// 「今天还剩」（Q1、§2.1）：按钟点表取建议时刻所在时段之后的时段，不另定分界。睡前时段以后是空数组。
function slotsAfter(iso, calc) {
  let slot = null;
  try {
    slot = targets.clockSlot(iso, calc);
  } catch (e) {
    slot = null;
  }
  if (!slot) return [];
  const i = targets.SLOTS.indexOf(slot);
  return i < 0 ? [] : targets.SLOTS.slice(i + 1);
}

// ---------- 记录成就（§3.5）、开始日期与第 N 天（§3.6） ----------
// 有记录的一天：至少一条没撤销（也没被更正掉）的餐食、产品或体重记录，按归属日期（04:00 日界线）。
// 成就只看记录行为，不看吃得好不好；不做达标成就、不奖励吃得少（G-6）。
function recordedDays(all) {
  const days = new Set();
  for (const r of all) {
    if (!r || !q.isLive(r)) continue;
    if (r.类型 !== '饮食' && r.类型 !== '产品服用' && r.类型 !== '体重') continue;
    const d = q.belongDay(r);
    if (d) days.add(d);
  }
  return days;
}

// 「连续记录 N 天」：从今天（今天还没有记录就从昨天）往前数，断一天归零；只有被撤销记录的那天不算。
function streakDays(all, today) {
  const days = recordedDays(all);
  let cursor = days.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (days.has(cursor) && n < 4000) {
    n += 1;
    cursor = addDays(cursor, -1);
  }
  return n;
}

// 开始日期（§3.6）：当前目标（方向 + 目标体重）第一次生效的档案快照的归属日期。
// 基准体重自动更新（体重卡 §3.6）不换目标、不改这两个字段，所以不重置开始日期；用户改目标才重置。
// lib/weight.js 的 startPoint 找的正是「最后一次目标变化」的那条快照——它就是当前目标这一段的起点，直接用它。
function startDay(all) {
  const start = weight.startPoint(all);
  return start ? start.日期 : null;
}

// 第 N 天 = 今天的归属日期 − 开始日期 + 1（开始那天是第 1 天，§3.6）。开始日期算不出来时是 null。
function dayNumber(today, startDayValue) {
  if (!startDayValue || startDayValue > today) return null;
  const a = Date.parse(startDayValue + 'T00:00:00Z');
  const b = Date.parse(today + 'T00:00:00Z');
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000) + 1;
}

// ---------- 一天的面板块（ledger.buildDay 里挂在「面板」字段） ----------
function dayPanel(slot, intake, meals, calc, 记录条数) {
  const 三条 = barStates(slot, intake);
  return {
    说明: '健康面板的显示层数据（批次 09c）：状态词、线、段、格数都由脚本算好，页面只画不算。',
    可用: Boolean(slot && slot.可用),
    目标类型: slot && slot.可用 && slot.所选 ? goalKindOf(slot) : null,
    三条,
    都到位: allDone(三条),
    多样性: diversityOf(meals, calc),
    记录条数: typeof 记录条数 === 'number' ? 记录条数 : 0
  };
}

module.exports = {
  DIVERSITY_KINDS,
  DINNER_ADVICE_LINES,
  MEAL_ADVICE_SENTENCES,
  BAR_NOTES,
  barStates,
  allDone,
  diversityOf,
  grade,
  dinnerAdviceLines,
  dietLineToObject,
  slotsAfter,
  recordedDays,
  streakDays,
  startDay,
  dayNumber,
  dayPanel,
  goalKindOf
};
