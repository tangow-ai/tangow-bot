import { describe, expect, it } from "vitest";
import { notificationsEnabled } from "./run-notifications.js";

describe("notificationsEnabled", () => {
  it("notifies for a group unless its person silenced it, and for a bot only when it asks", () => {
    expect(notificationsEnabled({ groupId: null, notifyOnFinish: false, muted: false })).toBe(
      false,
    );
    expect(notificationsEnabled({ groupId: null, notifyOnFinish: true, muted: false })).toBe(true);
    expect(notificationsEnabled({ groupId: "group-1", notifyOnFinish: false, muted: false })).toBe(
      true,
    );
    expect(notificationsEnabled({ groupId: "group-1", notifyOnFinish: true, muted: true })).toBe(
      false,
    );
  });
});
