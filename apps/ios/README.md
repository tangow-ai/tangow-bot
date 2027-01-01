# Native iPhone experiment

An experiment, built from source and not released: Expo remains the shipping client. With an existing account it searches, reads and answers direct chats and groups in every space, with replies streamed as they are written, files, dictation, mentions and Your turn. See [the behavior inventory](BEHAVIORS.md) for the scope and [the comparison with Expo](../../docs/performance.md#compare-the-native-and-expo-iphone-apps) for what it is worth.

## Try it

It needs Xcode with an iOS 26 simulator or later, and a Tangow server that accepts sign-ups or an existing account. Boot one iOS 26 or later simulator before installing. If several are running, replace both occurrences of `booted` with the intended simulator ID. From the repository root:

```sh
pnpm install
cd apps/ios
pnpm bundle
xcodebuild build -scheme Tangow -configuration Release -destination 'generic/platform=iOS Simulator' ARCHS=arm64 CODE_SIGN_IDENTITY=- -derivedDataPath build
xcrun simctl install booted build/Build/Products/Release-iphonesimulator/Tangow.app
xcrun simctl launch booted org.example.native.Tangow
```

Or open `Tangow.xcodeproj` after `pnpm bundle` and run the shared Tangow scheme. Choose Server, then sign up or sign in with the server's HTTPS address, or `http://127.0.0.1` and its port for a server on this Mac.

For an iPhone build, select your team and set `APP_BUNDLE_ID` locally. Overriding `PRODUCT_BUNDLE_IDENTIFIER` on the command line gives both targets the same identifier. The App ID prefix must be known at build time. An unsigned build signed later has no prefix in its generated property lists. Use HTTPS for a public server. Choose Server before signing in or in Settings.

Bundle again after changing the engine or shared code.

## Checks

For offline checks, set `SIMULATOR` to the name or ID of a clean, dedicated iPhone simulator and run `pnpm verify`. This type-checks and bundles the engine and starts a loopback fixture on an available port for the UI tests. The journeys cover signing in and out, relaunching, switching spaces, searching, retrying a failed search, answering a conversation that loses its connection, answering a group until the person leaves it, replying and reacting to a message, and opening images and files. Arguments go to xcodebuild, as in `pnpm verify -only-testing:TangowUITests/Talking`. Use a disposable simulator because the app persists its session across launches.

For a device compilation check without signing, run
`xcodebuild build -scheme Tangow -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO`.

The app accepts HTTPS or local HTTP, including .local names and private IPv4 addresses. The origin, optional Cloudflare Access credentials and session token persist together in Keychain. Sign-out keeps the server and Access. Choosing another server checks it before signing out. The device remembers the selected space and folded sections per server and account. Home uses one spaces snapshot. Search and Settings follow Home, while each chat and its stream use the space from its own roster entry.

## Who does what

The engine is shared TypeScript running in JavaScriptCore, off the main thread. It holds each conversation, folds snapshots and events with `@tangow/core`, and returns only the rows that changed. It lays out Home's sections with `packages/core/src/inbox-spaces.ts`, as Expo does. It also takes link and table rules from `packages/chat-ui`, link cards and file names from `apps/mobile/lib`, the faces' proportions and poses from `apps/mobile/lib/clay-face.ts`, and the state of runs between two snapshots from `apps/web/src/lib/thread-events.ts`, so changing those files changes this app.

A bot's chat and a group's are one `Conversation`: its `Chat` says which, and the engine names the right target on the wire. In a group each row carries its speaker. A run or an author the events do not name makes the app read the page again. A reaction is a message that holds only an emoji. The engine draws the person’s own before the server has it, and lets go of it when an entry comes back with the same nonce.

Swift owns HTTP, the cutting of the event stream, reconnection, Keychain and everything on screen. Its local equivalents of Expo behavior are origin validation, bearer transport and session cleanup, foreground polling, the reconnection delays, Markdown layout, primary bot placement, preview fallback, mute state and calendar formatting.

The conversation is a `UICollectionView` with SwiftUI rows. A `LazyVStack` was tried first: it went blank when the field grew by a line. `ThreadLayout` keeps what is being read in place, and follows new words only from the end of the page. Each row watches its own content, so a streamed word draws one row again.

`Media` keeps the images and files a person has seen, one folder per server and account, until they sign out or the system needs the room. Their bytes go from the network to a file to a picture of the size drawn, off the main thread and never through the engine. Every row knows its height before its pictures arrive. `Shelf` opens an image or a file over the conversation. Bare JavaScriptCore has no `URL` or `TextEncoder`: `engine/platform.ts` puts in the little of them the shared code uses.

`Bar` draws Expo's tab bar over a `TabView` whose own bar is hidden, so the system still keeps each tab's place. `Place.tabs` lists the capsule's tabs. Every screen that scrolls calls `aboveBar()`, inside its navigation stack, to stay clear of it. XCUITest finds the bar with `app.bar`, not `tabBars`.

The bundle step takes section objects, still portraits and the bodies of live ones from `packages/avatars`, and colors from `@tangow/ui-tokens`. No remote avatars are loaded, and no messages are kept.

### Language

Use `t("Message {name}", ["name": name])` in Swift and `t("Message {name}", { name })` in the engine. Keep singular and plural keys separate. The bundle reads the mobile catalogs, fills gaps from `engine/native.ts` and checks French coverage. Swift looks up the resulting data locally. JavaScriptCore calls that same lookup when it builds rows. Leave names, messages and other server content as supplied.

The phone chooses permission text from `InfoPlist.strings` before the app can apply its saved language.

## Sharing from another app

The app embeds Share. It uses the same HTTP client and request builder. To keep JavaScriptCore out of the extension, Swift reads the spaces list and send receipt. Only the app migrates the installed session. Open it once after updating so Share can read the verified copy. The share sheet uses the system language, like Expo.

For a signed development build, set the project setting `APP_BUNDLE_ID` to the installed app’s bundle identifier and select the same signing team and App ID prefix as the installed build. Sign the app and its `.Share` extension with development certificates and profiles valid for the device. Both profiles must authorize the shared Keychain group `$(AppIdentifierPrefix)$(APP_BUNDLE_ID).session`. The app also needs its original private group first. A wildcard development profile works if its application identifier covers both bundle IDs and its Keychain wildcard covers both groups. Otherwise provide matching profiles for each target. No App Group or Siri entitlement is needed. See [Apple’s provisioning profile guide](https://developer.apple.com/documentation/technotes/tn3125-inside-code-signing-provisioning-profiles).
