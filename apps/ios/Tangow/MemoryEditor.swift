import SwiftUI

enum MemoryTarget: Hashable, Identifiable {
  case add(String?, String?)
  case record(String, String?)
  case note(String, String?)
  var id: Self { self }
}

struct FreshMemory: View {
  let page: BotModel
  let target: MemoryTarget
  let open: (MemoryRecord.Source) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var note: MemoryDoc?
  @State private var row: MemoryRecord?
  @State private var draft = ""
  @State private var ready = false
  @State private var failed = false
  @State private var attempt = 0
  @State private var busy = false
  @State private var conflict = false
  @State private var warning: String?
  @State private var discard = false
  @State private var deleting = false
  @State private var destination: MemoryRecord.Source?
  @State private var noteSave = NoteSave()
  @State private var recordSave = RecordSave()
  @FocusState private var focused: Bool
  private var locked: Bool { page.id.isEmpty ? !page.current : page.locked }
  private var dirty: Bool { draft != (note?.content ?? row?.text ?? "") }
  private var text: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var canSave: Bool {
    !locked && !busy && dirty && !conflict && (note != nil || (!text.isEmpty && text != row?.text))
  }

  var body: some View {
    NavigationStack {
      VStack(alignment: .leading) {
        if let warning { SettingsError(message: warning) }
        if failed {
          Button(t("Retry")) { attempt += 1 }
        } else if !ready {
          ProgressView(t("Loading…"))
        } else {
          if locked {
            FileText(text: draft)
          } else {
            TextEditor(text: $draft).focused($focused).accessibilityLabel(note?.path ?? t("Memory"))
              .onAppear { focused = note == nil && row == nil }
          }
          if let row {
            memoryDate(row.createdAt, origin: row.origin)
            HStack {
              if let source = row.source {
                Button {
                  leave(source)
                } label: {
                  Text(t("Open in chat")).frame(minHeight: 44).contentShape(Rectangle())
                }
                .accessibilityLabel(t("Open in chat") + " " + row.text)
              }
              Spacer()
              if row.canDelete && !locked && !conflict {
                Button(role: .destructive) {
                  deleting = true
                } label: {
                  Text(t("Delete")).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                }
                .accessibilityLabel(t("Delete {name}", ["name": row.text]))
                .alert(t("Delete this memory?"), isPresented: $deleting) {
                  Button(t("Cancel"), role: .cancel) {}
                  Button(t("Delete"), role: .destructive) { write(delete: true) }
                }
              }
            }.controlSize(.large).buttonStyle(.borderless)
          }
        }
      }.disabled(busy).padding().navigationTitle(note?.path ?? t("Memory"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(locked ? t("Close") : t("Cancel")) { leave(nil) }.disabled(busy)
          }
          if !locked {
            ToolbarItem(placement: .confirmationAction) {
              Button(t("Save")) { write() }.disabled(!canSave)
            }
          }
        }
        .alert(t("Discard changes?"), isPresented: $discard) {
          Button(t("Keep editing"), role: .cancel) { destination = nil }
          Button(t("Discard"), role: .destructive) { close(destination) }
        }
    }.tint(Tokens.primary)
      .background(MemoryDismissal(blocked: busy || dirty) { leave(nil) })
      .task(id: attempt) {
        failed = false
        do {
          switch target {
          case .add: break
          case .note(let id, let space):
            let docs: [MemoryDoc]
            if page.id.isEmpty {
              docs = try await page.accountGroups(in: space).flatMap { $0.lines.compactMap(\.note) }
            } else {
              docs = try await page.rpc("memory/list")
            }
            guard let latest = docs.first(where: { $0.id == id }) else { return dismiss() }
            note = latest
            draft = latest.content
          case .record(let id, let space):
            let rows: [MemoryRecord]
            if page.id.isEmpty {
              rows = try await page.accountGroups(in: space).flatMap {
                $0.lines.compactMap(\.record)
              }
            } else {
              rows = try await page.rpc("memory/listRecords")
            }
            guard let latest = rows.first(where: { $0.id == id && $0.scope != "team" }) else {
              return dismiss()
            }
            row = latest
            draft = latest.text
          }
          ready = true
        } catch { failed = true }
      }
  }

  private func leave(_ source: MemoryRecord.Source?) {
    guard !busy else { return }
    if dirty {
      destination = source
      discard = true
    } else {
      close(source)
    }
  }

  private func close(_ source: MemoryRecord.Source?) {
    if let source { open(source) }
    dismiss()
  }

  private func write(delete: Bool = false) {
    guard !busy, !locked, !conflict, delete ? row?.canDelete == true : canSave else { return }
    busy = true
    warning = nil
    Task {
      defer { busy = false }
      do {
        if delete, let row {
          if page.id.isEmpty {
            let list = page.session.account.memories
            await list.forget(row.id, on: page)
            if list.failed || list.record(row.id) != nil { throw Failure.server }
          } else {
            await page.memories.forget(row.id, on: page)
            if page.memories.failed
              || page.memories.records?.contains(where: { $0.id == row.id }) != false
            {
              throw Failure.server
            }
          }
        } else if let note {
          try await noteSave.save(note, draft, on: page)
        } else {
          try await recordSave.save(target, text, on: page)
        }
        guard page.current else { return }
        dismiss()
      } catch {
        let stale = t("Memory changed elsewhere. Your edits weren’t saved.")
        if case Failure.rejected(let reason) = error, Language.shared.template(reason) == stale,
          !delete, note == nil
        {
          conflict = true
          warning = stale
        } else if note != nil {
          warning = Language.shared.template(settingsFailure(error, t("Could not save")))
        } else {
          warning = delete ? t("Could not delete memory") : t("Could not save")
        }
        page.memoryVersion += 1
      }
    }
  }
}

private struct MemoryDismissal: UIViewControllerRepresentable {
  let blocked: Bool
  let attempted: () -> Void

  final class Controller: UIViewController, UIAdaptivePresentationControllerDelegate {
    var state: MemoryDismissal?
    override func viewDidAppear(_ animated: Bool) {
      super.viewDidAppear(animated)
      parent?.presentationController?.delegate = self
    }
    func presentationControllerShouldDismiss(_ controller: UIPresentationController) -> Bool {
      state?.blocked != true
    }
    func presentationControllerDidAttemptToDismiss(_ controller: UIPresentationController) {
      state?.attempted()
    }
  }

  func makeUIViewController(context: Context) -> Controller { Controller() }
  func updateUIViewController(_ controller: Controller, context: Context) {
    controller.state = self
  }
}
