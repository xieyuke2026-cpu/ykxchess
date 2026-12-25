# 更新日志

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [1.1.1] - 2026-12-25

### 新增

- 账号角色标识：`users.role`（默认 `user`，开发者账号为 `developer`，账号页显示「开发者」徽标）；角色只能在数据库里改，接口不接受客户端设置
- 用户名允许连字符（如 `ykx-studio`）

## [1.1.0] - 2026-12-25

### 新增

- 云端后端（Cloudflare Pages Functions + D1）：账号注册/登录、会话、数据同步接口，部署步骤见 `DEPLOY.md`
- 前端同步层 `assets/js/cloud.js`：登录云端账号后设置、战绩、对局库自动同步，冲突时合并重试；连不上后端（GitHub Pages 镜像、单文件版、断网）自动回退本地账号
- 接口测试套件（注册/登录/锁定/同步冲突/登出）

## [1.0.0] - 2026-12-25

首个开源版本。项目更名为 **ykx-chess**，只保留网页版。

### 新增

- 模块化网页版成为主版本：`index.html` + `assets/`，仓库根目录可直接静态托管（GitHub Pages）
- 补齐应用主逻辑 `assets/js/app.js`：首页、人机/双人对局、残局训练、AI 算法说明、AI 测试台、设置、本地账号
- 引擎测试套件（perft / FEN / SAN / PGN / 搜索 / 难度与残局预设）
- 构建与检查脚本：`tools/build.mjs`（生成 Worker 源码与文档嵌入）、`tools/check.mjs`、`tools/serve.mjs`
- 开源文件：MIT 许可证、素材归属说明、贡献指南、CI

### 变更

- 全部品牌与文件改名：旧名 → `ykx-chess`（单文件版为 `ykx-chess.html`）；本地存储键改为 `ykx-chess.web.v1`，旧存档不迁移
- 棋盘贴图压缩为 512px（约 7.6 MB → 0.3 MB），移除未使用的符号字体，网页加载更快
- 字体改为本地 `@font-face` 加载（Manrope / Outfit）

### 移除

- iOS / 原生工程（WebView 壳与纯原生 SwiftUI 版）
- 发布、部署脚本与散素材目录；工作区索引文档

### 修复

- 网页版缺失 `app.js` 导致页面无逻辑
- 棋盘棋子图片路径与引擎棋子编码不一致（`K` vs `wK`）
- `parsePGN` 坐标字段错误（`e2undefined`）
- 开局库查询只接受一种历史格式，传 SAN/坐标会崩溃
- 重复加载旧版引擎覆盖新版
