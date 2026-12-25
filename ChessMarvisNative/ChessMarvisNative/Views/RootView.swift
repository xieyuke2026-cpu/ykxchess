import SwiftUI

enum Route: Hashable {
    case home
    case game
    case endgameSelect
    case aiInfo
    case aiTest
    case settings
    case account
}

struct RootView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var session: GameSession
    @State private var route: Route = .game
    @State private var menuOpen = false

    var palette: Palette { Palette(dark: store.settings.darkMode) }

    var body: some View {
        ZStack(alignment: .topLeading) {
            palette.bg.ignoresSafeArea()

            VStack(spacing: 0) {
                topBar
                Divider().overlay(palette.line)
                content
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .disabled(menuOpen)

            if menuOpen {
                Color.black.opacity(0.35)
                    .ignoresSafeArea()
                    .onTapGesture { withAnimation(.easeOut(duration: 0.2)) { menuOpen = false } }
                SideMenu(route: $route, palette: palette, close: {
                    withAnimation(.easeOut(duration: 0.2)) { menuOpen = false }
                })
                .transition(.move(edge: .leading))
                .zIndex(2)
            }
        }
        .animation(.easeOut(duration: 0.2), value: menuOpen)
    }

    // MARK: - 顶栏

    private var topBar: some View {
        HStack(spacing: 12) {
            Button {
                withAnimation(.easeOut(duration: 0.2)) { menuOpen.toggle() }
            } label: {
                IconGlyph(name: "menu", size: 16, tint: palette.text)
                    .frame(width: 32, height: 32)
                    .background(palette.elev)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(palette.line, lineWidth: 1))
            }
            .buttonStyle(.plain)

            VStack(alignment: .leading, spacing: 1) {
                Text("Chess Marvis")
                    .font(ArtFont.text(17, .bold))
                    .foregroundStyle(palette.text)
                Text(store.settings.darkMode ? "原生国际象棋 · 深色" : "原生国际象棋")
                    .font(ArtFont.text(11))
                    .foregroundStyle(palette.dim)
            }

            Spacer()

            if let user = store.currentUser {
                HStack(spacing: 6) {
                    IconGlyph(name: "user-round", size: 13, tint: palette.accent)
                    Text(user.username).font(ArtFont.text(12, .medium)).foregroundStyle(palette.text)
                    Text("\(user.elo)").font(ArtFont.numeric(11, .bold)).foregroundStyle(palette.dim)
                }
                .padding(.horizontal, 10).padding(.vertical, 5)
                .background(palette.elev)
                .clipShape(Capsule())
                .overlay(Capsule().strokeBorder(palette.line, lineWidth: 1))
                .onTapGesture { route = .account }
            } else {
                Button {
                    route = .account
                } label: {
                    HStack(spacing: 4) {
                        IconGlyph(name: "log-in", size: 12, tint: .white)
                        Text("登录 / 注册").font(ArtFont.text(12, .semibold)).foregroundStyle(Color.white)
                    }
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(LinearGradient(colors: [palette.blue, palette.blue.opacity(0.78)],
                                               startPoint: .topLeading, endPoint: .bottomTrailing))
                    .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }

            Button {
                route = .settings
            } label: {
                IconGlyph(name: "settings", size: 15, tint: palette.text)
                    .frame(width: 32, height: 32)
                    .background(palette.elev)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(palette.line, lineWidth: 1))
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background { palette.panelFill(cornerRadius: 0) }
    }

    @ViewBuilder
    private var content: some View {
        switch route {
        case .home:
            HomeView(route: $route, palette: palette)
        case .game:
            GameView(palette: palette, back: { route = .home })
        case .endgameSelect:
            EndgameSelectView(route: $route, palette: palette)
        case .aiInfo:
            AIInfoView(palette: palette, back: { route = .home })
        case .aiTest:
            AITestView(palette: palette, back: { route = .home })
        case .settings:
            SettingsView(palette: palette, route: $route)
        case .account:
            AccountView(palette: palette, back: { route = .home })
        }
    }
}

// MARK: - 侧边菜单

struct SideMenu: View {
    @Binding var route: Route
    let palette: Palette
    let close: () -> Void
    @EnvironmentObject var session: GameSession

    private struct Item {
        let title: String
        let icon: String
        let route: Route
    }

    private var items: [Item] {
        [
            Item(title: "首页", icon: "house", route: .home),
            Item(title: "人机对战", icon: "cpu", route: .game),
            Item(title: "双人对战", icon: "users", route: .game),
            Item(title: "残局训练", icon: "flag", route: .endgameSelect),
            Item(title: "AI 算法说明", icon: "brain", route: .aiInfo),
            Item(title: "AI 测试台", icon: "flask-conical", route: .aiTest),
            Item(title: "设置", icon: "settings", route: .settings),
            Item(title: "账号", icon: "user-round", route: .account)
        ]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 10) {
                PieceArt(set: palette.pieceSet, piece: PieceType.knight)
                    .frame(width: 30, height: 30)
                VStack(alignment: .leading, spacing: 0) {
                    Text("Chess Marvis").font(ArtFont.display(15, .bold)).foregroundStyle(palette.text)
                    Text("纯原生 SwiftUI 版").font(ArtFont.text(10)).foregroundStyle(palette.dim)
                }
                Spacer()
                Button { close() } label: {
                    IconGlyph(name: "x", size: 12, tint: palette.dim)
                }.buttonStyle(.plain)
            }
            .padding(.bottom, 10)

            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                Button {
                    switch item.title {
                    case "人机对战": session.newGame(mode: .pve); route = .game
                    case "双人对战": session.newGame(mode: .pvp); route = .game
                    default: route = item.route
                    }
                    close()
                } label: {
                    HStack(spacing: 10) {
                        IconGlyph(name: item.icon, size: 13,
                                  tint: route == item.route ? Color.white : palette.dim)
                            .frame(width: 18)
                        Text(item.title).font(ArtFont.text(13, .medium))
                        Spacer()
                        if route == item.route {
                            IconGlyph(name: "chevron-right", size: 11, tint: Color.white.opacity(0.9))
                        }
                    }
                    .foregroundStyle(route == item.route ? Color.white : palette.text)
                    .padding(.horizontal, 10).padding(.vertical, 9)
                    .background {
                        if route == item.route {
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .fill(LinearGradient(colors: [palette.blue, palette.blue.opacity(0.76)],
                                                     startPoint: .topLeading, endPoint: .bottomTrailing))
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .buttonStyle(.plain)
            }

            Spacer()

            VStack(alignment: .leading, spacing: 3) {
                Text("引擎：原生 Swift 位棋盘").font(ArtFont.text(10)).foregroundStyle(palette.dim)
                Text("无 WebView · 无 HTML · 无 JS").font(ArtFont.text(10)).foregroundStyle(palette.dim)
            }
        }
        .padding(16)
        .frame(width: 256)
        .frame(maxHeight: .infinity)
        .background { palette.panelFill(cornerRadius: 0) }
        .overlay(alignment: .trailing) { Rectangle().fill(palette.line).frame(width: 1) }
    }
}

// MARK: - 首页

struct HomeView: View {
    @Binding var route: Route
    let palette: Palette
    @EnvironmentObject var session: GameSession
    @EnvironmentObject var store: Store

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                hero

                Text("开始对局")
                    .font(ArtFont.text(14, .semibold))
                    .foregroundStyle(palette.dim)

                LazyVGrid(columns: [GridItem(.adaptive(minimum: 240), spacing: 14)], spacing: 14) {
                    entryCard(icon: "cpu", title: "人机对战", desc: "与原生 AI 引擎对战，5 档难度可选",
                              tag: "当前：\(OPPONENT_CONFIG[session.difficulty].label)") {
                        session.newGame(mode: .pve)
                        route = .game
                    }
                    entryCard(icon: "users", title: "双人对战", desc: "同一台设备上轮流走子", tag: "本地双人") {
                        session.newGame(mode: .pvp)
                        route = .game
                    }
                    entryCard(icon: "flag", title: "残局训练", desc: "KQK / KRK / KBBK 专项训练", tag: "3 个预设") {
                        route = .endgameSelect
                    }
                    entryCard(icon: "brain", title: "AI 算法说明", desc: "搜索、评估、开局库与残局知识", tag: "引擎文档") {
                        route = .aiInfo
                    }
                    entryCard(icon: "flask-conical", title: "AI 测试台", desc: "FEN/深度时限、PV 日志、ELO 自测、对局库", tag: "开发者工具") {
                        route = .aiTest
                    }
                }

                HStack(spacing: 14) {
                    statCard(title: "开局热迁移", value: store.settings.openingHeatEnabled ? "已开启" : "已关闭",
                             detail: "\(store.heat.count) 个局面记录")
                    statCard(title: "对局库", value: "\(store.gameLib.count) 局", detail: "AI 自测与对战记录")
                    statCard(title: "当前账号", value: store.currentUser?.username ?? "未登录",
                             detail: store.currentUser.map { "ELO \($0.elo)" } ?? "本地模拟账号")
                }
            }
            .padding(20)
            .frame(maxWidth: 1100, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
    }

    private var hero: some View {
        HStack(spacing: 18) {
            ZStack {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(LinearGradient(colors: [palette.accent.opacity(0.22), palette.accent.opacity(0.08)],
                                         startPoint: .topLeading, endPoint: .bottomTrailing))
                if let tex = palette.panelTexture {
                    TextureBackdrop(name: tex, opacity: 0.20, cornerRadius: 16)
                }
                PieceArt(set: palette.pieceSet, piece: PieceType.knight)
                    .padding(8)
            }
            .frame(width: 78, height: 78)
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(palette.accent.opacity(0.28), lineWidth: 1))
            VStack(alignment: .leading, spacing: 6) {
                Text("Chess Marvis")
                    .font(ArtFont.display(26, .bold))
                    .foregroundStyle(palette.text)
                Text("Swift + SwiftUI 全原生国际象棋：位棋盘规则引擎、迭代加深搜索、双平台一致体验。")
                    .font(ArtFont.text(12))
                    .foregroundStyle(palette.dim)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    badge("perft 全通过", color: palette.green)
                    badge("5 档难度", color: palette.blue)
                    badge("开局热迁移", color: palette.accent)
                    badge("无 WebView", color: palette.purple)
                }
            }
            Spacer()
        }
        .padding(20)
        .background { palette.panelFill(cornerRadius: 16) }
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .shadow(color: .black.opacity(0.18), radius: 10, x: 0, y: 4)
    }

    private func badge(_ text: String, color: Color) -> some View {
        Text(text)
            .font(ArtFont.text(10, .semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(color.opacity(0.14))
            .clipShape(Capsule())
    }

    private func entryCard(icon: String, title: String, desc: String, tag: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    IconGlyph(name: icon, size: 17, tint: palette.blue)
                        .frame(width: 38, height: 38)
                        .background(palette.blue.opacity(0.12))
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .strokeBorder(palette.blue.opacity(0.22), lineWidth: 1))
                    Spacer()
                    Text(tag)
                        .font(ArtFont.text(10))
                        .foregroundStyle(palette.dim)
                }
                Text(title).font(ArtFont.text(15, .semibold)).foregroundStyle(palette.text)
                Text(desc).font(ArtFont.text(11)).foregroundStyle(palette.dim)
                    .fixedSize(horizontal: false, vertical: true)
                    .multilineTextAlignment(.leading)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background { palette.panelFill(cornerRadius: 14) }
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .shadow(color: .black.opacity(0.12), radius: 6, x: 0, y: 3)
        }
        .buttonStyle(.plain)
    }

    private func statCard(title: String, value: String, detail: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(ArtFont.text(11)).foregroundStyle(palette.dim)
            Text(value).font(ArtFont.numeric(17, .bold)).foregroundStyle(palette.text)
            Text(detail).font(ArtFont.text(10)).foregroundStyle(palette.dim)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background { palette.panelFill(cornerRadius: 12) }
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .shadow(color: .black.opacity(0.12), radius: 6, x: 0, y: 3)
    }
}

// MARK: - 残局选择

struct EndgameSelectView: View {
    @Binding var route: Route
    let palette: Palette
    @EnvironmentObject var session: GameSession

    private let presets: [(String, String, String)] = [
        ("KQK", "单后对单王", "最基础的将杀训练：用王与后配合，把黑王逼到边角将杀。"),
        ("KRK", "单车对单王", "经典的车王将杀：学会用王配合车封锁与推进。"),
        ("KBBK", "双象对单王", "双象配合把王逼入角落完成将杀，考验收束技巧。")
    ]

    private func presetPiece(_ code: String) -> Int {
        switch code {
        case "KQK": return PieceType.queen
        case "KRK": return PieceType.rook
        default: return PieceType.bishop
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("残局训练").font(ArtFont.display(22, .bold)).foregroundStyle(palette.text)
                Text("你执白先行，AI 将全力防守。在 50 步内完成将杀即为胜利。")
                    .font(ArtFont.text(12)).foregroundStyle(palette.dim)

                ForEach(presets, id: \.0) { preset in
                    HStack(spacing: 14) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .fill(palette.accent.opacity(0.12))
                            if let tex = palette.panelTexture {
                                TextureBackdrop(name: tex, opacity: 0.18, cornerRadius: 12)
                            }
                            PieceArt(set: palette.pieceSet, piece: presetPiece(preset.0))
                                .padding(6)
                        }
                        .frame(width: 58, height: 58)
                        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .strokeBorder(palette.accent.opacity(0.25), lineWidth: 1))
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 6) {
                                Text(preset.0)
                                    .font(ArtFont.display(15, .bold))
                                    .foregroundStyle(palette.accent)
                                Text(preset.1).font(ArtFont.text(15, .semibold)).foregroundStyle(palette.text)
                            }
                            Text(preset.2).font(ArtFont.text(11)).foregroundStyle(palette.dim)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer()
                        Button {
                            session.newGame(mode: .endgame, fen: nil, endgame: preset.0)
                            route = .game
                        } label: {
                            HStack(spacing: 5) {
                                IconGlyph(name: "play", size: 11, tint: .white)
                                Text("开始训练").font(ArtFont.text(12, .semibold)).foregroundStyle(Color.white)
                            }
                            .padding(.horizontal, 14).padding(.vertical, 8)
                            .background(LinearGradient(colors: [palette.green, palette.green.opacity(0.78)],
                                                       startPoint: .topLeading, endPoint: .bottomTrailing))
                            .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(14)
                    .background { palette.panelFill(cornerRadius: 14) }
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .shadow(color: .black.opacity(0.12), radius: 6, x: 0, y: 3)
                }
            }
            .padding(20)
            .frame(maxWidth: 900, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
    }
}
