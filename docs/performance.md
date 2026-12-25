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
