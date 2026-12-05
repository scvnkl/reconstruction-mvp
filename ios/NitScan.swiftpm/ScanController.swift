// Сканирование комнаты: RoomCaptureView от Apple ведёт съёмку и показывает подсказки,
// параллельно FrameRecorder берёт кадры для цвета. После «Готово» RoomPlan собирает комнату,
// а здесь она записывается в пакет .nitscan (zip): scan.json, frames/*.jpg, room.usdz, capturedroom.json.
import ARKit
import Foundation
import RoomPlan
import SwiftUI
import UIKit

struct ScanResult {
    let file: URL
    let bytes: Int
    let walls: Int
    let doors: Int
    let windows: Int
    let openings: Int
    let objects: Int
    let frames: Int
}

@MainActor
final class ScanController: NSObject, ObservableObject, RoomCaptureViewDelegate {
    enum Phase: Equatable {
        case idle
        case scanning
        case processing
        case done
        case failed(String)
    }

    @Published private(set) var phase: Phase = .idle
    @Published private(set) var frames = 0
    @Published private(set) var result: ScanResult?
    private(set) var captureView: RoomCaptureView?

    private var recorder: FrameRecorder?
    private var workDir: URL?
    private var grabTask: Task<Void, Never>?
    private var startedAt = Date()

    static var supported: Bool { RoomCaptureSession.isSupported }

    override init() {
        super.init()
    }

    // RoomCaptureViewDelegate требует NSCoding; контроллер никуда не сохраняется.
    nonisolated required init?(coder: NSCoder) {
        return nil
    }

    nonisolated func encode(with coder: NSCoder) {}

    func start() {
        guard Self.supported else {
            phase = .failed("На этом устройстве нет лидара: нужен iPad Pro или iPhone Pro.")
            return
        }
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("nitscan-\(UUID().uuidString)", isDirectory: true)
        do {
            try FileManager.default.createDirectory(
                at: dir.appendingPathComponent("frames", isDirectory: true),
                withIntermediateDirectories: true
            )
        } catch {
            phase = .failed("Не удалось создать папку для скана: \(error.localizedDescription)")
            return
        }
        let view = RoomCaptureView(frame: CGRect(x: 0, y: 0, width: 42, height: 42))
        view.delegate = self
        captureView = view
        workDir = dir
        recorder = FrameRecorder(dir: dir)
        frames = 0
        result = nil
        startedAt = Date()
        phase = .scanning
    }

    /// Запустить съёмку, когда RoomCaptureView уже на экране (ContentView зовёт из onAppear).
    func run() {
        guard phase == .scanning, grabTask == nil, let view = captureView else { return }
        UIApplication.shared.isIdleTimerDisabled = true
        view.captureSession.run(configuration: RoomCaptureSession.Configuration())
        grabTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 250_000_000)
                self?.grab()
            }
        }
    }

    /// «Готово»: съёмка останавливается, RoomPlan собирает комнату и вызывает captureView(didPresent:).
    func finish() {
        guard phase == .scanning, let view = captureView else { return }
        stopGrabbing()
        phase = .processing
        view.captureSession.stop()
    }

    func cancel() {
        stopGrabbing()
        captureView?.delegate = nil
        captureView?.captureSession.stop()
        captureView = nil
        removeWorkDir()
        phase = .idle
    }

    private func grab() {
        guard phase == .scanning,
              let view = captureView,
              let recorder,
              let frame = view.captureSession.arSession.currentFrame
        else { return }
        recorder.offer(frame)
        frames = recorder.saved
    }

    private func stopGrabbing() {
        grabTask?.cancel()
        grabTask = nil
        UIApplication.shared.isIdleTimerDisabled = false
    }

    private func removeWorkDir() {
        if let dir = workDir {
            try? FileManager.default.removeItem(at: dir)
        }
        workDir = nil
        recorder = nil
    }

    // MARK: RoomCaptureViewDelegate
    // RoomCaptureView зовёт делегата на главном потоке; nonisolated + assumeIsolated подходят
    // и к SDK, где протокол помечен @MainActor, и к SDK, где не помечен.

    nonisolated func captureView(shouldPresent roomDataForProcessing: CapturedRoomData, error: Error?) -> Bool {
        MainActor.assumeIsolated { phase == .processing }
    }

    nonisolated func captureView(didPresent processedResult: CapturedRoom, error: Error?) {
        let message = error?.localizedDescription
        MainActor.assumeIsolated {
            guard phase == .processing else { return }
            if let message {
                phase = .failed("RoomPlan не собрал комнату: \(message)")
                removeWorkDir()
                return
            }
            save(processedResult)
        }
    }

    // MARK: Пакет .nitscan

    private func save(_ room: CapturedRoom) {
        guard let dir = workDir, let recorder else { return }
        let shots = recorder.finish()
        let device = UIDevice.current
        let file = ScanFile(
            app: "Нить.Скан 1.0",
            device: device.model,
            system: "\(device.systemName) \(device.systemVersion)",
            capturedAt: ISO8601DateFormatter().string(from: startedAt),
            walls: room.walls.map { SurfaceRecord($0) },
            doors: room.doors.map { SurfaceRecord($0) },
            windows: room.windows.map { SurfaceRecord($0) },
            openings: room.openings.map { SurfaceRecord($0) },
            floors: room.floors.map { SurfaceRecord($0) },
            objects: room.objects.map { ObjectRecord($0) },
            frames: shots
        )
        do {
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            try encoder.encode(file).write(to: dir.appendingPathComponent("scan.json"))
            // Необязательные приложения к скану: модель USDZ и полный CapturedRoom.
            // Сервер их хранит рядом с делом, чтобы потом пересобрать комнату новой версией импорта.
            try? room.export(to: dir.appendingPathComponent("room.usdz"), exportOptions: .parametric)
            let raw = JSONEncoder()
            raw.nonConformingFloatEncodingStrategy = .convertToString(
                positiveInfinity: "inf", negativeInfinity: "-inf", nan: "nan"
            )
            if let data = try? raw.encode(room) {
                try? data.write(to: dir.appendingPathComponent("capturedroom.json"))
            }
            let out = try Packer.packageURL(for: startedAt)
            try Packer.zip(dir, to: out)
            let bytes = (try? out.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            result = ScanResult(
                file: out,
                bytes: bytes,
                walls: room.walls.count,
                doors: room.doors.count,
                windows: room.windows.count,
                openings: room.openings.count,
                objects: room.objects.count,
                frames: shots.count
            )
            phase = .done
        } catch {
            phase = .failed("Скан не сохранён: \(error.localizedDescription)")
        }
        captureView = nil
        removeWorkDir()
    }
}

/// Zip без сторонних библиотек: NSFileCoordinator с .forUploading отдаёт папку архивом.
enum Packer {
    static func packageURL(for date: Date) throws -> URL {
        let docs = try FileManager.default.url(
            for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true
        )
        let stamp = DateFormatter()
        stamp.locale = Locale(identifier: "en_US_POSIX")
        stamp.dateFormat = "yyyy-MM-dd-HHmm"
        return docs.appendingPathComponent("nitscan-\(stamp.string(from: date)).nitscan")
    }

    static func zip(_ dir: URL, to out: URL) throws {
        try? FileManager.default.removeItem(at: out)
        var coordinatorError: NSError?
        var copyError: Error?
        NSFileCoordinator().coordinate(readingItemAt: dir, options: [.forUploading], error: &coordinatorError) { zipped in
            do {
                try FileManager.default.copyItem(at: zipped, to: out)
            } catch {
                copyError = error
            }
        }
        if let coordinatorError { throw coordinatorError }
        if let copyError { throw copyError }
    }
}
