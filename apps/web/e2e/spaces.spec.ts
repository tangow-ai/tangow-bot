import {
  captureScreenshot,
  completeOnboarding,
  createBotFromPicker,
  openNewSpace,
  rpc,
  signup,
} from "./helpers";
import { expect, test } from "./test";

test("spaces stay invisible by default and chat creation requires approval", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `spaces-${stamp}@tangow.test`, "password12", "Space Owner");
  await completeOnboarding(page);

  const sidebar = page.locator("aside").first();
  await expect(sidebar.getByText("Personal", { exact: true })).toHaveCount(0);
  await expect(sidebar.getByRole("button", { name: /^Chief/ })).toHaveCount(1);
  await captureScreenshot(page, testInfo, "single-space-sidebar");

  await openNewSpace(page);
  const dialog = page.getByRole("dialog", { name: "New space" });
  await expect(dialog.getByLabel("Name")).toBeVisible();
  await dialog.getByLabel("Name").fill("Customer support");
  await captureScreenshot(page, testInfo, "new-space-dialog");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  const composer = page.getByRole("combobox", { name: "Message Chief" });
  await composer.fill("Create a space named Customer support");
  await composer.press("Enter");
  await expect(page.getByRole("button", { name: "Create space", exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Always allow this tool" })).toHaveCount(0);
  await expect(sidebar.getByText("Customer support", { exact: true })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "create-space-chat-approval");
  await page.getByRole("button", { name: "Create space", exact: true }).click();
  await expect(page.getByText("Created", { exact: true })).toBeVisible();

  await expect(sidebar.getByText("Personal", { exact: true })).toBeVisible();
  await expect(sidebar.getByText("Customer support", { exact: true })).toBeVisible({
    timeout: 15_000,
  });

  // By its header: the Personal group's preview shows the message that asked for the space.
  const supportSpace = sidebar
    .locator('[data-sidebar-group^="space:"]')
    .filter({ has: page.getByRole("button", { name: "Open Customer support" }) });
  const supportSpaceGroup = await supportSpace.getAttribute("data-sidebar-group");
  const supportSpaceId = supportSpaceGroup?.split(":")[1];
  expect(supportSpaceId).toBeTruthy();
  await supportSpace.getByRole("button", { name: "Open Customer support" }).click();
  await page.waitForURL(/\/app/);
  await expect
    .poll(() => page.evaluate(() => window.localStorage.getItem("tangow:space-id")))
    .toBe(supportSpaceId);

  // The new space starts empty; Chief, the primary bot, stays above every space.
  await expect(sidebar.getByText("Personal", { exact: true })).toBeVisible();
  await expect(sidebar.getByText("Customer support", { exact: true })).toBeVisible();
  await expect(sidebar.getByRole("button", { name: /^Chief/ })).toHaveCount(1);
  await captureScreenshot(page, testInfo, "spaces-sidebar");

  const { primaryBotId } = await rpc<{ primaryBotId: string }>(page, "me", null);
  const { spaces } = await rpc<{ spaces: Array<{ id: string; bots: Array<{ id: string }> }> }>(
    page,
    "spaces/list",
    {},
  );
  const personalSpaceId = spaces.find((space) =>
    space.bots.some((bot) => bot.id === primaryBotId),
  )?.id;
  expect(personalSpaceId).toBeTruthy();
  await sidebar.getByTestId("sidebar-pinned-bot").first().click();
  await page.waitForURL(/\/app\/[^/]+$/);
  await expect
    .poll(() => page.evaluate(() => window.localStorage.getItem("tangow:space-id")))
    .toBe(personalSpaceId);
  await expect(sidebar.getByText("Customer support", { exact: true })).toBeVisible();
});

test("a new space starts empty and can be deleted from its menu", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `spaces-delete-${stamp}@tangow.test`, "password12", "Space Owner");
  await completeOnboarding(page);

  const sidebar = page.locator("aside").first();
  await openNewSpace(page);
  const dialog = page.getByRole("dialog", { name: "New space" });
  await dialog.getByLabel("Name").fill("Temporary");
  await dialog.getByRole("button", { name: "Create space", exact: true }).click();

  // No bot is made in it: Chief, the primary bot, stays the only one, above the spaces.
  await page.waitForURL(/\/app/);
  await expect(sidebar.getByRole("button", { name: "Open Temporary" })).toBeVisible();
  await expect(sidebar.getByRole("button", { name: /^Chief/ })).toHaveCount(1);
  await captureScreenshot(page, testInfo, "new-space-empty");

  // Deletion is discoverable through the visible Space actions menu.
  await sidebar.getByRole("button", { name: "Actions for Temporary" }).click();
  await captureScreenshot(page, testInfo, "space-actions-menu");
  await page.getByRole("menuitem", { name: "Delete space" }).click();
  const deleteSpaceDialog = page.getByRole("alertdialog", { name: "Delete Temporary?" });
  await expect(deleteSpaceDialog).toBeVisible();
  await captureScreenshot(page, testInfo, "delete-space-dialog");
  await deleteSpaceDialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(sidebar.getByText("Temporary", { exact: true })).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/onboarding/);
  await expect(sidebar.getByRole("button", { name: /^Chief/ })).toHaveCount(1);

  // A stale onboarding URL recovers without duplicating the bot.
  await page.goto("/onboarding");
  await page.waitForURL(/\/app/);
  await expect(page).not.toHaveURL(/\/onboarding/);
  await expect(sidebar.getByRole("button", { name: /^Chief/ })).toHaveCount(1);
});

test("deleting the last bot in a space stays in the app after first use", async ({ page }) => {
  const stamp = Date.now();
  await signup(page, `spaces-empty-${stamp}@tangow.test`, "password12", "Space Owner");
  await completeOnboarding(page);
  const { primaryBotId } = await rpc<{ primaryBotId: string }>(page, "me", null);
  // The primary bot is never archived while it is the primary one.
  await expect(rpc(page, "bots/archive", { botId: primaryBotId })).rejects.toThrow(/409/);

  const sidebar = page.locator("aside").first();
  await openNewSpace(page);
  const dialog = page.getByRole("dialog", { name: "New space" });
  await dialog.getByLabel("Name").fill("Side");
  await dialog.getByRole("button", { name: "Create space", exact: true }).click();
  await page.waitForURL(/\/app/);
  await expect(sidebar.getByText("Side", { exact: true })).toBeVisible();
  await createBotFromPicker(page, { name: "Helper" });

  // Delete the only bot in the new space: the app must stay put instead of
  // forcing onboarding again.
  const sideBot = sidebar
    .locator('[data-sidebar-group^="space:"]')
    .filter({ hasText: "Side" })
    .getByRole("button", { name: /^Helper/ });
  await sideBot.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const deleteDialog = page.getByRole("alertdialog", { name: /Delete Helper/ });
  await expect(deleteDialog).toBeVisible();
  await deleteDialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(sideBot).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/onboarding/);
  await page.reload();
  await expect(page).not.toHaveURL(/\/onboarding/);
  await expect(sidebar.getByRole("button", { name: "Open Side" })).toBeVisible();
  await expect(
    page.locator("main").getByRole("button", { name: "Create new Bot", exact: true }),
  ).toBeVisible();

  await sidebar.getByRole("button", { name: "Actions for Side" }).click();
  await page.getByRole("menuitem", { name: "Delete space" }).click();
  await page
    .getByRole("alertdialog", { name: "Delete Side?" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(sidebar.getByText("Side", { exact: true })).toHaveCount(0);
  await expect(sidebar.getByTestId("sidebar-pinned-bot")).toHaveAccessibleName(/^Chief/);
});

test("a chat from another space opens in that space, by link or by Back", async ({ page }) => {
  await signup(page, `spaces-link-${Date.now()}@tangow.test`, "password12", "Space Owner");
  await completeOnboarding(page);
  const sidebar = page.locator("aside").first();
  const title = page.getByTestId("bot-settings-trigger");
  await openNewSpace(page);
  const dialog = page.getByRole("dialog", { name: "New space" });
  await dialog.getByLabel("Name").fill("Side");
  await dialog.getByRole("button", { name: "Create space", exact: true }).click();
  await page.waitForURL(/\/app/);
  await createBotFromPicker(page, { name: "Helper" });
  const helperPath = new URL(page.url()).pathname;

  // Back to the primary bot's space, then Back again lands on Helper, in Side.
  await sidebar.getByTestId("sidebar-pinned-bot").click();
  await expect(title).toContainText("Chief");
  await page.goBack();
  await expect(title).toContainText("Helper");
  await expect(page).toHaveURL(helperPath);

  // A link to Helper opened while the primary bot's space is active.
  await sidebar.getByTestId("sidebar-pinned-bot").click();
  await expect(title).toContainText("Chief");
  await page.goto(helperPath);
  await expect(title).toContainText("Helper");
  await expect(page).toHaveURL(helperPath);
});
