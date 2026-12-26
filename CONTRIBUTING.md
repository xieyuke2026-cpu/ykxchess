# 参与贡献

感谢你对 ykx-chess 的兴趣。这个项目刻意保持简单：**纯静态网页、零第三方 JS 依赖、无构建步骤**。贡献时请守住这三条。

## 本地开发

```bash
git clone https://github.com/xieyuke2026-cpu/ykxchess.git
cd ykxchess
npm start        # http://localhost:8787/ ，改完刷新即可
```

只需要 Node.js ≥ 18（跑工具与测试用）。网页本身是经典脚本（`<script src>` 顺序加载），不要引入打包器、框架或 npm 运行时依赖。

## 提交前检查

```bash
npm test         # 引擎测试必须全绿
npm run build    # 改过 engine.js / docs/ai-algorithm.md 时同步生成文件
npm run check    # 引用完整性与旧名残留检查
```

CI 会跑同样的检查，生成文件不同步会直接红。

## 改哪里

| 想改什么 | 改哪个文件 |
|---|---|
| 引擎（搜索 / 评估 / 开局库 / 记谱） | `assets/js/engine.js`，然后 `npm run build` |
| 页面与对局逻辑 | `assets/js/app.js` |
| 设置 / 账号 / 对局库存储 | `assets/js/store.js` |
| 棋盘绘制 / 通用 UI | `assets/js/ui.js` |
| 样式 | `assets/css/app.css` |
| AI 算法说明页内容 | `docs/ai-algorithm.md`，然后 `npm run build` |
| 后端接口（账号 / 联机 / 管理） | `functions/api/[[path]].js`，新 SQL 形状要同步扩 `tests/api.test.mjs` 的 fake D1 |
| 数据库表结构 | `db/schema.sql`（线上 D1 需手动 ALTER，见 DEPLOY.md） |
| 双语翻译 | `assets/js/i18n.js` 词典 |

`assets/js/engine-src.js` 与 `assets/js/content.js` 是生成文件，**不要手改**。

引擎改动请补测试（`tests/engine.test.mjs`）：走法生成改动至少对 perft 基线（初始局面 20 / 400 / 8902，Kiwipete 48 / 2039），搜索改动给一个能验证的局面（如一步杀）。

## 素材授权红线

新增棋子、头像、贴图、字体、图标时，只接受允许再分发的自由授权（MIT / Apache-2.0 / CC0 / CC BY / OFL / ISC 等），**不要**引入 CC BY-NC、CC BY-ND 或 GPL 系素材。新增素材必须同时在 [ATTRIBUTIONS.md](ATTRIBUTIONS.md) 里登记作者、协议与来源链接。

## 提交规范

- 一个 PR 只做一件事，标题说清改了什么
- commit message 建议 `feat:` / `fix:` / `docs:` / `chore:` 前缀
- 改了用户可见行为时，顺手更新 `CHANGELOG.md` 的 Unreleased 段

## 报告问题

用仓库的 Issue 模板。引擎走错棋请附 FEN 和难度档位，这样能直接复现。
