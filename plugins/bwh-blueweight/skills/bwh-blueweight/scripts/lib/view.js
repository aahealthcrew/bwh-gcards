// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 查看页的数据和外壳：只从 data/ 算，删掉或改坏了都能原样重建。落盘在 lib/rebuild.js（写入命令成功以后、bw view 都调用它）。
// 每次全部重新算，所以同一个数据目录每次得到的文件完全一样。
// 页面分两个文件：
//   健康面板.html       外壳（2026-12-09 起由 查看记录.html 改名），基本不变，用 <script src> 载入数据文件；
//   派生/查看页数据.js  数据文件，每次重建都换新的。不用 fetch 读 JSON（file:// 下浏览器一般不允许）。
// 分期：首期的查看页是「按日期浏览照片、记录、产品打卡」和「当日账本」「今天的三条」。
// 每次写入都重建 派生/（目标.json、账本/、摘要/、周报/）和查看页。周报（派生/周报）是第二期的内容，照旧生成；
// 查看页里的「周对比」区块已随记录页改版从外壳删掉，数据也不再嵌入（page.周对比 只用来生成派生/周报）。
// 「建议」同理：记录页不再显示，不嵌入查看页数据；摘要（派生/摘要）还在用，page.建议 保留。

const path = require('path');
const q = require('./query');
const ledger = require('./ledger');
const targets = require('./targets');
const weight = require('./weight');
const { weekRange, belongDate, addDays } = require('./time');
const { DataError } = require('./datadir');
const panel = require('./panel');
const analysis = require('./analysis');
const knowledge = require('./knowledge');
const fs = require('fs');
const dayEnergy = require('./day_energy');
const exerciseLib = require('./exercise');
const { loadExerciseCfg } = require('./exercise_energy');

// 数据文件在数据目录下的位置（相对路径，正斜杠，直接写进外壳的 <script src>）；文件里把数据赋给 window.BWH_VIEW_DATA
const DATA_FILE_REL = '派生/查看页数据.js';
const DATA_SCRIPT_TAG = '<script src="' + DATA_FILE_REL + '" charset="utf-8"></script>';
const DATA_GLOBAL = 'BWH_VIEW_DATA';

function show(v) {
  return v === null || v === undefined ? '暂未覆盖' : String(v);
}

function pickSuggestion(s) {
  return { id: s.id, 范围: s.范围, 缺口: s.缺口 === undefined ? null : s.缺口, 食物建议: s.食物建议 === undefined ? null : s.食物建议, 产品建议: s.产品建议 === undefined ? [] : s.产品建议, 依据: s.依据, 当前状态: s.当前状态 };
}

// 「接下来怎么吃」的行给页面的形状：认识的原句拆成 { 色, 状态, 后文 }（「状态」段上色，
// 冒号或逗号留在「后文」开头）；认不出的旧字符串原样给，页面整行照字符串画、不上色；落盘已是
// 对象的行直接放行。只拆 panel.js 里的原句（DINNER_ADVICE_LINES、MEAL_ADVICE_SENTENCES），不模糊匹配。
function viewLineShapes(行) {
  return (行 === undefined || 行 === null ? [] : 行).map((line) => {
    if (typeof line !== 'string') return line;
    return panel.dietLineToObject(line) || line;
  });
}

// 单餐建议挂到具体那一餐（取代早期按餐次归位的做法）：早、午餐的单餐建议
// 落盘时带上「关联记录」（那一餐饮食记录的 id，write.js 写入）。
// 2026-12-18 起（产品提示原则，定稿 v0.2 §3.7）：面板不再出现产品行——悬停里的产品句也一并下线，
// 本函数固定返回空表（数据形状保留，旧模板读到空值照常画，不出行）。
// 建议记录本身还在 data/ 里（「提过」的标记、导出都在）；「依据」开头的「单餐触发：餐记录 <编号>」
// 前缀保留，write.js 更正 / 撤销重判时还要用它对账（rejudgeMealAdvice）。
// 形状：{ 归属日期: { 餐记录 id: [ {色, 状态, 后文} ] } }。
function mealAdviceMap(all) {
  void all;
  return {};
}

// 体重页的换算说明（句子逐字：你说的是「133.6 斤」，助手换算成 66.8 kg 记下）。
// 取最新一条报「斤」、带体重值的记录（按归属日期、发生时间排最后）；记录里存的是换算后的 kg，报的斤 = kg × 2
//（×2 在浮点里是精确的；写入口径「按报数除以 2 存」见 schema 体重.体重）。
function trim1(v) {
  const s = Number(v).toFixed(1);
  return s.endsWith('.0') ? s.slice(0, -2) : s;
}

function jinNote(all) {
  const jin = q.effective(all, '体重')
    .filter((r) => r.报数单位 === '斤' && r.体重 !== null && r.体重 !== undefined)
    .sort((a, b) => {
      const ka = q.belongDay(a) + ' ' + (a.发生时间 || '');
      const kb = q.belongDay(b) + ' ' + (b.发生时间 || '');
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
  if (!jin.length) return '';
  const r = jin[jin.length - 1];
  return '你说的是「' + trim1(Number(r.体重) * 2) + ' 斤」，助手换算成 ' + trim1(Number(r.体重)) + ' kg 记下。';
}

// 查看页「历史记录」表里的一行：已被更正的（带更正后的编号），或已被撤销的（带撤销记录的编号）
function pickCorrected(r, replacementByOld) {
  const undone = r.当前状态 === '已撤销';
  const item = {
    id: r.id,
    类型: r.类型,
    发生时间: r.发生时间,
    记录时间: r.记录时间,
    当前状态: undone ? '已撤销' : '已更正',
    被更正为: undone ? null : replacementByOld.get(r.id) || null,
    撤销记录: undone ? r.撤销记录 || null : null
  };
  if (r.类型 === '饮食') {
    item.餐次 = r.餐次;
    item.识别 = r.识别;
    item.估算 = r.估算 === undefined ? null : r.估算;
  } else if (r.类型 === '产品服用') {
    item.产品 = r.产品;
    item.份数 = r.份数 === undefined ? null : r.份数;
  } else if (r.类型 === '建议') {
    item.范围 = r.范围;
    item.产品建议 = r.产品建议 === undefined ? [] : r.产品建议;
    item.食物建议 = r.食物建议 === undefined ? null : r.食物建议;
  } else if (r.类型 === '日确认') {
    item.完整 = r.完整;
  } else if (r.类型 === '体重') {
    item.体重 = r.体重 === undefined ? null : r.体重;
    item.报数单位 = r.报数单位 === undefined ? null : r.报数单位;
  }
  return item;
}

// 近 7 天格子：账本「段」→ 页面的格子值。
// 能量 4 种：减重→in、过减重线→slow、超出→over、低→low（增重的达标也画 in：超过目标不提示）；
// 蛋白 3 种：达标→met、超出→over、低→no；纤维 2 种：达标→met、低→no。
// 算不出来（段为 null、没有面板）是 null，页面画「?」。旧数据（只有「状态」字段）兜底：
// 「过底线 / 在槽里（还没到目标）」照「还没到」画（page.css 的 floor 色格已删，桶名不再用 floor）。
function energyCell(三条, 目标类型) {
  const e = 三条 && 三条.能量;
  const 段 = e && e.段;
  if (段) return 段 === '减重' || 段 === '达标' ? 'in' : 段 === '过减重线' ? 'slow' : 段 === '超出' ? 'over' : 'low';
  const 状态 = e && e.状态;
  if (!状态 || 状态 === '暂未覆盖') return null;
  if (状态 === '没满') return 'low';
  // 增重超过目标不提示：格子不画「吃多」色，照「到位」画
  if (目标类型 === '增重') return 'in';
  if (状态 === '溢出') return 'over';
  return 'in';
}

function proteinCell(条) {
  const 段 = 条 && 条.段;
  if (段) return 段 === '达标' ? 'met' : 段 === '超出' ? 'over' : 'no';
  const 状态 = 条 && 条.状态;
  if (状态 === '没满') return 'no';
  if (状态 === '在槽里') return 'no';
  if (状态 === '高于上限') return 'met';
  return null;
}

function fiberCell(条) {
  const 段 = 条 && 条.段;
  if (段) return 段 === '达标' ? 'met' : 'no';
  const 状态 = 条 && 条.状态;
  if (状态 === '没满') return 'no';
  if (状态 === '过底线') return 'no';
  if (状态 === '到目标') return 'met';
  return null;
}

// 近 7 天一页的数据（格子口径是「够三餐」）。
// 0.3.16 起（v1.0 §6.1）：完整日 = 那天早、午、晚三餐都有记录（取代「至少两次正餐打卡」的旧口径；
// 「早午餐」这类正餐说法在数据里落在这三值之一，加餐、深蓝浅蓝不算）——和「今天就这些了」的完整确认
// 是两个概念，代码里分开叫：这里叫「够三餐」，账本的「完整」照旧走 dayComplete 流程，近 7 天不再拿确认与否判断完整日。
// 旧版的「周小结」统计已随「这一周」面板一起删了，只剩逐日数据。
function recent7(all, params, asOf, timeline, today) {
  const dates = [];
  for (let i = 6; i >= 0; i--) dates.push(addDays(today, -i));
  const rows = dates.map((d) => {
    const day = ledger.buildDay(all, d, params, asOf, timeline);
    const 面板 = day.面板 || {};
    const 多样性 = 面板.多样性 || null;
    // 多样性格子：没数据的老日子给「—」（字符串哨兵，页面照画），记了数（含 0 格）的照格数给
    const cellOf = (kind) => {
      if (!多样性) return null;
      return 多样性.有数据 === false ? '—' : 多样性[kind].格;
    };
    const 正餐数 = (((day.已摄入 || {}).各餐) || []).filter((m) => analysis.MAIN_MEALS.includes(m.餐次)).length;
    return {
      日期: d,
      是今天: d === today,
      有记录: (面板.记录条数 || 0) > 0,
      正餐数,
      够三餐: 正餐数 >= 3,
      能量: energyCell(面板.三条, 面板.目标类型),
      蛋白: proteinCell(面板.三条 && 面板.三条.蛋白),
      纤维: fiberCell(面板.三条 && 面板.三条.纤维),
      深蓝: (day.产品.已服用.深蓝 || 0),
      浅蓝: (day.产品.已服用.浅蓝 || 0),
      绿叶格: cellOf('绿叶'),
      水果格: cellOf('水果'),
      豆制品格: cellOf('豆制品')
    };
  });
  return {
    说明: '近 7 天视图（完整日 = 早、午、晚三餐都有记录，格子口径看「够三餐」；分析在「分析」字段，页面只显示）。首期开关默认关：config/calc.json「面板.近7天页启用」打开后才显示这一页。',
    启用: false,
    今天日期: today,
    各日: rows
  };
}

// 查看页的全部数据。analyses 是 data/分析.jsonl 里的记录（调用方用 analysis.loadAnalyses 读好传进来；
// 文件不在传 null / 空数组都行）：页面「明天怎么调整」显示其中记录时间最新的一条。
function pageData(all, params, asOf, problems, analyses, who, extras) {
  const replacementByOld = new Map();
  for (const r of all) {
    if (r && typeof r.更正自 === 'string' && typeof r.id === 'string') {
      replacementByOld.set(r.更正自, r.id);
    }
  }
  // 日期列表 = 有有效记录的日子 + 只剩已更正 / 已撤销记录的日子（后者在查看页上只显示历史记录）
  const ledgerDayList = ledger.ledgerDays(all);
  const daySet = new Set(ledgerDayList);
  const correctedByDay = {};
  const undoneByDay = {};
  for (const r of all) {
    if (!r || (r.当前状态 !== '已更正' && r.当前状态 !== '已撤销')) continue;
    if (r.类型 === '档案' || r.类型 === '补剂' || r.类型 === '建议状态变更' || r.类型 === '撤销') continue;
    const d = r.类型 === '建议' ? r.归属日期 : q.belongDay(r);
    if (!d) continue;
    daySet.add(d);
    const bucket = r.当前状态 === '已撤销' ? undoneByDay : correctedByDay;
    if (!bucket[d]) bucket[d] = [];
    bucket[d].push(pickCorrected(r, replacementByOld));
  }
  const days = [...daySet].sort();
  const page = { 计算基准时间: asOf, 数据问题: (problems || []).length, 档案: null, 日期列表: days, 账本: {}, 建议: {}, 饮食建议: {}, 单餐建议: {}, 产品服用: {}, 体重: { 派生: null, 记录: {}, 最近: null }, 已更正: {}, 已撤销: {}, 周对比: [], 面板基础: null, 知识卡片: [], 近7天: null, 分析: null };
  // 体重模块（已并入查看页）：大数字、折线、目标线、进度条的数据都从派生来；
  // 每天的体重记录单列（腰围只在记录里显示）。体重不进账本，但记了体重的那天在页面上有这一天
  page.体重.派生 = weight.buildDerived(all);
  // 有报「斤」时的换算说明；只给查看页，派生/体重.json 保持 weight.buildDerived 的原样
  if (page.体重.派生) page.体重.派生.换算说明 = jinNote(all);
  // 「最近记录」：体重、体脂率各自取各自的最近 6 次，新的在上（脚本排好，页面只画）。
  // 按每一条称重记录取，不按每日值：一天称两次就两条；只说了体脂率、没称体重的那条进右栏。
  // 排序和 jinNote 同一个键：归属日期 + 发生时间（日界线凌晨 4 点那条线）。
  (function () {
    const sortKey = (r) => q.belongDay(r) + ' ' + (r.发生时间 || '');
    const desc = (x, y) => (sortKey(x) < sortKey(y) ? 1 : sortKey(x) > sortKey(y) ? -1 : 0);
    const rows = q.effective(all, '体重');
    page.体重.最近 = {
      体重: rows
        .filter((r) => r.体重 !== null && r.体重 !== undefined)
        .sort(desc)
        .slice(0, 6)
        .map((r) => ({ 时间: r.发生时间, 值: r.体重, 报数单位: r.报数单位 === undefined ? null : r.报数单位 })),
      体脂率: rows
        .filter((r) => r.体脂率 !== null && r.体脂率 !== undefined)
        .sort(desc)
        .slice(0, 6)
        .map((r) => ({ 时间: r.发生时间, 值: r.体脂率 }))
    };
  })();
  // 单餐建议挂到餐记录，形状见 mealAdviceMap
  page.单餐建议 = mealAdviceMap(all);
  // 档案的先后只排一次：页头上的昵称用最后一条（当前档案）；各天账本里的目标按那一天有效的档案算（ledger.buildDay）
  const profileList = q.profileTimeline(all);
  const profile = profileList.length ? profileList[profileList.length - 1].r : null;
  // 头像：「头像」给当前档案里存的 id（老档案没有就是 null，页面按「首条档案记录」用同一散列
  // 算默认头像显示，不回写）；「首条档案记录」给首条档案快照的 id，页面算默认头像用它当种子（算法与头像包
  // BWHAvatar.pickDefault 一致，与写入命令 defaultAvatarId 同一处规则）。页面自己不算别的、不写数据目录。
  if (profile) page.档案 = { 昵称: profile.昵称 === undefined ? null : profile.昵称, 性别: profile.性别 === undefined ? null : profile.性别, 身高: profile.身高 === undefined ? null : profile.身高, 头像: profile.头像 === undefined ? null : profile.头像, 档案记录: profile.id, 首条档案记录: profileList[0].r.id };
  // 知识卡片块（0.3.18 B6）：队列头或排序第一条、接下来、已学数、记录页按主题；服务在跑时带一次性口令。
  // 知识库 / 配置读不了（不该发生）时整块不显示——保持旧形状 []，页面按空处理。
  try {
    const skillDir = path.resolve(__dirname, '../..');
    const sel = knowledge.loadSelection(skillDir);
    const kpath = knowledge.replayPath(all, skillDir, asOf, sel);
    page.知识卡片 = knowledge.panelBlock(all, kpath, profile, skillDir, asOf, sel, (extras && extras.服务Info) || null);
  } catch (e) { page.知识卡片 = []; }
  // 多用户（who 由 rebuild 传入）：页头显示「本机共 N 位」，本机换头像的存储键按用户键分开。
  // 用户键 = 首条档案记录的 id（没有档案时是 null，页面按无档案处理，不分配头像键）。
  page.用户 = {
    短码: who && who.短码 ? who.短码 : null,
    用户数: who && who.用户数 ? who.用户数 : 1,
    多用户: Boolean(who && who.用户数 >= 2),
    昵称: page.档案 ? page.档案.昵称 : null,
    用户键: page.档案 ? page.档案.首条档案记录 : null
  };
  // 产品算在哪一餐（钟点表，每次算出来，不存）。配置读不出来时留空，页面那一格不显示。
  let calc = null;
  try { calc = targets.loadCalc(path.resolve(__dirname, '../..')); } catch (e) { calc = null; }
  // —— 健康面板的页级数据。今天 = 数据截止时间的归属日期，不用系统时钟 ——
  const today = belongDate(asOf);
  const 开始 = panel.startDay(all);
  page.面板基础 = {
    说明: '健康面板的页级常数：第 N 天从当前目标第一次生效那天起算；连续记录天数看每天有没有没撤销的记录。页面只画不算。',
    今天日期: today,
    开始日期: 开始 || null,
    第N天: panel.dayNumber(today, 开始),
    连续记录天数: panel.streakDays(all, today),
    时段表: calc && calc.钟点分界 ? calc.钟点分界 : null,
    版本: (function () {
      try { return JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../..', '.claude-plugin', 'plugin.json'), 'utf8')).version || ''; }
      catch (e) { return ''; }
    })(),
    近7天启用: Boolean(calc && calc.面板 && calc.面板.近7天页启用 === true),
    // 多样性三行的固定说明字（每格多少克，数在 calc.json「面板」），页面照抄不自己拼数
    多样性每格: calc && calc.面板
      ? {
          绿叶: calc.面板.绿叶每格克数 + ' g 一格',
          水果: calc.面板.水果每格克数 + ' g 一格',
          豆制品: '折干豆 ' + calc.面板.折干豆每格克数 + ' g 一格'
        }
      : null
  };
  // 周报只按有有效记录的日子来分周；只剩更正记录的日子不单独拉出一周
  const weeks = new Map();
  for (const d of ledgerDayList) weeks.set(weekRange(d).起, weekRange(d));
  for (const d of days) {
    page.账本[d] = ledger.buildDay(all, d, params, asOf, profileList);
    page.建议[d] = q.suggestionsOn(all, d).map(pickSuggestion);
    // 「接下来怎么吃」的落盘记录：同一天追加多条时取记录时间最晚的一条；没有就是空数组。
    // v1.0 §6.2：副标题「根据 HH:MM X餐之后的记录」按这条记录的发生时间（= 记这一餐的时刻）+ 钟点表拼，
    // 由 view 层现算，不进记录（数据格式 1.0 不变）。
    const dietAdvices = q.effective(all, '饮食建议')
      .filter((r) => r.归属日期 === d)
      .sort((x, y) => q.compareTime(x.记录时间, y.记录时间));
    const latestDiet = dietAdvices.length ? dietAdvices[dietAdvices.length - 1] : null;
    let 饮食副标题 = null;
    if (latestDiet && latestDiet.发生时间) {
      let slot = null;
      try { slot = calc ? targets.clockSlot(latestDiet.发生时间, calc) : null; } catch (e) { slot = null; }
      饮食副标题 = '根据 ' + latestDiet.发生时间.slice(11, 16) + ' ' + (slot || '') + '之后的记录';
    }
    page.饮食建议[d] = latestDiet
      ? {
          id: latestDiet.id,
          建议时间: latestDiet.发生时间,
          副标题: 饮食副标题,
          今天还剩: latestDiet.今天还剩 === undefined ? [] : latestDiet.今天还剩,
          行: viewLineShapes(latestDiet.行),
          关联建议: latestDiet.关联建议 === undefined ? [] : latestDiet.关联建议
        }
      : [];
    page.产品服用[d] = q.productsOn(all, d).map((p) => ({
      id: p.id, 发生时间: p.发生时间, 产品: p.产品, 份数: p.份数 === undefined ? null : p.份数, 服用方式: p.服用方式 === undefined ? null : p.服用方式,
      照片: p.照片 === undefined ? [] : p.照片
    }));
    page.已更正[d] = correctedByDay[d] || [];
    page.已撤销[d] = undoneByDay[d] || [];
    // 当天的体重记录（全部字段照列；面板的折线只看 派生.每日值）
    page.体重.记录[d] = q.effective(all, '体重')
      .filter((r) => q.belongDay(r) === d)
      .sort((x, y) => q.compareTime(x.发生时间, y.发生时间))
      .map((r) => ({
        id: r.id, 发生时间: r.发生时间, 时间来源: r.时间来源 === undefined ? null : r.时间来源,
        体重: r.体重 === undefined ? null : r.体重, 报数单位: r.报数单位 === undefined ? null : r.报数单位,
        体脂率: r.体脂率 === undefined ? null : r.体脂率, 腰围: r.腰围 === undefined ? null : r.腰围,
        读数来源: r.读数来源 === undefined ? null : r.读数来源, 照片: r.照片 === undefined ? [] : r.照片
      }));
  }
  for (const key of [...weeks.keys()].sort()) {
    page.周对比.push(ledger.buildPeriod(all, '周', weeks.get(key).起, weeks.get(key).止));
  }
  // 近 7 天：数据总是算好，页面按「面板基础.近7天启用」决定显不显示这一页
  page.近7天 = recent7(all, params, asOf, profileList, today);
  page.近7天.启用 = page.面板基础.近7天启用;
  // 「明天怎么调整」：显示最近一条分析；没有分析是 null，页面显示空状态那句话
  page.分析 = analysis.latestAnalysis(analyses);
  // 运动页与今天页运动行：全部在脚本里算好，页面只画不算
  if (calc) {
    const exCfg = loadExerciseCfg(path.resolve(__dirname, '../..'));
    page.运动 = exerciseLib.panelExerciseData(all, calc);
    const todayK = dayEnergy.kOnDate(all, today, calc, exCfg);
    page.今天运动 = {
      K: todayK,
      文案: todayK > 0 ? '今天运动多消耗约 ' + Math.round(todayK / 10) * 10 + ' 千卡，已经加进还能吃的量' : ''
    };
  } else {
    page.运动 = { 有运动: false };
    page.今天运动 = { K: 0, 文案: '' };
  }
  return page;
}

// 「2026-12-06T20:04:00+08:00」→「2026-12-06 20:04」：照记录里写的钟点，给人看的写法（和页面上「时间」一列只取钟点是同一个办法）
function dayStamp(iso) {
  return typeof iso === 'string' && iso.length >= 16 ? iso.slice(0, 10) + ' ' + iso.slice(11, 16) : '—';
}

// 合计数最多留两位小数，和查看页的 approx 是同一个办法：几餐和产品的数加起来会带出一长串小数尾巴
function approx(v) {
  return v === null || v === undefined ? show(v) : String(Math.round(Number(v) * 100) / 100);
}

// 某一天的摘要（派生/摘要/日期.md）。口径和查看页一样：
// 只写给人看的话：不列内部标签（产品·已建议 / 产品·计划、完整：未确认、记录编号、建议的当前状态）和还没定的参数名；
// 「当日账本」和「今天的三条」是同一组数，都含已拍卡的产品、都带「约」，写明含不含产品。
function summaryMarkdown(day, suggestions, servings, weightsArg) {
  const lines = [];
  lines.push(`# ${day.日期} 摘要`);
  lines.push('');
  lines.push(`- 数据截止：${dayStamp(day.计算基准时间)}`);
  lines.push(`- 已记录餐数：${day.已摄入.餐数}`);
  lines.push('');
  lines.push('## 体重');
  const weights = weightsArg || [];
  if (!weights.length) lines.push('（这一天没有称重记录）');
  for (const w of weights) {
    const parts = [];
    if (w.体重 !== null && w.体重 !== undefined) parts.push(w.体重 + (w.报数单位 === '斤' ? ' kg（报的是斤）' : ' kg'));
    if (w.体脂率 !== null && w.体脂率 !== undefined) parts.push('体脂率 ' + w.体脂率 + '%');
    if (w.腰围 !== null && w.腰围 !== undefined) parts.push('腰围 ' + w.腰围 + ' cm');
    lines.push(`- ${w.发生时间.slice(11, 16)} ${parts.join('、') || '（没有数值）'}（${w.时间来源 || '时间来源未记'}）`);
    lines.push(`  - 照片：${(w.照片 || []).length ? w.照片.join('、') : '无'}`);
  }
  lines.push('');
  lines.push('## 各餐（估算）');
  if (!day.已摄入.各餐.length) lines.push('（这一天没有饮食记录）');
  for (const m of day.已摄入.各餐) {
    lines.push(`- ${m.发生时间.slice(11, 16)} ${m.餐次说法 || m.餐次}：${m.识别}`);
    lines.push(`  - 估算：${ledger.NUTRIENTS.map((n) => `${n} ${show((m.估算 || {})[n])}`).join('、')}（${m.估算标注 === undefined ? '' : m.估算标注}）`);
    lines.push(`  - 照片：${(m.照片 || []).length ? m.照片.join('、') : '无'}`);
  }
  lines.push('');
  // 当日账本和「今天的三条」：同一组数（含已拍卡的产品），和页面一样。目标定不下来时三条只多说一句，不列参数名
  const slot = day.能量槽 || {};
  const served = (day.产品 || {}).已服用 || {};
  const withProducts = (Number(served.深蓝) || 0) + (Number(served.浅蓝) || 0) > 0;
  lines.push('## 当日账本');
  if (day.含产品摄入) {
    const got = day.含产品摄入.全天 || {};
    lines.push(withProducts ? '含已拍卡的产品。账本和「今天的三条」是同一组数。' : '不含产品（这一天没有产品打卡）。账本和「今天的三条」是同一组数。');
    lines.push(ledger.NUTRIENTS.map((n) => `${n} 约 ${approx(got[n])}`).join('、'));
    lines.push('');
    lines.push('## 今天的三条');
    lines.push(`能量 约 ${approx(got.能量)}；蛋白 约 ${approx(got.蛋白)}；膳食纤维 约 ${approx(got.膳食纤维)}。`);
    if (!slot.可用) lines.push('部分目标还没设定，这三条暂时画不出来。');
    else if (day.全天判断 && day.全天判断.已做全天判断) lines.push(`全天：能量${day.全天判断.能量}，蛋白${day.全天判断.蛋白}，纤维${day.全天判断.纤维}。`);
    else lines.push('还没有确认这一天记全了，不做全天判断。');
  }
  lines.push('');
  lines.push('## 产品打卡');
  if (!servings.length) lines.push('（这一天没有产品打卡）');
  for (const p of servings) {
    lines.push(`- ${p.发生时间.slice(11, 16)} ${p.产品} ${p.份数} 份（${p.服用方式 === '对上建议' ? '对上了当天的建议' : '自行服用'}）`);
    lines.push(`  - 照片：${(p.照片 || []).length ? p.照片.join('、') : '无'}`);
  }
  lines.push('');
  lines.push('## 建议');
  if (!suggestions.length) lines.push('（这一天没有建议）');
  for (const s of suggestions) {
    const products = (s.产品建议 || []).map((x) => `${x.产品} ${x.份数} 份`).join('、') || '无';
    // 不列当前状态；已经不起作用的建议用一句话说明（和页面一样）
    const gone = s.当前状态 === '已取消' ? '这条建议已经取消。' : s.当前状态 === '被替代' ? '这条建议已经被新的建议取代。' : s.当前状态 === '已被替换' ? '这条单餐建议已由晚餐后的全天建议接手。' : '';
    lines.push(`- ${s.范围}：产品 ${products}${s.食物建议 ? `；食物建议：${s.食物建议}` : ''}。依据：${s.依据}${gone ? ' ' + gone : ''}`);
  }
  lines.push('');
  return lines.join('\n');
}

// 查看页外壳的内容：模板原样，只把载入数据文件的那一行换成指向当前用户数据文件的相对路径
// （多用户：外壳在根目录，数据文件在用户文件夹里）。周对比那一块已随记录页改版从外壳里删掉
// （派生/周报照旧生成，第二期数据层不动）。模板里必须有用 <script src> 载入数据文件的那一行。
function renderShell(template, dataSrcRel) {
  if (!template.includes(DATA_SCRIPT_TAG)) throw new DataError('template_broken', 'templates/健康面板.html 里找不到载入数据文件的那一行（' + DATA_SCRIPT_TAG + '）', null);
  if (!dataSrcRel) throw new DataError('template_broken', '生成外壳时必须给当前用户数据文件的相对路径', null);
  return template.replace(DATA_SCRIPT_TAG, '<script src="' + dataSrcRel + '" charset="utf-8"></script>');
}

// 数据文件（派生/查看页数据.js）的内容：一句注释 + 把数据赋给 window.BWH_VIEW_DATA。
// 这是一个 .js 文件，不是嵌在网页里的：< 转义成 6 个字符的写法（反斜杠、u、003c）是多留一手；U+2028、U+2029 在 JavaScript 里是换行，必须转义。
// 这两个字符在源码里用 String.fromCharCode 写：直接写进源码的话它们本身就是换行，正则里放不下。
// 不写生成的时刻：文件只由 data/ 决定，自动重建和 bw view 得到的逐字节一样。
function renderDataFile(data) {
  const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(new RegExp(String.fromCharCode(0x2028), 'g'), '\\u2028').replace(new RegExp(String.fromCharCode(0x2029), 'g'), '\\u2029');
  return '// BWH 查看页的数据。由记录工具生成，每次写入后自动重建，不要手改。\nwindow.' + DATA_GLOBAL + ' = ' + json + ';\n';
}

module.exports = { pageData, summaryMarkdown, renderShell, renderDataFile, pickSuggestion, DATA_FILE_REL, DATA_SCRIPT_TAG, DATA_GLOBAL };
