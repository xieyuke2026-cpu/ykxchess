---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: 9d9d7813977ed1e7368c36a878c0ddb3_5ed9a8f7bd6411f19ba1525400638852
    ReservedCode1: YWdpBEQ7VkDHAwqGF+g4/+XNmfOA+Bnd1IH7GQQ337GOHNqkwrbMv2b9haZJTEjL2UCrgpQivt9clTzH4FOVzaM0LvSpCV0KoKtFkt9DeidApIg1TqBrgHtrLcD8g5vwHijHLC3QY2NvK36CKljqGrMcwD0YifZkAG39PcmjCAygA9oUHjuSS38Y5T0=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: 9d9d7813977ed1e7368c36a878c0ddb3_5ed9a8f7bd6411f19ba1525400638852
    ReservedCode2: YWdpBEQ7VkDHAwqGF+g4/+XNmfOA+Bnd1IH7GQQ337GOHNqkwrbMv2b9haZJTEjL2UCrgpQivt9clTzH4FOVzaM0LvSpCV0KoKtFkt9DeidApIg1TqBrgHtrLcD8g5vwHijHLC3QY2NvK36CKljqGrMcwD0YifZkAG39PcmjCAygA9oUHjuSS38Y5T0=
---

# Chess Marvis

把单文件网页版国际象棋应用 `chess-marvis.html` 封装成的 **iOS + macOS 原生应用**（单 Xcode target 多平台工程）。
网页原文件**字节级不变**地随 App 打包，界面与逻辑与原 HTML 完全一致。

- 工程名：`ChessMarvis`
- 显示名：`Chess Marvis`
- Bundle ID：`com.ryanxie.chessmarvis`
- 部署目标：iOS 17.0 / macOS 14.0
- 设备族：`1,2,6`（iPhone + iPad + Mac）

---

## 1. 环境要求

- macOS 14 或更高
- Xcode 15 或更高（本工程在 Xcode 27.0 / macOS 27.0 上验证通过）
- 无需 CocoaPods / SPM / 任何第三方依赖，全部为系统框架（SwiftUI / WebKit / Network）

---

## 2. 如何打开

双击工程文件即可：

```
/Users/ryanxie/Desktop/agent work place/ChessMarvis/ChessMarvis.xcodeproj
```

工程只有一个 target、一个 scheme（都叫 `ChessMarvis`），打开后在 Xcode 顶部的运行目标下拉框里直接选 macOS 或 iOS 即可。

---

## 3. 如何运行

### 3.1 在 Mac 上运行

1. Xcode 顶部 scheme 选 `ChessMarvis`。
2. 运行目标（destination）选 **My Mac**。
3. 按 `⌘R` 运行。

命令行等价验证：

```bash
cd "/Users/ryanxie/Desktop/agent work place/ChessMarvis"
xcodebuild -scheme ChessMarvis -destination 'platform=macOS' build
```

### 3.2 在 iOS 模拟器运行

1. 运行目标选任意 iPhone 模拟器（如 iPhone 18 Pro）。
2. 按 `⌘R` 运行。

命令行等价验证：

```bash
cd "/Users/ryanxie/Desktop/agent work place/ChessMarvis"
xcodebuild -scheme ChessMarvis -destination 'generic/platform=iOS Simulator' build
```

### 3.3 在 iPhone / iPad 真机运行

真机需要代码签名，步骤：

1. 用数据线连接设备，并在设备上选择「信任此电脑」。
2. Xcode 中选中左侧导航栏最上方的蓝色项目图标 `ChessMarvis` → **TARGETS → ChessMarvis → Signing & Capabilities**。
3. 勾选 **Automatically manage signing**。
4. **Team** 下拉里选择你自己的 Apple ID 个人开发者账号
   （若列表为空：Xcode 菜单 `Settings → Accounts → +` 添加 Apple ID，免费账号即可）。
5. 必要时把 **Bundle Identifier** 改成全局唯一值（例如 `com.你的名字.chessmarvis`），因为 `com.ryanxie.chessmarvis` 可能已被占用。
6. 顶部运行目标选择你的设备，按 `⌘R`。
7. 首次运行后，如果 App 打不开，去 iPhone「设置 → 通用 → VPN与设备管理」里信任该开发者证书。

---

## 4. 如何替换 HTML 源文件

网页内容只以一份资源文件的形式打包，替换即可更新 App 内容，**无需改动任何 Swift 代码**：

```
ChessMarvis/ChessMarvis/Resources/chess-marvis.html
```

步骤：

1. 用新版本的 HTML 覆盖上面这个文件（保持文件名 `chess-marvis.html` 不变）。
2. 回 Xcode 按 `⌘R` 重新运行（工程使用 Xcode 的文件系统同步组，新文件自动纳入 target，无需手动 Add Files）。
3. 若 Xcode 未刷新，菜单 `File → Packages → Reset Package Caches` 无关，直接 `Product → Clean Build Folder`（⇧⌘K）后再运行即可。

注意事项：

- 文件名必须保持 `chess-marvis.html`，改名需要同步修改 `HTMLResource.swift` 中的常量。
- 替换后的 HTML 仍应保持「单文件、零外部依赖」；若引入了外部 CDN 资源，本地 HTTP 服务不会代理外网，页面会加载失败。
- 若新 HTML 使用了新的浏览器能力（如 IndexedDB、Service Worker），请确认其在本 App 的 `http://127.0.0.1:<固定端口>` origin 下可用。

---

## 5. 工程结构

```
ChessMarvis/
├── ChessMarvis.xcodeproj/          # Xcode 工程（含共享 scheme）
├── ChessMarvis/
│   ├── ChessMarvisApp.swift        # App 入口，创建主窗口
│   ├── ContentView.swift           # 极简 SwiftUI 壳：全屏铺满 WebView + 服务状态提示
│   ├── ChessWebView.swift          # WKWebView 封装 + WKUIDelegate/WKNavigationDelegate
│   ├── LocalHTTPServer.swift       # 本地 HTTP 服务（NWListener，仅监听 127.0.0.1）
│   ├── HTMLResource.swift          # 从 Bundle 定位 chess-marvis.html
│   └── Resources/
│       └── chess-marvis.html       # 网页源文件（字节级不变，唯一内容来源）
└── README.md
```

---

## 6. 关键实现说明

### 6.1 为什么需要本地 HTTP 服务，而不是直接 loadFileURL

原网页依赖两类在 `file://` 源下会被浏览器安全模型限制的能力：

- **Blob URL 创建 Web Worker**：AI 引擎跑在 Worker 里，`file://` 源下 Worker 会被限制或跨源报错，AI 对局/分析会失效。
- **localStorage 持久化**：账号、设置、对局历史、开局热力图都存在 localStorage，`file://` 源下无法稳定持久化。

因此 App 内置一个极简 HTTP 服务：

- 使用 `Network.framework` 的 `NWListener`，`requiredLocalEndpoint` 绑定 **127.0.0.1**（`127.0.0.1:47653`），**只监听回环地址，不对外网暴露**，零外部网络访问。
- 只响应一个资源：该 HTML 文件（其余路径返回 404）。
- 端口号固定为 `47653`，并落盘到 `UserDefaults`（key：`ChessMarvis.localHTTPServer.port`），保证每次启动 **origin 稳定不变**，localStorage 数据才能跨启动保留。
- 若端口被占用或监听失败，会退回 `loadFileURL`，界面顶部会出现一条降级提示，说明部分功能可能不可用。

验证方式（App 运行中执行）：

```bash
lsof -nP -iTCP:47653 -sTCP:LISTEN
# 输出示例：ChessMarv ... TCP 127.0.0.1:47653 (LISTEN)
curl -I http://127.0.0.1:47653/chess-marvis.html
```

### 6.2 数据持久化

使用 `WKWebsiteDataStore.default()`（非临时数据存储），localStorage 会写入：

- macOS：`~/Library/WebKit/com.ryanxie.chessmarvis/WebsiteData/...`
- iOS：App 沙盒内的 `Library/WebKit/com.ryanxie.chessmarvis/WebsiteData/...`

由于端口固定、origin 固定，上述目录不会因重启而漂移。

### 6.3 平台差异处理

| 能力 | macOS | iOS |
| --- | --- | --- |
| 文件导入（`<input type=file>`） | 实现 `WKUIDelegate.runOpenPanel`，弹原生文件选择面板 | 由系统原生 picker 接管，无需额外实现 |
| 弹窗（`alert/confirm/prompt`） | 实现 `runJavaScriptAlertPanel` / `ConfirmPanel` / `TextInputPanel` | 同左 |
| 文件下载 | 实现 `WKDownloadDelegate`，导出文件到「下载」目录 | 同左 |
| 页面缩放 / 双击缩放 | 关闭放大（`allowsMagnification = false`）+ 注入 viewport / dblclick 拦截 | 关闭 `pinchGestureRecognizer`、`allowsLinkPreview` |
| 橡皮筋回弹 | 注入 CSS `overscroll-behavior: none` | `scrollView.bounces = false` 等 |
| 安全区适配 | — | `contentInsetAdjustmentBehavior = .never` + SwiftUI 忽略安全区 |
| 触摸事件 | 不拦截 | 不拦截，页面自身拖拽 / 触摸双通道原样工作 |

其他：`isInspectable = true` 便于用 Safari 开发者工具调试；允许内联媒体播放；禁用链接预览。

---

## 7. 构建验证结果

| 项目 | 命令 | 结果 |
| --- | --- | --- |
| scheme 可见 | `xcodebuild -project ChessMarvis.xcodeproj -list` | 通过，Target/Scheme 均为 `ChessMarvis` |
| macOS 构建 | `xcodebuild -scheme ChessMarvis -destination 'platform=macOS' build` | **BUILD SUCCEEDED**，0 error |
| iOS 构建 | `xcodebuild -scheme ChessMarvis -destination 'generic/platform=iOS Simulator' build` | **BUILD SUCCEEDED**，0 error |
| HTML 完整性 | 打包产物内 `chess-marvis.html` MD5 | `600a87fa3abd65f1230643ff3d926b66`，与源文件一致 |
| 运行时（macOS） | 启动 App，页面正常渲染 | 窗口标题 `Chess Marvis`，页面完整渲染 |
| 运行时（iOS） | 模拟器安装启动 | 页面完整渲染，localStorage 写入成功 |

唯一告警为 `appintentsmetadataprocessor: Metadata extraction skipped, no AppIntents.framework dependency found`，
属系统级提示（工程未使用 AppIntents），不影响功能与上架。

---

## 8. 分发（可选）

工程未开启 App Sandbox 与 Hardened Runtime。若要上架 Mac App Store，需要：

1. Signing & Capabilities 中开启 App Sandbox，并勾选 `Outgoing Connections (Client)`（本地回环监听需要网络权限）。
2. 开启 Hardened Runtime。
3. 配置发布用的 Team 与证书，`Product → Archive` 后通过 Organizer 分发。
*（内容由AI生成，仅供参考）*
