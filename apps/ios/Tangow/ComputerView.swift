import SwiftUI

struct ComputerView: View {
  let model: LiveComputer
  @Environment(\.scenePhase) private var phase
  @Environment(\.dismiss) private var dismiss
  @State private var shown = false
  @State private var settings = false

  private var valid: Bool {
    let chat = model.chat
    let current = model.api.session.roster[chat.id]
    return current != nil && current?.spaceId == chat.spaceId && current?.shared == chat.shared
      && (try? model.api.check()) != nil
  }

  var body: some View {
    @Bindable var model = model
    VStack(spacing: 16) {
      if let error = model.error { Text(error).foregroundStyle(Tokens.destructive) }
      if model.full {
        Text(t("Open in full window")).frame(maxHeight: .infinity)
      } else {
        viewer(false).clipShape(.rect(cornerRadius: 14))
      }
      HStack {
        Text(model.status?.label ?? model.title).foregroundStyle(Tokens.mutedForeground)
        Spacer()
        if !model.full { actions }
      }
      if model.status?.update == true {
        Button {
          settings = true
        } label: {
          Text(t("Update available")).frame(minHeight: 44).contentShape(Rectangle())
        }
      }
      if let status = model.status, status.modePicker {
        Picker(
          t("Computer"), selection: Binding(get: { status.mode }, set: { model.act(.mode($0)) })
        ) {
          Text(t("Team")).tag("team")
          Text(t("Private")).tag("dedicated")
        }.pickerStyle(.segmented).disabled(model.busy != nil)
      }
    }
    .padding().background(Tokens.background).tint(Tokens.primary)
    .navigationTitle(model.title).navigationBarTitleDisplayMode(.inline).aboveBar()
    .navigationDestination(isPresented: $settings) {
      ComputerSettings(api: model.api, model: model.api.session.computers).aboveBar()
    }
    .fullScreenCover(isPresented: $model.full) {
      VStack {
        HStack {
          VStack(alignment: .leading) {
            Text(model.title).font(.subheadline.weight(.semibold)).lineLimit(2).fixedSize(
              horizontal: false, vertical: true)
            if model.status?.control == true {
              Text(t("You have control")).font(.caption).foregroundStyle(Tokens.success)
            }
          }
          Spacer()
          actions.fixedSize(horizontal: true, vertical: false)
          Button {
            model.full = false
          } label: {
            Image(systemName: "xmark").frame(width: 44, height: 44).contentShape(Rectangle())
          }.accessibilityLabel(t("Close computer"))
        }.padding(.horizontal)
        if let error = model.error { Text(error).foregroundStyle(Tokens.destructive) }
        viewer(true)
      }.background(Tokens.background).tint(Tokens.primary)
        .onChange(of: phase) { _, next in
          if next != .inactive { model.show(next == .active) }
        }
        .onChange(of: valid, initial: true) { if !valid { model.leave() } }
        .onDisappear { if model.full { model.show(false) } }
    }
    .onAppear {
      shown = true
      model.show(phase != .background)
    }
    .onDisappear {
      if !model.full {
        shown = false
        model.show(false)
      }
    }
    .onChange(of: phase) { _, next in
      if shown && next != .inactive { model.show(next == .active) }
    }
    .onChange(of: valid, initial: true) {
      if !valid {
        model.leave()
        dismiss()
      }
    }

  }

  @ViewBuilder private var actions: some View {
    Group {
      if let status = model.status {
        if status.control {
          if status.requested {
            Button(t("Skip")) { model.act(.release("skipped")) }
            Button {
              model.act(.release("done"))
            } label: {
              Text(t("I’m done")).foregroundStyle(Tokens.primaryForeground)
            }.buttonStyle(.borderedProminent)
          } else {
            Button(t("Release")) { model.act(.release(nil)) }
          }
        } else if status.takeControl {
          Button(t("Take control")) { model.act(.take) }
        }
      }
    }.buttonStyle(.bordered).controlSize(.large).font(.subheadline).disabled(model.busy != nil)
  }

  private func viewer(_ full: Bool) -> some View {
    ZStack {
      Tokens.card
      if let url = model.screen, let endpoint = model.api.session.endpoint,
        let engine = model.api.session.engine
      {
        ScreenSurface(model: model, url: url, engine: engine, endpoint: endpoint, full: full)
          .id(model.attempt)
      } else {
        VStack {
          if model.busy == .boot || model.busy == .watch || model.busy == .take {
            ProgressView(t("Booting {label}", ["label": model.title]))
          } else if let status = model.status {
            Text(status.placeholder)
          } else if model.error == nil {
            ProgressView()
          }
          if model.error != nil || (full && model.busy == nil && model.status?.state != "booting") {
            Button {
              model.act(.watch)
            } label: {
              Text(t("Try again.")).frame(minHeight: 44).contentShape(Rectangle())
            }
          }
        }.foregroundStyle(Tokens.mutedForeground)
        if !full && model.error == nil { OpenPreview(model: model) }
      }
    }.frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

private struct OpenPreview: View {
  let model: LiveComputer
  var body: some View {
    Button {
      model.act(.watch)
    } label: {
      Color.clear.contentShape(Rectangle())
    }
    .accessibilityLabel(t("Open computer")).disabled(model.busy != nil)
  }
}

private struct ScreenSurface: View {
  let model: LiveComputer
  let url: URL
  let engine: Engine
  let endpoint: Endpoint
  let full: Bool
  @State private var link = "connecting"
  @Environment(\.scenePhase) private var phase
  @Environment(\.accessibilityReduceMotion) private var reduced

  var body: some View {
    if link == "failed" {
      VStack {
        Text(t("Could not load the desktop. This device cannot reach the screen URL."))
          .multilineTextAlignment(.center)
        Button {
          model.act(.retry)
        } label: {
          Text(t("Try again.")).frame(minHeight: 44).contentShape(Rectangle())
        }.disabled(model.busy != nil)
      }.padding()
    } else {
      let active = full && link == "none" && model.status?.control == true && model.busy == nil
      ScreenPage(
        engine: engine, endpoint: endpoint, url: url,
        interactive: active,
        background: phase == .background, update: { link = $0 }, refresh: { model.poll(force: $0) }
      )
      .allowsHitTesting(active).accessibilityHidden(!active)
      if full && !active { Color.clear.contentShape(Rectangle()).onTapGesture {} }
      if link == "reconnecting" { Tokens.overlay }
      if link != "none" {
        HStack {
          if !reduced { ProgressView() }
          Text(link == "connecting" ? t("Connecting…") : t("Reconnecting"))
        }.padding().background(Tokens.card, in: Capsule())
      }
      if !full { OpenPreview(model: model) }
    }
  }
}

struct ComputerCard: View {
  let card: Row.Computer
  @Environment(\.shelf) private var shelf
  var body: some View {
    HStack {
      Image(systemName: "desktopcomputer").frame(width: 36, height: 36).background(
        Tokens.well, in: .rect(cornerRadius: 10))
      VStack(alignment: .leading) {
        Text(t("Computer")).font(.headline)
        Text(card.text).font(.subheadline).foregroundStyle(Tokens.mutedForeground).lineLimit(3)
      }
      Spacer()
      if let bot = card.open {
        Button {
          shelf?.route?.computer = bot
        } label: {
          Text(t("Open")).foregroundStyle(Tokens.primaryForeground)
        }
        .buttonStyle(.borderedProminent).tint(Tokens.primary).controlSize(.large)
        .accessibilityLabel(t("Open computer"))
      } else {
        let waiting = card.needsYou == true
        if waiting { Circle().frame(width: 6, height: 6) }
        Text(card.state).font(.caption).foregroundStyle(
          waiting ? Tokens.foreground : Tokens.mutedForeground)
      }
    }.padding().frame(maxWidth: Tokens.linkCard).background(
      Tokens.chatBot, in: .rect(cornerRadius: 20))
  }
}
