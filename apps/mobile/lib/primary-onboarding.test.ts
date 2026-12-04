import { PRIMARY_BOT_SPAWN_KEY } from "@tangow/contracts";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileMe } from "./api";
import { rpc, selectSpace } from "./api";
import {
  dressPrimaryBot,
  finishOnboarding,
  firstBotName,
  followOnboarding,
  leaveOnboarding,
} from "./primary-onboarding";

vi.mock("./api", () => ({
  rpc: vi.fn(async () => undefined),
  selectSpace: vi.fn(async () => true),
}));

beforeEach(() => vi.mocked(rpc).mockClear());

const me = (needsOnboarding: boolean) =>
  ({
    spaceId: "team",
    primaryBotId: "chief",
    primarySpaceId: "personal",
    needsOnboarding,
  }) as MobileMe;

it("opens the model settings once in the personal space, then asks the primary bot's focus", async () => {
  const open = vi.fn();

  await followOnboarding(me(true), open);
  await followOnboarding(me(true), open);
  expect(selectSpace).toHaveBeenCalledWith("personal");
  expect(open).toHaveBeenCalledOnce();
  expect(rpc).not.toHaveBeenCalled();

  await followOnboarding(me(false), open);
  await followOnboarding(me(false), open);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("onboarding/promptFocus", { botId: "chief" });
});

const router = () => ({ replace: vi.fn(), dismissTo: vi.fn(), push: vi.fn() });

/** The server as `rpc` sees it: a primary bot with a thread, and whatever else a test overrides. */
function serve(procs: Record<string, unknown>) {
  vi.mocked(rpc).mockImplementation(async (proc: string) => {
    const reply = procs[proc];
    if (reply instanceof Error) throw reply;
    return reply as never;
  });
}

const fresh = {
  "bots/get": { name: "Chief", spawnKey: PRIMARY_BOT_SPAWN_KEY },
  "threads/messages": { entries: [] },
};

afterEach(() => vi.mocked(rpc).mockReset());

it("starts the primary bot and asks the focus when the steps end, then opens its thread over home", async () => {
  serve({});
  const nav = router();
  await followOnboarding(me(true), vi.fn());
  await finishOnboarding("chief", nav, "Chief");
  await followOnboarding(me(false), vi.fn());

  expect(vi.mocked(rpc).mock.calls.map(([proc]) => proc)).toEqual([
    "onboarding/start",
    "onboarding/promptFocus",
    "integrationSetup/get",
  ]);
  expect(nav.dismissTo).toHaveBeenCalledExactlyOnceWith("/");
  expect(nav.push).toHaveBeenCalledExactlyOnceWith({
    pathname: "/thread",
    params: { botId: "chief", name: "Chief" },
  });
});

it("does not ask the focus when the bot did not start, and home does not ask either", async () => {
  serve({ "onboarding/start": new Error("offline") });
  await followOnboarding(me(true), vi.fn());
  await finishOnboarding("chief", router());
  await followOnboarding(me(false), vi.fn());
  expect(rpc).not.toHaveBeenCalledWith("onboarding/promptFocus", expect.anything());
});

it("opens the server's integrations before the thread when they are due", async () => {
  serve({ "integrationSetup/get": { needsSetup: true } });
  const nav = router();
  await finishOnboarding("chief", nav, "Chief");
  expect(nav.dismissTo).toHaveBeenCalledExactlyOnceWith("/integration-setup");
  expect(nav.push).not.toHaveBeenCalled();
});

it("offers the choice only for the untouched bot made at sign-up with an empty thread", async () => {
  serve(fresh);
  const nav = router();
  await leaveOnboarding("chief", nav);
  expect(nav.replace).toHaveBeenCalledExactlyOnceWith({
    pathname: "/first-bot",
    params: { botId: "chief" },
  });
  expect(rpc).not.toHaveBeenCalledWith("onboarding/start", expect.anything());
});

it.each([
  ["a bot the person chose", { ...fresh, "bots/get": { name: "Scout", spawnKey: null } }],
  ["a bot that has already spoken", { ...fresh, "threads/messages": { entries: [{}] } }],
])("goes straight to the thread for %s", async (_label, procs) => {
  serve(procs);
  const nav = router();
  await leaveOnboarding("chief", nav);
  expect(nav.replace).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledWith("onboarding/start", { botId: "chief" });
  expect(nav.push).toHaveBeenCalledOnce();
});

it("sends the character's name when the field was emptied, the typed one otherwise", () => {
  expect(firstBotName(null, "atlas")).toBe("Atlas");
  expect(firstBotName("", "atlas")).toBe("Atlas");
  expect(firstBotName("  ", "atlas")).toBe("Atlas");
  expect(firstBotName(" Max ", "atlas")).toBe("Max");
});

it("holds a cycle of the dots however fast the bot is dressed", async () => {
  vi.useFakeTimers();
  serve({});
  let done = false;
  void dressPrimaryBot("chief", "Max", "atlas").then(() => {
    done = true;
  });
  await vi.advanceTimersByTimeAsync(1100);
  expect(done).toBe(false);
  await vi.advanceTimersByTimeAsync(200);
  expect(done).toBe(true);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("bots/update", {
    botId: "chief",
    name: "Max",
    avatarCharacter: "atlas",
  });
  vi.useRealTimers();
});
