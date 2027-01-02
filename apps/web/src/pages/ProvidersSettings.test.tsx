// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const voice = vi.hoisted(() => ({
  catalog: vi.fn(),
  credentials: vi.fn(),
  connect: vi.fn(),
}));
vi.mock("../lib/rpc", () => ({ rpc: { voice }, harnessAuth: {} }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw(parts, ...values),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
  Plural: () => null,
}));
vi.mock("@tangow/chat-ui/harness-auth", () => ({ useHarnessAuth: () => ({}) }));
vi.mock("./model-settings/model-detail", () => ({ ModelDetail: () => null }));
vi.mock("./model-settings/use-model-settings", () => ({
  useModelSettings: () => ({ providerQuery: "", filteredGroups: [] }),
}));

import { ProvidersSettings } from "./ProvidersSettings";

const catalog = [
  { id: "openai", name: "OpenAI", description: "", transcribe: true },
  { id: "cartesia", name: "Cartesia", description: "", transcribe: false },
  { id: "live-only", name: "Live only", description: "", transcribe: false, synthesize: false },
];

async function show(screen: ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  voice.catalog.mockResolvedValue(catalog);
  voice.credentials.mockResolvedValue([]);
  const container = document.createElement("div");
  document.body.append(container);
  await act(async () => createRoot(container).render(screen));
  return container;
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("says in Connections what each voice key is for", async () => {
  const container = await show(<ProvidersSettings />);
  const row = (id: string) => container.querySelector(`[data-opens="voice:${id}"]`)?.textContent;
  expect(row("openai")).toBe("OpenAIDictation and read aloud");
  expect(row("cartesia")).toBe("CartesiaRead aloud only");
  expect(row("live-only")).toBe("Live onlyVoice mode");
});

it("opens Connections on the voice service it is given, ready for its key", async () => {
  voice.connect.mockResolvedValue({});
  const container = await show(<ProvidersSettings initialRow="voice:live-only" />);
  const key = container.querySelector<HTMLInputElement>('input[type="password"]')!;
  await act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setValue.call(key, "fixture-key");
    key.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const connect = [...container.querySelectorAll("button")].find(
    (button) => button.textContent === "Connect",
  );
  await act(async () => connect!.click());
  expect(voice.connect).toHaveBeenCalledWith({ provider: "live-only", apiKey: "fixture-key" });
});
