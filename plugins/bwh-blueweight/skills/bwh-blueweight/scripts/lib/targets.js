// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 营养卡能量槽。只读 config/calc.json，不在这里写健康数字。
// 公式与保护规则的顺序按既定设计实现。

const fs = require('fs');
const path = require('path');
const { stripBom } = require('./datadir');

const LOSS = ['正常减重', '加速减重', '极速减重'];
const MEALS = ['早餐', '午餐', '晚餐'];
const NODE_NAMES = ['早餐', '午餐', '晚餐', '睡前'];
// 钟点表的六段，深蓝、浅蓝共用。区间在 config/calc.json 的「钟点分界」里。
const SLOTS = ['早餐', '上午加餐', '午餐', '下午加餐', '晚餐', '睡前'];
// 两段加餐只计入全天，不进任何节点。它们不是节点，不写进 MEALS 和 NODE_NAMES。
const SNACK_SLOTS = ['上午加餐', '下午加餐'];
// 餐食记录的 --餐次 传这个值时，脚本按发生时间的钟点自己定餐次（用户没说餐次、食物类型也定不了的时候）
const CLOCK_MEAL = '按钟点';

function loadCalc(skillDir) {
  const file = process.env.BWH_CALC_FILE || path.join(skillDir, 'config', 'calc.json');
  return JSON.parse(stripBom(fs.readFileSync(file, 'utf8')));
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function val(entry) {
  return entry && Object.prototype.hasOwnProperty.call(entry, '值') ? entry.值 : entry;
}

function band(lo, hi) {
  return { 下沿: lo, 上沿: hi, 宽度: hi - lo };
}

function productNames(calc) {
  const cap = (calc && calc.每日推荐量) || {};
  return Object.keys(cap).filter((k) => typeof cap[k] === 'number');
}

function mainNutrient(分类) {
  const c = 分类 || {};
  if (num(c.蛋白类) > 0) return '蛋白';
  if ((num(c.蔬菜) || 0) > 0 || (num(c.水果) || 0) > 0) return '纤维';
  return '其他';
}

function proteinNodeOfMeal(餐次) {
  if (餐次 === '早餐' || 餐次 === '午餐' || 餐次 === '晚餐' || 餐次 === '睡前') return 餐次;
  return null;
}

// 发生时间落在钟点表的哪一段。深蓝、浅蓝、按钟点定餐次的饭都用它，所以回复里的「算在哪一餐」和账本里的节点一定是同一个。
// 只看钟点，不看分钟。凌晨几点先按原钟点找，找不到再按「加 24」去找最后一段（睡前那一段写到 28，就是第二天凌晨 4 点）。
// 区间来自 calc.json，不是指南原文。配置里一段都对不上时（不该发生）归晚餐。
function clockSlot(iso, calc) {
  const m = typeof iso === 'string' ? /T(\d{2}):/.exec(iso) : null;
  const hour = m ? Number(m[1]) : 18;
  const cuts = (calc && calc.钟点分界) || {};
  for (const h of [hour, hour + 24]) {
    for (const name of SLOTS) {
      const span = cuts[name];
      if (Array.isArray(span) && h >= span[0] && h < span[1]) return name;
    }
  }
  return '晚餐';
}

// 这一段是不是只计入全天、不进任何节点
function snackOnly(slot) {
  return SNACK_SLOTS.includes(slot);
}

// 钟点表的某一段记进记录时写成哪个餐次。餐次枚举不新增：两段加餐都存「加餐」。
function mealOfSlot(slot) {
  return snackOnly(slot) ? '加餐' : slot;
}

// 回复和查看页里的说法：记成「加餐」的，按发生时间的钟点说成上午加餐或下午加餐；对不上加餐时段的还叫「加餐」。别的餐次原样。
function mealLabel(餐次, iso, calc) {
  if (餐次 !== '加餐') return 餐次;
  const slot = clockSlot(iso, calc);
  return snackOnly(slot) ? slot : 餐次;
}

function zeroNut() {
  return { 能量: 0, 蛋白: 0, 碳水: 0, 脂肪: 0, 膳食纤维: 0 };
}

function emptyNodes() {
  return { 早餐: zeroNut(), 午餐: zeroNut(), 晚餐: zeroNut(), 睡前: zeroNut() };
}

function addNut(into, src, times) {
  const k = times === undefined ? 1 : times;
  for (const n of Object.keys(into)) into[n] += (num(src && src[n]) || 0) * k;
}

function productContent(params, calc, name, missing) {
  const { take } = require('./params');
  const fromParams = take(params, name + '每份含量', new Set());
  if (fromParams !== null) return fromParams;
  if (process.env.BWH_PARAMS_FILE) {
    missing.add(name + '每份含量');
    return null;
  }
  const c = calc && calc.产品含量 && calc.产品含量[name];
  if (!c) {
    missing.add(name + '每份含量');
    return null;
  }
  return c;
}

function nextMilder(name, bands) {
  const i = LOSS.indexOf(name);
  for (let j = i - 1; j >= 0; j--) {
    if (bands[LOSS[j]]) return LOSS[j];
  }
  return null;
}

function applyFloor(bands, floor) {
  for (const name of LOSS) {
    const b = bands[name];
    if (!b) continue;
    b.下沿 = Math.max(b.下沿, floor);
    b.宽度 = b.上沿 - b.下沿;
    if (b.宽度 <= 0) delete bands[name];
  }
}

function resolveInto(into) {
  const out = {};
  for (const name of Object.keys(into)) {
    let cur = into[name];
    const seen = new Set([name]);
    while (into[cur] && !seen.has(cur)) {
      seen.add(cur);
      cur = into[cur];
    }
    out[name] = cur;
  }
  return out;
}

function mergeNarrow(bands, minWidth) {
  const notes = [];
  const into = {};
  for (let i = LOSS.length - 1; i >= 0; i--) {
    const name = LOSS[i];
    const b = bands[name];
    if (!b) continue;
    if (b.宽度 >= minWidth) continue;
    const milder = nextMilder(name, bands);
    if (!milder) {
      notes.push(name + '窄于最小档宽，上方没有可并入的减重档，保留');
      continue;
    }
    bands[milder].下沿 = Math.min(bands[milder].下沿, b.下沿);
    bands[milder].宽度 = bands[milder].上沿 - bands[milder].下沿;
    delete bands[name];
    into[name] = milder;
    notes.push(name + '并入' + milder);
  }
  return { notes, into: resolveInto(into) };
}

// BMI < 24 的减重档。两档怎么切没有定死的切点，这里用二等分。
function thirds(top, lo, cuts) {
  const bands = {};
  const span = top - lo;
  if (span < cuts.一档) return bands;
  if (span < cuts.两档) {
    bands.正常减重 = band(lo, top);
    return bands;
  }
  if (span < cuts.三档) {
    const mid = lo + span / 2;
    bands.正常减重 = band(mid, top);
    bands.加速减重 = band(lo, mid);
    return bands;
  }
  const third = span / 3;
  bands.正常减重 = band(top - third, top);
  bands.加速减重 = band(top - 2 * third, top - third);
  bands.极速减重 = band(lo, top - 2 * third);
  return bands;
}

function computeTargets(profile, calc) {
  const missing = [];
  const p = profile || {};
  const sex = p.性别;
  const height = num(p.身高);
  const weight = num(p.当前体重);
  const activity = p.活动档;
  if (sex !== '男' && sex !== '女') missing.push('性别');
  if (height === null || height <= 0) missing.push('身高');
  if (weight === null || weight <= 0) missing.push('当前体重');
  if (activity !== '没有规律运动' && activity !== '有规律运动') missing.push('活动档');
  const goal = p.目标方向;
  if (goal !== '减重' && goal !== '维持' && goal !== '增重') missing.push('目标方向');
  if (missing.length) {
    // 「暂未覆盖」后面跟一句人话：说清缺哪一项、怎么补、别的功能不受影响。
    // 缺的几项叫「活动档」「目标方向」这些，是建档时问过的说法，不是内部参数名；数不在这里写
    return {
      可用: false,
      暂未覆盖: missing,
      提示: '能量槽还算不出来：' + missing.join('、') + '还没有设定。补上这几项就能算（拍身份卡补建档，或者在对话里告诉我）；已经记的饮食和打卡不受影响。'
    };
  }

  // 活动系数优先级：档案显式锁的「活动系数」 > 持久化老快照（从档案.jsonl 读出、带 类型='档案' 且没有活动系数字段）走历史 25/30 > 现行活动系数。
  // 内存合成的档案参数（没有 类型 字段）一律按现行系数算，避免调用方漏传字段时静默拿到旧算法。
  const hist = calc.历史活动系数;
  const locked = typeof p.活动系数 === 'number' && Number.isFinite(p.活动系数) ? p.活动系数 : null;
  const legacySnap = locked === null && p.类型 === '档案' && hist && typeof hist[activity] === 'number';
  const coeff = locked !== null ? locked : (legacySnap ? hist[activity] : calc.活动系数[activity]);
  const ideal = height - val(calc.理想体重减数);
  const bmi = weight / Math.pow(height / 100, 2);
  const group = bmi >= 28 ? '肥胖' : bmi >= 24 ? '超重' : '正常或偏低';
  const adjusted = ideal + (weight - ideal) / 4;
  const calcWeight = bmi >= 28 && weight > ideal ? adjusted : weight;
  const capTable = legacySnap ? (hist.表1上端 || calc.表1上端) : calc.表1上端;
  const cappedE1 = (k) => {
    let v = weight * k;
    let c = false;
    if (bmi >= 24) {
      const cap = capTable[sex] ? capTable[sex][String(k)] : undefined;
      if (typeof cap === 'number' && v > cap) { v = cap; c = true; }
    }
    return { E1: v, capped: c };
  };
  const hasOverride = typeof p.平衡热量覆盖 === 'number' && Number.isFinite(p.平衡热量覆盖);
  const hasStep = !hasOverride && Number.isInteger(p.换档步) && p.换档步 > 0 && p.换档步 < 4;
  let E1;
  let capped;
  if (hasOverride) {
    E1 = p.平衡热量覆盖;
    capped = false;
  } else if (hasStep) {
    // 换档中间步（运动卡定义 5.2）：两档活动系数各自算平衡热量并各自封顶后取差，按第几步取 1/4、2/4、3/4。
    // 按本快照当前体重现算，所以体重联动更新档案后中间步平衡热量随新体重走，已过去日子的快照仍按旧体重算。
    const c24 = calc.活动系数['没有规律运动'];
    const c28 = calc.活动系数['有规律运动'];
    const e24 = cappedE1(c24).E1;
    const e28 = cappedE1(c28).E1;
    E1 = e24 + (e28 - e24) * p.换档步 / 4;
    capped = false;
  } else {
    const one = cappedE1(coeff);
    E1 = one.E1;
    capped = one.capped;
  }
  const unhealthy = calc.不健康线[sex];
  const limitedHi = calc.限能量上端[sex];
  const proteinLo = calc.蛋白系数.下限 * calcWeight;
  const proteinHi = calc.蛋白系数.上限 * calcWeight;
  const carbMin = val(calc.碳水下限);
  const macroFloor = (proteinLo * 4 + carbMin * 4) / (1 - val(calc.脂肪占比下限));
  const gapFloor = E1 - val(calc.最大缺口);
  const maintainHalf = val(calc.维持带);

  const bands = {};
  bands.体重维持 = band(E1 - maintainHalf, E1 + maintainHalf);
  bands.体重增加 = band(E1 + val(calc.增重加量), E1 + val(calc.增重加量));

  if (group === '肥胖') {
    const n = E1 * val(calc.肥胖摄入比例);
    const a = Math.max(E1 - val(calc.最大缺口), limitedHi);
    bands.正常减重 = band(n, E1 - maintainHalf);
    bands.加速减重 = band(a, n);
    bands.极速减重 = band(unhealthy, a);
  } else if (group === '超重') {
    const E2 = Math.min(adjusted * coeff, E1);
    const E3 = (E2 + unhealthy) / 2;
    bands.正常减重 = band(E2, E1 - maintainHalf);
    bands.加速减重 = band(E3, E2);
    bands.极速减重 = band(unhealthy, E3);
  } else {
    Object.assign(bands, thirds(E1 - maintainHalf, unhealthy, calc.分档宽度));
  }

  let 没有减重空间 = false;
  if (E1 - maintainHalf <= unhealthy) {
    没有减重空间 = true;
    for (const name of LOSS) delete bands[name];
  } else {
    applyFloor(bands, gapFloor);
    applyFloor(bands, macroFloor);
  }
  const merged = mergeNarrow(bands, val(calc.最小档宽));
  const lossLeft = LOSS.some((name) => bands[name]);
  if (!lossLeft) 没有减重空间 = true;

  let selectedName = p.所选档 || null;
  let selectedFrom = '用户';
  if (goal === '维持') {
    selectedName = '体重维持';
    selectedFrom = '目标';
  } else if (goal === '增重') {
    selectedName = '体重增加';
    selectedFrom = '目标';
  } else if (!selectedName) {
    selectedName = '正常减重';
    selectedFrom = '默认';
  }
  let actual = selectedName;
  if (merged.into[actual]) actual = merged.into[actual];
  // 默认档不在时的回退：按既定的合并方向，
  // 取上方较温和的相邻档当默认——减重档的上方就是「体重维持」；一个减重档都没有，默认也是「体重维持」。
  // 回复里照「默认档说明」说明一次。档位的公式没有改（已知的三处边界里，边界 2、3 的档形照旧），不新增任何数值。
  let 默认档说明 = null;
  if (goal === '减重' && selectedFrom === '默认' && (!actual || !bands[actual]) && bands['体重维持']) {
    actual = '体重维持';
    默认档说明 = 没有减重空间
      ? '先按「体重维持」算：按你现在的活动量，减重空间很小，建议先增加活动。'
      : '「正常减重」这一档在你现在的情况下放不下，先按「体重维持」算；想要减重的目标，跟我说一声，我帮你改选「加速减重」。';
  }
  if (actual && !bands[actual] && goal === '减重') actual = null;

  const selected = actual && bands[actual] ? bands[actual] : null;
  // 纤维下限分两档，数在 config/calc.json 的「纤维」里，这里不写健康数字。
  // 用哪一档：旧档案的「便秘」标了 true，或者建档时问的「排便规律」答了不规律，用「有便秘下限」那一档；
  // 答规律、跳过、没问过，用「无便秘下限」那一档。
  // 「排便规律」：建档时问一句、可以跳过，只用于膳食纤维提醒，
  // 不和任何产品挂钩。答「不规律」时按哪一档算是本地实现选定的做法。
  const fiberHigh = p.便秘 === true || p.排便规律 === false;
  const fiberLo = fiberHigh ? calc.纤维.有便秘下限 : calc.纤维.无便秘下限;
  // 纤维区间上端：面板的纤维条满格按它画（规律 25 / 30，不规律 30 / 35）。
  // 状态判断仍只看下限：纤维多吃不算溢出，上端只是「到目标了」的那条线
  const fiberHi = fiberHigh ? calc.纤维.有便秘提示上端 : calc.纤维.无便秘提示上端;
  const nodes = {};
  for (const meal of MEALS) {
    const r = calc.三餐比[meal];
    nodes[meal] = {
      能量: selected ? { 下沿: selected.下沿 * r, 上沿: selected.上沿 * r } : null,
      蛋白: { 下沿: calc.蛋白节点系数.下限 * calcWeight, 上沿: calc.蛋白节点系数.上限 * calcWeight },
      纤维下限: fiberLo * r
    };
  }
  nodes.睡前 = {
    能量: null,
    蛋白: { 下沿: calc.蛋白节点系数.下限 * calcWeight, 上沿: calc.蛋白节点系数.上限 * calcWeight },
    纤维下限: null
  };

  const fat = selected ? fatAt(selected, proteinLo, carbMin, val(calc.脂肪占比上限)) : null;
  const noRoom = 没有减重空间 && goal === '减重';

  return {
    可用: true,
    暂未覆盖: [],
    提示: noRoom ? '按你现在的活动量，减重空间很小，建议先增加活动' : null,
    BMI: bmi,
    人群: group,
    理想体重: ideal,
    调整体重: adjusted,
    计算体重: calcWeight,
    系数: coeff,
    平衡热量: E1,
    是否封顶: capped,
    不健康线: unhealthy,
    宏量底线: macroFloor,
    没有减重空间,
    档位: bands,
    合并: merged.notes,
    所选档: selectedName,
    所选档来源: selectedFrom,
    所选档实际: actual,
    所选: selected,
    // 默认档放不下、回退到「体重维持」时的那一句说明；没回退时是 null。助手在回复里带上一次
    默认档说明,
    蛋白: { 下限: proteinLo, 上限: proteinHi },
    碳水下限: carbMin,
    脂肪: fat,
    纤维下限: fiberLo,
    纤维上端: typeof fiberHi === 'number' ? fiberHi : null,
    // 下面两个是档案里原样的标记，给查账用；纤维下限按上面的 fiberHigh 选档。
    便秘: p.便秘 === true,
    排便规律: p.排便规律 === undefined ? null : p.排便规律,
    节点: nodes,
    每日推荐量: productNames(calc).reduce((o, name) => { o[name] = calc.每日推荐量[name]; return o; }, {})
  };
}

function fatAt(selected, proteinLo, carbMin, fatCap) {
  function one(energy) {
    const room = energy - proteinLo * 4 - carbMin * 4;
    const capped = Math.min(Math.max(room, 0), energy * fatCap);
    return capped / 9;
  }
  return { 下沿时上限: one(selected.下沿), 上沿时上限: one(selected.上沿) };
}

function fatUpperAt(energy, proteinLo, carbMin, fatCap) {
  const room = energy - proteinLo * 4 - carbMin * 4;
  return Math.min(Math.max(room, 0), energy * fatCap) / 9;
}

function slotStatus(value, lo, hi, kind) {
  if (value === null || value === undefined || lo === null || lo === undefined) return '暂未覆盖';
  if (value < lo) return '没满';
  if (hi !== null && hi !== undefined && value > hi) {
    if (kind === '蛋白') return '高于上限';
    if (kind === '纤维') return '在槽里';
    return '溢出';
  }
  return '在槽里';
}

// 把一天里吃过的、喝过的加成全天合计和四个节点的已摄入。
//   饭：全天加全部；归到哪一餐就进哪个节点，全部营养数都加；记成「加餐」的只进全天；
//       归到睡前的，节点里只加蛋白（睡前能量不单列）。
//   产品：深蓝、浅蓝按同一张钟点表。全天加每份的全部；
//       三餐时段进那一餐的节点，每份的全部营养数都加；睡前时段只把蛋白加进睡前节点；两段加餐只计入全天。
//   产品落在三餐节点时加的是每份的全部营养数，不只是蛋白：这是照浅蓝原来的做法推到深蓝上的。
function accumulateIntake(meals, products, calc, contentByProduct) {
  const day = zeroNut();
  const nodes = emptyNodes();
  for (const m of meals) {
    addNut(day, m.估算);
    const node = m.蛋白节点 || proteinNodeOfMeal(m.餐次);
    if (!node || !nodes[node]) continue;
    if (node === '睡前') addNut(nodes[node], { 蛋白: num(m.估算 && m.估算.蛋白) || 0 });
    else addNut(nodes[node], m.估算);
  }
  for (const p of products) {
    const c = contentByProduct[p.产品];
    if (!c) continue;
    const times = num(p.份数) || 1;
    addNut(day, c, times);
    const slot = clockSlot(p.发生时间, calc);
    if (snackOnly(slot)) continue;
    if (slot === '睡前') addNut(nodes.睡前, { 蛋白: num(c.蛋白) || 0 }, times);
    else addNut(nodes[slot], c, times);
  }
  return { 全天: day, 节点: nodes };
}

function nodeStatuses(intakeNodes, targetNodes) {
  const out = {};
  for (const name of NODE_NAMES) {
    const t = targetNodes[name];
    const got = intakeNodes[name] || zeroNut();
    if (!t) continue;
    out[name] = {
      已摄入: got,
      能量: t.能量 ? slotStatus(got.能量, t.能量.下沿, t.能量.上沿, '能量') : null,
      蛋白: slotStatus(got.蛋白, t.蛋白.下沿, t.蛋白.上沿, '蛋白'),
      纤维: t.纤维下限 === null || t.纤维下限 === undefined ? null : slotStatus(got.膳食纤维, t.纤维下限, null, '纤维')
    };
  }
  return out;
}

// 全天能量低于不健康线（底线）就提醒吃够正餐。2026-12-18 起（定稿 v0.2 §1.1 E / 3.3）：
// 判断不再假设加产品——不再算「加满产品仍到不了」，原来那一套（maxAddedEnergy）删除。
function dayVerdict(slot, intake, confirmed, calc, takenCounts) {
  if (!slot || !slot.可用 || !slot.所选) {
    // 「暂未覆盖」后面跟一句人话：说清哪一项没覆盖、现在还能做什么，不出现内部参数名。
    // 档案缺信息用「提示」那句；默认档已按「体重维持」兜底，走到这里的只剩用户自己选的档放不下
    let why;
    if (slot && slot.可用 && !slot.所选 && slot.所选档) {
      why = '你选的那一档（' + slot.所选档 + '）在现在的情况下放不下，重新选一档就能算，跟我说一声就行。';
    } else {
      why = (slot && slot.提示) || '目标暂时算不出来：档案里的基本信息还没有设定，补上就能算。';
    }
    return {
      已做全天判断: false,
      说明: why,
      全天产品推荐: null
    };
  }
  const got = intake.全天;
  const energy = slotStatus(got.能量, slot.所选.下沿, slot.所选.上沿, '能量');
  const protein = slotStatus(got.蛋白, slot.蛋白.下限, slot.蛋白.上限, '蛋白');
  const fiber = slotStatus(got.膳食纤维, slot.纤维下限, null, '纤维');
  const carb = got.碳水 < slot.碳水下限 ? '提示接近低碳水' : '在槽里';
  const fatLine = fatUpperAt(slot.所选.上沿, slot.蛋白.下限, slot.碳水下限, val(calc.脂肪占比上限));
  const fat = got.脂肪 > fatLine ? '溢出' : '在槽里';
  const belowFloor = got.能量 < slot.不健康线;
  return {
    已做全天判断: confirmed === true,
    能量: energy,
    蛋白: protein,
    纤维: fiber,
    碳水: carb,
    脂肪: fat,
    节点: nodeStatuses(intake.节点, slot.节点),
    低于不健康线: belowFloor,
    全天产品推荐: null,
    说明: confirmed ? null : '用户还没确认今天记全了，不做全天判断'
  };
}

module.exports = {
  loadCalc,
  computeTargets,
  mainNutrient,
  proteinNodeOfMeal,
  clockSlot,
  snackOnly,
  mealOfSlot,
  mealLabel,
  SLOTS,
  SNACK_SLOTS,
  CLOCK_MEAL,
  productContent,
  productNames,
  slotStatus,
  accumulateIntake,
  dayVerdict,
  emptyNodes,
  addNut,
  zeroNut
};
