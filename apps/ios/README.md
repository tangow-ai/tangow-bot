# Native iPhone experiment

This client lets existing accounts search, read and answer direct chats and groups in every space, with replies streamed as they are written. Expo remains the shipping client. See [the behavior inventory](BEHAVIORS.md) for the scope.

Install the workspace with pnpm. From this directory run `pnpm bundle` before opening the shared Tangow scheme in Xcode. Rebundle after changing the engine or shared code. The app requires iOS 26 or newer. Leave the team and signing identity out of the project and pass them to xcodebuild at build time.

For offline checks, set `SIMULATOR` to the name or ID of a clean, dedicated iPhone simulator and run `pnpm verify`. This type-checks and bundles the engine and starts a loopback fixture on an available port for the UI tests. The journeys cover signing in and out, relaunching, switching spaces, searching, retrying a failed search, answering a conversation that loses its connection, answering a group until the person leaves it, replying and reacting to a message, and opening images and files. Arguments go to xcodebuild, as in `pnpm verify -only-testing:TangowUITests/Talking`. Use a disposable simulator because the app persists its session across launches.

For a device compilation check without signing, run
`xcodebuild build -scheme Tangow -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO`.

The app accepts HTTPS or loopback HTTP. The server origin and bearer token persist together in Keychain. Sign out in Settings to change servers. The device remembers the selected space and folded sections per server and account. Home uses one spaces snapshot. Search and Settings follow Home, while each chat and its stream use the space from its own roster entry.

## Who does what

The engine is shared TypeScript running in JavaScriptCore, off the main thread. It holds each conversation, folds snapshots and events with `@tangow/core`, and returns only the rows that changed. It lays out Home's sections with `packages/core/src/inbox-spaces.ts`, as Expo does. It also takes link and table rules from `packages/chat-ui`, link cards and file names from `apps/mobile/lib`, the faces' proportions and poses from `apps/mobile/lib/clay-face.ts`, and the state of runs between two snapshots from `apps/web/src/lib/thread-events.ts`, so changing those files changes this app.

A bot's chat and a group's are one `Conversation`: its `Chat` says which, and the engine names the right target on the wire. In a group each row carries its speaker. A run or an author the events do not name makes the app read the page again. A reaction is a message that holds only an emoji. The engine draws the person’s own before the server has it, and lets go of it when an entry comes back with the same nonce.

Swift owns HTTP, the cutting of the event stream, reconnection, Keychain and everything on screen. Its local equivalents of Expo behavior are origin validation, bearer transport and session cleanup, foreground polling, the reconnection delays, Markdown layout, primary bot placement, preview fallback, mute state and calendar formatting.

The conversation is a `UICollectionView` with SwiftUI rows. A `LazyVStack` was tried first: it went blank when the field grew by a line. `ThreadLayout` keeps what is being read in place, and follows new words only from the end of the page. Each row watches its own content, so a streamed word draws one row again.

`Media` keeps the images and files a person has seen, one folder per server and account, until they sign out or the system needs the room. Their bytes go from the network to a file to a picture of the size drawn, off the main thread and never through the engine. Every row knows its height before its pictures arrive. `Shelf` opens an image or a file over the conversation. Bare JavaScriptCore has no `URL` or `TextEncoder`: `engine/platform.ts` puts in the little of them the shared code uses.

`Bar` draws Expo's tab bar over a `TabView` whose own bar is hidden, so the system still keeps each tab's place. `Place.tabs` lists the capsule's tabs. Every screen that scrolls calls `aboveBar()`, inside its navigation stack, to stay clear of it. XCUITest finds the bar with `app.bar`, not `tabBars`.

The bundle step takes section objects, still portraits and the bodies of live ones from `packages/avatars`, and colors from `@tangow/ui-tokens`. No remote avatars are loaded, and no messages are kept.
