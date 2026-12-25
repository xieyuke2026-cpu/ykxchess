import SwiftUI

// MARK: - 棋盘主题（素材化：材质贴图 + 配色 + 高光/内阴影）

enum BoardTheme: String, CaseIterable, Identifiable {
    case wood
    case marble
    case leather
    case midnight
    case classic

    var id: String { rawValue }

    /// 兼容旧存档中的主题键
    static func from(_ raw: String) -> BoardTheme {
        BoardTheme(rawValue: raw) ?? .wood
    }

    var label: String {
        switch self {
        case .wood: return "木纹"
        case .marble: return "大理石"
        case .leather: return "皮革"
        case .midnight: return "午夜"
        case .classic: return "经典"
        }
    }

    var detail: String {
        switch self {
        case .wood: return "ambientCG 橡木贴图"
        case .marble: return "ambientCG 大理石贴图"
        case .leather: return "ambientCG 皮革贴图"
        case .midnight: return "织物贴图 · 冷调"
        case .classic: return "原版经典双色"
        }
    }

    var light: Color {
        switch self {
        case .wood: return Color(hex: 0xe4c79a)
        case .marble: return Color(hex: 0xe9e9e6)
        case .leather: return Color(hex: 0xd6c2a6)
        case .midnight: return Color(hex: 0x7d9bb5)
        case .classic: return Color(hex: 0xf0d9b5)
        }
    }

    var dark: Color {
        switch self {
        case .wood: return Color(hex: 0x9c6b3c)
        case .marble: return Color(hex: 0x767b82)
        case .leather: return Color(hex: 0x5b3d28)
        case .midnight: return Color(hex: 0x34556b)
        case .classic: return Color(hex: 0xb58863)
        }
    }

    /// 棋盘材质贴图（ambientCG CC0）
    var texture: String? {
        switch self {
        case .wood: return "tex_wood092"
        case .marble: return "tex_marble016"
        case .leather: return "tex_leather008"
        case .midnight: return "tex_fabric066"
        case .classic: return nil
        }
    }

    var textureOpacity: Double {
        switch self {
        case .wood: return 0.72
        case .marble: return 0.55
        case .leather: return 0.70
        case .midnight: return 0.42
        case .classic: return 0.0
        }
    }

    /// 面板底纹（与棋盘同源材质，保持统一视觉语言）
    var panelTexture: String? {
        switch self {
        case .wood: return "tex_wood062"
        case .marble: return "tex_marble006"
        case .leather: return "tex_leather008"
        case .midnight: return "tex_fabric066"
        case .classic: return "tex_marble016"
        }
    }

    var accent: Color {
        switch self {
        case .wood: return Color(hex: 0xd08b3f)
        case .marble: return Color(hex: 0x8d9aa6)
        case .leather: return Color(hex: 0xb07a4a)
        case .midnight: return Color(hex: 0x5a8bb0)
        case .classic: return Color(hex: 0xb58863)
        }
    }
}

// MARK: - 全局调色板（浅色 / 深色）

struct Palette {
    let dark: Bool

    init(dark: Bool) { self.dark = dark }

    var settings: AppSettings { Store.shared.settings }

    var bg: Color { dark ? Color(hex: 0x0d1117) : Color(hex: 0xf6f8fa) }
    var panel: Color { dark ? Color(hex: 0x161b22) : Color(hex: 0xffffff) }
    var elev: Color { dark ? Color(hex: 0x1c2128) : Color(hex: 0xf6f8fa) }
    var line: Color { dark ? Color(hex: 0x30363d) : Color(hex: 0xd0d7de) }
    var text: Color { dark ? Color(hex: 0xe6edf3) : Color(hex: 0x1f2328) }
    var dim: Color { Color(hex: 0x8b949e) }
    var accent: Color { Color(hex: 0xf0883e) }
    var blue: Color { Color(hex: 0x388bfd) }
    var green: Color { Color(hex: 0x2ea043) }
    var red: Color { Color(hex: 0xf85149) }
    var yellow: Color { Color(hex: 0xd29922) }
    var purple: Color { Color(hex: 0x8957e5) }

    // MARK: 素材化外观

    var boardTheme: BoardTheme { BoardTheme.from(settings.theme) }
    var pieceSet: String { ArtPiece.sets.contains(where: { $0.id == settings.pieceSet }) ? settings.pieceSet : "chessnut" }
    var panelTexture: String? { boardTheme.panelTexture }
    var panelOpacity: Double { max(0.55, min(1.0, settings.panelOpacity)) }
    var reduceMotion: Bool { !settings.animationsEnabled }

    /// 面板玻璃底：毛玻璃 + 材质底纹 + 描边
    func panelFill(cornerRadius: CGFloat = 14) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .fill(panel.opacity(panelOpacity))
            if let tex = panelTexture {
                TextureBackdrop(name: tex, opacity: dark ? 0.14 : 0.09, cornerRadius: cornerRadius)
            }
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .strokeBorder(
                    LinearGradient(colors: [line.opacity(0.9), line.opacity(0.35)],
                                   startPoint: .topLeading, endPoint: .bottomTrailing),
                    lineWidth: 1)
        }
        .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xff) / 255.0,
            green: Double((hex >> 8) & 0xff) / 255.0,
            blue: Double(hex & 0xff) / 255.0,
            opacity: 1.0
        )
    }
}

// MARK: - 通用小组件

/// 毛玻璃面板：材质底纹 + 描边 + 柔和投影，统一全应用视觉语言
struct Panel<Content: View>: View {
    let title: String?
    let palette: Palette
    var icon: String? = nil
    let content: Content

    init(title: String?, palette: Palette, icon: String? = nil, @ViewBuilder content: () -> Content) {
        self.title = title
        self.palette = palette
        self.icon = icon
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let title {
                HStack(spacing: 6) {
                    if let icon {
                        IconGlyph(name: icon, size: 12, tint: palette.boardTheme.accent)
                    }
                    Text(title)
                        .font(ArtFont.text(12, .semibold))
                        .foregroundStyle(palette.dim)
                        .textCase(.uppercase)
                    Spacer(minLength: 0)
                }
            }
            content
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.panelFill())
    }
}

/// 自绘分段控件（替代系统 Picker / 系统分段栏）
struct Picker2: View {
    let options: [String]
    let selection: Int
    let palette: Palette
    var icons: [String] = []
    let onChange: (Int) -> Void

    var body: some View {
        HStack(spacing: 3) {
            ForEach(Array(options.enumerated()), id: \.offset) { idx, label in
                Button(action: { onChange(idx) }) {
                    HStack(spacing: 4) {
                        if icons.count > idx, !icons[idx].isEmpty {
                            IconGlyph(name: icons[idx], size: 11,
                                      tint: selection == idx ? Color.white : palette.dim)
                        }
                        Text(label)
                            .font(ArtFont.text(11.5, selection == idx ? .semibold : .medium))
                            .foregroundStyle(selection == idx ? Color.white : palette.text)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                            .allowsTightening(true)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.horizontal, 2)
                    .padding(.vertical, 7)
                    .frame(maxWidth: .infinity, minHeight: 30)
                    .background {
                        if selection == idx {
                            RoundedRectangle(cornerRadius: 7, style: .continuous)
                                .fill(LinearGradient(colors: [palette.blue, palette.blue.opacity(0.78)],
                                                     startPoint: .top, endPoint: .bottom))
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                    // 命中区域必须覆盖整个分段（未选中态无背景绘制时，SwiftUI 仅把文字当命中区，
                    // 会导致点击「注册」等未被选中标签的空白处无效）
                    .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(3)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(palette.elev.opacity(0.7)))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(palette.line, lineWidth: 1))
        .animation(.spring(response: 0.26, dampingFraction: 0.85), value: selection)
    }
}
