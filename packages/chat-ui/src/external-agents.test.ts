import { expect, it, vi } from "vitest";
import { agentDates, agentSetup } from "./external-agents.js";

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
  expect(agentSetup("Claude", "http://agent.example.org/mcp")).toBeNull();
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

it("uses the device's calendar day and includes the year for older activity", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 0, 1, 23, 45));
    const agent = {
      id: "grant",
      clientName: "Agent",
      spaceId: "space",
      spaceName: "Studio",
      scopes: [],
      createdAt: new Date(2025, 11, 30, 12).toISOString(),
      lastUsedAt: new Date(2026, 0, 1, 0, 15).toISOString(),
    };
    expect(agentDates(agent, "en-US", "Today", "Never")).toMatchObject({
      summary: "Today",
      shortConnected: "Dec 30, 2025",
    });
    agent.lastUsedAt = new Date(2025, 11, 31, 23, 59).toISOString();
    expect(agentDates(agent, "en-US", "Today", "Never")).toMatchObject({
      summary: "Dec 31, 2025",
      shortLastUsed: "Dec 31, 2025",
    });
  } finally {
    vi.useRealTimers();
  }
});
