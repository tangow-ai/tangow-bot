import { expect, it, vi } from "vitest";

vi.mock("./i18n", () => ({
  t: (text: string, values?: Record<string, string>) =>
    text.replace(/{(\w+)}/g, (_, key) => values?.[key] ?? ""),
}));

import { voiceLineCopy } from "./voice-line";

const service = { id: "fake", name: "Fake", company: "Acme" };

it("sends a refused or used up service to what repairs it", () => {
  const refused = { botId: "bot", end: "refused" } as const;
  expect(voiceLineCopy(refused)).toBeUndefined();
  expect(voiceLineCopy({ ...refused, service })).toMatchObject({
    sentence: "Argh, Fake is no longer connected",
    fix: { opens: { pathname: "/providers", params: { voice: "fake" } } },
  });
  expect(voiceLineCopy({ ...refused, service: { ...service, subscription: "plan" } })?.fix).toEqual(
    {
      label: "Reconnect",
      opens: { pathname: "/providers", params: { provider: "plan" } },
    },
  );
  expect(voiceLineCopy({ ...refused, end: "quota", service })?.fix?.opens).toBe("/voice-live");
  expect(voiceLineCopy({ ...refused, service: null })).toEqual({
    failed: true,
    sentence: "Argh, voice couldn't start",
  });
});
