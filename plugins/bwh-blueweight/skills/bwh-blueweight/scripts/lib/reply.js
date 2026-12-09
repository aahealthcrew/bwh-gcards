'use strict';
// 09e：单餐「回复稿」（负责人 2026-12-09《单餐回复补齐执行指令》第 1、1a、1b 节；规划 v0.1 §3、§6；示例 v0.1 §2）。
// meal add、product add（晚餐后重算）、bw correct（饮食更正）在返回里带「回复稿」：逐行文字，段落和句子在这里写死，
// 助手照抄（速查「怎么回复」§2 改后的规则）。这里只拼字，不算账：数值、状态词、建议结果都由 write.js 算好传进来。
// 措辞红线（指令 §3，测试锁住）：不出触发线的数；【这一餐】可有千卡和克数（带「约」，显示取整，账本存的值不变），
//   【今天到现在】【深蓝 / 浅蓝】【接下来怎么吃】不出千卡和克数（单日上限份数除外）；
//   浅蓝不和肠道措辞、减重连说；指令 §3 的禁词清单在本文件里一个都不出现（测试按源码扫描锁住）。
// 段落顺序固定（写法 2）：确认（助手自己说，不在这里）→【这一餐】→【今天的能量】（晚餐为【今天到现在】）→【深蓝 / 浅蓝】→【接下来怎么吃】；
//   营养素一律按 蛋白 → 膳食纤维 → 能量。
// 本地自定、写进批次报告给负责人核对的措辞（指令 §1a「句子模板、食物类别名单由本地定」）：
//   - 这一餐能量槽状态词的对应：在槽里→「在这一餐的范围里」、没满→「没满」、溢出→「多了一点」、高于上限→照说「高于上限」、暂未覆盖→不写状态；
//   - 【今天的能量】的方向句（写法 4）：能量「低」→「后面几餐正常吃。」；在段里→早餐午餐加餐「晚餐正常吃。」、睡前「今天到这儿就好。」；
//     「过减重线 / 超出」→「后面清淡点就好。」；算不出来→不接方向句；
//   - 【今天到现在】三行用 lib/panel.js barStates 的状态词（09c 叫法），不另造；示例 v0.1 §2.4 里的「还没到推荐量」「在减重范围里」
//     与面板词不同，以面板词为准（报告已记）；
//   - 搭配句：三类（蛋白类、主食、蔬菜）都有→「主食、蛋白类、蔬菜都有」，后面按记录补「，还有水果」「，有乳制品」；
//     缺哪类→「有……，少了……」；加餐只列认出的类别（示例 2.3「搭配：水果」的同款）；
//   - 接下来怎么吃的食物句：「{段}有一份蛋白类（肉、鱼、蛋或豆腐）。」「{段}有一份绿叶菜。」「{段1}、{段2}各有一份绿叶菜。」
//     「{段}有一份蛋白类和一份绿叶菜。」（只剩一顿正餐时合并，示例 2.3）「{段}可以再加一份主食。」「{段}可以有一份水果。」；
//     都到位→「今天都到位了。」（和 panel.DINNER_ADVICE_LINES.到位 同一句）；只说正餐段（午餐、晚餐），加餐段不安排正餐食物；
//   - 补发的日期行：「补的是 X 月 X 日的<早饭 / 午饭 / 晚饭 / 加餐 / 睡前>，只做分析，今天的记录不变。」（示例 2.6 原句式）。

// 单餐「够了」的两句和合并句（指令 §1，规划 3.4，Q1 定了够了也说一句）
const MEAL_ENOUGH = {
  蛋白: '这一餐蛋白够了，不用补深蓝。',
  纤维: '这一餐膳食纤维够了，不用补浅蓝。',
  合并: '这一餐蛋白和膳食纤维都够了，不用补深蓝浅蓝。'
};
// 晚餐全天「够了」（指令 §1：晚餐全天用「全天蛋白到目标了」「膳食纤维够了」）
const ALLDAY_ENOUGH = {
  蛋白: '全天蛋白到目标了。',
  纤维: '全天膳食纤维够了。'
};
// 单日上限挡下那句（指令 §1；份数取 config/calc.json「单日上限」，不是写死的 3。单位用「份」：
// 项目定稿 #30「不说袋、不说瓶」，指令里浅蓝的「瓶」按项目定稿改成「份」，报告已记）
function capLine(产品, cap) {
  return '今天' + 产品 + '已经到 ' + cap + ' 份了，不再加。';
}

// 显示取整（写法 3）：千卡取到十位、克取到整数，都带「约」。只影响显示，账本存的值不变。
function roundForDisplay(值, kind) {
  const n = Math.round(值);
  return kind === '千卡' ? '约 ' + Math.round(n / 10) * 10 + ' 千卡' : '约 ' + n + ' 克';
}

// 这一餐的能量槽状态词（mealReplyBlock「这一餐.槽.能量」是账本的字：在槽里 / 没满 / 溢出 / 高于上限 / 暂未覆盖）
const SLOT_ENERGY_WORDS = {
  在槽里: '在这一餐的范围里',
  没满: '没满',
  溢出: '多了一点',
  高于上限: '高于上限'
};

// 搭配一句（H5 的意思，模板见文件头）。分类是记录里的份数对象。
function 搭配句(分类, 是加餐) {
  const 三类 = ['蛋白类', '主食', '蔬菜'];
  const 有 = 三类.filter((c) => (分类 && 分类[c]) > 0);
  const 水果有 = (分类 && 分类.水果) > 0;
  const 乳有 = (分类 && 分类.乳制品) > 0;
  if (是加餐) {
    const all = ['蛋白类', '主食', '蔬菜', '水果', '乳制品'].filter((c) => (分类 && 分类[c]) > 0);
    return '搭配：' + (all.length ? all.join('、') : '没认出类别');
  }
  if (有.length === 3) {
    let s = '搭配：主食、蛋白类、蔬菜都有';
    if (水果有) s += '，还有水果';
    if (乳有) s += '，有乳制品';
    return s;
  }
  const present = [];
  if ((分类 && 分类.主食) > 0) present.push('有主食');
  if ((分类 && 分类.蛋白类) > 0) present.push('有蛋白类');
  if (水果有) present.push('有水果');
  if (乳有) present.push('有乳制品');
  const missing = 三类.filter((c) => !((分类 && 分类[c]) > 0)).map((c) => '少了' + c);
  const parts = [...present, ...missing];
  return '搭配：' + (parts.length ? parts.join('，') : '没认出类别');
}

//【这一餐】四行（指令 §1）：蛋白 → 膳食纤维 → 能量 → 搭配；不出触发线的数。
// parts: { 估算, 分类, 是加餐, 蛋白状态, 纤维状态, 能量槽词 }
//   蛋白状态 / 纤维状态：'够了' | '偏少' | null（加餐不给状态；没体重等未判时也是 null——只给约数，报告已记这个自定）
function thisMealLines(parts) {
  const { 估算, 分类, 是加餐, 蛋白状态, 纤维状态, 能量槽词 } = parts;
  const lines = [];
  lines.push('· 蛋白：' + roundForDisplay(估算 && 估算.蛋白 || 0, '克') + (蛋白状态 ? '，' + 蛋白状态 : ''));
  lines.push('· 膳食纤维：' + roundForDisplay(估算 && 估算.膳食纤维 || 0, '克') + (纤维状态 ? '，' + 纤维状态 : ''));
  const energyWord = 能量槽词 ? (SLOT_ENERGY_WORDS[能量槽词] || null) : null;
  lines.push('· 能量：' + roundForDisplay(估算 && 估算.能量 || 0, '千卡') + (energyWord ? '，' + energyWord : ''));
  lines.push(搭配句(分类, 是加餐));
  return lines;
}

//【今天的能量】一行（指令 §1：所有当天的餐食打卡都出，含加餐、睡前；产品打卡不出）。
// parts: { 能量词, 能量段, 餐次 }。方向句见文件头（写法 4：状态词后面跟一句方向）。
function energyLine(parts) {
  const { 能量词, 能量段, 餐次 } = parts;
  if (!能量词) return null;
  let direction = null;
  if (能量段 === '低') direction = '后面几餐正常吃。';
  else if (能量段 === '减重' || 能量段 === '维持' || 能量段 === '达标') direction = 餐次 === '睡前' ? '今天到这儿就好。' : '晚餐正常吃。';
  else if (能量段 === '过减重线' || 能量段 === '超出') direction = '后面清淡点就好。';
  return '【今天的能量】' + 能量词 + (direction ? '，' + direction : '');
}

//【今天到现在】三行（晚餐；面板 barStates 的状态词，09c 叫法，不出数字）。parts: { 三条 }
function todaySoFarLines(三条) {
  if (!三条 || !三条.蛋白 || !三条.纤维 || !三条.能量) return null;
  return [
    '· 蛋白：' + 三条.蛋白.词,
    '· 膳食纤维：' + 三条.纤维.词,
    '· 能量：' + 三条.能量.词
  ];
}

//【深蓝 / 浅蓝】段，早餐 / 午餐的单餐口径（指令 §1、规划 3.4）。行按产品顺序（蛋白在前、纤维在后），
//   触发原句和「够了」句混排时也保持这个顺序（写法 2：营养素一律按蛋白 → 膳食纤维）。
// parts: { 深蓝: '过' | '挡:上限' | '挡:静默' | '够' | null(未判), 浅蓝: 同 }
//   「过」= 触发且核对通过（原句在调用方取 panel.MEAL_ADVICE_SENTENCES 的条件句，这里传进 sentences）；
//   「挡:静默」= 乳过敏、档位上沿、UL 挡下（不出产品句，原因在助手字段）。
// 返回行数组；整段没有可说的行时返回 null（整段不出）；两项都说「够」时合并成一句。
function singleMealProductLines(parts, sentences) {
  const lines = [];
  let 够Count = 0;
  for (const 产品 of ['深蓝', '浅蓝']) {
    const st = parts[产品];
    const lineKey = 产品 === '深蓝' ? '蛋白' : '纤维';
    if (st === '过') lines.push(sentences[产品].条件句);
    else if (st === '挡:上限') lines.push(parts['上限句_' + lineKey]);
    else if (st === '够') { lines.push(MEAL_ENOUGH[lineKey]); 够Count += 1; }
    // 「挡:静默」和 null：不出行
  }
  if (够Count === 2) return [MEAL_ENOUGH.合并];
  return lines.length ? lines : null;
}

//【深蓝 / 浅蓝】段，晚餐全天的口径（指令 §1；行文 panel.DINNER_ADVICE_LINES + ALLDAY_ENOUGH + 上限句）。
// parts: { 蛋白: '过' | '挡:上限' | '挡:静默' | '够', 纤维: 同, 能量段: '减重'|'维持'|'达标'|其他|null }
//   「过」的行由调用方传（writeDinnerAdvice 的 DINNER_ADVICE_LINES 原句），这里传进 lines。行序同上：蛋白在前。
function allDayProductLines(parts, lines) {
  const out = [];
  let 够Count = 0;
  for (const key of ['蛋白', '纤维']) {
    const st = parts[key];
    if (st === '过') out.push(lines[key]);
    else if (st === '挡:上限') out.push(parts['上限句_' + key]);
    else if (st === '够') { out.push(ALLDAY_ENOUGH[key]); 够Count += 1; }
  }
  // 两项都不缺、能量也在段里 → 一句「今天都到位了。」（composeDinnerLines 同一口径）
  if (够Count === 2 && (parts.能量段 === '减重' || parts.能量段 === '维持' || parts.能量段 === '达标')) {
    return [lines.到位];
  }
  return out.length ? out : null;
}

//【接下来怎么吃】的食物行（指令 §1a；最多 2 行，先蛋白、再纤维、再能量、多样性最后）。
// parts: { 缺蛋白, 缺纤维, 能量段, 水果格, 剩余正餐: ['午餐','晚餐'…], 剩余加餐: ['下午加餐'…] }
//   只说正餐段；正餐只剩一段且蛋白纤维都缺时合并成一句（示例 2.3）。都不缺→「今天都到位了。」
//   没有剩余正餐段（晚餐后只剩睡前）→ 返回 null（这一段不出，产品已在上面）。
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
  // 指令 §1a：三项（蛋白、纤维、能量）都到位就是「今天都到位了。」——多样性只在前面已经有行、名额还有富余时补一行，不单独成段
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

// 补发的日期行（示例 2.6 原句式）。餐次 → 口语：早餐→早饭、午餐→午饭、晚餐→晚饭，加餐、睡前照说。
const 补发餐次说法 = { 早餐: '早饭', 午餐: '午饭', 晚餐: '晚饭', 加餐: '加餐', 睡前: '睡前' };
function backfillLine(date, 餐次) {
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10));
  return '补的是 ' + m + ' 月 ' + d + ' 日的' + (补发餐次说法[餐次] || 餐次) + '，只做分析，今天的记录不变。';
}

module.exports = { MEAL_ENOUGH, ALLDAY_ENOUGH, capLine, roundForDisplay, thisMealLines, energyLine, todaySoFarLines, singleMealProductLines, allDayProductLines, nextEatLines, backfillLine };
