#!/usr/bin/env node
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
'use strict';
// 知识卡面板写入服务的守护进程（0.3.18 B1）。由 bw serve / 打开或生成健康面板时顺带拉起：
// detached + stdio ignore，不依赖对话进程存亡（B1 实测②）；空闲自动退出，不常驻、不开机自启。
// 参数（都由父进程传）：--root-dir --user-dir --skill-dir --用户键 [--用户码] [--用户数] [--空闲毫秒] [--端口]
// 已经有活着的实例就静默退出（复用）。

const serve = require('./lib/serve');

function argOf(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0 || i + 1 >= process.argv.length) return def;
  return process.argv[i + 1];
}

const opts = {
  rootDir: argOf('root-dir'),
  userDir: argOf('user-dir'),
  skillDir: argOf('skill-dir'),
  userKey: argOf('用户键'),
  userCode: argOf('用户码') || null,
  userCount: Number(argOf('用户数', '1')) || 1,
  idleMs: Number(argOf('空闲毫秒', '0')) || undefined,
  port: Number(argOf('端口', '0')) || 0
};
for (const k of ['rootDir', 'userDir', 'skillDir', 'userKey']) {
  if (!opts[k]) {
    process.stderr.write('serve-child: 缺参数 --' + k + '\n');
    process.exit(2);
  }
}

serve.runDaemon(opts).then((r) => {
  if (r.复用) process.exit(0); // 已有实例在跑：静默退出
}).catch((e) => {
  process.stderr.write('serve-child: ' + String((e && e.stack) || e) + '\n');
  process.exit(1);
});
