# 参与贡献 · Contributing

感谢你关注 ykxchess。欢迎提交 Bug 报告、功能建议、界面改进和棋局体验反馈。

Thank you for your interest in ykxchess. Bug reports, feature ideas, UI improvements, and chess feedback are welcome.

## 开始开发 · Getting started

```bash
git clone https://github.com/xieyuke2026-cpu/ykxchess.git
cd ykxchess
npm start
```

访问 `http://localhost:8787/`。开发工具需要 Node.js 18 或更高版本。

Open `http://localhost:8787/`. Node.js 18 or newer is required for development tools.

## 提交前检查 · Before submitting

```bash
npm test
npm run build
npm run check
```

如果修改了 `assets/js/engine.js` 或 `docs/ai-algorithm.md`，请运行 `npm run build` 并提交生成文件。

If you change `assets/js/engine.js` or `docs/ai-algorithm.md`, run `npm run build` and include the generated files.

## 项目约定 · Project notes

- 一个 Pull Request 聚焦一项清晰的改动。
- 用户可见的变化请同步更新 `CHANGELOG.md`。
- 引擎改动请补充或更新测试。
- 新增素材必须能合法再分发，并登记到 `ATTRIBUTIONS.md`。
- `assets/js/content.js` 是生成文件，请通过构建命令更新。

- Keep each Pull Request focused on one clear change.
- Update `CHANGELOG.md` for user-facing changes.
- Add or update tests when changing the engine.
- New assets must be redistributable and listed in `ATTRIBUTIONS.md`.
- `assets/js/content.js` is generated. Update it through the build command.


## 项目红线 · Project constraints

- 纯静态网页、零第三方 JS 依赖、无构建步骤：不要引入打包器、框架或 npm 运行时依赖。网页是经典脚本（`<script src>` 顺序加载）。
- `assets/js/content.js` 是生成文件，不要手改，改 `docs/ai-algorithm.md` 后跑 `npm run build`。
- 引擎改动请补测试（`tests/engine.test.mjs`）：走法生成对 perft 基线（初始局面 20 / 400 / 8902，Kiwipete 48 / 2039），搜索改动给可验证局面（如一步杀）。
- 后端新 SQL 形状要同步扩 `tests/api.test.mjs` 的 fake D1；数据库表结构改 `db/schema.sql`（线上 D1 需手动 ALTER，见 DEPLOY.md）。
- 素材授权：只接受允许再分发的自由授权（MIT / Apache-2.0 / CC0 / CC BY / OFL / ISC 等），不要 CC BY-NC、CC BY-ND 或 GPL 系素材；新增素材在 `ATTRIBUTIONS.md` 登记作者、协议与来源。

- Keep it a plain static site: zero third-party JS dependencies, no build step, no bundlers/frameworks/npm runtime deps.
- `assets/js/content.js` is generated — never hand-edit it.
- Engine changes need tests (perft baselines above); new SQL shapes need fake-D1 coverage in `tests/api.test.mjs`.
- Assets must be freely redistributable (no CC BY-NC/ND or GPL assets) and credited in `ATTRIBUTIONS.md`.

## 改哪里 · Where to change things

| 想改什么 | 改哪个文件 |
|---|---|
| 引擎（搜索 / 评估 / 开局库 / 记谱） | `assets/js/engine.js`，然后 `npm run build` |
| 页面与对局逻辑 | `assets/js/app.js` |
| 设置 / 账号 / 对局库存储 | `assets/js/store.js` |
| 棋盘绘制 / 通用 UI | `assets/js/ui.js` |
| 样式 | `assets/css/app.css` |
| AI 算法说明页内容 | `docs/ai-algorithm.md`，然后 `npm run build` |
| 后端接口（账号 / 联机 / 管理） | `functions/api/[[path]].js` |
| 数据库表结构 | `db/schema.sql` |
| 双语翻译 | `assets/js/i18n.js` 词典 |

## 提交信息 · Commit messages

推荐使用 `feat:`, `fix:`, `docs:`, `style:`, `test:`, `chore:` 等前缀，并用一句话说明改动。

Use prefixes such as `feat:`, `fix:`, `docs:`, `style:`, `test:`, or `chore:` with a concise description.

## 报告问题 · Report an issue

请使用仓库里的 Issue 模板。引擎问题请附上 FEN、难度、浏览器和设备信息，方便复现。

Please use the repository Issue templates. For engine issues, include the FEN, difficulty, browser, and device so the problem can be reproduced.

项目地址：[https://ykxchess.com](https://ykxchess.com)

Project site: [https://ykxchess.com](https://ykxchess.com)

## 联系方式 · Contact

- GitHub Issues: [https://github.com/xieyuke2026-cpu/ykxchess/issues](https://github.com/xieyuke2026-cpu/ykxchess/issues)
- Email: ykxstudio@muse.ai
