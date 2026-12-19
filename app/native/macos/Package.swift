// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "sottova-audio",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(name: "sottova-audio", path: "Sources/sottova-audio")
    ]
)
