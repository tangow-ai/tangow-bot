---
name: architect
description: "Sketch types, signatures, and module structure before code, then stay in the loop while implementation fills in. Use for /architect, 'architect this', 'design this', or non-trivial work where jumping to code would lock in the wrong shape."
disable-model-invocation: true
---

# Architect

Before writing code, trace every system the change touches, then sketch two different shapes for it (types, signatures, module boundaries) and pick the one where each piece of state has one owner, each task has one way to do it, and callers need to know least. Redesign instead of patching if workarounds repeat.

For a large or contested design, run the **arena** skill instead of sketching alone.

For multi-unit work, also compare how independently each shape can be implemented and verified, per **principle-separate-before-serializing-shared-state**. At comparable simplicity, prefer fewer shared edits and blocking decisions. Reuse existing contracts; do not add interfaces or layers solely to enable more workers. With the chosen shape, name each unit's outcome, write paths, shared contracts, start / verify / land dependencies and independent check, and what can proceed while a unit remains busy. Skip this for a small coupled change.

Before presenting or implementing the complete design, run **founding-engineer** per the independent plan-review protocol in **principle-laziness-protocol**. Return its report and the plan owner's disposition alongside the design. An arena runner supplies its proposal to the parent; only the parent dispatches this review of the synthesized design.
