import type { HarnessDeclaration } from "./worker-protocol.js";

export const PI_NATIVE_HARNESS: HarnessDeclaration = {
  name: "pi-native",
  capabilities: ["native-loop", "steering", "subagents", "resume"],
};

export const CLAUDE_CODE_HARNESS: HarnessDeclaration = {
  name: "claude-code",
  capabilities: ["native-loop", "subagents", "steering"],
};

/** What a worker harness calls a Tangow tool: the controller's MCP server is named `tangow`. */
export const TANGOW_TOOL_PREFIX = "mcp__tangow__";

/** Resolve the controller's selected harness without loading a guest implementation. */
export function workerHarness(name: string): HarnessDeclaration {
  switch (name) {
    case "pi-native":
      return PI_NATIVE_HARNESS;
    case "claude-code":
      return CLAUDE_CODE_HARNESS;
    default:
      throw new Error(`Unknown worker harness: ${name}`);
  }
}
