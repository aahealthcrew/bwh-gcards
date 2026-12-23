#!/usr/bin/env node
'use strict';
// 运动卡（0.3.17）：定义第 12 节 22 条验收逐条用例 + A6.3 组合场景 + 公式独立期望 + 字节账 + 派生与面板。
// 运行：node tests/运动卡/run.js
// 数值说明：测试人物身高体重取自定义试算例（70 kg 等），期望额外消耗按定义 5.1～5.2 公式独立算后写死。
// 与参照试算脚本的逐天对照由验收脚本单独跑（测试套件本身完全自包含，不调用外部进程脚本）。

const h = require('../helpers');
const { assert, fs, path, ok, SKILL_DIR, runBw, suite } = h;
const targets = require(path.join(SKILL_DIR, 'scripts', 'lib', 'targets'));
const t = suite('BlueWeight 运动卡');
const test = t.test;

const BASE_NOW = '2026-12-04T10:00:00+08:00'; // 2026-12-04 周五，本周周一 2026-11-30
const REMINDER = '距上次力量测试满 4 周了，想测就说「做力量测试」。';
const DAILY_WALK = '日常走动已经算在每日目标里了，专门安排的运动再记。';
const FORBIDDEN = ['深蓝', '浅蓝', '燃烧', '赚到', '抵消', '掉肌肉', '偏弱', '健康科普', '诊疗建议', '升级'];

function exEnergy() { return require(path.join(SKILL_DIR, 'scripts', 'lib', 'exercise_energy')); }

function mk(root, tag) {
  const dir = path.join(root, tag);
  h.rmStable(dir);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function setupProfile(dir, o) {
  const opt = Object.assign({ sex: '女', h: 160, w: 70, activity: '没有规律运动', goal: '减重', now: BASE_NOW }, o || {});
  const targetW = opt.goal === '增重' ? opt.w + 5 : opt.goal === '维持' ? opt.w : opt.w - 10;
  ok([
    'profile', 'set', '--data-dir', dir,
    '--昵称', '运动测试', '--性别', opt.sex, '--出生年份', '1995',
    '--身高', String(opt.h), '--当前体重', String(opt.w), '--腰围', '80',
    '--运动习惯', opt.activity === '有规律运动' ? '规律运动' : '很少运动',
    '--活动档', opt.activity, '--目标方向', opt.goal, '--目标体重', String(targetW),
    '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无'
  ], { BWH_NOW: opt.now });
  return opt;
}

function exAdd(dir, lines, extraArgs, env) {
  const args = ['exercise', 'add', '--data-dir', dir];
  for (const line of Array.isArray(lines) ? lines : [lines]) args.push('--记录', line);
  if (extraArgs) args.push(...extraArgs);
  return ok(args, Object.assign({ BWH_NOW: BASE_NOW }, env || {}));
}

function exGuide(dir, extraArgs, env) {
  return ok(['exercise', 'guide', '--data-dir', dir, ...(extraArgs || [])], Object.assign({ BWH_NOW: BASE_NOW }, env || {}));
}

function ledgerDay(dir, date, env) {
  return ok(['ledger', '--data-dir', dir, '--日期', date], Object.assign({ BWH_NOW: BASE_NOW }, env || {}));
}

function allRecords(dir) {
  const p = path.join(h.ud(dir), 'data', '运动.jsonl');
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}

function readExDerived(dir) {
  return JSON.parse(fs.readFileSync(path.join(h.ud(dir), '派生', '运动.json'), 'utf8'));
}

function viewData(dir) {
  const code = fs.readFileSync(path.join(h.ud(dir), '派生', '查看页数据.js'), 'utf8');
  const win = {};
  new Function('window', code)(win);
  return win.BWH_VIEW_DATA;
}

function currentProfile(dir) {
  return h.runBw(['profile', 'get', '--data-dir', dir]).json.data.档案;
}

function assertCleanText(text, label) {
  for (const w of FORBIDDEN) {
    assert.strictEqual(String(text).includes(w), false, (label || '文案') + '里不应出现「' + w + '」：' + text);
  }
}

function isoAt(date, hhmm) { return date + 'T' + hhmm + ':00+08:00'; }

function addOn(dir, date, hhmm, line, extraArgs) {
  const iso = isoAt(date, hhmm || '18:30');
  return exAdd(dir, line, ['--发生时间', iso, '--时间来源', '用户说明', ...(extraArgs || [])], { BWH_NOW: iso });
}

function shiftDayStr(baseDate, offsetDays) {
  const d = new Date(baseDate + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function mealArgs(dir, meal, name, est, extra) {
  const [en, pr, ca, fa, fi] = est.map(String);
  return ['meal', 'add', '--data-dir', dir, '--餐次', meal, '--识别', name,
    '--能量', en, '--蛋白', pr, '--碳水', ca, '--脂肪', fa, '--膳食纤维', fi,
    '--来源', '文字', '--自检-触发第二次', 'false', '--份量状态', '完整', ...(extra || [])];
}

// 一周 4 次 40 分钟中等强度（160 折算分钟满 150）排在周一/二/四/六
function fullWeek(dir, mondayStr) {
  for (const off of [0, 1, 3, 5]) addOn(dir, shiftDayStr(mondayStr, off), '18:00', '有氧|快走|40|');
}

// ---------- 验收 1～2 ----------

test('验收1 + A5：只拍运动卡固定问句在路由表；不新建运动细则；卡表已开放、cards.json 为运动卡', (root) => {
  const skill = h.readSkill('SKILL.md');
  assert.ok(skill.includes('做运动记录，还是做力量测试？'), 'SKILL.md 路由里有逐字只拍卡问句');
  const rows = skill.split(/\r?\n/).filter((l) => l.startsWith('|') && l.includes('做运动记录，还是做力量测试？'));
  assert.strictEqual(rows.length, 1, '只拍卡问句只在路由表一行里');
  assert.ok(rows[0].includes('不跑命令'), '只拍卡那一行写明不跑命令');
  for (const sub of ['project', 'references']) {
    for (const name of fs.readdirSync(path.join(SKILL_DIR, sub))) {
      assert.strictEqual(name.includes('运动'), false, '不新建运动细则文件：' + name);
      const txt = h.readSkill(sub + '/' + name);
      assert.strictEqual(/BWH-BLUEWEIGHT-06/.test(txt), false, sub + '/' + name + ' 不重复写 06 卡编号');
      assert.strictEqual(txt.includes('运动记录卡'), false, sub + '/' + name + ' 不残留旧卡名「运动记录卡」');
    }
  }
  const cards = JSON.parse(h.readSkill('config/cards.json')).cards;
  const c6 = cards.find((c) => c.id === 'BWH-BLUEWEIGHT-06');
  assert.strictEqual(c6.name, '运动卡');
  assert.strictEqual(c6.phase, '本期');
  assert.ok(skill.includes('这项功能还在开发中，暂未覆盖：'), '未开放固定句保留（05 药物卡仍用）');
});

test('验收2：卡 + 运动截图直接记；截图印着昨天日期记昨天；手表千卡只照录不算消耗', (root) => {
  const dir = mk(root, 'd1');
  setupProfile(dir, { w: 70 });
  const r = exAdd(dir, '有氧|快走|40|', ['--时长来源', '截图', '--手表千卡', '280', '--发生时间', '2026-12-03T18:00:00+08:00', '--时间来源', '截图日期'], { BWH_NOW: '2026-12-04T09:00:00+08:00' });
  assert.strictEqual(r.已写入, 1);
  const rec = r.写入[0];
  assert.strictEqual(rec.类, '有氧');
  assert.strictEqual(rec.时长, 40);
  assert.strictEqual(rec.时长来源, '截图');
  assert.strictEqual(rec.手表千卡, 280);
  assert.strictEqual(rec.时间来源, '截图日期');
  const day = ledgerDay(dir, '2026-12-03');
  assert.strictEqual(day.运动额外消耗, 114, '按 MET 公式与次数系数算（114.33→114），不用手表千卡 280');
  assert.strictEqual(ledgerDay(dir, '2026-12-04').运动额外消耗, 0, '消耗不转到今天');
});

// ---------- 验收 3～5、15、21 ----------

test('验收3：快走 40 分钟 → 有氧/中/默认表不追问；24 系数首次 70%，减重线与超出线右移底线不动，回复贴模板', (root) => {
  const dir = mk(root, 'd2');
  setupProfile(dir, { w: 70, activity: '没有规律运动' });
  const base = ledgerDay(dir, '2026-12-04');
  const r = exAdd(dir, '有氧|快走|40|');
  assert.strictEqual(r.已写入, 1);
  assert.strictEqual(r.需要补充, undefined);
  const rec = r.写入[0];
  assert.strictEqual(rec.类, '有氧');
  assert.strictEqual(rec.强度, '中');
  assert.strictEqual(rec.强度来源, '默认表');
  const day = ledgerDay(dir, '2026-12-04');
  assert.strictEqual(day.运动额外消耗, 114, '(4.5-1)*70*40/60*0.7 = 114.33 银行家舍入为 114');
  assert.strictEqual(day.能量槽.所选.上沿 - base.能量槽.所选.上沿, 114, '减重线右移 114');
  assert.strictEqual(day.能量槽.档位.体重维持.上沿 - base.能量槽.档位.体重维持.上沿, 114, '超出线右移 114');
  assert.strictEqual(day.能量槽.不健康线, base.能量槽.不健康线, '底线不动');
  assert.strictEqual(day.能量槽.所选.下沿, base.能量槽.所选.下沿, '下沿不动');
  const txt = r.回复稿.join('\n');
  assert.ok(txt.includes('记下了：快走 40 分钟，中等强度，记在 12 月 4 日。'), '有氧模板前半句：' + txt);
  assert.ok(/今天多消耗约 \d+ 千卡，还能吃约 \d+ 千卡。不对可以改。/.test(txt), '有氧模板后半句：' + txt);
  assertCleanText(txt, '运动回复');
});

test('验收4：有规律运动者 150 内不加且说明已含；一次跨过 150 只超出部分减半乘系数', (root) => {
  const dir = mk(root, 'd3');
  setupProfile(dir, { w: 70, activity: '有规律运动' });
  const base = ledgerDay(dir, '2026-11-30');
  const r1 = addOn(dir, '2026-11-30', '07:30', '有氧|快走|40|');
  const d1 = ledgerDay(dir, '2026-11-30');
  assert.strictEqual(d1.运动额外消耗, 0, '有规律运动 150 分钟以内不另加');
  assert.strictEqual(d1.能量槽.所选.上沿, base.能量槽.所选.上沿);
  const t1 = r1.回复稿.join('\n');
  assert.ok(t1.includes('这周已经动了 40 分钟。每日目标里已经算进了规律运动，超过 150 分钟的部分会另外加。'), '已含规律运动话术：' + t1);
  // 周一 40 + 周二 120 = 160 折算分钟：超出 10 分钟，full=3.5*70*120/60=490，kc=490*(10/120)*0.5*0.8=16.333→16
  const r2 = addOn(dir, '2026-12-01', '18:30', '有氧|快走|120|');
  assert.strictEqual(r2.已写入, 1);
  const d2 = ledgerDay(dir, '2026-12-01');
  assert.strictEqual(d2.运动额外消耗, 16, '一次跨 150 只有超出 10 分钟减半再乘系数：' + d2.运动额外消耗);
  assert.ok(r2.回复稿.join('\n').includes('超过 150 分钟的部分另外加约'), '过 150 模板：' + r2.回复稿.join('\n'));
});

test('验收5：高强度间歇归有氧固定高；拉伸归辅助固定低且回复逐字模板', (root) => {
  const dir = mk(root, 'd4');
  setupProfile(dir);
  const r = exAdd(dir, ['有氧|高强度间歇|20|', '辅助|拉伸|15']);
  assert.strictEqual(r.已写入, 2);
  assert.strictEqual(r.写入[0].类, '有氧');
  assert.strictEqual(r.写入[0].强度, '高');
  assert.strictEqual(r.写入[0].强度来源, '固定');
  assert.strictEqual(r.写入[1].类, '辅助');
  assert.strictEqual(r.写入[1].强度, '低');
  assert.strictEqual(r.写入[1].强度来源, '固定');
  assert.ok(r.回复稿.some((s) => s === '记下了：拉伸 15 分钟，按低强度算。'), '辅助逐字回复：' + JSON.stringify(r.回复稿));
});

test('验收15：三天拉伸后第四天快走，快走按本周第一次 70% 算；拉伸不占次数但消耗照算', (root) => {
  const dir = mk(root, 'd5');
  setupProfile(dir);
  addOn(dir, '2026-11-30', '20:00', '辅助|拉伸|5');
  addOn(dir, '2026-12-01', '20:00', '辅助|拉伸|5');
  addOn(dir, '2026-12-02', '20:00', '辅助|拉伸|5');
  addOn(dir, '2026-12-03', '18:00', '有氧|快走|40|');
  const derived = readExDerived(dir);
  assert.strictEqual(derived.按天['2026-12-03'].额外千卡, 114, '快走按第 1 次 70%（114）');
  assert.ok(derived.按天['2026-11-30'].额外千卡 >= 2, '低强度消耗照算');
  assert.strictEqual(derived.本周.本周第几次, 1, '本周只计到第 1 次');
});

test('验收21：明说上下班走路/家务不写入只回固定句；「走路 20 分钟」照常记', (root) => {
  const dir = mk(root, 'd6');
  setupProfile(dir);
  const r1 = exAdd(dir, '有氧|上下班走路|20|', ['--日常走动', 'true']);
  assert.strictEqual(r1.已写入, 0);
  assert.deepStrictEqual(r1.回复稿, [DAILY_WALK]);
  const r2 = exAdd(dir, '辅助|做家务|30');
  assert.strictEqual(r2.已写入, 0);
  assert.strictEqual(allRecords(dir).length, 0);
  const r3 = exAdd(dir, '有氧|走路|20|');
  assert.strictEqual(r3.已写入, 1, '「走路」照常记');
  assert.strictEqual(r3.写入[0].强度, '低');
  assert.strictEqual(r3.写入[0].类型原文, '走路');
});

test('A1 一次问完：缺时长、表外强度与抗阻无动作时长同一批一次问完不写入', (root) => {
  const dir = mk(root, 'd7');
  setupProfile(dir);
  const r = exAdd(dir, ['有氧|快走||', '有氧|蹦床|20|', '抗阻|||']);
  assert.strictEqual(r.已写入, 0);
  assert.strictEqual(allRecords(dir).length, 0);
  const text = r.回复稿.join('\n');
  assert.ok(text.includes('练了多长时间？'), text);
  assert.ok(text.includes('练的时候能轻松说话，还是要停下来喘口气才能说？'), text);
  assert.ok(text.includes('做了哪些动作、几组？或者一共多长时间？'), text);
  const r2 = exAdd(dir, '有氧|蹦床|20|比较累');
  assert.strictEqual(r2.已写入, 1);
  assert.strictEqual(r2.写入[0].强度, '高');
  assert.strictEqual(r2.写入[0].强度来源, '用户说');
});

// ---------- 验收 6～8、19 ----------

test('验收6：抗阻三动作容量对、自重不混进公斤、组数推算时长；验收7 用户说了时长用用户的；只部位也记', (root) => {
  const dir = mk(root, 'd8');
  setupProfile(dir);
  const r = exAdd(dir, '抗阻||臀腿:深蹲:10:10x3;胸背:俯卧撑:自重:10x3;手臂:弯举:5:12x2');
  assert.strictEqual(r.已写入, 1);
  const rec = r.写入[0];
  assert.strictEqual(rec.时长, 20, '8 组 × 2.5 分钟 = 20');
  assert.strictEqual(rec.时长来源, '推算');
  assert.strictEqual(rec.强度, '中');
  assert.deepStrictEqual(rec.部位列表, ['臀腿', '胸背', '手臂']);
  assert.strictEqual(rec.动作列表.length, 3);
  assert.strictEqual(rec.动作列表[1].自重, true);
  assert.strictEqual(rec.动作列表[1].重量, null);
  const txt = r.回复稿.join('\n');
  assert.ok(txt.includes('深蹲 10 公斤 10 个 3 组'), txt);
  assert.ok(txt.includes('容量 420'), '公斤容量只算非自重：300 + 120 = 420：' + txt);
  assert.ok(txt.includes('约 20 分钟'), txt);
  assertCleanText(txt, '抗阻回复');

  const r2 = exAdd(dir, '抗阻|35|腿：弓步：自重：12X2');
  assert.strictEqual(r2.已写入, 1);
  assert.strictEqual(r2.写入[0].时长, 35);
  assert.strictEqual(r2.写入[0].时长来源, '用户说');
  assert.deepStrictEqual(r2.写入[0].部位列表, ['臀腿']);

  const r3 = exAdd(dir, '抗阻|30|练腿');
  assert.strictEqual(r3.已写入, 1, '只说练腿 30 分钟照记不追问');
  assert.deepStrictEqual(r3.写入[0].部位列表, ['臀腿']);
  assert.ok(!r3.写入[0].动作列表 || r3.写入[0].动作列表.length === 0);
});

test('验收8：一次命令带两行（跑步 20 分钟 + 练腿 30 分钟）写两条；单个 --记录 换行分隔也拆开', (root) => {
  const dir = mk(root, 'd9');
  setupProfile(dir);
  const r = exAdd(dir, ['有氧|跑步|20|', '抗阻|30|练腿']);
  assert.strictEqual(r.已写入, 2);
  assert.strictEqual(r.写入[0].类, '有氧');
  assert.strictEqual(r.写入[0].类型原文, '跑步');
  assert.strictEqual(r.写入[0].强度, '中');
  assert.strictEqual(r.写入[1].类, '抗阻');
  assert.deepStrictEqual(r.写入[1].部位列表, ['臀腿']);
  const r2 = exAdd(dir, '有氧|骑车|25|\n辅助|瑜伽|10', ['--确认重复', 'true']);
  assert.strictEqual(r2.已写入, 2);
});

test('验收19：同一天类型与时长都一样先问不写入；--确认重复 true 才写', (root) => {
  const dir = mk(root, 'd10');
  setupProfile(dir);
  exAdd(dir, '有氧|快走|40|');
  const r2 = exAdd(dir, '有氧|快走|40|');
  assert.strictEqual(r2.已写入, 0);
  assert.deepStrictEqual(r2.回复稿, ['今天已经记过一次一样的，是同一次吗？']);
  assert.strictEqual(allRecords(dir).length, 1);
  exAdd(dir, '有氧|快走|40|', ['--确认重复', 'true']);
  assert.strictEqual(allRecords(dir).length, 2);
});

// ---------- 验收 11、12、16：补记、撤销与更正 ----------

test('验收11 + 验收16：补记只改归属日账本；补记历史记录不回改周三周五已算消耗', (root) => {
  const dir = mk(root, 'd11');
  setupProfile(dir);
  addOn(dir, '2026-12-02', '18:00', '有氧|快走|40|');
  const beforeWed = ledgerDay(dir, '2026-12-02');
  const beforeFri = ledgerDay(dir, '2026-12-04');
  const rThu = exAdd(dir, '有氧|慢跑|30|', ['--发生时间', '2026-12-03T19:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-04T11:00:00+08:00' });
  assert.strictEqual(rThu.已写入, 1);
  assert.strictEqual(ledgerDay(dir, '2026-12-02').能量槽.所选.上沿, beforeWed.能量槽.所选.上沿, '周三上沿不变');
  assert.strictEqual(ledgerDay(dir, '2026-12-04').运动额外消耗, beforeFri.运动额外消耗, '周五额外消耗不变');
  assert.ok(ledgerDay(dir, '2026-12-03').运动额外消耗 > 0, '只加在周四账本');

  const dir2 = mk(root, 'd12');
  setupProfile(dir2);
  addOn(dir2, '2026-12-02', '18:00', '有氧|快走|40|');
  addOn(dir2, '2026-12-04', '18:00', '有氧|快走|40|');
  const wBefore = ledgerDay(dir2, '2026-12-02').运动额外消耗;
  const fBefore = ledgerDay(dir2, '2026-12-04').运动额外消耗;
  exAdd(dir2, '有氧|骑车|40|', ['--发生时间', '2026-11-30T07:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-05T10:00:00+08:00' });
  assert.strictEqual(ledgerDay(dir2, '2026-12-02').运动额外消耗, wBefore, '周三不变');
  assert.strictEqual(ledgerDay(dir2, '2026-12-04').运动额外消耗, fBefore, '周五不变');
});

test('验收12 + A1：更正时长/强度重算、改最近一条运动、撤销后当天上沿退回', (root) => {
  const dir = mk(root, 'd13');
  setupProfile(dir);
  const r = exAdd(dir, '有氧|快走|40|');
  const id = r.写入[0].id;
  const baseUp = ledgerDayBase(dir, '2026-12-04');
  assert.strictEqual(ledgerDay(dir, '2026-12-04').能量槽.所选.上沿, baseUp + 114);
  const c = ok(['correct', '--data-dir', dir, '--id', id, '--时长', '80'], { BWH_NOW: '2026-12-04T12:00:00+08:00' });
  assert.strictEqual(c.记录.时长, 80);
  const afterCorrect = ledgerDay(dir, '2026-12-04').运动额外消耗;
  assert.ok(afterCorrect > 114, '更正为 80 分钟消耗变大：' + afterCorrect);
  assert.strictEqual(ledgerDay(dir, '2026-12-04').能量槽.所选.上沿, baseUp + afterCorrect);
  const c2 = ok(['correct', '--data-dir', dir, '--最近', '运动', '--强度', '低'], { BWH_NOW: '2026-12-04T13:00:00+08:00' });
  assert.strictEqual(c2.记录.强度, '低');
  const u = ok(['correct', '--data-dir', dir, '--最近', '运动', '--撤销', 'true'], { BWH_NOW: '2026-12-04T14:00:00+08:00' });
  assert.strictEqual(u.撤销的类型, '运动');
  assert.strictEqual(ledgerDay(dir, '2026-12-04').运动额外消耗, 0);
  assert.strictEqual(ledgerDay(dir, '2026-12-04').能量槽.所选.上沿, baseUp, '撤销后当天上沿退回');
});

function ledgerDayBase(dir, date) {
  const slot = targets.computeTargets(currentProfile(dir), targets.loadCalc(SKILL_DIR));
  return slot.所选.上沿;
}

// ---------- 验收 9 + A2.5 + A6.3：换档、退档、自选与暂停 ----------

test('验收9：连续两周满 150 下周一走第 1 步并告知，之后每满一周走一步到第 4 步；过去天数系数不变、文案用步不用升级', (root) => {
  const dir = mk(root, 'd14');
  setupProfile(dir, { activity: '没有规律运动' });
  // 70kg 身高 160：24 系数 E1=1680（封顶表女 1700 不封），28 系数 E1=1960（封顶 2100 不封），差 280 每步 70
  fullWeek(dir, '2026-11-30');
  const rW1End = addOn(dir, '2026-12-06', '18:00', '辅助|拉伸|10');
  assert.strictEqual(rW1End.换档步, 0, '第一周满 150 后还不走第 1 步');
  fullWeek(dir, '2026-12-07');
  const rW3 = addOn(dir, '2026-12-14', '07:00', '有氧|快走|40|');
  assert.strictEqual(rW3.换档步, 1, 'W3 周一写入走第 1 步');
  const tW3 = rW3.回复稿.join('\n');
  assert.ok(tW3.includes('你最近每周都动满了 150 分钟，从今天起每日能量从约'), '换档句开头：' + tW3);
  assert.ok(tW3.includes('不想改就说「活动档先不变」。'), '换档句结尾');
  assert.strictEqual(ledgerDay(dir, '2026-12-14').能量槽.平衡热量, 1750, '第 1 步 E1 = 1680 + 280/4 = 1750');
  assert.strictEqual(ledgerDay(dir, '2026-12-13').能量槽.平衡热量, 1680, '已过去的日子系数不变');

  fullWeek(dir, '2026-12-14');
  const rW4 = addOn(dir, '2026-12-21', '07:00', '有氧|快走|40|');
  assert.strictEqual(rW4.换档步, 2, '第 2 步');
  assert.strictEqual(ledgerDay(dir, '2026-12-21').能量槽.平衡热量, 1820, '第 2 步 E1 = 1820');
  fullWeek(dir, '2026-12-21');
  const rW5 = addOn(dir, '2026-12-28', '07:00', '有氧|快走|40|');
  assert.strictEqual(rW5.换档步, 3, '第 3 步');
  assert.strictEqual(ledgerDay(dir, '2026-12-28').能量槽.平衡热量, 1890, '第 3 步 E1 = 1890');
  fullWeek(dir, '2026-12-28');
  const rW6 = addOn(dir, '2027-01-04', '07:00', '有氧|快走|40|');
  assert.strictEqual(rW6.换档步, 4, '第 4 步');
  assert.strictEqual(ledgerDay(dir, '2027-01-04').能量槽.平衡热量, 1960, '第 4 步 E1 = 1960');
  for (const s of [tW3, rW4.回复稿.join(''), rW5.回复稿.join(''), rW6.回复稿.join('')]) assertCleanText(s, '换档回复');
});

test('A6.3：补记上周凑满 150 从补记当天起换；撤销补记后步退回；A6.3 退档（连续两周不满每周退一步）', (root) => {
  const dir = mk(root, 'd15');
  setupProfile(dir, { activity: '没有规律运动' });
  fullWeek(dir, '2026-11-30');
  for (const d of ['2026-12-07', '2026-12-09', '2026-12-11']) addOn(dir, d, '18:00', '有氧|快走|40|');
  addOn(dir, '2026-12-12', '18:00', '有氧|快走|20|'); // W2 合计 140
  const r = exAdd(dir, '有氧|快走|20|', ['--发生时间', '2026-12-13T20:00:00+08:00', '--时间来源', '用户说明'], { BWH_NOW: '2026-12-14T09:00:00+08:00' });
  assert.strictEqual(r.换档步, 1, '补记让上周满 150 后换档：' + JSON.stringify(r.回复稿));
  assert.strictEqual(ledgerDay(dir, '2026-12-13').能量槽.平衡热量, 1680, '历史 12-13 平衡热量仍按旧档');
  assert.strictEqual(ledgerDay(dir, '2026-12-14').能量槽.平衡热量, 1750, '12-14 起按第 1 步');
  const target = allRecords(dir).find((x) => x.发生时间.slice(0, 10) === '2026-12-13');
  ok(['correct', '--data-dir', dir, '--id', target.id, '--撤销', 'true'], { BWH_NOW: '2026-12-14T10:00:00+08:00' });
  assert.strictEqual(currentProfile(dir).换档步 || 0, 0, '撤销后换档条件不再满足，步退回 0');

  // 退档路径：走到第 2 步后连续两周不满，下下次运动写入时重放链一次结算退回
  const dir2 = mk(root, 'd16');
  setupProfile(dir2);
  fullWeek(dir2, '2026-11-30');
  fullWeek(dir2, '2026-12-07');
  addOn(dir2, '2026-12-14', '07:00', '有氧|快走|40|'); // W3 周一 → 第 1 步
  fullWeek(dir2, '2026-12-14'); // W3 满 → 游标链 W4 起第 2 步
  // W4（12-21 起）与 W5（12-28 起）连续两周不满 150，只各记 10 分钟低强度
  addOn(dir2, '2026-12-21', '10:00', '辅助|拉伸|10');
  addOn(dir2, '2026-12-28', '10:00', '辅助|拉伸|10');
  const rBack = addOn(dir2, '2027-01-04', '10:00', '有氧|快走|20|'); // 2027-01-04 周一，已结算 W3/W4/W5
  // W3 满 → 第 2 步；W4 不满（down=1）停；W5 不满（down=2）退一步到第 1 步
  assert.strictEqual(rBack.换档步, 1, '连续两周不满退一步：' + JSON.stringify(currentProfile(dir2).换档步));
  assert.ok(rBack.回复稿.join('\n').includes('最近的运动记录不满 150 分钟，从今天起每日能量从约'), '退档逐字句：' + rBack.回复稿.join('\n'));
});

test('A2.5：建档自选「有规律运动」直接用 28 不自动退；「活动档先不变」写暂停快照冻结当前步', (root) => {
  const dir = mk(root, 'd17');
  setupProfile(dir, { activity: '有规律运动' });
  addOn(dir, '2026-11-30', '18:00', '辅助|拉伸|5');
  const r = addOn(dir, '2026-12-14', '18:00', '辅助|拉伸|5');
  assert.strictEqual(r.换档步, 4, '建档自选不自动退');
  assert.strictEqual(ledgerDay(dir, '2026-12-14').能量槽.平衡热量, 1960);

  const dir2 = mk(root, 'd18');
  setupProfile(dir2);
  fullWeek(dir2, '2026-11-30');
  fullWeek(dir2, '2026-12-07');
  assert.strictEqual(addOn(dir2, '2026-12-14', '08:00', '有氧|快走|40|').换档步, 1);
  const hRes = ok(['exercise', 'hold', '--data-dir', dir2], { BWH_NOW: '2026-12-14T09:00:00+08:00' });
  assert.ok(Array.isArray(hRes.回复稿) && hRes.回复稿.length === 1 && hRes.回复稿[0].length > 0);
  assert.strictEqual(currentProfile(dir2).自动换档暂停, true);
  fullWeek(dir2, '2026-12-14');
  assert.strictEqual(addOn(dir2, '2026-12-21', '08:00', '有氧|快走|40|').换档步, 1, '暂停后不再自动往上走');
});

// ---------- 验收 17、18：目标差异与单餐不受影响 ----------

test('验收17 + A2.3：增重目标不移线状态段不变且回复改口；维持只移上沿', (root) => {
  const dir = mk(root, 'd19');
  setupProfile(dir, { goal: '增重', w: 60, h: 160 });
  const before = ledgerDay(dir, '2026-12-04');
  const r = exAdd(dir, '有氧|快走|40|');
  const after = ledgerDay(dir, '2026-12-04');
  assert.strictEqual(after.运动额外消耗, Math.round(3.5 * 60 * 40 / 60 * 0.7)); // 140*0.7=98
  assert.strictEqual(after.能量槽.所选.上沿, before.能量槽.所选.上沿, '增重线不移');
  assert.strictEqual(after.面板.三条.能量.段, before.面板.三条.能量.段, '增重段不变');
  assert.ok(r.回复稿.join('\n').includes('可以相应多吃一点。'), r.回复稿.join('\n'));

  const dirM = mk(root, 'd20');
  setupProfile(dirM, { goal: '维持', w: 70, h: 160 });
  const bM = ledgerDay(dirM, '2026-12-04');
  exAdd(dirM, '有氧|快走|40|');
  const aM = ledgerDay(dirM, '2026-12-04');
  assert.strictEqual(aM.能量槽.所选.上沿 - bM.能量槽.所选.上沿, 114);
  assert.strictEqual(aM.能量槽.所选.下沿, bM.能量槽.所选.下沿, '维持下沿不动');
});

test('验收18：记运动再记午餐，午餐「这一餐槽」与对照组一致，能量句「还剩」变多', (root) => {
  const dir = mk(root, 'd21');
  setupProfile(dir, { w: 70 });
  const dirNo = mk(root, 'd22');
  setupProfile(dirNo, { w: 70 });
  exAdd(dir, '有氧|快走|40|');
  const a1 = mealArgs(dir, '午餐', '测试午餐', [650, 35, 80, 20, 6], ['--发生时间', '2026-12-04T12:00:00+08:00', '--时间来源', '用户说明']);
  const a2 = mealArgs(dirNo, '午餐', '测试午餐', [650, 35, 80, 20, 6], ['--发生时间', '2026-12-04T12:00:00+08:00', '--时间来源', '用户说明']);
  const r1 = ok(a1, { BWH_NOW: '2026-12-04T12:00:00+08:00' });
  const r2 = ok(a2, { BWH_NOW: '2026-12-04T12:00:00+08:00' });
  assert.deepStrictEqual(r1.这一餐.槽, r2.这一餐.槽, '单餐槽判断不变');
  const m1 = (r1.回复稿 || []).join('\n').match(/还剩约 (\d+) 千卡/);
  const m2 = (r2.回复稿 || []).join('\n').match(/还剩约 (\d+) 千卡/);
  assert.ok(m1 && m2, '能量句含还剩约：' + JSON.stringify(r1.回复稿));
  assert.strictEqual(Number(m1[1]) - Number(m2[1]), 110, '还剩多约 114（各自 10 取整差 110）');
});

// ---------- 力量测试（验收 10、20 + A3） ----------

test('验收20：坐立 9.0 → 9.8（持平基准不动）→ 10.6（退步 1.6 秒）逐字结尾提示', (root) => {
  const dir = mk(root, 'd23');
  setupProfile(dir);
  exAdd(dir, '测试|坐立|9.0');
  const r2 = exAdd(dir, '测试|坐立|9.8', null, { BWH_NOW: '2026-12-11T10:00:00+08:00' });
  assert.ok(r2.回复稿.join('\n').includes('这次没有退步。'), '0.8 秒持平：' + r2.回复稿.join(''));
  const r3 = exAdd(dir, '测试|坐立|10.6', null, { BWH_NOW: '2026-12-18T10:00:00+08:00' });
  const txt3 = r3.回复稿.join('\n');
  assert.ok(txt3.includes('坐立比上次慢了 1.6 秒，可以留意臀腿的力量训练和每餐蛋白。'), txt3);
  assertCleanText(txt3, '测试回复');
});

test('验收10 + A3：部分项目照记不追问握力；弯举容差 2 与换瓶数新起点；guide 首次全做法以后提示且带安全句', (root) => {
  const dir = mk(root, 'd24');
  setupProfile(dir, { sex: '女' });
  const g1 = exGuide(dir);
  const guide1 = Array.isArray(g1.回复稿) ? g1.回复稿.join('\n') : g1.回复稿;
  assert.ok(guide1.includes('双手交叉抱胸') && guide1.includes('30 秒'), guide1);
  assert.ok(guide1.includes('有疼痛、胸闷、头晕就停下'));
  assert.ok(!guide1.includes('握力计也') || !guide1.includes('请报握力'), '不追问握力');

  const r1 = exAdd(dir, '测试|坐立|9.2');
  assert.strictEqual(r1.已写入, 1);
  assert.ok(!r1.回复稿.join('').includes('握力'), r1.回复稿.join(''));

  const rTest = exAdd(dir, ['测试|弯举|18|1', '测试|握力|25|右手']);
  assert.strictEqual(rTest.已写入, 2);
  assert.strictEqual(rTest.写入[0].器械, '2升水瓶×1');
  assert.ok(rTest.写入[1].器械.includes('右手'));
  assert.strictEqual(rTest.写入[0].发生时间, rTest.写入[1].发生时间);
  assert.strictEqual(rTest.写入[0].记录时间, rTest.写入[1].记录时间);

  const rHold = exAdd(dir, '测试|弯举|20|1', null, { BWH_NOW: '2026-12-11T10:00:00+08:00' });
  assert.ok(rHold.回复稿.join('').includes('弯举 20 次，和上次持平'), rHold.回复稿.join(''));
  const rNew = exAdd(dir, '测试|弯举|12|2', null, { BWH_NOW: '2026-12-18T10:00:00+08:00' });
  assert.ok(rNew.回复稿.join('').includes('新起点'), rNew.回复稿.join(''));

  const g2 = exGuide(dir);
  const guide2 = Array.isArray(g2.回复稿) ? g2.回复稿.join('\n') : g2.回复稿;
  assert.ok(!guide2.includes('双手交叉抱胸'), '第二次只给提示');
  assert.ok(guide2.includes('有疼痛、胸闷、头晕就停下'));

  const g3 = exGuide(dir, ['--测试项', '握力']);
  const guide3 = Array.isArray(g3.回复稿) ? g3.回复稿.join('\n') : g3.回复稿;
  assert.ok(guide3.includes('测两次') && guide3.includes('握力计'), guide3);

  // 力量测试更正与撤销
  const tId = r1.写入[0].id;
  const tc = ok(['correct', '--data-dir', dir, '--id', tId, '--成绩', '9.6'], { BWH_NOW: '2026-12-12T10:00:00+08:00' });
  assert.strictEqual(tc.记录.成绩, 9.6);
  const tu = ok(['correct', '--data-dir', dir, '--id', tc.记录.id, '--撤销', 'true'], { BWH_NOW: '2026-12-13T10:00:00+08:00' });
  assert.strictEqual(tu.撤销的类型, '力量测试');
});

test('A3：满 4 周只在运动卡回复末尾提一次（记一餐与力量测试回复不提）', (root) => {
  const dir = mk(root, 'd25');
  setupProfile(dir);
  exAdd(dir, '测试|坐立|9.2', null, { BWH_NOW: '2026-11-06T09:00:00+08:00' });
  exAdd(dir, '有氧|快走|30|', null, { BWH_NOW: '2026-11-10T09:00:00+08:00' });
  const r1 = exAdd(dir, '有氧|快走|30|', ['--确认重复', 'true'], { BWH_NOW: '2026-12-04T09:00:00+08:00' });
  assert.ok(r1.回复稿[r1.回复稿.length - 1].endsWith(REMINDER), '跨线首条运动带提醒且在最末：' + JSON.stringify(r1.回复稿));
  const r2 = exAdd(dir, '有氧|快走|30|', ['--确认重复', 'true'], { BWH_NOW: '2026-12-05T09:00:00+08:00' });
  assert.ok(!r2.回复稿.join('').includes(REMINDER), '下一条不再重复提醒');
  const m = ok(mealArgs(dir, '午餐', '简餐', [500, 25, 60, 15, 5], ['--发生时间', '2026-12-04T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-04T12:05:00+08:00' });
  assert.ok(!JSON.stringify(m.回复稿).includes(REMINDER), '记一餐不带提醒');
  const rt = exAdd(dir, '测试|坐立|9.0', null, { BWH_NOW: '2026-12-06T09:00:00+08:00' });
  assert.ok(!rt.回复稿.join('').includes(REMINDER), '本次力量测试不附提醒');
});

// ---------- 知识卡派生与 A6.3 混合 ----------

test('验收22 + 定义8.4：一周两次散步一次抗阻 → 次数系数只到第 1 次；知识卡事实有氧 2 天抗阻 1 天不含千卡成绩', (root) => {
  const dir = mk(root, 'd26');
  setupProfile(dir);
  addOn(dir, '2026-11-30', '07:00', '有氧|散步|20|');
  addOn(dir, '2026-12-02', '07:00', '有氧|散步|25|');
  addOn(dir, '2026-12-03', '18:00', '抗阻||手臂:弯举:5:10x2');
  exAdd(dir, '测试|坐立|9.1');
  const d = readExDerived(dir);
  assert.strictEqual(d.本周.本周第几次, 1, '散步不占次数，一次抗阻算第 1 次');
  assert.strictEqual(d.知识卡事实.本周.有氧天数, 2);
  assert.strictEqual(d.知识卡事实.本周.抗阻天数, 1);
  assert.strictEqual(d.知识卡事实.是不是第一条运动记录, false, '已有 3 条运动，不是仅第一条');
  assert.ok(d.知识卡事实.第一条运动记录 && d.知识卡事实.第一条运动记录.id);
  const dirOne = mk(root, 'oneonly');
  setupProfile(dirOne);
  addOn(dirOne, '2026-12-04', '07:00', '有氧|快走|20|');
  assert.strictEqual(readExDerived(dirOne).知识卡事实.是不是第一条运动记录, true, '只有一条时成立');
  const kJson = JSON.stringify(d.知识卡事实);
  assert.ok(!kJson.includes('千卡') && !kJson.includes('9.1') && !kJson.includes('成绩'), kJson);
  assert.strictEqual(d.力量测试.坐立.最近方向, '首次');
  assert.ok(d.力量测试.坐立.下次测试日期);
});

test('A6.3：一天有氧加抗阻 → 次数算一次、两类天数各算一天', (root) => {
  const dir = mk(root, 'd27');
  setupProfile(dir);
  exAdd(dir, ['有氧|快走|30|', '抗阻|20|臀腿:深蹲:10:10x3']);
  const d = readExDerived(dir);
  assert.strictEqual(d.本周.本周第几次, 1);
  assert.strictEqual(d.知识卡事实.本周.有氧天数, 1);
  assert.strictEqual(d.知识卡事实.本周.抗阻天数, 1);
});

// ---------- 公式独立期望（多场景精确算） + 高折算 ----------

test('能量公式独立期望：高强度 1 分钟抵 2 分钟折算且 MET 8 使高 20 与中 40 额外相同；自重容量单独记', (root) => {
  const dir = mk(root, 'd28');
  setupProfile(dir, { w: 70 });
  // 高强度 20 分钟：full=(8-1)*70*20/60=163.333，计入150折算分钟=40，第1次系数0.7 → 114.33→114
  addOn(dir, '2026-11-30', '07:00', '有氧|快跑|20|');
  assert.strictEqual(ledgerDay(dir, '2026-11-30').运动额外消耗, 114);
  assert.strictEqual(readExDerived(dir).按天['2026-11-30'].计入150折算分钟, 40);
  // 对照中等 40 分钟：也是 114
  const dir2 = mk(root, 'd29');
  setupProfile(dir2, { w: 70 });
  addOn(dir2, '2026-11-30', '07:00', '有氧|快走|40|');
  assert.strictEqual(ledgerDay(dir2, '2026-11-30').运动额外消耗, 114);
});

// ---------- 验收 14、A4、页脚版本号、A6.5 字节账 ----------

test('验收13 + 验收14：回复无产品与禁用词；删掉派生重建逐字节一致', (root) => {
  const dir = mk(root, 'd30');
  setupProfile(dir);
  const r = exAdd(dir, ['有氧|快走|40|', '抗阻||臀腿:深蹲:10:10x3;臀腿:弓步:自重:12x2']);
  exAdd(dir, '测试|坐立|9.3');
  assertCleanText(r.回复稿.join('\n'), '运动回复');
  const derivedDir = path.join(h.ud(dir), '派生');
  const snap1 = h.readTree(derivedDir);
  h.rmStable(derivedDir);
  ok(['view', '--data-dir', dir], { BWH_NOW: BASE_NOW });
  const snap2 = h.readTree(derivedDir);
  assert.deepStrictEqual(snap2, snap1, '删掉派生重建逐字节一致');
});

test('A4 + 页脚版本号：page.运动 / 今天运动 / 面板基础.版本 / CARD_META 06 齐备且无产品禁用词', (root) => {
  const dir = mk(root, 'd31');
  setupProfile(dir);
  const pluginJson = JSON.parse(fs.readFileSync(path.join(SKILL_DIR, '..', '..', '.claude-plugin', 'plugin.json'), 'utf8'));
  exAdd(dir, '有氧|快走|40|');
  exAdd(dir, ['抗阻||臀腿:深蹲:10:10x3', '测试|坐立|9.0', '测试|弯举|18|1']);
  const v = viewData(dir);
  assert.strictEqual(v.面板基础 && v.面板基础.版本, pluginJson.version, '面板基础带版本号');
  assert.ok(v.今天运动 && v.今天运动.K > 0);
  assert.strictEqual(v.今天运动.文案, '今天运动多消耗约 ' + Math.round(v.今天运动.K / 10) * 10 + ' 千卡，已经加进还能吃的量');
  assert.ok(v.运动 && Array.isArray(v.运动.七天) && v.运动.七天.length === 7);
  assert.ok(Array.isArray(v.运动.部位) && v.运动.部位.length === 3);
  assert.ok(Array.isArray(v.运动.做法) && v.运动.做法.length === 3);
  assertCleanText(JSON.stringify(v.运动) + JSON.stringify(v.今天运动), '运动页数据');

  const dir2 = mk(root, 'd32');
  setupProfile(dir2);
  ok(mealArgs(dir2, '午餐', '简餐', [500, 25, 60, 15, 5], ['--发生时间', '2026-12-04T08:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: '2026-12-04T08:05:00+08:00' });
  const v2 = viewData(dir2);
  assert.ok(!v2.今天运动 || v2.今天运动.K === 0);
  assert.ok(v2.运动);

  const tpl = h.readSkill('templates/健康面板.html');
  assert.ok(tpl.indexOf('data-tab="weight"') < tpl.indexOf('data-tab="exercise"') && tpl.indexOf('data-tab="exercise"') < tpl.indexOf('data-tab="week"'), '运动标签在体重后');
  assert.ok(tpl.includes('id="tab-exercise"'));
  assert.ok(tpl.includes("id: '06'") && tpl.includes('运动卡'));
});

test('A6.5 字节账：运动文字记录默认精简输出字节不超过报体重', (root) => {
  const dir = mk(root, 'd33');
  setupProfile(dir);
  const rEx = runBw(['exercise', 'add', '--data-dir', dir, '--记录', '有氧|快走|40|'], { BWH_NOW: BASE_NOW }, true);
  assert.strictEqual(rEx.status, 0, rEx.stdout);
  const dirW = mk(root, 'd34');
  ok(['profile', 'set', '--data-dir', dirW, '--昵称', '体重测', '--性别', '女', '--出生年份', '1995', '--身高', '160', '--当前体重', '70', '--运动习惯', '少', '--目标体重', '60', '--过敏-乳', 'false', '--过敏-乳糖不耐受', 'false', '--过敏-大豆', 'false', '--过敏-其他', '无'], { BWH_NOW: BASE_NOW });
  const rW = runBw(['weight', 'add', '--data-dir', dirW, '--体重', '69.8', '--报数单位', 'kg', '--读数来源', '用户说'], { BWH_NOW: BASE_NOW }, true);
  assert.strictEqual(rW.status, 0, rW.stdout);
  const exBytes = Buffer.byteLength(rEx.stdout, 'utf8');
  const wBytes = Buffer.byteLength(rW.stdout, 'utf8');
  assert.ok(exBytes <= wBytes, `运动文字记录默认输出 ${exBytes} B 应不超过报体重 ${wBytes} B`);
});

// ---------- 提交前审查发现的边界回归（对应安全 / 换档试算 / 能量上沿 / 更正 / 排序 / 缓存） ----------

test('审查回归：--照片类别 拒绝非枚举与路径分隔符，不把照片写到日期目录外', (root) => {
  const dir = mk(root, 'c1');
  setupProfile(dir);
  const img = path.join(root, 'src_photo.jpg');
  fs.writeFileSync(img, h.makeJpeg('2026:12:04 08:00:00', 'cat1'));
  h.fail(['exercise', 'add', '--data-dir', dir, '--记录', '有氧|快走|30|中', '--照片', img, '--照片类别', '..\\..\\..\\escaped'], 'invalid_arg', { BWH_NOW: BASE_NOW });
  h.fail(['exercise', 'add', '--data-dir', dir, '--记录', '有氧|快走|30|中', '--照片', img, '--照片类别', '运动卡'], 'invalid_arg', { BWH_NOW: BASE_NOW });
  assert.strictEqual(allRecords(dir).length, 0, '非法照片类别未写入运动记录');
  const photos = require(path.join(SKILL_DIR, 'scripts', 'lib', 'photos'));
  assert.throws(() => photos.planPhoto(h.ud(dir), img, { date: '2026-12-04', hhmm: '0800', 类别: 'x/../../escape' }));
  assert.strictEqual(fs.readdirSync(path.join(h.ud(dir), '照片')).length, 0, '没有产生任何照片目录');
});

test('审查回归：stepEnergy 试算不被档案已有的换档步干扰', (root) => {
  const dir = mk(root, 'c2');
  setupProfile(dir);
  const exE = exEnergy();
  const calc = targets.loadCalc(SKILL_DIR);
  const cfg = exE.loadExerciseCfg(SKILL_DIR);
  const cleanProf = currentProfile(dir);
  const at1 = Object.assign({}, cleanProf, { 换档步: 1 });
  for (const target of [0, 1, 2, 3, 4]) {
    assert.strictEqual(exE.stepEnergy(at1, calc, target, cfg).E1, exE.stepEnergy(cleanProf, calc, target, cfg).E1, `试算第 ${target} 步 E1 只由参数 step 决定`);
  }
  assert.notStrictEqual(exE.stepEnergy(at1, calc, 2, cfg).E1, exE.stepEnergy(at1, calc, 1, cfg).E1, '第 1 步再升第 2 步的平衡热量应高于第 1 步');
});

test('审查回归：产品建议上沿校验叠加当天运动额外消耗（高于旧上沿低于新上沿通过，高于新上沿仍拒绝）', (root) => {
  const D = '2026-12-04';
  const calc = targets.loadCalc(SKILL_DIR);
  const dayEnergy = require(path.join(SKILL_DIR, 'scripts', 'lib', 'day_energy'));
  const q = require(path.join(SKILL_DIR, 'scripts', 'lib', 'query'));
  const params = require(path.join(SKILL_DIR, 'scripts', 'lib', 'params')).loadParams(SKILL_DIR);
  const content = targets.productContent(params, calc, '浅蓝', new Set());
  assert.ok(content && content.能量 > 0, '取到浅蓝单份能量');

  for (const mode of ['between', 'above']) {
    const dir = mk(root, mode === 'between' ? 'c3a' : 'c3b');
    setupProfile(dir);
    addOn(dir, D, '07:00', '有氧|快走|90|中');
    const all = q.withStatus(q.loadData(h.ud(dir)).records);
    const rawSlot = targets.computeTargets(q.profileOn(all, D), calc);
    const shifted = dayEnergy.slotWithExercise(all, D, rawSlot, calc);
    const K = shifted.所选.上沿 - rawSlot.所选.上沿;
    assert.ok(K >= 20, `90 分钟快走额外消耗 K=${K} 足够拉开上下沿差距`);
    const upperRaw = rawSlot.所选.上沿;
    const upperNew = shifted.所选.上沿;
    const targetTotal = mode === 'between' ? (upperRaw + (upperNew - upperRaw) * 0.5) : (upperNew + 50);
    const intakeE = Math.round(targetTotal - content.能量);
    ok(mealArgs(dir, '午餐', '审查边界餐', [intakeE, 30, 40, 10, 8], ['--发生时间', D + 'T12:00:00+08:00', '--时间来源', '用户说明']), { BWH_NOW: D + 'T12:30:00+08:00' });
    const sargs = ['suggest', 'add', '--data-dir', dir, '--归属日期', D, '--范围', '单餐', '--产品建议', '浅蓝:1', '--依据', '审查边界测试'];
    if (mode === 'between') {
      const r = runBw(sargs, { BWH_NOW: D + 'T13:00:00+08:00' });
      assert.strictEqual(r.status, 0, `已摄入+建议落在旧上沿与新上沿之间应通过，实际报错：${r.stdout.slice(0, 300)}`);
    } else {
      h.fail(sargs, 'band_upper', { BWH_NOW: D + 'T13:00:00+08:00' });
    }
  }
});

test('审查回归：同一批 --记录 内两条相同运动也走重复确认', (root) => {
  const dir = mk(root, 'c4');
  setupProfile(dir);
  const r1 = exAdd(dir, ['有氧|快走|40|', '有氧|快走|40|']);
  assert.strictEqual(r1.已写入, 0, '同批重复未确认时一条也不写');
  assert.strictEqual(allRecords(dir).length, 0);
  const r2 = exAdd(dir, ['有氧|快走|40|', '有氧|快走|40|'], ['--确认重复', 'true']);
  assert.strictEqual(r2.已写入, 2, '确认后同批两条都写入');
});

test('审查回归：运动与力量测试空更正（无实质改动）报 nothing_changed', (root) => {
  const dir = mk(root, 'c5');
  setupProfile(dir, { sex: '男' });
  exAdd(dir, '有氧|快走|40|中');
  exAdd(dir, '测试|弯举|20');
  const exId = allRecords(dir).filter((r) => r.类型 === '运动')[0].id;
  const tId = allRecords(dir).filter((r) => r.类型 === '力量测试')[0].id;
  h.fail(['correct', '--data-dir', dir, '--id', exId], 'nothing_changed');
  h.fail(['correct', '--data-dir', dir, '--id', tId], 'nothing_changed');
  h.fail(['correct', '--data-dir', dir, '--id', tId, '--成绩', '20'], 'nothing_changed');
  const r = ok(['correct', '--data-dir', dir, '--id', exId, '--时长', '45']);
  assert.ok(r.记录 && r.记录.时长 === 45, '真实改动仍能更正');
});

test('审查回归：男性 2 瓶弯举更正只给新成绩时沿用原瓶数，显式给瓶数才换器械', (root) => {
  const dir = mk(root, 'c6');
  setupProfile(dir, { sex: '男' });
  exAdd(dir, '测试|弯举|20');
  const old = allRecords(dir)[0];
  assert.strictEqual(old.器械, '2升水瓶×2', '男性默认 2 瓶');
  const r1 = ok(['correct', '--data-dir', dir, '--id', old.id, '--记录', '测试|弯举|22']);
  assert.strictEqual(r1.记录.器械, '2升水瓶×2');
  assert.strictEqual(r1.记录.器械键, '弯举瓶数:2');
  const r2 = ok(['correct', '--data-dir', dir, '--id', r1.记录.id, '--记录', '测试|弯举|24|1']);
  assert.strictEqual(r2.记录.器械, '2升水瓶×1');
});

test('审查回归：更正早期力量测试后「最近测试」和「下次测试日期」仍按测试发生日期取最新', (root) => {
  const dir = mk(root, 'c7');
  setupProfile(dir);
  addOn(dir, '2026-11-02', '08:00', '测试|坐立|22');
  addOn(dir, '2026-11-30', '08:00', '测试|坐立|18');
  const recs = allRecords(dir).filter((r) => r.类型 === '力量测试');
  const nov2 = recs.find((r) => r.发生时间.startsWith('2026-11-02'));
  const res = ok(['correct', '--data-dir', dir, '--id', nov2.id, '--成绩', '21'], { BWH_NOW: '2026-12-04T10:05:00+08:00' });
  assert.ok(res.记录.id, '更正成功');
  const der = JSON.parse(fs.readFileSync(path.join(h.ud(dir), '派生', '运动.json'), 'utf8'));
  assert.strictEqual(der.力量测试['坐立'].最近日期, '2026-11-30', '最近测试日期仍是 11-30，不因 12-04 更正了 11-02 的回退');
  assert.strictEqual(der.力量测试['坐立'].下次测试日期, '2026-12-28');
});

test('审查回归：运动记录 schema 校验失败时不落盘照片文件', (root) => {
  const dir = mk(root, 'c8');
  setupProfile(dir);
  const img = path.join(root, 'src_photo8.jpg');
  fs.writeFileSync(img, h.makeJpeg('2026:12:04 08:00:00', 'cat8'));
  h.fail(['exercise', 'add', '--data-dir', dir, '--记录', '有氧|快走|30|中', '--照片', img, '--发生时间', '2026-12-04T08:00:00+08:00', '--时间来源', '非法来源值'], 'schema_invalid', { BWH_NOW: BASE_NOW });
  const pdir = path.join(h.ud(dir), '照片');
  const allFiles = fs.existsSync(pdir) ? fs.readdirSync(pdir).flatMap((d) => fs.readdirSync(path.join(pdir, d))) : [];
  assert.deepStrictEqual(allFiles, [], '失败命令不应留下孤儿照片');
  assert.strictEqual(allRecords(dir).length, 0);
});

test('审查回归：day_energy 对同一数组原地追加新记录后不返回陈旧缓存', () => {
  const dayEnergy = require(path.join(SKILL_DIR, 'scripts', 'lib', 'day_energy'));
  const exE = exEnergy();
  const calc = targets.loadCalc(SKILL_DIR);
  const cfg = exE.loadExerciseCfg(SKILL_DIR);
  const date = '2026-12-02';
  const all = [{ 类型: '档案', 状态: '有效', 发生时间: date + 'T07:00:00+08:00', 记录时间: date + 'T07:00:00+08:00', 性别: '女', 出生年份: 1995, 身高: 160, 当前体重: 70, 活动系数: 24, 活动档: '没有规律运动' }];
  assert.strictEqual(dayEnergy.kOnDate(all, date, calc, cfg), 0);
  all.push({ 类型: '运动', 状态: '有效', 类: '有氧', 类型原文: '快走', 时长: 40, 时长来源: '用户说', 强度: '中', 强度来源: '用户说', 发生时间: date + 'T08:00:00+08:00', 记录时间: date + 'T09:00:00+08:00', 时间来源: '用户说明' });
  assert.ok(dayEnergy.kOnDate(all, date, calc, cfg) > 0, '原地 push 后 K 应立即大于 0');
});

test('数据导出包含可选的运动.jsonl（按范围切、无文件不带）', (root) => {
  const zlib = require('zlib');
  const readZip = (buf) => {
    const out = {};
    let off = 0;
    while (off + 30 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) {
      const compSize = buf.readUInt32LE(off + 18);
      const nameLen = buf.readUInt16LE(off + 26);
      const extraLen = buf.readUInt16LE(off + 28);
      const name = buf.slice(off + 30, off + 30 + nameLen).toString('utf8');
      const start = off + 30 + nameLen + extraLen;
      out[name] = zlib.inflateRawSync(buf.slice(start, start + compSize));
      off = start + compSize;
    }
    return out;
  };
  const d1 = mk(root, 'exp1');
  setupProfile(d1);
  addOn(d1, '2026-01-05', '08:00', '有氧|快走|30|');
  addOn(d1, '2026-12-04', '08:00', '有氧|快走|40|');
  addOn(d1, '2026-12-04', '08:30', '测试|坐立|22');
  const ex1 = ok(['export', '--data-dir', d1, '--起', '2026-12-01', '--止', '2026-12-31'], { BWH_NOW: BASE_NOW });
  const zip1 = readZip(fs.readFileSync(ex1.包));
  const entry = zip1['1-记录/data/运动.jsonl'];
  assert.ok(entry, '导出的 zip 应包含 1-记录/data/运动.jsonl（含运动与力量测试记录）');
  const text = entry.toString('utf8');
  assert.ok(text.includes('2026-12-04') && text.includes('快走'), '范围内的快走记录应导出');
  assert.ok(text.includes('力量测试') && text.includes('坐立'), '力量测试成绩应导出');
  assert.ok(!text.includes('2026-01-05'), '导出范围外的运动记录不应混入');
  const man = JSON.parse(zip1['manifest.json'].toString('utf8'));
  const listed = man.层['1-记录'].文件.find((f) => f.路径 === '1-记录/data/运动.jsonl');
  assert.ok(listed, 'manifest 的 1-记录 文件清单应列出 运动.jsonl');

  const d2 = mk(root, 'exp2');
  setupProfile(d2);
  const ex2 = ok(['export', '--data-dir', d2, '--起', '2026-12-01', '--止', '2026-12-31'], { BWH_NOW: BASE_NOW });
  const zip2 = readZip(fs.readFileSync(ex2.包));
  assert.ok(!zip2['1-记录/data/运动.jsonl'], '没有运动文件的用户导出包不带 运动.jsonl');
});

test('参数细节入返回/报错且 SKILL.md 净增 ≤900 B：格式提示与精简投影守卫', (root) => {
  const dir = mk(root, 'fmt1');
  setupProfile(dir);
  const e1 = h.fail(['exercise', 'add', '--data-dir', dir], 'missing_arg', { BWH_NOW: BASE_NOW });
  assert.ok(e1.详情 && e1.详情.格式 && e1.详情.格式.includes('个数x组数'), 'missing_arg 详情带 --记录 格式');
  assert.ok(e1.详情.格式.includes('抗阻') && e1.详情.格式.includes('测试'), '格式说明覆盖抗阻与测试');
  const e2 = h.fail(['exercise', 'add', '--data-dir', dir, '--记录', '快走40分钟'], 'invalid_arg', { BWH_NOW: BASE_NOW });
  assert.ok(e2.详情 && e2.详情.格式 && e2.详情.格式.includes('个数x组数'), '非法行首报错详情带格式');
  const miss = ok(['exercise', 'add', '--data-dir', dir, '--记录', '有氧|快走||'], { BWH_NOW: BASE_NOW });
  assert.strictEqual(miss.已写入, 0);
  assert.ok(miss.参数格式 && miss.参数格式.includes('个数x组数'), '缺项精简返回带 参数格式');
  const good = ok(['exercise', 'add', '--data-dir', dir, '--记录', '有氧|快走|40|'], { BWH_NOW: BASE_NOW });
  assert.strictEqual(good.已写入, 1);
  assert.strictEqual(good.参数格式, undefined, '成功精简返回不带 参数格式');

  const skill = h.readSkill('SKILL.md');
  const bytes = Buffer.byteLength(skill, 'utf8');
  assert.ok(bytes <= 14959, `SKILL.md ${bytes} B 超出 0.3.17(14059) + 900 上限 14959`);
  for (const s of ['运动卡', '运动截图', '做力量测试', '活动档先不变', '这周练得怎么样', '做运动记录，还是做力量测试？', "exercise add --记录 '有氧|快走|40|'"]) {
    assert.ok(skill.includes(s), 'SKILL.md 保留：' + s);
  }
});

test('部位别名补常见说法：说法2 首次原始 --记录 一次写入成功且三动作正确；免责豁免含运动和力量测试', (root) => {
  // 说法2 第 1 次调用原样 --记录（2026-12-23 会话事件原话逐字）
  const dir = mk(root, 'replay');
  setupProfile(dir, { activity: '有规律运动' });
  const r = exAdd(dir, '抗阻||下肢:深蹲:20:12x3;上肢:俯卧撑:自重:10x3;背部:划船:15:12x3', [], { BWH_NOW: '2026-12-07T11:00:00+08:00' });
  assert.strictEqual(r.已写入, 1, '原样重放应一次写入成功：' + JSON.stringify(r.回复稿));
  const rows = allRecords(dir).filter((x) => x.状态 === '有效');
  assert.strictEqual(rows.length, 1, '无重复写入，运动.jsonl 仅 1 行有效记录');
  const rec = rows[0];
  assert.strictEqual(rec.类, '抗阻');
  assert.strictEqual(rec.时长, 22.5, '9 组 × 2.5 = 22.5 分钟');
  assert.strictEqual(rec.时长来源, '推算');
  assert.strictEqual(rec.类型原文, '臀腿、手臂、胸背', '原命令三格部位原文 下肢/上肢/背部 分别归一为 臀腿/手臂/胸背');
  assert.deepStrictEqual(rec.部位列表, ['臀腿', '手臂', '胸背']);
  assert.deepStrictEqual(rec.动作列表, [
    { 部位: '臀腿', 动作: '深蹲', 重量: 20, 自重: false, 个数: 12, 组数: 3 },
    { 部位: '手臂', 动作: '俯卧撑', 重量: null, 自重: true, 个数: 10, 组数: 3 },
    { 部位: '胸背', 动作: '划船', 重量: 15, 自重: false, 个数: 12, 组数: 3 }
  ]);

  const CASES = [
    ['背部', '胸背'], ['胸部', '胸背'], ['腹部', '胸背'], ['胸肌', '胸背'], ['腹肌', '胸背'], ['背阔肌', '胸背'],
    ['臀部', '臀腿'], ['大腿', '臀腿'], ['小腿', '臀腿'], ['臀大肌', '臀腿'],
    ['肩部', '手臂'], ['肩膀', '手臂'], ['前臂', '手臂'], ['三角肌', '手臂'],
    ['二头肌', '手臂'], ['三头肌', '手臂'], ['肱二头肌', '手臂'], ['肱三头肌', '手臂']
  ];
  CASES.forEach(([alias, part], i) => {
    const d = mk(root, 'alias' + i);
    setupProfile(d);
    const out = exAdd(d, '抗阻|20|' + alias + ':测试动作:自重:10x2');
    assert.strictEqual(out.已写入, 1, '别名「' + alias + '」应直接写入：' + JSON.stringify(out.回复稿));
    assert.deepStrictEqual(out.写入[0].部位列表, [part], '别名「' + alias + '」归属 ' + part);
    assert.strictEqual(out.写入[0].动作列表[0].部位, part);
  });

  // 已有别名跳过不重复，且归属不变
  const cfg = JSON.parse(h.readSkill('config/exercise.json'));
  for (const p of cfg.抗阻部位) {
    const list = cfg.部位别名[p];
    assert.strictEqual(new Set(list).size, list.length, '部位别名不得有重复项：' + p);
  }
  assert.strictEqual(cfg.部位别名['臀腿'].filter((x) => x === '腿部').length, 1);
  assert.strictEqual(cfg.部位别名['手臂'].filter((x) => x === '手臂').length, 1);

  // 归属不明确的说法不写入、不硬归桶
  const ambDir = mk(root, 'ambig');
  setupProfile(ambDir);
  for (const w of ['腰部', '下半身', '全身']) {
    const miss = exAdd(ambDir, '抗阻|20|' + w + ':测试动作:自重:10x2');
    assert.strictEqual(miss.已写入, 0, '归属不明确的「' + w + '」不应直接写入');
  }

  const skill = h.readSkill('SKILL.md');
  assert.ok(skill.includes('记一餐、运动、力量测试和知识卡的回复不带免责声明'), '常驻回复结构免责声明豁免记运动、力量测试和知识卡（裁定④ 2026-12-24）');
});

t.done();
