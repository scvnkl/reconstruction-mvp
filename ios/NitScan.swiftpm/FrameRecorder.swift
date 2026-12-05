// Кадры камеры для цвета мебели. RoomPlan цветов не отдаёт: сервер проецирует грани мебели в эти кадры
// и берёт медиану пикселей (backend/scan/colors.py).
// Кадр берётся не чаще раза в 0,7 с и только если iPad сдвинулся на 25 см или повернулся на 12°,
// чтобы мебель попала в кадры с разных сторон. JPEG — в половину размера сенсора, в его ориентации:
// intrinsics и положение камеры ARKit относятся именно к ней.
import ARKit
import CoreImage
import Foundation
import ImageIO

/// Пользоваться с главного потока: offer() из таймера сканирования, finish() — после скана.
final class FrameRecorder {
    static let maxFrames = 48
    static let minInterval: TimeInterval = 0.7
    static let minShiftMeters: Float = 0.25
    static let maxTurnCos: Float = 0.978  // cos 12°

    private let dir: URL
    private let queue = DispatchQueue(label: "ru.volgatech.nit.scan.frames")
    private let context = CIContext(options: nil)
    private var records: [FrameRecord] = []  // меняется только в queue
    private var busy = false
    private var taken = 0
    private var lastTime: TimeInterval = 0
    private var lastPose: simd_float4x4?
    private var firstTime: TimeInterval?
    /// Сколько кадров записано на диск.
    private(set) var saved = 0

    init(dir: URL) {
        self.dir = dir
    }

    /// Предложить текущий кадр ARKit. Возвращает true, если кадр взят в работу.
    @discardableResult
    func offer(_ frame: ARFrame) -> Bool {
        guard taken < Self.maxFrames, !busy else { return false }
        guard case .normal = frame.camera.trackingState else { return false }
        guard frame.timestamp - lastTime >= Self.minInterval else { return false }
        let pose = frame.camera.transform
        if let last = lastPose, !Self.moved(from: last, to: pose) { return false }
        lastTime = frame.timestamp
        lastPose = pose
        let start = firstTime ?? frame.timestamp
        firstTime = start
        taken += 1
        busy = true
        let name = String(format: "frames/%04d.jpg", taken)
        let size = frame.camera.imageResolution
        let record = FrameRecord(
            file: name,
            transform: Flat.m4(pose),
            intrinsics: Flat.m3(frame.camera.intrinsics),
            capturedSize: [Int(size.width), Int(size.height)],
            t: ((frame.timestamp - start) * 1000).rounded() / 1000
        )
        let image = CIImage(cvPixelBuffer: frame.capturedImage)
        let url = dir.appendingPathComponent(name)
        queue.async { [self] in
            let ok = write(image, to: url)
            if ok { records.append(record) }
            DispatchQueue.main.async { [self] in
                busy = false
                if ok { saved += 1 }
            }
        }
        return true
    }

    /// Дождаться записи последних кадров и вернуть их описание для scan.json.
    func finish() -> [FrameRecord] {
        queue.sync { records }
    }

    private func write(_ image: CIImage, to url: URL) -> Bool {
        let half = image.transformed(by: CGAffineTransform(scaleX: 0.5, y: 0.5))
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let data = context.jpegRepresentation(
                  of: half,
                  colorSpace: space,
                  options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.8]
              )
        else { return false }
        return (try? data.write(to: url)) != nil
    }

    private static func moved(from a: simd_float4x4, to b: simd_float4x4) -> Bool {
        let pa = SIMD3<Float>(a.columns.3.x, a.columns.3.y, a.columns.3.z)
        let pb = SIMD3<Float>(b.columns.3.x, b.columns.3.y, b.columns.3.z)
        if simd_distance(pa, pb) >= minShiftMeters { return true }
        // камера ARKit смотрит вдоль −z
        let fa = simd_normalize(SIMD3<Float>(-a.columns.2.x, -a.columns.2.y, -a.columns.2.z))
        let fb = simd_normalize(SIMD3<Float>(-b.columns.2.x, -b.columns.2.y, -b.columns.2.z))
        return simd_dot(fa, fb) < maxTurnCos
    }
}
