// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 每日能量线的运动额外消耗叠加（纯函数，不改原 slot）：
//   减重：所选档上沿（减重线）与「体重维持」档上沿（超出线）右移 K，下沿、不健康线、蛋白纤维与节点不动；
//   维持：只把所选档上沿加 K（下沿不动）；增重：不移线（多消耗在回复里改成「可以相应多吃一点」）。
//   K = 0 时原样返回 slot 引用：没有运动记录的日子，账本、记一餐、报体重的输出与以前逐字节一致。

const path = require('path');
const exerciseEnergy = require('./exercise_energy');
const { goalKindOf } = require('./panel');

const replayCache = new WeakMap();

function kOnDate(all, date, calc, cfg) {
  if (!Array.isArray(all) || !date) return 0;
  const cCalc = calc || require('./targets').loadCalc(path.resolve(__dirname, '../..'));
  const cCfg = cfg || exerciseEnergy.loadExerciseCfg(path.resolve(__dirname, '../..'));
  let entry = replayCache.get(all);
  if (!entry) {
    entry = new Map();
    replayCache.set(all, entry);
  }
  const hit = entry.get(date);
  if (hit && hit.len === all.length && hit.last === all[all.length - 1] && hit.calc === cCalc && hit.cfg === cCfg) return hit.v;
  const ex = require('./query').effective(all, '运动');
  let v = 0;
  if (ex.length) {
    const r = exerciseEnergy.replayRecords(ex, all, cCalc, cCfg);
    v = (r.按天[date] && r.按天[date].额外千卡) || 0;
  }
  entry.set(date, { v, len: all.length, last: all[all.length - 1], calc: cCalc, cfg: cCfg });
  return v;
}

function shiftBand(b, K) {
  const out = Object.assign({}, b, { 上沿: b.上沿 + K });
  if (typeof b.宽度 === 'number') out.宽度 = out.上沿 - b.下沿;
  return out;
}

function shiftedSlot(slot, K, goalKind) {
  if (!K || !slot || !slot.可用 || !slot.所选) return slot;
  const kind = goalKind || goalKindOf(slot);
  if (kind === '增重') return slot;
  const out = Object.assign({}, slot, { 所选: shiftBand(slot.所选, K) });
  if (slot.档位 && typeof slot.档位 === 'object') {
    const bands = Object.assign({}, slot.档位);
    const selKey = slot.所选档实际 || slot.所选档;
    if (selKey && bands[selKey] && slot.档位[selKey] === slot.所选) bands[selKey] = out.所选;
    if (kind === '减重' && bands['体重维持'] && bands['体重维持'] !== slot.所选) {
      bands['体重维持'] = shiftBand(bands['体重维持'], K);
    }
    out.档位 = bands;
  }
  return out;
}

function slotWithExercise(all, date, rawSlot, calc, cfg) {
  return shiftedSlot(rawSlot, kOnDate(all, date, calc, cfg));
}

module.exports = { kOnDate, shiftedSlot, slotWithExercise };
