# Performance benchmarks

## Measure conversation switches on the web

Build the web app and run the benchmark from the repository root with Playwright Chromium installed.
All requests stay inside the browser test. The runner serves the production files and supplies
synthetic conversations. It needs no database, account or running app.

```sh
pnpm --filter @tangow/web build
pnpm perf:navigation --validate
pnpm perf:navigation
```

Validation delays a reply by 600 ms and checks that confirmation takes longer. It then returns the
wrong conversation and checks that the measurement rejects it.

Each sample starts in Alpha, opens Bravo for the first time, then returns to Alpha after a new
message arrives. Each click starts two clocks. Both require the correct conversation at the end
of the scroll area and readable message text on two consecutive animation frames.

- `firstMs` measures when the previously known last message becomes readable.
- `confirmedMs` also requires the thread response and the latest message. On return, this includes
  the new message. The runner checks that the client subscribes at the expected cursor.

The runner observes another 350 ms to catch late changes. The JSON report in
`artifacts/navigation/` includes request timings, retries, empty frames, tasks over 50 ms and
the largest vertical movement of the known message. A new message can legitimately move it.
Failed transitions appear separately, set a failing exit status and do not enter the timing summaries.

For comparison, keep the same runner and pass two production build directories. The runner alternates
builds for each combination of 20 or 200 messages, normal or fourfold CPU slowdown, and 0 or 150 ms
of added delay on thread reads. The default five samples per build and profile are for exploration.
Use more samples before interpreting the 95th percentile.

```sh
pnpm perf:navigation --samples=100 artifacts/base-dist apps/web/dist
```

Compare runs on the same idle machine. Check the scenario hash, browser version, build identifiers
and failure counts. The simulated delay isolates renderer behavior from real server latency.

## Measure the packaged desktop app

Tangow measures the production Vite renderer inside a packaged Electron directory build against a
disposable Postgres database, the scripted agent runtime, and the fake sandbox. No provider account
or production data is used.

Run a baseline from a local Conductor workspace with Docker available:

```sh
pnpm perf:desktop -- --label=before
```

The command uses `CONDUCTOR_PORT` and the next allocated port for its web and API servers. Reports
are written to `.context/performance/<label>.json` and `.md`, which remain local to the workspace.
Override the number of cold and warm launch samples when iterating:

```sh
pnpm perf:desktop -- --label=quick --samples=2
```

To compare packaged assets with remote asset loading under a deterministic network delay:

```bash
pnpm perf:desktop -- --label=remote-80ms --asset-delay=80 --remote-renderer
pnpm perf:desktop -- --label=bundled-80ms --asset-delay=80 --skip-build
```

On macOS, compare destroy/recreate against the retained warm window with:

```bash
pnpm perf:desktop -- --label=reopen-destroyed --disable-warm-window
pnpm perf:desktop -- --label=reopen-retained --skip-build
```

After changing one performance-sensitive behavior, record another report and compare them:

```sh
pnpm perf:desktop -- --label=after
pnpm perf:compare .context/performance/before.json .context/performance/after.json
```

### Desktop definitions

- **Cache-cold launch** uses a fresh copy of an authenticated profile and clears Chromium's HTTP and
  code caches before navigation. It is not an OS-filesystem cold start.
- **Warm launch** fully quits and relaunches Electron while preserving the primed profile and caches.
- **Shell usable** means authenticated bots and the active 100-message thread have committed and
  painted.
- **Settings painted/settled** separates React content paint from the end of the panel transition.
- **Typing** records keydown to the next animation frame with a 100-message transcript mounted.
- **Idle CPU/memory** samples every second for 12 seconds. Summed working-set memory is retained
  alongside raw per-process samples; Chromium working sets can double-count shared pages.
- **Streaming** drives the real subscription/reducer path with scripted progress every 50 ms.

Runtime CPU and launch measurements are informational until enough samples exist on a fixed Mac.
Bundle sizes are deterministic enough for automated regression checks. Keep hardware, platform, and
build mode fixed. A comparison that intentionally changes Electron or renderer mode measures the
combined migration result; it cannot attribute the change to either layer in isolation.

## Compare the native and Expo iPhone apps

**Keep Expo for now.** Native wins the two waits people often face, launching and opening a heavy chat. It also uses less than half the memory here. That is the strongest reason to continue, especially if its slower tabs can be improved. But the gains mostly disappear on reopening and during a streaming reply. Maintaining a second client with missing screens and no CI build is a high price for those two wins.

Investigate Expo’s launch, delay before a chat moves and scroll-edge veil. These are leads, not proven fixes. Let the same gestures on a phone decide whether to reconsider.

### What changes on screen

**Simulator medians, not iPhone measurements.** Start means the first broad change in the page after a tap, ignoring a pressed row. Settled means the body stops changing, even if a small face is still missing. Neither tells us exactly when a tap would work.

| Wait | Expo | Native |
| --- | ---: | ---: |
| Launch to settled Home | 2,348 ms | 1,055 ms |
| First chat starts moving | 533 ms | 277 ms |
| First chat settles | 915 ms | 727 ms |
| Reopened chat starts moving | 245 ms | 202 ms |
| Reopened chat settles | 635 ms | 663 ms |
| Search starts changing | 131 ms | 249 ms |
| Search keyboard finishes | 567 ms | 632 ms |
| Your turn settles | 134 ms | 478 ms |
| Earlier messages settle | 671 ms | 134 ms |

Native starts sliding about a quarter second sooner. It shows “Loading…” and then the messages before the slide ends. Expo arrives with the messages. Both show the same last question, answer and photo. The longest still picture during the slide is 30 ms in both. Search changes sooner on Expo, then holds for about 99 ms. Your turn cuts directly to the cards on Expo and cross-fades on native.

The [decision rule](plans/2026-12-23-ios-native-experiment.md#5-measurement) treats 100 ms on an opening as meaningful. A regression cancels an advantage. The launch and chat wins warrant a phone trial, but the Your turn regression prevents a clear overall win. A simulator cannot establish touch feel, 120 Hz behavior, battery, heat, device memory pressure or production network latency.

<details>
<summary>Motion on film and individual timings</summary>

A still interval is the time between distinct pictures during the transition. Each pair is Expo / native in milliseconds. Counts cover all qualifying tours with usable clocks. A cut has no intervening still interval.

| Transition | Tours | Start | Longest still |
| --- | ---: | ---: | ---: |
| First chat | 28 / 24 | 532.7 / 276.5 | 30 / 30 |
| Reopen | 28 / 29 | 245.4 / 202.4 | 30 / 30 |
| Search | 26 / 28 | 130.9 / 249.4 | 99.2 / 18.3 |
| Your turn | 26 / 30 | 171.0 / 203.1 | cut / 18.3 |

Use video presentation times aligned by the median difference from the app clock. A callback counter can freeze while the page keeps moving. For each of 30 tours per client, inspect 600 ms before to 1,600 ms after touch. Require a pre-touch frame and coverage through 1,300 ms. Reject backward timestamps, missing clock comparisons and final changes more than 80 ms apart on the film and counter clocks. This tolerance is a diagnostic choice, not a performance threshold. The two clocks can differ by tens of milliseconds. For example, Expo’s Your turn cut is at 171 ms on film versus 134 ms by the counter on the original ten. Use film for motion and the original counter estimates for settlement.

Compare the body at x=8–379, y=130–734 to the last pre-touch frame. Start when over 5% of pixels differ by more than 14 gray levels. Count another picture when over 0.1% change by more than eight levels between frames through settlement. This detects page changes, including content updates. It cannot reliably separate the first keyboard from composer motion.

Each value below is start/longest still in ms, in qualifying launch order after exclusions. Zero denotes a cut.

```text
open Expo  529.7/28.3 531.1/40 535.9/30 548.6/36.7 535/30 533.5/26.7 533.2/40 526/41.7 522.9/30 546/30 531/30 533.3/26.7 539.7/28.3 536.8/31.7 531.1/38.3 520.4/30 517.2/40 532.1/28.3 541.5/30 521.6/40 550.4/30 535.4/30 537.2/30 511.4/28.3 537.2/26.7 526/45 526.8/28.3 512.2/28.3
open native  272.7/30 289.8/28.3 272.8/26.7 290.4/26.7 245.9/30 284.4/30 248.5/31.7 282.4/30 259.7/36.7 278.6/30 280.6/30 276.7/35 277.6/30 279.4/30 263/33.3 265.3/33.3 278/35 265.6/30 264.4/35 276.3/35 267.6/28.3 278.8/33.3 262.1/26.7 277.4/35
reopen Expo  254.8/51.7 260.9/40 261.3/41.7 236.2/30 251.4/30 252.9/28.3 244.6/41.7 242.3/41.7 245.4/28.3 250/35 247.5/26.7 248.4/31.7 236.4/30 251.4/30 233.6/28.3 251.8/41.7 242.3/35 248.5/30 245.4/28.3 240.7/30 231.6/26.7 246.1/28.3 239.5/28.3 238.9/28.3 236.3/31.7 249.8/28.3 236.9/40 242.5/28.3
reopen native  218.8/31.7 207.2/31.7 207.5/28.3 196.5/28.3 203.9/25 202.4/30 202.2/26.7 199/30 210.9/28.3 199.7/30 215.1/30 197.8/30 222.7/30 196.5/28.3 221.9/33.3 210/30 222.7/28.3 218.4/30 217.4/31.7 181.4/30 197.7/28.3 220.3/28.3 210/28.3 201.9/30 200.3/28.3 186.9/33.3 183.7/25 180.8/30 187.9/33.3
search-open Expo  145.9/98.3 130.9/98.3 130.7/98.3 150.2/100 139.7/95 125.5/98.3 130.9/113.3 128.8/101.7 150.3/96.7 147.8/96.7 151.5/96.7 130.7/100 140.9/96.7 123.8/98.3 137.2/98.3 135.2/98.3 152.2/98.3 128.9/101.7 124.3/100 123.4/103.3 150.2/103.3 156/105 119.2/113.3 126.2/100 122.1/106.7 121.7/100
search-open native  266.5/18.3 263/16.7 246.9/20 236.8/21.7 264.3/18.3 246.4/21.7 270.9/16.7 261.2/15 255.7/18.3 256.6/13.3 257.8/21.7 245.8/15 249.6/20 254/18.3 249.1/13.3 257/20 242.4/15 246.9/13.3 248.2/20 250.2/13.3 240.4/20 263.8/18.3 242.6/16.7 236.7/16.7 251.7/13.3 237.2/13.3 240.6/18.3 248.3/20
turns-open Expo  177.2/0 170.2/0 165.7/0 174.9/0 169.1/0 176.5/0 166.4/0 169.8/0 176.4/0 172.8/0 163.4/0 171.9/0 170.4/0 170.9/0 169.3/0 177.2/0 172.2/0 165.6/0 163.4/0 193.2/0 176/0 180.6/0 177.2/0 168.8/0 171/0 162.8/0
turns-open native  204.1/20 193.9/18.3 210/31.7 213.1/18.3 206.8/16.7 194.8/35 196.4/18.3 201.7/18.3 193.9/18.3 198.8/18.3 221/18.3 195.1/18.3 191.3/18.3 198.4/18.3 222.1/18.3 199.8/18.3 202.1/18.3 220.9/46.7 195/18.3 210.6/18.3 190.6/18.3 215.6/18.3 219.9/18.3 210.7/16.7 204.2/18.3 195.9/33.3 208.1/51.7 212.2/18.3 219.4/33.3 197.7/18.3
```

</details>

<details>
<summary>Main-thread measurements, memory and trade-offs</summary>

A main-thread gap is the longest interval between display-link callbacks. Missed callback time estimates how many refresh intervals those callbacks skipped, in milliseconds per second. Neither measures pictures shown. The system can keep animating while the main thread is busy, and Expo’s JavaScript thread is invisible to both columns.

The cutoffs are 50 ms for gaps and 5 ms/s for missed callbacks in either direction. Each pair is Expo / native for ten qualifying runs, or 30 where marked †. The arrow separates keyboard will-show and did-show. The launch gap starts only at the first callback, about 580 / 700 ms after process birth. Launch uses a fresh process with warm caches. Native draws fewer controls.

| Gesture | Settled or keyboard (ms) | Longest main-thread gap (ms) | Missed main-thread callbacks (ms/s) |
| --- | ---: | ---: | ---: |
| Launch | 2348.3 / 1054.9 | 406.6 / 228.1 | — |
| Scroll Home | — | 33.4 / 27.4 | 0.0 / 1.5 |
| Switch spaces | — | 32.1 / 33.5 | 0.0 / 6.1 † |
| Open chat | 914.6 / 727.1 | 133.5 / 182.2 † | 133.3 / 300.0 |
| Swipe back | 722.0 / 691.9 | 66.4 / 57.7 | 108.3 / 116.7 |
| Reopen chat | 635.0 / 663.0 | 100.1 / 115.2 | 133.3 / 133.3 |
| First keyboard | 152.1 / 223.8 → 561.0 / 627.8 | 59.2 / 117.6 † | 56.0 / 84.4 |
| Dismiss keyboard | — | 33.3 / 33.3 | 27.1 / 27.0 |
| Later keyboard | 129.7 / 137.8 → 520.2 / 531.3 | 35.5 / 41.4 | 18.7 / 18.7 † |
| Scroll chat | — | 35.5 / 33.3 | 26.2 / 24.6 |
| Load earlier messages | 671.0 / 134.2 | 33.4 / 43.4 | 29.9 / 14.9 |
| Scroll older messages | — | 34.5 / 33.4 | 19.6 / 14.7 † |
| Follow reply | — | 21.6 / 32.5 | 0.0 / 4.2 † |
| Type during reply | — | 37.1 / 35.2 | 15.3 / 15.2 |
| Scroll during reply | — | 33.9 / 33.3 | 6.7 / 4.5 † |
| Open Your turn | 134.1 / 477.6 | 33.4 / 66.2 | 33.3 / 100.0 |
| Scroll Your turn | — | 33.8 / 20.6 | 8.9 / 1.5 † |
| Answer card | 2066.8 / 1694.5 | 29.5 / 35.2 | 2.2 / 17.6 |
| Open Search | 161.5 / 223.0 → 566.8 / 632.2 | 34.8 / 166.1 | 43.8 / 72.9 |
| Type in Search | — | 35.5 / 50.8 | 7.8 / 29.1 |

- Opening costs native more main-thread time even while the slide keeps moving. Back and reopen settle within 31 ms of Expo.
- The second long scroll is borderline, leaning native. The difference in missed callback time is 4.9 ms/s over 30 versus 6.5 over the first ten and all 94 attempts. Loading earlier saves native 15 ms/s and about half a second to settle. Both keep messages 100–101 in view.
- Equal flicks cover different distances. One pair reached rows 217–218 versus 197–199, then 22–23 versus 1–4 after loading more. Photos sometimes arrive late. No sustained blank list or obvious composer lag appeared in the clips examined.
- Streaming differences stay below threshold. Switching spaces crosses it against native only in the extended sample. Your turn scrolls with 7.4 ms/s fewer missed callbacks on native. Answering advances both to the next card, with different receipt animations. Native settles 372 ms sooner despite more missed callbacks.
- End footprint was 316.6 / 140.7 MiB, peak 382.9 / 176.7 MiB. Simulator bundles occupied 70.4 / 9.5 MiB on disk. Neither client’s download size was measured.

**Possible causes in native code, read in code, not profiled**

- Opening builds the list and two hosting controllers in `Thread.swift`. The smaller gap on reopening suggests some first-use work may be deferrable.
- When rows arrive, `Conversation.apply` updates lines and the thread applies a snapshot. Its settling loop allows eight layout passes. Profiling could show whether fewer passes would help.

**Why the tabs wait.** In a separate Release run on an iPhone 17 simulator (iOS 26.5), signposts showed a 196 ms opacity animation on both SwiftUI tab views. Search spent 101 ms acquiring keyboard focus before that animation began.

We tried two changes together over ten launches per version with a smaller offline fixture (one waiting card). Disabling animations in the selection transaction left the fade intact. Median time to settle on Your turn went from 373 to 382 ms. Yielding once before requesting focus moved Search’s first broad change on film from 290 to 219 ms, but the keyboard finished later (668 to 824 ms). Home settled in 1,049 then 1,058 ms and the first chat in 686 then 680 ms. We kept the original behavior.

</details>

<details>
<summary>Controls, failures and sample selection</summary>

**Longest main-thread gaps in ms, Expo / native**

| Gesture | Recorded | Unrecorded |
| --- | ---: | ---: |
| First chat | 133.5 / 182.2 | 116.7 / 149.1 |
| Reopen | 100.1 / 115.2 | 100.2 / 99.4 |
| First keyboard | 59.2 / 117.6 | 52.4 / 85.8 |
| Later keyboard | 35.5 / 41.4 | 35.1 / 33.8 |
| Search | 34.8 / 166.1 | 82.8 / 151.2 |
| Search typing | 35.5 / 50.8 | 34.8 / 48.7 |

Without recording, the first keyboard difference drops from 58 to 33 ms. It does not consistently cross the cutoff. Search still does at 68 ms. Keyboard completion differs by under 100 ms in the recorded tours. The shorter control opens Search from Home instead of Your turn, so recording alone cannot explain the change. Alternate clients without video. Open a chat, return, reopen, try both keyboard openings and visit Search. All checks passed. One of 21 tours ended above the load limit, leaving ten per app.

```text
open | 115.9 116.6 118.3 116.4 116.7 131.8 116.7 116.1 133.4 116.9 | 149.1 149.0 149.2 149.2 149.2 165.6 149.0 149.1 149.1 149.1
reopen | 105.1 100.1 98.7 100.2 100.2 100.1 100.2 100.2 100.2 100.2 | 99.2 99.2 99.3 115.9 99.1 115.9 99.4 99.2 115.8 99.4
kb-first | 63.3 52.7 54.6 55.2 53.4 50.6 52.0 50.6 52.0 51.6 | 85.3 81.7 87.4 88.0 97.8 80.0 86.3 81.9 87.8 79.9
kb-later | 35.8 34.5 34.9 35.3 34.1 32.7 34.4 35.5 35.3 36.1 | 35.9 33.9 33.7 33.5 33.8 33.5 33.5 33.7 33.9 33.8
search-open | 99.9 82.6 98.3 67.2 86.0 66.2 67.0 83.1 69.0 82.9 | 182.8 150.7 149.7 166.2 149.9 149.6 150.1 153.4 166.3 151.7
search-type | 33.7 36.8 35.4 34.1 34.6 35.4 34.0 33.5 35.0 35.1 | 63.0 46.4 48.7 50.0 47.6 54.1 50.1 48.5 48.6 47.9
```

All 94 full tours started below 4 on the host's one-minute load average. Reject the entire tour if it ends at 4 or above (28), or any check fails (six more). Load between readings is unknown. Of 50 Expo and 44 native launches, 30 each qualified. Replacement runs continued on Expo alone once native had enough. Use the first ten qualifying tours in order, extending metrics within 25 ms, 12 ms or 2 ms/s of the respective cutoffs in the original or filtered ten to 30. The original alternating ten also showed faster native launch and settlement but more missed callback time on opening (133 / 300 ms/s). Space switching moved from just below the cutoff to just above it.

Five initial back checks failed, four returns after streaming failed and one return after scrolling failed with a subsequent missing stream. Both original failures show an interactive transition reversing despite the same touch endpoints and duration as successful swipes. The following tap hit an already open chat, so checking for its last row alone gave a false success. The logs do not explain why the system cancelled. Rejecting the whole tour also avoids counting those taps as fast reopens.

Two shorter runs per app without recording still showed more missed callback time on opening on native (150 / 258 ms/s). The gap difference in those two runs was 16 ms. Without video there is no settlement time. Expo's inverted list turned pale and sometimes dark grey. Hiding both system scroll-edge effects on Expo scroll views at window attachment, before the first chat frame, removed the veil. Two such openings settled at 937 and 947 ms with 133 and 150 ms/s of missed callbacks. The direction survives, but this changes other scroll views too. Neither the responsible edge nor the effect on a shipping build is known. These small diagnostics do not enter the medians.

The full-tour driver looked up lowercase keys on a shifted keyboard. Only deletes registered during stream typing. Replace that window with a separate run straight from Home to Bench and the same stream. Tap the eight key centers for “benchmar” every 250 ms, wait one second, then verify eight touches, “Benchmar” in the field and the streamed text. Of 27 runs, 20 met the load rule. The subsequent full-tour scroll starts with an empty composer in both apps. Search recorded its own letter taps.

</details>

<details>
<summary>How to repeat the comparison</summary>

The temporary harness exceeds 400 lines. It uses private XCTest event synthesis and an injected library, so it stays outside the product and CI.

- Use commit `3fb94c33b` for both arm64 Release builds.
  - Use the iOS README for native.
  - Prebuild Expo locally, disable updates in the generated Expo plist before compiling, and bundle JavaScript locally.
  - Use one dedicated iPhone 17 simulator on iOS 26.5 at 60 Hz (402 × 874 points).
  - This run used an M5 Pro, macOS 26.7.2 and Xcode 27.3.
  - Keep the software keyboard enabled.
- Follow `seedFixture` and `seedWaitingCards` in the testkit mobile screenshot CLI with a local API, PostgreSQL, fake sandbox and scripted runtime.
  - Sign in both apps once, dismiss prompts and snapshot the database.
  - Restore it before every launch.
  - Put Bench and 28 other bots in Personal, ten in each of three other spaces, two sections, one group with 60 entries and ten waiting cards.
  - Seed Bench like `seedBenchmarkThread` in the desktop performance CLI.
  - Alternate one user to two bot entries for 298 rows, then a recognizable question and answer.
  - Use long paragraphs and lists, a five-row table and a code block every five entries at offsets 1 and 3, photos every 12 at offset 9 (one to four from 24 local 2016 × 1512 artifacts), preview cards every 14, emoji replies every 25 and answered cards every 30.
  - End with a photo above the question.
- Inject the same Objective-C dylib via the launch environment.
  - Record process birth from sysctl on the monotonic clock.
  - At launch completion install a main-thread CADisplayLink in common modes.
  - Log callback time, display timestamp and tick, touch timestamps via sendEvent, keyboard notifications and physical footprint every 250 ms.
  - Flush off the main thread.
  - Prove detection by dispatching a 300 ms main-thread sleep on touch down in separate runs (observed 302–392 ms).
- Terminate before launch.
  - Alternate Expo, native, native, Expo, one at a time.
  - Disable XCTest quiescence waits.
  - Locate elements and check results outside the windows.
  - Use one XCSynthesizedEventRecord per touch with a 60 Hz linear path.
  - Hold taps 60 ms.
  - Flick at x=200 between y=640 and 300 over 100 ms every 600 ms.
  - Start each window on first touch.
  - Include the following pauses.
- Scroll Home three flicks forward and four back (+2 s).
  - Swipe twice each way between x=345 and 60 at y=420 over 150 ms every 1.2 s (+1.5 s).
  - Check the original row position.
  - Tap Bench (+3 s), swipe from x=2 to 340 at y=450 over 220 ms (+1.5 s), reopen (+3 s).
  - Check last answer, Home, last answer.
  - Twice tap the composer then drag down from y=330 to 860 over 300 ms (+1.5 s each).
  - Check keyboard, raised field, last row and dismissal.
- Flick eight times toward older rows (+600 ms), continue in unmeasured batches of 12 until the earlier button is visible, tap it (+2.5 s), repeat eight flicks (+600 ms).
  - Log visible message numbers.
  - Return Home and reopen.
  - Append 16 characters of scripted Markdown every 50 ms for 34 s via thread progress events, then persist the answer.
  - After 1.5 s observe four seconds, focus, attempt eight letters and eight deletes at 250 ms intervals (+1 s), dismiss, flick five toward older and six back (+1.5 s).
  - Check the streamed text.
  - Return Home, open Your turn (+2 s), scroll as on Home, answer the first choice (+3.5 s), verify the question changes.
  - Open Search (+2 s), type the first eight letters of benchmark (+2 s), check keyboard and results.
- For consecutive callbacks from 20 ms before touch through window end, take the largest wall-clock interval.
  - Sum max(0, round(60 × display timestamp delta) − 1), multiply by 1000/60 and divide by window seconds.
  - Use only the first second for missed callback time on open, back, reopen and Your turn opening.
  - Launch gap covers the first four seconds from process birth, starting at the first available callback.
  - End memory is the median over the final 1.5 s.
- Record H.264 with simctl.
  - Draw 18 black or white cells 12 × 8 points at x=93, y=0 for four launch bits and 14 tick bits.
  - Decode sequentially, matching ticks to callback times.
  - Use video elapsed time within repeated ticks and the median clock offset during launch zoom.
  - In 402 × 874 grayscale frames compare x=8–379 and y=130–734 to the final frame (Home/back through 779, cards 125–779).
  - Settled is the frame after the last with over 0.3% of pixels differing by more than 14 gray levels.
  - Use 4.5 s for launch.
  - Inspect pictures and faces separately.
  - Ignore scroll offsets from nested views and keyboard notifications during Search typing.

</details>

### What another client costs

About 7,534 Swift app lines and 2,073 TypeScript engine lines, plus 200 for bundling, 1,073 for fixtures and 8,073 for tests. The engine shares conversation folding and space ordering, but imports helpers from both mobile and web. Swift duplicates transport, reconnection, session handling, Markdown layout, preview and date rules. Contract changes need another adapter check and screen changes another implementation and device pass. CI does not build this client.

The experiment still lacks Library, creation and organizing behind plus, bot and group pages, deeper Settings, notifications, live computer, widgets, app connection cards, registration and recovery, space management and aggregate view, translations, offline history, editing and selecting sent text, swipe to reply, slash commands and previews while composing. Pin, mute, attachments, reactions, dictation and Your turn are already present.

<details>
<summary>Individual measurements in milliseconds, ms/s for missed callbacks (`hitch`) and MiB for memory</summary>

Each line gives the window, metric, Expo values and native values. Each client is in launch order except the separate typing runs, sorted by run label. Keyboard close takes the first ten dismissals (two per tour). Values rounded to tenths before taking medians.

```text
launch | v_settled | 2594.9 2184.3 2544.4 2322.1 2374.5 2198.7 2393.3 2274.4 2144.7 2493.1 | 1032.9 1087.7 1020.5 1097.6 1095.9 1148.5 1034.3 919.7 1031 1075.5
launch | gap | 460.4 367.1 451.7 331.8 285 446 539.5 335.9 316.9 477.9 | 136.5 271.9 146.1 280.8 195.1 286.8 140.4 261.1 171 281.4
home-scroll | gap | 34 33.6 33.3 20.3 33.5 32.3 20.3 33.5 33.9 20.6 | 27.2 23.6 33.5 33.9 26.9 33.4 27.5 24.3 24.3 34.2
home-scroll | hitch | 0 0 0 0 0 0 0 3 3 0 | 0 0 3 3 0 3 0 0 3 3
space-swipe | gap | 31.9 31.9 19.9 33.7 32.6 31.9 32.4 19.5 33.7 32.9 | 33.5 32 32.4 33.3 33.4 33.3 33.7 33.8 33.5 33.5
space-swipe | hitch | 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 | 6.1 3 6.1 3 3 6.1 6.1 3 6.1 6.1 6.1 3 6.1 0 6.1 6.1 6.1 3 6.1 6.1 6.1 3 6.1 6.1 6.1 3 6.1 6.1 6.1 6.1
open | v_settled | 906.4 906.2 932.7 929.9 920.2 906.6 923.4 912.9 898.2 916.3 | 731.1 734.8 705.5 740.4 751.7 727 689.3 727.3 722.1 714.1
open | gap | 133.5 131 131.3 133.5 129.7 150.2 133.5 123.8 133.5 133.5 130.6 133.5 133.5 133.5 117.7 133.5 133.5 131.4 133.5 133.4 133.5 121.4 131.7 133.5 133.5 130.5 133.4 133.5 133.5 133.5 | 180.5 198 182.1 198.3 180.9 181.6 165.1 182.2 165.4 182.1 165.9 181.7 165.6 182.2 198.8 198.7 182.2 198.7 182.3 198.9 182.4 182.2 182.3 182.5 182.3 182.4 182.2 182.3 181.8 182.1
open | hitch | 133.3 133.3 133.3 133.3 133.3 166.7 133.3 116.7 133.3 133.3 | 300 333.3 300 333.3 300 300 300 300 250 316.7
back | v_settled | 721.6 757.4 760.8 704.1 775.9 722.4 686.8 705.2 699.6 774.9 | 701.8 701.5 678 652.1 780.5 673.4 783 793.2 653.9 682.3
back | gap | 66.6 72.2 68.6 49.9 55.7 72.3 66.4 56.2 66.4 55.2 | 66.6 58.3 56.6 66.6 52.5 57.1 55.7 55.6 58.4 59.1
back | hitch | 100 83.3 116.7 83.3 83.3 116.7 116.7 116.7 116.7 100 | 116.7 100 133.3 100 116.7 100 116.7 116.7 116.7 116.7
reopen | v_settled | 669.9 646 654.8 624.2 631.6 636 644.8 630.8 632.2 633.9 | 665.5 667.2 648.6 626.5 663.9 672.4 662.2 638.6 667.9 639.7
reopen | gap | 95.3 100.2 96.6 100.2 100.1 100.1 100.1 100.1 100.1 100.1 | 115.1 132 115.3 99.2 115.6 115 115.8 114.9 115.5 98.5
reopen | hitch | 150 133.3 100 150 133.3 150 150 133.3 133.3 133.3 | 150 133.3 133.3 116.7 150 116.7 150 133.3 133.3 116.7
kb-first | willShow | 157.8 146.3 147.7 154.1 151.3 146.6 165.6 161.2 152.2 152.1 | 223.5 224.2 223.3 244.3 214.6 238.2 226.5 228.1 184.5 213.9
kb-first | didShow | 568.5 558.1 560 566.2 561.2 551.5 574.4 571.2 560.9 550 | 646.2 625.1 617.1 656.4 607.8 651.4 630.5 641 591 619.7
kb-first | gap | 59.7 60 59.3 59.8 60.6 54.9 68.1 68 61.7 57.4 59.6 59.7 60.9 63.9 65.2 56.4 58.3 55.5 54.1 66 58.7 65.1 59.2 58.7 53.2 53 57.9 56.8 56.8 58.5 | 118.6 120.6 112.9 132.6 113.8 124.4 119.9 126.7 90.2 104.4 111.4 112.2 98.4 117.5 117.7 95.9 119 117.3 113.7 114 128.8 115.9 125 126.9 106.3 125.4 115.5 122.7 126.8 121.5
kb-first | hitch | 55.9 55.9 56.3 56.1 65.6 46.8 46.7 65.4 56 46.8 | 84.2 93.6 84.5 102.9 84.3 102.4 84.3 103 74.5 83.8
kb-close | gap | 41.7 33.3 33.3 33.8 33.3 33.1 33.3 33 33.9 33.6 | 33.3 32.2 33.3 31.8 33.7 32.7 33.5 33.2 33.3 33.9
kb-close | hitch | 35.9 44.9 17.9 27.1 27 18.1 36.1 27.1 18 18 | 26.9 18 18.1 27 27 27.1 27 18.1 35.9 27
kb-later | willShow | 140.1 131.2 146.4 128.1 115.7 122.6 130.5 133.6 128.9 120.3 | 132.1 140.9 131.6 138.1 142 143.6 137.6 148.2 123.6 136.9
kb-later | didShow | 529.1 519.7 540 531.7 503.9 520.6 518 521.8 518.3 508.3 | 523.5 547 531.3 545.4 531.3 536.8 530 554.7 528.5 530.1
kb-later | gap | 48.6 38.2 45.3 35.4 33.4 40.3 35.6 34.9 33.7 34.9 | 41 42 35 49.9 43.1 41.7 39.3 42.4 34 39.2
kb-later | hitch | 28 18.7 28.1 18.7 18.7 28.2 18.6 18.7 18.6 18.7 18.7 28.1 18.6 28 18.6 18.7 18.6 27.9 28.1 18.7 18.7 18.6 28.1 18.8 18.7 28 18.7 18.6 28.1 18.7 | 27.9 28 18.6 28 37.3 28.1 28 28 28 28 18.7 18.7 18.7 28.1 18.6 18.7 18.7 18.7 27.9 28.1 18.7 27.9 18.7 18.7 18.7 18.6 18.7 27.9 18.7 18.7
long | gap | 38.4 50 37 31.8 35.7 33.3 33.3 33.3 35.3 38.4 | 33.9 33.3 33.4 33.4 33.6 34.5 33.3 33.3 33.3 32.7
long | hitch | 19.6 39.3 32.7 16.4 29.5 29.5 6.6 16.4 22.9 32.7 | 19.7 19.7 36.1 29.5 36 29.5 29.5 16.4 13.1 16.4
earlier | v_settled | 233.8 671.3 1025.4 687.2 670.7 1011.3 643.8 646.9 638.8 994.5 | 153.6 142.1 126.3 133.9 132.5 143.8 126 129.2 136.3 134.4
earlier | gap | 33.4 33.3 33.5 33.3 33.3 32.9 33.4 33.4 34.4 33.5 | 34.4 33.3 36.8 50 50 33.3 50 50 34.8 50
earlier | hitch | 18 30 18 29.9 30 23.9 29.9 29.9 30 17.9 | 12 12 12 18 18 12 17.9 17.9 12 17.9
long-more | gap | 33.6 35.7 36.4 35.6 34.1 35.2 34.1 34.9 34 33.2 | 33.4 33.7 33.3 33.8 33.5 33.4 33.3 33.3 33.3 33.4
long-more | hitch | 26.2 19.6 32.7 16.3 16.3 16.3 19.6 32.7 16.4 19.7 19.6 19.6 13.1 9.8 16.4 16.4 26.2 13.1 16.4 26.1 26.3 16.4 26.1 29.5 32.7 39.3 26.3 19.6 26.2 13.1 | 13.1 16.3 13.1 22.9 6.6 13.1 26.2 26.2 13.1 3.3 16.4 6.5 6.5 13.1 9.8 3.3 13.1 16.4 16.4 13.1 16.3 3.3 16.3 22.9 19.6 19.6 22.9 9.8 16.3 22.9
stream-follow | gap | 21.6 20.5 21.7 20.5 21 21 23.5 22.1 22.1 21.8 | 24.7 33.3 32.3 24.5 32.8 33.3 25.8 25.3 33.4 33.3
stream-follow | hitch | 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 | 0 4.2 4.2 0 4.2 4.2 0 0 8.3 4.2 4.2 4.2 8.3 0 0 4.2 8.3 0 0 4.2 8.3 0 4.2 0 0 0 4.2 0 4.2 4.2
stream-type | gap | 52.2 36.4 37.0 37.4 35.2 35.8 40.3 38.0 37.2 36.9 | 52.0 35.0 34.0 35.6 34.5 35.2 35.3 36.3 35.1 35.0
stream-type | hitch | 25.5 15.2 15.3 15.3 20.4 15.2 10.2 20.4 15.3 15.2 | 25.4 15.3 15.3 15.2 15.2 15.2 20.3 15.2 15.2 15.2
stream-scroll | gap | 34.1 33.3 36.2 38.1 40.8 33.5 37.1 33.1 33.6 33.3 | 33.3 32.8 33.2 32.9 34.2 33.8 34.4 36.3 33.3 33.3
stream-scroll | hitch | 13.3 6.7 11.2 11.1 4.5 6.7 4.5 6.7 4.5 6.7 4.4 11.1 11.1 11.1 8.9 4.5 11.1 20.1 13.4 6.7 4.5 26.7 4.4 6.7 8.9 2.2 4.5 6.7 11.1 11.1 | 4.5 6.7 4.5 4.5 6.7 4.5 4.5 4.5 6.7 4.5 6.7 4.5 4.4 4.5 4.5 4.5 4.5 4.5 4.4 4.4 4.5 4.5 6.7 4.5 4.5 4.5 4.5 4.5 4.4 4.5
turns-open | v_settled | 142.9 138.5 134.1 128.4 135.6 133.9 137.4 127.9 134.1 124.2 | 484.1 475.5 486.2 479.8 485.2 473.1 463.3 478 472.6 477.2
turns-open | gap | 32.8 33.4 33.4 33.3 49.6 33.4 32.9 34.3 33.4 33 | 66.3 66.2 66.1 66.2 66.2 66.3 66.2 66.1 66.3 66.3
turns-open | hitch | 50 33.3 33.3 33.3 183.3 33.3 166.7 33.3 33.3 33.3 | 100 100 133.3 100 100 133.3 83.3 100 133.3 100
turns-scroll | gap | 32.7 18.5 33.8 34 33.6 33.9 34 33.9 33.9 18.5 | 31 20.6 20.5 33.8 20.6 33.8 20 20 20.1 31
turns-scroll | hitch | 8.9 6 8.9 9 9 9 0 9 8.9 9 8.9 11.9 6 8.9 8.9 9 8.9 9 20.8 8.9 9 8.9 9 8.9 8.9 8.9 8.9 9 8.9 9 | 6 0 3 3 3 3 0 0 0 6 0 3 0 3 3 3 0 5.9 3 0 0 0 6 0 0 0 3 0 3 0
turns-answer | v_settled | 2057.6 2106.4 2103.5 2058 2075.7 2051.3 2045.8 2083.7 2085.8 2027.4 | 1699.2 1685.5 1711.7 1680.4 1689.7 1656.6 1708.4 1705.6 1688.7 1710.2
turns-answer | gap | 22.8 19.8 26.6 19.9 18.9 32.4 33.2 32.4 33.4 33.4 | 33.4 41.7 34.9 38.1 37.1 33.3 34.9 35.5 33.8 36
turns-answer | hitch | 4.4 4.4 4.4 4.4 4.4 0 0 0 0 0 | 17.6 17.6 17.6 8.8 13.2 4.4 17.6 22 17.6 13.2
search-open | willShow | 174.9 160.8 159.5 177.7 170.1 153.8 161.8 161.2 158.1 177.5 | 225.2 221.7 216.2 213.2 223.9 220.1 229.5 236.9 225.1 222.1
search-open | didShow | 582.7 564.7 567 584.6 572.5 560.9 566.2 566.6 564.5 582.4 | 634.1 630.6 632.4 622.8 632.1 632.4 636.7 636.2 623.6 625.3
search-open | gap | 61.3 35.1 33.4 61.9 46.5 33.4 34.4 33.7 33.5 64.3 | 166.1 166.1 166.3 166 166 166.2 166.2 165.9 150.2 149.4
search-open | hitch | 51 43.7 51.2 43.9 51.1 21.9 43.8 43.7 43.8 43.7 | 80.4 73.1 72.8 72.9 72.9 80.1 72.8 80.2 65.8 72.9
search-type | gap | 35.3 36.7 35.4 36 36.9 34.7 37 35.5 35.5 35.5 | 58 58.4 65.1 47.1 51.8 44.2 66.7 49.1 49.8 46.8
search-type | hitch | 7.8 7.8 7.7 7.8 11.6 7.8 7.8 7.8 7.8 7.8 | 31.2 31.2 35 27.2 27.2 31.2 31 19.4 23.3 27.2
memory | end | 309.5 312 330.8 334.9 300.9 324.3 300.1 331.7 305 321.2 | 139.6 141.3 140.9 140.3 139.6 141 140.4 140.2 141.6 141
memory | peak | 379.4 380.2 385.6 384.6 378.1 385.2 384.3 381.4 381 386.3 | 176.5 178.7 179 176.6 174.9 176.4 176.3 176.8 177.2 177.1
```

</details>
