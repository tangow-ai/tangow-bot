import SwiftUI

@MainActor @Observable final class AccountState {
  let memories = AccountMemory()
  var photo: UIImage?
  var photoError: String?
  var saving = false
  var changing = false
  var deleting = false
  var failure: String?
  var updated = false
  private var revision = 0

  func load(_ session: Session) async {
    guard !saving else { return }
    revision += 1
    let before = revision
    do {
      let data = try await session.auth(self, "get-session")
      let json = try JSONSerialization.jsonObject(with: data) as? [String: Any]
      guard before == revision, let user = json?["user"] as? [String: Any] else { return }
      photo = (user["image"] as? String).flatMap(Self.decode)
    } catch {}
  }

  nonisolated static func decode(_ value: String) -> UIImage? { decode(value, edge: 128) }

  nonisolated static func decode(_ value: String, edge: Int) -> UIImage? {
    guard value.utf8.count <= 32768,
      let prefix = ["jpeg", "webp", "png"].map({ "data:image/" + $0 + ";base64," }).first(
        where: value.hasPrefix),
      let bytes = Data(base64Encoded: String(value.dropFirst(prefix.count))),
      let source = CGImageSourceCreateWithData(bytes as CFData, nil),
      let cg = CGImageSourceCreateThumbnailAtIndex(
        source, 0,
        [
          kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceCreateThumbnailWithTransform: true,
          kCGImageSourceThumbnailMaxPixelSize: edge,
        ] as CFDictionary)
    else { return nil }
    return UIImage(cgImage: cg)
  }

  func save(_ session: Session, image: UIImage?) async {
    guard !saving, session.account === self else { return }
    saving = true
    revision += 1
    photoError = nil
    defer { saving = false }
    var value: Any = NSNull()
    var preview: UIImage?
    if let image {
      let side = min(image.size.width, image.size.height)
      guard side > 0 else {
        photoError = t("That image could not be read")
        return
      }
      let scale = 128 / side
      let format = UIGraphicsImageRendererFormat()
      format.scale = 1
      let small = UIGraphicsImageRenderer(size: CGSize(width: 128, height: 128), format: format)
        .image { _ in
          let w = image.size.width * scale
          let h = image.size.height * scale
          image.draw(in: CGRect(x: (128 - w) / 2, y: (128 - h) / 2, width: w, height: h))
        }
      guard let data = small.jpegData(compressionQuality: 0.8) else {
        photoError = t("That image could not be read")
        return
      }
      let encoded = "data:image/jpeg;base64," + data.base64EncodedString()
      guard let result = Self.decode(encoded) else {
        photoError = t("That image is too detailed to store, try a simpler one")
        return
      }
      preview = result
      value = encoded
    }
    do {
      _ = try await session.auth(self, "update-user", ["image": value])
      photo = preview
    } catch { photoError = t("Could not update your photo") }
  }

  func submit(_ session: Session, current: String, replacement: String? = nil) async {
    guard !changing, !deleting, !current.isEmpty, session.account === self else { return }
    failure = nil
    changing = replacement != nil
    deleting = !changing
    defer {
      changing = false
      deleting = false
    }
    do {
      if let replacement {
        _ = try await session.auth(
          self, "change-password",
          [
            "currentPassword": current, "newPassword": replacement, "revokeOtherSessions": true,
          ])
        updated = true
      } else {
        let data = try await session.auth(self, "delete-user", ["password": current])
        guard
          (try JSONSerialization.jsonObject(with: data) as? [String: Any])?["success"] as? Bool
            == true
        else { throw Failure.server }
        await session.logout(revoke: false)
      }
    } catch Failure.wrongPassword {
      failure = t("Wrong email or password.")
    } catch Failure.unauthorized {
      if session.account === self { await session.logout(revoke: false) }
    } catch {
      if changing, let notice = session.passwordNotice {
        failure = notice
      } else if deleting, (error as? URLError)?.code == .timedOut {
        await session.refresh(again: true)
        failure = t("The request timed out. Check the result before trying again.")
      } else {
        failure = changing ? t("Could not change password") : t("Could not delete account")
      }
    }
  }
}

struct ProfilePage: View {
  let session: Session
  let profile: SettingsModel.Profile
  let account: AccountState
  @Environment(\.dynamicTypeSize) private var size
  @State private var picking = false
  @State private var changing = false
  @State private var showSuccess = false
  @State private var password = ""
  @State private var confirm = false

  var body: some View {
    Form {
      Section(t("Profile photo")) {
        let layout =
          size.isAccessibilitySize
          ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
        layout {
          if let photo = account.photo {
            Image(uiImage: photo).resizable().scaledToFill().frame(width: 56, height: 56).clipShape(
              Circle())
          } else {
            Text(profile.initials).font(.headline).padding().background(
              Tokens.background, in: Circle())
          }
          VStack(alignment: .leading) {
            Text(profile.displayName).bold()
            if let email = profile.email { Text(email).foregroundStyle(.secondary) }
          }
        }
        if account.saving { ProgressView() }
        Button(account.photo == nil ? t("Add photo") : t("Change photo")) { picking = true }
        if account.photo != nil {
          Button(t("Remove"), role: .destructive) {
            Task { await account.save(session, image: nil) }
          }
        }
        if let message = account.photoError { Text(message).foregroundStyle(Tokens.destructive) }
      }.disabled(account.saving)
      Section {
        Toggle(isOn: Binding(get: { session.debugMode }, set: { enabled in
          Task { await session.setDebug(enabled) }
        })) {
          Text(t("Debug mode"))
          Text(t("Show agent steps."))
        }.disabled(session.switchingDebug).tint(Tokens.primary)
      }
      Button(t("Change password")) {
        account.failure = nil
        changing = true
      }
      Section(t("Delete account")) {
        SecureField(t("Current password"), text: $password).textContentType(.password)
          .onChange(of: password) { account.failure = nil }
        if !changing, let error = account.failure {
          Text(error).foregroundStyle(Tokens.destructive)
        }
        if account.deleting { ProgressView() }
        Button(t("Delete account"), role: .destructive) { confirm = true }.disabled(
          password.isEmpty)
      }
    }
    .disabled(account.deleting || account.changing)
    .tint(Tokens.primary).navigationTitle(t("Your account"))
    .task { await account.load(session) }
    .sheet(isPresented: $picking) {
      PhotoPicker { image in
        picking = false
        if let image { Task { await account.save(session, image: image) } }
      }
    }
    .sheet(
      isPresented: $changing,
      onDismiss: {
        account.failure = nil
        showSuccess = account.updated
        account.updated = false
      }
    ) { PasswordPage(session: session, account: account) }
    .alert(t("Password updated"), isPresented: $showSuccess) {}
    .alert(t("Delete your account?"), isPresented: $confirm) {
      Button(t("Cancel"), role: .cancel) {}
      Button(t("Delete account"), role: .destructive) {
        let value = password
        password = ""
        Task { await account.submit(session, current: value) }
      }
    } message: {
      Text(
        t(
          "This permanently deletes your account, bots, conversations, memories, files, and saved connections. This cannot be undone."
        ))
    }
  }
}

private struct PasswordPage: View {
  let session: Session
  let account: AccountState
  @Environment(\.dismiss) private var dismiss
  @State private var current = ""
  @State private var next = ""
  @State private var confirmation = ""
  var body: some View {
    NavigationStack {
      Form {
        SecureField(t("Current password"), text: $current).textContentType(.password)
        SecureField(t("New password"), text: $next).textContentType(.newPassword)
        SecureField(t("Confirm password"), text: $confirmation).textContentType(.newPassword)
        if let error = account.failure { Text(error).foregroundStyle(Tokens.destructive) }
        Button(t("Change password")) {
          guard next == confirmation else {
            account.failure = t("Passwords do not match")
            return
          }
          let old = current
          let value = next
          current = ""
          next = ""
          confirmation = ""
          Task {
            await account.submit(session, current: old, replacement: value)
            if account.updated { dismiss() }
          }
        }.disabled(current.isEmpty || next.utf16.count < 8 || confirmation.isEmpty)
      }
      .tint(Tokens.primary).navigationTitle(t("Change password")).navigationBarTitleDisplayMode(
        .inline
      )
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(t("Cancel")) { dismiss() } } }
      .disabled(account.changing)
    }.interactiveDismissDisabled(account.changing)
  }
}

private struct PhotoPicker: UIViewControllerRepresentable {
  let picked: (UIImage?) -> Void
  func makeCoordinator() -> Coordinator { Coordinator(picked) }
  func makeUIViewController(context: Context) -> UIImagePickerController {
    let picker = UIImagePickerController()
    picker.sourceType = .photoLibrary
    picker.allowsEditing = true
    picker.delegate = context.coordinator
    return picker
  }
  func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}
  final class Coordinator: NSObject, UINavigationControllerDelegate, UIImagePickerControllerDelegate
  {
    let picked: (UIImage?) -> Void
    init(_ picked: @escaping (UIImage?) -> Void) { self.picked = picked }
    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { picked(nil) }
    func imagePickerController(
      _ picker: UIImagePickerController,
      didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
      picked(info[.editedImage] as? UIImage)
    }
  }
}
