import SwiftUI
import CoreText

#if os(macOS)
import AppKit
#else
import UIKit
#endif

// MARK: - 素材层：字体 / 图标 / 棋子 / 材质
//
// 全部素材均为已核实授权的开源资源，逐项授权见工程根目录 ATTRIBUTIONS.md：
//   棋子 SVG  lichess-org/lila  (Apache-2.0 / CC0-1.0 / MIT / CC BY 4.0)
//   材质贴图  ambientCG        (CC0-1.0)
//   图标      lucide-icons     (ISC)
//   字体      Google Fonts     (OFL-1.1)
//   头像      OpenMoji         (CC BY-SA 4.0)

// MARK: 字体

enum ArtFont {
    private static var didRegister = false
    private static var available: Set<String> = []

    /// 启动时注册随包分发的字体（OFL）。注册失败时自动退回系统字体，不影响功能。
    static func register() {
        guard !didRegister else { return }
        didRegister = true
        for name in ["Manrope", "Outfit", "NotoSansSymbols2"] {
            guard let url = Bundle.main.url(forResource: name, withExtension: "ttf") else { continue }
            CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
        }
        available = Set((CTFontManagerCopyAvailablePostScriptNames() as? [String]) ?? [])
    }

    static var hasManrope: Bool { available.contains("Manrope-Regular") }
    static var hasOutfit: Bool { !available.filter { $0.hasPrefix("Outfit") }.isEmpty }
    static var hasSymbols: Bool { available.contains("NotoSansSymbols2-Regular") }

    private static func pick(_ candidates: [String]) -> String? {
        for c in candidates where available.contains(c) { return c }
        return nil
    }

    /// 标题字体：Outfit（几何无衬线，字重节奏强）
    static func display(_ size: CGFloat, _ weight: Font.Weight = .bold) -> Font {
        let candidates: [String]
        switch weight {
        case .black, .heavy: candidates = ["Outfit-Thin_Black", "Outfit-Black", "Outfit"]
        case .bold: candidates = ["Outfit-Thin_Bold", "Outfit-Bold", "Outfit"]
        case .semibold: candidates = ["Outfit-Thin_SemiBold", "Outfit-SemiBold", "Outfit"]
        case .medium: candidates = ["Outfit-Thin_Medium", "Outfit-Medium", "Outfit"]
        case .light: candidates = ["Outfit-Thin_Light", "Outfit-Light", "Outfit"]
        default: candidates = ["Outfit-Thin_Regular", "Outfit-Regular", "Outfit"]
        }
        if let name = pick(candidates) { return .custom(name, size: size) }
        return .custom("Outfit", size: size).weight(weight)
    }

    /// 正文字体：Manrope 可变字重
    static func text(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        let candidates: [String]
        switch weight {
        case .black, .heavy: candidates = ["Manrope-ExtraBold", "Manrope-Bold"]
        case .bold: candidates = ["Manrope-Bold", "Manrope-SemiBold"]
        case .semibold: candidates = ["Manrope-SemiBold", "Manrope-Medium"]
        case .medium: candidates = ["Manrope-Medium", "Manrope-Regular"]
        case .light, .ultraLight, .thin: candidates = ["Manrope-Light", "Manrope-Regular"]
        default: candidates = ["Manrope-Regular"]
        }
        if let name = pick(candidates) { return .custom(name, size: size) }
        return .custom("Manrope", size: size).weight(weight)
    }

    /// 数字字体：Manrope + 等宽数字特性，避免计时器 / 评估值跳动
    static func numeric(_ size: CGFloat, _ weight: Font.Weight = .semibold) -> Font {
        text(size, weight).monospacedDigit()
    }

    /// 备用棋子字形：Noto Sans Symbols 2 原生包含 U+2654–265F
    static func symbols(_ size: CGFloat) -> Font {
        if hasSymbols { return .custom("NotoSansSymbols2-Regular", size: size) }
        return .system(size: size)
    }
}

// MARK: 图标（Lucide, ISC）

enum ArtIcon {
    /// Lucide 图标名 → 资产名；缺图时回落到 SF Symbol
    private static let fallback: [String: String] = [
        "menu": "line.3.horizontal",
        "x": "xmark",
        "settings": "gearshape",
        "house": "house",
        "cpu": "cpu",
        "users": "person.2",
        "user-round": "person.crop.circle",
        "flag": "flag.checkered",
        "brain": "brain.head.profile",
        "flask-conical": "testtube.2",
        "crown": "crown",
        "swords": "bolt.horizontal",
        "palette": "paintpalette",
        "volume-2": "speaker.wave.2",
        "volume-x": "speaker.slash",
        "timer": "timer",
        "undo-2": "arrow.uturn.backward",
        "redo-2": "arrow.uturn.forward",
        "rotate-ccw": "arrow.counterclockwise",
        "refresh-cw": "arrow.triangle.2.circlepath",
        "download": "arrow.down.circle",
        "upload": "square.and.arrow.up",
        "copy": "doc.on.doc",
        "check": "checkmark",
        "chevron-right": "chevron.right",
        "chevron-down": "chevron.down",
        "play": "play.fill",
        "pause": "pause.fill",
        "history": "clock.arrow.circlepath",
        "list-restart": "arrow.clockwise",
        "graduation-cap": "graduationcap",
        "lightbulb": "lightbulb",
        "target": "target",
        "gauge": "gauge",
        "crosshair": "scope",
        "trash": "trash",
        "sparkles": "sparkles",
        "sun": "sun.max",
        "moon": "moon",
        "shield": "shield",
        "shuffle": "shuffle",
        "scroll-text": "doc.plaintext",
        "message-circle": "bubble.left",
        "chart-column": "chart.bar",
        "chart-column-increasing": "chart.line.uptrend.xyaxis",
        "book-open": "book",
        "bookmark": "bookmark",
        "activity": "waveform.path.ecg",
        "sliders-horizontal": "slider.horizontal.3",
        "monitor": "display",
        "smartphone": "iphone",
        "layout-grid": "square.grid.2x2",
        "log-in": "arrow.right.to.line",
        "log-out": "arrow.left.to.line",
        "circle-check": "checkmark.circle",
        "square": "square",
        "zap": "bolt",
        "arrow-left": "chevron.left"
    ]

    static func assetName(_ lucide: String) -> String { "icon_" + lucide.replacingOccurrences(of: "-", with: "_") }

    static func sfFallback(_ lucide: String) -> String { fallback[lucide] ?? "circle" }

    static func exists(_ lucide: String) -> Bool { ArtImage.exists(assetName(lucide)) }
}

/// 统一矢量图标（优先 Lucide 资产，图标缺失时用 SF Symbol 兜底）
struct IconGlyph: View {
    let name: String
    var size: CGFloat = 14
    var weight: Font.Weight = .medium
    var tint: Color = .primary

    var body: some View {
        Group {
            if ArtIcon.exists(name) {
                Image(ArtIcon.assetName(name))
                    .renderingMode(.template)
                    .resizable()
                    .aspectRatio(contentMode: .fit)
                    .frame(width: size, height: size)
            } else {
                Image(systemName: ArtIcon.sfFallback(name))
                    .font(.system(size: size, weight: weight))
            }
        }
        .foregroundStyle(tint)
    }
}

// MARK: 图片资产探测

enum ArtImage {
    static func exists(_ name: String) -> Bool {
        #if os(macOS)
        return NSImage(named: name) != nil
        #else
        return UIImage(named: name) != nil
        #endif
    }
}

// MARK: 棋子

enum ArtPiece {
    /// 可切换的棋子套装（全部为开源授权，见 ATTRIBUTIONS.md）
    static let sets: [(id: String, label: String, license: String)] = [
        ("chessnut", "Chessnut", "Apache-2.0"),
        ("rhosgfx", "RhosGFX", "CC0"),
        ("fantasy", "Fantasy", "MIT"),
        ("kiwensuwi", "Kiwen Suwi", "CC BY 4.0"),
        ("celtic", "Celtic", "MIT"),
        ("spatial", "Spatial", "MIT"),
        ("firi", "Firi", "CC BY 4.0")
    ]

    static func label(_ id: String) -> String {
        sets.first(where: { $0.id == id })?.label ?? id
    }

    /// Board.char(for:) 给出 PNBRQK（白）/ pnbrqk（黑），资产名统一为 lichess 的 wK/wQ/... 命名
    static func code(_ piece: Int) -> String {
        let c = Board.char(for: piece)
        let upper = String(c).uppercased()
        return (Board.color(of: piece) == 0 ? "w" : "b") + upper
    }

    static func assetName(set: String, piece: Int) -> String {
        "piece_\(set)_\(code(piece))"
    }

    static func exists(set: String, piece: Int) -> Bool { ArtImage.exists(assetName(set: set, piece: piece)) }
}

/// 矢量棋子：优先使用所选棋子套装的 SVG 资产，缺失时退回字形（自适应父级尺寸）
struct PieceArt: View {
    let set: String
    let piece: Int

    var body: some View {
        GeometryReader { geo in
            let s = min(geo.size.width, geo.size.height)
            if ArtPiece.exists(set: set, piece: piece) {
                Image(ArtPiece.assetName(set: set, piece: piece))
                    .resizable()
                    .interpolation(.high)
                    .aspectRatio(contentMode: .fit)
                    .frame(width: geo.size.width, height: geo.size.height)
            } else {
                Text(String(Board.char(for: piece)))
                    .font(ArtFont.symbols(s * 0.78))
                    .foregroundStyle(Board.color(of: piece) == 0 ? Color.white : Color(hex: 0x1b1b1b))
                    .shadow(color: .black.opacity(0.25), radius: 1, x: 0, y: 1)
                    .frame(width: geo.size.width, height: geo.size.height)
            }
        }
    }
}

// MARK: AI 头像（OpenMoji, CC BY-SA 4.0）

enum ArtAvatar {
    /// 可用头像（OpenMoji 码点）
    static let codepoints = ["1f916", "1f9e0", "1f525", "1f4a1", "1f9ea", "1f4ca",
                             "1f3c6", "1f40e", "1f3af", "265f"]

    static func assetName(_ cp: String) -> String { "avatar_" + cp }

    static func exists(_ cp: String) -> Bool { ArtImage.exists(assetName(cp)) }

    /// 按索引稳定取一个头像，缺失时回落到 SF Symbol
    static func name(for index: Int) -> String? {
        guard !codepoints.isEmpty else { return nil }
        let cp = codepoints[abs(index) % codepoints.count]
        return exists(cp) ? assetName(cp) : nil
    }
}

struct AvatarArt: View {
    let index: Int
    var size: CGFloat = 28

    var body: some View {
        Group {
            if let name = ArtAvatar.name(for: index) {
                Image(name)
                    .resizable()
                    .interpolation(.high)
                    .aspectRatio(contentMode: .fit)
            } else {
                Image(systemName: "cpu")
                    .font(.system(size: size * 0.6))
            }
        }
        .frame(width: size, height: size)
    }
}

// MARK: 材质贴图（ambientCG, CC0）

enum ArtTexture {
    static let boardTextures = ["tex_wood062", "tex_wood092", "tex_marble016", "tex_marble006", "tex_leather008", "tex_fabric066"]

    static func exists(_ name: String) -> Bool { ArtImage.exists(name) }
}

/// 材质铺底（低透明度叠加，保持文字可读）
/// 实现要点：Rectangle + ImagePaint 做「等比平铺」。
/// 1) 方图材质若在窄长/宽扁区域按 fill 铺满，会被强行拉伸，纹理严重失真；
///    ImagePaint 平铺始终保持贴图原始宽高比，不产生方向性拉伸。
/// 2) ShapeStyle 不参与布局提案，图片不会再向父容器回报"超出提案"的尺寸，
///    因此不会把 Panel 底衬撑成正方形并溢出卡片边界（旧实现用 Color.clear+overlay 规避的问题）。
struct TextureBackdrop: View {
    let name: String
    var opacity: Double = 0.18
    var cornerRadius: CGFloat = 12
    /// 平铺缩放：数值越大，单片贴图越小、纹理越细密（贴图始终保持原始比例）
    var tileScale: CGFloat = 4

    var body: some View {
        Group {
            if ArtTexture.exists(name) {
                Rectangle()
                    .fill(ImagePaint(image: Image(name), scale: tileScale))
                    .opacity(opacity)
                    .allowsHitTesting(false)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
    }
}

// MARK: 动效适配（减弱动态效果）

enum Motion {
    /// 减弱动态时退化为极短淡入，保证内容仍可见
    static func anim(_ reduce: Bool, _ normal: Animation, reduced: Animation = .linear(duration: 0.01)) -> Animation {
        reduce ? reduced : normal
    }
}

// MARK: 毛玻璃面板底（材质 + 描边 + 柔和投影）

struct FrostSurface: View {
    var cornerRadius: CGFloat = 14
    var texture: String? = nil
    var textureOpacity: Double = 0.16
    var tint: Color = .clear
    var stroke: Color = .white.opacity(0.14)
    var elevation: CGFloat = 6

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .fill(.ultraThinMaterial)
            if let texture {
                TextureBackdrop(name: texture, opacity: textureOpacity, cornerRadius: cornerRadius)
            }
            if tint != .clear {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .fill(tint.opacity(0.10))
            }
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .strokeBorder(stroke, lineWidth: 1)
        }
        .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
        .shadow(color: .black.opacity(0.18), radius: elevation, x: 0, y: elevation / 2)
    }
}
