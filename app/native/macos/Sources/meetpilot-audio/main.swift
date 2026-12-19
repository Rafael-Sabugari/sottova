// meetpilot-audio — captura de áudio do MeetPilot no macOS.
//
// Áudio do sistema (o que os outros falam): ScreenCaptureKit, canal 0 ("Eles").
// Microfone (o que você fala): AVAudioEngine, canal 1 ("Você").
//
// Saída padrão, repetido: [canal: UInt8][tamanho: UInt32 LE][PCM Int16 LE mono 16 kHz, 20 ms].
// Diagnóstico vai para a saída de erro. Nada é gravado em disco.
//
// Opções: --sem-microfone, --sem-sistema

import AVFoundation
import CoreMedia
import Foundation
import ScreenCaptureKit

setvbuf(stderr, nil, _IONBF, 0)
signal(SIGPIPE, SIG_IGN)

func log(_ message: String) {
    FileHandle.standardError.write(("[meetpilot-audio] " + message + "\n").data(using: .utf8)!)
}

// MARK: - saída

let outputLock = NSLock()

func emit(channel: UInt8, _ pcm: Data) {
    var frame = Data([channel])
    var length = UInt32(pcm.count).littleEndian
    withUnsafeBytes(of: &length) { frame.append(contentsOf: $0) }
    frame.append(pcm)
    outputLock.lock()
    defer { outputLock.unlock() }
    do {
        try FileHandle.standardOutput.write(contentsOf: frame)
    } catch {
        // o app fechou o cano: não há para quem mandar
        exit(0)
    }
}

// MARK: - conversão para 16 kHz mono Int16

let targetFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true)!
let frameBytes = 640  // 20 ms

final class Converter {
    private let channel: UInt8
    private var converter: AVAudioConverter?
    private var inputFormat: AVAudioFormat?
    private var pending = Data()

    init(channel: UInt8) { self.channel = channel }

    func push(_ buffer: AVAudioPCMBuffer) {
        if inputFormat == nil || inputFormat! != buffer.format {
            inputFormat = buffer.format
            converter = AVAudioConverter(from: buffer.format, to: targetFormat)
            if converter == nil { log("conversor indisponível para \(buffer.format)") }
        }
        guard let converter else { return }
        let ratio = targetFormat.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 64
        guard let out = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: capacity) else { return }
        var supplied = false
        var error: NSError?
        let status = converter.convert(to: out, error: &error) { _, inputStatus in
            if supplied {
                inputStatus.pointee = .noDataNow
                return nil
            }
            supplied = true
            inputStatus.pointee = .haveData
            return buffer
        }
        guard status != .error, out.frameLength > 0, let samples = out.int16ChannelData else {
            if let error { log("erro de conversão: \(error)") }
            return
        }
        pending.append(Data(bytes: samples[0], count: Int(out.frameLength) * 2))
        while pending.count >= frameBytes {
            emit(channel: channel, Data(pending.prefix(frameBytes)))
            pending.removeFirst(frameBytes)
        }
    }
}

// MARK: - áudio do sistema (ScreenCaptureKit)

func pcmBuffer(from sampleBuffer: CMSampleBuffer) -> AVAudioPCMBuffer? {
    guard let description = sampleBuffer.formatDescription,
          var asbd = description.audioStreamBasicDescription,
          let format = AVAudioFormat(streamDescription: &asbd)
    else { return nil }
    let frames = AVAudioFrameCount(sampleBuffer.numSamples)
    guard frames > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { return nil }
    buffer.frameLength = frames
    let status = CMSampleBufferCopyPCMDataIntoAudioBufferList(
        sampleBuffer, at: 0, frameCount: Int32(frames), into: buffer.mutableAudioBufferList)
    return status == noErr ? buffer : nil
}

final class SystemAudio: NSObject, SCStreamOutput, SCStreamDelegate {
    private var stream: SCStream?
    private let converter = Converter(channel: 0)
    private let queue = DispatchQueue(label: "meetpilot.system-audio")

    func start() async throws {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = content.displays.first else {
            throw NSError(domain: "meetpilot", code: 1, userInfo: [NSLocalizedDescriptionKey: "nenhum monitor"])
        }
        let filter = SCContentFilter(display: display, excludingApplications: [], exceptingWindows: [])
        let config = SCStreamConfiguration()
        config.capturesAudio = true
        config.excludesCurrentProcessAudio = true
        config.sampleRate = 48_000
        config.channelCount = 1
        // só queremos o áudio: vídeo mínimo, 1 quadro por segundo
        config.width = 2
        config.height = 2
        config.minimumFrameInterval = CMTime(value: 1, timescale: 1)
        let stream = SCStream(filter: filter, configuration: config, delegate: self)
        try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: queue)
        try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        try await stream.startCapture()
        self.stream = stream
        log("áudio do sistema: ok")
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, sampleBuffer.isValid, let buffer = pcmBuffer(from: sampleBuffer) else { return }
        converter.push(buffer)
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        log("captura do sistema parou: \(error.localizedDescription)")
        exit(3)
    }
}

// MARK: - microfone (AVAudioEngine)

final class Microphone {
    private let engine = AVAudioEngine()
    private let converter = Converter(channel: 1)

    func start() throws {
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        let converter = self.converter
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            converter.push(buffer)
        }
        try engine.start()
        log("microfone: ok (\(Int(format.sampleRate)) Hz)")
    }
}

// MARK: - main

let arguments = Set(CommandLine.arguments)
let system = SystemAudio()
let microphone = Microphone()

Task {
    if !arguments.contains("--sem-sistema") {
        do {
            try await system.start()
        } catch {
            log("sem áudio do sistema (dê permissão de Gravação de Tela ao MeetPilot): \(error.localizedDescription)")
        }
    }
    if !arguments.contains("--sem-microfone") {
        if await AVCaptureDevice.requestAccess(for: .audio) {
            do { try microphone.start() } catch { log("sem microfone: \(error.localizedDescription)") }
        } else {
            log("sem permissão de microfone")
        }
    }
}

// Se o app principal morrer, o helper sai junto.
let parent = getppid()
Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
    if getppid() != parent { exit(0) }
}
RunLoop.main.run()
