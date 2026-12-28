# ykx-chess

[![CI](https://github.com/xieyuke2026-cpu/ykxchess/actions/workflows/ci.yml/badge.svg)](https://github.com/xieyuke2026-cpu/ykxchess/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**ykx-chess** 是一个国际象棋网页应用，带自研引擎。没有构建步骤、没有第三方 JS 依赖：打开网页就能下棋，所有对局计算都在你的浏览器本地完成；部署到 Cloudflare 时带一个可选后端（Pages Functions + D1），账号、战绩与对局库可同步到云端，连不上后端时自动回退本地账号。

**在线游玩：** https://ykx-chess.pages.dev/（云端账号版；镜像 https://xieyuke2026-cpu.github.io/ykxchess/ ，部署说明见 [DEPLOY.md](DEPLOY.md)）

> A dependency-free, browser-based chess app with a self-built engine and
> a self-trained NNUE evaluation: play vs AI (5 levels) or a friend, train
> basic endgames, solve daily puzzles with streaks, review games with
> engine analysis, and import/export FEN & PGN. Online play, friends,
> messages, limited-time events and a credit-score moderation system
> included. Everything runs locally.

## 功能

- **人机对战**：先在设置页选好再进入对局；五档难度（入门 / 简单 / 普通 / 困难 / 大师），可执白、执黑或随机，可选时限（不限时 / 3 / 5 / 10 / 15 / 30 分钟）
- **双人对战**：同屏轮流走子
- **中文 / English 双语**：首次进入先选语言，再可选注册；设置里可切换
- **联机对战**：邀请码房间 / 公开大厅 / 自动匹配真人对弈（需云端账号），服务器校验走子，支持棋钟、认输、求和、再来一局、房间聊天（带审查）与观战
- **联机 ELO 与会员**：总榜/日榜/周榜、会员申请（前 5%）与开发者审批、定时会员，会员/开发者专属标识与更高上限
- **好友与私聊**：搜索用户（用户名/昵称/UID）添加好友、发起对战/聊天/举报，在线状态可隐藏，好友上线推送；私信收件箱显示会话与未读数
- **公告页**：版本更新、维护通知、活动通知与反馈方式
- **活动与头衔**：早鸟、社区意见、邀请好友、每日打卡等限时活动领会员天数与专属头衔，头衔可装备/拆卸并在排行榜、好友与搜索中显示；注册时可填写邀请人 UID
- **信誉系统**：账号页显示信誉分与扣分记录，违规扣分并按阶梯警告/封禁，申诉渠道公开在账号页；管理后台可回放完整对局，异常检测与新举报可自动 AI 评审/预审，支持标记批量处理、用户全景时间线与数据导出（AI 建议仅供参考，处理由管理员确认）
- **通知中心**：封禁/禁言/会员变动等站内通知 + Web Push 推送，维护模式与定时维护（前端自动提示）
- **残局训练**：单后对单王（KQK）、单车对单王（KRK）、双象对单王（KBBK），引擎以最优走法应招
- **自研引擎**：Negamax + Alpha-Beta 剪枝、迭代加深、换位表、空着裁剪、LMR、杀手/历史启发、PeSTO 风格评估、开局库、残局知识，运行在 Web Worker 里不阻塞界面。算法细节见 [docs/ai-algorithm.md](docs/ai-algorithm.md)
- **NNUE 评估**：自研训练的神经网络评估（768→512→64→32→1，int8 量化权重约 0.4MB，选用时才下载），对局设置里可与 PeSTO 经典评估切换；登录后可用，普通用户每日 2 局、会员每日 5 局
- **局面面板**：实时评估条与五维度评分（子力 / 位置 / 兵结构 / 王安全 / 主动权）、开局识别
- **复盘**：逐步回看任意一步，引擎逐着评分并分类（好着 / 错着 / 漏着等）
- **AI 测试台**：FEN 装载、自定义深度/时限搜索、perft 自测、引擎自我对弈、对局库
- **FEN / PGN**：导入导出，PGN 可直接粘贴导入复盘
- **账号与战绩**：注册/登录（用户名支持中英文、数字、下划线与连字符）、ELO、胜负统计、对局库自动存档；云端部署时同步到 D1 数据库，换设备登录即可恢复，离线自动回退本地。账号带角色标识（`users.role`），开发者账号在账号页显示「开发者」徽标，角色只能在数据库里修改
- **外观**：深色沉浸主题、宽屏常驻导航、5 种棋盘材质、7 套棋子、头像选择、字号与面板透明度
- **单文件版**：[ykx-chess.html](ykx-chess.html) 是零依赖单文件版本，下载后双击即可离线游玩

终局判定完整：将杀、逼和、子力不足、50 步规则、三次重复局面、超时。

## 快速开始

直接打开在线版即可。本地运行：

```bash
git clone https://github.com/xieyuke2026-cpu/ykxchess.git
cd ykxchess
npm start          # 零依赖静态服务器，默认 http://localhost:8787/
```

也可以用任意静态服务器托管仓库根目录，或直接双击 `index.html`（`file://` 下同样可用，引擎自动回退主线程计算）。

## 开发

需要 Node.js ≥ 18（仅用于测试与工具脚本，网页本身不需要）。

```bash
npm test           # 引擎与后端接口测试（perft / FEN / SAN / PGN / 搜索 / 账号同步）
npm run build      # 重新生成 content.js
npm run check      # 仓库完整性检查（引用文件、素材、旧名残留）
```

改算法文档（`docs/ai-algorithm.md`）后，记得跑 `npm run build` 同步生成文件，CI 会检查是否同步。

目录结构与模块说明见 [docs/architecture.md](docs/architecture.md)，参与方式见 [CONTRIBUTING.md](CONTRIBUTING.md)，版本变化见 [CHANGELOG.md](CHANGELOG.md)。

## 项目结构

```
index.html              网页版入口
ykx-chess.html          单文件离线版
assets/
  css/app.css           样式
  js/app.js             应用主逻辑（页面 / 对局 / 设置 / 账号）
  js/engine.js          自研引擎（唯一真值来源）
  js/engine-client.js   Worker 客户端（失败时回退主线程）
  js/store.js           设置 / 账号 / 对局库（本地优先）
  js/cloud.js           云端账号与数据同步（连不上后端时回退本地）
  js/i18n.js            中英双语（首次选语言，英文模式自动翻译界面）
  js/ui.js              棋盘绘制与通用 UI 工具
  js/icons.js           Lucide 图标（内联 SVG）
  js/content.js         生成文件：算法文档嵌入
  pieces/ avatars/ textures/ fonts/   素材（授权见 ATTRIBUTIONS.md）
docs/                   算法说明与架构文档
tools/                  构建 / 检查 / 本地服务器脚本
functions/api/          后端接口（Cloudflare Pages Functions，含聊天违禁词表）
db/schema.sql           D1 表结构
tests/                  引擎与接口测试
```

## 许可证

代码采用 [MIT 许可证](LICENSE)。棋子、头像、贴图、字体与图标等第三方素材保留各自的自由授权（Apache-2.0 / MIT / CC0 / CC BY / CC BY-SA / OFL / ISC），逐项出处与协议见 [ATTRIBUTIONS.md](ATTRIBUTIONS.md)。

## 作者

y=kx（[@xieyuke2026-cpu](https://github.com/xieyuke2026-cpu)）
