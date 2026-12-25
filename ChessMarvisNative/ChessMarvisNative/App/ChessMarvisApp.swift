import SwiftUI

@main
struct ChessMarvisApp: App {
    @StateObject private var store = Store.shared
    @StateObject private var session = GameSession()

    init() {
        // 注册随包分发的 OFL 字体（Manrope / Outfit / Noto Sans Symbols 2）
        ArtFont.register()
        SoundEngine.shared.enabled = Store.shared.settings.sound
    }

    var body: some Scene {
        WindowGroup("Chess Marvis") {
            RootView()
                .environmentObject(store)
                .environmentObject(session)
                .preferredColorScheme(Store.shared.settings.darkMode ? .dark : .light)
        }
        #if os(macOS)
        .defaultSize(width: 1320, height: 900)
        .commands {
            CommandGroup(replacing: .newItem) {}
        }
        #endif
    }
}
