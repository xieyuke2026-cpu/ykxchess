import SwiftUI
import UniformTypeIdentifiers

#if os(macOS)
import AppKit
#else
import UIKit
#endif

// MARK: - 跨平台文件导出文档

struct TextFileDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.plainText, .json, .commaSeparatedText] }

    var text: String

    init(text: String) { self.text = text }

    init(configuration: ReadConfiguration) throws {
        if let data = configuration.file.regularFileContents {
            text = String(data: data, encoding: .utf8) ?? ""
        } else {
            text = ""
        }
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: Data(text.utf8))
    }
}

// MARK: - 剪贴板

enum PlatformClipboard {
    static func copy(_ text: String) {
        #if os(macOS)
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.setString(text, forType: .string)
        #else
        UIPasteboard.general.string = text
        #endif
    }

    static func paste() -> String? {
        #if os(macOS)
        return NSPasteboard.general.string(forType: .string)
        #else
        return UIPasteboard.general.string
        #endif
    }
}

// MARK: - 评估条（自绘：渐变条 + 中线 + 缓动）

struct EvalBar: View {
    let pawns: Double
    let palette: Palette
    var vertical = true

    private var whiteRatio: Double {
        let clamped = max(-6.0, min(6.0, pawns))
        return 0.5 + clamped / 12.0
    }

    var body: some View {
        GeometryReader { geo in
            if vertical {
                VStack(spacing: 0) {
                    LinearGradient(colors: [Color(hex: 0x3a4048), Color(hex: 0x15181d)],
                                   startPoint: .top, endPoint: .bottom)
                        .frame(height: max(0, geo.size.height * (1 - whiteRatio)))
                    LinearGradient(colors: [Color.white, Color(hex: 0xc9d2dc)],
                                   startPoint: .bottom, endPoint: .top)
                        .frame(height: max(0, geo.size.height * whiteRatio))
                }
                .animation(.easeOut(duration: 0.35), value: whiteRatio)
                .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                .overlay(alignment: .center) {
                    Rectangle()
                        .fill(palette.accent)
                        .frame(height: 2)
                        .opacity(0.9)
                }
                .overlay(RoundedRectangle(cornerRadius: 5, style: .continuous)
                    .strokeBorder(Color.white.opacity(0.16), lineWidth: 1))
            } else {
                EvalGaugeBar(pawns: pawns, palette: palette, height: geo.size.height)
            }
        }
    }
}

// MARK: - 评估曲线（自绘）

struct EvalChartView: View {
    let values: [Double]
    let palette: Palette

    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width
            let h = geo.size.height
            let maxAbs = max(2.0, values.map { abs($0) }.max() ?? 2.0)
            let zeroY = h / 2
            let x0: CGFloat = min(30, w * 0.18)
            ZStack(alignment: .topLeading) {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(LinearGradient(colors: [palette.elev, palette.elev.opacity(0.6)],
                                         startPoint: .top, endPoint: .bottom))

                Path { p in
                    p.move(to: CGPoint(x: x0, y: zeroY))
                    p.addLine(to: CGPoint(x: w, y: zeroY))
                }
                .stroke(palette.line, style: StrokeStyle(lineWidth: 1, dash: [3, 3]))

                if values.count > 1 {
                    Path { p in
                        for (i, v) in values.enumerated() {
                            let x = x0 + (w - x0) * CGFloat(i) / CGFloat(max(1, values.count - 1))
                            let y = zeroY - (CGFloat(v / maxAbs) * (h / 2 - 4))
                            if i == 0 { p.move(to: CGPoint(x: x, y: y)) }
                            else { p.addLine(to: CGPoint(x: x, y: y)) }
                        }
                    }
                    .stroke(LinearGradient(colors: [palette.blue, palette.purple],
                                           startPoint: .leading, endPoint: .trailing),
                            style: StrokeStyle(lineWidth: 1.8, lineJoin: .round))

                    Path { p in
                        p.move(to: CGPoint(x: x0, y: zeroY))
                        for (i, v) in values.enumerated() {
                            let x = x0 + (w - x0) * CGFloat(i) / CGFloat(max(1, values.count - 1))
                            let y = zeroY - (CGFloat(v / maxAbs) * (h / 2 - 4))
                            p.addLine(to: CGPoint(x: x, y: y))
                        }
                        p.addLine(to: CGPoint(x: w, y: zeroY))
                        p.closeSubpath()
                    }
                    .fill(palette.blue.opacity(0.14))
                }

                VStack(alignment: .leading, spacing: 0) {
                    Text("+\(String(format: "%.1f", maxAbs))")
                        .font(ArtFont.numeric(9, .medium)).foregroundStyle(palette.dim)
                    Spacer(minLength: 0)
                    Text("-\(String(format: "%.1f", maxAbs))")
                        .font(ArtFont.numeric(9, .medium)).foregroundStyle(palette.dim)
                }
                .padding(.leading, 6)
                .padding(.vertical, 5)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(palette.line, lineWidth: 1))
    }
}

// MARK: - 走子记录（自绘列表）

struct MoveListView: View {
    let records: [MoveRecord]
    let palette: Palette
    var highlightPly: Int? = nil

    private var rows: [(Int, MoveRecord?, MoveRecord?)] {
        var out: [(Int, MoveRecord?, MoveRecord?)] = []
        var i = 0
        var number = 1
        while i < records.count {
            let white = records[i]
            let black = (i + 1 < records.count) ? records[i + 1] : nil
            out.append((number, white, black))
            i += 2
            number += 1
        }
        return out
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 3) {
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    HStack(spacing: 6) {
                        Text("\(row.0).")
                            .font(ArtFont.numeric(10.5, .medium))
                            .foregroundStyle(palette.dim)
                            .frame(width: 26, alignment: .trailing)
                        sanCell(row.1, highlight: highlightPly == row.1?.ply)
                        sanCell(row.2, highlight: highlightPly == row.2?.ply)
                        Spacer()
                    }
                    .padding(.vertical, 2)
                    .padding(.horizontal, 3)
                    .background(
                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                            .fill(row.0 % 2 == 0 ? palette.elev.opacity(0.45) : Color.clear)
                    )
                }
                if records.isEmpty {
                    Text("尚未走子")
                        .font(ArtFont.text(11, .medium))
                        .foregroundStyle(palette.dim)
                }
            }
            .padding(6)
        }
    }

    @ViewBuilder
    private func sanCell(_ record: MoveRecord?, highlight: Bool) -> some View {
        if let record {
            Text(record.san)
                .font(ArtFont.numeric(12, highlight ? .bold : .medium))
                .foregroundStyle(highlight ? Color.white : palette.text)
                .padding(.horizontal, 6).padding(.vertical, 2)
                .background(
                    RoundedRectangle(cornerRadius: 5, style: .continuous)
                        .fill(highlight
                              ? LinearGradient(colors: [palette.blue, palette.blue.opacity(0.8)],
                                               startPoint: .top, endPoint: .bottom)
                              : LinearGradient(colors: [Color.clear, Color.clear],
                                               startPoint: .top, endPoint: .bottom))
                )
                .frame(width: 78, alignment: .leading)
        } else {
            Text("—")
                .font(ArtFont.numeric(12, .regular))
                .foregroundStyle(palette.dim)
                .frame(width: 78, alignment: .leading)
        }
    }
}

// MARK: - 吃子展示（矢量棋子缩略）

struct CapturedRow: View {
    let codes: [Int]
    let palette: Palette
    let label: String

    var body: some View {
        HStack(spacing: 3) {
            Text(label)
                .font(ArtFont.text(10, .semibold))
                .foregroundStyle(palette.dim)
                .frame(width: 26, alignment: .leading)
            HStack(spacing: -4) {
                ForEach(Array(codes.prefix(12).enumerated()), id: \.offset) { _, code in
                    PieceArt(set: palette.pieceSet, piece: code)
                        .frame(width: 18, height: 18)
                        .shadow(color: .black.opacity(0.25), radius: 1, y: 1)
                }
            }
            Spacer(minLength: 0)
        }
        .frame(height: 22)
    }
}

// MARK: - AI 气泡（OpenMoji 头像）

struct AIBubble: View {
    let text: String
    let palette: Palette
    var avatarIndex: Int = 0

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            AvatarArt(index: avatarIndex, size: 22)
            Text(text)
                .font(ArtFont.text(11.5, .medium))
                .foregroundStyle(palette.text)
                .padding(.horizontal, 10).padding(.vertical, 7)
                .background(palette.panelFill(cornerRadius: 10))
                .overlay(alignment: .leading) {
                    Rectangle()
                        .fill(palette.boardTheme.accent.opacity(0.7))
                        .frame(width: 2)
                        .padding(.vertical, 4)
                }
            Spacer(minLength: 0)
        }
    }
}

// MARK: - 迷你统计（玻璃小卡）

struct MiniStat: View {
    let label: String
    let value: String
    let palette: Palette
    var color: Color? = nil
    var icon: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 4) {
                if let icon {
                    IconGlyph(name: icon, size: 9, tint: palette.dim)
                }
                Text(label)
                    .font(ArtFont.text(9, .semibold))
                    .foregroundStyle(palette.dim)
                    .lineLimit(1)
            }
            Text(value)
                .font(ArtFont.numeric(12.5, .bold))
                .foregroundStyle(color ?? palette.text)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(8)
        .background(palette.panelFill(cornerRadius: 8))
    }
}
