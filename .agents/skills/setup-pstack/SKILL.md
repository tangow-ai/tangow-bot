---
name: setup-pstack
description: Configure which models pstack uses per role and at what budget. Detects your available models, writes a model config that overrides the skill defaults, and writes the poteto-agent and comment-sicko subagents at the matching effort. Use for /setup-pstack, "configure pstack models", "pstack budget", or changing pstack's model choices.
---

# Setup pstack

Write the pstack model config, which sets pstack's model per role. In Claude Code it is `~/.claude/pstack-models.md`, a plain Markdown file skills read explicitly. In Cursor it is `~/.cursor/rules/pstack-models.mdc`, an always-applied rule.

## Steps

### 1. Detect available models

In Claude Code the detected set is the `model` enum of the `Agent` tool: `opus`, `sonnet`, `haiku`, `fable`. The alias `inherit` is always valid even though it is not a detected model. It means the role runs on the parent session model (omit Agent `model`). Accept `inherit-parent` and `auto` as synonyms and write them as `inherit`.

In Cursor, enumerate the model slugs you can pass to a `Task` subagent in this session. If Cursor also exposes a models API or CLI that lists the user's entitled models, prefer it. The aliases `inherit-parent` and `auto` are always valid there.

If you cannot detect any, ask the user to paste the models they have access to. Never write a real model you have not confirmed is available.

### 2. Load current state

The default role-to-model mapping is the shape shown in step 5 below. If the config file already exists, read it and treat its `# budget` line and its role values as the current choices. Otherwise start from those defaults. A line whose role is not in step 5, such as `hardest tasks`, `architect runners`, `how explainer`, `why synthesizer`, or `reflect tooling`, is from a retired role. Drop it.

A config without the `# defaults: 3` line comes from an older setup. That setup wrote a line for every role and defaulted code to `sonnet`, so some of its values are old defaults, not choices. Before step 3, a `sonnet` value in `feature, refactoring`, `bug-fix`, `perf-issue`, `hillclimb`, or `swarm workers` takes the role's step 5 default. Every other value is the user's choice and stays, including every `inherit` value. Tell the user which values you replaced.

### 3. Budget, map, and confirm

**(a) Ask for a budget.** Prefer AskUserQuestion over free text. Offer these three options with these exact labels, and name the current budget when the config records one. With no config, say that `max` matches the skill defaults.

- `max — table defaults`
- `balanced — opus only for judgment`
- `economy — sonnet and haiku`

**(b) Apply it.** Build the working table from the skill defaults, and on a re-run keep any role you changed by model, list, or alias (`inherit`). `max` leaves every role as in that table. `balanced` turns every `opus` into `sonnet`, panel entries included, except in `judgment and prose`. `fable` stays. `economy` turns every `opus` and `fable` into `sonnet` and every `sonnet` into `haiku`. Panels keep their length. If the result is not a detected model, mark the role as needing a choice. `inherit` does not change.

Cursor has per-slug reasoning effort instead of tiers. There, offer `large — xhigh reasoning`, `medium — high reasoning`, and `small — medium reasoning`. They keep each role's default effort, lower it one step, or lower it two steps on the ladder `xhigh` > `high` > `medium` > `low`, and no role runs above `xhigh`. The effort token is the last token, or the one before a trailing `fast`. If the result is not a detected slug, use the same family's detected slug with the highest effort at or below the target.

**(c) Show the roles and confirm.** Show every role with its model, marking any real model not in the detected set as needing a choice. Also list each line step 2 dropped. Ask whether to accept as-is or change specific roles, offering the detected models plus `inherit` as the options. Prefer AskUserQuestion over free text. For panel roles (arena runners, interrogate reviewers) the value is a list, and one subagent runs per entry, alias entries included, so the list length sets the count. `arena cross-judge pool` is also a list, but Arena runs one judge. It tries only values whose model family differs from the parent's, in list order, so order it by preference. An `inherit` value never judges. `swarm workers` is the default model for every worker unless a race or comparison assigns another model per arm.

### 4. Validate

Every real model written must be in the detected set. `inherit` (and in Cursor `inherit-parent` and `auto`) always passes. If a chosen real model is not available, stop and ask again.

### 5. Write the config

Write the config file with the `# defaults: 3` line, a `# budget` line with the chosen label, and one line per role, using the same labels poteto-mode uses. Overwrite the whole file so re-runs stay idempotent. In Claude Code, write `~/.claude/pstack-models.md` with no frontmatter. Shape:

```
# pstack model configuration. One line per role. Delete a line to fall back to the skill default.
# `inherit` as a value: the role runs on the parent session model (omit Agent `model`). Alias entries in a panel list still count toward its fan-out.
# defaults: 3
# budget: max
feature, refactoring: opus
bug-fix: opus
perf-issue: opus
hillclimb: opus
judgment and prose: opus
arena runners: opus, fable, sonnet
arena cross-judge pool: opus, fable, sonnet
swarm workers: opus
interrogate reviewers: opus, fable, sonnet
```

In Cursor, write `~/.cursor/rules/pstack-models.mdc` with this frontmatter above the same lines, `inherit-parent` or `auto` as the alias, and `# budget: large (xhigh)` style budget lines.

```
---
description: pstack per-role model choices (overrides skill defaults)
alwaysApply: true
---
```

Cursor default slugs map from the Claude table as `opus` to `claude-opus-5-5-xhigh-fast` (`claude-opus-5-5-high-fast` for `swarm workers` and panel seats), `fable` to `claude-fable-5-2-high`, and a panel's `sonnet` seat to `gemini-4-neon-xhigh`.

### 6. Write the subagent definitions (Claude Code only)

poteto-mode picks effort through `subagent_type`, so each delegate tier pins its effort in its definition, and `no-comments` spawns `comment-sicko`. Write those agents from the chosen budget. Skip this step in Cursor.

Write them to the `agents/` directory beside the `skills/` directory pstack is installed in: `<project>/.claude/agents/` for a project install, `~/.claude/agents/` for a user install. Replace `{{POTETO_MODE_DIR}}` with the path of poteto-mode's folder as a delegate reads it: `.claude/skills/poteto-mode` for a project install, the absolute path for a user install. Overwrite each file whole so re-runs stay idempotent, and never touch other files in that directory.

Each file is YAML frontmatter, a blank line, then the body read verbatim from `references/`.

| File | `description` | `model` | `effort` max / balanced / economy | Body |
|---|---|---|---|---|
| `poteto-agent.md` | General-purpose delegate for poteto-mode playbook steps. Use for code-writing delegates and ad-hoc helpers spawned inside a poteto-mode playbook. Routed workflow skills (interrogate, swarm) pick their own subagent_type. | none | none | `poteto-agent-body.md` |
| `poteto-agent-medium.md` | poteto-mode delegate on `<model>` at `<effort>` effort. Use for feature/refactoring, bug-fix, perf-issue, hillclimb, swarm workers, verification, and routine work. | `feature, refactoring` | `medium` / `low` / `low` | `poteto-agent-body.md` |
| `poteto-agent-high.md` | poteto-mode delegate on `<model>` at `<effort>` effort. Use for judgment and prose, and for the hardest or subtlest work. | `judgment and prose` | `high` / `high` / `medium` | `poteto-agent-body.md` |
| `poteto-agent-xhigh.md` | poteto-mode delegate on `<model>` at `<effort>` effort. Use for steps the user explicitly asks to run at maximum effort. | `judgment and prose` | `xhigh` / `xhigh` / `high` | `poteto-agent-body.md` |
| `comment-sicko.md` | A deranged comment-hater that savors deletion and condemns workaround code. | `judgment and prose` | `high` / `medium` / `low` | `comment-sicko-body.md` |

`name` is the file name without `.md`. A `model` column names the role whose step 5 value the agent uses as its default; the per-call `model` still overrides it. Omit `model` when that value is `inherit`, and drop "on `<model>`" from the description. The tier names stay fixed because poteto-mode routes by them, so in `economy` `poteto-agent-high` runs at medium effort.

### 7. Confirm

Tell the user the config and the agents were written, where, and that they apply to new sessions. Re-running this skill updates both.

### 8. Offer a verification skill (optional)

Check whether the project has a way to drive the real app for proof (a `verify-*` skill, or an existing harness). If not, offer once: "want a project-local verification skill, so agents can drive the app the way a user does and prove changes work? I can generate one with /create-verification-skill." On yes, invoke `/create-verification-skill` (resolves wherever pstack is installed: workspace, user, or plugin). On no, move on without pushing.

### 9. Offer a formal verification skill (optional)

Check whether the project already has a formal verification skill (a project skill that runs a model checker, a proof, or another verifier against the code). If not, offer once: "want a formal verification skill, so agents can prove a key property of your code holds in every case in scope, not only the cases tests reach? I can generate one with /create-formal-verification-skill." On yes, invoke `/create-formal-verification-skill` (resolves wherever pstack is installed: workspace, user, or plugin). On no, move on without pushing.
