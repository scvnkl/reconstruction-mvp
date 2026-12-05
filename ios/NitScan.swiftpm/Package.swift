// swift-tools-version: 5.9

// «Нить.Скан» — приложение для Swift Playgrounds на iPad с лидаром: снять комнату (RoomPlan)
// и отдать пакет .nitscan серверу «Нити». Этот файл Swift Playgrounds читает как описание приложения.

import PackageDescription
import AppleProductTypes

let package = Package(
    name: "NitScan",
    platforms: [
        .iOS("17.0")
    ],
    products: [
        .iOSApplication(
            name: "NitScan",
            targets: ["AppModule"],
            bundleIdentifier: "ru.volgatech.nit.scan",
            displayVersion: "1.0",
            bundleVersion: "1",
            appIcon: .placeholder(icon: .camera),
            accentColor: .presetColor(.yellow),
            supportedDeviceFamilies: [
                .pad,
                .phone
            ],
            supportedInterfaceOrientations: [
                .portrait,
                .landscapeRight,
                .landscapeLeft,
                .portraitUpsideDown(.when(deviceFamilies: [.pad]))
            ],
            capabilities: [
                .camera(purposeString: "Камера и лидар нужны, чтобы снять комнату: стены, двери, окна, мебель и её цвет.")
            ]
        )
    ],
    targets: [
        .executableTarget(
            name: "AppModule",
            path: "."
        )
    ]
)
