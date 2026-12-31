import { captureBothThemes, completeOnboarding, rpc, signup } from "./helpers";
import { answerScriptedVoice, botConnection, botIsHeard, TEST_MICROPHONE } from "./live-voice-peer";
import { expect, test } from "./test";

const DOT =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test.use({ permissions: ["microphone"], launchOptions: { args: TEST_MICROPHONE } });

test("voice mode starts from the composer and ends from the header", async ({ page }, testInfo) => {
  await answerScriptedVoice(page);
  await signup(page, `live-voice-${Date.now()}@tangow.test`, "password12", "Live Voice");
  await completeOnboarding(page);
  await rpc(page, "voice/connect", { provider: "scripted", apiKey: "fake-scripted-voice-key" });
  await page.reload();

  const disc = page.getByTestId("open-voice");
  const pill = page.getByTestId("voice-pill");
  const end = pill.getByRole("button", { name: "End voice" });
  const avatar = page.getByTestId("bot-settings-trigger").locator("> *").first();
  await expect(disc).toBeVisible();
  await captureBothThemes(page, testInfo, "voice-disc");
  const resting = await avatar.boundingBox();

  await disc.click();
  await expect(end).toBeVisible();
  await expect.poll(() => botConnection(page)).toBe("connected");
  await expect.poll(() => botIsHeard(page)).toBe(true);
  expect(await avatar.boundingBox()).toEqual(resting);
  await expect(disc).toHaveCount(0);
  await expect(page.getByTestId("open-voice-call")).toHaveCount(0);
  await captureBothThemes(page, testInfo, "voice-pill");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureBothThemes(page, testInfo, "voice-pill-phone");

  await page.keyboard.press("Escape");
  await expect(end).toBeVisible();
  expect(await botConnection(page)).toBe("connected");

  const cross = (await end.boundingBox())!;
  expect(cross.width).toBe(32);
  await page.mouse.click(cross.x - 5, cross.y + 16);
  await expect(pill).toHaveCount(0);
  await expect(disc).toBeFocused();
  await captureBothThemes(page, testInfo, "voice-disc-phone");

  await page.locator('[data-slot="composer"] input[type="file"]').setInputFiles({
    name: "dot.png",
    mimeType: "image/png",
    buffer: Buffer.from(DOT, "base64"),
  });
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const image = page.locator('[data-slot="image-stack"]');
  await expect(image).toBeVisible();
  await disc.click();
  await expect.poll(() => botConnection(page)).toBe("connected");
  await image.click();
  await expect(page.getByRole("button", { name: "Close image preview" })).toBeVisible();
  await expect(pill).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(disc).toBeVisible();
});
