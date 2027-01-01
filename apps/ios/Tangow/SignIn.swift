import SwiftUI

struct SignIn: View {
  enum Step { case welcome, login, signup, verify, forgot, sent }
  let session: Session
  @State private var step: Step
  @State private var email = ""
  @State private var password = ""
  @State private var name = ""
  @State private var reset: String?
  @State private var sent = false
  @State private var pending = false
  @FocusState private var focus: Field?
  enum Field { case name, email, password }

  init(session: Session) {
    self.session = session
    _step = State(initialValue: session.explicitLogin ? .login : .welcome)
  }

  private var address: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var screen: (scene: String, title: String, action: String) {
    switch step {
    case .welcome: ("welcome", t("Mold a bot.") + "\n" + t("Give it a job."), t("Sign up"))
    case .login: ("pave", t("Got the key?"), t("Sign in"))
    case .signup: ("signup", t("Grab some clay."), t("Create account"))
    case .verify:
      (
        "check", t("Check your email.") + "\n" + t("The clay will keep."),
        sent ? t("Sent") : t("Send again")
      )
    case .forgot: ("pave", t("Lost the key?"), t("Send reset link"))
    case .sent: ("pave", t("A new key is on its way."), t("Back to sign in"))
    }
  }

  private var disabled: Bool {
    switch step {
    case .login, .signup: session.server.isEmpty || address.isEmpty || password.isEmpty
    case .forgot: reset == nil || address.isEmpty
    case .verify: sent
    default: false
    }
  }

  private func go(_ next: Step) {
    focus = nil
    password = ""
    sent = false
    session.clearAuthError()
    step = next
    if next == .verify || next == .sent {
      AccessibilityNotification.Announcement(screen.title).post()
    }
  }

  private func submit() {
    guard !disabled, !pending, !session.busy else { return }
    focus = nil
    if step == .welcome {
      go(.signup)
      return
    }
    if step == .sent {
      go(.login)
      return
    }
    pending = true
    let server = session.server
    Task {
      defer { pending = false }
      switch step {
      case .login:
        if await session.authenticate(server: server, email: address, password: password, name: nil)
        {
          go(.verify)
        }
        if session.signedIn { password = "" }
      case .signup:
        if await session.authenticate(
          server: server, email: address, password: password, name: name)
        {
          go(.verify)
        }
        if session.signedIn { password = "" }
      case .forgot:
        if let reset, await session.mail(address, reset: reset) { go(.sent) }
      case .verify: sent = await session.mail(address, reset: nil)
      default: break
      }
    }
  }

  var body: some View {
    StartFrame(
      title: screen.title, scene: Clay(scene: screen.scene), label: screen.action,
      status: session.error
        ?? (session.server.isEmpty && step != .welcome ? t("Enter a server URL") : nil),
      outline: step == .verify, busy: pending, disabled: disabled,
      submit: submit
    ) {
      switch step {
      case .signup, .login, .forgot:
        if step == .signup {
          TextField(t("Name"), text: $name).textContentType(.name).focused($focus, equals: .name)
            .submitLabel(.next).onSubmit { focus = .email }
        }
        TextField(t("Email"), text: $email).textContentType(.emailAddress).keyboardType(
          .emailAddress
        )
        .textInputAutocapitalization(.never).autocorrectionDisabled().focused(
          $focus, equals: .email
        )
        .overlay {
          if session.error == t("This email already has an account.")
            || session.error == t("This email can't sign up on this server.")
          {
            RoundedRectangle(cornerRadius: Tokens.linkRadius).strokeBorder(Tokens.foreground)
          }
        }
        .submitLabel(step == .forgot ? .go : .next)
        .onSubmit { if step == .forgot { submit() } else { focus = .password } }
        if step != .forgot {
          SecureField(t("Password"), text: $password)
            .textContentType(step == .signup ? .newPassword : .password)
            .overlay {
              if session.error == t("Wrong email or password.")
                || session.error == t("Password is too short")
              {
                RoundedRectangle(cornerRadius: Tokens.linkRadius).strokeBorder(Tokens.foreground)
              }
            }
            .focused($focus, equals: .password).submitLabel(.go).onSubmit(submit)
        }
      case .verify:
        Text(t("Open the link sent to {email}.", ["email": address])).foregroundStyle(
          Tokens.mutedForeground)
      case .sent:
        Text(t("If {email} has an account, the link is in its inbox.", ["email": address]))
          .foregroundStyle(Tokens.mutedForeground)
      case .welcome: EmptyView()
      }
    } links: {
      switch step {
      case .welcome: link(t("Sign in"), .login)
      case .login:
        if reset != nil { link(t("Forgot password?"), .forgot) }
        link(t("Sign up"), .signup, t("Don’t have an account?"))
      case .signup: link(t("Sign in"), .login, t("Already have an account?"))
      case .forgot: link(t("Back to sign in"), .login)
      case .verify: link(t("Use another email"), .signup)
      case .sent: EmptyView()
      }
    } corner: {
      ServerButton(session: session)
    }
    .disabled(pending || session.busy)
    .task(id: session.serverRevision) {
      reset = nil
      let url = await session.recoveryURL()
      if !Task.isCancelled { reset = url }
    }
    .task(id: sent) {
      guard sent else { return }
      do {
        try await Task.sleep(for: .seconds(2))
        sent = false
      } catch {}
    }
  }

  private func link(_ title: String, _ next: Step, _ prompt: String? = nil) -> some View {
    HStack(spacing: 5) {
      if let prompt { Text(prompt).foregroundStyle(Tokens.mutedForeground) }
      Button {
        go(next)
      } label: {
        Text(title).underline().frame(minHeight: 44)
      }
    }.font(.subheadline).lineLimit(1).minimumScaleFactor(0.75)
  }
}
