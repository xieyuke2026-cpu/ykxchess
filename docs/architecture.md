# 架构说明

ykx-chess 前端是纯静态网页：无打包器、无第三方 JS 依赖。浏览器按 `index.html` 里的顺序加载经典脚本，模块之间通过 `window` 上的全局对象通信。部署到 Cloudflare Pages 时多一个可选后端（`functions/api/` + D1），只负责账号与数据同步，对局计算永远在浏览器本地。

## 模块

| 文件 | 全局对象 | 职责 |
|---|---|---|
| `assets/js/icons.js` | `window.ICONS` | Lucide 图标内联 SVG 表 |
| `assets/js/content.js` | `window.AIINFO_MD` | 生成文件：`docs/ai-algorithm.md` 的嵌入副本 |
| `assets/js/engine.js` | `window.ChessEngine` | 自研引擎，唯一真值来源；Node 下同时 `module.exports` 供测试 |
| `assets/js/engine-src.js` | `window.__ENGINE_SRC__` | 生成文件：引擎代码 + 同一份代码的字符串，供 Blob Worker 使用 |
| `assets/js/store.js` | `window.Store` | 设置 / 账号 / 对局库 / 开局热记录，存 `localStorage` 键 `ykx-chess.web.v1` |
| `assets/js/cloud.js` | `window.Cloud` | 云端账号与同步：探测后端、登录会话、数据防抖推送与冲突合并；连不上时回退本地账号 |
| `functions/api/[[path]].js` | — | 后端接口（Pages Functions）：注册/登录/登出/同步，D1 变量名 `DB` |
| `assets/js/engine-client.js` | `window.EngineClient` | 把引擎计算发到 Web Worker，串行队列；Worker 不可用时回退主线程 |
| `assets/js/ui.js` | `window.UI` | 棋盘绘制、弹层、toast、轻量 Markdown、表单片段 |
| `assets/js/app.js` | — | 应用主逻辑：路由、页面渲染、对局状态机、时钟、复盘与测试台 |

## 数据流

- **轻量判断走主线程**：合法走法、将军检测、SAN、FEN、局面评估直接调用 `ChessEngine`，保证点击响应即时。
- **重计算走 Worker**：AI 走子、局面搜索、提示、复盘逐着分析、perft 经 `EngineClient` 排队执行，界面不卡。Worker 源码来自 `engine-src.js` 的字符串，用 Blob URL 创建，因此 `file://` 双击打开也能用。
- **对局状态**在 `app.js` 里维护：`states[]`（每步后的完整局面）+ `records[]`（SAN / 走法 / 执行前棋盘）。复盘、悔棋、PGN 导出都基于这两条链，终局判定（将杀 / 逼和 / 子力不足 / 50 步 / 三次重复 / 超时）也在 `app.js`。
- **持久化**只经 `Store`：设置、账号、对局库（上限 60 局）、开局热记录，先存本机 `localStorage`。登录云端账号后 `cloud.js` 把快照（设置/战绩/对局库/热记录，不含密码）防抖推送到 D1，带版本号乐观锁；冲突时合并云端副本后重试。本地账号密码为加盐 SHA-256（纯 JS 实现以兼容 `file://`），云端密码为 PBKDF2-SHA256 10 万轮。

## 引擎 API（桥接层）

`engine.js` 末尾导出 `ChessEngine`：`initialState / legalMoves / applyMove / perft / search / opponentMove / difficultyConfigs / endgamePresets / fenFromState / stateFromFEN / sanForMove / buildPGN / parsePGN / analyzeGame / report / hint / detectOpening` 等。局面状态形如：

```js
{ board, turn, castling, enPassant, halfmoveClock, fullmoveNumber }
```

棋盘是 8×8 数组，白子大写、黑子小写（`K Q R B N P` / `k q r b n p`），空位为 `""`。走法形如 `{ fr, fc, mv: { r, c, capture, promote, castle, enPassant } }`。

## 生成文件

两个文件由 `tools/build.mjs` 生成，不要手改：

- 改 `assets/js/engine.js` → 重新生成 `assets/js/engine-src.js`
- 改 `docs/ai-algorithm.md` → 重新生成 `assets/js/content.js`

`npm run build` 生成，`npm run check` 与 CI 用 `--check` 验证同步。

## 单文件版

根目录 `ykx-chess.html` 是独立的零依赖单文件版本（内嵌样式、引擎与界面，棋子用 Unicode 符号），与模块化版共享引擎思想但代码独立演进。下载一个文件即可离线游玩；新功能优先做在模块化版。

## 部署

仓库根目录即站点根目录，任意静态托管均可。线上版用 GitHub Pages 从 `main` 分支根目录发布。
