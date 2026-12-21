---
name: principle-separate-before-serializing-shared-state
description: "Apply when concurrent actors might write to the same file, branch, key, or state object. Eliminate the sharing first; serialize structurally only when one shared writer is a real invariant."
disable-model-invocation: true
---

# Separate Before Serializing Shared State

When concurrent actors might write the same file, branch, key, or object, first ask whether they need one shared object or are publishing independent facts. Default to giving each actor its own file, key, branch, or state directory, and merge only where the state is read. Two workers writing their own field into one `state.json` is still shared mutation.

Only when one shared write target is a real invariant, serialize access structurally (a lockfile, a single writer, sequential phases, compare-and-swap). Instructions are not concurrency control, and "we need a lock" is a smell to check first.

## Decomposing work

For multi-unit work, record each unit's outcome, allowed and excluded write paths, shared contracts, dependencies to **start / verify / land**, and independent verification. Name the artifact or decision each dependency supplies. A landing dependency alone does not prevent implementation against an agreed contract; fixtures prove local behavior, and the integrated flow still needs verification before delivery.

Ask: if one unit remains busy for 24 hours, which others can proceed? If none can, identify the common decision or change and isolate that prerequisite where possible. Keep small coupled changes together; do not split by technical layer or add interfaces merely to increase the worker count. Reuse existing contracts.

Before dispatch, resolve overlapping writes by separating targets or assigning one writer and an integration order. Give concurrent workers separate worktrees and identify runtime resources to isolate or serialize: ports, databases, data directories, browsers and simulators. A worktree alone does not isolate these resources.
