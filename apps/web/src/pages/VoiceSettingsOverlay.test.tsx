// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const voice = vi.hoisted(() => ({
  catalog: vi.fn(),
  credentials: vi.fn(),
  status: vi.fn(),
  voices: vi.fn(async () => [{ id: "alloy", label: "Alloy" }]),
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
import { VoiceSettingsOverlay } from "./VoiceSettingsOverlay";

const catalog = [
  { id: "openai", name: "OpenAI", description: "", transcribe: true },
  { id: "cartesia", name: "Cartesia", description: "", transcribe: false },
  { id: "live-only", name: "Live only", description: "", transcribe: false, synthesize: false },
];

async function show(screen: ReactNode, connected: string[], chosen: string | null = null) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  voice.catalog.mockResolvedValue(catalog);
  voice.credentials.mockResolvedValue(
    connected.map((provider) => ({ id: provider, provider, voiceId: "alloy" })),
  );
  voice.status.mockResolvedValue({ provider: chosen, ready: Boolean(chosen) });
  const container = document.createElement("div");
  document.body.append(container);
  await act(async () => createRoot(container).render(screen));
  return container;
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const settings = <VoiceSettingsOverlay embedded onClose={() => {}} onOpenProviders={() => {}} />;

it("offers only providers that can speak where a voice is chosen", async () => {
  const connected = ["live-only", "openai", "cartesia"];
  const { textContent } = await show(settings, connected, "openai");
  expect(textContent).toContain("Cartesia");
  expect(textContent).not.toContain("Live only");
});

it("still asks for a voice provider when the only key cannot speak", async () => {
  const container = await show(settings, ["live-only"]);
  expect(container.textContent).toContain("Connect a voice provider");
  expect(container.querySelector("select")).toBeNull();
});

it("does not say in Connections that a provider without synthesis can speak", async () => {
  const container = await show(<ProvidersSettings />, []);
  const row = (id: string) => container.querySelector(`[data-opens="voice:${id}"]`)?.textContent;
  expect(row("openai")).toBe("OpenAISpeak + transcribe");
  expect(row("cartesia")).toBe("CartesiaSpeak only");
  expect(row("live-only")).toBe("Live only");
});
