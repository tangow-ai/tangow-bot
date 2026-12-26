import SwiftUI

struct Knowledge: View {
  let page: BotModel
  @Binding var document: MemoryDoc?

  var body: some View {
    Group {
      Memories(page: page, team: false, document: $document)
      Memories(page: page, team: true, document: $document)
      Section(t("Files")) { Folder(page: page, path: "") }
      Scratchpad(page: page)
    }
  }
}

struct MemoryDoc: Decodable, Identifiable {
  let id, path, content, updatedAt: String
}

private struct Memories: View {
  struct Sharing: Decodable { let visibility: String }
  let page: BotModel
  let team: Bool
  @Binding var document: MemoryDoc?
  @State private var docs: [MemoryDoc]?
  @State private var show = false
  @State private var provider = false
  @State private var failed = false
  @State private var attempt = 0

  var body: some View {
    Section {
      if let docs {
        if docs.isEmpty && show { Text(t("Nothing remembered yet")).foregroundStyle(.secondary) }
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
        if provider {
          Picker(
            t("Memory scope"),
            selection: Binding(
              get: { page.value("memoryScope") },
              set: { value in
                page.edit("memoryScope", value)
                Task { await page.save("memoryScope") }
              })
          ) {
            Text(t("Inherit default")).tag("")
            Text(t("Isolated")).tag("isolated")
            Text(t("Shared")).tag("shared")
          }.disabled(page.locked || page.saving.contains("memoryScope"))
          if page.errors.contains("memoryScope") {
            Button(t("Try again.")) { Task { await page.save("memoryScope") } }
          }
        }
      } else if failed {
        Button(t("Try again.")) { attempt += 1 }
      } else if !team {
        ProgressView(t("Loading…"))
      }
    } header: {
      if !team || show { Text(team ? t("Team memory") : t("Memory")) }
    }
    .task(id: attempt) {
      failed = false
      do {
        let list: [MemoryDoc] = try await page.rpc("memory/list", ["scope": team ? "team" : "bot"])
        show = !team || !list.isEmpty
        if !show {
          let sharing: Sharing = try await page.rpc("bots/sharing")
          show = sharing.visibility != "private"
        }
        docs = list
        if !team { provider = (try? await page.rpc("memory/providerConfig")) ?? false }
      } catch { failed = !team }
    }
  }
}

struct BotEditor: View {
  let page: BotModel
  let doc: MemoryDoc?
  @State private var clear = false
  private var original: String { doc?.content ?? page.profile?.description ?? "" }
  @State private var draft: String?
  @State private var busy = false
  @State private var discard = false
  @State private var failed = false
  @Environment(\.dismiss) private var dismiss
  private var dirty: Bool { draft != nil && draft != original }

  var body: some View {
    NavigationStack {
      TextEditor(
        text: Binding(
          get: { draft ?? original },
          set: {
            if doc != nil || $0.utf16.count <= (page.profile?.limits["description"] ?? 0) {
              draft = $0
            }
          })
      )
      .disabled(page.locked || busy).padding().navigationTitle(doc?.path ?? t("Description"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(page.locked ? t("Close") : t("Cancel")) {
            if dirty && !page.locked { discard = true } else { dismiss() }
          }.disabled(busy)
        }
        if !page.locked {
          ToolbarItem(placement: .confirmationAction) {
            Button(t("Save")) {
              if doc == nil
                && draft?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == true
              {
                clear = true
              } else {
                save()
              }
            }.disabled(!dirty || busy)
          }
        }
      }
      .alert(t("Clear description?"), isPresented: $clear) {
        Button(t("Cancel"), role: .cancel) {}
        Button(t("Clear"), role: .destructive) { save() }
      }
      .alert(t("Discard changes?"), isPresented: $discard) {
        Button(t("Keep editing"), role: .cancel) {}
        Button(t("Discard"), role: .destructive) { dismiss() }
      }
      .alert(t("Could not save"), isPresented: $failed) {}
    }.interactiveDismissDisabled(busy || dirty)
  }

  private func save() {
    guard let draft, !busy, !page.locked else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        if let doc {
          let _: MemoryDoc = try await page.rpc(
            "memory/update", ["documentId": doc.id, "content": draft])
        } else {
          page.edit("description", draft)
          await page.save("description")
          guard !page.errors.contains("description") else {
            failed = true
            return
          }
        }
        dismiss()
      } catch { failed = true }
    }
  }
}

private struct Folder: View {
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
            HStack {
              Text(entry.directory ? entry.name + "/" : entry.name)
              Spacer()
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
  @State private var text: String?
  @State private var failed = false
  @State private var attempt = 0

  var body: some View {
    ScrollView {
      if let text {
        Text(text).font(.system(.body, design: .monospaced)).textSelection(.enabled).padding()
      } else if failed {
        Button(t("Try again.")) { attempt += 1 }
      } else {
        ProgressView(t("Loading…"))
      }
    }.aboveBar().task(id: attempt) {
      guard page.current else { return }
      failed = false
      do {
        text = try await page.session.ask(
          for: page.chat,
          { try await $0.botRequest("computer/readFile", page.id, ["path": path]) },
          then: { _, raw in try JSONDecoder().decode(Reply.self, from: Data(raw.utf8)).json.content
          })
      } catch Failure.rejected(let reason) { text = reason } catch { failed = true }
    }
  }
}
