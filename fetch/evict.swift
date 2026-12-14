// Puts files back to cloud-only (OneDrive "Free up space"); used by find_gaps.py.
// swift evict.swift <file>...
import Foundation
for p in CommandLine.arguments.dropFirst() {
    do { try FileManager.default.evictUbiquitousItem(at: URL(fileURLWithPath: p)); print("evicted", p) }
    catch { print("failed", p, error.localizedDescription) }
}
