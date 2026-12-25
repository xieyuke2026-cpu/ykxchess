import SwiftUI
import UniformTypeIdentifiers

struct GameView: View {
    let palette: Palette
    let back: () -> Void
    @EnvironmentObject var session: GameSession
    @EnvironmentObject var store: Store

    @Environment(\.horizontalSizeClass) private var hSize

    @State private var panelTab = 0
    @State private var exporting = false
    @State private var importDoc: TextFileDocument? = nil
    @State private var importing = false
    @State private var showPGNSheet = false

    /// 开局设置（AI 难度 / 时间控制）在人机与残局对局开始前展示，首着落下后收起
    @State private var setupOpen = true

    private let timeOptions: [(String, Int, Int)] = [
        ("不限时", 0, 0), ("1+0", 1, 0), ("3+2", 3, 2), ("5+0", 5, 0), ("10+0", 10, 0)
    ]
    private let difficultyIcons = ["sprout", "shield", "swords", "brain", "skull", "flame"]

    private var isCompact: Bool { hSize == .compact }

    /// 仅在「AI 参与且尚未落子」的开局阶段展示设置
    private var showsSetup: Bool {
        guard session.mode != .pvp else { return false }
        return setupOpen && session.records.isEmpty && !session.replayMode
    }

    var body: some View {
        Group {
            if isCompact {
                ScrollView {
                    VStack(spacing: 12) {
                        boardColumn
                        sidePanel
                        if session.devMode { devPanel }
                    }
                    .padding(12)
                }
            } else {
                HStack(alignment: .top, spacing: 14) {
                    ScrollView { boardColumn.padding(14) }
                        .frame(maxWidth: .infinity)
                    GeometryReader { sideGeo in
                        ScrollView {
                            VStack(spacing: 12) {
                                sidePanel
                                if session.devMode { devPanel }
                            }
                            .padding(14)
                            .frame(minHeight: sideGeo.size.height, alignment: .top)
                        }
                    }
                    .frame(width: 400)
                    .background(palette.panel.opacity(0.35))
                }
            }
        }
        .overlay(alignment: .bottom) {
            if let toast = session.toast {
                HStack(spacing: 5) {
                    IconGlyph(name: "check", size: 9.5, tint: palette.dim)
                    Text(toast)
                        .font(ArtFont.text(10.5, .medium))
                        .foregroundStyle(palette.dim)
                        .lineLimit(1)
                }
                .padding(.horizontal, 10).padding(.vertical, 4)
                .background(Capsule().fill(.ultraThinMaterial))
                .overlay(Capsule().strokeBorder(palette.line, lineWidth: 1))
                .clipShape(Capsule())
                .padding(.bottom, 6)
                .allowsHitTesting(false)
                .transition(.opacity.combined(with: .offset(y: 8)))
            }
        }
        .animation(.easeOut(duration: 0.22), value: session.toast)
        .onChange(of: session.records.count) { _, newValue in
            // 首着落下后收起开局设置；重新开局（记录清空）时再次出现
            withAnimation(.easeInOut(duration: 0.25)) {
                setupOpen = (newValue == 0)
            }
        }
        .fileExporter(isPresented: $exporting, document: TextFileDocument(text: session.pgnText()),
                      contentType: .plainText, defaultFilename: "ChessMarvis-\(session.mode.rawValue)") { _ in }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.plainText, .text]) { result in
            if case .success(let url) = result {
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                if let text = try? String(contentsOf: url, encoding: .utf8) {
                    session.importPGN(text)
                    panelTab = 1
                } else {
                    session.showToast("文件读取失败")
                }
            }
        }
        .sheet(isPresented: $showPGNSheet) {
            PGNSheet(palette: palette, text: session.pgnText())
        }
    }

    // MARK: - 棋盘列

    private var boardColumn: some View {
        VStack(spacing: 10) {
            if showsSetup { setupPanel.transition(.opacity) }

            statusBar

            thinkingStrip

            HStack(alignment: .top, spacing: 10) {
                EvalBar(pawns: session.evalPawns, palette: palette)
                    .frame(width: 14)
                    .frame(maxHeight: .infinity)

                ZStack {
                    BoardView(board: session.displayBoard(),
                              theme: session.theme,
                              flipped: session.flipped,
                              selected: session.replayMode ? nil : session.selected,
                              legalTargets: session.replayMode ? [] : session.legalTargets,
                              lastMove: session.replayMode ? nil : session.lastMove,
                              heat: session.heatValues(),
                              showHeat: session.showHeatmap,
                              dragEnabled: session.settings.dragEnabled,
                              interactive: !session.replayMode,
                              pieceSet: palette.pieceSet,
                              animated: !palette.reduceMotion,
                              onTap: { session.tapSquare($0) },
                              onDragMove: { session.dragMove(from: $0, to: $1) })

                    if let pending = session.promotionPending {
                        PromotionOverlay(color: session.board.turn, palette: palette) { type in
                            session.resolvePromotion(type)
                        } cancel: {
                            session.cancelPromotion()
                        }
                    }

                    if session.status != .playing {
                        GameOverBanner(text: session.statusText(),
                                       detail: session.endMessage(),
                                       palette: palette) {
                            session.newGame(mode: session.mode)
                        }
                    }
                }
                .frame(maxWidth: 620)
            }
            .frame(maxHeight: 640)

            clocksRow
            actionRow
        }
        .frame(maxWidth: 700)
    }

    private var statusBar: some View {
        HStack(spacing: 10) {
            HStack(spacing: 5) {
                IconGlyph(name: session.mode == .pvp ? "users" : "bot", size: 10, tint: .white)
                Text(session.mode.title)
                    .font(ArtFont.text(11.5, .bold))
                    .foregroundStyle(Color.white)
            }
            .padding(.horizontal, 10).padding(.vertical, 5)
            .background(LinearGradient(colors: session.mode == .pvp
                                       ? [palette.purple, palette.purple.opacity(0.75)]
                                       : [palette.blue, palette.blue.opacity(0.75)],
                                       startPoint: .topLeading, endPoint: .bottomTrailing))
            .clipShape(Capsule())

            Text(session.statusText())
                .font(ArtFont.text(12.5, .semibold))
                .foregroundStyle(palette.text)

            if session.mode != .pvp {
                Text("AI " + OPPONENT_CONFIG[session.difficulty].label)
                    .font(ArtFont.text(10.5, .medium))
                    .foregroundStyle(palette.text)
                    .padding(.horizontal, 7).padding(.vertical, 3)
                    .background(palette.panelFill(cornerRadius: 6))
            }
            if session.mode == .endgame {
                Text(GameSession.endgameName(session.endgameType))
                    .font(ArtFont.text(10.5, .medium)).foregroundStyle(palette.dim)
            }
            Spacer()
            Text(session.evalVerdict)
                .font(ArtFont.text(11, .semibold))
                .foregroundStyle(palette.accent)
            Text(String(format: "%+.2f", session.evalPawns))
                .font(ArtFont.numeric(11, .semibold))
                .foregroundStyle(palette.dim)
        }
        .padding(.horizontal, 10).padding(.vertical, 8)
        .background(palette.panel)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.line, lineWidth: 1))
    }

    // MARK: 开局设置（AI 难度 / 时间控制）—— 仅在对局开始前展示

    private var setupPanel: some View {
        Panel(title: "开局设置", palette: palette, icon: "sliders-horizontal") {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 5) {
                    IconGlyph(name: "brain", size: 10.5, tint: palette.dim)
                    Text("AI 难度").font(ArtFont.text(11.5, .semibold)).foregroundStyle(palette.text)
                    Spacer(minLength: 0)
                    Text("当前：\(OPPONENT_CONFIG[currentDifficulty].label)")
                        .font(ArtFont.numeric(10, .medium)).foregroundStyle(palette.dim)
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 118), spacing: 8)], spacing: 8) {
                    ForEach(Array(OPPONENT_CONFIG.enumerated()), id: \.offset) { idx, cfg in
                        difficultyChip(idx: idx, cfg: cfg)
                    }
                }
            }

            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 5) {
                    IconGlyph(name: "timer", size: 10.5, tint: palette.dim)
                    Text("对局时间").font(ArtFont.text(11.5, .semibold)).foregroundStyle(palette.text)
                    Spacer(minLength: 0)
                }
                Picker2(options: timeOptions.map { $0.0 },
                        selection: timeOptions.firstIndex(where: { $0.1 == session.timeLimitMin && $0.2 == session.timeInc }) ?? 2,
                        palette: palette) { idx in
                    session.configureClock(minutes: timeOptions[idx].1, increment: timeOptions[idx].2)
                }
            }

            HStack(spacing: 10) {
                Button {
                    session.newGame(mode: session.mode)
                    setupOpen = false
                } label: {
                    HStack(spacing: 5) {
                        IconGlyph(name: "play", size: 11, tint: .white)
                        Text("开始对局").font(ArtFont.text(12, .semibold)).foregroundStyle(Color.white)
                    }
                    .padding(.horizontal, 16).padding(.vertical, 8)
                    .background(LinearGradient(colors: [palette.green, palette.green.opacity(0.78)],
                                               startPoint: .topLeading, endPoint: .bottomTrailing))
                    .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                Text("难度与时间仅在本局开局前可调，落子后自动收起")
                    .font(ArtFont.text(9.5, .regular)).foregroundStyle(palette.dim)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
        }
    }

    private var currentDifficulty: Int {
        max(0, min(session.difficulty, OPPONENT_CONFIG.count - 1))
    }

    @ViewBuilder
    private func difficultyChip(idx: Int, cfg: OpponentConfig) -> some View {
        let selected = session.difficulty == idx
        Button {
            store.updateSettings { $0.difficulty = idx }
            session.difficulty = idx
        } label: {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 5) {
                    IconGlyph(name: difficultyIcons[idx % difficultyIcons.count], size: 12,
                              tint: selected ? Color.white : palette.dim)
                    Text(cfg.label).font(ArtFont.text(11.5, .semibold))
                        .foregroundStyle(selected ? Color.white : palette.text)
                    Spacer(minLength: 0)
                }
                Text("深度 \(cfg.depth) · \(cfg.timeMs)ms")
                    .font(ArtFont.numeric(9.5, .medium)).foregroundStyle(palette.dim)
                Text("失误 \(Int(cfg.blunderRate * 100))% · 噪声 \(cfg.evalNoise)")
                    .font(ArtFont.numeric(9.5, .medium)).foregroundStyle(palette.dim)
            }
            .padding(8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background {
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .fill(selected
                          ? AnyShapeStyle(LinearGradient(colors: [palette.blue, palette.blue.opacity(0.78)],
                                                         startPoint: .topLeading, endPoint: .bottomTrailing))
                          : AnyShapeStyle(palette.elev.opacity(0.55)))
                    .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous)
                        .strokeBorder(selected ? palette.blue : palette.line, lineWidth: 1))
            }
            .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    // MARK: 思考状态条
    //
    // 固定在棋盘上方、常驻占位且高度恒定：思考开始 / 结束只切换条内文案与指示点，
    // 不插入或移除视图，因此棋盘不会位移跳动，也不会遮挡对局。
    // 完整思考详情（深度 / 节点 / NPS / 分值 / PV / 开局库 / 日志）仅在开发者面板中呈现。

    private var thinkingStrip: some View {
        HStack(spacing: 7) {
            ZStack {
                if session.thinking.active {
                    ThinkingPulse(palette: palette)
                } else {
                    IconGlyph(name: session.thinking.depth > 0 ? "check" : "brain", size: 9.5,
                              tint: session.thinking.depth > 0 ? palette.green : palette.dim)
                }
            }
            .frame(width: 14, height: 12)

            Text(stripTitle)
                .font(ArtFont.text(10.5, .medium))
                .foregroundStyle(session.thinking.active ? palette.text : palette.dim)
                .lineLimit(1)
                .truncationMode(.tail)

            Spacer(minLength: 0)

            if session.thinking.active {
                Text("深度 \(session.thinking.depth)")
                    .font(ArtFont.numeric(10, .medium)).foregroundStyle(palette.dim)
                    .lineLimit(1)
            } else if session.thinking.depth > 0 {
                Text(String(format: "深度 %d · %+.2f", session.thinking.depth, Double(session.thinking.score) / 100.0))
                    .font(ArtFont.numeric(10, .medium)).foregroundStyle(palette.dim)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, 10)
        .frame(height: 28)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.panelFill(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8)
            .strokeBorder(session.thinking.active ? palette.blue.opacity(0.55) : palette.line, lineWidth: 1))
    }

    private var stripTitle: String {
        if session.thinking.active { return session.thinking.title }
        if session.thinking.depth > 0 { return "AI 已完成计算 · 轮到\(session.sideToMoveName)走子" }
        if session.mode == .pvp { return "双人对战 · 白方先行" }
        return "AI 待命 · 落子后开始计算"
    }

    private var clocksRow: some View {
        HStack(spacing: 10) {
            clockCard(name: "白方", time: session.clock.white, active: session.board.turn == 0, palette: palette)
            clockCard(name: "黑方", time: session.clock.black, active: session.board.turn == 1, palette: palette)
            VStack(alignment: .leading, spacing: 2) {
                CapturedRow(codes: session.capturedByWhite, palette: palette, label: "白吃")
                CapturedRow(codes: session.capturedByBlack, palette: palette, label: "黑吃")
            }
            .frame(maxWidth: .infinity)
        }
    }

    private func clockCard(name: String, time: Double, active: Bool, palette: Palette) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                Circle()
                    .fill(active ? palette.green : palette.dim.opacity(0.5))
                    .frame(width: 5, height: 5)
                Text(name).font(ArtFont.text(9.5, .semibold)).foregroundStyle(palette.dim)
            }
            Text(session.clock.enabled ? Self.clockText(time) : "不限时")
                .font(ArtFont.numeric(15, .bold))
                .foregroundStyle(active ? palette.green : palette.text)
                .animation(.easeOut(duration: 0.25), value: time)
        }
        .padding(.horizontal, 10).padding(.vertical, 7)
        .frame(width: 98, alignment: .leading)
        .background(palette.panelFill(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9)
            .stroke(active ? palette.green.opacity(0.75) : palette.line, lineWidth: active ? 1.2 : 1))
        .shadow(color: active ? palette.green.opacity(0.18) : .clear, radius: 6)
    }

    private var actionRow: some View {
        HStack(spacing: 8) {
            ActionTile(icon: "rotate-ccw", title: "新局", palette: palette) { session.newGame(mode: session.mode) }
            ActionTile(icon: "undo-2", title: "悔棋", palette: palette) { session.undo() }
            ActionTile(icon: "lightbulb", title: "提示", palette: palette) { session.hint(); panelTab = 0 }
            ActionTile(icon: "repeat-2", title: "翻转", palette: palette) { session.flipped.toggle() }
            ActionTile(icon: session.replayMode ? "x" : "history", title: session.replayMode ? "退出回放" : "回放",
                       palette: palette) {
                if session.replayMode { session.exitReplay() } else { session.enterReplay(); panelTab = 1 }
            }
            ActionTile(icon: "copy", title: "复制 FEN", palette: palette) {
                PlatformClipboard.copy(session.fenText())
                session.showToast("FEN 已复制到剪贴板")
            }
            Menu {
                Button("导出 PGN 文件") { exporting = true }
                Button("查看 PGN") { showPGNSheet = true }
                Button("复制 PGN") {
                    PlatformClipboard.copy(session.pgnText())
                    session.showToast("PGN 已复制到剪贴板")
                }
                Button("导入 PGN 文件") { importing = true }
                Button("粘贴导入 PGN") {
                    if let text = PlatformClipboard.paste(), text.contains("1.") || text.contains("[Event") {
                        session.importPGN(text)
                        panelTab = 1
                    } else {
                        session.showToast("剪贴板中没有可识别的 PGN")
                    }
                }
            } label: {
                VStack(spacing: 3) {
                    IconGlyph(name: "file-text", size: 13, tint: palette.accent)
                    Text("PGN").font(ArtFont.text(10, .medium))
                }
                .frame(width: 62, height: 44)
                .foregroundStyle(palette.text)
                .background(palette.panelFill(cornerRadius: 9))
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .frame(width: 62)

            Spacer()
        }
    }

    // MARK: - 右侧面板

    private var sidePanel: some View {
        VStack(spacing: 10) {
            Picker2(options: ["局面", "走子", "复盘", "引擎"], selection: panelTab, palette: palette,
                    icons: ["layout-grid", "list-ordered", "search-check", "cpu"]) { panelTab = $0 }
            Group {
                switch panelTab {
                case 0: positionPanel
                case 1: movesPanel
                case 2: analysisPanel
                default: enginePanel
                }
            }
            .frame(maxHeight: .infinity, alignment: .top)
        }
    }

    private var positionPanel: some View {
        VStack(alignment: .leading, spacing: 10) {
            Panel(title: "局势面板", palette: palette, icon: "activity") {
                let clamped = max(-6.0, min(6.0, session.evalPawns))
                HStack(alignment: .top, spacing: 12) {
                    DonutGauge(segments: [
                        (label: "白方", value: 0.5 + clamped / 12.0, color: palette.blue),
                        (label: "黑方", value: 0.5 - clamped / 12.0, color: palette.dim)
                    ], palette: palette, centerTitle: "评估",
                       centerValue: String(format: "%+.2f", clamped))
                    VStack(alignment: .leading, spacing: 6) {
                        MiniStat(label: "评估", value: String(format: "%+.2f", clamped), palette: palette,
                                 color: clamped >= 0 ? palette.green : palette.red, icon: "scale")
                        MiniStat(label: "回合", value: "\(session.records.count / 2 + 1)", palette: palette, icon: "timer")
                    }
                    .frame(width: 148, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }

                // 评估走势图作为面板内唯一的弹性元素：吸收卡片余量，避免出现大片空洞
                EvalChartView(values: session.evalHistory, palette: palette)
                    .frame(minHeight: 90, maxHeight: .infinity)

                HStack(spacing: 4) {
                    IconGlyph(name: "gauge", size: 9, tint: palette.dim)
                    Text("五维度结构化评分（白方视角，单位：兵）")
                        .font(ArtFont.text(9.5, .medium)).foregroundStyle(palette.dim)
                }

                let dims = GameSession.dims(session.board)
                let rows: [(String, Int)] = [("子力", dims.material), ("位置", dims.position),
                                             ("兵结构", dims.pawns), ("王安全", dims.king),
                                             ("主动权", dims.initiative)]
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    HStack(spacing: 8) {
                        Text(row.0)
                            .font(ArtFont.text(10.5, .medium)).foregroundStyle(palette.text)
                            .frame(width: 46, alignment: .leading)
                        DimBar(value: Double(row.1), palette: palette, width: 96)
                        Spacer(minLength: 0)
                        Text(String(format: "%+.2f", Double(row.1)))
                            .font(ArtFont.numeric(10, .medium)).foregroundStyle(palette.dim)
                            .frame(width: 42, alignment: .trailing)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
            }

            Panel(title: "教学提示", palette: palette, icon: "sparkles") {
                if session.tutorbusy {
                    HStack(spacing: 6) {
                        IconGlyph(name: "activity", size: 11, tint: palette.dim)
                        Text("正在分析局面，请稍候…")
                            .font(ArtFont.text(12, .medium)).foregroundStyle(palette.dim)
                    }
                } else if let tutor = session.tutor {
                    HStack(spacing: 6) {
                        IconGlyph(name: "sparkles", size: 12, tint: palette.blue)
                        Text(tutor.bestSAN)
                            .font(ArtFont.numeric(13, .bold)).foregroundStyle(palette.blue)
                    }
                    Text(tutor.reason)
                        .font(ArtFont.text(11, .regular)).foregroundStyle(palette.dim)
                        .fixedSize(horizontal: false, vertical: true)
                    ForEach(Array(tutor.breakdown.enumerated()), id: \.offset) { _, item in
                        HStack(spacing: 8) {
                            Text(item.0)
                                .font(ArtFont.text(10, .medium)).foregroundStyle(palette.dim)
                                .frame(width: 46, alignment: .leading)
                            Text(String(format: "%+.2f", item.1))
                                .font(ArtFont.numeric(10, .medium))
                                .foregroundStyle(item.1 >= 0 ? palette.green : palette.red)
                            Spacer(minLength: 0)
                        }
                    }
                } else {
                    Text("点击下方「提示」按钮，让引擎给出当前推荐着法与理由。")
                        .font(ArtFont.text(11, .regular)).foregroundStyle(palette.dim)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var movesPanel: some View {
        Panel(title: "走子记录", palette: palette, icon: "scroll-text") {
            if session.replayMode {
                HStack(spacing: 8) {
                    replayButton("skip-back") { session.replay(to: 0) }
                    replayButton("chevron-left") { session.replayStep(-1) }
                    replayButton("chevron-right") { session.replayStep(1) }
                    replayButton("skip-forward") { session.replay(to: session.records.count) }
                    Spacer()
                    Text("第 \(session.replayIndex) / \(session.records.count) 步")
                        .font(ArtFont.numeric(11, .medium)).foregroundStyle(palette.dim)
                    Button("退出") { session.exitReplay() }
                        .buttonStyle(.plain).font(ArtFont.text(11, .semibold)).foregroundStyle(palette.red)
                }
            }
            MoveListView(records: session.records, palette: palette,
                         highlightPly: session.replayMode ? session.replayIndex - 1 : session.records.count - 1)
                .frame(height: 330)
        }
    }

    private func replayButton(_ icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            IconGlyph(name: icon, size: 13, tint: palette.text)
                .frame(width: 30, height: 28)
                .background(palette.panelFill(cornerRadius: 7))
        }
        .buttonStyle(.plain)
    }

    private var analysisPanel: some View {
        VStack(spacing: 10) {
            Panel(title: "复盘分析", palette: palette, icon: "search-check") {
                if let a = session.analysis {
                    HStack(spacing: 6) {
                        MiniStat(label: "总步数", value: "\(a.totalMoves)", palette: palette, icon: "list-ordered")
                        MiniStat(label: "白方胜率", value: String(format: "%.0f%%", a.whiteWinRate), palette: palette, icon: "percent")
                        MiniStat(label: "严重失误", value: "\(a.blunders)", palette: palette, color: palette.red, icon: "triangle-alert")
                    }
                    Text("开局类型：\(a.opening)").font(ArtFont.text(11, .medium)).foregroundStyle(palette.dim)
                    HStack(spacing: 4) {
                        IconGlyph(name: "mouse-pointer-click", size: 9, tint: palette.dim)
                        Text("逐着评估（点击可在棋盘回放）").font(ArtFont.text(10, .medium)).foregroundStyle(palette.dim)
                    }
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 3) {
                            ForEach(a.items) { item in
                                HStack(spacing: 6) {
                                    Text("\(item.moveNumber)\(item.ply % 2 == 0 ? "." : "...")")
                                        .font(ArtFont.numeric(10, .medium)).foregroundStyle(palette.dim)
                                    Text(item.san).font(ArtFont.numeric(11, .semibold))
                                        .foregroundStyle(palette.text).frame(width: 58, alignment: .leading)
                                    Text(item.classification)
                                        .font(ArtFont.text(10, .semibold))
                                        .foregroundStyle(colorFor(item.classification))
                                        .frame(width: 52, alignment: .leading)
                                    Text(String(format: "%+.2f", item.evalAfter))
                                        .font(ArtFont.numeric(10, .medium)).foregroundStyle(palette.dim)
                                    Spacer()
                                    Text("首选 \(item.bestSAN)")
                                        .font(ArtFont.numeric(10, .medium)).foregroundStyle(palette.dim)
                                }
                                .padding(.vertical, 1)
                                .contentShape(Rectangle())
                                .onTapGesture {
                                    if !session.replayMode { session.enterReplay() }
                                    session.replay(to: item.ply + 1)
                                }
                            }
                        }
                    }
                    .frame(height: 260)
                } else {
                    Text("对局结束后可运行逐着分析：标注最佳着、失误与严重失误，并给出胜率与开局类型。")
                        .font(ArtFont.text(11, .regular)).foregroundStyle(palette.dim)
                        .fixedSize(horizontal: false, vertical: true)
                    if session.analysisRunning {
                        ProgressView(value: session.analysisProgress)
                            .tint(palette.blue)
                    }
                    Button(session.analysisRunning ? "分析中…" : "开始复盘分析") {
                        session.runAnalysis()
                    }
                    .buttonStyle(.plain)
                    .font(ArtFont.text(12, .semibold))
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, 14).padding(.vertical, 7)
                    .background(LinearGradient(colors: session.analysisRunning
                                               ? [palette.dim, palette.dim]
                                               : [palette.blue, palette.blue.opacity(0.75)],
                                               startPoint: .topLeading, endPoint: .bottomTrailing))
                    .clipShape(Capsule())
                    .shadow(color: palette.blue.opacity(session.analysisRunning ? 0 : 0.3), radius: 6, y: 2)
                    .disabled(session.analysisRunning || session.records.isEmpty)
                }
            }
        }
    }

    private func colorFor(_ cls: String) -> Color {
        switch cls {
        case "最佳": return palette.green
        case "良好": return palette.blue
        case "失误": return palette.yellow
        default: return palette.red
        }
    }

    // MARK: 引擎提示面板（内容全部来自本地棋力引擎的真实计算）

    private var enginePanel: some View {
        Panel(title: "引擎分析", palette: palette, icon: "cpu") {
            Text("以下结果均由本机棋力引擎（Alpha-Beta 搜索 + 置换表）实时计算，不联网，无对话式生成内容。")
                .font(ArtFont.text(10, .regular)).foregroundStyle(palette.dim)
                .fixedSize(horizontal: false, vertical: true)

            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 6) {
                        ForEach(session.engineNotes) { note in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack(spacing: 5) {
                                    IconGlyph(name: "cpu", size: 10, tint: palette.blue)
                                    Text(note.query)
                                        .font(ArtFont.text(10.5, .semibold)).foregroundStyle(palette.blue)
                                    Spacer(minLength: 0)
                                }
                                ForEach(Array(note.lines.enumerated()), id: \.offset) { _, line in
                                    Text(line)
                                        .font(ArtFont.numeric(10.5, .regular))
                                        .foregroundStyle(palette.text)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                            }
                            .padding(.horizontal, 9).padding(.vertical, 7)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(palette.panelFill(cornerRadius: 9))
                            .id(note.id)
                        }
                        if session.engineNotes.isEmpty {
                            Text("点击下方查询按钮，由引擎给出当前局面的真实计算结果。")
                                .font(ArtFont.text(11, .regular)).foregroundStyle(palette.dim)
                        }
                        if session.engineBusy {
                            HStack(spacing: 6) {
                                IconGlyph(name: "activity", size: 11, tint: palette.dim)
                                Text("引擎计算中…")
                                    .font(ArtFont.text(11, .medium)).foregroundStyle(palette.dim)
                            }
                        }
                    }
                    .padding(4)
                }
                .frame(height: 220)
                .onChange(of: session.engineNotes.count) { _, _ in
                    if let first = session.engineNotes.first {
                        withAnimation { proxy.scrollTo(first.id, anchor: .top) }
                    }
                }
            }

            VStack(spacing: 6) {
                HStack(spacing: 6) {
                    queryChip(.evaluate); queryChip(.recommend)
                }
                HStack(spacing: 6) {
                    queryChip(.candidates); queryChip(.threats)
                }
            }

            HStack(spacing: 6) {
                IconGlyph(name: "gauge", size: 10, tint: palette.dim)
                Text(String(format: "当前评估 %+.2f 兵 · %@", session.evalPawns, session.evalVerdict))
                    .font(ArtFont.text(10, .regular)).foregroundStyle(palette.dim)
                Spacer(minLength: 0)
            }
        }
    }

    private func queryChip(_ q: EngineQuery) -> some View {
        ChipButton(selected: false, palette: palette, action: { session.runEngineQuery(q) }) {
            HStack(spacing: 4) {
                IconGlyph(name: "cpu", size: 9.5, tint: palette.dim)
                Text(q.rawValue).font(ArtFont.text(10, .medium)).foregroundStyle(palette.text)
            }
            .frame(maxWidth: .infinity)
        }
    }


    private var devPanel: some View {
        Panel(title: "开发者面板", palette: palette, icon: "wrench") {
            HStack(spacing: 6) {
                MiniStat(label: "剪枝次数", value: "\(session.thinking.cutoffs)", palette: palette, icon: "scissors")
                MiniStat(label: "置换表命中", value: "\(session.thinking.ttHits)", palette: palette, icon: "database")
                MiniStat(label: "引擎", value: "Swift 位棋盘", palette: palette, icon: "cpu")
            }

            // 思考详情（完整版）：仅在开发者模式展示，棋盘上方只保留单行状态条
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 4) {
                    IconGlyph(name: "brain", size: 10, tint: palette.dim)
                    Text("思考详情").font(ArtFont.text(11, .semibold)).foregroundStyle(palette.dim)
                    Spacer(minLength: 0)
                    Text(session.thinking.active ? "计算中" : "已结束")
                        .font(ArtFont.text(10, .medium))
                        .foregroundStyle(session.thinking.active ? palette.blue : palette.dim)
                }
                HStack(spacing: 6) {
                    MiniStat(label: "深度", value: "\(session.thinking.depth)", palette: palette, icon: "git-branch")
                    MiniStat(label: "节点", value: Self.big(session.thinking.nodes), palette: palette, icon: "network")
                    MiniStat(label: "NPS", value: Self.big(UInt64(max(0, session.thinking.nps))), palette: palette, icon: "gauge")
                }
                HStack(spacing: 6) {
                    MiniStat(label: "分值", value: "\(session.thinking.score)", palette: palette,
                             color: session.thinking.score >= 0 ? palette.green : palette.red, icon: "scale")
                    MiniStat(label: "耗时", value: String(format: "%.1fs", session.thinking.elapsed), palette: palette, icon: "timer")
                    MiniStat(label: "开局库", value: session.thinking.fromBook ? "命中" : "未命中", palette: palette, icon: "book-open")
                }
                if !session.thinking.pvSAN.isEmpty {
                    Text("PV：" + session.thinking.pvSAN.joined(separator: " "))
                        .font(ArtFont.numeric(10.5, .regular))
                        .foregroundStyle(palette.text)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }

            MSSwitch(isOn: session.showHeatmap, palette: palette) { v in
                session.showHeatmap = v
            }

            if !session.thinking.candidates.isEmpty {
                HStack(spacing: 4) {
                    IconGlyph(name: "list-tree", size: 10, tint: palette.dim)
                    Text("候选走法沙盘（根节点 Top）").font(ArtFont.text(11, .semibold)).foregroundStyle(palette.dim)
                }
                ForEach(Array(session.thinking.candidates.prefix(8).enumerated()), id: \.offset) { _, c in
                    HStack {
                        Text(c.san).font(ArtFont.numeric(11, .semibold)).foregroundStyle(palette.text).frame(width: 60, alignment: .leading)
                        Text(c.uci).font(ArtFont.numeric(10, .regular)).foregroundStyle(palette.dim).frame(width: 64, alignment: .leading)
                        Text("\(c.score)").font(ArtFont.numeric(11, .medium))
                            .foregroundStyle(c.score >= 0 ? palette.green : palette.red)
                        Spacer()
                    }
                }
            }

            if !session.thinking.log.isEmpty {
                Text("思考日志").font(ArtFont.text(11, .semibold)).foregroundStyle(palette.dim)
                ScrollView {
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array(session.thinking.log.enumerated()), id: \.offset) { _, line in
                            Text(line)
                                .font(ArtFont.numeric(10, .regular))
                                .foregroundStyle(palette.dim)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
                .frame(height: 120)
            }

            VStack(alignment: .leading, spacing: 3) {
                Text("FEN").font(ArtFont.text(10, .semibold)).foregroundStyle(palette.dim)
                Text(session.fenText()).font(ArtFont.numeric(10, .regular)).foregroundStyle(palette.text)
                    .textSelection(.enabled)
                Text("UCI 序列").font(ArtFont.text(10, .semibold)).foregroundStyle(palette.dim)
                Text(session.uciHistory.joined(separator: " "))
                    .font(ArtFont.numeric(10, .regular)).foregroundStyle(palette.text)
                    .textSelection(.enabled)
            }
        }
    }

    // MARK: - 工具

    static func clockText(_ t: Double) -> String {
        let total = max(0, Int(t))
        return String(format: "%02d:%02d", total / 60, total % 60)
    }

    static func big(_ n: UInt64) -> String {
        if n >= 1_000_000 { return String(format: "%.1fM", Double(n) / 1_000_000) }
        if n >= 1_000 { return String(format: "%.1fK", Double(n) / 1_000) }
        return "\(n)"
    }
}

// MARK: - 思考中指示点（尺寸固定，不参与布局伸缩）

private struct ThinkingPulse: View {
    let palette: Palette
    @State private var on = false

    var body: some View {
        ZStack {
            Circle()
                .strokeBorder(palette.blue.opacity(0.5), lineWidth: 1)
                .frame(width: 11, height: 11)
            Circle()
                .fill(palette.blue)
                .frame(width: 5, height: 5)
                .opacity(on ? 1 : 0.3)
        }
        .frame(width: 14, height: 12)
        .allowsHitTesting(false)
        .onAppear {
            withAnimation(.easeInOut(duration: 0.65).repeatForever(autoreverses: true)) { on = true }
        }
    }
}

// MARK: - 升变浮层

struct PromotionOverlay: View {
    let color: Int
    let palette: Palette
    let choose: (Int) -> Void
    let cancel: () -> Void

    var body: some View {
        ZStack {
            Rectangle().fill(.ultraThinMaterial).ignoresSafeArea()
            VStack(spacing: 12) {
                HStack(spacing: 6) {
                    IconGlyph(name: "crown", size: 13, tint: palette.accent)
                    Text("选择升变棋子").font(ArtFont.text(13, .bold)).foregroundStyle(palette.text)
                }
                HStack(spacing: 10) {
                    ForEach([PieceType.queen, PieceType.rook, PieceType.bishop, PieceType.knight], id: \.self) { t in
                        Button {
                            choose(t)
                        } label: {
                            VStack(spacing: 4) {
                                PieceArt(set: palette.pieceSet, piece: color == 0 ? t : t + 6)
                                    .frame(width: 44, height: 44)
                                Text(PieceType.names[t])
                                    .font(ArtFont.text(10, .medium))
                                    .foregroundStyle(palette.dim)
                            }
                            .frame(width: 64, height: 74)
                            .background(palette.panelFill(cornerRadius: 11))
                            .shadow(color: .black.opacity(0.18), radius: 5, y: 2)
                        }
                        .buttonStyle(.plain)
                    }
                }
                Button("取消", action: cancel)
                    .buttonStyle(.plain)
                    .font(ArtFont.text(11, .medium))
                    .foregroundStyle(palette.dim)
            }
            .padding(18)
            .background(palette.panelFill(cornerRadius: 14))
        }
    }
}

// MARK: - 终局横幅

struct GameOverBanner: View {
    let text: String
    let detail: String
    let palette: Palette
    let restart: () -> Void

    var body: some View {
        ZStack {
            Rectangle().fill(.ultraThinMaterial).ignoresSafeArea()
            VStack(spacing: 10) {
                HStack(spacing: 6) {
                    IconGlyph(name: "trophy", size: 15, tint: palette.accent)
                    Text(text).font(ArtFont.text(16, .bold)).foregroundStyle(palette.text)
                }
                Text(detail).font(ArtFont.text(12, .regular)).foregroundStyle(palette.dim)
                    .multilineTextAlignment(.center)
                Button {
                    restart()
                } label: {
                    HStack(spacing: 5) {
                        IconGlyph(name: "rotate-ccw", size: 11, tint: .white)
                        Text("再来一局").font(ArtFont.text(12, .semibold)).foregroundStyle(Color.white)
                    }
                    .padding(.horizontal, 16).padding(.vertical, 8)
                    .background(LinearGradient(colors: [palette.blue, palette.blue.opacity(0.78)],
                                               startPoint: .topLeading, endPoint: .bottomTrailing))
                    .clipShape(Capsule())
                    .shadow(color: palette.blue.opacity(0.35), radius: 8, y: 3)
                }
                .buttonStyle(.plain)
            }
            .padding(20)
            .background(palette.panelFill(cornerRadius: 14))
        }
    }
}

// MARK: - PGN 查看

struct PGNSheet: View {
    let palette: Palette
    let text: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                IconGlyph(name: "file-text", size: 15, tint: palette.accent)
                Text("PGN").font(ArtFont.text(16, .bold)).foregroundStyle(palette.text)
            }
            ScrollView {
                Text(text)
                    .font(ArtFont.numeric(11, .regular))
                    .foregroundStyle(palette.text)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(spacing: 6) {
                Button {
                    PlatformClipboard.copy(text)
                } label: {
                    HStack(spacing: 4) {
                        IconGlyph(name: "copy", size: 11, tint: palette.blue)
                        Text("复制").font(ArtFont.text(12, .semibold)).foregroundStyle(palette.blue)
                    }
                }
                .buttonStyle(.plain)
                Spacer()
                Button {
                    dismiss()
                } label: {
                    HStack(spacing: 4) {
                        IconGlyph(name: "x", size: 11, tint: palette.dim)
                        Text("关闭").font(ArtFont.text(12, .medium)).foregroundStyle(palette.dim)
                    }
                }
                .buttonStyle(.plain)
            }
        }
        .padding(18)
        .frame(minWidth: 420, minHeight: 360)
        .background(palette.panelFill(cornerRadius: 0))
    }
}
