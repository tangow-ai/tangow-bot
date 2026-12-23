# Native iPhone experiment

This client supports existing accounts and read-only direct chats in the default space. Expo remains the shipping client. See [the behavior inventory](BEHAVIORS.md) for the scope.

Install the workspace with pnpm. From this directory run `pnpm bundle` before opening the shared Tangow scheme in Xcode. Rebundle after changing the engine or shared code. The app requires iOS 26 or newer. Leave the team and signing identity out of the project and pass them to xcodebuild at build time.

For offline checks, set `SIMULATOR` to the name or ID of a clean, dedicated iPhone simulator and run `pnpm verify`. This type-checks and bundles the engine and starts a loopback fixture on an available port for the UI test. The journey signs in, relaunches and signs out. Use a disposable simulator because the app persists its session across launches.

For a device compilation check without signing, run
`xcodebuild build -scheme Tangow -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO`.

The app accepts HTTPS or loopback HTTP. Only the server origin and bearer token persist, together in Keychain. Sign out from the Home toolbar to change servers.

The engine reuses the contract and sidebar grouping. Local equivalents of Expo behavior are origin validation, bearer transport and session cleanup, foreground polling, primary bot exclusion, preview fallback, mute state and calendar formatting. SwiftUI owns navigation, typography and accessibility. The bundle step takes still portraits from the shared notification assets. No remote avatars or message cache are loaded.
