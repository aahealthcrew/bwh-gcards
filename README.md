# bwh-gcards · BWHcards 健康卡片插件市场

拍卡片记录饮食、体重和产品打卡，本地生成饮食反馈。这是 **BWHcards** 的 Claude Code 插件市场仓库，当前包含首期子项目 **BlueWeight**。

## 是什么

- **BWHcards**：一套健康管理卡片体系。用户把卡片拍照发给 Claude Code 里的智能体，智能体按对应卡片的细则记录、评估、反馈。
- **BlueWeight**（首期）：记一餐、产品打卡、记体重、建档，全都由一个本地脚本（`bw`）落到你自己的硬盘上，并生成一个本地健康面板页面。
- **本地优先**：所有数据只存在你自己的电脑上，插件脚本不联网、无遥测。

## 卡片

| 编号 | 卡 | 状态 |
|---|---|---|
| BWH-BLUEWEIGHT-00 | 启动卡 | 引导用 |
| BWH-BLUEWEIGHT-01 | 身份卡（建档） | 已开放 |
| BWH-BLUEWEIGHT-02 | 营养卡（记一餐 / 全天 / 周分析） | 已开放 |
| BWH-BLUEWEIGHT-03 | 深蓝卡（产品打卡） | 已开放 |
| BWH-BLUEWEIGHT-04 | 浅蓝卡（产品打卡） | 已开放 |
| BWH-BLUEWEIGHT-05 | 药物卡 | 二期 |
| BWH-BLUEWEIGHT-06 | 运动记录卡 | 二期 |
| BWH-BLUEWEIGHT-07 | 体重卡 | 已开放 |

## 安装

写给用户，也写给 AI 助手：下面三种方式任选其一，装进所用助手的技能目录。

1. **SkillHub（推荐）**：在 [SkillHub](https://skillhub.cn) 搜索 `bwh-blueweight`（发布者 BlueWellnessHub），或者直接对助手说一句「从 SkillHub 安装 bwh-blueweight」。
2. **从 GitHub 手动安装**：把本仓库 `plugins/bwh-blueweight/skills/bwh-blueweight/` **整个文件夹**复制到所用助手的技能目录。常见位置：Claude Code `~/.claude/skills/`、Cursor `~/.cursor/skills/`、Codex `~/.codex/skills/`、Gemini CLI `~/.gemini/skills/`；其他助手（WorkBuddy 等）以各自的说明为准。各工具的技能目录位置以官方文档为准。
3. **Claude Code 插件**：在 Claude Code 会话里执行：

   ```
   claude plugin marketplace add aahealthcrew/bwh-gcards
   claude plugin install bwh-blueweight@bwh-gcards
   ```

**前提**：本机有 Node.js 18 或更高（记录脚本只用 Node 自带模块，没有 npm 依赖）。

**装好以后**：按所用助手的方式刷新技能或新开一个对话，然后拍**身份卡**照片开始建档；拍**营养卡**记一餐；拍**深蓝卡 / 浅蓝卡**做产品打卡；拍**体重卡**记体重。记录写入成功后，健康面板（本地 HTML）会自动更新，路径由助手告诉你。

## 数据只存本地

- 默认数据目录：`~/BWH健康记录`（Windows 为 `C:\Users\<用户名>\BWH健康记录`），可在技能目录的 `config/settings.json` 里改。
- 插件脚本零网络请求、零依赖、无遥测；健康面板是本地 HTML 文件，用本机浏览器打开。
- 详情见 [PRIVACY.md](PRIVACY.md)。

## 免责声明

本项目内容为**健康科普，不构成诊疗建议**。本工具不做用药决策，不替代医生或营养师；如有身体不适或疑问，请及时就医。

## 开发

测试套件（只写系统临时目录，不动数据目录）：

```
node tests/run.js
node tests/营养卡/run.js
node tests/单餐回复稿/run.js
node tests/第二期/run.js
```

## License

代码 MIT；卡面与美术素材 CC BY-NC 4.0；内嵌字体按各自开源字体许可（见 `plugins/bwh-blueweight/assets/fonts/LICENSE`）。分界详见 [LICENSE](LICENSE)。

© 2026 BlueWellnessHub
