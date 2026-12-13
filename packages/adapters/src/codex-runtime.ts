import type { AgentRuntime } from "@tangow/adapter-kit";

/** Placeholder for the controller runtime that runs `codex exec` with the member's ChatGPT token. */
export function createCodexRuntime(_dataDir: string): AgentRuntime {
  throw new Error("Codex runtime is not implemented yet.");
}
