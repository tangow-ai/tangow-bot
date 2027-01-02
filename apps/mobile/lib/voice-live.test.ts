import type { VoiceCatalogEntry, VoiceStatus } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import { liveServiceRows, liveServiceSummary, liveVoiceChoice } from "./voice-live";

const entry = (id: string, live?: VoiceCatalogEntry["live"]): VoiceCatalogEntry => ({
  id,
  name: id,
  description: "",
  transcribe: true,
  live,
});

const voices: NonNullable<VoiceCatalogEntry["live"]>["voices"] = [
  { id: "first", label: "First" },
  { id: "second", label: "Second" },
];

const catalog = [
  entry("speech-only"),
  entry("signed", {
    name: "Signed",
    recommended: true,
    subscription: "model-account",
    voices,
  }),
  entry("keyed", { name: "Keyed", voices: [{ id: "only", label: "Only" }] }),
];

const status = (patch: Partial<VoiceStatus> = {}): VoiceStatus => ({
  configured: false,
  ready: false,
  transcribe: false,
  live: false,
  provider: null,
  voiceId: "",
  ...patch,
});

describe("liveServiceRows", () => {
  it("lists only voice mode services and leads each to what connects it", () => {
    expect(
      liveServiceRows(catalog, status()).map((row) => [row.name, row.opensWith, row.connect]),
    ).toEqual([
      ["Signed", "subscription", { provider: "model-account" }],
      ["Keyed", "apiKey", { voice: "keyed" }],
    ]);
  });

  it("recommends a service only while none is chosen", () => {
    const recommended = (value: VoiceStatus) =>
      liveServiceRows(catalog, value).map((row) => row.recommended);
    expect(recommended(status())).toEqual([true, false]);
    expect(recommended(status({ liveProvider: "keyed" }))).toEqual([false, false]);
  });

  it("checks the chosen service only while it is connected", () => {
    const signed = (connection: "connected" | "reconnect") =>
      liveServiceRows(
        catalog,
        status({ liveProvider: "signed", liveConnections: { signed: connection } }),
      )[0];
    expect(signed("connected")?.chosen).toBe(true);
    expect(signed("reconnect")?.chosen).toBe(false);
  });
});

describe("liveServiceSummary", () => {
  it("names the chosen service and says when it needs reconnecting", () => {
    expect(liveServiceSummary(catalog, status())).toEqual({ name: undefined, reconnect: false });
    expect(
      liveServiceSummary(
        catalog,
        status({ liveProvider: "signed", liveConnections: { signed: "reconnect" } }),
      ),
    ).toEqual({ name: "Signed", reconnect: true });
  });
});

describe("liveVoiceChoice", () => {
  const chosen = (provider: string, connection: "connected" | "reconnect", voiceId?: string) =>
    liveVoiceChoice(
      catalog,
      status({
        liveProvider: provider,
        liveVoiceId: voiceId,
        liveConnections: { [provider]: connection },
      }),
    );

  it("offers the chosen service's voices, the first one by default", () => {
    expect(chosen("signed", "connected")?.selected.id).toBe("first");
    expect(chosen("signed", "connected", "second")?.selected.id).toBe("second");
  });

  it("offers nothing for a single voice or a sign-in to renew", () => {
    expect(chosen("keyed", "connected")).toBeNull();
    expect(chosen("signed", "reconnect")).toBeNull();
  });
});
