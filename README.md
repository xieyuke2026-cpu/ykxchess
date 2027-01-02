# ykxchess

<p align="center">
  <a href="https://ykxchess.com"><img src="https://img.shields.io/badge/Play%20online-ykxchess.com-2f6fed?style=for-the-badge" alt="Play ykxchess online"></a>
  <a href="https://github.com/xieyuke2026-cpu/ykxchess"><img src="https://img.shields.io/github/package-json/v/xieyuke2026-cpu/ykxchess?style=for-the-badge&color=7b61ff" alt="Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-f0b429?style=for-the-badge" alt="MIT License"></a>
</p>

<p align="center"><strong>免费开源的初学者国际象棋平台。</strong><br>Free, open-source chess for beginners — 20 lessons, 117 puzzles, an easy AI for your first game. No sign-up needed.</p>

<p align="center"><a href="https://ykxchess.com"><img src="assets/promo-en.png" alt="ykxchess preview" width="900"></a></p>

<p align="center"><a href="https://ykxchess.com">立即开始 · Start playing</a> · <a href="https://github.com/xieyuke2026-cpu/ykxchess/issues">反馈问题 · Report an issue</a></p>

## 中文

### 关于

ykxchess 是一个免费、开源（MIT）的初学者国际象棋平台：20 节课程一步步学、117 道谜题练手感、简单 AI 陪你下第一盘，免注册打开浏览器就能玩。进阶后还有自训练 NNUE 引擎、残局训练、复盘，以及登录后的联机对战。

这是一个由中学生 vibe-coded 的独立项目。它保持好奇、持续实验，也欢迎每一条认真、有建设性的反馈。

### 特性

- 自研国际象棋引擎与自训练 NNUE 评估
- 人机对战、同屏对战和在线联机对战
- 两章 20 节课程（入门+进阶）：讲解 + 练习，通关解锁下一节，进度云端同步，支持离线学习
- 每日谜题、谜题连胜与主题题库（一步/两步将杀与战术题）
- 残局训练、局面评估和逐步复盘
- 活动、签到、头衔与排行榜
- 信誉系统和社区管理
- 账号恢复码找回密码与自助注销
- Web Push 站内通知
- 中文 / English 双语界面
- PWA 支持，可安装到桌面或主屏幕
- 无障碍：键盘操作、读屏播报、大字体、高对比主题与色盲友好棋子
- FEN / PGN 导入与导出
- 深色主题、棋盘材质、棋子套装和个性化设置

### 快速开始

直接打开在线版本即可开始：

**[https://ykxchess.com](https://ykxchess.com)**

本地运行：

```bash
git clone https://github.com/xieyuke2026-cpu/ykxchess.git
cd ykxchess
npm start
```

然后访问 `http://localhost:8787/`。开发工具需要 Node.js 18 或更高版本。

### 部署

ykxchess 的前端可以部署到任意静态托管服务。在线账号、对战和云同步功能使用 Cloudflare Pages Functions 与 D1。

完整部署步骤见 [DEPLOY.md](DEPLOY.md)。正式站点是 [ykxchess.com](https://ykxchess.com)。

### 开发检查

```bash
npm test
npm run build
npm run check
```

算法说明见 [docs/ai-algorithm.md](docs/ai-algorithm.md)，整体架构见 [docs/architecture.md](docs/architecture.md)。

### 技术栈

- HTML、CSS、JavaScript
- 浏览器 Web Worker
- Cloudflare Pages Functions
- Cloudflare D1
- Service Worker 与 Web App Manifest
- Node.js 工具脚本与测试

### 项目结构

```text
index.html              网页入口
ykx-chess.html          单文件离线版本
assets/css/app.css      页面样式
assets/js/app.js        页面与对局逻辑
assets/js/engine.js     国际象棋引擎
assets/js/cloud.js      账号与云端同步
assets/js/i18n.js       中英双语词典
assets/js/ui.js         棋盘与通用界面
functions/api/          Cloudflare Pages Functions 接口
db/schema.sql           Cloudflare D1 数据表
docs/                   算法与架构文档
tests/                  引擎与接口测试
tools/                  构建、检查和本地开发工具
```

### 参与贡献

欢迎通过 GitHub Issues 提交建议、报告问题或分享棋局。开始前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 和 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

### 安全问题

请不要在公开 Issue 中发布敏感安全信息。处理方式见 [SECURITY.md](SECURITY.md)。

### 许可证

代码采用 [MIT License](LICENSE)。棋子、头像、贴图、字体与图标等素材的授权信息见 [ATTRIBUTIONS.md](ATTRIBUTIONS.md)。

### 联系方式

- GitHub Issues：[https://github.com/xieyuke2026-cpu/ykxchess/issues](https://github.com/xieyuke2026-cpu/ykxchess/issues)
- Email：ykxstudio@muse.ai

## English

### About

ykxchess is a free, open-source (MIT) chess platform for beginners: learn step by step with a 20-lesson course, practice with 117 puzzles, and play your first game against an easy AI — no sign-up needed, right in your browser. When you are ready for more, there is a self-trained NNUE engine, endgame training, game review, and online play after sign-in.

It is **vibe-coded by a middle schooler**. The project stays curious, experimental, and open to thoughtful feedback from the chess community.

### Features

- A self-developed chess engine with a self-trained NNUE evaluation
- AI games, local two-player games, and online matches
- A 20-lesson course in two chapters (beginner + advanced): guided lessons plus practice puzzles, unlock as you go, progress synced, works offline
- Daily puzzles, puzzle streaks, and themed collections (mate-in-one, mate-in-two and tactics)
- Endgame practice, position evaluation, and move-by-move review
- Events, check-ins, titles, and leaderboards
- A community credit and moderation system
- Recovery-code password reset and self-service account deletion
- Web Push notifications
- Chinese / English interface
- Accessibility: keyboard control, screen-reader announcements, large text, high-contrast theme and colorblind-friendly pieces
- PWA support for installing on desktop or mobile home screens
- FEN / PGN import and export
- Dark theme, board materials, piece sets, and personal settings

### Quick start

Play online at **[https://ykxchess.com](https://ykxchess.com)**.

To run locally:

```bash
git clone https://github.com/xieyuke2026-cpu/ykxchess.git
cd ykxchess
npm start
```

Open `http://localhost:8787/`. Node.js 18 or newer is required for development tools.

### Deployment

The frontend can be hosted on any static hosting service. Online accounts, matches, and cloud sync use Cloudflare Pages Functions and D1.

See [DEPLOY.md](DEPLOY.md) for the deployment guide. The official site is [ykxchess.com](https://ykxchess.com).

### Development checks

```bash
npm test
npm run build
npm run check
```

Read [docs/ai-algorithm.md](docs/ai-algorithm.md) for the engine notes and [docs/architecture.md](docs/architecture.md) for the project architecture.

### Tech stack

HTML, CSS, JavaScript, browser Web Workers, Cloudflare Pages Functions, Cloudflare D1, Service Worker, Web App Manifest, and Node.js tooling.

### Contributing and contact

Please use [GitHub Issues](https://github.com/xieyuke2026-cpu/ykxchess/issues) for ideas, bug reports, or chess feedback. Read [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and [SECURITY.md](SECURITY.md) first.

For private questions, email **ykxstudio@muse.ai**.

### License

The code is released under the [MIT License](LICENSE). Third-party asset credits and licenses are listed in [ATTRIBUTIONS.md](ATTRIBUTIONS.md).
