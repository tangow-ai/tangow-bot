import SwiftUI

@main struct Render {
  @MainActor static func main() throws {
    let corpus = URL(filePath: CommandLine.arguments[1])
    let output = URL(filePath: CommandLine.arguments[2])
    let bot: Object = ["botId": "primary", "spaceId": "home", "avatarCharacter": "atlas"]
    var entries: [(String, HomeEntry)] = [
      ("empty", HomeEntry(.empty, destination: Conversation(bot, group: nil))),
      ("signed-out", HomeEntry(.signedOut)), ("loading", HomeEntry(.loading)),
      ("gallery", HomeEntry(.gallery)),
    ]
    for file in try FileManager.default.contentsOfDirectory(
      at: corpus, includingPropertiesForKeys: nil)
    where file.pathExtension == "json" {
      let data = try Data(contentsOf: file)
      let fixture = try JSONSerialization.jsonObject(with: data) as! Object
      let expected = fixture["expected"] as! Object
      guard let frames = expected["frames"] as? [Object] else { continue }
      let name = file.lastPathComponent.components(separatedBy: ".")[0]
      for (i, frame) in frames.enumerated() {
        let drawing = Drawing(frame)!
        precondition(
          drawing.root["type"] as? String == (frame["tree"] as? Object)?["type"] as? String)
        entries.append(("\(name)-\(i)", HomeEntry(.drawing(drawing))))
      }
      if name == "sequence" { checkTimeline(expected, bot) }
    }
    for (name, entry) in entries {
      for size in [CGSize(width: 338, height: 158), CGSize(width: 364, height: 170)] {
        for mode in ["light", "dark", "tinted", "locked", "locked-dark"] {
          try autoreleasepool {
            let tinted = mode == "tinted"
            let dark = mode.hasSuffix("dark") || tinted
            let card = HomeCard(entry: entry, palette: Palette(dark: dark, accented: tinted))
            // ImageRenderer has no SpringBoard material. Simulate its alpha-only tint.
            let view = Group {
              if tinted {
                Color.white.mask(card).background(Color(UIColor(rgb: 0x263645)))
              } else {
                card.frame(maxWidth: .infinity, maxHeight: .infinity).background(card.backdrop)
              }
            }
            .frame(width: size.width, height: size.height)
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .environment(\.colorScheme, dark ? .dark : .light)
            .environment(\.redactionReasons, mode.hasPrefix("locked") ? .privacy : [])
            .environment(\.locale, Locale(identifier: "fr"))
            let renderer = ImageRenderer(content: view)
            renderer.scale = 2
            let png = renderer.uiImage!.pngData()!
            try png.write(to: output.appending(path: "\(name)-\(Int(size.width))-\(mode).png"))
          }
        }
      }
    }
    for name in ["file-0", "rdv-0", "bourse-0"] {
      let light = try Data(contentsOf: output.appending(path: "\(name)-338-light.png"))
      let locked = try Data(contentsOf: output.appending(path: "\(name)-338-locked.png"))
      precondition(light != locked, "Privacy redaction did not change \(name)")
    }
    print("Rendered \(entries.count) cards in five appearances at two sizes")
  }

  static func checkTimeline(_ expected: Object, _ bot: Object) {
    var payload = expected
    payload["versionId"] = "1"
    payload["format"] = 1
    payload["botId"] = "source"
    payload["spaceId"] = "away"
    payload["primaryBot"] = bot
    let cached = HomeSchedule(payload)
    let now = ISO8601DateFormatter().date(from: "2026-03-12T08:01:00Z")!
    let entries = cached.entries(now: now)
    precondition(entries.count == 4 && entries.first?.date == now)
    precondition(
      entries.first?.destination?.url?.absoluteString == "tangow://thread?botId=source&spaceId=away"
    )
    let primary = "tangow://thread?botId=primary&spaceId=home"
    precondition(entries.last?.destination?.url?.absoluteString == primary)
    let later = entries[1].date
    var reply: Object = ["format": 1, "versionId": "1", "unchanged": true]
    precondition(HomeSchedule(reply, cached: cached).entries(now: later).count == 3)
    let future = HomeSchedule(["format": 2, "primaryBot": bot], cached: cached)
    precondition(future.entries(now: now).first?.destination?.url?.absoluteString == primary)
    reply["primaryBot"] = bot
    reply["group"] = ["groupId": "garden", "spaceId": "shared"]
    let shared = HomeSchedule(reply, cached: cached)
    for entry in shared.entries(now: now) {
      precondition(
        entry.destination?.url?.absoluteString
          == "tangow://group-thread?groupId=garden&spaceId=shared")
    }
    precondition(shared.entries(now: now).last?.destination?.character == "atlas")
    // The person left the group, or it was deleted.
    reply["group"] = NSNull()
    precondition(
      HomeSchedule(reply, cached: shared).entries(now: now).last?.destination?.url?.absoluteString
        == primary)
    reply["unchanged"] = false
    for invalid in [
      reply, ["format": 1, "versionId": "1", "unchanged": NSNumber(value: 1)], ["format": 2], [:],
      ["format": 1, "frames": []],
      ["format": 1, "versionId": "other", "unchanged": true],
    ] {
      guard case .empty = HomeSchedule(invalid, cached: cached).entries(now: now).first?.state
      else { fatalError() }
    }
    guard case .empty = cached.entries(now: entries.last!.date).first?.state else { fatalError() }
    let unknown = Drawing(["summary": "Fallback", "tree": ["type": "future"]])
    precondition(unknown?.root["value"] as? String == "Fallback")
    precondition(
      Drawing([
        "summary": "Oversized",
        "tree": ["type": "text", "value": String(repeating: "x", count: 70000)],
      ]) == nil)
  }
}
