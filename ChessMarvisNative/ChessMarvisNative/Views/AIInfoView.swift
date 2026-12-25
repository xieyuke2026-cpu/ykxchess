import SwiftUI

/// AI 算法说明页：内容抽取自原 chess-marvis.html 的 AI 介绍区块（打包为 Markdown 资源）。
struct AIInfoView: View {
    let palette: Palette
    let back: () -> Void

    @State private var text: String = ""

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("AI 算法说明").font(ArtFont.text(18, .bold)).foregroundStyle(palette.text)
                Spacer()
                Button(action: back) {
                    Text("返回主界面")
                        .font(ArtFont.text(12, .medium))
                        .foregroundStyle(palette.text)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .background(palette.elev)
                .clipShape(Capsule())
            }
            .padding(16)
            .background(palette.panel)

            Divider().overlay(palette.line)

            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(Array(parse(text).enumerated()), id: \.offset) { _, block in
                        block.view(palette: palette)
                    }
                }
                .padding(20)
                .frame(maxWidth: 900, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
        }
        .onAppear { load() }
    }

    private func load() {
        guard text.isEmpty else { return }
        if let url = Bundle.main.url(forResource: "AIInfo", withExtension: "md"),
           let s = try? String(contentsOf: url, encoding: .utf8) {
            text = s
        } else {
            text = "## AI 算法说明\n\n资源文件缺失。"
        }
    }

    private enum Block {
        case h2(String)
        case h3(String)
        case bullet(String)
        case paragraph(String)

        @ViewBuilder
        func view(palette: Palette) -> some View {
            switch self {
            case .h2(let s):
                Text(s)
                    .font(ArtFont.text(19, .bold))
                    .foregroundStyle(palette.text)
                    .padding(.top, 10)
            case .h3(let s):
                Text(s)
                    .font(ArtFont.text(14, .semibold))
                    .foregroundStyle(palette.blue)
                    .padding(.top, 4)
            case .bullet(let s):
                HStack(alignment: .top, spacing: 8) {
                    Text("•").foregroundStyle(palette.dim)
                    Text(s).font(ArtFont.text(12)).foregroundStyle(palette.text)
                        .fixedSize(horizontal: false, vertical: true)
                }
            case .paragraph(let s):
                Text(s).font(ArtFont.text(12)).foregroundStyle(palette.dim)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func parse(_ md: String) -> [Block] {
        var out: [Block] = []
        for raw in md.split(separator: "\n", omittingEmptySubsequences: true) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { continue }
            if line.hasPrefix("### ") { out.append(.h3(String(line.dropFirst(4)))) }
            else if line.hasPrefix("## ") { out.append(.h2(String(line.dropFirst(3)))) }
            else if line.hasPrefix("- ") { out.append(.bullet(String(line.dropFirst(2)))) }
            else { out.append(.paragraph(line)) }
        }
        return out
    }
}
