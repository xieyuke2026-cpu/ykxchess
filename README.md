# agent work place · 工作环境说明

> 本目录为 Agent 统一工作环境（agent work space）。所有项目、日志与文档均在此目录内组织，禁止写入系统目录或其他无关位置。

## 目录结构

| 目录 | 用途 | 说明 |
|---|---|---|
| `项目/` | 项目代码 | 存放各项目源码、单文件应用、脚本等开发产物。每个项目建议单独建子目录（如 `项目/chess/`）。 |
| `日志/` | 工作日志 | 存放每日 / 每次任务的执行日志、变更记录、问题排查记录。建议按 `YYYY-MM-DD.md` 命名；子目录 `日志/runtime/` 存放本地服务 / 隧道的运行时状态（pid、日志、公网地址）。 |
| `备份/` | 历史备份 | 存放 `chess-marvis.html` 的历史版本快照（命名见下），用于回滚与比对。 |
| `文档/` | 文档资料 | 存放需求说明、设计文档、使用手册、调研报告等非代码类文档。 |
| `素材/` | 素材资源 | 存放图片、音视频、字体、模板等静态资源与参考资料。 |
| `发布/` | 发布目录 | 静态站发布输出（`index.html` + `chess-marvis.html`），由部署任务维护，仅供对外托管。 |
| `部署/` | 部署脚本 | 本地静态服务 / 隧道的启动、停止脚本与 LaunchAgent 模板。 |
| `构建产物/` | 构建产物 | 原生端发布包（`ChessMarvis-macOS.zip`、`ChessMarvis-iOS-unsigned.ipa`）、说明文档（`BUILD-INFO.md`、`ATTRIBUTIONS.md`）与已构建 App（`ChessMarvisNative 2.app`），由构建任务生成（`.gitignore` 已忽略）。 |
| `temp_dd/` | 构建中间产物 | Xcode 构建中间目录（巡检时点约 416 MB，2026-10-02 由构建任务产生），非标准骨架目录，未被 `.gitignore` 忽略。 |
| `ChessMarvis/` | 原生壳工程 | SwiftUI + WKWebView 封装 `chess-marvis.html` 的 macOS 工程，由原生移植任务维护。 |
| `ChessMarvisNative/` | 原生实现工程 | 纯原生 Swift + SwiftUI 实现（无 WebView / HTML / JS），**当前处于活跃开发中**，见“待观察”。 |
| `.git/`、`.gitignore` | 版本控制 | 2026-10-01 初始化的本地 Git 仓库（未配置远端）；`.gitignore` 忽略 `构建产物/`、`日志/`、`备份/`、`.superpowers/` 等。 |
| `.superpowers/` | 工具状态 | 站内工具运行态目录，由工具自身管理，不纳入整理。 |
| 根目录 | 入口与说明 | 仅保留 `README.md`、`INDEX.md`（中文索引）与正在处理的入口文件 `chess-marvis.html`，避免堆积。 |

> **命名语言约定（2026-10-01 汉化）**：顶层目录与人类可读文档（日志、备份、文档、素材、报告）统一采用中文命名；产品 / 工程专名——`chess-marvis`、`ChessMarvis`、`ChessMarvisNative`、Xcode 工程（`.xcodeproj`）、Swift 源码、构建产物（`.app/.ipa/.zip`）、部署脚本（`部署/*.sh`、`部署/*.plist`）、入口文件 `chess-marvis.html` / `index.html`、`README.md`——一律保持原名，避免编译与部署失效。

## 索引与协作约定

### 中文索引列表（INDEX.md）

- 根目录 `INDEX.md` 为**全库中文索引**，登记每个目录的职责，以及每个文件的用途、大小、修改时间与相对路径，便于人与 Agent 检索定位。
- 新增、重命名、移动或删除文件后，应重新生成 `INDEX.md`（见下方工作约定）。

### 工作约定（每次任务完成后执行）

每次任务完成后，按以下三步收尾：

1. **重置索引**：重新生成根目录 `INDEX.md`，使索引与磁盘上的目录、文件保持一致。
2. **更新 Git**：对仓库内已跟踪路径的改名使用 `git mv` 保留历史；提交全部变更并使用规范中文 commit message；**不改写已有历史、不强制推送**。
3. **追加工作日志**：在 `日志/` 下新增一份带时间戳的中文工作日志，记录时间、改动清单、目录 / 文件重命名映射与遗留事项。

### 其它协作约定

1. **中间产物**：临时脚本、缓存、清单等写入会话的中间产物目录（temp），不落在本目录。
2. **最终产出**：任务最终产物按类型归入上述对应目录。
3. **文件命名**：项目内文件避免空格，使用 `-` 或 `_` 连接；保留必要的中文名以便识别。
4. **改动留痕**：对既有文件的实质性修改，应在 `日志/` 中登记（时间、文件、改动摘要）。
5. **安全底线**：不得在本目录内执行格式化、批量删除等破坏性操作；删除一律优先移入回收站。
6. **备份管理**：`备份/` 快照按 `chess-marvis_<YYYYMMDD>_<HHMMSS>[_<阶段中文名>].html` 命名；内容完全相同的重复快照应去重（移入回收站），仅保留唯一版本。

## 当前已有内容

| 文件 / 目录 | 说明 |
|---|---|
| `chess-marvis.html` | 国际象棋单页应用（含 AI 引擎、Web Worker、开局库、残局表、回放与测试沙盘等）；当前为**代码精简版**（3817 行 / 460,764 B / md5 `600a87fa3abd65f1230643ff3d926b66`），UI 优化版本已回滚并保留于 `备份/`。 |
| `README.md` | 本说明文件。 |
| `INDEX.md` | 全库中文索引列表（目录职责 + 每个文件用途 / 大小 / 修改时间 / 相对路径）。 |
| `日志/` | 工作日志，已收录 14 份 `.md`（每日巡检 4 份：20260927 / 20260930 / 20261001 / 20261002；任务日志 10 份：第一批修复优化、第一批改动复验、部署公网域名、静态托管侦察、EdgeOne 部署、纯本地化、代码精简、界面优化、回滚界面版本、重组与汉化），另含精简任务证据文件（2 份 `.txt` 选招比对、3 份 `.json` 浏览器实测证据）与 `技能中心-EdgeOne-安装-20260927-204139.log` 安装日志 1 份；`日志/runtime/` 为本地服务运行态。 |
| `备份/` | `chess-marvis.html` 的历史快照 10 份（2026-10-01 去重后）：8 份 09-26 / 09-27 迭代快照指纹互异；`chess-marvis_20261001_071107_精简前.html` 为代码精简任务的回滚源；`chess-marvis_20261001_121307_界面优化版.html` 为保留的 UI 优化版。 |
| `发布/`、`部署/` | 公网发布相关：发布输出目录与部署脚本 / LaunchAgent 模板，由部署任务维护。 |
| `ChessMarvis/` | 原生壳工程（SwiftUI + WKWebView 封装 `chess-marvis.html`），由原生移植任务维护。 |
| `ChessMarvisNative/` | 纯原生 Swift + SwiftUI 实现工程（无 WebView / HTML / JS 运行时），**当前处于活跃开发中**，见“待观察”。 |
| `构建产物/` | 原生端发布包：`ChessMarvis-macOS.zip`（14,313,383 B，2026-10-02 19:19 重构建）、`ChessMarvis-iOS-unsigned.ipa`（18,460,550 B，2026-10-02 19:20 重构建）、`BUILD-INFO.md`、`ATTRIBUTIONS.md` 与已构建 App `ChessMarvisNative 2.app`（2026-10-02 19:19；巡检时点正被运行中的 App 进程使用），由构建任务生成（`.gitignore` 已忽略）。 |
| `.git/`、`.gitignore` | 2026-10-01 初始化的本地 Git 仓库（未配置远端）；`.gitignore` 已忽略 `构建产物/`、`日志/`、`备份/`、`.superpowers/` 等。 |
| `.superpowers/` | 站内工具运行态目录，由工具自身管理，不纳入整理。 |
| `素材/` | 素材资源目录，现收录壁纸图片 1 张。 |
| `文档/`、`项目/` | 预留的标准骨架目录，当前为空。 |

### 已知问题

**已解决（2026-09-27）**

- ~~AI 的 Web Worker 代码块缺少起始标记 `WORKER_CODE_START`~~：已在 `chess-marvis.html` 中补回起始标记（并补回被 18 处引用的 `EVAL_WEIGHT` 权重表），`buildAIWorkerScript()` 可正常提取并构建 Worker，Worker 搜索不再降级。验证见 `日志/` 第一批日志。
  - 遗留：`chess-marvis.html` 中仍保留一段“标记缺失”的**过时注释**（所述问题已修复）。代码精简后位置由约 11120 行位移至第 1493-1494、2579-2582 行，建议下一批代码改动时清理。

**待处理**

- **难度对战面板终局语义**：`diffPlayOneGame` 在规则和棋（三次重复 / 50 步 / 子力不足，`bestMove` 为 `null`）时统一兜底为 `endReason: "ai_error"` 并判和，掩盖真实终局原因、削弱强弱档棋力可观测性。详见 `日志/chess-marvis_第一批改动复验_工作日志_20260927_1947.md`（P-A）。
  - 复核（2026-10-01）：`chess-marvis.html` 第 3482、3522 行兜底逻辑仍在，问题未修复。

**待观察（2026-10-01 巡检）**

- `ChessMarvisNative/` 原生实现工程处于活跃开发中（巡检时点：Xcode 相关进程存活，工作区含未提交改动 `Core/ChessAI.swift`、`Core/ChessCore.swift`，另有 `App/`、`UI/`、`Views/`、`Resources/`、`Assets.xcassets/` 等未跟踪文件）；该目录由原生任务自行维护，巡检不触碰。
- `ChessMarvis/`（WebView 壳）与 `ChessMarvisNative/`（纯原生）两套原生工程并存，功能范围重叠，保留策略待明确。
- `备份/` 去重记录（2026-10-01）：`20260929_190537_pre-slim1.html`（与 `chess-marvis_20261001_071107_精简前.html` 内容完全相同）与 `20261001_114323_pre-ui.html`（与活跃文件及 `发布/` 两副本字节级相同）已移入回收站，仅保留唯一版本。
- 本地静态服务（`python3 -m http.server 8787`，PID 54693）自 2026-09-27 起常驻运行；`日志/runtime/remote_index.html` 仍为精简前旧版索引，若继续对外使用需重新同步；如需回收，停止服务后可整体删除 `日志/runtime/`。
- **目录汉化后的部署生效（2026-10-01 重组）**：`部署/*.plist` 内写死的绝对路径（`public`→`发布`、`logs/runtime`→`日志/runtime`）已同步更新，但**已安装到 `~/Library/LaunchAgents` 的 LaunchAgent 副本可能仍指向旧路径**，需 `launchctl unload/load` 重载后才生效；本次未自行重启 / 重载，详见本次工作日志遗留事项。

**待观察（2026-10-02 巡检）**

- `ChessMarvisNative/` 原生实现工程仍在活跃开发中（巡检时点：`Core/ChessAI.swift`、`Core/ChessCore.swift` 有未提交改动；`App/`、`UI/`、`Views/`、`Resources/`、`Assets.xcassets/`、`.xcodeproj/`、`ATTRIBUTIONS.md` 未跟踪；PID 38555 正在运行 `构建产物/ChessMarvisNative 2.app`）；该目录由原生任务自行维护，巡检不触碰。
- `构建产物/` 于 2026-10-02 19:19–19:20 由构建任务重构建：`ChessMarvisNative 2.app`、`ChessMarvis-macOS.zip`、`ChessMarvis-iOS-unsigned.ipa` 时间戳一致，且 zip 内 App 二进制与磁盘 App 二进制同为 8,842,736 B（一致）；但 `BUILD-INFO.md`（2026-10-01 22:13）仍记载旧体积（zip 14,286,630 B / ipa 18,446,143 B），与现值不符，需构建任务复核并同步发布说明。
- 本地静态服务异常：`python3 -m http.server 8787`（PID 54693，2026-09-27 20:14 启动）`--directory` 仍指向汉化前旧路径 `…/agent work place/public`，该目录已不存在，实测 `http://127.0.0.1:8787/` 返回 404，服务已失效。
- 另有一路常驻服务 `python3 -m http.server 8765`（PID 12606，工作目录＝工作区根，实测返回 200）在 `127.0.0.1` 暴露整个工作区，非 `部署/` 脚本所启，来源与去留待确认。
- `~/Library/LaunchAgents/` 内实测无 `chess` 相关 plist：`部署/*.plist` 模板未被安装或已被移除，静态服务并非由 launchd 托管（README 原"LaunchAgent 副本可能仍指旧路径"待观察项据此更正）。
- `temp_dd/`（约 416 MB，Xcode 构建中间产物）未被 `.gitignore` 忽略，`git status` 持续显示为未跟踪项，建议由发起构建的任务清理或补入忽略规则。
- `备份/` 去重记录（2026-10-02 巡检）：10 份快照 md5 逐份互异，无重复项，本轮无需去重（删除计数 0）；已登记的 `chess-marvis_20261001_071107_精简前.html`（代码精简回滚源）与 `chess-marvis_20261001_121307_界面优化版.html`（UI 优化版）均保留。
