'use strict';
// 测试 worker 线程入口：以收集模式加载套件文件拿到用例函数，再跑协调器分给本 worker 的下标。
// 每个用例独立临时目录、跑完清理；结果通过消息逐条发回主线程，由主线程按原顺序统一打印。
const { parentPort, workerData } = require('worker_threads');
const h = require('./helpers');

require(workerData.suiteFile);

const list = h.getCollectList();
for (const idx of workerData.indices) {
  const item = list[idx];
  if (!item) {
    parentPort.postMessage({ type: 'case', index: idx, result: { ok: false, message: 'worker 内未找到该下标的用例', stack: '' } });
    continue;
  }
  const result = h.runOneCase(item.fn);
  parentPort.postMessage({ type: 'case', index: idx, result });
}
parentPort.postMessage({ type: 'done' });
