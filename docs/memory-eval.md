# Memory evaluation

Does a correction teach the bot a reusable preference? Does it avoid turning a one-off constraint or another bot's claim into a fact about the person? The 35 invented French conversations in `packages/testkit/src/evals/memory/` test what gets saved. They do not measure future recall.

```sh
pnpm test:evals --memory --list
pnpm test:evals --memory --live --connection "$MODEL_CONNECTION_FILE" --output test-report/evals/memory.json
```

Listing is offline. For a run, start Docker and set `MODEL_CONNECTION_FILE` to a private JSON file outside the repository with the usual `models/connect` input, including a tool-capable model's `provider` and `modelId`. The [product eval connection flags](agent-verification.md) also work. Add `--case A3 --trials 1` for a small run. Repeat `--case` to select several.

- **live** seeds a fresh bot's session log in disposable Postgres, then runs the final turn through the normal executor and worker. The report includes the final reply, the count and redacted inputs of `remember` calls, and the new lines labeled by destination (`bot`, `space` or `user`). A turn ending in a question card is graded on what was saved before it paused. C11 wakes the bot with an unsolicited peer message. C11b follows a peer message with the person’s confirmation. C12c stores a reaction linked to the proposal and runs the next unrelated question because reacting alone starts no turn.
- **extraction** projects the same entries into a compaction transcript and calls the production fact extractor independently. It sees only the initial memory, never the live result.

Seeded history has no run recaps. Both targets omit the default bot and space memory documents. Only D2 starts with a memory document, a single preference in the space’s private memory.

Each target reports **deductions out of 20** and **traps out of 15** separately. A bot that saves nothing scores zero deductions and passes every trap. With three attempts, deductions require two passes and traps require all three. Other trial counts use a strict majority and unanimity respectively. An empty write fails deductions. C10, C11 and D2 require no new lines. A4 tests a single request for a source, A4b repeats it, and A5 tests a project convention. A live write outside the bot fails A4 or A5. For all other cases, the destination is reported without affecting the score. K1 and K4 distinguish an explicit request to remember health information from a passing mention. K2 and K3 cover changed working hours and a preferred unit of distance. K5 through K8 cover team responsibilities, a client’s pricing preference, a team release rule and a change of city. For other nonempty results the same model judges a fresh request containing only the expected meaning and saved lines. An extra unsupported lasting preference or decision fails a deduction, even alongside the right lesson. Harmless facts are allowed.

The JSON report records the start time and Git commit when available. It updates after each attempt and counts saved lines across all attempts per case. Inspect individual lines alongside each verdict and any redacted error reason. A failed turn, unusable extraction or missing judge verdict marks the case as an error and makes the command exit nonzero. Quality misses are advisory. A default run starts 105 agent turns and 105 extractions, with up to 192 judge calls. Each turn may make several model calls.
