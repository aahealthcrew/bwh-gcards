'use strict';
// 健康面板的显示层计算（批次 09，负责人 2026-12-06《健康面板规则落地_修订单》第 3 节、2026-12-07 §10）。
// 只从 data/ 和 config/calc.json 算，不含系统时钟；页面上的字（状态词、格数、评价、「接下来怎么吃」的行）
// 都从这里出，页面（templates/查看记录.html）只画不算（核对表 A16、P9「面板不另算」）。
// 健康数值不在这里：底线、目标的数都在 config/calc.json 和 lib/targets.js，这里只做比较和措辞。
// 措辞的出处：能量三种状态核对表 A3 + Q5（维持、增重）；蛋白、纤维 A9（超过目标不配警告）；
// 「今天都到位了」Q6（能量在槽里 + 蛋白过底线 + 纤维过底线）；多样性评价 Q7（水果 3 格及以上写「水果够了」，不写超标）。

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

function clamp01(x) {
  return Math.max(0, Math.min(1, x));
}

// ---------- 三条（能量、蛋白、膳食纤维） ----------
// 每条：{ 状态, 词, 色, 填充, 竖线, 超出, 说明 }
//   状态：targets.slotStatus 的原样（没满 / 在槽里 / 溢出 / 高于上限 / 暂未覆盖），给近 7 天的表格用；
//   词：页面显示的状态词（P2、P5：三条不显示数字，只显示状态）；
//   色：low（灰蓝）/ in（白）/ over（灰蓝）/ full（亮色），页面据此上色；超出用灰蓝不用红（A5、§3.1）；
//   填充：占条的比例（0～1）。能量的条尾 = 所选档上沿；蛋白、纤维的满格 = 区间上端（Q3 定的 100% = 目标，G-1 已改）；
//   竖线：底线在条上的位置（0～1）；增重的档下沿 = 上沿（同一个点），不画竖线（null）；
//   超出：蛋白超过目标时叠 over 条纹（不配警告文字）；能量溢出时条色变灰蓝；纤维不设溢出（G-1）。
// 某一条算不出来（档案缺项、该档放不下、配置读不到）时那一条是 null，页面单独说一句。
// 说明：条下的固定说明文字（核对表 A13，照展示面板，按目标类型换「减重 / 维持 / 增重」）。
const BAR_NOTES = {
  减重: '竖线以左是还没吃够，竖线到条尾是减重范围，超出条尾就吃多了。',
  维持: '竖线以左是还没吃够，竖线到条尾是维持范围，超出条尾就吃多了。',
  增重: '条尾就是增重目标：走到条尾就到目标了。再多也不提示。',
  蛋白: '竖线是底线，填满是目标。先过底线，吃到目标最好；再多也不算吃多。',
  纤维: '竖线是底线，填满是目标。先过底线，吃到目标最好。'
};

const ENERGY_WORDS = {
  减重: { 没满: ['还没吃够', 'low'], 在槽里: ['在减重范围里，还能吃一点', 'in'], 溢出: ['吃多了，今天到不了减重目标', 'over'] },
  维持: { 没满: ['还没吃够', 'low'], 在槽里: ['在维持范围里', 'in'], 溢出: ['吃多了', 'over'] },
  // 增重只有「还没吃够 / 到增重目标了」两种说法，超过目标不提示（核对表 Q5）：溢出也写「到增重目标了」
  增重: { 没满: ['还没吃够', 'low'], 在槽里: ['到增重目标了', 'full'], 溢出: ['到增重目标了', 'full'] }
};

const PROTEIN_WORDS = { 没满: ['还没到底线', 'low'], 在槽里: ['过了底线，离目标还差一点', 'in'], 高于上限: ['到目标了', 'full'] };
const FIBER_WORDS = { 没满: ['还没到底线', 'low'], 过底线: ['过了底线，离目标还差一点', 'in'], 到目标: ['到目标了', 'full'] };

function goalKindOf(slot) {
  const name = slot.所选档实际 || slot.所选档 || '';
  if (name === '体重增加') return '增重';
  if (name === '体重维持') return '维持';
  return '减重';
}

function barStates(slot, intake) {
  const got = (intake && intake.全天) || {};
  const out = { 能量: null, 蛋白: null, 纤维: null };
  if (!slot || !slot.可用) return out;
  const energy = num(got.能量);
  const protein = num(got.蛋白);
  const fiber = num(got.膳食纤维);
  // 能量：竖线 = 所选档下沿，条尾 = 上沿（Q5）。增重的档上下沿是同一个点，不画竖线
  if (slot.所选 && energy !== null) {
    const kind = goalKindOf(slot);
    const 状态 = targets.slotStatus(energy, slot.所选.下沿, slot.所选.上沿, '能量');
    const word = ENERGY_WORDS[kind][状态] || ['', 'in'];
    out.能量 = {
      状态,
      词: word[0],
      色: word[1],
      填充: round4(clamp01(energy / slot.所选.上沿)),
      竖线: slot.所选.宽度 > 0 ? round4(clamp01(slot.所选.下沿 / slot.所选.上沿)) : null,
      超出: 状态 === '溢出' && kind !== '增重',
      说明: BAR_NOTES[kind]
    };
  }
  // 蛋白：竖线 = 1.5 × 计算体重（底线），填满 = 2.0 × 计算体重（目标）。超过目标叠 over 条纹，不配警告（A9）。
  // 到线的判断自己写（不用 slotStatus）：正好吃到目标（= 上限）也算「到目标了」；条上是否叠条纹看是否严格超过。
  if (slot.蛋白 && protein !== null) {
    const 状态 = protein < slot.蛋白.下限 ? '没满' : protein >= slot.蛋白.上限 ? '高于上限' : '在槽里';
    const word = PROTEIN_WORDS[状态] || ['', 'in'];
    out.蛋白 = {
      状态,
      词: word[0],
      色: word[1],
      填充: round4(clamp01(protein / slot.蛋白.上限)),
      竖线: round4(clamp01(slot.蛋白.下限 / slot.蛋白.上限)),
      超出: protein > slot.蛋白.上限,
      说明: BAR_NOTES.蛋白
    };
  }
  // 纤维：竖线、满格取计算逻辑的纤维区间两端（规律 25 / 30 g，不规律 30 / 35 g，§3.1）。页面不写为什么是这个档（A12）
  if (slot.纤维下限 && slot.纤维上端 && fiber !== null) {
    const 状态 = fiber < slot.纤维下限 ? '没满' : fiber < slot.纤维上端 ? '过底线' : '到目标';
    const word = FIBER_WORDS[状态];
    out.纤维 = {
      状态,
      词: word[0],
      色: word[1],
      填充: round4(clamp01(fiber / slot.纤维上端)),
      竖线: round4(clamp01(slot.纤维下限 / slot.纤维上端)),
      超出: false,
      说明: BAR_NOTES.纤维
    };
  }
  return out;
}

// 「今天都到位了」（Q6）：能量在槽里 + 蛋白过底线 + 纤维过底线（不要求到目标）。
// 三条里有算不出来的不算到位（返回 false，页面不显示这一句）。
function allDone(三条) {
  const e = 三条.能量;
  const p = 三条.蛋白;
  const f = 三条.纤维;
  return Boolean(e && p && f && e.状态 === '在槽里' && p.状态 !== '没满' && f.状态 !== '没满');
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
  for (const m of meals) {
    const d = m.多样性;
    if (d) {
      grams.绿叶 += num(d.绿叶克数) || 0;
      grams.水果 += num(d.水果克数) || 0;
    }
    grams.豆制品 += num(m.折干豆克数) || 0;
  }
  const out = {};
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

// ---------- 「接下来怎么吃」的行（§10.6） ----------
// 晚餐后显示全天计算的结果。行文逐字固定（负责人 2026-12-07 在展示面板线程里定的三句）：
//   全天蛋白没到底线 → 睡前一小时喝一份深蓝；全天纤维没到底线 → 晚餐后喝一份浅蓝；
//   都到位（能量在槽里 + 蛋白、纤维都过底线）→ 只有一句「今天都到位了。」。
// 顺序先蛋白、再纤维（P6）。不出现千卡和克数（P10、Q2）。
// 行里有产品缺口但产品建议被核对挡下（单日上限、所选档上沿、UL、过敏）时，那一行不出现（建议被挡下就不能再念那句
// 话），原因由 write.js 记在返回的「挡下的」里给助手看。
const DINNER_ADVICE_LINES = {
  蛋白: '全天蛋白还没到底线：睡前一小时喝一份深蓝，喝完拍一下深蓝卡。',
  纤维: '全天膳食纤维还没到底线：晚餐后喝一份浅蓝，喝完拍一下浅蓝卡。',
  到位: '今天都到位了。'
};

// gaps: { 蛋白: true=还没到底线, 纤维: 同 }；energyOk: 能量在槽里。返回逐行文字（可能为空数组）。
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
    说明: '健康面板的显示层数据（批次 09）：状态词、比例、格数都由脚本算好，页面只画不算。',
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
