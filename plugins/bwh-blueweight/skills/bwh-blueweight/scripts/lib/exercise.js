// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 运动卡命令与派生：运动记录 / 力量测试的填空解析、防重复、缺项一次问完、写入与换档快照同步、更正字段、派生与面板数据。
// 数值与强度映射读 config/exercise.json 与 config/calc.json；所有数据只经本模块校验后 append 落库，原始记录从不改写。
// 换档快照「活动档来源」写「自动换档」，重放时不进非自动锚点，避免循环回喂；快照生效日 = 写入时刻的归属日期，历史账本不变。

const fs = require('fs');
const path = require('path');
const a = require('./args');
const q = require('./query');
const store = require('./store');
const timeLib = require('./time');
const { makeId } = timeLib;
const { DataError, ensureDataDir } = require('./datadir');
const { validateRecord } = require('./schema');
const targets = require('./targets');
const ledger = require('./ledger');
const paramsLib = require('./params');
const replyLib = require('./reply');
const exEnergy = require('./exercise_energy');
const exTest = require('./exercise_test');
const dayEnergy = require('./day_energy');

const DAILY_WALK_SENTENCE = '日常走动已经算在每日目标里了，专门安排的运动再记。';
const REMINDER_4W = '距上次力量测试满 4 周了，想测就说「做力量测试」。';
const Q_MINUTES = '练了多长时间？';
const Q_INTENSITY = '练的时候能轻松说话，还是要停下来喘口气才能说？';
const Q_RESIST = '做了哪些动作、几组？或者一共多长时间？';
const Q_DUP = '今天已经记过一次一样的，是同一次吗？';
const EX_FORMAT_HINT = '--记录 每行一条（可多个或换行分隔）：有氧|类型|分钟|强度（强度可空，说了体感照填）；抗阻|分钟可空|部位:动作:重量或自重:个数x组数（部位收 臀腿/胸背/手臂 或别名如 腿/胸/背/肩，多动作分号隔开，自重重量写 自重；只说部位可写 抗阻|分钟|部位）；辅助|类型|分钟；测试|项目|成绩（项目只收 坐立/弯举/握力，弯举第4格瓶数、握力第4格手别）。截图印着过去日期传 --发生时间 加 --时间来源 截图日期；上下班走路或家务加 --日常走动 true；手表千卡传 --手表千卡（只照录不算消耗）。缺项照 回复稿 一次问完，同日同类型同分钟确认后加 --确认重复 true。';

const EX_ADD_ALLOWED = ['记录', '日常走动', '时长来源', '手表千卡', '发生时间', '时间来源', '确认重复', '照片', '照片类别', '瓶数', '哪只手', '器械'];

function loadAll(dataDir) {
  return q.withStatus(q.loadData(dataDir).records);
}

function fileOf(dataDir, schema, type) {
  return path.join(dataDir, 'data', schema.记录[type].文件);
}

function makeRecord(schema, type, fields, body) {
  const recTime = fields.记录时间 || timeLib.nowIso();
  const rec = Object.assign({
    id: makeId(schema.记录[type].id前缀, recTime),
    类型: type,
    发生时间: fields.发生时间,
    记录时间: recTime,
    时间来源: fields.时间来源 === undefined ? null : fields.时间来源,
    状态: '有效',
    更正自: null,
    照片: fields.照片 || [],
    子项目: 'BLUEWEIGHT',
    schema: schema.版本
  }, body);
  const errs = validateRecord(schema, type, rec);
  if (errs.length) throw new DataError('schema_invalid', '记录不符合 schema.json，没有写入', { 类型: type, 错误: errs });
  return rec;
}

function fmtNum(n) {
  return String(Math.round(Number(n) * 100) / 100);
}

function dateCn(dateStr) {
  return Number(dateStr.slice(5, 7)) + ' 月 ' + Number(dateStr.slice(8, 10)) + ' 日';
}

function normPart(raw, cfg) {
  const s = String(raw || '').trim();
  if (!s) return null;
  for (const p of cfg.抗阻部位) {
    if (s === p) return p;
    const list = cfg.部位别名[p] || [];
    if (list.includes(s)) return p;
  }
  return null;
}

function defaultIntensityOf(typeCanon, cfg) {
  for (const lv of ['低', '中', '高']) {
    if ((cfg.默认强度表[lv] || []).includes(typeCanon)) return lv;
  }
  return null;
}

function userIntensityOf(raw, cfg) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (s === '低' || s === '中' || s === '高') return s;
  for (const lv of ['低', '中', '高']) {
    const words = cfg.用户强度词[lv] || [];
    if (words.includes(s)) return lv;
  }
  for (const lv of ['低', '中', '高']) {
    for (const w of cfg.用户强度词[lv] || []) {
      if (w.length >= 2 && s.includes(w)) return lv;
    }
  }
  return null;
}

// 解析一行填空表。返回 { kind: 'ex'|'test'|'skip', rec?, testExtra?, questions: [] }
function parseLine(raw, cfg, ctxInfo) {
  const line = String(raw || '').trim().replace(/｜/g, '|');
  const questions = [];
  if (!line) return { kind: 'skip', questions };
  const segs = line.split('|').map((s) => s.trim());
  const tag = segs[0];
  const dailySet = new Set(cfg.日常走动类型 || []);
  if (tag !== '测试' && dailySet.has(segs[1])) {
    return { kind: 'skip', questions, dailyWalk: true };
  }
  if (tag === '有氧' || tag === '辅助') {
    const rawType = segs[1] || '';
    const m = Number(segs[2]);
    const durOk = segs[2] !== '' && Number.isFinite(m) && m > 0;
    if (!rawType) { questions.push('练的是什么运动？'); }
    if (!durOk) questions.push(Q_MINUTES);
    let strength = null;
    let strengthSrc = null;
    const lvName = segs[3] || '';
    if (tag === '辅助') {
      strength = cfg.固定强度['辅助'];
      strengthSrc = '固定';
    } else if (rawType === '高强度间歇' || rawType.toLowerCase() === 'hiit' || cfg.类型别名[rawType] === '高强度间歇') {
      strength = cfg.固定强度['高强度间歇'];
      strengthSrc = '固定';
    } else if (lvName) {
      strength = userIntensityOf(lvName, cfg);
      if (strength) strengthSrc = '用户说';
      else questions.push(Q_INTENSITY);
    } else {
      const canon = cfg.类型别名[rawType] || rawType;
      strength = defaultIntensityOf(canon, cfg);
      if (strength) strengthSrc = '默认表';
      else questions.push(Q_INTENSITY);
    }
    if (questions.length) return { kind: 'ex', questions };
    const durSrc = ctxInfo.时长来源 === '截图' ? '截图' : '用户说';
    return {
      kind: 'ex',
      questions,
      rec: {
        类: tag === '有氧' ? '有氧' : '辅助',
        类型原文: rawType,
        时长: m,
        时长来源: durSrc,
        强度: strength,
        强度来源: strengthSrc
      }
    };
  }
  if (tag === '抗阻') {
    const minRaw = segs[1] || '';
    const m = Number(minRaw);
    const durGiven = minRaw !== '' && Number.isFinite(m) && m > 0;
    const bodySeg = segs[2] || '';
    const actions = [];
    const partOnly = [];
    let badAction = false;
    if (bodySeg) {
      for (const piece of bodySeg.split(/[;；]/).map((x) => x.trim()).filter(Boolean)) {
        if (piece.includes(':') || piece.includes('：')) {
          const cols = piece.split(/[:：]/).map((x) => x.trim());
          const part = normPart(cols[0], cfg);
          const move = cols[1] || '';
          const wRaw = cols[2] || '';
          const repsRaw = (cols[3] || '').split(/[xX×]/).map((x) => Number(x.trim()));
          const reps = repsRaw[0];
          const sets = repsRaw[1];
          if (!part || !move || !(reps > 0) || !(sets > 0) || repsRaw.length < 2) { badAction = true; continue; }
          let weight = null;
          let isBw = false;
          if (wRaw === '自重') isBw = true;
          else if (wRaw !== '' && Number.isFinite(Number(wRaw)) && Number(wRaw) > 0) weight = Number(wRaw);
          else { badAction = true; continue; }
          actions.push({ 部位: part, 动作: move, 重量: weight, 自重: isBw, 个数: reps, 组数: sets });
        } else {
          const p = normPart(piece, cfg);
          if (p) partOnly.push(p);
          else badAction = true;
        }
      }
    }
    const parts = [];
    for (const a of actions) if (!parts.includes(a.部位)) parts.push(a.部位);
    for (const p of partOnly) if (!parts.includes(p)) parts.push(p);
    if (badAction || !parts.length) questions.push(Q_RESIST);
    let dur = durGiven ? m : 0;
    let durSrc = ctxInfo.时长来源 === '截图' ? '截图' : '用户说';
    if (!durGiven) {
      if (actions.length) {
        const setsTotal = actions.reduce((acc, a) => acc + a.组数, 0);
        dur = Math.round(setsTotal * cfg.每组分钟数.值 * 100) / 100;
        durSrc = '推算';
      } else {
        questions.push(Q_RESIST);
      }
    }
    if (questions.length) return { kind: 'ex', questions: [...new Set(questions)] };
    return {
      kind: 'ex',
      questions: [],
      rec: {
        类: '抗阻',
        类型原文: parts.join('、'),
        时长: dur,
        时长来源: durSrc,
        强度: cfg.固定强度['抗阻'],
        强度来源: '固定',
        部位列表: parts,
        ...(actions.length ? { 动作列表: actions } : {})
      }
    };
  }
  if (tag === '测试') {
    const item = segs[1] || '';
    const val = Number(segs[2]);
    if (!['坐立', '弯举', '握力'].includes(item)) {
      throw new DataError('invalid_arg', '--记录 测试 的项目只收：坐立 / 弯举 / 握力，现在是：' + item, { 参数: '记录', 行: line });
    }
    if (!(val > 0)) questions.push('这项测试的成绩是多少？');
    const extra = {};
    if (item === '弯举' && segs[3]) extra.瓶数 = Number(segs[3]);
    if (item === '握力' && segs[3]) extra.哪只手 = segs[3];
    if (ctxInfo.器械) extra.器械 = ctxInfo.器械;
    if (ctxInfo.瓶数 !== undefined) extra.瓶数 = ctxInfo.瓶数;
    if (ctxInfo.哪只手) extra.哪只手 = ctxInfo.哪只手;
    return { kind: 'test', questions, testItem: item, score: val, testExtra: extra };
  }
  throw new DataError('invalid_arg', '--记录 每行开头只收：有氧 / 抗阻 / 辅助 / 测试，现在是：' + line, { 参数: '记录', 行: line, 格式: EX_FORMAT_HINT, 怎么改: '按 详情.格式 改写 --记录 后重调' });
}

function inputLines(opts) {
  const out = [];
  for (const raw of a.many(opts, '记录')) {
    for (const line of String(raw).split(/\r?\n/)) {
      if (line.trim()) out.push(line.trim());
    }
  }
  return out;
}

function eventTimeOf(opts, now) {
  if (a.has(opts, '发生时间')) {
    const occ = a.parseDtArg(a.one(opts, '发生时间'), '--发生时间');
    const src = a.one(opts, '时间来源') || '用户说明';
    return { 发生时间: occ, 时间来源: src };
  }
  return { 发生时间: now, 时间来源: '推定' };
}

// 追加档案快照（步换档 / 暂停）：复制上一档档案专有字段，直接写 overrides，不重跑 lockActivityCoefficient 的系数覆盖。
function appendProfileSnapshot(ctx, prev, overrides, now) {
  const body = {};
  for (const k of Object.keys(ctx.schema.记录.档案.专有字段)) {
    if (prev[k] !== undefined && k !== '变更说明' && k !== '触发' && k !== '体重来源') {
      body[k] = prev[k] && typeof prev[k] === 'object' ? JSON.parse(JSON.stringify(prev[k])) : prev[k];
    }
  }
  Object.assign(body, overrides);
  const rec = makeRecord(ctx.schema, '档案', { 发生时间: now, 记录时间: now, 时间来源: null, 照片: [] }, body);
  store.append(fileOf(ctx.dataDir, ctx.schema, '档案'), [rec]);
  return rec;
}

function stepOfProfile(p) {
  if (!p) return 0;
  if (typeof p.换档步 === 'number') return p.换档步;
  return p.活动档 === '有规律运动' ? 4 : 0;
}

function bandOfSlot(slot) {
  return slot && slot.可用 ? (slot.所选 || (slot.档位 && slot.档位['体重维持']) || null) : null;
}

function stepShiftSentence(curProfile, calc, exCfg, fromStep, toStep) {
  try {
    const o = bandOfSlot(exEnergy.stepEnergy(curProfile, calc, fromStep, exCfg).slot);
    const n = bandOfSlot(exEnergy.stepEnergy(curProfile, calc, toStep, exCfg).slot);
    if (!o || !n) return null;
    const r10 = (x) => Math.round(x / 10) * 10;
    const head = toStep > fromStep
      ? '你最近每周都动满了 150 分钟，从今天起每日能量从约 '
      : '最近的运动记录不满 150 分钟，从今天起每日能量从约 ';
    return head + r10(o.下沿) + '～' + r10(o.上沿) + ' 千卡调到约 ' + r10(n.下沿) + '～' + r10(n.上沿) + ' 千卡。不想改就说「活动档先不变」。';
  } catch (e) {
    return null;
  }
}

// 重放并与当前档案步对齐：不一致且未暂停时追加自动换档快照（只对今天起生效，历史账本不动）。
function syncStepSnapshots(ctx, allOpt) {
  const allNow = allOpt || loadAll(ctx.dataDir);
  const cur = q.currentProfile(allNow);
  const calc = targets.loadCalc(ctx.skillDir);
  const exCfg = exEnergy.loadExerciseCfg(ctx.skillDir);
  const exRecs = q.effective(allNow, '运动');
  const replay = exEnergy.replayRecords(exRecs, allNow, calc, exCfg);
  const finalStep = replay.finalStep;
  if (!cur) return { step: finalStep, prevStep: finalStep, changed: false, sentence: null };
  const curStep = stepOfProfile(cur);
  if (cur.自动换档暂停 === true || finalStep === curStep) {
    return { step: finalStep, prevStep: curStep, changed: false, sentence: null, profile: cur };
  }
  const now = timeLib.nowIso();
  const c24 = calc.活动系数['没有规律运动'];
  const c28 = calc.活动系数['有规律运动'];
  const coeff = finalStep === 0 ? c24 : finalStep === exCfg.换档.步数上限 ? c28 : c24;
  const sentence = stepShiftSentence(cur, calc, exCfg, curStep, finalStep);
  const rec = appendProfileSnapshot(ctx, cur, {
    换档步: finalStep,
    活动系数: coeff,
    活动档: finalStep > 0 ? '有规律运动' : '没有规律运动',
    活动档来源: '自动换档',
    自动换档暂停: false,
    触发: finalStep > curStep ? '活动换档' : '活动退档',
    换档依据周: exEnergy.mondayOf(timeLib.belongDate(now)),
    变更说明: '运动记录累计换档到第 ' + finalStep + ' 步'
  }, now);
  return { step: finalStep, prevStep: curStep, changed: true, sentence, profile: rec };
}

function resistanceSegments(rec) {
  const actions = Array.isArray(rec.动作列表) ? rec.动作列表 : [];
  return actions.map((a0) => {
    const numPart = a0.自重 ? '自重' : fmtNum(a0.重量) + ' 公斤';
    return a0.动作 + ' ' + numPart + ' ' + fmtNum(a0.个数) + ' 个 ' + fmtNum(a0.组数) + ' 组';
  });
}

function exerciseSummaryCore(rec, dayStr, cfg) {
  const d = dayStr || '';
  if (rec.类 === '抗阻') {
    const parts = (rec.部位列表 || []).join('、');
    const segs = resistanceSegments(rec);
    if (segs.length) {
      let vol = 0;
      let hasNonBw = false;
      let bwTotal = 0;
      for (const a0 of rec.动作列表) {
        if (a0.自重) bwTotal += a0.个数 * a0.组数;
        else { vol += a0.重量 * a0.个数 * a0.组数; hasNonBw = true; }
      }
      const capText = hasNonBw ? '容量 ' + fmtNum(Math.round(vol * 100) / 100) + ' 公斤' : '自重共 ' + fmtNum(bwTotal) + ' 个';
      return parts + '，' + segs.join('；') + '，' + capText + '，约 ' + fmtNum(rec.时长) + ' 分钟';
    }
    return parts + '，约 ' + fmtNum(rec.时长) + ' 分钟';
  }
  return rec.类型原文 + ' ' + fmtNum(rec.时长) + ' 分钟，' + (cfg.强度显示名[rec.强度] || rec.强度) + '，记在 ' + dateCn(dayStr);
}

function resistanceCompareSentence(rec, prevMap) {
  const actions = Array.isArray(rec.动作列表) ? rec.动作列表 : [];
  if (!actions.length || !prevMap) return '';
  const phrases = actions.map((a0) => {
    const prev = prevMap[a0.部位 + '|' + a0.动作];
    const curVal = a0.自重 ? a0.个数 * a0.组数 : a0.重量 * a0.个数 * a0.组数;
    if (!prev) return a0.动作 + '第一次记';
    if (prev.自重 !== a0.自重) return a0.动作 + '换了自重与负重记法，这次作新起点';
    const prevVal = a0.自重 ? prev.次数合计 : prev.容量;
    if (curVal > prevVal) return a0.动作 + '比上次多';
    if (curVal < prevVal) return a0.动作 + '比上次少';
    return a0.动作 + '与上次持平';
  });
  return phrases.join('；') + '。';
}

function energyTailY(dayLedger, K) {
  const slot = dayLedger && dayLedger.能量槽;
  const intake = dayLedger && dayLedger.含产品摄入 && dayLedger.含产品摄入.全天;
  if (!slot || !slot.可用 || !slot.所选 || !intake || typeof intake.能量 !== 'number') {
    return '今天多消耗' + replyLib.roundForDisplay(K, '千卡') + '。';
  }
  const y = slot.所选.上沿 - intake.能量;
  if (y < 0) return '今天已超出每日能量线约 ' + Math.round(-y / 10) * 10 + ' 千卡。';
  return '今天多消耗' + replyLib.roundForDisplay(K, '千卡') + '，还能吃' + replyLib.roundForDisplay(y, '千卡');
}

function actionCapacityMap(exRecs, excludeIds) {
  const sorted = exRecs.filter((r) => !excludeIds || !excludeIds.has(r.id)).slice().sort(bySeq);
  const map = {};
  for (const r of sorted) {
    for (const a0 of r.动作列表 || []) {
      map[a0.部位 + '|' + a0.动作] = {
        容量: a0.自重 ? 0 : Math.round(a0.重量 * a0.个数 * a0.组数 * 100) / 100,
        次数合计: a0.个数 * a0.组数,
        自重: a0.自重 === true
      };
    }
  }
  return map;
}

function bySeq(a, b) {
  const ta = a.记录时间 || '';
  const tb = b.记录时间 || '';
  if (ta !== tb) return ta < tb ? -1 : 1;
  const la = a._line === undefined ? 0 : a._line;
  const lb = b._line === undefined ? 0 : b._line;
  if (la !== lb) return la - lb;
  return String(a.id).localeCompare(String(b.id));
}

// 单条运动回复（不含辅助固定句）：按增重 > 已含规律运动 > 标准模板优先级拼接。
function buildOneExerciseReply(rec, allFinal, dayLedger, replay, calc, exCfg, opts) {
  const o = opts || {};
  if (rec.类 === '辅助') return '记下了：' + rec.类型原文 + ' ' + fmtNum(rec.时长) + ' 分钟，按低强度算。';
  const dayStr = q.belongDay(rec);
  const K = (dayLedger && typeof dayLedger.运动额外消耗 === 'number') ? dayLedger.运动额外消耗 : 0;
  const prof = q.profileOn(allFinal, dayStr);
  const goalKind = dayLedger && dayLedger.能量槽 ? require('./panel').goalKindOf(dayLedger.能量槽) : '减重';
  const prevMap = actionCapacityMap(q.effective(allFinal, '运动'), new Set([rec.id]));
  let core = exerciseSummaryCore(rec, dayStr, exCfg);
  if (o.corrected) core = '已更正为：' + core;
  const prefix = '记下了：';
  if (goalKind === '增重') {
    return prefix + core + '。今天多消耗' + replyLib.roundForDisplay(K, '千卡') + '，可以相应多吃一点。';
  }
  const declared = (prof && (prof.活动档 === '有规律运动' || stepOfProfile(prof) >= 1)) || false;
  if (declared && !o.corrected) {
    const monday = exEnergy.mondayOf(dayStr);
    const sunday = timeLib.addDays(monday, 6);
    let T = 0;
    for (const r of q.effective(allFinal, '运动')) {
      const d = q.belongDay(r);
      if (d < monday || d > sunday) continue;
      T += Number(r.时长 || 0) * exEnergy.eqOf(exEnergy.levelOfRecord(r), exCfg);
    }
    T = Math.round(T);
    const target = exCfg.周目标分钟.值;
    if (T <= target) {
      return prefix + core + '。这周已经动了 ' + T + ' 分钟。每日目标里已经算进了规律运动，超过 ' + target + ' 分钟的部分会另外加。';
    }
    const slot = dayLedger && dayLedger.能量槽;
    const intake = dayLedger && dayLedger.含产品摄入 && dayLedger.含产品摄入.全天;
    const y = slot && slot.所选 && intake && typeof intake.能量 === 'number' ? slot.所选.上沿 - intake.能量 : null;
    const kPart = '这周已经动了 ' + T + ' 分钟，超过 ' + target + ' 分钟的部分另外加' + replyLib.roundForDisplay(K, '千卡');
    const yPart = y !== null && y >= 0 ? '，今天还能吃' + replyLib.roundForDisplay(y, '千卡') + '。' : '。';
    return prefix + core + '。' + kPart + yPart;
  }
  const cmpSentence = rec.类 === '抗阻' ? resistanceCompareSentence(rec, prevMap) : '';
  if (rec.类 === '抗阻') {
    const slot = dayLedger && dayLedger.能量槽;
    const intake = dayLedger && dayLedger.含产品摄入 && dayLedger.含产品摄入.全天;
    const y = slot && slot.所选 && intake && typeof intake.能量 === 'number' ? slot.所选.上沿 - intake.能量 : null;
    const kText = '今天多消耗' + replyLib.roundForDisplay(K, '千卡');
    const tail = y !== null && y >= 0 ? kText + '，还能吃' + replyLib.roundForDisplay(y, '千卡') + '。' : kText + '。';
    return prefix + core + '。' + cmpSentence + tail;
  }
  return prefix + core + '。' + energyTailY(dayLedger, K) + '。不对可以改。';
}

function exerciseAdd(ctx, opts) {
  a.checkAllowed(opts, EX_ADD_ALLOWED);
  const info = ensureDataDir(ctx.dataDir);
  const dataDir = info.dir;
  const exCfg = exEnergy.loadExerciseCfg(ctx.skillDir);
  const calc = targets.loadCalc(ctx.skillDir);
  const all0 = loadAll(dataDir);
  const profile = q.currentProfile(all0) || {};

  const rawLines = inputLines(opts);
  if (!rawLines.length) throw new DataError('missing_arg', '至少传一条 --记录（如 有氧|快走|40|）', { 参数: '记录', 格式: EX_FORMAT_HINT, 怎么改: '按 详情.格式 拼 --记录 后重调' });

  if (a.flagBool(opts, '日常走动', false)) {
    return { 已写入: 0, 写入: [], 回复稿: [DAILY_WALK_SENTENCE] };
  }

  const ctxInfo = {
    时长来源: a.one(opts, '时长来源'),
    器械: a.one(opts, '器械'),
    瓶数: a.has(opts, '瓶数') ? Number(a.one(opts, '瓶数')) : undefined,
    哪只手: a.one(opts, '哪只手')
  };
  const parsed = rawLines.map((l) => parseLine(l, exCfg, ctxInfo));
  const need = [];
  const addNeed = (qStr) => { if (qStr && !need.includes(qStr)) need.push(qStr); };
  const kept = [];
  let sawDailyWalkSkip = false;
  for (const p of parsed) {
    if (p.dailyWalk) { sawDailyWalkSkip = true; continue; }
    for (const qn of p.questions || []) addNeed(qn);
    if (p.kind !== 'skip') kept.push(p);
  }
  if (need.length) return { 已写入: 0, 写入: [], 需要补充: need, 回复稿: need, 参数格式: EX_FORMAT_HINT };
  if (!kept.length) {
    return { 已写入: 0, 写入: [], 回复稿: [sawDailyWalkSkip ? DAILY_WALK_SENTENCE : '没有可写入的运动内容。'] };
  }

  const now = timeLib.nowIso();
  const tEvent = eventTimeOf(opts, now);
  const watchRaw = a.has(opts, '手表千卡') ? a.parseNum(a.one(opts, '手表千卡'), '--手表千卡') : null;
  const photoOpts = a.many(opts, '照片');
  let photoRels = [];
  let plans = [];
  if (photoOpts.length) {
    const writeLib = require('./write');
    const cat = a.has(opts, '照片类别') ? a.one(opts, '照片类别') : '其他卡';
    const allowedCats = (ctx.schema.枚举 && ctx.schema.枚举.照片类别) || [];
    if (!allowedCats.includes(cat)) {
      throw new DataError('invalid_arg', '--照片类别 只能是：' + allowedCats.join(' / '), { 参数: '照片类别' });
    }
    plans = writeLib.planPhotos(dataDir, photoOpts, tEvent.发生时间, cat, true);
  }

  const candidates = [];
  for (const p of kept) {
    if (p.kind === 'ex') {
      const body = Object.assign({}, p.rec);
      if (watchRaw !== null && kept.length === 1) body.手表千卡 = watchRaw;
      candidates.push({ type: '运动', body });
    } else {
      const eq = exTest.equipmentOf(p.testItem, p.testExtra, exCfg, profile);
      candidates.push({
        type: '力量测试',
        body: {
          测试项: p.testItem,
          成绩: p.score,
          单位: exCfg.力量测试[p.testItem].单位,
          器械: eq.器械,
          器械键: eq.器械键
        }
      });
    }
  }

  if (!a.flagBool(opts, '确认重复', false)) {
    const exExisting = q.effective(all0, '运动');
    const seenBatch = [];
    let dupFound = false;
    const d = q.belongDay({ 类型: '运动', 发生时间: tEvent.发生时间 });
    const sameEx = (r, body) => String(r.类型原文 || '').replace(/\s+/g, '') === String(body.类型原文 || '').replace(/\s+/g, '')
      && Number(r.时长) === Number(body.时长);
    for (const c of candidates) {
      if (c.type !== '运动') continue;
      const hit = exExisting.some((r) => q.belongDay(r) === d && sameEx(r, c.body)) || seenBatch.some((b) => sameEx(b, c.body));
      if (hit) { dupFound = true; break; }
      seenBatch.push(c.body);
    }
    if (dupFound) return { 已写入: 0, 写入: [], 需要补充: [Q_DUP], 回复稿: [Q_DUP] };
  }

  // 先把全部候选记录构造并过 schema 校验，再复制照片，避免校验失败留下无记录引用的照片
  const photoRelsFinal = plans.map((pl) => pl.相对路径);
  const toWrite = [];
  for (const c of candidates) {
    const rec = makeRecord(ctx.schema, c.type, { 发生时间: tEvent.发生时间, 记录时间: now, 时间来源: tEvent.时间来源, 照片: photoRelsFinal }, c.body);
    toWrite.push(rec);
  }
  void photoRels;
  if (plans.length) require('./write').commitPhotos(plans);
  try {
    store.append(fileOf(dataDir, ctx.schema, '运动'), toWrite);
  } catch (e) {
    for (const pl of plans) { try { fs.unlinkSync(pl.dest); } catch (_) { /* 回滚尽力清理 */ } }
    throw e;
  }

  const allAfter = loadAll(dataDir);
  const stepSync = syncStepSnapshots(ctx, allAfter);
  const allFinal = loadAll(dataDir);
  const exRecsFinal = q.effective(allFinal, '运动');
  const replay = exEnergy.replayRecords(exRecsFinal, allFinal, calc, exCfg);
  void replay;

  const replyArr = [];
  const dayCache = {};
  const dayLedgerFor = (dateStr) => {
    if (!dayCache[dateStr]) dayCache[dateStr] = ledger.buildDay(allFinal, dateStr, paramsLib.loadParams(ctx.skillDir));
    return dayCache[dateStr];
  };
  let testCount = 0;
  let nonTestCount = 0;
  for (const rec of toWrite) {
    if (rec.类型 === '力量测试') { testCount += 1; continue; }
    nonTestCount += 1;
    const d = q.belongDay(rec);
    replyArr.push(buildOneExerciseReply(rec, allFinal, dayLedgerFor(d), null, calc, exCfg));
  }
  if (testCount) {
    const cmp = exTest.compareAll(q.effective(allFinal, '力量测试'), exCfg);
    const items = toWrite.filter((r) => r.类型 === '力量测试').map((r) => cmp.byId[r.id]).filter(Boolean);
    const s = exTest.formatTestReply(items, exCfg);
    if (s) replyArr.push(s);
  }

  if (stepSync.sentence) replyArr.unshift(stepSync.sentence);
  if (sawDailyWalkSkip && replyArr.length) replyArr.push(DAILY_WALK_SENTENCE);

  if (nonTestCount > 0) {
    const today = timeLib.belongDate(now);
    const tests = q.effective(allFinal, '力量测试').slice().sort((x, y) => (q.belongDay(x) < q.belongDay(y) ? -1 : 1));
    const lastTest = tests.length ? tests[tests.length - 1] : null;
    if (lastTest) {
      const dTest = q.belongDay(lastTest);
      const threshold = timeLib.addDays(dTest, exCfg.测试间隔天数.值);
      const writtenIds = new Set(toWrite.map((r) => r.id));
      const prevEx = q.effective(allFinal, '运动').filter((r) => !writtenIds.has(r.id)).map((r) => q.belongDay(r)).sort();
      const lastPrevExDay = prevEx.length ? prevEx[prevEx.length - 1] : null;
      if (today >= threshold && (lastPrevExDay === null || lastPrevExDay < threshold)) {
        replyArr.push(REMINDER_4W);
      }
    }
  }

  return { 已写入: toWrite.length, 写入: toWrite, 换档步: stepSync.step, 回复稿: replyArr };
}

function exerciseGuide(ctx, opts) {
  a.checkAllowed(opts, ['测试项']);
  const exCfg = exEnergy.loadExerciseCfg(ctx.skillDir);
  const all = fs.existsSync(ctx.dataDir) ? loadAll(ctx.dataDir) : [];
  const testRecs = q.effective(all, '力量测试');
  let items = ['坐立', '弯举'];
  if (a.has(opts, '测试项')) {
    items = a.many(opts, '测试项').flatMap((s) => String(s).split(/[,，、]/)).map((s) => s.trim()).filter(Boolean);
    for (const it of items) {
      if (!['坐立', '弯举', '握力'].includes(it)) throw new DataError('invalid_arg', '--测试项 只收：坐立 / 弯举 / 握力，现在是：' + it, { 参数: '测试项' });
    }
    if (!items.length) items = ['坐立', '弯举'];
  }
  return { 回复稿: exTest.formatGuide(testRecs, exCfg, { items }) };
}

function exerciseHold(ctx, opts) {
  a.checkAllowed(opts, []);
  const allNow = loadAll(ctx.dataDir);
  const cur = q.currentProfile(allNow);
  if (!cur) throw new DataError('missing_profile', '还没有档案，先建档再设活动档先不变。');
  const calc = targets.loadCalc(ctx.skillDir);
  const curStep = stepOfProfile(cur);
  const c24 = calc.活动系数['没有规律运动'];
  const c28 = calc.活动系数['有规律运动'];
  const coeff = curStep === 4 ? c28 : c24;
  const now = timeLib.nowIso();
  appendProfileSnapshot(ctx, cur, {
    换档步: curStep,
    活动系数: coeff,
    活动档: curStep > 0 ? '有规律运动' : '没有规律运动',
    活动档来源: '用户自选',
    自动换档暂停: true,
    触发: '用户要求',
    变更说明: '活动档先不变'
  }, now);
  return { 换档步: curStep, 回复稿: ['好，活动档先保持不变，以后想调整再跟我说。'] };
}

// correct 扩展：运动记录字段（--记录 单行重解析会清掉旧的部位/动作残留再赋新值）
function correctExerciseFields(old, rec, opts) {
  const patch = {};
  const exCfg = exEnergy.loadExerciseCfg(ctxSkillDirFromRec(rec));
  if (a.has(opts, '记录')) {
    const raw = a.one(opts, '记录');
    const lines = String(raw).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (lines.length !== 1) throw new DataError('invalid_arg', '更正一条运动记录时 --记录 只传一行', { 参数: '记录' });
    const p = parseLine(lines[0], exCfg, {});
    if (p.kind !== 'ex' || p.questions.length) {
      throw new DataError('invalid_arg', '更正运动记录的 --记录 不完整：' + p.questions.join(' '), { 缺项: p.questions });
    }
    for (const k of ['类', '类型原文', '时长', '时长来源', '强度', '强度来源', '部位列表', '动作列表']) {
      patch[k] = p.rec[k] === undefined ? undefined : p.rec[k];
    }
  }
  if (a.has(opts, '时长')) patch.时长 = a.parseNum(a.one(opts, '时长'), '--时长');
  if (patch.时长 !== undefined && !(patch.时长 > 0)) throw new DataError('invalid_arg', '时长必须大于 0', { 字段: '时长' });
  if (a.has(opts, '强度')) {
    patch.强度 = a.one(opts, '强度');
    if (!a.has(opts, '强度来源')) patch.强度来源 = '用户说';
  }
  if (a.has(opts, '类型原文')) patch.类型原文 = a.one(opts, '类型原文');
  if (a.has(opts, '手表千卡')) patch.手表千卡 = a.parseNum(a.one(opts, '手表千卡'), '--手表千卡');
  if (a.has(opts, '时长来源')) patch.时长来源 = a.one(opts, '时长来源');
  if (a.has(opts, '强度来源')) patch.强度来源 = a.one(opts, '强度来源');
  void old;
  return patch;
}

function ctxSkillDirFromRec() {
  return path.resolve(__dirname, '../..');
}

function correctTestFields(old, rec, opts, profile) {
  const patch = {};
  const exCfg = exEnergy.loadExerciseCfg(ctxSkillDirFromRec());
  let item = old.测试项;
  if (a.has(opts, '记录')) {
    const p = parseLine(a.one(opts, '记录'), exCfg, {});
    if (p.kind !== 'test' || p.questions.length) throw new DataError('invalid_arg', '--记录 测试 格式应为 测试|项目|成绩（弯举第4格瓶数、握力第4格手别）', { 参数: '记录' });
    item = p.testItem;
    patch.测试项 = item;
    patch.成绩 = p.score;
    const exTra = p.testExtra || {};
    const hasEquipInput = item !== old.测试项 || exTra.瓶数 !== undefined || exTra.哪只手 !== undefined || exTra.器械 !== undefined;
    if (hasEquipInput) {
      const eq = exTest.equipmentOf(item, exTra, exCfg, profile || {});
      patch.器械 = eq.器械;
      patch.器械键 = eq.器械键;
    }
  } else {
    if (a.has(opts, '瓶数')) {
      const b = a.parseNum(a.one(opts, '瓶数'), '--瓶数');
      const m = /×(\d+)/.exec(old.器械 || '');
      const prevB = m ? Number(m[1]) : undefined;
      const eq = exTest.equipmentOf(item, { 瓶数: b || prevB }, exCfg, profile || {});
      patch.器械 = eq.器械;
      patch.器械键 = eq.器械键;
    }
    if (a.has(opts, '哪只手')) {
      const hand = a.one(opts, '哪只手');
      const base = String(old.器械 || exCfg.力量测试[item].默认器械).split('·')[0];
      patch.器械 = base + '·' + hand;
      patch.器械键 = base + '|' + hand;
    }
  }
  if (a.has(opts, '成绩')) patch.成绩 = a.parseNum(a.one(opts, '成绩'), '--成绩');
  if (patch.成绩 !== undefined && !(patch.成绩 > 0)) throw new DataError('invalid_arg', '成绩必须大于 0', { 字段: '成绩' });
  if (a.has(opts, '器械')) {
    patch.器械 = a.one(opts, '器械');
    if (!patch.器械键) patch.器械键 = patch.器械;
  }
  patch.单位 = exCfg.力量测试[item].单位;
  void rec;
  return patch;
}

// 更正或撤销运动 / 力量测试之后：重放对齐换档步快照并给出该记录的回复稿（由 bw.js 写后钩子调用）。
function afterCorrect(ctx, data) {
  syncStepSnapshots(ctx, loadAll(ctx.dataDir));
  const allAfterSync = loadAll(ctx.dataDir);
  const exCfg = exEnergy.loadExerciseCfg(ctx.skillDir);
  if (data.撤销的类型) {
    data.回复稿 = [data.撤销的类型 === '运动'
      ? '已撤销这条运动记录，当天能量已按剩余记录重新算好。'
      : '已撤销这条力量测试记录。'];
    return data;
  }
  const rec = data.记录;
  if (rec && rec.类型 === '力量测试') {
    const cmp = exTest.compareAll(q.effective(allAfterSync, '力量测试'), exCfg);
    const s = exTest.formatTestReply([cmp.byId[rec.id]].filter(Boolean), exCfg);
    data.回复稿 = s ? [s] : ['已更正这条力量测试记录。'];
  } else if (rec && rec.类型 === '运动') {
    const allEx = q.effective(allAfterSync, '运动');
    if (allEx.some((r) => r.id === rec.id)) {
      const dayLedger = ledger.buildDay(allAfterSync, q.belongDay(rec), paramsLib.loadParams(ctx.skillDir));
      data.回复稿 = [buildOneExerciseReply(rec, allAfterSync, dayLedger, null, null, exCfg, { corrected: true })];
    } else {
      data.回复稿 = ['这条运动记录已不在有效记录里。'];
    }
  }
  return data;
}

// 派生/运动.json：只从 data/ 算、不含系统时钟（本周锚在数据截止时间 asOf 所在自然周）。
function buildExerciseDerived(all, calc, exCfg) {
  const exRecs = q.effective(all, '运动').slice().sort(bySeq);
  const testRecs = q.effective(all, '力量测试');
  const replay = exEnergy.replayRecords(exRecs, all, calc, exCfg);
  const asOf = q.asOf(all);
  const anchorDate = asOf ? timeLib.belongDate(asOf) : '1970-01-05';
  const monday = exEnergy.mondayOf(anchorDate);
  const sunday = timeLib.addDays(monday, 6);
  const weekMin = exCfg.周目标分钟.值;
  const coefs = exCfg.次数系数.值;

  const weeks = new Map();
  const ensureWeek = (m) => {
    if (!weeks.has(m)) {
      weeks.set(m, {
        周一: m, 有氧分钟: 0, 抗阻分钟: 0, 辅助分钟: 0, 计入150分钟: 0,
        aerobicDays: new Set(), resistDays: new Set(), sessionDays: new Set(),
        部位容量: { 臀腿: 0, 胸背: 0, 手臂: 0 }, 自重个数: { 臀腿: 0, 胸背: 0, 手臂: 0 }
      });
    }
    return weeks.get(m);
  };
  for (const r of exRecs) {
    const m = exEnergy.mondayOf(q.belongDay(r));
    const w = ensureWeek(m);
    const lv = exEnergy.levelOfRecord(r);
    const eq = exEnergy.eqOf(lv, exCfg);
    const min = Number(r.时长 || 0);
    if (r.类 === '抗阻') w.抗阻分钟 += min;
    else if (r.类 === '辅助') w.辅助分钟 += min;
    else w.有氧分钟 += min;
    w.计入150分钟 += min * eq;
    if (r.类 === '有氧') w.aerobicDays.add(q.belongDay(r));
    if (r.类 === '抗阻') w.resistDays.add(q.belongDay(r));
    if (eq > 0) w.sessionDays.add(q.belongDay(r));
    for (const a0 of r.动作列表 || []) {
      if (a0.自重) w.自重个数[a0.部位] = (w.自重个数[a0.部位] || 0) + a0.个数 * a0.组数;
      else w.部位容量[a0.部位] = (w.部位容量[a0.部位] || 0) + a0.重量 * a0.个数 * a0.组数;
    }
  }

  const serializeWeek = (w) => ({
    有氧分钟: Math.round(w.有氧分钟 * 100) / 100,
    抗阻分钟: Math.round(w.抗阻分钟 * 100) / 100,
    辅助分钟: Math.round(w.辅助分钟 * 100) / 100,
    总分钟: Math.round((w.有氧分钟 + w.抗阻分钟 + w.辅助分钟) * 100) / 100,
    计入150分钟: Math.round(w.计入150分钟 * 100) / 100,
    有氧天数: w.aerobicDays.size,
    抗阻天数: w.resistDays.size,
    本周第几次: w.sessionDays.size,
    部位容量: w.部位容量,
    自重个数: w.自重个数
  });

  const 周 = {};
  for (const m of [...weeks.keys()].sort()) {
    const s = serializeWeek(weeks.get(m));
    周[m] = {
      有氧天数: s.有氧天数,
      抗阻天数: s.抗阻天数,
      计入150分钟: s.计入150分钟,
      部位容量: s.部位容量,
      自重个数: s.自重个数,
      本周满150: s.计入150分钟 >= weekMin
    };
  }

  const curW = weeks.get(monday) || null;
  const curStats = curW ? serializeWeek(curW) : {
    有氧分钟: 0, 抗阻分钟: 0, 辅助分钟: 0, 总分钟: 0, 计入150分钟: 0, 有氧天数: 0, 抗阻天数: 0,
    本周第几次: 0, 部位容量: { 臀腿: 0, 胸背: 0, 手臂: 0 }, 自重个数: { 臀腿: 0, 胸背: 0, 手臂: 0 }
  };
  // 连续满 150 周数（含本周，若本周未满从上周往回数）
  let streakFull = 0;
  const sortedMs = [...weeks.keys()].sort();
  const startIdx = sortedMs.indexOf(monday);
  const scanIdx = startIdx >= 0 && weeks.get(monday).计入150分钟 >= weekMin ? startIdx : startIdx - 1;
  for (let i = scanIdx; i >= 0; i--) {
    if (weeks.get(sortedMs[i]).计入150分钟 >= weekMin) streakFull += 1;
    else break;
  }

  const 动作上次容量 = actionCapacityMap(exRecs, null);
  // 补全 动作上次容量 的日期与 id
  for (const r of exRecs) {
    for (const a0 of r.动作列表 || []) {
      const k = a0.部位 + '|' + a0.动作;
      if (动作上次容量[k]) Object.assign(动作上次容量[k], { 日期: q.belongDay(r), id: r.id });
    }
  }

  const cmp = exTest.compareAll(testRecs, exCfg);
  const 力量测试 = {};
  for (const item of exTest.ITEM_ORDER) {
    const last = cmp.lastOf[item];
    力量测试[item] = {
      序列: cmp.sequences[item].map((s) => ({
        id: s.id, 成绩: s.成绩, 单位: s.单位, 方向: s.方向, 差值: s.差值, 日期: s.归属日期, 器械: s.器械
      })),
      最近方向: last ? last.方向 : null,
      最近日期: last ? last.归属日期 : null,
      下次测试日期: last ? timeLib.addDays(last.归属日期, exCfg.测试间隔天数.值) : null
    };
  }

  const weekFact = (m) => {
    const f = exEnergy.knowledgeFactsForWeek(m, all);
    const acc = weeks.get(m) ? weeks.get(m).计入150分钟 : 0;
    return { 周一: m, 有氧天数: f.有氧天数, 抗阻天数: f.抗阻天数, 有没有满150分钟: acc >= weekMin };
  };
  const 每周 = {};
  for (const m of sortedMs) 每周[m] = weekFact(m);
  const 每项测试方向和日期 = {};
  for (const item of exTest.ITEM_ORDER) {
    const last = cmp.lastOf[item];
    每项测试方向和日期[item] = last ? { 方向: last.方向, 日期: last.归属日期 } : null;
  }
  const firstEx = exRecs.length ? { id: exRecs[0].id, 日期: q.belongDay(exRecs[0]) } : null;

  const curProf = q.profileOn(all, anchorDate);
  return {
    按天: replay.按天,
    本周: Object.assign({
      周一: monday,
      周日: sunday,
      计入150分钟: curStats.计入150分钟,
      有氧分钟: curStats.有氧分钟,
      抗阻分钟: curStats.抗阻分钟,
      辅助分钟: curStats.辅助分钟,
      本周第几次: curStats.本周第几次,
      下一次次数系数: coefs[Math.min(curStats.本周第几次, coefs.length - 1)],
      连续满150周数: streakFull,
      本周满150: curStats.计入150分钟 >= weekMin,
      换档步: stepOfProfile(curProf),
      部位容量: curStats.部位容量,
      自重个数: curStats.自重个数
    }),
    周,
    动作上次容量,
    力量测试,
    运动记录总数: exRecs.length,
    第一条运动记录: firstEx,
    是不是第一条运动记录: exRecs.length === 1,
    知识卡事实: {
      本周: weekFact(monday),
      每周,
      每项测试方向和日期,
      是不是第一条运动记录: exRecs.length === 1,
      第一条运动记录: firstEx
    }
  };
}

const PART_NOTES = {
  臀腿: '臀腿力量（深蹲、弓步等）',
  胸背: '胸背与腰腹核心力量',
  手臂: '肩臂力量（弯举、推举等）'
};
const WEEK_CN = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

// 面板「运动」页数据：全部在脚本里算好文案、比例与数组，页面只画不算；不带出处字段、不含禁用词。
function panelExerciseData(all, calc) {
  const exCfg = exEnergy.loadExerciseCfg(path.resolve(__dirname, '../..'));
  const derived = buildExerciseDerived(all, calc, exCfg);
  const exRecs = q.effective(all, '运动');
  const testRecs = q.effective(all, '力量测试');
  const asOf = q.asOf(all);
  const today = asOf ? timeLib.belongDate(asOf) : '1970-01-05';
  const monday = derived.本周.周一;
  const sunD = derived.本周.周日;
  const w = derived.本周;
  const r10 = (x) => Math.round(x / 10) * 10;
  const pct = (part, tot) => (tot > 0 ? Math.round((part / tot) * 1000) / 1000 : 0);

  const seven = [];
  let maxDayMin = 0;
  for (let i = 6; i >= 0; i--) {
    const d = timeLib.addDays(today, -i);
    const st = derived.按天[d] || { 有氧分钟: 0, 抗阻分钟: 0, 辅助分钟: 0, 总分钟: 0 };
    maxDayMin = Math.max(maxDayMin, st.总分钟);
    seven.push({ 日期: d, 标签: Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10)), 星期: WEEK_CN[(new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7], ...st, 千卡: (derived.按天[d] && derived.按天[d].额外千卡) || 0 });
  }
  for (const row of seven) {
    row.有氧比例 = maxDayMin > 0 ? Math.round((row.有氧分钟 / maxDayMin) * 1000) / 1000 : 0;
    row.抗阻比例 = maxDayMin > 0 ? Math.round((row.抗阻分钟 / maxDayMin) * 1000) / 1000 : 0;
    row.辅助比例 = maxDayMin > 0 ? Math.round((row.辅助分钟 / maxDayMin) * 1000) / 1000 : 0;
    row.千卡文案 = row.千卡 > 0 ? '多消耗约 ' + r10(row.千卡) + ' 千卡' : '';
    delete row.千卡;
  }

  const PART_TEST_MAP = { '臀腿': ['坐立'], '胸背': [], '手臂': ['弯举', '握力'] };
  const 部位 = exCfg.抗阻部位.map((part) => {
    const eight = [];
    let maxCap = 0;
    for (let i = 7; i >= 0; i--) {
      const m = timeLib.addDays(monday, -7 * i);
      const s = addDaysCap(all, m, part);
      maxCap = Math.max(maxCap, s.容量);
      eight.push(Object.assign({ 周一: m, 标签: Number(m.slice(5, 7)) + '/' + Number(m.slice(8, 10)) }, s));
    }
    for (const b of eight) {
      b.比例 = maxCap > 0 ? Math.round((b.容量 / maxCap) * 1000) / 1000 : 0;
      b.测试点 = b.测试点 || [];
    }
    const mapItems = PART_TEST_MAP[part] || [];
    for (const b of eight) {
      const sunD = timeLib.addDays(b.周一, 6);
      const pts = [];
      for (const it of mapItems) {
        for (const s of derived.力量测试[it].序列) {
          if (s.日期 >= b.周一 && s.日期 <= sunD) {
            pts.push({ 测试项: it, 文案: it + ' ' + exTest.fmtNum(s.成绩) + ' ' + s.单位, 方向: s.方向 });
          }
        }
      }
      b.测试点 = pts;
    }
    return { 部位: part, 说明: PART_NOTES[part], 八周: eight, 测试点: eight.flatMap((b) => b.测试点) };
  });

  const nextDates = ['坐立', '弯举'].map((it) => derived.力量测试[it].下次测试日期).filter(Boolean).sort();
  const nextD = nextDates.length ? nextDates[0] : null;
  const 测试汇总 = exTest.ITEM_ORDER.map((it) => {
    const info = derived.力量测试[it];
    const lastScore = info.序列.length ? info.序列[info.序列.length - 1] : null;
    return {
      测试项: it,
      次数: info.序列.length,
      最近文案: lastScore ? '最近 ' + exTest.fmtNum(lastScore.成绩) + ' ' + lastScore.单位 + '（' + lastScore.方向 + '）' : '还没测过',
      方向: info.最近方向
    };
  });

  return {
    有运动: exRecs.length > 0 || testRecs.length > 0,
    周范围文案: dateCn(monday) + '～' + dateCn(sunD),
    分项文案: '有氧 ' + fmtNum(w.有氧分钟) + ' 分钟 · 抗阻 ' + fmtNum(w.抗阻分钟) + ' 分钟 · 辅助 ' + fmtNum(w.辅助分钟) + ' 分钟',
    累计文案: '本周计入 150 目标 ' + fmtNum(w.计入150分钟) + ' 分钟（共 ' + fmtNum(w.总分钟 || (w.有氧分钟 + w.抗阻分钟 + w.辅助分钟)) + ' 分钟）',
    M1: { 名称: '有氧', 分钟: w.有氧分钟, 比例: pct(w.有氧分钟, w.有氧分钟 + w.抗阻分钟 + w.辅助分钟) },
    M2: { 名称: '抗阻', 分钟: w.抗阻分钟, 比例: pct(w.抗阻分钟, w.有氧分钟 + w.抗阻分钟 + w.辅助分钟) },
    M3: { 名称: '辅助', 分钟: w.辅助分钟, 比例: pct(w.辅助分钟, w.有氧分钟 + w.抗阻分钟 + w.辅助分钟) },
    T: w.计入150分钟,
    目标分钟: exCfg.周目标分钟.值,
    第几次: w.本周第几次,
    换档步: w.换档步,
    七天: seven,
    部位,
    自重文案: '自重动作按个数记，不折算成公斤容量',
    下次测试: {
      日期: nextD,
      文案: nextD ? '下次测试：' + Number(nextD.slice(5, 7)) + ' 月 ' + Number(nextD.slice(8, 10)) + ' 日之后（隔 4 周）' : '下次测试：还没做过力量测试，说「做力量测试」就能开始'
    },
    测试汇总,
    做法: exTest.ITEM_ORDER.map((it) => ({ 测试项: it, 完整做法: exTest.fullHowTo(it, exCfg) })),
    安全句: exCfg.安全句.值
  };
}

function addDaysCap(all, monday, part) {
  const sunday = timeLib.addDays(monday, 6);
  let cap = 0;
  let bw = 0;
  const days = new Set();
  for (const r of q.effective(all, '运动')) {
    const d = q.belongDay(r);
    if (d < monday || d > sunday) continue;
    let has = false;
    for (const a0 of r.动作列表 || []) {
      if (a0.部位 !== part) continue;
      has = true;
      if (a0.自重) bw += a0.个数 * a0.组数;
      else cap += a0.重量 * a0.个数 * a0.组数;
    }
    if (has) days.add(d);
  }
  return { 容量: Math.round(cap * 100) / 100, 自重个数: Math.round(bw * 100) / 100, 天数: days.size };
}

module.exports = {
  exerciseAdd,
  exerciseGuide,
  exerciseHold,
  correctExerciseFields,
  correctTestFields,
  syncStepSnapshots,
  afterCorrect,
  buildExerciseDerived,
  panelExerciseData
};
