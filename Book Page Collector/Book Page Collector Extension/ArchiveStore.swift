import Foundation
import zlib

enum ArchiveError: LocalizedError {
    case invalidRequest, missingPage, invalidChunk, zipTooLarge

    var errorDescription: String? {
        switch self {
        case .invalidRequest: return "The archive request was invalid."
        case .missingPage: return "A captured PNG is missing from the Unpacked Pages folder."
        case .invalidChunk: return "A PNG transfer was interrupted."
        case .zipTooLarge: return "The ZIP would exceed 4 GB. Start a run with a smaller batch size."
        }
    }
}

struct ArchiveStore {
    private let root: URL
    private let files = FileManager.default

    init(root: URL = URL.downloadsDirectory.appendingPathComponent("Book Page Collector", isDirectory: true)) {
        self.root = root
    }

    func handle(_ request: [String: Any]) throws -> [String: Any] {
        if request["action"] as? String == "create" {
            let date = Date.now.formatted(.iso8601.year().month().day().time(includingFractionalSeconds: false))
                .replacingOccurrences(of: ":", with: "-")
                .replacingOccurrences(of: "T", with: "_")
            let identifier = "\(date)_\(UUID().uuidString.prefix(8))"
            try files.createDirectory(at: runDirectory(identifier), withIntermediateDirectories: true)
            return ["folder": identifier]
        }

        guard let identifier = request["folder"] as? String,
              identifier.range(of: #"^[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}Z?_[A-F0-9]{8}$"#,
                               options: .regularExpression) != nil else {
            throw ArchiveError.invalidRequest
        }
        let run = runDirectory(identifier)
        let pending = run.appendingPathComponent("Unpacked Pages", isDirectory: true)

        switch request["action"] as? String {
        case "write":
            try write(request, to: pending)
            return ["ok": true]
        case "zip":
            guard let first = request["first"] as? Int, (1...999_999_999).contains(first),
                  let count = request["count"] as? Int, (1...100).contains(count) else {
                throw ArchiveError.invalidRequest
            }
            let last = first + count - 1
            let sources = (first...last).map { pending.appendingPathComponent(pageName($0)) }
            let name = "pages_\(first)-\(last).zip"
            let target = run.appendingPathComponent(name)
            if !files.fileExists(atPath: target.path) {
                try StoredZIP.write(sources, to: target)
            }
            for source in sources where files.fileExists(atPath: source.path) {
                try files.removeItem(at: source)
            }
            if let remaining = try? files.contentsOfDirectory(atPath: pending.path), remaining.isEmpty {
                try? files.removeItem(at: pending)
            }
            return ["name": name]
        default:
            throw ArchiveError.invalidRequest
        }
    }

    private func runDirectory(_ identifier: String) -> URL {
        root.appendingPathComponent(identifier, isDirectory: true)
    }

    private func pageName(_ number: Int) -> String {
        "page_\(String(format: "%03d", number)).png"
    }

    private func write(_ request: [String: Any], to pending: URL) throws {
        guard let number = request["number"] as? Int, (1...999_999_999).contains(number),
              let size = request["size"] as? Int, (1...128 * 1024 * 1024).contains(size),
              let offset = request["offset"] as? Int, (0..<size).contains(offset),
              let encoded = request["data"] as? String, encoded.utf8.count <= 349_528,
              let bytes = Data(base64Encoded: encoded), (1...256 * 1024).contains(bytes.count),
              bytes.count <= size - offset else {
            throw ArchiveError.invalidRequest
        }

        try files.createDirectory(at: pending, withIntermediateDirectories: true)
        let target = pending.appendingPathComponent(pageName(number))
        if files.fileExists(atPath: target.path) { return }

        let partial = pending.appendingPathComponent(".\(target.lastPathComponent).part")
        if offset == 0 {
            try bytes.write(to: partial, options: .atomic)
        } else {
            let handle = try FileHandle(forWritingTo: partial)
            defer { try? handle.close() }
            let length = try handle.seekToEnd()
            guard length == offset else { throw ArchiveError.invalidChunk }
            try handle.write(contentsOf: bytes)
        }
        if offset + bytes.count == size {
            try files.moveItem(at: partial, to: target)
        }
    }
}

private enum StoredZIP {
    static func write(_ pages: [URL], to target: URL) throws {
        let files = FileManager.default
        let temporary = target.deletingLastPathComponent().appendingPathComponent(".\(UUID().uuidString).partial")
        guard files.createFile(atPath: temporary.path, contents: nil) else { throw CocoaError(.fileWriteUnknown) }
        defer { try? files.removeItem(at: temporary) }
        let output = try FileHandle(forWritingTo: temporary)
        defer { try? output.close() }

        var directory = Data()
        for page in pages {
            guard files.fileExists(atPath: page.path) else { throw ArchiveError.missingPage }
            let bytes = try Data(contentsOf: page, options: .mappedIfSafe)
            let name = Data(page.lastPathComponent.utf8)
            let offset = try output.offset()
            guard offset + UInt64(bytes.count + name.count + 30) <= UInt32.max,
                  let size = UInt32(exactly: bytes.count) else {
                throw ArchiveError.zipTooLarge
            }
            let checksum = bytes.withUnsafeBytes { buffer in
                UInt32(crc32(0, buffer.bindMemory(to: UInt8.self).baseAddress, size))
            }

            var local = Data()
            local.appendLE(UInt32(0x04034b50))
            local.appendLE(UInt16(20))
            local.appendLE(UInt32(0)) // Flags and stored (uncompressed) method
            local.appendLE(UInt16(0)) // DOS time
            local.appendLE(UInt16(33)) // DOS date: January 1, 1980
            local.appendLE(checksum)
            local.appendLE(size)
            local.appendLE(size)
            local.appendLE(UInt16(name.count))
            local.appendLE(UInt16(0)) // Extra field length
            local.append(name)
            try output.write(contentsOf: local)
            try output.write(contentsOf: bytes)

            directory.appendLE(UInt32(0x02014b50))
            directory.appendLE(UInt16(20)) // Version made by (DOS)
            directory.append(local.dropFirst(4).prefix(24))
            directory.append(Data(count: 12)) // Extra, comment, disk number and attributes
            directory.appendLE(UInt32(offset))
            directory.append(name)
        }

        let startOfDirectory = try output.offset()
        guard startOfDirectory + UInt64(directory.count + 22) <= UInt32.max else {
            throw ArchiveError.zipTooLarge
        }
        try output.write(contentsOf: directory)
        var end = Data()
        end.appendLE(UInt32(0x06054b50))
        end.appendLE(UInt32(0)) // Both disk numbers
        end.appendLE(UInt16(pages.count))
        end.appendLE(UInt16(pages.count))
        end.appendLE(UInt32(directory.count))
        end.appendLE(UInt32(startOfDirectory))
        end.appendLE(UInt16(0)) // Comment length
        try output.write(contentsOf: end)
        try output.synchronize()
        try output.close()
        try files.moveItem(at: temporary, to: target)
    }
}

private extension Data {
    mutating func appendLE<T: FixedWidthInteger>(_ value: T) {
        var littleEndian = value.littleEndian
        Swift.withUnsafeBytes(of: &littleEndian) { append(contentsOf: $0) }
    }
}
