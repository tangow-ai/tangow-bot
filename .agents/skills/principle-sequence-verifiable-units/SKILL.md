---
name: principle-sequence-verifiable-units
description: "Apply to multi-step work (sweeps, migrations, runs of similar edits) and to how you stack commits and PRs. Verify each unit before building dependent work on it; independent units can proceed concurrently."
disable-model-invocation: true
---

# Sequence work into verifiable units

Order dependent work as small units that each end in a state you can check. Verify a prerequisite before building dependent work on it. Independent units can proceed and verify concurrently.

In a sweep, migration, or run of similar edits on the same mutable target, each unit is a bracket: known-good state, one change, run the check, proceed. Start from a checked baseline and follow the repository's branch synchronization rules. Run the per-unit check even when a tool does the edits.

Separate start, verification and landing dependencies per **principle-separate-before-serializing-shared-state**. A consumer can implement against an agreed contract while its provider is unfinished, then verify their integrated behavior when both are available. Waiting for one unit's review does not serialize unrelated work.

Deliver in the order that proves the work: the failing test first, then the fix. The subtraction before the reshape. The baseline before the treatment. Each commit lands on its own.
