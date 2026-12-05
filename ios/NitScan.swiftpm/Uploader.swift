// Отправка пакета прямо на сервер «Нити» в той же сети Wi-Fi: POST /api/cases/import-scan?title=…
// Тело — файл .nitscan целиком. Сервер строит комнату сам и отвечает номером нового дела.
import Foundation

struct UploadError: LocalizedError {
    let message: String

    init(_ message: String) {
        self.message = message
    }

    var errorDescription: String? { message }
}

enum Uploader {
    private struct Created: Decodable {
        struct Summary: Decodable {
            let id: String
            let title: String
        }

        let created: Summary

        enum CodingKeys: String, CodingKey {
            case created = "case"
        }
    }

    private struct Problem: Decodable {
        let detail: String?
    }

    // Только ASCII без &, =, + и пробела: остальное в названии дела кодируется %XX.
    private static let plain = CharacterSet(
        charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~"
    )

    /// Возвращает номер созданного дела, например own-1a2b3c4d.
    static func send(_ file: URL, title: String, server: String) async throws -> String {
        let base = server
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { throw UploadError("Введите название дела.") }
        guard let query = name.addingPercentEncoding(withAllowedCharacters: plain),
              let url = URL(string: "\(base)/api/cases/import-scan?title=\(query)"),
              url.scheme == "http" || url.scheme == "https",
              url.host != nil
        else { throw UploadError("Адрес сервера должен быть вида http://192.168.1.10:8000") }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 300
        request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        let (data, response) = try await URLSession.shared.upload(for: request, fromFile: file)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        if code == 201, let answer = try? JSONDecoder().decode(Created.self, from: data) {
            return answer.created.id
        }
        if let detail = (try? JSONDecoder().decode(Problem.self, from: data))?.detail {
            throw UploadError("Сервер не принял скан: \(detail)")
        }
        throw UploadError("Сервер ответил кодом \(code).")
    }
}
