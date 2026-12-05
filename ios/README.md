# «Нить.Скан» — приложение для iPad

`NitScan.swiftpm` — пакет приложения Swift Playgrounds. Он снимает комнату через Apple RoomPlan, берёт кадры камеры для цвета мебели и записывает файл `.nitscan`. Файл уходит на сервер «Нити» прямо из приложения или через «Файлы»; сервер строит из него своё дело.

| Файл | Что делает |
|---|---|
| `Package.swift` | Описание приложения: iPadOS 17+, доступ к камере |
| `NitScanApp.swift`, `ContentView.swift` | Экран: как снимать, скан, итог, отправка |
| `ScanController.swift` | RoomCaptureView, остановка, запись пакета и zip |
| `FrameRecorder.swift` | Кадры для цвета: JPEG, положение и параметры камеры |
| `ScanFormat.swift` | Формат `scan.json` (nitscan v1) |
| `Uploader.swift` | `POST /api/cases/import-scan` |

Как поставить на iPad без Mac, как снимать и что делает сервер — в [docs/scan-import.md](../docs/scan-import.md).

Приложение ещё не собиралось: компилятора Swift в среде разработки нет, проверен только синтаксис.
