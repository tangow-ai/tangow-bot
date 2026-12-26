import SwiftUI

struct Knowledge: View {
  let page: BotModel
  @Binding var document: MemoryDoc?

  var body: some View {
    Group {
      Memories(page: page, team: false, document: $document)
      if let team = page.teamMemory {
        Memories(page: page, team: true, document: $document, teamDocs: team)
      }
      Section(t("Files")) { Folder(page: page, path: "") }
      BotSkills(page: page)
      Scratchpad(page: page)
    }
  }
}

struct MemoryDoc: Decodable, Identifiable {
  let id, path, content, updatedAt: String
  let revision: Int
}

private struct Memories: View {

  let page: BotModel
  let team: Bool
  @Binding var document: MemoryDoc?
  @State private var docs: [MemoryDoc]?
  var teamDocs: [MemoryDoc]? = nil
  @State private var failed = false

  var body: some View {
    Section {
      if let docs = teamDocs ?? docs {
        if docs.isEmpty { Text(t("Nothing remembered yet")).foregroundStyle(.secondary) }
        ForEach(docs) { doc in
          Button {
            document = doc
          } label: {
            HStack {
              VStack(alignment: .leading) {
                Text(doc.path)
                if let date = botDate(doc.updatedAt) {
                  Text(date, format: .dateTime.day().month()).font(.footnote).foregroundStyle(
                    .secondary)
                }
              }
              Spacer()
              Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
            }.frame(minHeight: 44).contentShape(Rectangle())
          }.buttonStyle(.plain)
        }
      } else if failed {
        Button(t("Try again.")) { page.memoryVersion += 1 }
      } else if !team {
        ProgressView(t("Loading…"))
      }
    } header: {
      Text(team ? t("Team memory") : t("Memory"))
    }
    .task(id: page.memoryVersion) {
      guard !team else { return }
      failed = false
      do { docs = try await page.rpc("memory/list", ["scope": "bot"]) } catch { failed = true }
    }
  }
}

extension BotModel {
  func loadTeamMemory() async {
    struct Sharing: Decodable { let visibility: String }
    do {
      let list: [MemoryDoc] = try await rpc("memory/list", ["scope": "team"])
      if list.isEmpty {
        let sharing: Sharing = try await rpc("bots/sharing")
        if sharing.visibility == "private" {
          teamMemory = nil
          return
        }
      }
      teamMemory = list
    } catch { teamMemory = nil }
  }
}

struct FreshMemory: View {
  let page: BotModel
  let id: String
  @Environment(\.dismiss) private var dismiss
  @State private var fresh: MemoryDoc?
  @State private var failed = false
  @State private var attempt = 0

  var body: some View {
    Group {
      if let fresh {
        BotEditor(page: page, doc: fresh)
      } else if failed {
        Button(t("Try again.")) { attempt += 1 }
      } else {
        ProgressView(t("Loading…"))
      }
    }.task(id: attempt) {
      failed = false
      do {
        let docs: [MemoryDoc] = try await page.rpc("memory/list")
        guard let latest = docs.first(where: { $0.id == id }) else {
          dismiss()
          return
        }
        fresh = latest
      } catch { failed = true }
    }
  }
}

struct FreshText: View {
  let page: BotModel
  let field: String
  @State private var fresh: BotProfile?
  @State private var attempt = 0
  @State private var failed = false
  var body: some View {
    Group {
      if let fresh {
        BotEditor(
          page: page, doc: nil, field: field,
          baseline: field == "description" ? fresh.description : fresh.settings[field])
      } else if failed {
        Button(t("Retry")) { attempt += 1 }.tint(Tokens.primary)
      } else {
        ProgressView()
      }
    }.task(id: attempt) {
      failed = false
      do {
        let latest: BotProfile = try await page.rpc("bots/get")
        if latest.readOnly {
          page.profile = latest
        } else if field == "description" {
          page.profile?.description = latest.description
        } else {
          page.profile?.settings[field] = latest.settings[field]
        }
        fresh = latest
      } catch { failed = true }
    }
  }
}

struct BotEditor: View {
  let page: BotModel
  let doc: MemoryDoc?
  @State private var clear = false
  var field = "description"
  var baseline: String? = nil
  @State private var refreshed: String?
  private var original: String { doc?.content ?? refreshed ?? baseline ?? "" }
  private var instructions: Bool { field == "instructions" }
  private var conflict: Bool {
    doc == nil && draft == nil && page.edits[field] != nil
      && page.drafts.originals[field] != original
  }
  private var title: String { doc?.path ?? (instructions ? t("Instructions") : t("Description")) }
  @FocusState private var focused: Bool
  @State private var draft: String?
  @State private var busy = false
  @State private var warning: String?
  @State private var discard = false
  @Environment(\.dismiss) private var dismiss
  private var value: String {
    draft ?? (doc == nil && !conflict ? page.edits[field] : nil) ?? original
  }
  private var dirty: Bool {
    doc == nil
      ? value.trimmingCharacters(in: .whitespacesAndNewlines)
        != original.trimmingCharacters(in: .whitespacesAndNewlines) : value != original
  }

  var body: some View {
    NavigationStack {
      VStack {
        if let warning { SettingsError(message: warning) }
        if conflict {
          Text(page.edits[field] ?? "").lineLimit(2).foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
          Button(t("Restore unsaved text")) {
            draft = page.edits[field]
            page.drafts.originals[field] = original
          }.buttonStyle(.bordered).frame(maxWidth: .infinity, alignment: .leading)
        }
        if page.locked {
          FileText(text: value).accessibilityLabel(title)
        } else {
          TextEditor(
            text: Binding(
              get: { value },
              set: {
                if doc != nil {
                  draft = $0
                } else {
                  page.drafts.originals[field] = original
                  page.edit(field, $0)
                  draft = page.edits[field]
                }
              })
          )
          .overlay(alignment: .topLeading) {
            if doc == nil && value.isEmpty {
              Text(instructions ? t("How this bot should behave") : t("What this bot is for"))
                .foregroundStyle(.secondary).padding(6).allowsHitTesting(false)
            }
          }
          .focused($focused).accessibilityLabel(title)
          .onAppear { focused = doc == nil && value.isEmpty }
        }
        if doc == nil {
          HStack {
            if !conflict, let reason = page.drafts.failures[field] {
              SettingsError(message: reason)
              Button(t("Retry")) { save() }
            }
            Spacer()
            Text(
              value.utf16.count.formatted(.number.locale(Language.shared.locale)) + " / "
                + (page.profile?.limits[field] ?? 0).formatted(
                  .number.locale(Language.shared.locale))
            ).font(.caption)
          }
        }
      }.disabled(busy).tint(Tokens.primary).padding().navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(page.locked ? t("Close") : t("Cancel")) {
              if (dirty || conflict) && !page.locked {
                discard = true
              } else {
                discardDraft()
                dismiss()
              }
            }.disabled(busy)
          }
          if !page.locked {
            ToolbarItem(placement: .confirmationAction) {
              Button(doc == nil ? t("Done") : t("Save")) {
                if conflict {
                  discard = true
                  return
                }
                if !dirty {
                  discardDraft()
                  dismiss()
                  return
                }
                if doc == nil
                  && value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == true
                {
                  clear = true
                } else {
                  save()
                }
              }.disabled((doc != nil && !dirty) || busy)
            }
          }
        }
        .alert(
          instructions ? t("Clear instructions?") : t("Clear description?"), isPresented: $clear
        ) {
          Button(t("Cancel"), role: .cancel) {}
          Button(t("Clear"), role: .destructive) { save() }
        }
        .alert(t("Discard changes?"), isPresented: $discard) {
          Button(t("Keep editing"), role: .cancel) {}
          Button(t("Discard"), role: .destructive) {
            discardDraft()
            dismiss()
          }
        }

    }.interactiveDismissDisabled(busy || dirty || conflict)
  }

  private func discardDraft() {
    guard doc == nil else { return }
    page.edits[field] = nil
    page.errors.remove(field)
    page.drafts.originals[field] = nil
    page.drafts.failures[field] = nil
  }

  private func save() {
    guard !busy, !page.locked else { return }
    warning = nil
    let draft = value
    busy = true
    Task {
      defer { busy = false }
      do {
        if let doc {
          let _: MemoryDoc = try await page.rpc(
            "memory/update",
            ["documentId": doc.id, "content": draft, "revision": String(doc.revision)])
        } else {
          await page.read()
          guard !page.failed, !page.locked else {
            warning = t("Could not save")
            return
          }
          if page.stored(field) != original && page.stored(field) != draft {
            refreshed = page.stored(field)
            self.draft = nil
            return
          }
          page.drafts.originals[field] = page.stored(field)
          page.edit(field, draft)
          await page.save(field)
          guard !page.errors.contains(field) else {
            return
          }
        }
        dismiss()
      } catch {
        warning = Language.shared.template(settingsFailure(error, t("Could not save")))
        page.memoryVersion += 1
      }
    }
  }
}

private struct Folder: View {
  @Environment(\.dynamicTypeSize) private var size
  struct Entry: Decodable, Identifiable {
    let path, kind: String
    let size: Int
    var id: String { path }
    var name: String { path.split(separator: "/").last.map(String.init) ?? path }
    var directory: Bool { kind == "dir" }
  }
  let page: BotModel
  let path: String
  @State private var entries: [Entry]?
  @State private var expanded = false
  @State private var failed = false
  @State private var attempt = 0

  var body: some View {
    Group {
      if let entries {
        if entries.isEmpty { Text(t("No files yet")).foregroundStyle(.secondary) }
        let limit = path.isEmpty && entries.count > 5
        ForEach(entries.prefix(limit && !expanded ? 5 : entries.count)) { entry in
          NavigationLink {
            if entry.directory {
              AnyView(
                List { Folder(page: page, path: entry.path) }.aboveBar().navigationTitle(entry.name)
              )
            } else {
              WorkspaceFile(page: page, path: entry.path).navigationTitle(entry.name)
            }
          } label: {
            let layout =
              size.isAccessibilitySize
              ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
            layout {
              Text(entry.directory ? entry.name + "/" : entry.name)
              if !size.isAccessibilitySize { Spacer() }
              if !entry.directory {
                Text(Int64(entry.size), format: .byteCount(style: .file)).font(.footnote)
                  .foregroundStyle(
                    .secondary)
              }
            }
          }
        }
        if limit { Button(expanded ? t("Show less") : t("Show more")) { expanded.toggle() } }
      } else if failed {
        Button(t("Try again.")) { attempt += 1 }
      } else {
        ProgressView(t("Loading…"))
      }
    }.task(id: attempt) {
      failed = false
      do {
        let list: [Entry] = try await page.rpc("computer/files", ["path": path])
        entries = list.sorted {
          $0.directory != $1.directory
            ? $0.directory : $0.name.localizedStandardCompare($1.name) == .orderedAscending
        }
      } catch { failed = true }
    }
  }
}

private struct WorkspaceFile: View {
  struct Reply: Decodable {
    struct File: Decodable { let content: String }
    let json: File
  }
  let page: BotModel
  let path: String
  @State private var chunks: [String]?
  @State private var failed = false
  @State private var attempt = 0

  var body: some View {
    Group {
      if let chunks {
        if chunks.count == 1 {
          FileText(text: chunks[0]).padding(.horizontal)
        } else {
          ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
              ForEach(chunks.indices, id: \.self) { index in
                Text(verbatim: chunks[index]).font(.system(.body, design: .monospaced))
                  .textSelection(.enabled)
              }
            }.padding(.horizontal)
          }
        }
      } else if failed {
        Button(t("Try again.")) { attempt += 1 }
      } else {
        ProgressView(t("Loading…"))
      }
    }.aboveBar().task(id: attempt) {
      guard page.current else { return }
      failed = false
      do {
        chunks = try await page.session.ask(
          for: page.chat,
          { try await $0.botRequest("computer/readFile", page.id, ["path": path]) },
          then: { _, raw in
            try fileChunks(JSONDecoder().decode(Reply.self, from: Data(raw.utf8)).json.content)
          })
      } catch Failure.rejected(let reason) { chunks = [reason] } catch { failed = true }
    }
  }
}

struct FileText: UIViewRepresentable {
  let text: String
  func makeUIView(context: Context) -> UITextView {
    let view = UITextView()
    view.isEditable = false
    view.isSelectable = true
    view.adjustsFontForContentSizeCategory = true
    view.font = UIFontMetrics.default.scaledFont(
      for: .monospacedSystemFont(ofSize: UIFont.systemFontSize, weight: .regular))
    view.text = text
    return view
  }
  func updateUIView(_ view: UITextView, context: Context) {}
}

// A single accessibility value for a multi-megabyte file stalls the text view.
nonisolated func fileChunks(_ source: String) -> [String] {
  var rest = source[...]
  var result = [String]()
  while rest.utf8.count > 16384 {
    let edge = rest.utf8.index(rest.startIndex, offsetBy: 16384)
    var end = edge
    while end > rest.startIndex && String.Index(end, within: rest) == nil {
      end = rest.utf8.index(before: end)
    }
    if end == rest.startIndex { end = rest.index(after: rest.startIndex) }
    if let newline = rest[..<end].lastIndex(of: "\n") { end = rest.index(after: newline) }
    result.append(String(rest[..<end]))
    rest = rest[end...]
  }
  result.append(String(rest))
  return result
}
