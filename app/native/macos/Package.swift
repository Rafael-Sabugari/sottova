// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "meetpilot-audio",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(name: "meetpilot-audio", path: "Sources/meetpilot-audio")
    ]
)
