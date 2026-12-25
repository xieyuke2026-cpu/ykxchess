import SwiftUI

/// 原生棋盘：材质贴图底纹 + 内阴影/高光 + 坐标 + 高亮 + 热力图 + 拖拽/点击双通道走子
/// 动效：落子滑动幽灵 + 落点涟漪 + 落子缩放 + 将军红脉冲（受「减弱动态/动效开关」控制）
struct BoardView: View {
    let board: Board
    let theme: BoardTheme
    let flipped: Bool
    let selected: Int?
    let legalTargets: Set<Int>
    let lastMove: Move?
    let heat: [Double]?
    let showHeat: Bool
    let dragEnabled: Bool
    let interactive: Bool
    var pieceSet: String = "chessnut"
    var animated: Bool = true
    let onTap: (Int) -> Void
    let onDragMove: (Int, Int) -> Void

    @State private var dragStart: Int? = nil
    @State private var dragLocation: CGPoint? = nil

    // 动效状态
    @State private var slideFrom: Int? = nil
    @State private var slideTo: Int? = nil
    @State private var slideProgress: CGFloat = 1
    @State private var slideCode: Int = 0
    @State private var rippleSquare: Int? = nil
    @State private var rippleProgress: CGFloat = 0
    @State private var landSquare: Int? = nil
    @State private var checkPulse = false

    private var hasTexture: Bool {
        guard let t = theme.texture else { return false }
        return ArtTexture.exists(t)
    }

    private var moveKey: String {
        guard let m = lastMove else { return "-" }
        return "\(m.from)-\(m.to)"
    }

    private var checkSquare: Int? {
        board.inCheck(board.turn) ? board.kingSquare(board.turn) : nil
    }

    var body: some View {
        GeometryReader { geo in
            let side = min(geo.size.width, geo.size.height)
            let sq = side / 8
            ZStack(alignment: .topLeading) {
                boardBody(squareSize: sq)
                    .frame(width: side, height: side)
                    .shadow(color: .black.opacity(0.35), radius: 14, x: 0, y: 8)
                    .frame(width: geo.size.width, height: geo.size.height)
            }
            .frame(width: geo.size.width, height: geo.size.height)
            .contentShape(Rectangle())
            .gesture(dragGesture(squareSize: sq))
        }
        .aspectRatio(1, contentMode: .fit)
        .onAppear {
            guard animated else { return }
            withAnimation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true)) {
                checkPulse = true
            }
        }
        .onChange(of: moveKey) { _, _ in playMoveAnimation() }
    }

    // MARK: - 棋盘主体

    private func boardBody(squareSize: CGFloat) -> some View {
        let side = squareSize * 8
        return ZStack(alignment: .topLeading) {
            // 1) 材质底纹（ambientCG CC0）——等比平铺，避免方图被某一边拉伸
            if let tex = theme.texture, hasTexture {
                Rectangle()
                    .fill(ImagePaint(image: Image(tex), scale: 5))
                    .frame(width: side, height: side)
                    .clipped()
                    .saturation(1.04)
                    .allowsHitTesting(false)
            }

            // 2) 双色格（叠在材质上做乘法着色，保留木纹/石纹细节）
            ForEach(0..<64, id: \.self) { display in
                let sqIndex = squareAt(display: display)
                let row = display / 8
                let col = display % 8
                let isLight = (row + col) % 2 == 0
                Rectangle()
                    .fill(isLight ? theme.light : theme.dark)
                    .opacity(hasTexture ? (isLight ? 0.42 : 0.70) : 1.0)
                    .blendMode(hasTexture ? .multiply : .normal)
                    .frame(width: squareSize, height: squareSize)
                    .overlay(heatOverlay(sqIndex))
                    .overlay(lastMoveOverlay(sqIndex))
                    .overlay(selectedOverlay(sqIndex))
                    .overlay(checkOverlay(sqIndex))
                    .overlay(targetOverlay(sqIndex))
                    .overlay(coordinateLabels(row: row, col: col, sqIndex: sqIndex))
                    .position(x: CGFloat(col) * squareSize + squareSize / 2,
                              y: CGFloat(row) * squareSize + squareSize / 2)
                    .onTapGesture { if interactive { onTap(sqIndex) } }
            }

            // 3) 棋子
            ForEach(0..<64, id: \.self) { display in
                let sqIndex = squareAt(display: display)
                if board.squares[sqIndex] != 0, dragStart != sqIndex {
                    let row = display / 8
                    let col = display % 8
                    let hidden = (slideTo == sqIndex && slideProgress < 1)
                    PieceArt(set: pieceSet, piece: board.squares[sqIndex])
                        .opacity(hidden ? 0 : 1)
                        .scaleEffect(landSquare == sqIndex ? 1.10 : 1.0)
                        .frame(width: squareSize, height: squareSize)
                        .position(x: CGFloat(col) * squareSize + squareSize / 2,
                                  y: CGFloat(row) * squareSize + squareSize / 2)
                }
            }

            // 4) 落点涟漪
            if let rSq = rippleSquare, let pos = center(for: rSq, squareSize: squareSize) {
                ZStack {
                    Circle()
                        .stroke(Color.white.opacity(0.85), lineWidth: 2)
                        .frame(width: squareSize * (0.35 + rippleProgress * 0.9),
                               height: squareSize * (0.35 + rippleProgress * 0.9))
                    Circle()
                        .fill(Color.white.opacity(0.28))
                        .frame(width: squareSize * (0.2 + rippleProgress * 0.5),
                               height: squareSize * (0.2 + rippleProgress * 0.5))
                }
                .opacity(Double(1 - rippleProgress))
                .position(pos)
                .allowsHitTesting(false)
            }

            // 5) 落子滑动幽灵
            if let from = slideFrom, let to = slideTo, slideProgress < 1,
               let p0 = center(for: from, squareSize: squareSize),
               let p1 = center(for: to, squareSize: squareSize) {
                PieceArt(set: pieceSet, piece: slideCode)
                    .frame(width: squareSize, height: squareSize)
                    .scaleEffect(1.14)
                    .shadow(color: .black.opacity(0.45), radius: 6, x: 0, y: 3)
                    .position(x: p0.x + (p1.x - p0.x) * slideProgress,
                              y: p0.y + (p1.y - p0.y) * slideProgress)
                    .allowsHitTesting(false)
            }

            // 6) 拖拽幽灵子
            if let start = dragStart, board.squares[start] != 0 {
                PieceArt(set: pieceSet, piece: board.squares[start])
                    .frame(width: squareSize, height: squareSize)
                    .scaleEffect(1.14)
                    .shadow(color: .black.opacity(0.45), radius: 6, x: 0, y: 3)
                    .position(dragLocation ?? .zero)
                    .allowsHitTesting(false)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(
            // 内阴影 + 顶部高光，制造厚度感
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .strokeBorder(
                    LinearGradient(colors: [Color.black.opacity(0.45), Color.clear,
                                            Color.white.opacity(0.22)],
                                   startPoint: .top, endPoint: .bottom),
                    lineWidth: 2)
        )
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(Color.black.opacity(0.35), lineWidth: 1))
    }

    private func center(for square: Int, squareSize: CGFloat) -> CGPoint? {
        for display in 0..<64 where squareAt(display: display) == square {
            let row = display / 8
            let col = display % 8
            return CGPoint(x: CGFloat(col) * squareSize + squareSize / 2,
                           y: CGFloat(row) * squareSize + squareSize / 2)
        }
        return nil
    }

    // MARK: - 落子动效

    private func playMoveAnimation() {
        guard animated, let m = lastMove else { return }

        // 涟漪 + 落子缩放
        rippleSquare = m.to
        rippleProgress = 0
        landSquare = m.to

        if settingsReduceMotion {
            rippleProgress = 1
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                rippleSquare = nil
                landSquare = nil
            }
            return
        }

        withAnimation(.easeOut(duration: 0.5)) { rippleProgress = 1 }
        withAnimation(.spring(response: 0.3, dampingFraction: 0.5)) { landSquare = nil }

        // 滑动幽灵：从起点滑到落点
        if board.squares[m.to] != 0 {
            slideCode = board.squares[m.to]
            slideFrom = m.from
            slideTo = m.to
            slideProgress = 0
            withAnimation(.easeOut(duration: 0.20)) { slideProgress = 1 }
        }

        DispatchQueue.main.asyncAfter(deadline: .now() + 0.56) {
            rippleSquare = nil
            slideFrom = nil
            slideTo = nil
            slideProgress = 1
        }
    }

    private var settingsReduceMotion: Bool {
        !Store.shared.settings.animationsEnabled
    }

    // MARK: - 覆盖层

    @ViewBuilder
    private func heatOverlay(_ sqIndex: Int) -> some View {
        if showHeat, let heat, sqIndex < heat.count {
            let v = heat[sqIndex]
            if abs(v) > 0.02 {
                Rectangle()
                    .fill(v > 0 ? Color.green.opacity(min(0.5, abs(v) * 0.5)) : Color.red.opacity(min(0.5, abs(v) * 0.5)))
                    .allowsHitTesting(false)
            }
        }
    }

    @ViewBuilder
    private func lastMoveOverlay(_ sqIndex: Int) -> some View {
        if let m = lastMove, m.from == sqIndex || m.to == sqIndex {
            Rectangle()
                .fill(LinearGradient(colors: [Color.yellow.opacity(0.42), Color.yellow.opacity(0.24)],
                                     startPoint: .top, endPoint: .bottom))
                .allowsHitTesting(false)
        }
    }

    @ViewBuilder
    private func selectedOverlay(_ sqIndex: Int) -> some View {
        if selected == sqIndex {
            Rectangle()
                .fill(Color.blue.opacity(0.40))
                .overlay(Rectangle().strokeBorder(Color.white.opacity(0.6), lineWidth: 2))
                .allowsHitTesting(false)
        }
    }

    @ViewBuilder
    private func checkOverlay(_ sqIndex: Int) -> some View {
        if checkSquare == sqIndex {
            Circle()
                .fill(RadialGradient(colors: [Color.red.opacity(0.9), Color.red.opacity(0.0)],
                                     center: .center, startRadius: 1, endRadius: 42))
                .padding(2)
                .opacity(animated ? (checkPulse ? 1.0 : 0.5) : 0.85)
                .allowsHitTesting(false)
        }
    }

    @ViewBuilder
    private func targetOverlay(_ sqIndex: Int) -> some View {
        if legalTargets.contains(sqIndex) {
            if board.squares[sqIndex] != 0 {
                Circle().stroke(Color.black.opacity(0.45), lineWidth: 3).padding(3).allowsHitTesting(false)
            } else {
                Circle().fill(Color.black.opacity(0.28)).frame(width: 14, height: 14).allowsHitTesting(false)
            }
        }
        if let from = dragStart, legalTargets.contains(sqIndex), sqIndex != from {
            Rectangle().stroke(Color.white.opacity(0.7), lineWidth: 2).allowsHitTesting(false)
        }
    }

    @ViewBuilder
    private func coordinateLabels(row: Int, col: Int, sqIndex: Int) -> some View {
        let name = Board.squareName(sqIndex).uppercased()
        let ink = (hasTexture ? Color.white : theme.dark).opacity(0.85)
        ZStack {
            if row == 7, name.count >= 1 {
                VStack {
                    Spacer(minLength: 0)
                    HStack {
                        Spacer(minLength: 0)
                        Text(String(name.prefix(1)))
                            .font(ArtFont.text(9, .bold))
                            .foregroundStyle(ink)
                            .lineLimit(1)
                            .fixedSize()
                            .padding(.trailing, 4)
                            .padding(.bottom, 3)
                    }
                }
            }
            if col == 0, name.count >= 2 {
                VStack {
                    HStack {
                        Text(String(name.suffix(1)))
                            .font(ArtFont.text(9, .bold))
                            .foregroundStyle(ink)
                            .lineLimit(1)
                            .fixedSize()
                            .padding(.leading, 4)
                            .padding(.top, 3)
                        Spacer(minLength: 0)
                    }
                    Spacer(minLength: 0)
                }
            }
        }
        .allowsHitTesting(false)
    }

    // MARK: - 手势

    private func dragGesture(squareSize: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .local)
            .onChanged { value in
                guard interactive else { return }
                if dragStart == nil {
                    dragStart = displaySquare(at: value.startLocation, squareSize: squareSize)
                }
                if dragEnabled, let start = dragStart, board.squares[start] != 0,
                   hypot(value.translation.width, value.translation.height) > 8 {
                    dragLocation = value.location
                }
            }
            .onEnded { value in
                defer { dragStart = nil; dragLocation = nil }
                guard interactive else { return }
                let dist = hypot(value.translation.width, value.translation.height)
                guard let start = dragStart else { return }
                if dist < 8 || !dragEnabled {
                    onTap(start)
                } else if let end = displaySquare(at: value.location, squareSize: squareSize), end != start {
                    onDragMove(start, end)
                }
            }
    }

    private func displaySquare(at point: CGPoint, squareSize: CGFloat) -> Int? {
        let col = Int(floor(point.x / squareSize))
        let row = Int(floor(point.y / squareSize))
        guard (0..<8).contains(col), (0..<8).contains(row) else { return nil }
        return squareAt(display: row * 8 + col)
    }

    /// 屏幕显示序号 → 棋盘方格索引（考虑翻转）
    private func squareAt(display: Int) -> Int {
        let row = display / 8
        let col = display % 8
        if flipped {
            return row * 8 + (7 - col)
        }
        return (7 - row) * 8 + col
    }
}

/// 棋子字形（Noto Sans Symbols 2 兜底 / 素材缺失时的回退渲染）
struct PieceGlyph: View {
    let code: Int

    var body: some View {
        GeometryReader { geo in
            let s = min(geo.size.width, geo.size.height)
            Text(String(Board.char(for: code)))
                .font(ArtFont.symbols(s * 0.72))
                .foregroundStyle(Board.color(of: code) == 0 ? Color.white : Color(hex: 0x1b1b1b))
                .shadow(color: Board.color(of: code) == 0 ? .black.opacity(0.35) : .black.opacity(0.25),
                        radius: 1, x: 0, y: 1)
                .frame(width: geo.size.width, height: geo.size.height)
        }
    }
}
