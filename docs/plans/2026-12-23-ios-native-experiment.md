# Experimental native iOS client

Status: approved. Step 0 (baseline) is done and the maintainer chose to build v1: see section 12, which replaces anything above it that disagrees.

## Goal

Answer one question with evidence: is a native SwiftUI client better than the Expo app by enough to justify a second client?

Expo stays the mobile app. This port lives in `apps/ios`, runs only in the simulator, is never released, and can be removed in one commit. The keyboard and search lag that prompted the question is already fixed in Expo, so the comparison is against today's Expo app. "Not worth it" is a valid result.

## Decisions

| Topic | Decision |
| --- | --- |
| v1 | Sign in, conversation list, one-to-one bot conversation with streaming, composer, Search tab |
| Source of truth | The shared TypeScript runs inside JavaScriptCore. Swift owns network, Keychain and UI |
| OpenAPI generation | Tried, works, rejected for v1 |
| Swift dependencies | None |
| Xcode project | Small committed `.xcodeproj` with synchronized folders, simulator only, no team |
| CI | No iOS job, nothing Turbo or CI runs |
| Delivery | A baseline measurement first, then four dependent slices, two models alternating code and review |

## 1. Scope

**In v1**

- **Sign in** with server URL, email and password. Sign out.
- **Conversation list:** one-to-one bot conversations of the default space, in the shared order and sections, with unread state. Refreshes every 5 s, like Expo (`apps/mobile/components/home/inbox-provider.tsx`).
- **Conversation:** latest page (up to 200 log entries), streamed replies, basic Markdown, mark as read.
- **Composer:** multiline text and Send.
- **Search tab:** focused field, results, opening a bot conversation at its latest messages. Same endpoint and 200 ms delay as Expo's `search.tsx`.

Search is in because its lag is part of the question. Basic Markdown is in because without it the scroll comparison would not show the same content in both apps.

**Never hidden:** content v1 cannot draw (approval, question, widget, image, file) becomes one row, "Open Tangow to see this". Otherwise a bot waiting for a decision would look idle.

**Out of v1:** messages older than the latest page, groups, switching spaces, answering cards, files, attachments, mentions, slash commands, dictation, Smart Reply, stopping a run, reactions, reply, edit, voice, computer, Library, Your turn, onboarding, sign-up, password reset, Cloudflare Access, LAN servers over http, push, extensions, offline cache, translations, iPad, physical devices, distribution.

## 2. One source of truth

### Why a generated Swift client is not enough

`threads/get` returns a session log, not messages (`ThreadSnapshotSchema`, `packages/contracts/src/domain.ts`). Every client folds it into rows with `projectThreadView` and its helpers in `packages/core/src/session-log`, about 1,700 lines. A generated client would give Swift the types of the log and still leave that logic to be ported by hand: the second source of truth `AGENTS.md` forbids.

### Decision

A small `apps/ios/engine/engine.ts` imports the shared packages and is bundled into one local file, run by the system's JavaScriptCore on one background actor. Nothing is downloaded or evaluated at runtime.

```
Swift                                   engine.js
HTTP, SSE framing, Keychain   -- raw JSON -->     state + @tangow/core
SwiftUI, keyboard, scrolling  <-- view models --  changed rows, order
```

| Engine function | Reuses |
| --- | --- |
| `request(name, input)`: path and body | input types inferred from `appContract` |
| `inbox(json)`: rows and sections | `groupBotsForSidebar` |
| `openThread`, `refreshThread` | `threadEntriesOf`, `withRefreshedEntries`, `projectThreadView` |
| `event(json)`: one stream event | `applyEntryEvent`, `reduceProgressLayer` |
| `search(json)`: result rows | `searchHitThreadTarget` |

- **API types:** requests and responses are typed with oRPC's inferred router types over `appContract`, so a contract change breaks the engine's type check. Swift declares no API type. It decodes about eight small view models, and a test decodes real engine output into them.
- **Design tokens:** a script generates `Tokens.swift` from `@tangow/ui-tokens`, only the slots used, following `apps/mobile/lib/share-extension-tokens.ts`.
- **Generated files** are ignored by Git and rebuilt by one command.

**Logic the port does write itself:**

- **Stream retry loop**, in Swift, about 25 lines. The shared one needs timers and `AbortSignal`, which JavaScriptCore lacks.
- **"Bot is working" flag**, in the engine, about ten lines. Expo's version is private to its `api.ts`.
- **Changed rows**, in the engine, by comparing each row's serialized form. Expo's helpers for this are also private to its `api.ts`.
- **Markdown layout**, in SwiftUI. Foundation parses it; the port lays out only headings, paragraphs, lists and code.

Moving any of these into `packages/core` is not worth touching the real app for an experiment.

### Wire protocol

Observed on a real `RPCHandler` with the real contract:

- `POST /rpc/<path>` with `{"json": <input>}`. Success and errors both come back under `json`.
- Dates are ISO strings. No special types are declared, so the engine rejects a non-empty `meta` instead of misreading it.
- `threads/subscribe` is a server-sent event stream. Swift splits frames on raw bytes, because `AsyncLineSequence` drops the empty lines that end a frame.
- On a dropped stream, refetch the snapshot, wait 250 ms doubling to 5 s, and resubscribe from its cursor.

### Why OpenAPI is rejected

oRPC's own generator (1.15.0) describes bare bodies, not the `{"json"}` envelope this server speaks, so it needs a second server handler or a custom document. Swift OpenAPI Generator (1.14.4) then writes about 36,900 lines for eight procedures and adds four dependencies. The fold would still have to be ported. If the experiment becomes a real app, generation is worth another look for the simple endpoints.

## 3. Authentication and secrets

- **Sign in** through `/api/auth/sign-in/email` with `Origin: tangow://`, as Expo does. Later requests use `Authorization: Bearer`.
- **No cookies, no cache:** an ephemeral session with cookie storage off. The server prefers a cookie over the bearer token (`sessionHeaders`, `apps/api/src/app.ts`), so a stored cookie would silently win.
- **Keychain:** one item holds `{origin, token}` together, so a token can never go to another server. `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`, never synced.
- **Transport:** `https`, and `http` for loopback only. Redirects are refused. Requests time out after 8 s, as in Expo.
- **Changing server** requires signing out.
- **Sign out** first cancels requests and streams and drops the engine, then deletes the Keychain item. The sign-in form becomes available immediately while the app revokes the in-memory token in the background (best effort). A failed read keeps the item and retries on activation. A failed deletion shows an error, and the person can sign out again. A 401 does the same without the server call.
- **Repository:** the URL field starts empty. No address, token, account, Team ID or local path is committed. Tokens, passwords and message text are never logged. Remote images are never loaded.

## 4. Build, tests and isolation

```
apps/ios/
  package.json, tsconfig.json, README.md
  engine/             engine.ts, fixtures.ts, bundle.ts
  Tangow.xcodeproj/   project and one shared scheme
  Tangow/             Swift app
  TangowTests/        unit tests
  TangowBench/        measurement (slice 4)
```

- **Project:** synchronized folders, so adding a Swift file does not touch the project file. iOS 26 minimum, `iphonesimulator` only, ad hoc signature, no `DEVELOPMENT_TEAM`, a neutral bundle identifier of its own so both apps install side by side. XcodeGen would be a tool to install for about 50 lines.
- **Commands:** `bundle` writes the generated files. `verify` runs the type check, `bundle`, then `xcodebuild test` on a simulator passed by name.
- **Tests:** deterministic and offline, run against the real bundled engine. They cover the Swift/engine boundary, stream framing (split UTF-8, keepalives, errors), and the session (Keychain round trip, URL rules, refused redirect, no cookie, 401). The fold is already tested in `packages/core`.

**CI isolation**

| Tool | Effect of `apps/ios` | Action |
| --- | --- | --- |
| pnpm | `apps/*` makes it a workspace package | commit the lockfile change |
| Turbo | runs scripts named `generate`, `build`, `check`, `test`, `dev` | use none of these names |
| Biome | checks the TypeScript and JSON | keep them formatted |
| Vitest, EAS, release | not matched | nothing |
| Docker | `infra/compose/Dockerfile` lists workspace manifests and would not list this one | nothing: a frozen install with only the listed manifests was tested and passes, and two packages are already missing from the list |
| Git | Xcode user data contains the machine's user name | ignore `xcuserdata`, the build folder and generated files before creating the project |
| Affected web E2E | an unknown folder forces the full suite (`packages/testkit/src/e2e-affected.ts`) | add `ios` to the optional folders, with a test. Slices 2 to 4 compare against the feature branch. The lockfile change still forces one full run in slice 1 and one in the feature PR |

A contract change can therefore break the port unnoticed until `verify` runs. That is intended: an experiment must not block product work.

## 5. Measurement

**Baseline first.** Before any app code, measure today's Expo app and a throwaway SwiftUI screen with one text field and a search tab, which is the best native can do. If Expo is already so close to that floor that no threshold below can be reached, the maintainer decides whether the port is still worth building, for example to judge how it feels.

**Same conditions for both apps:** one local API with synthetic data and the scripted runtime, a thread of 200 text and Markdown messages, Release builds from the same commit, one dedicated iOS 26.5 simulator, one app running at a time, alternating Expo, native, native, Expo. Account setup follows `mobile-screenshots.ts`, which signs up by request and turns off the password prompt that would interrupt the driver.

**Same instruments:** one XCUITest driver performs the same gestures. One probe of about 40 lines, injected into both apps at launch, logs touches, keyboard notifications and main-thread frame gaps. Neither app contains measurement code. Every sample checks its end state, and failures are reported.

| Interaction | Metric | Samples per app |
| --- | --- | --- |
| Keyboard, first open after launch | touch to `willShow` and `didShow`, longest frame gap | 10 launches |
| Keyboard, later opens | same | 10 |
| Scroll, 200 messages | hitch time per second, longest gap | 10 runs of 4 flicks |
| Search tab, first visit | touch to `willShow` and `didShow`, longest gap | 10 launches |
| Search typing | longest gap over 8 characters | 10 runs |

Report the median, the raw values and failures, plus one screen recording per app, since frame gaps do not reveal blank rows or a composer trailing the keyboard. If a median lands near a threshold, rerun that interaction with 30 samples. The harness is proven first with a deliberate 300 ms block it must detect.

**Thresholds, fixed before measuring, on medians.** Native has a meaningful advantage if the keyboard or search opens at least 100 ms faster, or hitch time is lower by at least 5 ms/s. A regression is the same gap in the other direction, and cancels the advantage.

Without an advantage, the recommendation is to keep Expo and stop. An advantage leads to a device test before any decision to invest.

**Limits.** A simulator shows large relative differences and main-thread stalls caused by app code. It says nothing about device speed, heat, memory, battery or 120 Hz. v1 also does less than Expo, so its numbers are a best case. The report counts the cost too: lines of Swift, duplicated logic, missing features.

## 6. Slices

Each slice is one PR into `feature/ios-native` that leaves the branch green. The PR names who coded and who reviewed. UI slices include simulator screenshots in light and dark.

| Step | Codes | Reviews | Goal |
| --- | --- | --- | --- |
| 0. Baseline, no PR | Opus 5.6 | Astra 6.3 | Expo and native floor numbers, thrown away except the results |
| 1. Foundation | Astra 6.3 | Opus 5.6 | Project, engine, CI isolation, sign-in, conversation list |
| 2. Conversation | Opus 5.6 | Astra 6.3 | Read, stream and send |
| 3. Search | Astra 6.3 | Opus 5.6 | Search tab with the keyboard ready |
| 4. Measurement | Opus 5.6 | Astra 6.3 | Reproducible comparison, verdict, the single `CHANGELOG.md` entry |

**Step 0.** Runs outside the repository. It also proves that the probe injects into the Expo Release build and that the driver finds its composer and Search tab, on which the whole measurement rests. If either fails, redesign the measurement before building the app. The maintainer decides on the results before slice 1 starts.

**Slice 1.** Verified by `verify`, `pnpm lint`, `pnpm check`, unit tests, a manual sign-in, relaunch and sign-out against a seeded local API, and a search of the diff for identifying data. Rows are not tappable yet.

**Slice 2.** Opens at the bottom and follows new text only when already there. A failed send puts the text back in the field, and a retry reuses the same `clientNonce`, which the server deduplicates. The sent message comes from the stream, with no optimistic copy to reconcile. The list is a `LazyVStack`. The probe runs once as soon as a thread opens, to catch a scroll problem early. Verified by `verify` and a manual pass that restarts the server mid-reply.

**Slice 3.** Uses the system search tab. An older response never replaces a newer one, with a test.

**Slice 4.** Moves only the message-seeding loop of `desktop-performance.ts` into a shared helper. Results and limits go to `docs/performance.md`. No tuning of either app after seeing the numbers.

## 7. Risks

1. **The engine blurs the question.** Data still goes through JavaScript, off the main thread, so this measures native UI, not an all-Swift app. The reported lag was in the UI, and rewriting the shared logic is the cost to avoid.
2. **JavaScript on a device** has no JIT for third-party apps, so the engine may be much slower than in the simulator. Any device test must check it.
3. **Scroll position** in a `LazyVStack` while a reply grows. Tested in slice 2; `UICollectionView` is the fallback.
4. **An unfair comparison**, because v1 does less. Limited by identical content, fixed thresholds and an explicit best-case label.
5. **Silent contract drift**, since CI does not build the port. `verify` runs in each slice and after each merge of `main`.
6. **Scope growth.** Any addition must be needed to answer the question.

## 8. If the result is negative

Recommend not merging the app into `main`: keep the report, close the feature PR.

## 9. Evidence so far

Run in a temporary directory, on synthetic data:

- The engine works in an iOS 26.5 simulator Release build: 20 to 25 ms to start, 4 to 5 ms to load 200 entries, 0.2 ms median per streamed event at 200 entries and 0.8 ms at 1,000. The bundle is 492 KB minified.
- The contracts entry point pulls in oRPC code that crashes JavaScriptCore. Treating the workspace packages as side-effect free removes it, and the bundle script fails if it comes back.
- The wire format, both OpenAPI attempts, the committed project format, the Keychain settings, probe injection into a native Release build, and the system search tab opening the keyboard were all tried and work as described.

Not yet proven: probe injection into Expo, which step 0 settles.

## 10. How the two plans were merged

Two plans were written independently. Both chose the shared TypeScript in JavaScriptCore over generated or hand-written Swift, the same v1, a committed project, no CI job and the same Keychain class.

| Difference | Kept |
| --- | --- |
| Three or four slices | Four, so each stays small and coding alternates evenly |
| Generated Swift call per procedure, or one typed `request` in the engine | The typed `request`: no generator to maintain |
| Validate responses with Zod in the engine | No. The server owns validation and Expo does not do it either |
| `https` only, or loopback `http` too | Loopback allowed. A local TLS fixture adds work and proves nothing |
| No package manifest, or a private one | A private one, so shared packages resolve normally |
| Number of samples | 10, with 30 only for a close result |
| Stop early if the foundation fails | Kept, as step 0 |

## 11. Independent review

`founding-engineer` verdict: simplify, with the architecture judged proportionate and JavaScriptCore judged the right departure from a generated Swift client.

| Recommendation | Outcome |
| --- | --- |
| Measure Expo and a native floor before building | Accepted: step 0 |
| Drop older pages and the 1,000-message case. Both apps open on one page of 200 entries, and Expo loads more only on a tap | Accepted |
| 10 samples, medians only, clear definition of a regression | Accepted |
| Drop response size limits and the Keychain deletion retry flow | Accepted |
| Ignore Xcode user data, neutral bundle identifier, compare slices against the feature branch, reuse the mobile account setup, list all duplicated logic | Accepted |
| Add the package manifest to the Dockerfile, or verify it is unnecessary | Verified unnecessary, no change |

## 12. After step 0: build v1, test first

### Baseline result

Simulator medians, today's Expo app against a throwaway SwiftUI app that does almost no work:

| Interaction | Expo | Best native floor | Needed for an advantage |
| --- | --- | --- | --- |
| Keyboard, first open, touch to `willShow` | 161 ms | 166 ms | 100 ms faster |
| Keyboard, later open | 133 ms | 138 ms | 100 ms faster |
| Search tab, ordinary tab | 178 ms | 168 ms | 100 ms faster |
| Scroll, hitch time | 0.0 ms/s | 0.0 ms/s | 5 ms/s lower |

No advantage threshold is reached. The system search tab is a regression: its keyboard finishes opening 186 ms later than Expo's, even with the keyboard loaded at launch. A second model recomputed every median from the raw logs and found no mismatch. The numbers cover light content, a fast desktop chip and the main thread only, so they say nothing about a phone, heavy conversations or how the app feels.

### Decision

The goal is wider than the keyboard: a client that is smoother and feels native throughout. That is judged in the hand, so v1 is built and tried on an iPhone beside the Expo app. A gain is not assumed, and "not worth it" stays a valid result.

| Topic | Change |
| --- | --- |
| Devices | v1 also runs on the maintainer's iPhone, installed from Xcode's command line. Team and identity are passed at build time and never committed. The bundle identifier differs from the real app's |
| Native feel | Part of v1: system tab bar, navigation stack, edge swipe back, standard menus, transitions, haptics, Dynamic Type, VoiceOver, light and dark. System components before custom ones |
| Search tab | Slice 3 compares the system search tab with an ordinary tab and keeps the faster one that still feels right |
| Step 4 | Adds the iPhone: a tour of launch, navigation, lists, conversation under load, keyboard and Search on both apps with the same data, then the maintainer's own trial |

### Test first

Every slice follows the same loop, so no existing behavior is forgotten by accident:

1. **List.** Before any code, read the Expo screens the slice replaces, their helpers, tests and Maestro flows. Write each behavior a person can observe in `apps/ios/BEHAVIORS.md`: normal, empty, loading, error, offline, long text, accessibility, dark mode.
2. **Decide.** Each line is either in this slice, in a named later slice, or left out with a reason. The reviewer checks the list against the Expo source before reading the code.
3. **Red.** Write the test for a behavior and see it fail for the expected reason.
4. **Green, then clean up.** Write the least code that passes, then simplify.
5. **Trace.** Each line in the slice names its test. A behavior no automated test can prove, such as how a gesture feels, names its manual check instead.

Tests check behavior through the public boundary, not internals, with the real bundled engine and a local fake server. Logic already tested in `packages/core` is not tested again. A few XCUITest journeys cover what unit tests cannot: sign in, open, send, search, sign out. `test-audit` runs on each slice.

## 13. After the first trial on the iPhone: Home like Expo's

v1 was installed on the maintainer's iPhone. The first reaction was not about fluidity: the tab bar and the bot list do not look like Tangow, and groups, settings and spaces are missing. Comparing by hand makes no sense while Home looks like another app, so these come before the measurement session. This section replaces "Out of v1" in section 1 for the items below.

| Slice | Content | Codes, reviews |
| --- | --- | --- |
| 4. Home's look | Expo's tab bar (the primary bot's round button beside a glass capsule of icons), background, header with the avatar, one-line rows on cards, section headers with their object, sections folded and kept on the device | Opus, Astra |
| 5. Settings | The page behind the avatar: name, email, server, action confirmations, archived bots and groups, sign out | Astra, Opus |
| 6. Groups | Groups in the list and in Search, and a group's conversation: each sender's name and portrait, reading, streaming, text and Send | Opus, Astra |
| 7. Spaces | The current space's name in the header, a menu and a swipe between spaces with their dots, a chat opened in its own space | Astra, Opus |
| 8. Verdict | Section 6's step 4, now slice 12 of section 14 | Opus, Astra |

Slices 4 and 5 start together: Settings opens from the current account menu until the avatar lands. The iPhone build is refreshed after each merge, and the maintainer can stop at any of them.

**Rules**

- Looks follow Expo; behavior stays the system's: scrolling, back swipe, menus, sheets, haptics, Dynamic Type, VoiceOver. The custom bar has to rebuild what the system bar gave: selected state, tab roles for VoiceOver, a second tap that returns to the start, the keyboard sliding over it and the safe area.
- The shared TypeScript decides order, zones, folds and unread state. The pure half of `apps/mobile/lib/inbox-spaces.ts` moves to `packages/core` with its tests, and Expo imports it from there. It is the one change to shared code, behaves the same for Expo and is worth keeping if the experiment is deleted, so it is an exception to section 2 and to "removed in one commit".
- `spaces/list` already returns every space, so changing space needs no new read. Each request, the stream included, names its conversation's space.
- No icon or row leads nowhere. The bar shows Home and Search until the other tabs exist.

**Left out on purpose:** All spaces, the pager's endless loop, the menus on section headers, and notification settings, which Expo shows on Android only.

**Later, only if the trial says to go on:** Your turn and Library, creating and organizing chats, the pages behind Settings (models, connections, voice, computer, integrations, skills, usage, profile), and the rest of the conversation: older messages, photos and files, cards, reactions, replies, stopping a run.

An independent `founding-engineer` review cut All spaces, the header menus and notifications, and split groups from Home's look. It also advised read-only Settings; confirmations and archived chats stay, because the feedback was that too much is missing.

## 14. After the second trial on the iPhone: use a conversation for real

With slices 1 to 7 installed, the feedback was again that many things are missing. A full comparison with `apps/mobile` found about 240 capabilities missing and 40 partial. Porting them all before a verdict would cost more than the question is worth, so these slices cover what a person does in a conversation every day: they are what fluidity depends on. This section replaces "Later" in section 13 and "Never hidden" in section 1 for the items below.

| Slice | Content |
| --- | --- |
| 8a. Moving through a conversation | Earlier messages, opening a search result at its message, Stop, Copy |
| 8b. Rich content | Images with a full-screen viewer, files, link preview cards, and no object on the Pinned and Other headings |
| 9. Acting | Question, choice, approval, secret and draft cards, reply, reactions |
| 10. Writing | Photo library, camera, files, dictation, the `@` picker |
| 11. Your turn | The tab and its dot, reusing slice 9's cards. Pin and silence from a row of Home |
| 12. Verdict | Section 6's step 4: a short tour on the iPhone, both apps on the same heavy conversations. Changelog entry |

Slices 8a and 8b start together. The two models keep alternating code and review, and the iPhone build is refreshed after each slice.

**Rules**

- **Check after slice 8:** if images make scrolling worse than Expo's, stop and say so.
- **Media:** images, files and preview pictures are artifacts read from the signed-in server with `artifacts/get`, in the conversation's space. Nothing is loaded from another host, so section 3's rule on remote images stands. Their bytes never pass through the JavaScript engine. They are cached per account and erased at sign-out.
- **Still never hidden:** what stays undrawn (widgets, computer and app connection cards) keeps the row "Open Tangow to see this".
- **Deleting files:** no script deletes anything outside a folder it created itself, and it checks that path first: not empty, and inside the expected folder.

**Agreed with the maintainer as missing at the verdict:** Library, the plus button and organizing, pages of a bot and of a group, pages behind Settings, notifications, live computer, widgets. They add screens, not evidence about fluidity.

An independent `founding-engineer` review moved Library and Home's creation after the verdict, cut editing a sent message, text selection, swipe to reply and the `/` picker, and asked for the check after slice 8 and the media rule.

## 15. Heavy conversation verdict

[Simulator results and method](../performance.md#compare-the-native-and-expo-iphone-apps) show native launching about 1.3 seconds sooner and starting the first chat slide about 256 ms sooner. Both slides have a median longest still picture of 30 ms. The callback probe cannot measure visible motion or Expo’s JavaScript work.

The Your turn regression offsets the opening advantage under section 5. Reopening and streaming are close, and older-message scrolling leans native. Keep Expo for now given the missing screens and upkeep. Investigate launch, the wait before a chat moves and the scroll-edge veil. Try both on a phone before deciding.
