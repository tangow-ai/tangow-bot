import { captureScreenshot, completeOnboarding, createNamedBot, signup } from "./helpers";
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
  await expect(page.getByRole("menuitem", { name: /^(Pin|Unpin)$/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app");
  await expect(page.getByTestId("sidebar-pinned-bot")).toHaveCount(1);
  await captureScreenshot(page, testInfo, "pinned-bots-phone");
});
