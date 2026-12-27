// swift-tools-version: 5.10
import PackageDescription

// Everything that isn't screens: the database, the rules of each feature, handwriting's stored form, backups.
// It has no Apple UI in it, so `swift test` runs on a Mac, on Linux and in Xcode.
let package = Package(
    name: "OnespaceCore",
    defaultLocalization: "en",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "OnespaceCore", targets: ["OnespaceCore"])],
    targets: [
        // Apple's SDKs come with these two; Linux needs libsqlite3-dev and zlib1g-dev.
        .systemLibrary(name: "CSQLite", providers: [.apt(["libsqlite3-dev"])]),
        .systemLibrary(name: "CZlib", providers: [.apt(["zlib1g-dev"])]),
        .target(
            name: "OnespaceCore",
            dependencies: [
                .target(name: "CSQLite", condition: .when(platforms: [.linux])),
                .target(name: "CZlib", condition: .when(platforms: [.linux])),
            ]
        ),
        .testTarget(name: "OnespaceCoreTests", dependencies: ["OnespaceCore"], resources: [.copy("Fixtures")]),
    ]
)
