import SwiftUI

struct SettingsView: View {
    let palette: Palette
    @Binding var route: Route
    @EnvironmentObject var store: Store
    @EnvironmentObject var session: GameSession

    @State private var toast: String? = nil

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 8) {
                    IconGlyph(name: "settings", size: 20, tint: palette.boardTheme.accent)
                    Text("设置").font(ArtFont.display(22, .bold)).foregroundStyle(palette.text)
                }

                HStack(spacing: 5) {
                    IconGlyph(name: "sliders-horizontal", size: 11, tint: palette.dim)
                    Text("「AI 难度」与「对局时间」已移至人机对战 / 残局训练的开局设置（进入对局、落子前可调）")
                        .font(ArtFont.text(10, .regular)).foregroundStyle(palette.dim)
                        .fixedSize(horizontal: false, vertical: true)
                }

                Panel(title: "账号", palette: palette, icon: "user-round") {
                    HStack(spacing: 12) {
                        ZStack {
                            Circle().fill(palette.elev)
                            IconGlyph(name: "user-round", size: 22, tint: palette.blue)
                        }
                        .frame(width: 40, height: 40)
                        if let u = store.currentUser {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(u.username).font(ArtFont.text(13, .semibold)).foregroundStyle(palette.text)
                                Text("ELO \(u.elo) · \(u.wins) 胜 \(u.losses) 负 \(u.draws) 和")
                                    .font(ArtFont.numeric(11, .medium)).foregroundStyle(palette.dim)
                            }
                            Spacer()
                            Button {
                                store.logout()
                                toast = "已退出登录"
                            } label: {
                                HStack(spacing: 4) {
                                    IconGlyph(name: "log-out", size: 11, tint: palette.red)
                                    Text("退出登录").font(ArtFont.text(12, .medium)).foregroundStyle(palette.red)
                                }
                            }
                            .buttonStyle(.plain)
                        } else {
                            Text("未登录，账号数据仅保存在本机")
                                .font(ArtFont.text(12, .regular)).foregroundStyle(palette.dim)
                            Spacer()
                            Button {
                                route = .account
                            } label: {
                                HStack(spacing: 4) {
                                    IconGlyph(name: "log-in", size: 11, tint: .white)
                                    Text("登录 / 注册").font(ArtFont.text(12, .semibold)).foregroundStyle(Color.white)
                                }
                                .padding(.horizontal, 12).padding(.vertical, 6)
                                .background(LinearGradient(colors: [palette.blue, palette.blue.opacity(0.78)],
                                                           startPoint: .topLeading, endPoint: .bottomTrailing))
                                .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                // MARK: 外观与素材
                Panel(title: "外观与素材", palette: palette, icon: "palette") {
                    row("深色模式", detail: "跟随设置切换深浅配色") {
                        MSSwitch(isOn: store.settings.darkMode, palette: palette) { v in
                            store.updateSettings { $0.darkMode = v }
                        }
                    }

                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 5) {
                            IconGlyph(name: "layers", size: 11, tint: palette.dim)
                            Text("棋盘主题（ambientCG CC0 材质贴图）")
                                .font(ArtFont.text(12, .semibold)).foregroundStyle(palette.text)
                        }
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 116), spacing: 8)], spacing: 8) {
                            ForEach(BoardTheme.allCases) { t in
                                themeCard(t)
                            }
                        }
                    }

                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 5) {
                            IconGlyph(name: "crown", size: 11, tint: palette.dim)
                            Text("棋子套装（7 套开源矢量棋子，点击切换）")
                                .font(ArtFont.text(12, .semibold)).foregroundStyle(palette.text)
                        }
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 116), spacing: 8)], spacing: 8) {
                            ForEach(ArtPiece.sets, id: \.id) { set in
                                pieceCard(set)
                            }
                        }
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            IconGlyph(name: "sliders-horizontal", size: 11, tint: palette.dim)
                            Text("面板通透度").font(ArtFont.text(12, .medium)).foregroundStyle(palette.text)
                            Spacer()
                            Text("\(Int(store.settings.panelOpacity * 100))%")
                                .font(ArtFont.numeric(11, .semibold)).foregroundStyle(palette.dim)
                        }
                        MSSlider(value: Binding(
                            get: { store.settings.panelOpacity },
                            set: { v in store.updateSettings { $0.panelOpacity = v } }),
                                  range: 0.55...1.0, palette: palette)
                    }

                    row("界面动效", detail: "落子滑动、涟漪、将军脉冲、呼吸光晕") {
                        MSSwitch(isOn: store.settings.animationsEnabled, palette: palette) { v in
                            store.updateSettings { $0.animationsEnabled = v }
                        }
                    }

                    VStack(alignment: .leading, spacing: 5) {
                        HStack(spacing: 5) {
                            IconGlyph(name: "type", size: 11, tint: palette.dim)
                            Text("字体").font(ArtFont.text(12, .medium)).foregroundStyle(palette.text)
                            Spacer()
                            Text(fontSummary).font(ArtFont.numeric(10, .medium)).foregroundStyle(palette.dim)
                        }
                        Text("标题 Outfit · 正文 Manrope · 棋类符号 Noto Sans Symbols 2（OFL，随包分发）")
                            .font(ArtFont.text(10, .regular)).foregroundStyle(palette.dim)
                    }
                }

                Panel(title: "操作与音效", palette: palette, icon: "volume-2") {
                    row("拖拽走子", detail: "关闭后仅支持点击两下走子") {
                        MSSwitch(isOn: store.settings.dragEnabled, palette: palette) { v in
                            store.updateSettings { $0.dragEnabled = v }
                        }
                    }
                    row("音效", detail: "走子 / 吃子 / 将军 / 结束，本地增强合成音") {
                        MSSwitch(isOn: store.settings.sound, palette: palette) { v in
                            store.updateSettings { $0.sound = v }
                            SoundEngine.shared.enabled = v
                        }
                    }
                    row("开局谱热迁移", detail: "记录各开局走法胜负，AI 选招时加权") {
                        MSSwitch(isOn: store.settings.openingHeatEnabled, palette: palette) { v in
                            store.updateSettings { $0.openingHeatEnabled = v }
                        }
                    }
                }

                Panel(title: "开发者", palette: palette, icon: "wrench") {
                    row("开发者模式", detail: "显示剪枝统计、候选走法沙盘等调试信息") {
                        MSSwitch(isOn: store.settings.devMode, palette: palette) { v in
                            store.updateSettings { $0.devMode = v }
                            session.devMode = v
                        }
                    }
                }

                Panel(title: "数据", palette: palette, icon: "database") {
                    HStack(spacing: 8) {
                        IconGlyph(name: "database", size: 12, tint: palette.dim)
                        Text("本地数据目录").font(ArtFont.text(12, .medium)).foregroundStyle(palette.text)
                        Spacer()
                        Text(store.directory.path)
                            .font(ArtFont.numeric(10, .regular))
                            .foregroundStyle(palette.dim)
                            .lineLimit(1)
                            .truncationMode(.head)
                    }
                    HStack(spacing: 10) {
                        Button {
                            store.resetHeat()
                            toast = "已重置开局热迁移数据"
                        } label: {
                            HStack(spacing: 4) {
                                IconGlyph(name: "refresh-cw", size: 11, tint: palette.yellow)
                                Text("重置开局热迁移").font(ArtFont.text(12, .medium)).foregroundStyle(palette.yellow)
                            }
                        }
                        .buttonStyle(.plain)
                        Button {
                            store.prune()
                            toast = "已清理冗余热迁移数据"
                        } label: {
                            HStack(spacing: 4) {
                                IconGlyph(name: "scissors", size: 11, tint: palette.dim)
                                Text("清理热迁移数据").font(ArtFont.text(12, .medium)).foregroundStyle(palette.dim)
                            }
                        }
                        .buttonStyle(.plain)
                        Button {
                            store.clearGameLib()
                            toast = "已清空本机对局库"
                        } label: {
                            HStack(spacing: 4) {
                                IconGlyph(name: "trash", size: 11, tint: palette.red)
                                Text("清空对局库").font(ArtFont.text(12, .medium)).foregroundStyle(palette.red)
                            }
                        }
                        .buttonStyle(.plain)
                    }
                    HStack(spacing: 10) {
                        Text("热迁移记录：\(store.heat.count) 个局面")
                            .font(ArtFont.numeric(11, .medium)).foregroundStyle(palette.dim)
                        Text("对局库：\(store.gameLib.count) 局")
                            .font(ArtFont.numeric(11, .medium)).foregroundStyle(palette.dim)
                    }
                }

                if let toast {
                    HStack(spacing: 5) {
                        IconGlyph(name: "circle-check", size: 12, tint: palette.green)
                        Text(toast).font(ArtFont.text(12, .medium)).foregroundStyle(palette.green)
                    }
                }
            }
            .padding(20)
            .frame(maxWidth: 900, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .onAppear { session.devMode = store.settings.devMode }
    }

    private var fontSummary: String {
        var parts: [String] = []
        if ArtFont.hasOutfit { parts.append("Outfit") }
        if ArtFont.hasManrope { parts.append("Manrope") }
        if ArtFont.hasSymbols { parts.append("Symbols2") }
        return parts.isEmpty ? "系统字体回退" : parts.joined(separator: " + ")
    }

    // MARK: 主题卡（贴图预览 + 配色 + 选中态）

    @ViewBuilder
    private func themeCard(_ t: BoardTheme) -> some View {
        let selected = palette.boardTheme == t
        Button {
            store.updateSettings { $0.theme = t.rawValue }
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                ZStack {
                    if let tex = t.texture {
                        Rectangle()
                            .fill(ImagePaint(image: Image(tex), scale: 8))
                            .opacity(0.95)
                    }
                    HStack(spacing: 0) {
                        ForEach(0..<4, id: \.self) { i in
                            Rectangle().fill(i % 2 == 0 ? t.light : t.dark)
                                .opacity(t.texture == nil ? 1.0 : 0.42)
                        }
                    }
                    .frame(height: 18)
                    .frame(maxHeight: .infinity, alignment: .bottom)
                }
                .frame(height: 46)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                HStack(spacing: 4) {
                    Text(t.label).font(ArtFont.text(11, selected ? .bold : .medium))
                        .foregroundStyle(selected ? palette.blue : palette.text)
                    Spacer()
                    if selected {
                        IconGlyph(name: "circle-check", size: 11, tint: palette.blue)
                    }
                }
                Text(t.detail).font(ArtFont.text(9, .regular)).foregroundStyle(palette.dim)
                    .lineLimit(1)
            }
            .padding(7)
            .background(palette.elev.opacity(0.55))
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(selected ? palette.blue : palette.line, lineWidth: selected ? 1.5 : 1))
        }
        .buttonStyle(.plain)
    }

    // MARK: 棋子套装卡（矢量预览 + 授权）

    @ViewBuilder
    private func pieceCard(_ set: (id: String, label: String, license: String)) -> some View {
        let selected = palette.pieceSet == set.id
        Button {
            store.updateSettings { $0.pieceSet = set.id }
        } label: {
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: -2) {
                    PieceArt(set: set.id, piece: PieceType.knight).frame(width: 30, height: 30)
                    PieceArt(set: set.id, piece: PieceType.king).frame(width: 30, height: 30)
                    PieceArt(set: set.id, piece: PieceType.queen + 6).frame(width: 30, height: 30)
                    Spacer(minLength: 0)
                }
                .frame(height: 34)
                HStack(spacing: 4) {
                    Text(set.label).font(ArtFont.text(11, selected ? .bold : .medium))
                        .foregroundStyle(selected ? palette.blue : palette.text)
                    Spacer(minLength: 0)
                    if selected { IconGlyph(name: "circle-check", size: 11, tint: palette.blue) }
                }
                Text(set.license).font(ArtFont.text(9, .regular)).foregroundStyle(palette.dim)
            }
            .padding(7)
            .background(palette.elev.opacity(0.55))
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(selected ? palette.blue : palette.line, lineWidth: selected ? 1.5 : 1))
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func row<Content: View>(_ title: String, detail: String, @ViewBuilder trailing: () -> Content) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(ArtFont.text(12, .medium)).foregroundStyle(palette.text)
                Text(detail).font(ArtFont.text(10, .regular)).foregroundStyle(palette.dim)
            }
            Spacer()
            trailing()
        }
    }
}
