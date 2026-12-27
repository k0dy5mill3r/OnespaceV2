import ImageIO
import OnespaceCore
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

enum Pictures {
    private static let cache: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.totalCostLimit = 120_000_000
        return c
    }()

    /// Height divided by width, from the file's header alone. Known before the picture loads, so nothing jumps when it does.
    static func aspect(_ url: URL) -> CGFloat? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil), let p = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = p[kCGImagePropertyPixelWidth] as? CGFloat, let h = p[kCGImagePropertyPixelHeight] as? CGFloat, w > 0, h > 0 else { return nil }
        let turned = (p[kCGImagePropertyOrientation] as? UInt32 ?? 1) >= 5
        return turned ? w / h : h / w
    }

    static func cached(_ url: URL, _ maxPixels: Int) -> UIImage? { cache.object(forKey: "\(maxPixels) \(url.path)" as NSString) }
    /// Decoded no larger than needed, off the main thread.
    static func load(_ url: URL, maxPixels: Int) async -> UIImage? {
        if let hit = cached(url, maxPixels) { return hit }
        return await Task.detached(priority: .userInitiated) {
            guard let source = CGImageSourceCreateWithURL(url as CFURL, nil), let image = small(source, maxPixels) else { return nil }
            let ui = UIImage(cgImage: image)
            cache.setObject(ui, forKey: "\(maxPixels) \(url.path)" as NSString, cost: image.bytesPerRow * image.height)
            return ui
        }.value
    }
    private static func small(_ source: CGImageSource, _ maxPixels: Int) -> CGImage? {
        CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: maxPixels, kCGImageSourceShouldCacheImmediately: true,
        ] as CFDictionary)
    }

    /// As every Onespace app stores them: at most 2048 px, upright, a JPEG, or a PNG when it has transparency.
    static func keep(_ data: Data, in folder: Storage.Folder, of storage: Storage) async throws -> (file: String, aspect: Double) {
        try await Task.detached(priority: .userInitiated) {
            guard let source = CGImageSourceCreateWithData(data as CFData, nil), let image = small(source, 2048) else { throw OnespaceError("That picture can't be read.") }
            let clear = ![CGImageAlphaInfo.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
            guard let out = clear ? UIImage(cgImage: image).pngData() : UIImage(cgImage: image).jpegData(compressionQuality: 0.88) else { throw OnespaceError("That picture can't be saved.") }
            return (try storage.save(out, as: clear ? "png" : "jpg", in: folder), Double(image.height) / Double(image.width))
        }.value
    }
}

struct Picture: View {
    let url: URL
    var maxPixels = 1600
    /// Fills its frame instead of keeping its shape.
    var fill = false
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image = image ?? Pictures.cached(url, maxPixels) {
                if fill { Color.clear.overlay { Image(uiImage: image).resizable().scaledToFill() }.clipped() } else { Image(uiImage: image).resizable().scaledToFit() }
            } else {
                Color.tile.opacity(0.5).aspectRatio(fill ? nil : Pictures.aspect(url).map { 1 / $0 } ?? 1.6, contentMode: .fit)
            }
        }
        .task(id: url) { image = await Pictures.load(url, maxPixels: maxPixels) }
    }
}

/// Picks photos from the library, without needing access to it, and keeps them in a folder.
struct AddPhotos<Label: View>: View {
    let folder: Storage.Folder
    let add: (_ file: String, _ aspect: Double) throws -> Void
    @ViewBuilder var label: Label
    @Environment(AppModel.self) private var app
    @State private var picked: [PhotosPickerItem] = []

    var body: some View {
        PhotosPicker(selection: $picked, maxSelectionCount: 10, matching: .images) { label }
            .onChange(of: picked) {
                guard !picked.isEmpty else { return }
                let items = picked
                picked = []
                Task { await app.addPhotos(items, to: folder, add) }
            }
    }
}
extension AppModel {
    func addPhotos(_ items: [PhotosPickerItem], to folder: Storage.Folder, _ add: (String, Double) throws -> Void) async {
        for item in items {
            do {
                guard let data = try await item.loadTransferable(type: Data.self) else { continue }
                let kept = try await Pictures.keep(data, in: folder, of: storage)
                try add(kept.file, kept.aspect)
            } catch { report(error) }
        }
    }
}

/// A picture over the whole screen. Pinch to zoom.
struct PictureViewer: View {
    let url: URL
    @Environment(\.dismiss) private var dismiss
    @State private var scale = 1.0
    @GestureState private var pinch = 1.0
    var body: some View {
        NavigationStack {
            ScrollView([.horizontal, .vertical]) {
                Picture(url: url, maxPixels: 2048).containerRelativeFrame([.horizontal, .vertical]) { length, _ in length * min(5, max(1, scale * pinch)) }
            }
            .defaultScrollAnchor(.center)
            .gesture(MagnifyGesture().updating($pinch) { value, state, _ in state = value.magnification }.onEnded { scale = min(5, max(1, scale * $0.magnification)) })
            .background(.black)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .toolbarBackground(.visible, for: .navigationBar)
        }
    }
}
