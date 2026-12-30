import { expect, it } from "vitest";
import { agentSetup } from "./external-agents.js";

it("keeps local servers available to local clients only", () => {
  for (const host of [
    "localhost",
    "10.0.0.1",
    "[fd00::1]",
    "office.local",
    "agent.example.org:8443",
  ]) {
    const url = `https://${host}/mcp`;
    expect(agentSetup("Claude", url)).toBeNull();
    expect(agentSetup("Other", url)).toBe(url);
  }
  expect(agentSetup("Claude", "https://agent.example.org/mcp")).toBe(
    "https://agent.example.org/mcp",
  );
});

it("never includes shell operators from a configured host in a command", () => {
  for (const client of ["Claude Code", "Codex"] as const) {
    expect(agentSetup(client, "https://agent;id;/mcp")).toBeNull();
    expect(agentSetup(client, "https://$(id).example.org/mcp")).toBeNull();
    expect(agentSetup(client, "http://[::1]:5180/mcp")).toContain("'http://[::1]:5180/mcp'");
  }
});
