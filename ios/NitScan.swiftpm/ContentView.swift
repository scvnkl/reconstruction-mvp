// Экран «Нить.Скан»: как снимать, кнопка скана, итог и отправка пакета в «Нить».
// Во время скана весь экран занимает RoomCaptureView: подсказки Apple («подойдите ближе», «медленнее») — его.
import RoomPlan
import SwiftUI

// @MainActor: ScanController живёт на главном потоке, и весь экран тоже.
@MainActor
struct ContentView: View {
    @StateObject private var scan = ScanController()
    @AppStorage("server") private var server = "http://192.168.1.10:8000"
    @State private var title = ""
    @State private var sending = false
    @State private var sent: String?

    var body: some View {
        switch scan.phase {
        case .scanning, .processing:
            capture
        default:
            NavigationStack {
                home.navigationTitle("Нить.Скан")
            }
        }
    }

    // MARK: Съёмка

    private var capture: some View {
        ZStack(alignment: .bottom) {
            if let view = scan.captureView {
                CaptureView(view: view)
                    .ignoresSafeArea()
                    .onAppear { scan.run() }
            }
            VStack(spacing: 12) {
                if scan.phase == .scanning {
                    Text("Кадров для цвета: \(scan.frames) из \(FrameRecorder.maxFrames)")
                        .font(.footnote)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(.ultraThinMaterial, in: Capsule())
                    HStack(spacing: 16) {
                        Button("Отменить", role: .cancel) { scan.cancel() }
                            .buttonStyle(.bordered)
                        Button("Готово") { scan.finish() }
                            .buttonStyle(.borderedProminent)
                    }
                    .controlSize(.large)
                } else {
                    ProgressView("Собираю комнату…")
                        .padding()
                        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
                }
            }
            .padding(.bottom, 32)
        }
    }

    // MARK: Главный экран

    private var home: some View {
        List {
            if case .failed(let message) = scan.phase {
                Section {
                    Label(message, systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.red)
                }
            }
            if scan.phase == .done, let r = scan.result {
                done(r)
            }
            Section {
                Button {
                    sent = nil
                    scan.start()
                } label: {
                    Label(scan.result == nil ? "Начать скан" : "Новый скан", systemImage: "camera.viewfinder")
                }
                .disabled(!ScanController.supported)
                if !ScanController.supported {
                    Text("На этом устройстве нет лидара. Нужен iPad Pro или iPhone Pro с iOS 17 и новее.")
                        .foregroundStyle(.secondary)
                }
            } header: {
                Text("Скан комнаты")
            } footer: {
                Text(Self.tips)
            }
        }
    }

    @ViewBuilder
    private func done(_ r: ScanResult) -> some View {
        Section("Скан готов") {
            LabeledContent("Стены", value: "\(r.walls)")
            LabeledContent("Двери и окна", value: "\(r.doors) и \(r.windows)")
            if r.openings > 0 {
                LabeledContent("Проёмы", value: "\(r.openings)")
            }
            LabeledContent("Предметы", value: "\(r.objects)")
            LabeledContent("Кадры для цвета", value: "\(r.frames)")
            LabeledContent("Файл", value: "\(r.file.lastPathComponent), \(Self.size(r.bytes))")
            ShareLink(item: r.file) {
                Label("Поделиться файлом…", systemImage: "square.and.arrow.up")
            }
        }
        Section {
            TextField("Название дела", text: $title)
            TextField("Адрес сервера", text: $server)
                .keyboardType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button {
                Task { await send(r.file) }
            } label: {
                if sending {
                    ProgressView()
                } else {
                    Text("Создать дело на сервере")
                }
            }
            .disabled(sending || title.trimmingCharacters(in: .whitespaces).isEmpty)
            if let sent {
                Text(sent).font(.footnote)
            }
        } header: {
            Text("Отправить в «Нить»")
        } footer: {
            Text("На компьютере в той же сети Wi-Fi: python -m backend --host 0.0.0.0. Или сохраните файл в «Файлы» и загрузите его в реестре «Нити»: «Новое дело из скана».")
        }
    }

    private func send(_ file: URL) async {
        sending = true
        defer { sending = false }
        do {
            let id = try await Uploader.send(file, title: title, server: server)
            sent = "Дело создано: \(id). В реестре «Нити» оно в разделе «Свои дела»."
        } catch {
            sent = "Не отправлено: \(error.localizedDescription)"
        }
    }

    private static let tips = """
    Как снимать: включите свет и откройте шторы. Медленно обойдите комнату вдоль стен, держа iPad перед собой \
    на уровне груди. Задержитесь у каждого предмета и у дверей, снимите мебель с разных сторон — так сервер \
    точнее определит её цвет. Не закрывайте пальцами блок камер: там лидар.
    """

    private static func size(_ bytes: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
    }
}

/// RoomCaptureView из UIKit в SwiftUI. Сам вид создаёт и хранит ScanController.
struct CaptureView: UIViewRepresentable {
    let view: RoomCaptureView

    func makeUIView(context: Context) -> RoomCaptureView { view }

    func updateUIView(_ uiView: RoomCaptureView, context: Context) {}
}
