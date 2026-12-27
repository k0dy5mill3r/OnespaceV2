import Foundation
#if canImport(zlib)
import zlib
#else
import CZlib
#endif

/// Just enough .zip for backups: flat, unencrypted, under 4 GB. Files go through in pieces, as backups exceed 100 MB.
enum Zip {
    static let piece = 256 * 1024
    private static let deflated: UInt16 = 8

    struct Entry { let name: String, method: UInt16, crc: UInt32, packed: Int, size: Int, offset: Int }
    enum Source { case data(Data), file(URL) }

    private static func damaged() -> OnespaceError { OnespaceError("The backup file is damaged.") }

    // MARK: Writing

    static func create(_ url: URL, _ entries: [(name: String, source: Source)]) throws {
        _ = FileManager.default.createFile(atPath: url.path, contents: nil)
        let out = try FileHandle(forWritingTo: url)
        defer { try? out.close() }
        var directory = Data(), at = 0
        func checked(_ n: Int) throws -> UInt32 {
            guard n < Int(UInt32.max) else { throw OnespaceError("The backup would be over 4 GB, which it can't hold.") }
            return UInt32(n)
        }
        for (name, source) in entries {
            let title = Data(name.utf8), offset = at
            // Photos are packed already. Sizes are filled in afterwards.
            let method: UInt16 = name.hasPrefix("files/") ? 0 : deflated
            try out.write(contentsOf: header(title, method, 0, 0, 0))
            let (crc, packed, size) = try pack(source, method, to: out)
            at = offset + 30 + title.count + packed
            try out.seek(toOffset: UInt64(offset))
            try out.write(contentsOf: header(title, method, crc, checked(packed), checked(size)))
            try out.seek(toOffset: UInt64(at))
            directory.append(le32: 0x02014b50); directory.append(le16: 20)
            directory.append(header(title, method, crc, UInt32(packed), UInt32(size)).dropFirst(4).prefix(26))
            directory.append(Data(count: 10))
            try directory.append(le32: checked(offset))
            directory.append(title)
        }
        guard entries.count < 0xffff else { throw OnespaceError("The backup has too many files.") }
        var end = Data()
        end.append(le32: 0x06054b50); end.append(Data(count: 4)); end.append(le16: UInt16(entries.count)); end.append(le16: UInt16(entries.count))
        try end.append(le32: checked(directory.count)); try end.append(le32: checked(at)); end.append(le16: 0)
        try out.write(contentsOf: directory + end)
    }

    private static func header(_ name: Data, _ method: UInt16, _ crc: UInt32, _ packed: UInt32, _ size: UInt32) -> Data {
        var h = Data()
        // Bit 11: the name is UTF-8. The date is 1980-01-01, as the manifest has the real one.
        h.append(le32: 0x04034b50); h.append(le16: 20); h.append(le16: 0x0800); h.append(le16: method); h.append(le16: 0); h.append(le16: 0x21)
        h.append(le32: crc); h.append(le32: packed); h.append(le32: size); h.append(le16: UInt16(name.count)); h.append(le16: 0)
        return h + name
    }

    private static func pack(_ source: Source, _ method: UInt16, to out: FileHandle) throws -> (crc: UInt32, packed: Int, size: Int) {
        var file: FileHandle?
        var rest = Data()
        switch source {
        case .data(let d): rest = d
        case .file(let url): file = try FileHandle(forReadingFrom: url)
        }
        defer { try? file?.close() }
        var stream = z_stream(), crc: UInt = crc32(0, nil, 0), packed = 0, size = 0
        if method == deflated {
            guard deflateInit2_(&stream, 6, Z_DEFLATED, -15, 8, Z_DEFAULT_STRATEGY, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else { throw OnespaceError("The backup couldn't be packed.") }
        }
        defer { if method == deflated { deflateEnd(&stream) } }
        var buffer = [UInt8](repeating: 0, count: piece), done = false
        while !done {
            var chunk = try [UInt8](file?.read(upToCount: piece) ?? rest)
            rest = Data()
            done = chunk.isEmpty
            size += chunk.count
            if !chunk.isEmpty { crc = crc32(crc, chunk, uInt(chunk.count)) }
            if method != deflated {
                packed += chunk.count
                try out.write(contentsOf: chunk)
                continue
            }
            try chunk.withUnsafeMutableBufferPointer { input in
                stream.next_in = input.baseAddress
                stream.avail_in = uInt(input.count)
                repeat {
                    let n = buffer.withUnsafeMutableBufferPointer { b in
                        stream.next_out = b.baseAddress
                        stream.avail_out = uInt(b.count)
                        deflate(&stream, done ? Z_FINISH : Z_NO_FLUSH)
                        return b.count - Int(stream.avail_out)
                    }
                    packed += n
                    try out.write(contentsOf: buffer[..<n])
                } while stream.avail_out == 0
            }
        }
        return (UInt32(truncatingIfNeeded: crc), packed, size)
    }

    // MARK: Reading

    /// Through the central directory: the Kotlin app's entries have no sizes in front of them.
    static func entries(_ url: URL) throws -> [Entry] {
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        let length = Int(try file.seekToEnd())
        let tailStart = max(0, length - 66_000)
        try file.seek(toOffset: UInt64(tailStart))
        let tail = try [UInt8](file.readToEnd() ?? Data())
        guard tail.count >= 22, let end = stride(from: tail.count - 22, through: 0, by: -1).first(where: { le32(tail, $0) == 0x06054b50 }) else { throw damaged() }
        let count = le16(tail, end + 10), size = le32(tail, end + 12), start = le32(tail, end + 16)
        guard count < 0xffff, start < 0xffff_ffff else { throw OnespaceError("This backup is over 4 GB, which this app can't open.") }
        guard start + size <= length else { throw damaged() }
        try file.seek(toOffset: UInt64(start))
        let d = try [UInt8](file.read(upToCount: size) ?? Data())
        var at = 0, out: [Entry] = []
        for _ in 0..<count {
            guard at + 46 <= d.count, le32(d, at) == 0x02014b50 else { throw damaged() }
            let name = le16(d, at + 28), next = at + 46 + name + le16(d, at + 30) + le16(d, at + 32)
            guard next <= d.count else { throw damaged() }
            out.append(Entry(name: String(decoding: d[(at + 46)..<(at + 46 + name)], as: UTF8.self), method: UInt16(le16(d, at + 10)), crc: UInt32(le32(d, at + 16)),
                             packed: le32(d, at + 20), size: le32(d, at + 24), offset: le32(d, at + 42)))
            at = next
        }
        return out
    }

    static func read(_ entry: Entry, from url: URL, limit: Int) throws -> Data {
        guard entry.size <= limit else { throw damaged() }
        var out = Data()
        try unpack(entry, from: url) { out.append(contentsOf: $0) }
        return out
    }
    static func extract(_ entry: Entry, from url: URL, to target: URL) throws {
        _ = FileManager.default.createFile(atPath: target.path, contents: nil)
        let out = try FileHandle(forWritingTo: target)
        defer { try? out.close() }
        try unpack(entry, from: url) { try out.write(contentsOf: $0) }
    }

    private static func unpack(_ e: Entry, from url: URL, _ sink: (ArraySlice<UInt8>) throws -> Void) throws {
        guard e.method == 0 || e.method == deflated else { throw damaged() }
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        try file.seek(toOffset: UInt64(e.offset))
        let h = try [UInt8](file.read(upToCount: 30) ?? Data())
        guard h.count == 30, le32(h, 0) == 0x04034b50 else { throw damaged() }
        try file.seek(toOffset: UInt64(e.offset + 30 + le16(h, 26) + le16(h, 28)))

        var stream = z_stream(), crc: UInt = crc32(0, nil, 0), size = 0, left = e.packed, ended = false
        if e.method == deflated { guard inflateInit2_(&stream, -15, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else { throw damaged() } }
        defer { if e.method == deflated { inflateEnd(&stream) } }
        var buffer = [UInt8](repeating: 0, count: piece)
        func emit(_ bytes: ArraySlice<UInt8>) throws {
            size += bytes.count
            guard size <= e.size else { throw damaged() } // never write more than it said
            crc = bytes.withUnsafeBufferPointer { $0.isEmpty ? crc : crc32(crc, $0.baseAddress, uInt($0.count)) }
            try sink(bytes)
        }
        while left > 0 && !ended {
            var chunk = try [UInt8](file.read(upToCount: min(piece, left)) ?? Data())
            guard !chunk.isEmpty else { throw damaged() }
            left -= chunk.count
            if e.method == 0 {
                try emit(chunk[...])
                continue
            }
            try chunk.withUnsafeMutableBufferPointer { input in
                stream.next_in = input.baseAddress
                stream.avail_in = uInt(input.count)
                repeat {
                    let (n, result) = buffer.withUnsafeMutableBufferPointer { b in
                        stream.next_out = b.baseAddress
                        stream.avail_out = uInt(b.count)
                        let result = inflate(&stream, Z_NO_FLUSH)
                        return (b.count - Int(stream.avail_out), result)
                    }
                    guard result == Z_OK || result == Z_STREAM_END || result == Z_BUF_ERROR else { throw damaged() }
                    try emit(buffer[..<n])
                    ended = result == Z_STREAM_END
                } while !ended && (stream.avail_in > 0 || stream.avail_out == 0)
            }
        }
        guard size == e.size, UInt32(truncatingIfNeeded: crc) == e.crc else { throw damaged() }
    }

    private static func le16(_ d: [UInt8], _ at: Int) -> Int { Int(d[at]) | Int(d[at + 1]) << 8 }
    private static func le32(_ d: [UInt8], _ at: Int) -> Int { le16(d, at) | le16(d, at + 2) << 16 }
}

private extension Data {
    mutating func append(le16 v: UInt16) { append(contentsOf: [UInt8(truncatingIfNeeded: v), UInt8(truncatingIfNeeded: v >> 8)]) }
    mutating func append(le32 v: UInt32) { append(le16: UInt16(truncatingIfNeeded: v)); append(le16: UInt16(truncatingIfNeeded: v >> 16)) }
}
