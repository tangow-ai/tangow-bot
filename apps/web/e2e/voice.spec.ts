import type { Page } from "@playwright/test";
import {
  captureBothThemes,
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  rpc,
  signup,
} from "./helpers";
import { expect, test } from "./test";

test("a voice key saved in Connections enables spoken replies", async ({ page }, testInfo) => {
  const stamp = Date.now();
  const userName = `Voice ${stamp}`;
  await signup(page, `voice-${stamp}@tangow.test`, "password12", userName);
  await completeOnboarding(page);

  await expect(page.getByTestId("open-computer-panel")).toBeVisible();
  await captureBothThemes(page, testInfo, "voice-header");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureBothThemes(page, testInfo, "voice-header-phone");
  await page.setViewportSize({ width: 1280, height: 720 });

  const preparedOff = await rpc<{ ready: boolean }>(page, "voice/prepare", {
    text: "Hello there.",
  });
  expect(preparedOff.ready).toBe(false);

  const settings = await openUserSettings(page, "providers");
  const providers = settings.getByTestId("providers-settings");
  const voiceProviders = providers.getByRole("region", { name: "Voice", exact: true });
  await voiceProviders.getByRole("button", { name: /Scripted/ }).click();
  const apiKeyInput = providers.getByPlaceholder(/Paste your API key/);
  await expect(apiKeyInput).toHaveAttribute("autocomplete", "new-password");
  await apiKeyInput.fill("fake-scripted-voice-key");
  await providers.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(voiceProviders.getByText("Connected", { exact: true })).toBeVisible();
  await expect(providers.getByRole("button", { name: "Replace key" })).toBeVisible();
  await expect(providers.getByRole("button", { name: "Disconnect", exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "providers-voice-connected");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "providers-voice-connected-phone");

  await settings.getByRole("button", { name: "Connections", exact: true }).click();
  await settings.getByRole("button", { name: "Settings", exact: true }).click();
  await settings.getByTestId("settings-list-voice").click();
  await settings.getByRole("button", { name: "Dictation and read aloud Scripted" }).click();
  const voiceSettings = settings.getByTestId("voice-page");
  await expect(voiceSettings.getByLabel("Voice", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "voice-settings-phone");
  await page.setViewportSize({ width: 1280, height: 720 });
  await captureScreenshot(page, testInfo, "voice-settings");

  const spoken = page.waitForResponse(
    (response) => response.url().includes("/api/voice/speak") && response.ok(),
  );
  await page.getByRole("button", { name: "Hear a sample" }).click();
  const clip = await spoken;
  expect(clip.headers()["content-type"]).toContain("audio/mpeg");

  const credentials = await rpc<Array<{ hasKey: boolean; provider: string }>>(
    page,
    "voice/credentials",
    {},
  );
  expect(credentials).toEqual([expect.objectContaining({ hasKey: true, provider: "scripted" })]);
  expect(JSON.stringify(credentials)).not.toContain("fake-scripted-voice-key");

  await page.getByRole("button", { name: "Close voice settings" }).click();

  const composer = page.getByPlaceholder(/Message/);
  await composer.fill("say hello");
  await page.keyboard.press("Enter");
  // Speak now lives in the row's hover pill, so the row needs a hover first.
  // A reply can render more than one text bubble; speak the latest one.
  const replyRow = page
    .getByTestId("transcript")
    .locator("[data-message-id]")
    .filter({ has: page.getByRole("button", { name: "Speak this reply" }) })
    .last();
  await expect(replyRow).toBeVisible({ timeout: 30_000 });
  await replyRow.hover();
  const speakReply = replyRow.getByRole("button", { name: "Speak this reply" });
  await expect(speakReply).toBeVisible();

  const replySpoken = page.waitForResponse(
    (response) => response.url().includes("/api/voice/speak") && response.ok(),
  );
  await speakReply.click();
  await replySpoken;

  await openUserSettings(page, "providers");
  await voiceProviders.getByRole("button", { name: /Scripted/ }).click();
  await providers.getByPlaceholder(/Paste a replacement key/).fill("leftover-voice-key");
  await providers.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(providers.getByRole("button", { name: "Disconnect", exact: true })).toHaveCount(0);
  await expect(providers.getByRole("button", { name: "Connect", exact: true })).toBeVisible();
  await expect(providers.getByLabel("API key", { exact: true })).toHaveValue("");
  await expect(rpc<Array<{ provider: string }>>(page, "voice/credentials", {})).resolves.toEqual(
    [],
  );
});

test("the service chosen for voice mode is saved at once, for every space", async ({ page }) => {
  await signup(page, `voice-service-${Date.now()}@tangow.test`, "password12", "Alex");
  await completeOnboarding(page);
  for (const provider of ["scripted", "scripted-relay"])
    await rpc(page, "voice/connect", { provider, apiKey: "fake-voice-service-key" });
  await rpc(page, "spaces/create", { name: "Family" });
  await page.reload();

  const settings = await openUserSettings(page, "voice");
  const service = (name: string) => settings.getByRole("button", { name, exact: true });
  const chosen = settings.getByRole("button", { pressed: true });
  await service("Voice mode Relay fixture").press("Enter");
  await expect(service("Back")).toBeFocused();
  await expect(chosen).toHaveAccessibleName("Relay fixture");
  await service("Scripted").press("Enter");
  await expect(chosen).toHaveAccessibleName("Scripted");
  await expect(service("Scripted")).toBeFocused();
  const voice = settings.getByLabel("Voice", { exact: true });
  await expect(voice).toHaveValue("ada");
  const saved = page.waitForResponse("**/rpc/voice/setLive");
  await voice.selectOption("Ben");
  await saved;
  await service("Back").press("Enter");
  await expect(service("Voice mode Scripted")).toBeFocused();

  await page.reload();
  await openUserSettings(page, "voice");
  await service("Voice mode Scripted").click();
  await expect(voice).toHaveValue("ben");
  await settings.getByTestId("settings-space-switcher").click();
  await page.getByRole("menuitemradio", { name: "Family" }).click();
  await expect(settings.getByTestId("settings-space-switcher")).toContainText("Family");
  await expect(chosen).toHaveAccessibleName("Scripted");

  await rpc(page, "voice/disconnect", { provider: "scripted-relay" });
  await service("Relay fixture").click();
  await expect(settings.getByRole("alert")).toHaveText("Connect a voice provider first.");
  await expect(chosen).toHaveAccessibleName("Scripted");
  await service("Relay fixture API key").click();
  await expect(settings).toHaveAttribute("data-settings-section", "providers");
  await expect(settings.getByLabel("API key", { exact: true })).toBeVisible();
});

/** Real services cannot connect offline, so this answers the reads that report them connected. */
async function answerVoiceSetup(page: Page) {
  const setup = { keys: [] as string[], status: {} };
  const fake = (provider: string) => ({
    id: `fake-${provider}`,
    provider,
    label: provider,
    hasKey: true,
    isDefault: false,
    voiceId: "",
    transcribe: false,
  });
  const answer = (procedure: string, change: (json: never) => unknown) =>
    page.route(`**/rpc/${procedure}`, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, json: change(body.json as never) } });
    });
  await answer("voice/catalog", (entries: { id: string }[]) =>
    entries.filter(({ id }) => !id.startsWith("scripted")),
  );
  await answer("voice/credentials", () => setup.keys.map(fake));
  await answer("voice/voices", () => [
    { id: "sarah", label: "Sarah - Mature, Reassuring, Confident", description: "american" },
    { id: "wrapping", label: "Sarah - Mature, Reassuring, Confident Storyteller for Long Books" },
    { id: "laura", label: "Laura", description: "american, sassy" },
  ]);
  await answer("voice/status", (status: object) => ({ ...status, ...setup.status }));
  return setup;
}

test("the Voice page shows which service runs each use", async ({ page }, testInfo) => {
  const setup = await answerVoiceSetup(page);
  await signup(page, `voice-page-${Date.now()}@tangow.test`, "password12", "Alex");
  await completeOnboarding(page);

  const settings = await openUserSettings(page, "profile");
  const liveRow = settings.locator('[data-opens="voice-live"]');
  const phone = { width: 390, height: 844 };
  const desktop = { width: 1280, height: 720 };

  async function capture(name: string, { keys = [] as string[], status = {} }) {
    Object.assign(setup, { keys, status });
    await settings.getByTestId("settings-nav-profile").click();
    await settings.getByTestId("settings-nav-voice").click();
    await expect(liveRow).toBeVisible();
    await captureBothThemes(page, testInfo, `voice-page-${name}`);
    await page.setViewportSize(phone);
    await captureBothThemes(page, testInfo, `voice-page-${name}-phone`);
    await liveRow.click();
    await expect(settings.getByRole("button", { name: /^Google Gemini/ })).toBeVisible();
    await captureBothThemes(page, testInfo, `voice-mode-${name}-phone`);
    await page.setViewportSize(desktop);
    await captureBothThemes(page, testInfo, `voice-mode-${name}`);
  }

  async function captureSpeech(name: string) {
    await settings.getByTestId("settings-nav-profile").click();
    await settings.getByTestId("settings-nav-voice").click();
    await settings.locator('[data-opens="voice-speech"]').click();
    await expect(settings.getByRole("button", { name: /^Cartesia/ })).toBeVisible();
    await captureBothThemes(page, testInfo, `voice-speech-${name}`);
    await page.setViewportSize(phone);
    await captureBothThemes(page, testInfo, `voice-speech-${name}-phone`);
    await page.setViewportSize(desktop);
  }

  await capture("none", {});
  await captureSpeech("none");
  const connected = { openai: "connected", gemini: "connected" };
  await capture("chatgpt", {
    status: {
      liveProvider: "openai",
      liveVoiceId: "cove",
      liveConnections: { openai: "connected" },
    },
  });
  await capture("chatgpt-expired", {
    keys: ["gemini"],
    status: { liveProvider: "openai", liveConnections: { ...connected, openai: "reconnect" } },
  });
  await capture("gemini-chosen", {
    keys: ["gemini", "elevenlabs"],
    status: {
      liveProvider: "gemini",
      liveVoiceId: "Fola",
      liveConnections: connected,
      provider: "elevenlabs",
      voiceId: "sarah",
    },
  });
  await captureSpeech("elevenlabs");
  setup.status = { ...setup.status, voiceId: "wrapping" };
  await captureSpeech("wrapping-voice");
  await capture("chatgpt-disconnected", {
    keys: ["gemini"],
    status: { liveProvider: "gemini", liveConnections: { gemini: "connected" } },
  });
  await settings.getByTestId("settings-nav-profile").click();
  await settings.getByTestId("ui-locale-select").click();
  await settings.getByRole("option", { name: "Français", exact: true }).click();
  await capture("french", {
    keys: ["cartesia"],
    status: { provider: "cartesia", voiceId: "laura" },
  });
  await captureSpeech("french");
});
