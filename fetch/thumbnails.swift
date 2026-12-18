// Makes JPEG thumbnails with Quick Look; used by decide_uploads.py.
// Reads "source<TAB>target" lines on stdin. For files that are only in the
// cloud (OneDrive), the thumbnail comes from OneDrive, so the video itself is
// not downloaded. Asks for several at once. Prints "ok <target>" or
// "fail <target>" per file.
//     swift thumbnails.swift < pairs.tsv
import AppKit
import Foundation
import QuickLookThumbnailing

let size = CGSize(width: 480, height: 270)
let atOnce = DispatchSemaphore(value: 8)
let all = DispatchGroup()
let output = NSLock()

var pairs: [(URL, URL)] = []
while let line = readLine() {
    let parts = line.components(separatedBy: "\t")
    if parts.count == 2 { pairs.append((URL(fileURLWithPath: parts[0]), URL(fileURLWithPath: parts[1]))) }
}

for (source, target) in pairs {
    atOnce.wait()
    all.enter()
    let request = QLThumbnailGenerator.Request(fileAt: source, size: size, scale: 1, representationTypes: .thumbnail)
    QLThumbnailGenerator.shared.generateBestRepresentation(for: request) { representation, _ in
        var ok = false
        if let tiff = representation?.nsImage.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
           let jpeg = bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.8]) {
            ok = (try? jpeg.write(to: target)) != nil
        }
        output.lock()
        print("\(ok ? "ok" : "fail") \(target.path)")
        fflush(stdout)
        output.unlock()
        atOnce.signal()
        all.leave()
    }
}
all.wait()
