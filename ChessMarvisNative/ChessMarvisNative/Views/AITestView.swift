import SwiftUI
import UniformTypeIdentifiers

/// AI 测试台：FEN 装载导出 / 深度时限参数 / 思考日志 / PV / 剪枝统计 /
/// 候选走法沙盘 / perft 自测 / 自我对弈健壮性 / 双难度对战(ELO) / 对局库导入导出
struct AITestView: View {
    let palette: Palette
    var back: () -> Void

    @EnvironmentObject var session: GameSession
    @EnvironmentObject var store: Store

    // FEN 与沙盘
    @State private var fenInput: String = Board.initialFEN
    @State private var sandboxFEN: String = Board.initialFEN
    @State private var sandboxMove: String = ""

    // 搜索参数
    @State private var depth: Int = 5
    @State private var timeMs: Int = 3000
    @State private var useBook: Bool = false
    @State private var searching: Bool = false
    @State private var progressLine: String = ""

    // 搜索结果
    @State private var bestLine: String = "—"
    @State private var scoreText: String = "—"
    @State private var depthText: String = "—"
    @State private var nodesText: String = "—"
    @State private var npsText: String = "—"
    @State private var elapsedText: String = "—"
    @State private var sourceText: String = "—"
    @State private var pvText: String = "—"
    @State private var cutoffsText: String = "—"
    @State private var ttText: String = "—"
    @State private var logLines: [String] = []
    @State private var candidates: [RootCandidate] = []

    // perft
    @State private var perftLines: [String] = []
    @State private var perftSummary: String = ""
    @State private var perftRunning: Bool = false

    // 自我对弈
    @State private var selfPlayDifficulty: Int = 2
    @State private var selfPlayPlies: Int = 60
    @State private var selfPlayRunning: Bool = false
    @State private var selfPlayProgress: String = ""
    @State private var selfPlayLines: [String] = []

    // 双难度对战
    @State private var leftDifficulty: Int = 0
    @State private var rightDifficulty: Int = 4
    @State private var matchRunning: Bool = false
    @State private var matchLines: [String] = []
    @State private var matchWins = 0
    @State private var matchDraws = 0
    @State private var matchLosses = 0
    @State private var eloText: String = "—"

    // 对局库
    @State private var showExporter = false
    @State private var showImporter = false
    @State private var toast: String? = nil

    private var quota: Board? { Board(fen: fenInput) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                header
                fenPanel
                searchPanel
                resultPanel
                candidatePanel
                perftPanel
                selfPlayPanel
                matchPanel
                gameLibPanel
            }
            .padding(16)
        }
        .background(palette.bg)
        .fileExporter(isPresented: $showExporter,
                      document: TextFileDocument(text: store.exportGameLibJSON()),
                      contentType: .json,
                      defaultFilename: "chess-marvis-gamelib") { _ in }
        .fileImporter(isPresented: $showImporter,
                      allowedContentTypes: [.json, .plainText]) { res in
            handleImport(res)
        }
        .overlay(alignment: .bottom) {
            if let t = toast {
                Text(t).font(ArtFont.text(12))
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(palette.elev)
                    .foregroundStyle(palette.text)
                    .clipShape(Capsule())
                    .padding(.bottom, 16)
            }
        }
    }

    // MARK: - 头部

    private var header: some View {
        HStack(spacing: 10) {
            Button(action: back) {
                Label("返回", systemImage: "chevron.left")
                    .font(ArtFont.text(12))
                    .foregroundStyle(palette.text)
            }
            .buttonStyle(.plain)
            Text("AI 测试台").font(ArtFont.text(22, .bold)).foregroundStyle(palette.text)
            Spacer()
            Text("原生 Swift 引擎 · 无 WebView").font(ArtFont.text(11)).foregroundStyle(palette.dim)
        }
    }

    // MARK: - FEN

    private var fenPanel: some View {
        Panel(title: "局面（FEN 装载 / 导出）", palette: palette) {
            VStack(alignment: .leading, spacing: 8) {
                TextField("粘贴 FEN", text: $fenInput)
                    .textFieldStyle(.plain)
                    .font(ArtFont.numeric(11))
                    .foregroundStyle(palette.text)
                    .padding(8)
                    .background(palette.elev)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                    .overlay(RoundedRectangle(cornerRadius: 6).stroke(palette.line, lineWidth: 1))

                HStack(spacing: 8) {
                    smallButton("校验局面", color: palette.blue) {
                        if let b = quota {
                            fenInput = b.fen
                            sandboxFEN = b.fen
                            flash("局面合法，已规范化")
                        } else {
                            flash("FEN 解析失败")
                        }
                    }
                    smallButton("初始局面", color: palette.line) { fenInput = Board.initialFEN }
                    smallButton("载入对局", color: palette.green) {
                        if session.loadFEN(fenInput) { flash("已载入对局棋盘") } else { flash("FEN 解析失败") }
                    }
                    smallButton("复制", color: palette.line) { PlatformClipboard.copy(fenInput); flash("已复制 FEN") }
                    smallButton("粘贴", color: palette.line) {
                        if let s = PlatformClipboard.paste() { fenInput = s; flash("已粘贴") }
                    }
                }

                HStack(alignment: .top, spacing: 12) {
                    BoardView(board: Board(fen: sandboxFEN) ?? Board(),
                              theme: session.theme,
                              flipped: false,
                              selected: nil,
                              legalTargets: [],
                              lastMove: nil,
                              heat: nil,
                              showHeat: false,
                              dragEnabled: false,
                              interactive: false,
                              onTap: { _ in },
                              onDragMove: { _, _ in })
                        .frame(width: 220, height: 220)

                    VStack(alignment: .leading, spacing: 6) {
                        Text("沙盘 FEN").font(ArtFont.text(10)).foregroundStyle(palette.dim)
                        Text(sandboxFEN)
                            .font(ArtFont.numeric(10))
                            .foregroundStyle(palette.text)
                            .textSelection(.enabled)
                        if !sandboxMove.isEmpty {
                            Text("沙盘着法：\(sandboxMove)")
                                .font(ArtFont.text(11)).foregroundStyle(palette.green)
                        }
                        smallButton("沙盘用当前 FEN", color: palette.line) {
                            sandboxFEN = fenInput
                            sandboxMove = ""
                        }
                    }
                    Spacer()
                }
            }
        }
    }

    // MARK: - 搜索参数

    private var searchPanel: some View {
        Panel(title: "搜索参数", palette: palette) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 20) {
                    MSNumberStepper(label: "最大深度", value: Binding(
                        get: { Double(depth) },
                        set: { depth = Int($0) }
                    ), range: 1...12, palette: palette)
                    MSNumberStepper(label: "时限", value: Binding(
                        get: { Double(timeMs) },
                        set: { timeMs = Int($0) }
                    ), range: 100...20000, step: 100, palette: palette, suffix: " ms")
                    MSLabeledSwitch(label: "启用开局库", isOn: useBook, icon: "book-open",
                                    palette: palette) { useBook = $0 }
                }
                HStack(spacing: 10) {
                    smallButton(searching ? "搜索中…" : "开始搜索", color: palette.blue) { runSearch() }
                    smallButton("取消", color: palette.red) { finishSearch() }
                    smallButton("难度预设", color: palette.line) {
                        let c = OPPONENT_CONFIG[2]
                        depth = c.depth
                        timeMs = c.timeMs
                        flash("已套用「\(c.label)」参数")
                    }
                    Text(progressLine).font(ArtFont.text(11)).foregroundStyle(palette.dim)
                }
            }
        }
    }

    // MARK: - 搜索结果

    private var resultPanel: some View {
        Panel(title: "搜索结果", palette: palette) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    MiniStat(label: "最佳着法", value: bestLine, palette: palette, color: palette.green)
                    MiniStat(label: "分值", value: scoreText, palette: palette)
                    MiniStat(label: "深度", value: depthText, palette: palette)
                    MiniStat(label: "来源", value: sourceText, palette: palette)
                }
                HStack(spacing: 8) {
                    MiniStat(label: "节点", value: nodesText, palette: palette)
                    MiniStat(label: "NPS", value: npsText, palette: palette)
                    MiniStat(label: "耗时", value: elapsedText, palette: palette)
                    MiniStat(label: "剪枝次数", value: cutoffsText, palette: palette)
                }
                HStack(spacing: 8) {
                    MiniStat(label: "置换表命中", value: ttText, palette: palette)
                    MiniStat(label: "候选数", value: "\(candidates.count)", palette: palette)
                    MiniStat(label: "引擎", value: "Swift 位棋盘", palette: palette)
                    MiniStat(label: "线程", value: "后台 Task", palette: palette)
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text("主变（PV）").font(ArtFont.text(10)).foregroundStyle(palette.dim)
                    Text(pvText).font(ArtFont.numeric(11)).foregroundStyle(palette.text)
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text("思考日志").font(ArtFont.text(10)).foregroundStyle(palette.dim)
                    ScrollView {
                        VStack(alignment: .leading, spacing: 2) {
                            ForEach(Array(logLines.enumerated()), id: \.offset) { _, l in
                                Text(l).font(ArtFont.numeric(10))
                                    .foregroundStyle(palette.dim)
                            }
                            if logLines.isEmpty {
                                Text("尚未运行搜索").font(ArtFont.text(10)).foregroundStyle(palette.dim)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(height: 96)
                }
            }
        }
    }

    // MARK: - 候选走法沙盘

    private var candidatePanel: some View {
        Panel(title: "候选走法沙盘", palette: palette) {
            VStack(alignment: .leading, spacing: 6) {
                if candidates.isEmpty {
                    Text("运行一次搜索后可点击候选走法，在沙盘中查看落子后的局面。")
                        .font(ArtFont.text(11)).foregroundStyle(palette.dim)
                } else {
                    ForEach(Array(candidates.prefix(12).enumerated()), id: \.offset) { _, c in
                        HStack(spacing: 10) {
                            Text(c.san).font(ArtFont.numeric(12, .semibold))
                                .foregroundStyle(palette.text)
                                .frame(width: 70, alignment: .leading)
                            Text(c.uci).font(ArtFont.numeric(11))
                                .foregroundStyle(palette.dim)
                                .frame(width: 70, alignment: .leading)
                            Text(String(format: "%+.2f", Double(c.score) / 100.0))
                                .font(ArtFont.numeric(11))
                                .foregroundStyle(c.score >= 0 ? palette.green : palette.red)
                            Spacer()
                            smallButton("沙盘预览", color: palette.blue) { preview(c.uci, san: c.san) }
                        }
                        .padding(.vertical, 2)
                    }
                }
            }
        }
    }

    // MARK: - perft 自测

    private var perftPanel: some View {
        Panel(title: "perft 走子生成自测（精确比对）", palette: palette) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 10) {
                    smallButton(perftRunning ? "运行中…" : "运行 perft 全表", color: palette.blue) { runPerft() }
                    if !perftSummary.isEmpty {
                        Text(perftSummary).font(ArtFont.text(12, .semibold))
                            .foregroundStyle(perftSummary.contains("全部通过") ? palette.green : palette.red)
                    }
                }
                ScrollView {
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array(perftLines.enumerated()), id: \.offset) { _, l in
                            Text(l).font(ArtFont.numeric(10))
                                .foregroundStyle(l.hasPrefix("PASS") ? palette.green : (l.hasPrefix("FAIL") ? palette.red : palette.dim))
                        }
                        if perftLines.isEmpty {
                            Text("尚未运行。基准：初始 d5=4865609 / Kiwipete d4=4085603 / 局面3 d4=43238 / 局面4 d4=422333 / 局面5 d4=2103487")
                                .font(ArtFont.text(10)).foregroundStyle(palette.dim)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(height: 140)
            }
        }
    }

    // MARK: - 自我对弈

    private var selfPlayPanel: some View {
        Panel(title: "AI 自我对弈（健壮性 + PGN 往返）", palette: palette) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 16) {
                    Picker2(options: OPPONENT_CONFIG.map { "难度·\($0.label)" },
                            selection: selfPlayDifficulty,
                            palette: palette) { idx in selfPlayDifficulty = idx }
                        .frame(width: 220)
                    MSNumberStepper(label: "上限", value: Binding(
                        get: { Double(selfPlayPlies) },
                        set: { selfPlayPlies = Int($0) }
                    ), range: 10...200, step: 10, palette: palette, suffix: " 半步")
                    smallButton(selfPlayRunning ? "对弈中…" : "开始自我对弈", color: palette.blue) { runSelfPlay() }
                    Text(selfPlayProgress).font(ArtFont.text(11)).foregroundStyle(palette.dim)
                }
                ScrollView {
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array(selfPlayLines.enumerated()), id: \.offset) { _, l in
                            Text(l).font(ArtFont.numeric(11)).foregroundStyle(palette.text)
                        }
                        if selfPlayLines.isEmpty {
                            Text("尚未运行。自我对弈会逐半步校验走法合法性，并做 PGN 生成→解析→重放的一致性比对。")
                                .font(ArtFont.text(11)).foregroundStyle(palette.dim)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(height: 120)
            }
        }
    }

    // MARK: - 双难度对战

    private var matchPanel: some View {
        Panel(title: "双难度对战（ELO 自测）", palette: palette) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 16) {
                    Picker2(options: OPPONENT_CONFIG.map { "白·\($0.label)" },
                            selection: leftDifficulty, palette: palette) { idx in leftDifficulty = idx }
                        .frame(width: 200)
                    Picker2(options: OPPONENT_CONFIG.map { "黑·\($0.label)" },
                            selection: rightDifficulty, palette: palette) { idx in rightDifficulty = idx }
                        .frame(width: 200)
                    smallButton(matchRunning ? "对战中…" : "开始对战", color: palette.blue) { runMatch() }
                }
                HStack(spacing: 8) {
                    MiniStat(label: "白胜", value: "\(matchWins)", palette: palette)
                    MiniStat(label: "和棋", value: "\(matchDraws)", palette: palette)
                    MiniStat(label: "黑胜", value: "\(matchLosses)", palette: palette)
                    MiniStat(label: "估算 ELO", value: eloText, palette: palette, color: palette.blue)
                }
                ScrollView {
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array(matchLines.enumerated()), id: \.offset) { _, l in
                            Text(l).font(ArtFont.numeric(11)).foregroundStyle(palette.text)
                        }
                        if matchLines.isEmpty {
                            Text("左右两侧各选一档难度，白方 / 黑方引擎对弈一局，按结果粗估 ELO。")
                                .font(ArtFont.text(11)).foregroundStyle(palette.dim)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(height: 100)
            }
        }
    }

    // MARK: - 对局库

    private var gameLibPanel: some View {
        Panel(title: "对局库导入导出", palette: palette) {
            VStack(alignment: .leading, spacing: 8) {
                Text("本地对局库共 \(store.gameLib.count) 局；热迁移键 \(store.heatSnapshot().count) 个。")
                    .font(ArtFont.text(12)).foregroundStyle(palette.text)
                HStack(spacing: 8) {
                    smallButton("导出 JSON", color: palette.blue) { showExporter = true }
                    smallButton("导入 JSON", color: palette.line) { showImporter = true }
                    smallButton("复制到剪贴板", color: palette.line) {
                        PlatformClipboard.copy(store.exportGameLibJSON())
                        flash("对局库 JSON 已复制")
                    }
                    smallButton("清空对局库", color: palette.red) {
                        store.clearGameLib()
                        flash("已清空对局库")
                    }
                }
                if let last = store.gameLib.last {
                    Text("最近一局：\(last.date) · \(last.white) vs \(last.black) · \(last.result) · \(last.plies) 步")
                        .font(ArtFont.text(11)).foregroundStyle(palette.dim)
                }
            }
        }
    }

    // MARK: - 动作

    private func runSearch() {
        guard !searching else { return }
        guard let base = Board(fen: fenInput) else { flash("FEN 解析失败"); return }
        searching = true
        progressLine = "搜索中…"
        logLines = ["开始搜索：深度上限 \(depth)，时限 \(timeMs)ms，开局库\(useBook ? "开" : "关")"]
        let d = depth
        let t = timeMs
        let book = useBook
        Task.detached(priority: .userInitiated) {
            let ai = ChessAI(ttSizePower: 16)
            ai.progressHandler = { dpt, nds, pv, sc in
                Task { @MainActor in
                    progressLine = "深度 \(dpt) · 节点 \(nds) · 分值 \(sc)"
                    if let last = pv.first { logLines.append("d\(dpt) best=\(last) score=\(sc)") }
                }
            }
            let res = ai.search(base, maxDepth: d, timeMs: t, useBook: book,
                                collectCandidates: true, applyNoise: false, config: nil)
            await MainActor.run {
                apply(res)
            }
        }
    }

    private func apply(_ res: SearchResult) {
        searching = false
        progressLine = ""
        bestLine = res.bestSAN.isEmpty ? (res.bestUCI.isEmpty ? "无着法" : res.bestUCI) : res.bestSAN
        scoreText = String(format: "%+.2f", Double(res.score) / 100.0)
        depthText = "\(res.depth)"
        nodesText = formatNodes(res.nodes)
        npsText = formatNodes(UInt64(max(0, res.nps)))
        elapsedText = String(format: "%.2fs", Double(res.timeMs) / 1000.0)
        sourceText = res.fromBook ? "开局库" : (res.depth == 0 ? "残局探针" : "搜索")
        pvText = res.pvSAN.isEmpty ? res.pv.joined(separator: " ") : res.pvSAN.joined(separator: " ")
        cutoffsText = "\(res.cutoffs)"
        ttText = "\(res.ttHits)"
        candidates = res.candidates
        logLines.append(contentsOf: res.log)
        logLines.append("完成：\(bestLine) 分值 \(scoreText) 深度 \(depthText) 节点 \(nodesText)")
    }

    private func finishSearch() {
        searching = false
        progressLine = ""
    }

    private func preview(_ uci: String, san: String) {
        guard var b = Board(fen: fenInput) else { return }
        let legal = b.generateLegalMoves()
        guard let m = legal.first(where: { $0.uci == uci }) else { return }
        b.make(m)
        sandboxFEN = b.fen
        sandboxMove = san
    }

    private func runPerft() {
        guard !perftRunning else { return }
        perftRunning = true
        perftLines = []
        perftSummary = "运行中…"
        Task.detached(priority: .userInitiated) {
            let lines = Verifier.runStandardPerft { line in
                Task { @MainActor in perftLines.append(line.line) }
            }
            let passed = lines.filter { $0.pass }.count
            await MainActor.run {
                perftRunning = false
                perftSummary = passed == lines.count ? "全部通过（\(passed)/\(lines.count)）" : "存在失败（\(passed)/\(lines.count)）"
            }
        }
    }

    private func runSelfPlay() {
        guard !selfPlayRunning else { return }
        selfPlayRunning = true
        selfPlayLines = []
        selfPlayProgress = "对弈中…"
        let diff = selfPlayDifficulty
        let plies = selfPlayPlies
        Task.detached(priority: .userInitiated) {
            let rep = Verifier.selfPlay(difficulty: diff, maxPlies: plies) { ply, info in
                Task { @MainActor in selfPlayProgress = "第 \(ply) 半步 · \(info)" }
            }
            await MainActor.run {
                selfPlayRunning = false
                selfPlayProgress = ""
                selfPlayLines = ["非法走法数：\(rep.illegal)",
                                 "终局：\(rep.statusText)",
                                 "PGN 往返：\(rep.pgnRoundTripOK ? "一致" : "不一致")",
                                 "终局 FEN：\(rep.finalFEN)"] + rep.log
                flash(rep.illegal == 0 ? "自我对弈完成：0 非法走法" : "自我对弈发现 \(rep.illegal) 步非法走法")
            }
        }
    }

    private func runMatch() {
        guard !matchRunning else { return }
        matchRunning = true
        matchLines = []
        matchWins = 0; matchDraws = 0; matchLosses = 0
        eloText = "计算中…"
        let l = leftDifficulty
        let r = rightDifficulty
        Task.detached(priority: .userInitiated) {
            let rep = Verifier.match(leftDifficulty: l, rightDifficulty: r, maxPlies: 120) { ply, san in
                Task { @MainActor in matchLines.append("第 \(ply) 半步 \(san)") }
            }
            await MainActor.run {
                matchRunning = false
                if rep.result.contains("白方胜") { matchWins = 1 }
                else if rep.result.contains("黑方胜") { matchLosses = 1 }
                else { matchDraws = 1 }
                let elo = Verifier.estimateELO(wins: matchWins, draws: matchDraws, losses: matchLosses,
                                               opponentELO: 1200 + rightDifficulty * 120)
                eloText = "\(elo)"
                matchLines.append(contentsOf: rep.log)
                matchLines.append("终局 FEN：\(rep.finalFEN)")
                flash("对战完成：\(rep.result)")
            }
        }
    }

    private func handleImport(_ res: Result<URL, Error>) {
        switch res {
        case .success(let url):
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let text = try? String(contentsOf: url, encoding: .utf8) else { flash("读取失败"); return }
            if text.contains("[Event") || text.contains("[Result") {
                session.importPGN(text)
                flash("已导入 PGN 到对局")
            } else {
                let n = store.importGameLib(json: text)
                flash(n > 0 ? "已导入 \(n) 局" : "JSON 格式不匹配")
            }
        case .failure:
            flash("导入取消")
        }
    }

    // MARK: - 辅助

    private func formatNodes(_ n: UInt64) -> String {
        if n >= 1_000_000 { return String(format: "%.2fM", Double(n) / 1_000_000) }
        if n >= 1_000 { return String(format: "%.1fK", Double(n) / 1_000) }
        return "\(n)"
    }

    private func smallButton(_ title: String, color: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(ArtFont.text(12, .medium))
                .foregroundStyle(Color.white)
                .padding(.horizontal, 12).padding(.vertical, 6)
                .background(color)
                .clipShape(Capsule())
        }
        .buttonStyle(.plain)
    }

    private func flash(_ text: String) {
        toast = text
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 2_200_000_000)
            if toast == text { toast = nil }
        }
    }
}
