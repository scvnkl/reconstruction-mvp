// Формат nitscan v1 — то, что читает сервер «Нити» (backend/scan/package.py, docs/scan-import.md).
// Матрицы — simd_float4x4 по столбцам (16 чисел), метры, ось Y вверх — как их отдают ARKit и RoomPlan.
// Сервер сам поворачивает комнату, ищет пол и стены; здесь ничего не пересчитывается, только записывается.
import Foundation
import RoomPlan
import simd

struct ScanFile: Encodable {
    let format = "nitscan"
    let version = 1
    var app: String
    var device: String
    var system: String
    var capturedAt: String
    var walls: [SurfaceRecord]
    var doors: [SurfaceRecord]
    var windows: [SurfaceRecord]
    var openings: [SurfaceRecord]
    var floors: [SurfaceRecord]
    var objects: [ObjectRecord]
    var frames: [FrameRecord]
}

/// Стена, дверь, окно, проём или пол.
struct SurfaceRecord: Encodable {
    var id: String
    var transform: [Float]
    var dimensions: [Float]
    var confidence: String
    var parent: String?
    var isOpen: Bool?
    var polygon: [[Float]]
}

/// Предмет обстановки: стол, шкаф, диван…
struct ObjectRecord: Encodable {
    var id: String
    var category: String
    var transform: [Float]
    var dimensions: [Float]
    var confidence: String
    var parent: String?
}

/// Кадр камеры для цвета мебели: файл JPEG и положение камеры в момент съёмки.
struct FrameRecord: Encodable {
    var file: String
    var transform: [Float]
    var intrinsics: [Float]
    var capturedSize: [Int]
    var t: Double
}

/// Матрицы и векторы simd → числа JSON. Бесконечности и NaN JSON не принимает: вместо них 0.
enum Flat {
    static func finite(_ v: Float) -> Float { v.isFinite ? v : 0 }

    static func m4(_ m: simd_float4x4) -> [Float] {
        [m.columns.0, m.columns.1, m.columns.2, m.columns.3].flatMap { [$0.x, $0.y, $0.z, $0.w] }.map(finite)
    }

    static func m3(_ m: simd_float3x3) -> [Float] {
        [m.columns.0, m.columns.1, m.columns.2].flatMap { [$0.x, $0.y, $0.z] }.map(finite)
    }

    static func v3(_ v: simd_float3) -> [Float] { [v.x, v.y, v.z].map(finite) }
}

extension CapturedRoom.Confidence {
    var word: String {
        switch self {
        case .high: return "high"
        case .medium: return "medium"
        case .low: return "low"
        @unknown default: return "medium"
        }
    }
}

extension SurfaceRecord {
    init(_ s: CapturedRoom.Surface) {
        var open: Bool? = nil
        if case .door(let isOpen) = s.category {
            open = isOpen
        }
        self.init(
            id: s.identifier.uuidString,
            transform: Flat.m4(s.transform),
            dimensions: Flat.v3(s.dimensions),
            confidence: s.confidence.word,
            parent: s.parentIdentifier?.uuidString,
            isOpen: open,
            polygon: s.polygonCorners.map { Flat.v3($0) }
        )
    }
}

extension ObjectRecord {
    init(_ o: CapturedRoom.Object) {
        self.init(
            id: o.identifier.uuidString,
            category: Self.name(of: o.category),
            transform: Flat.m4(o.transform),
            dimensions: Flat.v3(o.dimensions),
            confidence: o.confidence.word,
            parent: o.parentIdentifier?.uuidString
        )
    }

    /// Название категории так, как его ждёт сервер (backend/scan/categories.py).
    static func name(of c: CapturedRoom.Object.Category) -> String {
        switch c {
        case .bathtub: return "bathtub"
        case .bed: return "bed"
        case .chair: return "chair"
        case .dishwasher: return "dishwasher"
        case .fireplace: return "fireplace"
        case .oven: return "oven"
        case .refrigerator: return "refrigerator"
        case .sink: return "sink"
        case .sofa: return "sofa"
        case .stairs: return "stairs"
        case .storage: return "storage"
        case .stove: return "stove"
        case .table: return "table"
        case .television: return "television"
        case .toilet: return "toilet"
        case .washerDryer: return "washerDryer"
        @unknown default: return String(String(describing: c).prefix(40))
        }
    }
}
