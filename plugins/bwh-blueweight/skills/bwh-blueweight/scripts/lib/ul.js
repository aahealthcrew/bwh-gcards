// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// UL 核对的架子。
// 分期：`bw check-ul`（营养卡）是首期命令。代码已经写好、测试能过。
// UL 和产品每份含量从 config/ul.json、config/calc.json 读。没制定 UL 的项（config/ul.json 的「未制定UL」）不比较；
// 读不到的占位值输出 null 加「暂未覆盖」，不报错。
// 比较对象：产品（已服用 + 已建议 + 计划）+ 用户已有补剂。不计食物。未制定 UL 的项不比较。

const q = require('./query');
const ledger = require('./ledger');
const { productContent, loadCalc } = require('./targets');
const path = require('path');

function round(x) {
  return Math.round(x * 1e4) / 1e4;
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

// 某一天的 UL 核对结果
function checkUl(all, date, params, ul) {
  const productCounts = ledger.productCounts(all, date);
  const totals = ledger.productTotals(productCounts);
  const supplements = q.supplementsOn(all, date);
  const missing = new Set();
  const calc = process.env.BWH_PARAMS_FILE ? null : loadCalc(path.resolve(__dirname, '../..'));
  const content = {};
  for (const p of ledger.PRODUCTS) content[p] = productContent(params, calc, p, missing);
  const noUl = Array.isArray(ul.未制定UL) ? ul.未制定UL : [];

  const rows = [];
  for (const [name, spec] of Object.entries(ul.营养素 || {})) {
    if (noUl.includes(name)) {
      rows.push({ 营养素: name, 处理: '不比较', 原因: '未制定 UL' });
      continue;
    }
    let limit = spec.UL;
    if (limit === null || limit === undefined) {
      missing.add('UL·' + name);
      limit = null;
    }
    let fromProduct = 0;
    let known = true;
    for (const p of ledger.PRODUCTS) {
      const c = content[p];
      if (c === null) {
        known = false;
        break;
      }
      fromProduct += totals[p] * num(c[name]);
    }
    let fromSupplements = 0;
    for (const s of supplements) {
      const item = (Array.isArray(s.主要成分) ? s.主要成分 : []).find((i) => i && i.名称 === name);
      if (item) fromSupplements += num(item.每份含量) * num(s.每日用量);
    }
    fromSupplements = round(fromSupplements);
    const total = known ? round(fromProduct + fromSupplements) : null;
    const over = total !== null && limit !== null ? total > limit : null;
    rows.push({
      营养素: name,
      单位: spec.单位 === undefined ? null : spec.单位,
      UL: limit,
      产品: known ? round(fromProduct) : null,
      补剂: fromSupplements,
      合计: total,
      是否超过: over,
      状态: over === null ? '暂未覆盖' : over ? '超过' : '未超过'
    });
  }

  return {
    日期: date,
    说明: '这项核对没有算食物，实际摄入会更高。',
    产品份数: productCounts,
    补剂: supplements.map((s) => ({ id: s.id, 名称: s.名称, 每日用量: s.每日用量, 用量单位: s.用量单位 })),
    补剂说明: supplements.length ? null : '没有补剂记录，按「无」计算；回复里要注明这一点。',
    逐项: rows,
    暂未覆盖: [...missing].sort()
  };
}

module.exports = { checkUl };
