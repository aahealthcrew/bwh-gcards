// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 单餐「回复稿」——0.3.16 起（互动类型与数据流 v1.0 §4.6 当餐回复 4 句，负责人 2026-12-21 定稿照抄）：
//   确认（助手自己写，不在这里）→ 蛋白句 → 膳食纤维句 → 能量句。**加餐只出能量一句**。
// meal add、bw correct（饮食更正）在返回里带「回复稿」，助手照抄（速查「怎么回复」）。
// 这里只拼字，不算账：状态、是否给产品、已记 / 还剩的数都由 write.js 算好传进来。
// 相对 0.3.15 删掉的：搭配行、【今天的能量】/【今天到现在】段、【深蓝 / 浅蓝】段（产品句并进蛋白 / 纤维句）、
//   【接下来怎么吃】段（挪到面板今天页单独一块，见 panel.NEXT_EAT_LINES 和 write.js 的 writeNextEatBlock）、
//   免责声明（记一餐回复不再带，速查的「先确认再照抄」规则同步改）、照片整份兜底句、补发日期行
//   （「记为哪天的哪一餐，不对可以改」由助手的确认句说，信息来自返回的「记在」）。
// 措辞红线（测试锁住）：产品句只有「可以从饭菜里补，也可以选一份深蓝 / 浅蓝」这一种并法，不出现
//   时间指向、份数句、功效；千卡和克数只在能量句里（带「约」，显示取整）；浅蓝不和肠道措辞、体重变化连说；
//   禁词清单在本文件里一个都不出现（测试按源码扫描锁住）。
// 晚餐按全天判（v1.0 §4.6「早餐、午餐按这一餐判，晚餐按全天判」）：蛋白 / 纤维句用全天口径。

// 单餐「够了」句。够了不提产品（2026-12-18 起定稿 v0.2 §3.2 原则照旧）。
const MEAL_ENOUGH = {
  蛋白: '这一餐蛋白够了。',
  纤维: '这一餐膳食纤维够了。'
};
// 晚餐全天「够了」。
const ALLDAY_ENOUGH = {
  蛋白: '全天蛋白到目标了。',
  纤维: '全天膳食纤维够了。'
};

// 显示取整：千卡取到十位、克取到整数，都带「约」。只影响显示，账本存的值不变。
function roundForDisplay(值, kind) {
  const n = Math.round(值);
  return kind === '千卡' ? '约 ' + Math.round(n / 10) * 10 + ' 千卡' : '约 ' + n + ' 克';
}

// 蛋白句 / 膳食纤维句（v1.0 §4.6 的第 2、3 句）。
// parts: { 营养素: '蛋白'|'纤维', 状态: '够了'|'偏少'|null（判不出 = null，不出句）, 产品: true|false（产品条件满足、
//   这次真的给出了建议才 true）, 全天: true = 晚餐全天口径 }
// 状态词和句式（v1.0 §4.6 表逐字 + 产品句并法）：
//   单餐口径：够了 → 「这一餐蛋白够了。」；偏少 → 「蛋白还没够，可以从饭菜里补」，
//     产品条件满足 → 「，也可以选一份深蓝。」；不满足 → 「。」（浅蓝 / 膳食纤维同式）
//   全天口径（晚餐）：够 → 「全天蛋白到目标了。」；偏少 → 「全天蛋白还没到目标，可以从饭菜里补」（+产品同上）
function nutrientLine(parts) {
  const { 营养素, 状态, 产品, 全天 } = parts;
  if (!状态) return null;
  const 蓝名 = 营养素 === '蛋白' ? '深蓝' : '浅蓝';
  const 产品尾 = '，也可以选一份' + 蓝名 + '。';
  if (全天) {
    if (状态 === '够了') return ALLDAY_ENOUGH[营养素];
    return '全天' + (营养素 === '蛋白' ? '蛋白还没到目标' : '膳食纤维还没到推荐量') + '，可以从饭菜里补' + (产品 ? 产品尾 : '。');
  }
  if (状态 === '够了') return MEAL_ENOUGH[营养素];
  return (营养素 === '蛋白' ? '蛋白还没够' : '膳食纤维还没够') + '，可以从饭菜里补' + (产品 ? 产品尾 : '。');
}

// 能量句（v1.0 §4.6 的第 4 句；加餐只出这一句）。
// parts: { 槽词: '在槽里'|'没满'|'溢出'|null（这一餐能量槽的状态词；加餐、晚餐、判不出 = null）,
//          全天能量: number|null（今天已记的能量合计，含产品）, 上沿: number|null（所选档上沿） }
// 前半句（v1.0 逐字）：在槽里 → 「这一餐能量在范围里」、没满 → 「这一餐能量少了一些」、溢出 → 「这一餐能量多了一些」。
// 后半句（v1.0 逐字）：「今天已记约 X 千卡，还剩约 Y 千卡」，超过则「已超出约 Y 千卡」；
//   「还剩 / 超出」以所选档的上沿为准。全天能量或上沿拿不到时只出前半句；两个都没有 → null（不出句）。
function energySentence(parts) {
  const { 槽词, 全天能量, 上沿 } = parts;
  const 槽词表 = { 在槽里: '这一餐能量在范围里', 没满: '这一餐能量少了一些', 溢出: '这一餐能量多了一些' };
  const part1 = 槽词 && 槽词表[槽词] ? 槽词表[槽词] : null;
  let part2 = null;
  if (typeof 全天能量 === 'number' && typeof 上沿 === 'number' && 上沿 > 0) {
    const diff = Math.round(全天能量 - 上沿);
    part2 = diff > 0
      ? '今天已记' + roundForDisplay(全天能量, '千卡') + '，已超出' + roundForDisplay(diff, '千卡')
      : '今天已记' + roundForDisplay(全天能量, '千卡') + '，还剩' + roundForDisplay(-diff, '千卡');
  }
  if (!part1 && !part2) return null;
  return [part1, part2].filter(Boolean).join('，') + '。';
}

// 「接下来怎么吃」的食物行（面板今天页的块，v1.0 §6.2；最多 2 行，先蛋白、再纤维、再能量、多样性最后）。
// parts: { 缺蛋白, 缺纤维, 能量段, 水果格, 剩余正餐: ['午餐','晚餐'…], 剩余加餐: ['下午加餐'…] }
//   只说正餐段；正餐只剩一段且蛋白纤维都缺时合并成一句。都不缺 → 「今天都到位了。」（调用方按 v1.0 的
//   三种固定句取舍，见 write.js 的 writeNextEatBlock）。没有剩余正餐段（晚餐后只剩睡前）→ 返回 null。
function nextEatLines(parts) {
  const { 缺蛋白, 缺纤维, 能量段, 水果格, 剩余正餐, 剩余加餐 } = parts;
  const mains = 剩余正餐 || [];
  if (!mains.length) return null;
  const lines = [];
  const s1 = mains[0];
  const s2 = mains[1];
  if (缺蛋白 && 缺纤维 && mains.length === 1) {
    lines.push(s1 + '有一份蛋白类和一份绿叶菜。');
  } else {
    if (缺蛋白) lines.push(s1 + '有一份蛋白类（肉、鱼、蛋或豆腐）。');
    if (缺纤维) {
      if (mains.length >= 2) lines.push(s1 + '、' + s2 + '各有一份绿叶菜。');
      else lines.push(s1 + '有一份绿叶菜。');
    }
  }
  // 三项（蛋白、纤维、能量）都到位就是「今天都到位了。」——多样性只在前面已经有行、名额还有富余时补一行，不单独成段
  if (!lines.length) return ['今天都到位了。'];
  if (lines.length < 2 && 能量段 === '低') {
    lines.push(s1 + '可以再加一份主食。');
  }
  if (lines.length < 2 && typeof 水果格 === 'number' && 水果格 < 1) {
    const slot = (剩余加餐 && 剩余加餐.length ? 剩余加餐[0] : s1);
    lines.push(slot + '可以有一份水果。');
  }
  return lines.slice(0, 2);
}

module.exports = { MEAL_ENOUGH, ALLDAY_ENOUGH, roundForDisplay, nutrientLine, energySentence, nextEatLines };
