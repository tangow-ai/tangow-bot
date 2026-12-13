import type { HarnessDeclaration } from "./worker-protocol.js";

export const PI_NATIVE_HARNESS = {
  name: "pi-native" as const,
  capabilities: ["native-loop", "steering", "subagents", "resume"],
} satisfies HarnessDeclaration;

export const CLAUDE_CODE_HARNESS = {
  name: "claude-code" as const,
  capabilities: ["native-loop", "steering", "subagents"],
} satisfies HarnessDeclaration;

export const CODEX_HARNESS = {
  name: "codex" as const,
  capabilities: ["native-loop", "steering", "subagents"],
} satisfies HarnessDeclaration;

/** What a worker harness calls a Tangow tool: the controller's MCP server is named `tangow`. */
export const TANGOW_TOOL_PREFIX = "mcp__tangow__";

/** Resolve the controller's selected harness without loading a guest implementation. */
export function workerHarness(name: string): HarnessDeclaration {
  switch (name) {
    case "pi-native":
      return PI_NATIVE_HARNESS;
    default:
      throw new Error(`Unknown worker harness: ${name}`);
  }
}
