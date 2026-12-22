// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 力量测试纯函数：器械标识、按整数刻度比较（持平范围、基准不动、换器械新起点）、做法稿与结果回复稿。
// 数值与做法文字读 config/exercise.json。

const q = require('./query');

const ITEM_ORDER = ['坐立', '弯举', '握力'];

function fmtNum(v) {
  return String(Math.round(v * 100) / 100);
}

function endDot(s) {
  return String(s || '').replace(/。+$/, '') + '。';
}

function specOf(item, cfg) {
  return cfg.力量测试[item] || null;
}

// 默认瓶数按档案性别：课程第 13 讲「女性用 1 瓶，男性用 2 瓶」，未填默认 1。
function defaultBottles(profile, spec) {
  const b = spec.默认瓶数 || { 女: 1, 男: 2, 未填: 1 };
  const sex = profile && profile.性别;
  return (sex && b[sex]) || b['未填'] || 1;
}

// 返回 { 器械, 器械键, 瓶数, 手别 }
function equipmentOf(item, extra, cfg, profile) {
  const spec = specOf(item, cfg);
  const ex = extra || {};
  if (item === '坐立') {
    const name = ex.器械 || spec.默认器械;
    return { 器械: name, 器械键: name, 瓶数: null, 手别: null };
  }
  if (item === '弯举') {
    const n = Number(ex.瓶数 || 0) || defaultBottles(profile, spec);
    return { 器械: '2升水瓶×' + n, 器械键: '弯举瓶数:' + n, 瓶数: n, 手别: null };
  }
  const hand = ex.哪只手 || ex.手别 || '惯用手';
  const base = ex.器械 || spec.默认器械;
  return { 器械: base + '·' + hand, 器械键: base + '|' + hand, 瓶数: null, 手别: hand };
}

function scaleScore(score, spec) {
  return Math.round(Number(score) * spec.刻度倍数);
}

function toSeqKey(r, idx) {
  // 按测试发生时刻排：更正早期测试会刷新记录时间，不能让更正动作本身改变测试先后；同一时刻按文件行序
  const ms = Date.parse(r.发生时间 || '');
  const line = typeof r._line === 'number' ? r._line : idx;
  return String(Number.isFinite(ms) ? ms : 0).padStart(14, '0') + '|' + String(line).padStart(10, '0');
}

// 对全部有效「力量测试」记录跑每项独立的基准状态机。
// 返回 { byId: {id: 结果}, sequences: {item: [结果...]}, lastOf: {item: 结果} }
function compareAll(records, cfg, profileByDate) {
  const byId = {};
  const sequences = { 坐立: [], 弯举: [], 握力: [] };
  const states = {
    坐立: { baselineTick: null, equipKey: null },
    弯举: { baselineTick: null, equipKey: null },
    握力: { baselineTick: null, equipKey: null }
  };
  const sorted = (records || []).map((r, i) => ({ r, k: toSeqKey(r, i) })).sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  for (const { r } of sorted) {
    const item = r.测试项;
    const spec = specOf(item, cfg);
    if (!spec) continue;
    const st = states[item];
    const tick = scaleScore(r.成绩, spec);
    const unit = r.单位 || spec.单位;
    const equipKey = r.器械键 || spec.默认器械;
    let dir;
    let deltaStr = '';
    let note = '';
    if (sequences[item].length === 0) {
      dir = '首次';
      st.baselineTick = tick;
      st.equipKey = equipKey;
    } else if (equipKey !== st.equipKey) {
      dir = '新起点';
      st.baselineTick = tick;
      st.equipKey = equipKey;
      note = item === '弯举' ? '换了瓶数，这次作新起点' : item === '握力' ? '换了手或握力计，这次作新起点' : '换了器械，这次作新起点';
    } else {
      const diff = tick - st.baselineTick;
      const absDiff = Math.abs(diff);
      deltaStr = String(absDiff / spec.刻度倍数);
      if (absDiff <= spec.持平容差刻度) {
        dir = '持平';
      } else {
        const better = spec.方向 === '越小越好' ? diff < 0 : diff > 0;
        dir = better ? '提高' : '退步';
        st.baselineTick = tick;
      }
    }
    const res = {
      id: r.id,
      测试项: item,
      成绩: r.成绩,
      成绩显示: fmtNum(r.成绩),
      单位: unit,
      器械: r.器械 || spec.默认器械,
      器械键: r.器械键 || spec.默认器械,
      方向: dir,
      差值: deltaStr,
      说明: note,
      归属日期: q.belongDay(r) || String(r.发生时间 || '').slice(0, 10)
    };
    byId[r.id] = res;
    sequences[item].push(res);
  }
  const lastOf = {};
  for (const item of ITEM_ORDER) lastOf[item] = sequences[item].length ? sequences[item][sequences[item].length - 1] : null;
  return { byId, sequences, lastOf };
}

function comparePhrase(res, cfg) {
  const d = res.差值;
  const u = res.单位;
  const head = res.测试项 + ' ' + res.成绩显示 + ' ' + u;
  if (res.方向 === '提高') {
    return head + (res.测试项 === '坐立' ? '，比上次快 ' + d + ' ' + u : '，比上次多 ' + d + ' ' + u);
  }
  if (res.方向 === '退步') {
    return head + (res.测试项 === '坐立' ? '，比上次慢 ' + d + ' ' + u : '，比上次少 ' + d + ' ' + u);
  }
  if (res.方向 === '持平') return head + '，和上次持平';
  if (res.方向 === '新起点') return head + '（' + res.说明 + '）';
  return head;
}

// 测试成绩回复稿：定义 §3 模板拼接。
function formatTestReply(results, cfg) {
  const list = (results || []).filter(Boolean);
  if (!list.length) return '';
  const parts = list.map((r) => comparePhrase(r, cfg));
  const regress = list.filter((r) => r.方向 === '退步');
  let end;
  if (regress.length) {
    end = regress.map((r) => {
      const tpl = cfg.退步提示[r.测试项];
      return tpl.replace('{d}', r.差值);
    }).join('');
  } else if (list.some((r) => r.方向 !== '首次')) {
    end = '这次没有退步。';
  } else {
    end = '先记下这次，以后每次和自己比。';
  }
  return '记下了：' + parts.join('；') + '。' + end;
}

// 完整做法文本（供面板完整做法区与首次做法稿共用）。
function fullHowTo(item, cfg) {
  const spec = specOf(item, cfg);
  return endDot(spec.做法) + ' ' + cfg.安全句.值;
}

// 做法稿：第一次给全、以后一句提示，每次都带安全句。items 为空默认给必做项坐立、弯举（不追问握力）。
function formatGuide(itemRecords, cfg, opts) {
  const o = opts || {};
  const items = o.items && o.items.length ? o.items : ['坐立', '弯举'];
  const hasHistory = (item) => (itemRecords || []).some((r) => r.测试项 === item);
  const lines = [];
  if (items.length === 1 && items[0] === '握力') {
    lines.push('握力测试（选做）：' + fullHowTo('握力', cfg));
    return lines.join('\n');
  }
  const anyFirst = items.some((it) => !hasHistory(it));
  if (anyFirst) {
    items.forEach((it, i) => {
      const sp = specOf(it, cfg);
      const label = it === '坐立' ? '5 次坐立计时（秒）' : it === '弯举' ? '30 秒手臂弯举（次）' : it + '（' + sp.单位 + '）';
      lines.push((i + 1) + '. ' + label + '：' + fullHowTo(it, cfg));
    });
    if (items.indexOf('握力') === -1) lines.push('有握力计的话也可以加测握力（选做），不测不影响记录；想看握力做法就说「握力怎么测」。');
  } else {
    items.forEach((it, i) => {
      const sp = specOf(it, cfg);
      lines.push((i + 1) + '. ' + it + '：' + endDot(sp.一句提示) + ' ' + cfg.安全句.值);
    });
  }
  return lines.join('\n');
}

module.exports = {
  ITEM_ORDER,
  fmtNum,
  defaultBottles,
  equipmentOf,
  scaleScore,
  compareAll,
  comparePhrase,
  formatTestReply,
  fullHowTo,
  formatGuide
};
