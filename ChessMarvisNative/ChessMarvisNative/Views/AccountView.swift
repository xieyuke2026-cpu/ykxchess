import SwiftUI

struct AccountView: View {
    let palette: Palette
    let back: () -> Void
    @EnvironmentObject var store: Store

    @State private var mode: Int = 0        // 0 登录, 1 注册
    @State private var username = ""
    @State private var password = ""
    @State private var confirm = ""
    @State private var message: String? = nil
    @State private var isError = false
    @State private var exportDoc: TextFileDocument? = nil
    @State private var exporting = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text("账号").font(ArtFont.text(22, .bold)).foregroundStyle(palette.text)
                    Spacer()
                    Button(action: back) {
                        Text("返回主界面")
                            .font(ArtFont.text(12))
                            .foregroundStyle(palette.text)
                            .padding(.horizontal, 12).padding(.vertical, 6)
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .background(palette.elev)
                    .clipShape(Capsule())
                }

                if let user = store.currentUser {
                    profile(user)
                    historyPanel(user)
                } else {
                    Panel(title: mode == 0 ? "登录" : "注册", palette: palette) {
                        Picker2(options: ["登录", "注册"], selection: mode, palette: palette) { mode = $0 }
                        field("用户名", text: $username, secure: false)
                        field("密码", text: $password, secure: true)
                        if mode == 1 { field("确认密码", text: $confirm, secure: true) }
                        if let message {
                            Text(message).font(ArtFont.text(11)).foregroundStyle(isError ? palette.red : palette.green)
                        }
                        Button { submit() } label: {
                            Text(mode == 0 ? "登录" : "创建账号")
                                .font(ArtFont.text(13, .semibold))
                                .foregroundStyle(Color.white)
                                .padding(.vertical, 9)
                                .frame(maxWidth: .infinity)
                                // 命中区覆盖整条按钮，避免只有文字可点
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .background(palette.blue)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                        Text("账号系统为本地模拟实现，数据保存在本机 UserDefaults 目录，不联网、不上传。")
                            .font(ArtFont.text(10)).foregroundStyle(palette.dim)
                    }
                }
            }
            .padding(20)
            .frame(maxWidth: 760, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .fileExporter(isPresented: $exporting, document: exportDoc, contentType: .json, defaultFilename: "chessmarvis-account") { _ in }
    }

    @ViewBuilder
    private func profile(_ user: UserRecord) -> some View {
        Panel(title: "个人资料", palette: palette) {
            HStack(spacing: 14) {
                ZStack {
                    Circle().fill(palette.blue.opacity(0.15)).frame(width: 56, height: 56)
                    Text(String(user.username.prefix(1)).uppercased())
                        .font(ArtFont.text(22, .bold)).foregroundStyle(palette.blue)
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text(user.username).font(ArtFont.text(16, .bold)).foregroundStyle(palette.text)
                    Text("注册于 \(user.createdAt)").font(ArtFont.text(11)).foregroundStyle(palette.dim)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 2) {
                    Text("ELO").font(ArtFont.text(10)).foregroundStyle(palette.dim)
                    Text("\(user.elo)").font(ArtFont.text(22, .bold)).foregroundStyle(palette.accent)
                }
            }
            HStack(spacing: 10) {
                stat("胜", "\(user.wins)", palette.green)
                stat("负", "\(user.losses)", palette.red)
                stat("和", "\(user.draws)", palette.yellow)
                stat("总场次", "\(user.wins + user.losses + user.draws)", palette.blue)
            }
            HStack(spacing: 10) {
                Button("退出登录") { store.logout(); message = nil }
                    .buttonStyle(.plain).font(ArtFont.text(12)).foregroundStyle(palette.red)
                Button("导出账号数据") {
                    exportDoc = TextFileDocument(text: store.exportGameLibJSON())
                    exporting = true
                }
                .buttonStyle(.plain).font(ArtFont.text(12)).foregroundStyle(palette.blue)
            }
        }
    }

    @ViewBuilder
    private func historyPanel(_ user: UserRecord) -> some View {
        Panel(title: "对战记录（最近 \(min(user.history.count, 20)) 条）", palette: palette) {
            if user.history.isEmpty {
                Text("暂无对战记录，去下一局吧。").font(ArtFont.text(12)).foregroundStyle(palette.dim)
            } else {
                ForEach(user.history.prefix(20)) { h in
                    HStack {
                        Text(h.result == "win" ? "胜" : (h.result == "loss" ? "负" : "和"))
                            .font(ArtFont.text(11, .bold))
                            .foregroundStyle(Color.white)
                            .frame(width: 22, height: 22)
                            .background(h.result == "win" ? palette.green : (h.result == "loss" ? palette.red : palette.yellow))
                            .clipShape(Circle())
                        VStack(alignment: .leading, spacing: 1) {
                            Text("vs \(h.opponent)").font(ArtFont.text(12)).foregroundStyle(palette.text)
                            Text(h.detail).font(ArtFont.text(10)).foregroundStyle(palette.dim)
                        }
                        Spacer()
                        Text(h.date).font(ArtFont.text(10)).foregroundStyle(palette.dim)
                    }
                    .padding(.vertical, 3)
                }
            }
        }
    }

    private func stat(_ label: String, _ value: String, _ color: Color) -> some View {
        VStack(spacing: 2) {
            Text(value).font(ArtFont.text(16, .bold)).foregroundStyle(color)
            Text(label).font(ArtFont.text(10)).foregroundStyle(palette.dim)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .background(palette.elev)
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    private func field(_ label: String, text: Binding<String>, secure: Bool) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(ArtFont.text(11)).foregroundStyle(palette.dim)
            Group {
                if secure { SecureField("", text: text) } else { TextField("", text: text) }
            }
            .textFieldStyle(.plain)
            .font(ArtFont.text(13))
            .foregroundStyle(palette.text)
            .padding(.horizontal, 10).padding(.vertical, 8)
            .background(palette.elev)
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.line, lineWidth: 1))
        }
    }

    private func submit() {
        message = nil
        do {
            if mode == 0 {
                let u = try store.login(username: username, password: password)
                message = "欢迎回来，\(u.username)"
                isError = false
            } else {
                guard password == confirm else {
                    message = "两次输入的密码不一致"
                    isError = true
                    return
                }
                let u = try store.register(username: username, password: password)
                message = "账号 \(u.username) 创建成功"
                isError = false
            }
            username = ""; password = ""; confirm = ""
        } catch {
            message = error.localizedDescription
            isError = true
        }
    }
}
