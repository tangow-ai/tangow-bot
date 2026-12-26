# Native iOS client: everything Expo has

Follows [the experiment's plan](2026-12-23-ios-native-experiment.md), whose rules on shared logic, secrets, media, tests and isolation still apply. Slices 1 to 12 are merged.

## Goal

The maintainer asked for everything still missing in the native app. At the end, every screen and action of `apps/mobile` on iPhone works in `apps/ios`, or is listed below as left out with its reason.

This does not decide the experiment. Expo stays the mobile app, nothing is released or uploaded to Apple, and nothing merges to `main`. The maintainer can stop after any slice.

## What is missing

Most of Expo's screens outside chats, plus actions inside a conversation. The gaps are the `Out` list in `apps/ios/BEHAVIORS.md` and the routes in `apps/mobile/app`.

## Slices

| Slice | Content |
| --- | --- |
| 13a. Text and preferences | Every string through Expo's catalogs (French, Russian, Chinese), dates in the chosen language, language and appearance choice, time zone and language sent to the server |
| 13b. Speed | Profile, then fix, the slow openings of Your turn and Search. Time those gestures again |
| 14a. Connectors | Integrations, setting one up, custom apps, the card that connects an app from a conversation |
| 14b. Models and voice | Connections, Models, Voice, Usage |
| 14c. Account and space | Profile photo, password, account deletion, debug mode, renaming and deleting a space, computer settings and reset, Skills |
| 15a. A bot's page | Header and portrait, activity and run reports, files, memory, scratchpad, archive and delete |
| 15b. A bot's settings | Appearance, model, voice, instructions, skills, sharing |
| 15c. Routines | List, create, edit, test run, triggers, webhook key |
| 16. Create and organize | New bot, group and space, a group's page, sections, moving chats, All spaces. Two PRs if it grows: create, then organize |
| 17. Library and content | The tab, Markdown and CSV readers, versions, "Show in conversation", widgets and charts. PDFs keep the system reader already in place |
| 18a. Writing | `/` list, Smart Reply, link preview while typing, editing a sent message, swipe to reply |
| 18b. Reading | Agent steps, background tasks, helper bots, a routine's run, tables, selecting, reading aloud, sharing, editing a proposed bot, the title menu, clearing a conversation |
| 19a. Servers | Server picker, local servers, Cloudflare Access |
| 19b. Live computer | Watching and taking over a bot's computer, its button and card in a conversation, update and recovery progress |
| 20. First start | Welcome, sign-up, verification, recovery, onboarding |
| 21. Share extension | Sending a link to a chat from another app |
| 22. Closing check | Every Expo route and action against the native app, changelog entry updated |
| Notifications | Not scheduled, see "Needs the maintainer" |

**Order.** 13a comes first because every later screen shows text. 13b runs beside it. Then 14a, since connectors and settings are what the maintainer asked for by name. At most two slices run at once, and never two that edit the same screen: 14b with 15a is safe, 14c and 16 both edit Home and run in sequence. 15b follows 14b and reuses its pickers. 19b and 21 follow 19a, which holds the Access headers they need. The iPhone build is refreshed after each merge.

## Rules

- **Test first.** Each slice lists every behavior of the Expo screens it replaces in `BEHAVIORS.md`, then a failing test, then code. It removes the `Out` lines it closes.
- **Shared logic first.** Use `packages/core`. Import a file of `apps/mobile/lib` only when nothing it runs reaches Expo, React Native or its `api.ts`; its `i18n.ts` is replaced by the native `t`. Otherwise rewrite the logic in the engine and name it in the PR, so the closing check compares it. Expo is not edited.
- **Text comes from Expo.** The catalogs ship as data behind one `t(key, values)` with Expo's rules, used by the engine and by Swift, because many strings are built in the engine. A small native-only file holds the entries Expo lacks. A test fails when a string has no French entry.
- **System controls.** Settings pages are plain SwiftUI forms, lists, menus and sheets. A custom control needs a reason in the PR.
- **Destructive actions** ask first, with Expo's words.

**Secrets**

- API keys, passwords and Access tokens go only to the signed-in server, are never logged or kept after sending, and stay out of screenshots. The webhook key is read when asked for, never stored or logged.
- An Access token is stored in the Keychain with its server's origin and sent to no other origin.
- Every new request, the share extension's included, uses the existing client: no cookies, no redirects.
- Deleting the account erases everything signing out erases.
- Signing in at a provider opens Safari and the app polls, as Expo does; some providers need a pasted code. The server has no callback that could close a system sign-in sheet.

**Web content**

- **Live computer:** its address grants access, so it is a secret. Refuse any navigation `packages/core/src/screen-link.ts` refuses, and never open it outside.
- **Widgets:** reuse `buildWidgetDocument`, in a web store that is not kept and without a session token. The page can send only its height. Only a tapped `https` link opens, outside. JavaScript is off in Library cards. Widgets may show remote images, as in Expo: an exception to the first plan's rule, limited to them.

## Needs the maintainer

- **Notifications.** The server keeps one push address per person. If the native app registered, the Expo app on the same account would stop being notified, and signing out of native would delete Expo's address. Doing it right needs one address per device, a server change that goes to `main` on its own, plus an app identifier and push key on the maintainer's Apple and Expo accounts. The server change and the list of account steps are now separate work, asked for by the maintainer. Native notifications start once that change is in `main` and the accounts are ready; until then native has no alerts and Expo keeps them.
- **Share extension.** It needs a shared Keychain group in the local signature. Nothing that identifies the account is committed.
- **Real accounts.** Connecting a real service, a real provider sign-in, the camera and voice can only be tried on the iPhone.

## Left out

- Android-only settings (live status, notification channels).
- iPad, home-screen widgets, Live Activities, inviting people to a space and reordering spaces: Expo has none.
- Distribution, an iOS CI job, and offline reading beyond what Expo does.

## Risks

| Risk | Answer |
| --- | --- |
| Expo keeps moving while this is built | Merge `main` before each slice; the closing check compares again |
| No CI builds the app | `verify` runs before each merge, and its result is stated in the PR |
| Two clients to maintain | Unchanged from the verdict: the cost of continuing, and the reason the decision stays open |
| A long list hides a poor feel | The iPhone build after each slice, and stopping stays possible |

## Independent review

An independent `founding-engineer` read the plan against the code. It found that native push would silence Expo, that iOS string files would miss the text built in the engine, that several Expo helpers cannot be imported as they are, and that one web content rule could not fit both widgets and the live computer. It also moved servers before the live computer, split routines and the rest of the conversation, named about ten missing actions, and cut the second full measurement.
