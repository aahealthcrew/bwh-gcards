// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 健康面板的显示层计算。
// 只从 data/ 和 config/calc.json 算，不含系统时钟；页面上的字（状态词、格数、评价、「接下来怎么吃」的行）
// 都从这里出，页面（templates/健康面板.html）只画不算（面板不另算）。
// 健康数值不在这里：底线、目标的数都在 config/calc.json 和 lib/targets.js，这里只做比较和措辞。
// 措辞：能量三种状态（维持、增重各有各的说法）；蛋白、纤维超过目标不配警告；
// 「今天都到位了」= 能量在减重/维持/达标段 + 蛋白达标或超出 + 纤维达标；多样性评价：水果 3 格及以上写「水果够了」，不写超标。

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
// 三条的数据形状，取代旧的 { 状态, 词, 色, 填充, 竖线, 超出, 说明 }。每条：{ 填充, 线, 段, 词, 色, 超出, 说明 }
//   填充：摄入 ÷ 最后一条线，不封顶，两位小数（页面画到 min(填充,1)×80%，线外部分画超出区，最多到 125%）；
//   线：数组，每条线 ÷ 最后一条线，从小到大，最后一个是 1。能量减重 3 条线、维持 2 条、增重 1 条；蛋白 2 条；纤维 1 条；
//   段：段名。比较用原始值（不用四舍五入后的数），边界含在低的一段（正好到线算到了）；
//   词、色（mute→'low'，白→'in'，HP / RAGE 亮部→'full'）。只有能量的「超出」段是警示；
//   超出：保留，= 段 == '超出'，给旧页面兼容；纤维没有超出段，恒 false；
//   说明：条下的固定说明文字（按目标类型换）。
// 竖线字段删除，用「线」代替；页面读到旧数据按 [竖线, 1] 兼容。
// 算不出来（档案缺项、配置读不到）：填充、线、段为 null，词给兜底句，页面画空槽。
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
  // 增重只有「还没吃够 / 到增重目标了」两种说法，超过目标不提示
  增重: { 低: ['还没吃够', 'low'], 达标: ['到增重目标了', 'full'] }
};

// 蛋白、纤维超出都不警示：蛋白「超过上限了」、纤维没有超出段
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

// 算不出来的一条：填充、线、段为 null，词给兜底句。说明没有（目标类型多半也不知道）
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
  // 能量：减重三条线 = 不健康线（底线）、所选档上沿（减重线）、维持带上沿（超出线）；
  // 维持两条线 = 维持带下沿、上沿；增重一条线 = 所选档上沿（增重目标）。
  // 数都来自 lib/targets.js 已有的字段，不另算新的数。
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
  // 蛋白：两条线 = 目标线 1.5 × 计算体重、上限线 2.0 × 计算体重（slot.蛋白 的下限、上限，数不变）。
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
  // 纤维：一条线 = 推荐量（规律 25 g / 不规律 30 g，slot.纤维下限）。原来「30 / 35」那一端不再画。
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

// 「今天都到位了」：能量在「减重」段（维持：维持段；增重：达标），蛋白达标或超出，纤维达标。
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

// ---------- 多样性格子 ----------
// 克数加总（一餐一行的「多样性」「折干豆克数」字段）→ 每样格数：克数 ÷ 每格克数，保留到半格。
// 多样性不算深蓝、浅蓝——这里只看饮食记录，产品根本不进来。
// 配置读不到时返回 null（页面整块不显示），不把每格克数写死在代码里。
function diversityOf(meals, calc) {
  const cfg = calc && calc.面板;
  const per = cfg && [cfg.绿叶每格克数, cfg.水果每格克数, cfg.折干豆每格克数].every((x) => typeof x === 'number' && x > 0)
    ? { 绿叶: cfg.绿叶每格克数, 水果: cfg.水果每格克数, 豆制品: cfg.折干豆每格克数 }
    : null;
  if (!per) return null;
  const grams = { 绿叶: 0, 水果: 0, 豆制品: 0 };
  // 有没有多样性数据：多样性字段上线以前的老记录一个字段都没有，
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
    // 评价字在这里算好，页面照抄：绿叶 2 格「合格」、4 格「推荐」；水果 1「合格」、2「优秀」、3 格及以上「水果够了」；
    // 豆制品 1「合格」、2 格及以上「优秀」。不到线的没有评价字（null）
    out[k] = { 克, 格, 评价: grade(k, 格) };
  }
  return out;
}

// 右边的评价字：绿叶 2 格「合格」、4 格「推荐」；水果 1「合格」、2「优秀」、3 格及以上「水果够了」（灰蓝）；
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

// ---------- 「接下来怎么吃」的行 ----------
// 晚餐后显示全天计算的结果。行文逐字固定（叫法上蛋白说「目标」、纤维说「推荐量」——
// 触发数不变，还是蛋白目标线 1.5 × 计算体重、纤维推荐量 25 / 30 g）。
// 2026-12-18 起（产品提示原则，定稿 v0.2 §3.7）：面板不再出现产品行，只显示状态——
//   全天蛋白还没到目标。／ 全天膳食纤维还没到推荐量。／ 都到位（能量在减重/维持/达标段 + 蛋白达标或超出 + 纤维达标）
//   → 只有一句「今天都到位了。」。产品只在助手的回复里按场合提（见 panel.MEAL_ADVICE_SENTENCES），页面不出现。
// 顺序先蛋白、再纤维。不出现千卡和克数。
const DINNER_ADVICE_LINES = {
  蛋白: '全天蛋白还没到目标。',
  纤维: '全天膳食纤维还没到推荐量。',
  到位: '今天都到位了。'
};

// 「接下来怎么吃」的面板块（0.3.16 起，v1.0 §6.2，取代上面 DINNER_ADVICE_LINES 的显示口径）：
//   位置在面板今天页三条下面、单独一块；每记一餐脚本重新生成并覆盖（写一条新的「饮食建议」，
//   同一天取最新）。只针对还不够的项，最多 2 行，只写食物类别和份数，不出产品。
//   三种固定句（v1.0 §6.2 逐字）：都够了 / 晚餐后 / 当天还没记（最后一句是页面空态，不是记录行）。
//   其余情况的行由 write.js 的 writeNextEatBlock 用 reply.nextEatLines 拼（「午餐有一份蛋白类……」句式，
//   类别和份数，不出产品）。副标题「根据 HH:MM X餐之后的记录」由 view 层按最新一条记录的发生时间拼，
//   不进记录（数据格式 1.0 不变）。
const NEXT_EAT_LINES = {
  都够了: '今天三项都够了，下一餐照常吃',
  晚餐后: '今天的记录到晚餐了。想看明天怎么调整，记满 3 天以后可以看调整建议',
  还没记: '记完第一餐后这里会给出建议'
};

// gaps: { 蛋白: true=还没到目标, 纤维: 同 }；energyOk: 能量在「减重 / 维持 / 达标」段（不再用「在槽里」）。
// 返回逐行文字（可能为空数组）。行只看缺口，不再看建议给没给出（面板只显示状态）。
function dinnerAdviceLines(gaps, energyOk) {
  if (!gaps.蛋白 && !gaps.纤维) return energyOk ? [DINNER_ADVICE_LINES.到位] : [];
  const 行 = [];
  if (gaps.蛋白) 行.push(DINNER_ADVICE_LINES.蛋白);
  if (gaps.纤维) 行.push(DINNER_ADVICE_LINES.纤维);
  return 行;
}

// 提到产品的唯一三种日常句（逐字原话，定稿 v0.2 §3.2；首次评估那句在 project/建档.md）。
// 回复里照这句原话说、不改写（速查「怎么回复」）。定义在 panel.js（单一出处，write.js 从这里取；
// 页面不再用它——面板不出现产品行），时间节点字段保留、值「不限」，回复不念时间。
const MEAL_ADVICE_SENTENCES = {
  深蓝: { 时间节点: '不限', 条件句: '蛋白还没够，可以从饭菜里补，也可以选一份深蓝。' },
  浅蓝: { 时间节点: '不限', 条件句: '膳食纤维还没够，可以从饭菜里补，也可以选一份浅蓝。' }
};

// 建议行 → 查看页的显示对象：{ 色: 'hp'|'rg'|'hb'|'dim'|null, 状态, 后文 }，
// 「状态」段上色，冒号（或逗号）留在「后文」开头。只认 DINNER_ADVICE_LINES 的原句（逐字相等才拆，不模糊匹配）；
// 认不出的返回 null，调用方把原字符串照给页面，整行不上色（旧数据照这样画）。
// 已是对象的行（落盘的新形状）由调用方直接放行，不过这里。旧数据里的单餐产品句原样放行（不再新写）。
function dietLineToObject(line) {
  if (typeof line !== 'string') return null;
  if (line === DINNER_ADVICE_LINES.到位) return { 色: 'hb', 状态: DINNER_ADVICE_LINES.到位, 后文: '' };
  for (const [原文, 色] of [[DINNER_ADVICE_LINES.蛋白, 'hp'], [DINNER_ADVICE_LINES.纤维, 'rg']]) {
    if (line === 原文) {
      const i = line.indexOf('：');
      return i < 0 ? { 色, 状态: line, 后文: '' } : { 色, 状态: line.slice(0, i), 后文: line.slice(i) };
    }
  }
  return null;
}

// 「今天还剩」：按钟点表取建议时刻所在时段之后的时段，不另定分界。睡前时段以后是空数组。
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

// ---------- 记录成就、开始日期与第 N 天 ----------
// 有记录的一天：至少一条没撤销（也没被更正掉）的餐食、产品或体重记录，按归属日期（04:00 日界线）。
// 成就只看记录行为，不看吃得好不好；不做达标成就、不奖励吃得少。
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

// 开始日期：当前目标（方向 + 目标体重）第一次生效的档案快照的归属日期。
// 基准体重自动更新不换目标、不改这两个字段，所以不重置开始日期；用户改目标才重置。
// lib/weight.js 的 targetChangeSnapshot 找「最后一次目标变化」的那条快照。起点改锚体重序列后（R1 甲-2），
// startPoint 的日期可能是之后第一条称重；开始日期仍取目标生效日，不用起点的日期。
function startDay(all) {
  const timeline = q.profileTimeline(all);
  return timeline.length ? weight.targetChangeSnapshot(timeline).day : null;
}

// 第 N 天 = 今天的归属日期 − 开始日期 + 1（开始那天是第 1 天）。开始日期算不出来时是 null。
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
    说明: '健康面板的显示层数据：状态词、线、段、格数都由脚本算好，页面只画不算。',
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
  NEXT_EAT_LINES,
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
