---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: 9d9d7813977ed1e7368c36a878c0ddb3_b9251f42bda211f1bc7e525400638852
    ReservedCode1: JAVFW+Zw62haymVS2+4ayFitT5XShkiuuwPsPLX1S4ZOpAG7teKUQ/RUmUCdq7Y86Im4A21DMlMLmalnqDE6eUbKdDf0LUs/sKFKo5R+IGIG0GCJJbFRplAZIjSMT9NaQf7JXD2Nr9G4URbbjAgu9ITutiE/vwWy0enXSbqZGIUpz7TUVDfvD+wIgaY=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: 9d9d7813977ed1e7368c36a878c0ddb3_b9251f42bda211f1bc7e525400638852
    ReservedCode2: JAVFW+Zw62haymVS2+4ayFitT5XShkiuuwPsPLX1S4ZOpAG7teKUQ/RUmUCdq7Y86Im4A21DMlMLmalnqDE6eUbKdDf0LUs/sKFKo5R+IGIG0GCJJbFRplAZIjSMT9NaQf7JXD2Nr9G4URbbjAgu9ITutiE/vwWy0enXSbqZGIUpz7TUVDfvD+wIgaY=
---

# agent work place · 中文索引列表（INDEX）

> 本文件为全库中文**索引列表**，由「工作区重组与汉化」任务于 2026-10-01 生成，并于 2026-10-02 每日巡检同步（更新日志条目与构建产物现状、补录 `temp_dd/`）。
> 作用：登记每个目录的**职责**与每个文件的**用途、大小、修改时间、相对路径**，便于人和 Agent 检索定位。
> 约定：**每次任务完成后重置本索引**（重新生成），随后更新 Git 并追加工作日志（见 `README.md`「工作约定」）。

说明：

- 路径为相对工作区根 `/Users/ryanxie/Desktop/agent work place/` 的相对路径，正斜杠 `/`。
- `ChessMarvisNative/ChessMarvisNative/Assets.xcassets/` 内含 **187 个 imageset** 素材目录，此处作目录级登记，不逐个展开。
- `.git/`、`.superpowers/`、`.DS_Store` 等系统 / 工具目录不登记。
- 命名约定：中文名为人类可读文档；`chess-marvis`、`ChessMarvis`、`ChessMarvisNative` 为产品 / 工程专名，Xcode 工程、Swift 源码、构建产物、部署脚本与入口文件保持原名。

## 一、目录职责总览

| 目录（相对路径） | 职责 | 备注 |
|---|---|---|
| `./` | 工作区根目录 | 仅保留 `README.md`、`INDEX.md` 与被引用入口文件 `chess-marvis.html` |
| `项目/` | 项目代码（源码 / 单文件应用 / 脚本） | 预留骨架，当前为空 |
| `日志/` | 每次任务的执行日志、变更记录、排查记录 | 含运行态子目录 `日志/runtime/` |
| `备份/` | `chess-marvis.html` 历史版本快照 | 10 份，用于回滚与比对 |
| `文档/` | 需求 / 设计 / 手册 / 报告等非代码文档 | 预留骨架，当前为空 |
| `素材/` | 图片、音视频、字体、模板等静态资源 | 壁纸 1 张 |
| `发布/` | 静态站发布输出，仅供对外托管 | `index.html` + `chess-marvis.html` |
| `部署/` | 本地静态服务 / 隧道脚本与 LaunchAgent 模板 | 4 个文件 |
| `构建产物/` | 原生端发布包与构建说明 | 被 `.gitignore` 忽略 |
| `temp_dd/` | Xcode 构建中间产物（约 416 MB） | 非标准骨架，未被 `.gitignore` 忽略 |
| `ChessMarvis/` | SwiftUI + WKWebView 原生壳工程 | 维持原名，由原生移植任务维护 |
| `ChessMarvisNative/` | 纯原生 Swift + SwiftUI 工程（活跃开发中） | 维持原名，由原生任务维护 |

## 二、文件清单

### 1. 根目录 `./`

| 相对路径 | 大小 | 修改时间 | 用途 |
|---|---|---|---|
| `README.md` | 9.2 KB | 2026-10-01 22:13 | 工作环境说明：目录结构、命名语言约定、索引与协作约定、当前内容、已知问题 |
| `INDEX.md` | 本文件 | 2026-10-01 | 全库中文索引列表（目录职责 + 文件用途 / 大小 / 修改时间 / 相对路径） |
| `chess-marvis.html` | 450.0 KB | 2026-10-01 12:13 | 国际象棋单页应用入口（被部署脚本与原生工程引用，**保持原名**） |
| `.gitignore` | 387 B | 2026-10-01 22:13 | Git 忽略规则（忽略 `构建产物/`、`日志/`、`备份/`、`.superpowers/` 等） |

### 2. 日志 `日志/`

| 相对路径 | 大小 | 修改时间 | 用途 |
|---|---|---|---|
| `日志/chess-marvis_第一批修复优化_工作日志_20260927_190623.md` | 10.5 KB | 2026-09-27 19:52 | 第一批修复优化工作日志 |
| `日志/chess-marvis_第一批改动复验_工作日志_20260927_1947.md` | 10.0 KB | 2026-09-27 19:52 | 第一批改动复验日志（含待处理项 P-A） |
| `日志/chess-marvis_部署公网域名_工作日志_20260927_202058.md` | 5.7 KB | 2026-09-27 20:21 | 部署公网域名工作日志 |
| `日志/chess-marvis_静态托管侦察_工作日志_20260927_202839.md` | 4.7 KB | 2026-09-27 20:32 | 静态托管方案侦察日志 |
| `日志/chess-marvis_EdgeOne部署_工作日志_20260927_204339.md` | 5.2 KB | 2026-09-27 20:44 | EdgeOne 部署工作日志 |
| `日志/chess-marvis_纯本地化_工作日志_20260927_204941.md` | 2.9 KB | 2026-09-27 20:50 | 纯本地化改造工作日志 |
| `日志/智能体工作区_每日巡检与整理_工作日志_20260927_203817.md` | 7.6 KB | 2026-09-27 20:46 | 工作区每日巡检日志（09-27） |
| `日志/智能体工作区_每日巡检与整理_工作日志_20260930_071107.md` | 9.8 KB | 2026-10-01 07:13 | 工作区每日巡检日志（09-30） |
| `日志/智能体工作区_每日巡检与整理_工作日志_20261001_215635.md` | 12.9 KB | 2026-10-01 21:58 | 工作区每日巡检日志（10-01） |
| `日志/智能体工作区_重组与汉化_工作日志_20261001_221437.md` | 8.9 KB | 2026-10-01 22:16 | 工作区目录重组与汉化工作日志 |
| `日志/智能体工作区_每日巡检与整理_工作日志_20261002_200434.md` | 16.6 KB | 2026-10-02 20:08 | 工作区每日巡检日志（10-02，本次） |
| `日志/chess-marvis_代码精简_工作日志_20261001_100637.md` | 6.2 KB | 2026-10-01 10:09 | 代码精简任务工作日志 |
| `日志/chess-marvis_精简_AI选招比对_原始.txt` | 1.1 KB | 2026-10-01 10:09 | 精简前 AI 选招比对证据 |
| `日志/chess-marvis_精简_AI选招比对_精简后.txt` | 1.1 KB | 2026-10-01 10:09 | 精简后 AI 选招比对证据 |
| `日志/chess-marvis_精简_浏览器实测证据_1基础面板.json` | 1.9 KB | 2026-10-01 10:07 | 精简任务浏览器实测证据（基础面板） |
| `日志/chess-marvis_精简_浏览器实测证据_2沙盘与ELO对比.json` | 1.1 KB | 2026-10-01 10:07 | 精简任务浏览器实测证据（沙盘与 ELO 对比） |
| `日志/chess-marvis_精简_浏览器实测证据_3三档难度走子.json` | 808 B | 2026-10-01 10:07 | 精简任务浏览器实测证据（三档难度走子） |
| `日志/chess-marvis_界面优化_20261001_120647.md` | 6.9 KB | 2026-10-01 12:09 | UI 界面优化工作日志 |
| `日志/chess-marvis_回滚界面版本_工作日志_20261001_121307.md` | 4.9 KB | 2026-10-01 12:14 | UI 版本回滚工作日志 |
| `日志/技能中心-EdgeOne-安装-20260927-204139.log` | 2.7 KB | 2026-09-27 20:41 | EdgeOne 安装过程日志 |

### 3. 日志运行态 `日志/runtime/`

| 相对路径 | 大小 | 修改时间 | 用途 |
|---|---|---|---|
| `日志/runtime/server.pid` | 6 B | 2026-09-27 20:14 | 本地静态服务进程号 |
| `日志/runtime/server.log` | 1.6 KB | 2026-10-01 12:15 | 本地静态服务运行日志 |
| `日志/runtime/tunnel.log` | 8.8 KB | 2026-09-27 20:49 | cloudflared 隧道运行日志 |
| `日志/runtime/remote_index.html` | 702.4 KB | 2026-09-27 20:16 | 对外索引页副本（精简前旧版，如需对外使用需重新同步） |
| `日志/runtime/last_worklog_path.txt` | 65 B | 2026-10-01 22:13 | 最近一份工作日志的相对路径指针 |

### 4. 备份 `备份/`

> 命名规则：`chess-marvis_<YYYYMMDD>_<HHMMSS>[_<阶段中文名>].html`；均为 `chess-marvis.html` 历史快照。

| 相对路径 | 大小 | 修改时间 | 用途 |
|---|---|---|---|
| `备份/chess-marvis_20260926_213125.html` | 692.5 KB | 2026-09-26 21:31 | 早期迭代快照 |
| `备份/chess-marvis_20260926_215542.html` | 695.3 KB | 2026-09-26 21:55 | 早期迭代快照 |
| `备份/chess-marvis_20260926_222431.html` | 698.9 KB | 2026-09-26 22:12 | 早期迭代快照 |
| `备份/chess-marvis_20260926_222836.html` | 699.7 KB | 2026-09-26 22:24 | 早期迭代快照 |
| `备份/chess-marvis_20260926_223755_重构完成.html` | 700.4 KB | 2026-09-26 22:37 | 重构完成时快照 |
| `备份/chess-marvis_20260927_070556_发布对齐前.html` | 700.9 KB | 2026-09-27 07:05 | 发布对齐前快照 |
| `备份/chess-marvis_20260927_184712_第一批前.html` | 700.9 KB | 2026-09-27 18:47 | 第一批修复优化前快照 |
| `备份/chess-marvis_20260927_190329_第二批前.html` | 707.4 KB | 2026-09-27 18:52 | 第二批改动前快照 |
| `备份/chess-marvis_20261001_071107_精简前.html` | 702.4 KB | 2026-10-01 07:11 | 代码精简任务回滚源（精简前） |
| `备份/chess-marvis_20261001_121307_界面优化版.html` | 455.3 KB | 2026-10-01 12:13 | 保留的 UI 界面优化版本 |

### 5. 发布 `发布/`

| 相对路径 | 大小 | 修改时间 | 用途 |
|---|---|---|---|
| `发布/index.html` | 450.0 KB | 2026-10-01 12:13 | 静态站发布入口（**保持原名**，供对外托管） |
| `发布/chess-marvis.html` | 450.0 KB | 2026-10-01 12:13 | 静态站发布副本（**保持原名**） |

### 6. 部署 `部署/`

| 相对路径 | 大小 | 修改时间 | 用途 |
|---|---|---|---|
| `部署/start-tunnel.sh` | 1.1 KB | 2026-10-01 22:12 | 启动本地静态服务 + cloudflared 隧道的脚本（路径已同步汉化） |
| `部署/stop-tunnel.sh` | 518 B | 2026-10-01 22:12 | 停止本地静态服务与隧道的脚本（路径已同步汉化） |
| `部署/com.ryanxie.chess-static.plist` | 855 B | 2026-10-01 22:12 | 静态服务 LaunchAgent 模板（路径已同步汉化） |
| `部署/com.ryanxie.chess-tunnel.plist` | 783 B | 2026-10-01 22:12 | 隧道 LaunchAgent 模板（路径已同步汉化） |

### 7. 素材 `素材/`

| 相对路径 | 大小 | 修改时间 | 用途 |
|---|---|---|---|
| `素材/【哲风壁纸】卡通-卡通猫咪-可爱.jpg` | 321.8 KB | 2026-10-01 11:54 | 壁纸素材图片 |

### 8. 构建产物 `构建产物/`

> 该目录被 `.gitignore` 忽略，不纳入 Git 跟踪。

| 相对路径 | 大小 | 修改时间 | 用途 |
|---|---|---|---|
| `构建产物/ChessMarvis-macOS.zip` | 14.3 MB（14,313,383 B） | 2026-10-02 19:19 | macOS 发布包（顶层为 `ChessMarvisNative.app`；2026-10-02 重构建，`BUILD-INFO.md` 记载体积尚未同步） |
| `构建产物/ChessMarvis-iOS-unsigned.ipa` | 18.5 MB（18,460,550 B） | 2026-10-02 19:20 | iOS 未签名发布包（2026-10-02 重构建） |
| `构建产物/BUILD-INFO.md` | 11.5 KB | 2026-10-01 22:13 | 发布包说明（路径引用已同步汉化；包体积记载早于 10-02 重构建，待复核） |
| `构建产物/ATTRIBUTIONS.md` | 7.0 KB | 2026-10-01 20:42 | 第三方素材授权与出处 |
| `构建产物/ChessMarvisNative 2.app/` | 目录 | 2026-10-02 19:19 | macOS 已构建 App（含 `Contents/` 可执行文件 8,842,736 B、`Assets.car`、字体等；巡检时点正被运行中的 App 进程使用） |

### 9. 原生壳工程 `ChessMarvis/`（保持原名）

| 相对路径 | 大小 | 修改时间 | 用途 |
|---|---|---|---|
| `ChessMarvis/README.md` | 9.2 KB | 2026-10-01 14:50 | 壳工程说明（环境、运行、结构、实现） |
| `ChessMarvis/ChessMarvis.xcodeproj/project.pbxproj` | 11.7 KB | 2026-10-01 14:37 | Xcode 工程配置 |
| `ChessMarvis/ChessMarvis.xcodeproj/project.xcworkspace/contents.xcworkspacedata` | 135 B | 2026-10-01 14:37 | 工作区定义 |
| `ChessMarvis/ChessMarvis.xcodeproj/xcshareddata/xcschemes/ChessMarvis.xcscheme` | 2.8 KB | 2026-10-01 14:37 | 共享 Scheme |
| `ChessMarvis/ChessMarvis/ChessMarvisApp.swift` | 797 B | 2026-10-01 14:36 | App 入口 |
| `ChessMarvis/ChessMarvis/ContentView.swift` | 3.7 KB | 2026-10-01 14:36 | 主界面壳（全屏 WebView + 服务状态提示） |
| `ChessMarvis/ChessMarvis/ChessWebView.swift` | 13.6 KB | 2026-10-01 14:38 | WKWebView 封装与导航代理 |
| `ChessMarvis/ChessMarvis/LocalHTTPServer.swift` | 9.2 KB | 2026-10-01 14:36 | 本地 HTTP 服务（仅监听 127.0.0.1） |
| `ChessMarvis/ChessMarvis/HTMLResource.swift` | 1.4 KB | 2026-10-01 14:36 | 定位 Bundle 内 `chess-marvis.html` |
| `ChessMarvis/ChessMarvis/Resources/chess-marvis.html` | 450.0 KB | 2026-10-01 14:34 | 随包网页源文件（字节级不变，**保持原名**） |

### 10. 原生实现工程 `ChessMarvisNative/`（保持原名，活跃开发中）

| 相对路径 | 大小 | 修改时间 | 用途 |
|---|---|---|---|
| `ChessMarvisNative/ATTRIBUTIONS.md` | 6.9 KB | 2026-10-01 20:42 | 第三方素材授权与出处 |
| `ChessMarvisNative/ChessMarvisNative.xcodeproj/project.pbxproj` | 19.7 KB | 2026-10-01 20:18 | Xcode 工程配置 |
| `ChessMarvisNative/ChessMarvisNative.xcodeproj/project.pbxproj.bak` | 18.0 KB | 2026-10-01 20:14 | 工程配置备份（工程内文件） |
| `ChessMarvisNative/ChessMarvisNative.xcodeproj/xcshareddata/xcschemes/ChessMarvisNative.xcscheme` | 2.6 KB | 2026-10-01 18:11 | 共享 Scheme |
| `ChessMarvisNative/ChessMarvisNative/App/ChessMarvisApp.swift` | 797 B | 2026-10-01 20:19 | App 入口 |
| `ChessMarvisNative/ChessMarvisNative/App/GameSession.swift` | 35.9 KB | 2026-10-01 18:12 | 对局会话状态 |
| `ChessMarvisNative/ChessMarvisNative/App/SoundEngine.swift` | 3.7 KB | 2026-10-01 17:57 | 音效引擎（AVFoundation 合成） |
| `ChessMarvisNative/ChessMarvisNative/App/Store.swift` | 12.4 KB | 2026-10-01 19:51 | 设置 / 数据持久化 |
| `ChessMarvisNative/ChessMarvisNative/Core/ChessAI.swift` | 32.8 KB | 2026-10-01 18:05 | AI 引擎（迭代加深 / alpha-beta 等） |
| `ChessMarvisNative/ChessMarvisNative/Core/ChessCore.swift` | 33.0 KB | 2026-10-01 17:54 | 规则核心（走子生成 / FEN / PGN 等） |
| `ChessMarvisNative/ChessMarvisNative/Core/EvalTables.swift` | 5.5 KB | 2026-10-01 14:57 | 子力-位置评估表 |
| `ChessMarvisNative/ChessMarvisNative/Core/OpeningBook.swift` | 17.2 KB | 2026-10-01 14:57 | 开局库 |
| `ChessMarvisNative/ChessMarvisNative/Core/Verifier.swift` | 10.7 KB | 2026-10-01 18:07 | 正确性校验（perft 等） |
| `ChessMarvisNative/ChessMarvisNative/UI/Controls.swift` | 14.5 KB | 2026-10-01 20:22 | 自绘控件 |
| `ChessMarvisNative/ChessMarvisNative/UI/MaterialKit.swift` | 12.6 KB | 2026-10-01 19:54 | 材质 / 毛玻璃效果 |
| `ChessMarvisNative/ChessMarvisNative/Views/AIInfoView.swift` | 3.4 KB | 2026-10-01 20:05 | AI 算法说明页 |
| `ChessMarvisNative/ChessMarvisNative/Views/AITestView.swift` | 26.5 KB | 2026-10-01 20:10 | AI 测试台 |
| `ChessMarvisNative/ChessMarvisNative/Views/AccountView.swift` | 8.0 KB | 2026-10-01 20:05 | 账号页 |
| `ChessMarvisNative/ChessMarvisNative/Views/BoardView.swift` | 14.9 KB | 2026-10-01 19:54 | 棋盘视图 |
| `ChessMarvisNative/ChessMarvisNative/Views/Components.swift` | 10.9 KB | 2026-10-01 19:54 | 通用组件 |
| `ChessMarvisNative/ChessMarvisNative/Views/GameView.swift` | 37.3 KB | 2026-10-01 20:22 | 对局页 |
| `ChessMarvisNative/ChessMarvisNative/Views/GameView.swift.bak` | 36.9 KB | 2026-10-01 20:11 | 对局页备份（工程内文件） |
| `ChessMarvisNative/ChessMarvisNative/Views/RootView.swift` | 19.5 KB | 2026-10-01 20:09 | 根视图 / 导航 |
| `ChessMarvisNative/ChessMarvisNative/Views/SettingsView.swift` | 19.1 KB | 2026-10-01 20:05 | 设置页 |
| `ChessMarvisNative/ChessMarvisNative/Views/Theme.swift` | 8.3 KB | 2026-10-01 19:52 | 主题定义 |
| `ChessMarvisNative/ChessMarvisNative/Resources/AIInfo.md` | 2.4 KB | 2026-10-01 17:59 | AI 算法说明文本 |
| `ChessMarvisNative/ChessMarvisNative/Resources/Manrope.ttf` | 160.8 KB | 2026-10-01 20:17 | 字体素材 |
| `ChessMarvisNative/ChessMarvisNative/Resources/Outfit.ttf` | 108.3 KB | 2026-10-01 20:17 | 字体素材 |
| `ChessMarvisNative/ChessMarvisNative/Resources/NotoSansSymbols2.ttf` | 1.2 MB | 2026-10-01 20:17 | 字体素材（符号） |
| `ChessMarvisNative/ChessMarvisNative/Assets.xcassets/` | 目录（187 imageset） | 2026-10-01 | 素材目录（棋子 / 棋盘 / 图标 / 头像等） |

### 11. 空目录

| 相对路径 | 职责 |
|---|---|
| `项目/` | 项目代码骨架（当前为空，Git 不跟踪空目录） |
| `文档/` | 文档资料骨架（当前为空，Git 不跟踪空目录） |

---

*本索引由 Agent 于 2026-10-01 生成、2026-10-02 每日巡检同步；新增 / 重命名 / 移动 / 删除文件后请重新生成。*
