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
