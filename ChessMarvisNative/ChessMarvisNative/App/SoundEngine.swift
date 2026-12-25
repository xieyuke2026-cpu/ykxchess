import Foundation
import AVFoundation

/// 原生音效引擎：用 AVAudioEngine + 程序化合成波形替代原 WebAudio 振荡器。
/// 走子 / 吃子 / 将军 / 结束 各一种音色，可在设置中开关。
enum SoundKind {
    case move
    case capture
    case check
    case gameEnd
}

final class SoundEngine {
    static let shared = SoundEngine()

    var enabled = true

    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let format: AVAudioFormat
    private var ready = false
    private var cache: [String: AVAudioPCMBuffer] = [:]

    private init() {
        format = AVAudioFormat(standardFormatWithSampleRate: 44_100, channels: 1)
            ?? AVAudioFormat(standardFormatWithSampleRate: 22_050, channels: 1)!
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: format)
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setCategory(.ambient, mode: .default)
        try? AVAudioSession.sharedInstance().setActive(true)
        #endif
        engine.prepare()
        do {
            try engine.start()
            player.play()
            ready = true
        } catch {
            ready = false
        }
    }

    func play(_ kind: SoundKind) {
        guard enabled, ready else { return }
        let key = "\(kind)"
        let buffer: AVAudioPCMBuffer
        if let cached = cache[key] {
            buffer = cached
        } else {
            buffer = makeBuffer(kind)
            cache[key] = buffer
        }
        player.scheduleBuffer(buffer, at: nil, options: [], completionHandler: nil)
        if !player.isPlaying { player.play() }
    }

    // MARK: - 波形合成

    private func makeBuffer(_ kind: SoundKind) -> AVAudioPCMBuffer {
        let sr = format.sampleRate
        let duration: Double
        switch kind {
        case .move: duration = 0.09
        case .capture: duration = 0.16
        case .check: duration = 0.30
        case .gameEnd: duration = 0.62
        }
        let frames = AVAudioFrameCount(sr * duration)
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames)!
        buffer.frameLength = frames
        guard let ch = buffer.floatChannelData?[0] else { return buffer }

        var seed: UInt64 = 88172645463325252
        func noise() -> Double {
            seed ^= seed << 13
            seed ^= seed >> 7
            seed ^= seed << 17
            return Double(Int64(bitPattern: seed)) / Double(Int64.max)
        }

        for i in 0..<Int(frames) {
            let t = Double(i) / sr
            var sample = 0.0
            switch kind {
            case .move:
                // 木质敲击：短促低频 + 快速噪声衰减
                let env = exp(-t * 42)
                sample = sin(2 * .pi * 620 * t) * 0.55 * env + noise() * 0.18 * exp(-t * 130)
            case .capture:
                let env = exp(-t * 26)
                sample = (sin(2 * .pi * 240 * t) * 0.5 + noise() * 0.45) * env
            case .check:
                // 双音警报
                let f = t < 0.14 ? 880.0 : 1320.0
                let env = t < 0.14 ? exp(-t * 16) : exp(-(t - 0.14) * 12)
                sample = sin(2 * .pi * f * t) * 0.42 * env
            case .gameEnd:
                // 下行/上行琶音
                let notes: [Double] = t < 0.16 ? [523.25] : (t < 0.32 ? [659.25] : (t < 0.48 ? [783.99] : [1046.5]))
                let base = Double(Int(t / 0.16)) * 0.16
                let env = exp(-(t - base) * 7) * 0.7
                sample = notes.map { sin(2 * .pi * $0 * t) }.reduce(0, +) * 0.3 * env
            }
            ch[i] = Float(max(-1, min(1, sample)))
        }
        return buffer
    }
}
