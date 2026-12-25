// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: String.raw, i18n: { _: (id: string) => id } }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const rpc = vi.hoisted(() => ({
  me: vi.fn(),
  models: { list: vi.fn(), harnessAuth: vi.fn(), setDefault: vi.fn() },
  integrationSetup: { get: vi.fn() },
  bots: { get: vi.fn(), update: vi.fn() },
  threads: { messages: vi.fn() },
  mcp: { assignments: { approve: vi.fn() } },
  onboarding: { start: vi.fn(), promptFocus: vi.fn() },
}));
vi.mock("../lib/rpc", () => ({
  rpc,
  harnessAuth: rpc.models.harnessAuth,
  selectSpace: () => true,
}));

import { characterById, ONBOARDING_BOTS } from "@tangow/contracts";
import { OnboardingPage } from "./Onboarding";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  HTMLImageElement.prototype.decode = () => Promise.resolve();
  Element.prototype.scrollIntoView = () => {};
  rpc.me.mockResolvedValue({
    needsModel: false,
    spaceId: "space_1",
    primarySpaceId: "space_1",
    primaryBotId: "bot_1",
  });
  rpc.bots.get.mockResolvedValue({
    id: "bot_1",
    avatarCharacter: "scout",
    spawnKey: "onboarding:first",
  });
  rpc.bots.update.mockResolvedValue({ id: "bot_1" });
  rpc.threads.messages.mockResolvedValue({ entries: [] });
  rpc.models.list.mockResolvedValue([]);
  rpc.integrationSetup.get.mockResolvedValue({ needsSetup: false });
  rpc.onboarding.start.mockResolvedValue(undefined);
  rpc.onboarding.promptFocus.mockResolvedValue(undefined);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function open() {
  const router = createMemoryRouter(
    [
      { path: "/onboarding", element: <OnboardingPage /> },
      { path: "/app", element: <p>app</p> },
      { path: "/app/:botId", element: <p>conversation</p> },
    ],
    { initialEntries: ["/onboarding"] },
  );
  await act(async () => root.render(<RouterProvider router={router} />));
  return router;
}

const button = (name: string) =>
  [...container.querySelectorAll("button")].find((candidate) => candidate.textContent === name);

async function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("keeps a successful Claude login when saving Sonnet fails and retries the save on Continue", async () => {
  rpc.me.mockResolvedValue({
    userId: "retry-user",
    needsModel: true,
    primaryBotId: "bot_1",
    primarySpaceId: "space_1",
    spaceId: "space_1",
  });
  rpc.models.harnessAuth
    .mockResolvedValueOnce({ status: "disconnected" })
    .mockResolvedValueOnce({ status: "connected" });
  rpc.models.setDefault
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ ok: true });

  await open();
  await act(async () => button("Sign in")!.click());
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Try again");
  await act(async () => button("Continue")!.click());
  await act(async () => vi.runOnlyPendingTimersAsync());
  expect(container.querySelector('input[aria-label="Bot name"]')).not.toBeNull();
});

it("says it could not set the bot up, then dresses it with the same choice on Try again", async () => {
  const second = ONBOARDING_BOTS[1].id;
  rpc.bots.update.mockRejectedValueOnce(new Error("offline"));
  const router = await open();

  await act(async () =>
    container
      .querySelector<HTMLInputElement>(`input[aria-label="${characterById(second).name}"]`)
      ?.click(),
  );
  await type(container.querySelector<HTMLInputElement>('input[aria-label="Bot name"]')!, "Pip");
  await act(async () => button("Continue")?.click());
  expect(container.textContent).toContain("Couldn't set up Pip.");
  expect(router.state.location.pathname).toBe("/onboarding");

  await act(async () => button("Try again")?.click());
  await act(async () => vi.advanceTimersByTime(1199));
  expect(router.state.location.pathname).toBe("/onboarding");
  await act(async () => vi.advanceTimersByTime(1));

  expect(rpc.bots.update).toHaveBeenLastCalledWith({
    botId: "bot_1",
    name: "Pip",
    avatarCharacter: second,
  });
  expect(router.state.location.pathname).toBe("/app/bot_1");
});

it("starts on the strip's first bot, not the server's pick, and names it after the character when cleared", async () => {
  await open();
  const first = ONBOARDING_BOTS[0]!.id;

  const field = container.querySelector<HTMLInputElement>('input[aria-label="Bot name"]')!;
  expect(field.value).toBe(characterById(first).name);
  await type(field, "");
  expect(container.querySelector("h1")?.textContent).toContain(
    `Meet ${characterById(first).name}.`,
  );
  await act(async () => button("Continue")?.click());

  expect(rpc.bots.update).toHaveBeenCalledWith({
    botId: "bot_1",
    name: characterById(first).name,
    avatarCharacter: first,
  });
});

it.each([
  ["whose conversation has begun", { entries: [{ id: "entry_1" }] }, "onboarding:first"],
  ["the person chose, still silent", { entries: [] }, null],
])("opens a primary bot %s without showing the choice", async (_case, thread, spawnKey) => {
  rpc.threads.messages.mockResolvedValue(thread);
  rpc.bots.get.mockResolvedValue({ id: "bot_1", avatarCharacter: "scout", spawnKey });
  const router = await open();

  expect(router.state.location.pathname).toBe("/app/bot_1");
  expect(container.querySelector('input[aria-label="Bot name"]')).toBeNull();
});
