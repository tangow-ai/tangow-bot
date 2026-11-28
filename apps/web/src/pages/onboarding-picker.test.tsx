// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: String.raw }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const rpc = vi.hoisted(() => ({
  me: vi.fn(),
  models: { list: vi.fn() },
  integrationSetup: { get: vi.fn() },
  bots: { list: vi.fn(), create: vi.fn() },
  mcp: { assignments: { approve: vi.fn() } },
  onboarding: { start: vi.fn(), promptFocus: vi.fn() },
}));
vi.mock("../lib/rpc", () => ({ rpc }));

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
  rpc.me.mockResolvedValue({ needsModel: false });
  rpc.models.list.mockResolvedValue([]);
  rpc.integrationSetup.get.mockResolvedValue({ needsSetup: false });
  rpc.bots.list.mockResolvedValue([]);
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

it("says it could not create the bot, then creates it with the same choice on Try again", async () => {
  const second = ONBOARDING_BOTS[1].id;
  rpc.bots.create
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ id: "bot_1" });
  const router = await open();

  await act(async () =>
    container
      .querySelector<HTMLInputElement>(`input[aria-label="${characterById(second).name}"]`)
      ?.click(),
  );
  await type(container.querySelector<HTMLInputElement>('input[aria-label="Bot name"]')!, "Pip");
  await act(async () => button("Continue")?.click());
  expect(container.textContent).toContain("Couldn't create Pip.");
  expect(router.state.location.pathname).toBe("/onboarding");

  await act(async () => button("Try again")?.click());
  await act(async () => vi.advanceTimersByTime(1199));
  expect(router.state.location.pathname).toBe("/onboarding");
  await act(async () => vi.advanceTimersByTime(1));

  expect(rpc.bots.create).toHaveBeenCalledTimes(2);
  expect(rpc.bots.create).toHaveBeenLastCalledWith(
    expect.objectContaining({ name: "Pip", avatarCharacter: second, spawnKey: "onboarding:first" }),
  );
  expect(router.state.location.pathname).toBe("/app/bot_1");
});

it("names the bot after its character when the field is cleared", async () => {
  const first = ONBOARDING_BOTS[0].id;
  rpc.bots.create.mockResolvedValue({ id: "bot_1" });
  await open();

  await type(container.querySelector<HTMLInputElement>('input[aria-label="Bot name"]')!, "");
  expect(container.querySelector("h1")?.textContent).toContain(
    `Meet ${characterById(first).name}.`,
  );
  await act(async () => button("Continue")?.click());

  expect(rpc.bots.create).toHaveBeenCalledWith(
    expect.objectContaining({ name: characterById(first).name }),
  );
});

it("opens a first bot that already exists without showing the choice", async () => {
  rpc.bots.list.mockResolvedValue([{ id: "bot_9", name: "Dax", spawnKey: "onboarding:first" }]);
  const router = await open();

  expect(router.state.location.pathname).toBe("/app/bot_9");
  expect(rpc.bots.create).not.toHaveBeenCalled();
});

it("leaves a space that has only other bots for the app", async () => {
  rpc.bots.list.mockResolvedValue([{ id: "bot_3", name: "Sam", spawnKey: null }]);
  const router = await open();

  expect(router.state.location.pathname).toBe("/app");
});
