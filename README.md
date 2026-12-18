# BlueWeight · 拍卡片的体重管理工具 / A Card-Based Weight Management Tool

[中文](#中文) · [English](#english)

<p>
  <img src="plugins/bwh-blueweight/assets/cards/BWH-BLUEWEIGHT-00.jpg" width="160" alt="启动卡 Starter card">
  <img src="plugins/bwh-blueweight/assets/cards/BWH-BLUEWEIGHT-02.jpg" width="160" alt="营养卡 Meal card">
  <img src="plugins/bwh-blueweight/assets/cards/BWH-BLUEWEIGHT-07.jpg" width="160" alt="体重卡 Weight card">
  <img src="plugins/bwh-blueweight/assets/cards/BWH-BLUEWEIGHT-08.jpg" width="160" alt="健康面板卡 Dashboard card">
</p>

> **仅限个人非商业使用 · For personal, non-commercial use only**
>
> 代码按 [PolyForm Noncommercial 1.0.0](LICENSES/PolyForm-Noncommercial-1.0.0.md)，卡面、文字和知识内容按 [CC BY-NC 4.0](LICENSES/CC-BY-NC-4.0.txt)。个人自用、学习研究、公益和教育机构使用都可以；收费服务、放进付费产品、企业拿来做营利业务等商业用途，需要先取得我们的书面授权。详见 [LICENSE](LICENSE)。
>
> Code is licensed under [PolyForm Noncommercial 1.0.0](LICENSES/PolyForm-Noncommercial-1.0.0.md); card designs, text and knowledge content under [CC BY-NC 4.0](LICENSES/CC-BY-NC-4.0.txt). Personal use, study and research, and use by charities and educational institutions are welcome. Any commercial use, such as paid services, inclusion in paid products, or use in a for-profit business, requires our written permission first. See [LICENSE](LICENSE).

---

<a id="中文"></a>

## 中文

**用几张实体卡片 + 一个本地健康面板，把每天吃了什么、体重多少记下来，看清自己离目标还差什么。**

BlueWeight 是 BWHcards 健康卡片的第一套，做成了一个 AI 助手技能（技能名 `bwh-blueweight`）。你不用填表、不用记卡路里：吃饭前拍一下饭菜，称完体重说一句数，助手就帮你记好，并告诉你这一餐哪些够了、哪些还差。所有记录只存在你自己的电脑上。

### 它怎么帮你管体重

体重管理靠的是每天的小事：吃得够不够、吃得多不多、体重往哪个方向走。BlueWeight 把这几件事拆成「记」和「看」两步：

- **记**：每顿饭拍营养卡，每次称重拍体重卡。拍一张、说一句就记好了，不用打开任何 App。
- **看**：想看自己的状态，拍健康面板卡。助手打开本地的健康面板，告诉你今天能量、蛋白、膳食纤维三项各到了哪里，也能看营养和体重的历史记录。

建档时你会定一个目标体重和一个节奏，之后每一餐的反馈都按这个目标来算。

### 三分钟上手

#### 第一步：安装（拍启动卡）

把启动卡（BWH-BLUEWEIGHT-00）拍下来发给你的 AI 助手，或者直接把这句话发给它：

> 请根据 https://skillhub.cn/install/skillhub.md，安装 @user_a85cb51f/bwh-blueweight

装不上的话，换这句：

> 请按 github.com/aahealthcrew/bwh-gcards 的说明，安装 bwh-blueweight

安装前助手会先问你同不同意。装好后按提示刷新技能或新开一个对话。

#### 第二步：建档（两轮问答）

装好后对助手说一句「装好了」，它会直接给你建档，一共两轮：

1. **第一轮**：怎么称呼你、性别、出生年份、身高、当前体重、目标体重。
2. **第二轮**：
   - 平时有没有规律运动（每周中等强度运动累计 150 分钟以上算「有」）；
   - 选一个节奏。助手会按你的情况列出 A / B / C 三档，每档写着「每天少吃约多少千卡」和执行难度（较低、中等、较高），选一个就行，之后随时可以改。

   如果你的目标是维持或增重，就不选节奏，助手只问你想维持还是增重。

建档不算体质指数，也不评价你的目标定得快还是慢。

#### 第三步：日常使用

| 什么时候 | 拍哪张卡 | 怎么做 |
|---|---|---|
| 每顿饭，加餐也算 | **营养卡** 02 | 吃之前先拍饭菜，有空时把这张卡和饭菜照片一起发给助手。可以补一句「这是午饭」「米饭剩了一半」。几餐、一整天的照片也可以一起发；没拍到饭菜，就发这张卡说说吃了什么 |
| 每次称完体重 | **体重卡** 07 | 拍下这张卡，再说一句「今天 ＿＿ 公斤」。量了体脂率顺口说一句就行。每次在差不多的时间称，前后更好比 |
| 想看看自己的状态 | **健康面板卡** 08 | 只发这张卡：看今天的营养进度。也可以说「看营养和体重记录」，或者「看明天的调整建议」（按近 7 天的记录算） |
| 每喝一份深蓝 / 浅蓝 | **深蓝卡** 03 / **浅蓝卡** 04 | 喝一份，拍一次。不是刚喝的就说一句「早上 8 点喝的」；拍多了说「撤销」 |

记一餐以后，助手会告诉你这一餐哪些够了、哪些还差，必要时提一句这一餐要不要补一份深蓝。想看完整的情况，再拍健康面板卡。

**几条小规矩**

- 记录卡只管记，面板卡只管看。只发营养卡，助手会问「这一餐吃了什么」；只发体重卡，助手会问「今天多少公斤」。
- 不用说「今天就这些了」，记录按时间段自动统计。
- 不拍卡也行：直接说「打开健康面板」「最近体重怎么样」，助手照样回答。
- 想改档案直接说，比如「目标体重改成 ＿＿ 公斤」「把头像换成小猫」。

#### 家里不止一个人用

每人一张**身份卡**（BWH-BLUEWEIGHT-01），写上自己的昵称拍给助手：

- 新的昵称：给这个人新建一份档案（同样两轮问答）；
- 已有的昵称：换成这个人来记录。

换人只认身份卡，口头说「换成某某」不会切换，免得记错人。

### 健康面板

健康面板是一个本地网页文件（`健康面板.html`），在你自己的电脑上用浏览器打开。每次记录成功后它会自动更新，路径由助手告诉你。

面板里能看到今天的营养进度、体重变化、营养和体重的记录，以及全套卡片的说明。面板上的数都是估算，都带「约」字。

### 全部卡片

| 编号 | 卡 | 用来做什么 | 状态 |
|---|---|---|---|
| BWH-BLUEWEIGHT-00 | 启动卡 | 安装，并建好第一个人的档案 | 已开放 |
| BWH-BLUEWEIGHT-01 | 身份卡 | 新增家人、换人记录 | 已开放 |
| BWH-BLUEWEIGHT-02 | 营养卡 | 记一餐 | 已开放 |
| BWH-BLUEWEIGHT-03 | 深蓝卡 | 蛋白补充产品打卡（含乳） | 已开放 |
| BWH-BLUEWEIGHT-04 | 浅蓝卡 | 碳水与膳食纤维补充产品打卡 | 已开放 |
| BWH-BLUEWEIGHT-05 | 药物卡 | 预留 | 二期 |
| BWH-BLUEWEIGHT-06 | 运动记录卡 | 预留 | 二期 |
| BWH-BLUEWEIGHT-07 | 体重卡 | 记体重 | 已开放 |
| BWH-BLUEWEIGHT-08 | 健康面板卡 | 看状态、看记录、看明天的调整建议 | 已开放 |

卡面图在 [`plugins/bwh-blueweight/assets/cards/`](plugins/bwh-blueweight/assets/cards/)，可以打印出来用，也可以直接拍屏幕上的图。

### 安装（详细）

写给用户，也写给 AI 助手：下面三种方式任选其一。

1. **SkillHub（推荐）**：请根据 https://skillhub.cn/install/skillhub.md，安装 @user_a85cb51f/bwh-blueweight。
2. **从 GitHub 手动安装**：把本仓库 `plugins/bwh-blueweight/skills/bwh-blueweight/` **整个文件夹**复制到所用助手的技能目录。常见位置：Claude Code `~/.claude/skills/`、Cursor `~/.cursor/skills/`、Codex `~/.codex/skills/`、Gemini CLI `~/.gemini/skills/`；其他助手（WorkBuddy 等）以各自的说明为准。各工具的技能目录位置以官方文档为准。
3. **Claude Code 插件**：在 Claude Code 会话里执行：

   ```
   claude plugin marketplace add aahealthcrew/bwh-gcards
   claude plugin install bwh-blueweight@bwh-gcards
   ```

**前提**：本机有 Node.js 18 或更高（记录脚本只用 Node 自带模块，没有 npm 依赖）。

**装好以后**：按所用助手的方式刷新技能或新开一个对话，然后说一句「装好了」开始建档。

### 数据只存本地

- 默认数据目录：`~/BWH健康记录`（Windows 为 `C:\Users\<用户名>\BWH健康记录`），可在技能目录的 `config/settings.json` 里改。多人使用时按人分开存放。
- 插件脚本零网络请求、零依赖、无遥测；健康面板是本地 HTML 文件，用本机浏览器打开。
- 你发给助手的照片和文字，会由你所用的 AI 助手处理，这部分受你和该服务之间条款的约束。
- 删除数据目录即删除全部记录；卸载插件不会动这个目录。
- 详情见 [PRIVACY.md](PRIVACY.md)。

### 请注意

- 本项目内容为**健康科普，不构成诊疗建议**。BlueWeight 是记录和饮食参考工具，不承诺减重效果，不做用药决策，不替代医生或营养师。
- 所有能量、营养数字都是根据照片和描述做的估算，仅供参考。
- 深蓝含乳，对乳制品过敏的请不要饮用；告诉过助手自己乳过敏的，助手不会再建议深蓝，但拍了深蓝卡仍会照实记录，并提醒「档案里标了乳过敏，深蓝含乳。」
- 怀孕、哺乳、正在治疗慢性病或用药的人，开始控制饮食前请先咨询医生。身体不适请及时就医。

---

<a id="english"></a>

## English

**A few physical cards plus a local health dashboard: log what you eat and what you weigh each day, and see how far you are from your goal.**

BlueWeight is the first set of BWHcards health cards, packaged as an AI assistant skill (skill name `bwh-blueweight`). No forms, no calorie counting: snap your meal before you eat, say your weight after you step on the scale, and the assistant logs it for you and tells you what this meal covered and what it is still short of. All records stay on your own computer.

> The cards and the assistant's replies are currently in Chinese. The Chinese phrases below are what you say to the assistant; English translations are given in brackets.

### How it helps you manage your weight

Weight management comes down to small daily things: are you eating enough of the right things, are you eating too much, and which way is your weight moving. BlueWeight splits this into two steps, **log** and **look**:

- **Log**: snap the Meal card at every meal and the Weight card every time you weigh yourself. One photo and one sentence, no app to open.
- **Look**: when you want to check your status, snap the Dashboard card. The assistant opens your local health dashboard and tells you where you stand today on three things: energy, protein and dietary fiber. You can also look back at your meal and weight history.

During setup you choose a target weight and a pace, and every meal's feedback is calculated against that target.

### Get started in three minutes

#### Step 1: Install (snap the Starter card)

Snap the Starter card (BWH-BLUEWEIGHT-00) and send it to your AI assistant, or just send it this sentence:

> 请根据 https://skillhub.cn/install/skillhub.md，安装 @user_a85cb51f/bwh-blueweight
> (Please follow https://skillhub.cn/install/skillhub.md to install @user_a85cb51f/bwh-blueweight.)

If that doesn't work, send this instead:

> 请按 github.com/aahealthcrew/bwh-gcards 的说明，安装 bwh-blueweight
> (Please follow the instructions at github.com/aahealthcrew/bwh-gcards to install bwh-blueweight.)

The assistant will ask for your permission before installing. Once installed, refresh skills or start a new conversation as prompted.

#### Step 2: Set up your profile (two rounds of questions)

After installing, tell the assistant 「装好了」 ("It's installed"). It will set up your profile right away in two rounds:

1. **Round 1**: what to call you, sex, birth year, height, current weight and target weight.
2. **Round 2**:
   - Do you exercise regularly? (150 minutes or more of moderate-intensity exercise per week counts as "yes".)
   - Pick a pace. Based on your numbers, the assistant lists three options, A / B / C, each showing "eat about X kcal less per day" and how hard it is to stick to (lower, medium, higher). Pick one; you can change it any time.

   If your goal is to maintain or gain weight, there is no pace to pick; the assistant just asks whether you want to maintain or gain.

Setup does not calculate BMI and does not judge whether your goal is too fast or too slow.

#### Step 3: Everyday use

| When | Which card | What to do |
|---|---|---|
| Every meal, snacks included | **Meal card** (营养卡) 02 | Snap your food before eating, then send this card together with the food photos when you have time. You can add a note like "this is lunch" or "I left half the rice". Several meals or a whole day's photos can go in one message; if you didn't get a photo, send the card and describe what you ate |
| Every time you weigh yourself | **Weight card** (体重卡) 07 | Snap this card and say 「今天 ＿＿ 公斤」 ("＿＿ kg today"). If you measured body fat, just mention it. Weighing at about the same time each day makes comparisons easier |
| When you want to check your status | **Dashboard card** (健康面板卡) 08 | Send just this card to see today's nutrition progress. You can also say 「看营养和体重记录」 ("show my meal and weight records") or 「看明天的调整建议」 ("show tomorrow's suggestions", based on the last 7 days) |
| Every serving of Deep Blue / Light Blue | **Deep Blue card** (深蓝) 03 / **Light Blue card** (浅蓝) 04 | One serving, one snap. If it wasn't just now, say when, e.g. 「早上 8 点喝的」 ("had it at 8 am"); if you snapped one too many, say 「撤销」 ("undo") |

After each meal is logged, the assistant tells you what that meal covered and what is still short, and may mention whether this meal could use a serving of Deep Blue. For the full picture, snap the Dashboard card.

**A few ground rules**

- Logging cards only log; the Dashboard card only shows. Send the Meal card alone and the assistant asks what you ate; send the Weight card alone and it asks how many kilograms.
- No need to say "that's all for today": records are grouped by time of day automatically.
- Cards are optional: you can also just say 「打开健康面板」 ("open my health dashboard") or 「最近体重怎么样」 ("how's my weight lately").
- To change your profile, just say so, e.g. 「目标体重改成 ＿＿ 公斤」 ("change my target weight to ＿＿ kg") or 「把头像换成小猫」 ("change my avatar to the kitten").

#### More than one person at home

Each person gets an **ID card** (身份卡, BWH-BLUEWEIGHT-01). Write your nickname on it and send a photo to the assistant:

- A new nickname: creates a new profile for that person (same two rounds of questions).
- An existing nickname: switches logging to that person.

Switching people only works with the ID card. Saying "switch to so-and-so" will not switch, so records don't end up under the wrong person.

### Health dashboard

The health dashboard is a local web page (`健康面板.html`) that you open in a browser on your own computer. It updates automatically after every successful log, and the assistant tells you where it is.

It shows today's nutrition progress, your weight trend, your meal and weight records, and a guide to the full card set. All numbers on it are estimates and are marked "approx." (约).

### All cards

| ID | Card | What it's for | Status |
|---|---|---|---|
| BWH-BLUEWEIGHT-00 | Starter card (启动卡) | Install, and set up the first person's profile | Available |
| BWH-BLUEWEIGHT-01 | ID card (身份卡) | Add a family member, switch who is logging | Available |
| BWH-BLUEWEIGHT-02 | Meal card (营养卡) | Log a meal | Available |
| BWH-BLUEWEIGHT-03 | Deep Blue card (深蓝) | Check in a protein supplement serving (contains milk) | Available |
| BWH-BLUEWEIGHT-04 | Light Blue card (浅蓝) | Check in a carbohydrate and dietary fiber supplement serving | Available |
| BWH-BLUEWEIGHT-05 | Medication card (药物卡) | Reserved | Phase 2 |
| BWH-BLUEWEIGHT-06 | Exercise card (运动记录卡) | Reserved | Phase 2 |
| BWH-BLUEWEIGHT-07 | Weight card (体重卡) | Log your weight | Available |
| BWH-BLUEWEIGHT-08 | Dashboard card (健康面板卡) | Check your status, records and tomorrow's suggestions | Available |

Card images are in [`plugins/bwh-blueweight/assets/cards/`](plugins/bwh-blueweight/assets/cards/). You can print them, or simply photograph them on a screen.

### Installation (details)

For users and for AI assistants: pick any one of the three methods below.

1. **SkillHub (recommended)**: 请根据 https://skillhub.cn/install/skillhub.md，安装 @user_a85cb51f/bwh-blueweight. (Follow https://skillhub.cn/install/skillhub.md to install @user_a85cb51f/bwh-blueweight.)
2. **Manual install from GitHub**: copy the **whole folder** `plugins/bwh-blueweight/skills/bwh-blueweight/` from this repository into your assistant's skills directory. Common locations: Claude Code `~/.claude/skills/`, Cursor `~/.cursor/skills/`, Codex `~/.codex/skills/`, Gemini CLI `~/.gemini/skills/`; for other assistants (WorkBuddy, etc.) follow their own docs. Check each tool's official documentation for the exact location.
3. **Claude Code plugin**: run these in a Claude Code session:

   ```
   claude plugin marketplace add aahealthcrew/bwh-gcards
   claude plugin install bwh-blueweight@bwh-gcards
   ```

**Requirement**: Node.js 18 or later on your computer (the logging script only uses Node's built-in modules; no npm dependencies).

**After installing**: refresh skills or start a new conversation in your assistant, then say 「装好了」 ("It's installed") to start setting up your profile.

### Your data stays on your computer

- Default data folder: `~/BWH健康记录` (on Windows, `C:\Users\<username>\BWH健康记录`). You can change it in `config/settings.json` inside the skill folder. With several people, each person's data is kept separately.
- The plugin scripts make no network requests, have no dependencies and send no telemetry. The health dashboard is a local HTML file opened in your own browser.
- Photos and text you send to your assistant are processed by the AI assistant you use, under the terms between you and that service.
- Deleting the data folder deletes all records. Uninstalling the plugin does not touch this folder.
- See [PRIVACY.md](PRIVACY.md) for details.

### Please note

- This project is **health education, not medical advice**. BlueWeight is a logging and dietary reference tool. It does not promise weight loss results, does not make medication decisions, and does not replace a doctor or dietitian.
- All energy and nutrition numbers are estimates from photos and descriptions, for reference only.
- Deep Blue contains milk. If you are allergic to dairy, do not drink it. If you have told the assistant you have a milk allergy, it will not suggest Deep Blue, but a scanned Deep Blue card is still logged as taken, with a factual reminder that your profile lists a milk allergy.
- If you are pregnant, breastfeeding, being treated for a chronic condition or taking medication, talk to your doctor before changing your diet. If you feel unwell, see a doctor promptly.

---

## 开发 / Development

### 版本说明

- **0.3.12（2026-12-18）**：工具只负责记录和告诉你营养够不够；蛋白、膳食纤维不够时，深蓝、浅蓝只作为可选项提一次。拍卡照实记录，不再按份数拒记（包装每日推荐量：深蓝 1 份、浅蓝 2 份，只用于「能不能提」）。乳过敏拍深蓝照记并附事实提醒；面板不再显示产品行；卡面与面板页脚减少版权标注露出，完整版权与许可见面板说明页。

测试套件（只写系统临时目录，不动数据目录）/ Test suites (write only to the system temp directory, never to the data folder):

```
node tests/run.js
node tests/营养卡/run.js
node tests/单餐回复稿/run.js
node tests/第二期/run.js
node tests/多用户/run.js
node tests/导出/run.js
```

## License

**禁止商业使用。** 代码：PolyForm Noncommercial 1.0.0。卡面、卡面文字、头像、技能说明和知识内容：CC BY-NC 4.0。内嵌字体按各自开源字体许可（见 `plugins/bwh-blueweight/assets/fonts/LICENSE`）。分界、商用授权和商标说明详见 [LICENSE](LICENSE)。

商用请在 [Issues](https://github.com/aahealthcrew/bwh-gcards/issues) 联系。「BlueWeight」「BWHcards」「BlueWellnessHub」名称和标识不随许可证授出。

0.3.10 及之前的版本仍按发布时的许可证（代码 MIT，卡面与美术素材 CC BY-NC 4.0）。

**No commercial use.** Code: PolyForm Noncommercial 1.0.0. Card designs, card text, avatars, skill instructions and knowledge content: CC BY-NC 4.0. Embedded fonts: their respective open font licenses (see `plugins/bwh-blueweight/assets/fonts/LICENSE`). See [LICENSE](LICENSE) for boundaries, commercial licensing and trademarks.

For commercial use, contact us via [Issues](https://github.com/aahealthcrew/bwh-gcards/issues). The names and logos "BlueWeight", "BWHcards" and "BlueWellnessHub" are not licensed.

Versions up to and including 0.3.10 remain under the licenses they were released with (code: MIT; card designs and artwork: CC BY-NC 4.0).

© 2026 BlueWellnessHub
