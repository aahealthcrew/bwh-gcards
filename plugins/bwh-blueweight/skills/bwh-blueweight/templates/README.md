# templates/

放派生文件的模板（开发说明 v1.1 第 11、12 节；v1.2 增量第 5 条）。

| 文件 | 用途 | 状态 |
|---|---|---|
| `查看记录.html` | 离线查看页静态 HTML 模板。不引外链，由 `scripts/bw.js view` 把从 `data/` 算出的数据嵌进 `bwh-data` 槽位，生成用户数据目录下的 `查看记录.html` | 可用 |

说明：数据记录已经由 Markdown 改为 JSONL（v1.2 增量第 1、2 条），不再使用 Markdown 记录模板；字段规格统一在 `config/schema.json`。
查看页现在是无外链的素面静态页；页面视觉规范（`style_lib/`）留到第 7 步再套用。
