import Foundation

/// As in library-preview.ts. Keep only the displayed records and count the rest.
/// Work on UTF-8 so that CRLF, doubled quotes and combining marks stay distinct.
struct CSV: Sendable {
  private(set) var rows = [[String]]()
  private(set) var width = 0
  private(set) var total = 0

  init(_ text: String, limit: Int = 1000) {
    let bytes = Array(text.utf8)
    let first = bytes.prefix { $0 != 10 }
    let delimiter = [UInt8(44), 59, 9].max { a, b in
      first.count(where: { $0 == a }) < first.count(where: { $0 == b })
    }!
    var row = [String]()
    var cell = [UInt8]()
    var quoted = false
    var started = false
    var records = 0
    var nonempty = false
    var i = 0
    while i <= bytes.count {
      if i & 0xffff == 0 && Task.isCancelled { return }
      let end = i == bytes.count
      let byte = end ? 10 : bytes[i]
      i += 1
      let newline = byte == 10 || byte == 13
      if byte == 13 && i < bytes.count && bytes[i] == 10 { i += 1 }
      if byte == 34 && quoted {
        if i < bytes.count && bytes[i] == 34 {
          cell.append(34)
          i += 1
        } else {
          quoted = false
        }
      } else if byte == 34 && !started {
        cell.removeAll(keepingCapacity: true)
        quoted = true
        started = true
      } else if end || (!quoted && (byte == delimiter || newline)) {
        let value = String(decoding: cell, as: UTF8.self).trimmingCharacters(
          in: .whitespacesAndNewlines)
        if records <= limit { row.append(value) }
        nonempty = nonempty || !value.isEmpty
        cell.removeAll(keepingCapacity: true)
        started = false
        if newline {
          if nonempty {
            if records <= limit {
              rows.append(row)
              width = max(width, row.count)
            }
            records += 1
          }
          row = []
          nonempty = false
        }
      } else {
        cell.append(newline ? 32 : byte)
        if byte != 32 && byte != 9 { started = true }
      }
    }
    total = max(0, records - 1)
  }
}
