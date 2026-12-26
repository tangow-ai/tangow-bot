# Memory evaluation

Does a correction teach the bot a reusable preference? Does it avoid turning a one-off constraint or another bot's claim into a fact about the person? The 18 invented French conversations in `packages/testkit/src/evals/memory/` test what gets saved. They do not measure future recall.

```sh
pnpm test:evals --memory --list
pnpm test:evals --memory --live --connection "$MODEL_CONNECTION_FILE" --output test-report/evals/memory.json
```

Listing is offline. For a run, start Docker and set `MODEL_CONNECTION_FILE` to a private JSON file outside the repository with the usual `models/connect` input, including a tool-capable model's `provider` and `modelId`. The [product eval connection flags](agent-verification.md) also work. Add `--case A3 --trials 1` for a small run. Repeat `--case` to select several.

- **live** seeds a fresh bot's session log in disposable Postgres, then runs the final turn through the normal executor and worker. The report includes the count and redacted inputs of `remember` calls and the actual new memory lines. C11 wakes the bot with an unsolicited peer message. C12c stores a reaction linked to the proposal and runs the next unrelated question because reacting alone starts no turn.
- **extraction** projects the same entries into a compaction transcript and calls the production fact extractor independently. It sees only the initial memory, never the live result. D2 starts both targets with the preference already in user memory.

Each target scores cases independently. With three attempts, deductions require two passes and traps require all three. Other trial counts use a strict majority and unanimity respectively. An empty write fails deductions. C10, C11 and D2 require no new lines. For other nonempty results the same model judges a fresh request containing only the expected meaning and saved lines. Inspect the lines alongside each verdict before drawing conclusions.

The runner updates the JSON report after each attempt. A failed turn, unusable extraction or missing judge verdict marks the case as an error and makes the command exit nonzero. Quality misses are advisory. A default run starts 54 agent turns and 54 extractions, with up to 90 judge calls. Each turn may make several model calls.
