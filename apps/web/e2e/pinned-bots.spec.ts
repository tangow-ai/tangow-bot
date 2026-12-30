import { captureScreenshot, completeOnboarding, createNamedBot, rpc, signup } from "./helpers";
import { expect, test } from "./test";

test("the primary bot alone sits pinned above the spaces", async ({ page }, testInfo) => {
  await signup(page, `pinned-bots-${Date.now()}@tangow.test`, "password12", "Test User");
  await completeOnboarding(page);
  await createNamedBot(page, "Inbox triage");

  const sidebar = page.getByTestId("bots-sidebar");
  const pinned = sidebar.getByTestId("sidebar-pinned-bot");

  // Chief, the primary bot, takes the place alone, out of the roster; no other bot can join it.
  await expect(pinned).toHaveCount(1);
  await expect(pinned).toHaveAttribute("data-primary", "true");
  await expect(pinned).toHaveAccessibleName(/^Chief/);
  await expect(sidebar.getByRole("button", { name: /^Chief/ })).toHaveCount(1);
  await sidebar.getByRole("button", { name: /^Inbox triage/ }).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Duplicate" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Pin", exact: true })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "pinned-bots-desktop");

  // Another bot becomes the primary bot: it takes the place and its star, Chief returns below.
  await page.getByRole("menuitem", { name: "Set as primary bot" }).click();
  await expect(pinned).toHaveCount(1);
  await expect(pinned).toHaveAccessibleName(/^Inbox triage/);
  await expect(sidebar.getByRole("button", { name: /^Chief/ })).toHaveCount(1);
  await pinned.click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Duplicate" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Archive" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Share" })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "primary-menu-desktop");
  await expect(page.getByRole("menuitem", { name: /^(Pin|Unpin)$/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  const botId = await createNamedBot(page, "Scout");
  await rpc(page, "bots/share", { botId, visibility: "space", userIds: [] });
  await page.goto("/app");
  const requests: unknown[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/rpc/bots/setPrimary")) requests.push(request.postDataJSON());
  });
  const chooseScout = async () => {
    await page
      .getByRole("button", { name: /^Scout/ })
      .first()
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Set as primary bot" }).click();
    await expect(dialog).toHaveAccessibleName("Set Scout as primary bot?");
  };
  const dialog = page.getByRole("alertdialog");
  await chooseScout();
  await captureScreenshot(page, testInfo, "primary-confirm-desktop");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(pinned).toHaveAccessibleName(/^Inbox triage/);
  expect(requests).toHaveLength(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app");
  await expect(page.getByTestId("sidebar-pinned-bot")).toHaveCount(1);
  await captureScreenshot(page, testInfo, "pinned-bots-phone");
  const phonePrimary = page.getByTestId("sidebar-pinned-bot");
  await phonePrimary.click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Duplicate" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Share" })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "primary-menu-phone");
  await page.keyboard.press("Escape");
  await chooseScout();
  await captureScreenshot(page, testInfo, "primary-confirm-phone");
  await dialog.getByRole("button", { name: "Set as primary", exact: true }).click();
  await expect(phonePrimary).toHaveAccessibleName(/^Scout/);
  expect(await rpc(page, "bots/sharing", { botId })).toMatchObject({ visibility: "private" });
});
