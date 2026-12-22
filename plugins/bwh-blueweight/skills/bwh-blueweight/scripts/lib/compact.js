// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 0.3.13 技能瘦身：命令输出默认精简——只保留模型下一步要用到的字段；加 --详细 恢复全量输出
// （和 0.3.12 逐字段一致）。L0 回放和既有测试要全量字段时带 --详细。
// 范围（本批只覆盖建档、报体重、拍产品卡三条线用到的命令 + 它们依赖的只读命令）：
//   where、profile get、profile set、user list、weight add、product add、correct。
//   记一餐（meal add / meal precheck）不在精简范围：记一餐本批不动（瘦身方案 §7）。
//   其余命令不在表里 = 默认全量输出，行为和 0.3.12 一致。
// 只做「投影」：新建对象返回，不改原数据，不改变任何字段的值（全局编码守则：不可变）。
// 错误输出不精简：报错本来就一行，详情（缺什么、怎么改）是模型自己纠错的依据。

// 所有精简输出都保留的键：main 里合并进去的多用户键、健康面板键和升级迁移提示。
const COMMON_KEEP = ['用户', '用户数', '查看页', '查看页已更新', '回复时加一句', '改名提示', '迁移', '迁移说明', '提示', '升级提示'];

// 档案快照里对话要用的字段（建档回显、产品过敏、换头像）。旧档案的「生活习惯」选填项、
// 内部字段（id、触发、体重来源、时间、照片路径）不出现在精简输出里；--详细 全量照旧。
const PROFILE_FIELDS = ['昵称', '性别', '出生年份', '身高', '当前体重', '腰围', '目标体重', '体脂率', '运动习惯', '活动档', '目标方向', '所选档', '排便规律', '便秘', '过敏', '头像', '期望时间'];

function mergeCommon(out, data) {
  for (const k of COMMON_KEEP) {
    if (data[k] !== undefined) out[k] = data[k];
  }
  return out;
}

function pick(data, keys) {
  const out = {};
  for (const k of keys) {
    if (data[k] !== undefined) out[k] = data[k];
  }
  return out;
}

// bw start / onboard 也用这一份：档案快照 → 对话要用的那部分
function profileSlim(rec) {
  if (!rec || typeof rec !== 'object') return rec;
  return pick(rec, PROFILE_FIELDS);
}

let detailedMode = false;

function setDetailed(v) {
  detailedMode = v === true;
}

function isDetailed() {
  return detailedMode;
}

// 命令 → 精简投影。返回新对象；--详细 时不进入这里（apply 直接原样返回）。
const COMPACT = {
  where(d) {
    return pick(d, ['存在', '可写', '问题', '用户数', '当前用户', '允许规则已配', '建议允许规则', '查看页', '权限规则跳过']);
  },
  'profile get'(d) {
    return mergeCommon({ 数据目录存在: d.数据目录存在, 档案: profileSlim(d.档案), 历史条数: d.历史条数 }, d);
  },
  'profile set'(d) {
    const o = { 档案: profileSlim(d.记录), 继承自: d.继承自 };
    if (d.记录 && d.记录.头像 !== undefined) o.头像 = d.记录.头像;
    if (d.固定句 !== undefined) o.固定句 = d.固定句; // v1.0 §3.3 口头改档案的固定句
    return mergeCommon(o, d);
  },
  'user list'(d) {
    return mergeCommon({
      当前昵称: d.当前昵称 || null,
      用户数: d.用户数,
      名单: (d.用户 || []).map((r) => ({ 短码: r.短码, 昵称: r.昵称, 是否当前: r.是否当前 === true }))
    }, d);
  },
  'weight add'(d) {
    return mergeCommon(pick(d, ['记在', '归属日期', '回复', '联动']), d);
  },
  'exercise add'(d) {
    return mergeCommon(pick(d, ['已写入', '回复稿', '参数格式']), d);
  },
  'exercise guide'(d) {
    return mergeCommon(pick(d, ['回复稿']), d);
  },
  'exercise hold'(d) {
    return mergeCommon(pick(d, ['回复稿']), d);
  },
  'product add'(d) {
    return mergeCommon(pick(d, ['记在', '算在', '归到', '归属日期', '只计入全天', '记在几点', '时间来源', '时间一句', '全天建议', '回复稿', '建议状态变更', '该建议尚余份数']), d);
  }
};

function apply(cmdName, data) {
  if (detailedMode) return data;
  const fn = COMPACT[cmdName];
  if (!fn || !data || typeof data !== 'object') return data;
  return fn(data);
}

module.exports = { setDetailed, isDetailed, apply, profileSlim, PROFILE_FIELDS };
