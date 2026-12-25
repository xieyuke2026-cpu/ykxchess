import SwiftUI

// MARK: - 自绘控件层
//
// 目标：界面上不再出现系统默认外观的 Picker / Toggle / Slider。
// 全部控件自绘，统一毛玻璃 + 描边 + 圆角语言。

// MARK: 自绘开关

struct MSSwitch: View {
    let isOn: Bool
    let palette: Palette
    let onChange: (Bool) -> Void

    var body: some View {
        Button(action: { onChange(!isOn) }) {
            ZStack(alignment: isOn ? .trailing : .leading) {
                Capsule()
                    .fill(isOn
                          ? LinearGradient(colors: [palette.blue, palette.blue.opacity(0.75)],
                                           startPoint: .topLeading, endPoint: .bottomTrailing)
                          : LinearGradient(colors: [palette.line, palette.line.opacity(0.7)],
                                           startPoint: .top, endPoint: .bottom))
                    .frame(width: 44, height: 25)
                    .overlay(Capsule().strokeBorder(Color.white.opacity(0.18), lineWidth: 1))

                Circle()
                    .fill(LinearGradient(colors: [Color.white, Color(hex: 0xe8eaee)],
                                         startPoint: .top, endPoint: .bottom))
                    .frame(width: 19, height: 19)
                    .padding(3)
                    .shadow(color: .black.opacity(0.28), radius: 2, x: 0, y: 1)
            }
        }
        .buttonStyle(.plain)
        .animation(.spring(response: 0.28, dampingFraction: 0.82), value: isOn)
    }
}

// MARK: 自绘滑块

struct MSSlider: View {
    @Binding var value: Double
    let range: ClosedRange<Double>
    let palette: Palette
    var tint: Color? = nil

    private var ratio: Double {
        let span = range.upperBound - range.lowerBound
        guard span > 0 else { return 0 }
        return max(0, min(1, (value - range.lowerBound) / span))
    }

    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width
            let knobX = w * CGFloat(ratio)
            ZStack(alignment: .leading) {
                Capsule()
                    .fill(palette.line.opacity(0.75))
                    .frame(height: 6)
                Capsule()
                    .fill(LinearGradient(colors: [(tint ?? palette.blue), (tint ?? palette.blue).opacity(0.6)],
                                         startPoint: .leading, endPoint: .trailing))
                    .frame(width: max(6, knobX), height: 6)
                Circle()
                    .fill(Color.white)
                    .frame(width: 16, height: 16)
                    .overlay(Circle().strokeBorder((tint ?? palette.blue).opacity(0.9), lineWidth: 1.5))
                    .shadow(color: .black.opacity(0.25), radius: 2, x: 0, y: 1)
                    .offset(x: knobX - 8)
            }
            .frame(height: geo.size.height, alignment: .center)
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0).onChanged { g in
                let r = max(0, min(1, g.location.x / max(1, w)))
                value = range.lowerBound + Double(r) * (range.upperBound - range.lowerBound)
            })
        }
        .frame(height: 22)
    }
}

// MARK: 自绘分段标签栏（带滑动指示器）

struct SegTabs: View {
    let items: [(icon: String, title: String)]
    let selection: Int
    let palette: Palette
    let onChange: (Int) -> Void

    @Namespace private var ns

    var body: some View {
        HStack(spacing: 4) {
            ForEach(Array(items.enumerated()), id: \.offset) { idx, item in
                Button(action: { onChange(idx) }) {
                    HStack(spacing: 5) {
                        IconGlyph(name: item.icon, size: 12,
                                  tint: selection == idx ? palette.text : palette.dim)
                        Text(item.title)
                            .font(ArtFont.text(11, selection == idx ? .semibold : .medium))
                            .foregroundStyle(selection == idx ? palette.text : palette.dim)
                            .lineLimit(1)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .frame(maxWidth: .infinity)
                    .background {
                        if selection == idx {
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .fill(palette.panel.opacity(0.9))
                                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous)
                                    .strokeBorder(palette.blue.opacity(0.5), lineWidth: 1))
                                .matchedGeometryEffect(id: "segtab", in: ns)
                        }
                    }
                    // 未选中标签无背景绘制，需显式声明命中区，保证整段可点
                    .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(3)
        .background(RoundedRectangle(cornerRadius: 11, style: .continuous).fill(palette.elev.opacity(0.65)))
        .overlay(RoundedRectangle(cornerRadius: 11, style: .continuous).strokeBorder(palette.line, lineWidth: 1))
    }
}

// MARK: 自绘芯片按钮（可选中）

struct ChipButton<Content: View>: View {
    let selected: Bool
    let palette: Palette
    let action: () -> Void
    @ViewBuilder var content: () -> Content

    var body: some View {
        Button(action: action) {
            content()
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(selected ? palette.blue.opacity(0.16) : palette.elev.opacity(0.55))
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .strokeBorder(selected ? palette.blue : palette.line,
                                          lineWidth: selected ? 1.5 : 1))
                }
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

// MARK: 自绘操作按钮（棋盘工具条）

struct ActionTile: View {
    let icon: String
    let title: String
    let palette: Palette
    var active: Bool = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 3) {
                IconGlyph(name: icon, size: 13, tint: active ? Color.white : palette.text)
                Text(title)
                    .font(ArtFont.text(10, .medium))
                    .foregroundStyle(active ? Color.white : palette.text)
                    .lineLimit(1)
            }
            .frame(width: 64, height: 42)
            .background {
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .fill(active
                          ? AnyShapeStyle(LinearGradient(colors: [palette.blue, palette.blue.opacity(0.75)],
                                                         startPoint: .top, endPoint: .bottom))
                          : AnyShapeStyle(palette.elev.opacity(0.7)))
                    .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous)
                        .strokeBorder(active ? palette.blue : palette.line, lineWidth: 1))
            }
            .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

// MARK: 自绘环形局面图

struct DonutGauge: View {
    let segments: [(label: String, value: Double, color: Color)]
    let palette: Palette
    var centerTitle: String = ""
    var centerValue: String = ""

    private var total: Double { max(0.0001, segments.reduce(0) { $0 + max(0, $1.value) }) }

    var body: some View {
        HStack(spacing: 12) {
            ZStack {
                Circle()
                    .stroke(palette.line.opacity(0.5), lineWidth: 10)
                ForEach(Array(segments.enumerated()), id: \.offset) { idx, seg in
                    let before = segments.prefix(idx).reduce(0.0) { $0 + max(0, $1.value) }
                    let start = before / total
                    let end = (before + max(0, seg.value)) / total
                    Circle()
                        .trim(from: start, to: max(start, end - 0.004))
                        .stroke(seg.color, style: StrokeStyle(lineWidth: 10, lineCap: .butt))
                        .rotationEffect(.degrees(-90))
                        .animation(.easeOut(duration: 0.45), value: total)
                }
                VStack(spacing: 1) {
                    Text(centerValue)
                        .font(ArtFont.numeric(12.5, .bold))
                        .foregroundStyle(palette.text)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                    Text(centerTitle)
                        .font(ArtFont.text(8, .medium))
                        .foregroundStyle(palette.dim)
                        .lineLimit(1)
                }
                .frame(width: 58)
                .fixedSize(horizontal: false, vertical: true)
            }
            .frame(width: 84, height: 84)
            .fixedSize()

            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(segments.enumerated()), id: \.offset) { _, seg in
                    HStack(spacing: 6) {
                        RoundedRectangle(cornerRadius: 2)
                            .fill(seg.color)
                            .frame(width: 8, height: 8)
                        Text(seg.label)
                            .font(ArtFont.text(10, .medium))
                            .foregroundStyle(palette.dim)
                        Text(String(format: "%.0f%%", 100 * max(0, seg.value) / total))
                            .font(ArtFont.numeric(10, .semibold))
                            .foregroundStyle(palette.text)
                    }
                }
                Spacer(minLength: 0)
            }
            Spacer(minLength: 0)
        }
    }
}

// MARK: 五维度评分条（确定性宽度，替代卡片内 GeometryReader 方案）

struct DimBar: View {
    let value: Double
    let palette: Palette
    var width: CGFloat = 96

    private var ratio: Double { max(-1.0, min(1.0, value / 3.0)) }

    var body: some View {
        ZStack(alignment: .center) {
            Capsule().fill(palette.elev).frame(width: width, height: 8)
            Capsule()
                .fill(LinearGradient(colors: ratio >= 0
                                     ? [palette.green, palette.green.opacity(0.55)]
                                     : [palette.red.opacity(0.55), palette.red],
                                     startPoint: .leading, endPoint: .trailing))
                .frame(width: max(2, width * abs(ratio) / 2), height: 8)
                .offset(x: ratio >= 0 ? width * abs(ratio) / 4 : -width * abs(ratio) / 4)
            Rectangle().fill(palette.line).frame(width: 1, height: 11)
        }
        .frame(width: width, height: 11)
        .animation(.easeOut(duration: 0.3), value: ratio)
    }
}

// MARK: 自绘评估条（带缓动、刻度与数值气泡）

struct EvalGaugeBar: View {
    let pawns: Double
    let palette: Palette
    var height: CGFloat = 14

    private var whiteRatio: Double {
        let clamped = max(-6.0, min(6.0, pawns))
        return 0.5 + clamped / 12.0
    }

    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width
            ZStack(alignment: .leading) {
                RoundedRectangle(cornerRadius: height / 2, style: .continuous)
                    .fill(LinearGradient(colors: [Color(hex: 0x2a2f38), Color(hex: 0x12151a)],
                                         startPoint: .top, endPoint: .bottom))
                RoundedRectangle(cornerRadius: height / 2, style: .continuous)
                    .fill(LinearGradient(colors: [Color.white, Color(hex: 0xd8dee6)],
                                         startPoint: .top, endPoint: .bottom))
                    .frame(width: max(6, w * CGFloat(whiteRatio)))
                // 中线
                Rectangle()
                    .fill(palette.accent.opacity(0.9))
                    .frame(width: 1)
                    .offset(x: w / 2)
            }
            .overlay(RoundedRectangle(cornerRadius: height / 2, style: .continuous)
                .strokeBorder(Color.white.opacity(0.16), lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: height / 2, style: .continuous))
            .animation(.easeOut(duration: 0.4), value: whiteRatio)
        }
        .frame(height: height)
    }
}

// MARK: 自绘数值步进器（替代系统 Stepper）

struct MSNumberStepper: View {
    let label: String
    @Binding var value: Double
    let range: ClosedRange<Double>
    var step: Double = 1
    let palette: Palette
    var suffix: String = ""
    var decimals: Int = 0

    private func clamp(_ v: Double) -> Double { max(range.lowerBound, min(range.upperBound, v)) }

    private var shown: String {
        let v = decimals > 0
            ? String(format: "%.\(decimals)f", value)
            : String(Int(value.rounded()))
        return v + suffix
    }

    var body: some View {
        HStack(spacing: 8) {
            Text(label).font(ArtFont.text(12)).foregroundStyle(palette.text)
            Spacer(minLength: 6)
            HStack(spacing: 4) {
                key("minus") { withAnimation(.easeOut(duration: 0.12)) { value = clamp(value - step) } }
                Text(shown)
                    .font(ArtFont.numeric(12, .semibold))
                    .foregroundStyle(palette.text)
                    .frame(minWidth: 62)
                    .padding(.horizontal, 6).padding(.vertical, 4)
                    .background(palette.elev)
                    .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                key("plus") { withAnimation(.easeOut(duration: 0.12)) { value = clamp(value + step) } }
            }
        }
    }

    private func key(_ icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            IconGlyph(name: icon, size: 11, tint: palette.text)
                .frame(width: 24, height: 24)
                .background(palette.elev)
                .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .strokeBorder(palette.line, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }
}

// MARK: 自绘标签开关行（替代系统 Toggle 裸露）

struct MSLabeledSwitch: View {
    let label: String
    let isOn: Bool
    var icon: String? = nil
    let palette: Palette
    let onChange: (Bool) -> Void

    var body: some View {
        HStack(spacing: 8) {
            if let icon {
                IconGlyph(name: icon, size: 12, tint: isOn ? palette.blue : palette.dim)
            }
            Text(label).font(ArtFont.text(12)).foregroundStyle(palette.text)
            Spacer(minLength: 4)
            MSSwitch(isOn: isOn, palette: palette, onChange: onChange)
        }
    }
}


// MARK: AI 思考光晕（AI 思考中提示，替代系统 ProgressView）

struct ThinkingHalo: View {
    let palette: Palette
    @State private var phase: Double = 0

    var body: some View {
        ZStack {
            ForEach(0..<3, id: \.self) { i in
                Circle()
                    .stroke(palette.blue.opacity(0.55 - Double(i) * 0.14), lineWidth: 1.4)
                    .frame(width: 24 + CGFloat(i) * 13, height: 24 + CGFloat(i) * 13)
                    .scaleEffect(1 + 0.08 * sin(phase + Double(i) * 0.7))
                    .opacity(0.95 - 0.22 * Double(i))
            }
            Circle()
                .fill(palette.blue.opacity(0.9))
                .frame(width: 6, height: 6)
        }
        .frame(width: 58, height: 58)
        .allowsHitTesting(false)
        .onAppear {
            withAnimation(.easeInOut(duration: 1.3).repeatForever(autoreverses: true)) {
                phase = Double.pi
            }
        }
    }
}

// ---- TEMP PROBE ----
import SwiftUI
func probeLog(_ s: String) {
    FileHandle.standardError.write(("PROBE " + s + "\n").data(using: .utf8)!)
    let path = "/Users/ryanxie/Library/Application Support/com.tencent.mac.marvis/MarvisData/User/oAN1i2aeA8FxCKncKqCUkY0aqCSk/workspace/conv_9b1ba74ebf6c4f5cb91d48afc5a7f3f5/temp/probe.txt"
    let line = s + "\n"
    let url = URL(fileURLWithPath: path)
    if let h = try? FileHandle(forWritingTo: url) {
        h.seekToEndOfFile(); h.write(line.data(using: .utf8)!); try? h.close()
    } else {
        try? line.write(to: url, atomically: true, encoding: .utf8)
    }
}
