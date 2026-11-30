import { captureScreenshot, completeOnboarding, createNamedBot, signup } from "./helpers";
import { expect, test } from "./test";

test("the primary bot sits above the spaces, the pinned bots beside it", async ({
  page,
}, testInfo) => {
  await signup(page, `pinned-bots-${Date.now()}@tangow.test`, "password12", "Test User");
  await completeOnboarding(page);
  await createNamedBot(page, "Inbox triage");
  await createNamedBot(page, "Release notes");
  await createNamedBot(page, "Support digest");

  const sidebar = page.getByTestId("bots-sidebar");
  const pinned = sidebar.getByTestId("sidebar-pinned-bot");

  // Nothing pinned: Chief, the primary bot, takes the place alone, out of the roster.
  await expect(pinned).toHaveCount(1);
  await expect(pinned.first()).toHaveAttribute("data-primary", "true");
  await expect(pinned.first()).toContainText("Chief");
  await expect(sidebar.getByRole("button", { name: /^Chief/ })).toHaveCount(1);

  for (const name of ["Inbox triage", "Release notes"]) {
    await sidebar.getByRole("button", { name: new RegExp(`^${name}`) }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
  }

  await expect(pinned).toHaveCount(3);
  await expect(pinned.first()).toContainText("Chief");
  await expect(sidebar.getByRole("button", { name: /^Inbox triage/ })).toHaveCount(1);
  await expect(sidebar.getByRole("button", { name: /^Support digest/ })).toBeVisible();
  await captureScreenshot(page, testInfo, "pinned-bots-desktop");

  // Another bot becomes the primary bot: it takes the first place and its star.
  await pinned.nth(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Set as primary bot" }).click();
  await expect(pinned.first()).toContainText("Inbox triage");
  await expect(pinned.first()).toHaveAttribute("data-primary", "true");
  await pinned.first().click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Archive" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app");
  await expect(page.getByTestId("sidebar-pinned-bot")).toHaveCount(2);
  await captureScreenshot(page, testInfo, "pinned-bots-phone");
});
