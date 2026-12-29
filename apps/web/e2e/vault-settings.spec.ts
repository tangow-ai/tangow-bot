import {
  captureScreenshot,
  completeOnboarding,
  createNamedBot,
  inviteToSpace,
  openUserSettings,
  rpc,
  signup,
} from "./helpers";
import { expect, test } from "./test";

test("adds, replaces and deletes a vault key without ever showing its value", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  const first = `fake-vault-key-${stamp}`;
  const second = `fake-vault-key-rotated-${stamp}`;
  await signup(page, `vault-${stamp}@tangow.test`, "password12", `Vault ${stamp}`);
  await completeOnboarding(page);
  await createNamedBot(page, "Vault helper");
  const settings = await openUserSettings(page, "vault");
  const dialog = page.getByTestId("vault-item-dialog");
  const row = settings.getByRole("button", { name: /example_api/ });
  const dialogVeils = page.locator('[data-slot="dialog-overlay"][data-open]:visible');
  const removalVeil = page.locator('[data-slot="alert-dialog-overlay"][data-open]');

  const desktop = page.viewportSize();
  async function capture(name: string) {
    await captureScreenshot(page, testInfo, name);
    await page.setViewportSize({ width: 390, height: 844 });
    await captureScreenshot(page, testInfo, `${name}-phone`);
    if (desktop) await page.setViewportSize(desktop);
  }

  await expect(settings.getByText("Nothing in your vault yet")).toBeVisible();
  await capture("vault-empty");
  const add = settings.getByRole("button", { name: "Add", exact: true });
  await add.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "API key" })).toBeVisible();
  await page.keyboard.press("Home");
  await expect(page.getByRole("menuitem", { name: "API key" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("heading", { name: "New API key" })).toBeVisible();
  await expect(dialogVeils).toHaveCount(2);
  await capture("vault-add");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(add).toBeVisible();
  await add.click();
  await page.getByRole("menuitem", { name: "API key", exact: true }).click();
  await dialog.getByLabel("Site").fill("api.example.test");
  await dialog.getByLabel("Name").fill("example_api");
  await expect(dialog.getByLabel("Key")).toHaveAttribute("type", "password");
  await dialog.getByLabel("Key").fill(first);
  await expect(dialog.getByRole("button", { name: "Bots All bots" })).toBeVisible();
  await dialog.getByRole("button", { name: "Bots All bots" }).click();
  await expect(dialog.getByRole("switch", { name: "All bots" })).toBeChecked();
  await dialog.getByRole("switch", { name: "All bots" }).click();
  await dialog.getByRole("checkbox", { name: "Vault helper" }).click();
  await expect(dialog.getByRole("button", { name: "Bots Vault helper" })).toBeVisible();
  await capture("vault-select-bots");
  await dialog.getByRole("button", { name: "Bots Vault helper" }).click();
  await dialog.getByRole("button", { name: "Header", exact: true }).click();
  await dialog.getByLabel("Header name").fill("X-Example-Key");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row).toContainText("api.example.test");

  const search = settings.getByRole("searchbox", { name: "Search the vault" });
  await search.fill("no-such-key");
  await expect(row).toBeHidden();
  await expect(settings.getByText("No match")).toBeVisible();
  await settings.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(row).toBeVisible();
  await search.fill("API.EXAMPLE");
  await expect(row).toBeVisible();
  await capture("vault-list-search");

  await row.click();
  await expect(dialog.getByRole("heading", { name: "example_api" })).toBeVisible();
  await expect(dialog.getByText("X-Example-Key")).toBeVisible();
  await expect(dialog.getByText("Vault helper", { exact: true })).toBeVisible();
  await capture("vault-detail");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  await row.click();
  await dialog.getByRole("button", { name: "Edit" }).click();
  await expect(dialog.getByRole("button", { name: "Bots Vault helper" })).toBeVisible();
  await capture("vault-edit-bots");
  await expect(dialog.getByLabel("Key")).toHaveValue("");
  await dialog.getByLabel("Key").fill(second);
  await dialog.getByRole("button", { name: "Replace key" }).click();
  await expect(dialog).toBeHidden();

  await row.click();
  await expect(dialog.getByText("Vault helper", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Edit" }).click();
  await dialog.getByRole("button", { name: "Bots Vault helper" }).click();
  await dialog.getByRole("switch", { name: "All bots" }).click();
  await expect(dialog.getByRole("button", { name: "Bots All bots" })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await row.click();
  await expect(dialog.getByText("All bots", { exact: true })).toBeVisible();
  await expect(dialog.locator("input")).toHaveCount(0);
  for (const value of [first, second]) {
    await expect(page.locator("body")).not.toContainText(value);
  }
  const remove = dialog.getByRole("button", { name: "Remove", exact: true });
  const confirmation = page.getByRole("alertdialog");
  await remove.click();
  await expect(removalVeil).toBeVisible();
  await capture("vault-remove-confirmation");
  await page.keyboard.press("Escape");
  await expect(confirmation).toBeHidden();
  await expect(remove).toBeVisible();
  await expect(settings).toBeVisible();
  await remove.click();
  await confirmation.getByRole("button", { name: "Remove" }).click();
  await expect(settings.getByText("Nothing in your vault yet")).toBeVisible();
});

test("saves a private website login and reopens it at phone width without its password", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  const password = `fake-website-password-${stamp}`;
  await signup(page, `vault-login-${stamp}@tangow.test`, "password12", "Vault owner");
  await completeOnboarding(page);
  await createNamedBot(page, "Vault helper");

  const settings = await openUserSettings(page, "vault");
  const dialog = page.getByTestId("vault-item-dialog");
  await settings.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("menuitem", { name: "Login", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "New login" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Bots No bots" })).toBeVisible();
  await dialog.getByLabel("Website").fill("http://app.example.test/account/sign-in");
  await dialog.getByLabel("Name", { exact: true }).fill("example_login");
  await dialog.getByLabel("Username or email").fill("demo@example.test");
  await dialog.getByLabel("Password", { exact: true }).fill(password);
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(dialog.getByRole("alert")).toHaveText("Enter an HTTPS site address.");

  await dialog.getByLabel("Website").fill("app.example.test/account/sign-in?next=home");
  await expect(save).toBeEnabled();
  const loginInfo = dialog.getByText("Your bots can use this login to sign in for you");
  await expect(loginInfo).toBeHidden();
  await dialog.getByRole("button", { name: "Bots No bots" }).click();
  await expect(dialog.getByRole("checkbox", { name: "Vault helper" })).not.toBeChecked();
  await dialog.getByRole("checkbox", { name: "Vault helper" }).click();
  await dialog.getByRole("button", { name: "Bots Vault helper" }).click();
  await expect(loginInfo).toBeVisible();
  await save.click();

  const row = settings.getByRole("button", { name: /example_login/ });
  await expect(row).toContainText("app.example.test");
  await row.click();
  await expect(dialog.getByText("demo@example.test")).toBeVisible();
  await expect(dialog.getByText("Vault helper", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "vault-login-detail");

  await dialog.getByRole("button", { name: "Done" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await row.click();
  await dialog.getByRole("button", { name: "Edit" }).click();
  await expect(dialog.getByLabel("Password", { exact: true })).toHaveValue("");
  await expect(dialog.getByRole("button", { name: "Replace password" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Bots Vault helper" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(password);
  await captureScreenshot(page, testInfo, "vault-login-edit-phone");

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await settings.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("menuitem", { name: "Login", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "New login" })).toBeVisible();
  await captureScreenshot(page, testInfo, "vault-login-add-phone");
  await page.setViewportSize({ width: 1280, height: 720 });
  await captureScreenshot(page, testInfo, "vault-login-add");
});

test("an owner shares the key a bot saved with someone, who sees it under Shared with you", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const stamp = Date.now();
  const value = `fake-shared-vault-key-${stamp}`;
  await signup(page, `vault-share-owner-${stamp}@tangow.test`, "password12", "Ada Owner");
  await completeOnboarding(page);
  const { spaceId } = await rpc<{ spaceId: string }>(page, "me", undefined);
  await rpc(page, "spaces/rename", { spaceId, name: "Studio" });
  const guestEmail = `vault-share-guest-${stamp}@tangow.test`;
  const inviteUrl = await inviteToSpace(page, spaceId, guestEmail);
  const botId = await createNamedBot(page, "Release notes");
  const ownerRow = page
    .locator("aside")
    .first()
    .getByRole("button", { name: /^Release notes/ });

  // The bot saves a key through its protected card.
  await ownerRow.click();
  await page.getByPlaceholder("Message Release notes").fill("request a masked api key");
  await page.keyboard.press("Enter");
  const card = page.getByTestId("secret-ask-card");
  await expect(card).toBeVisible({ timeout: 60_000 });
  await card.getByLabel("API key").fill(value);
  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await rpc<{ run?: { status: string } | null }>(page, "threads/get", { botId })).run
          ?.status ?? "completed",
      { timeout: 30_000 },
    )
    .toBe("completed");

  const guestContext = await browser.newContext({ baseURL });
  const guest = await guestContext.newPage();
  await signup(guest, guestEmail, "password12", "Grace Guest");
  await completeOnboarding(guest);
  await guest.goto(inviteUrl);
  await guest.getByRole("button", { name: "Join", exact: true }).click();
  await guest.waitForURL(/\/app/);

  await rpc(page, "vault/put", {
    name: "private_login",
    origin: "https://app.example.test",
    auth: { type: "login", username: "demo@example.test" },
    value: "fake-private-password",
    bots: [botId],
  });

  // Shared with Grace, the bot offers its key but keeps the owner's login private.
  await ownerRow.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Share", exact: true }).click();
  const sheet = page.getByTestId("share-bot-dialog");
  const key = sheet.getByRole("checkbox", { name: "example_api" });
  await expect(key).toHaveCount(0);
  await sheet.getByRole("checkbox", { name: "Grace Guest" }).click();
  await expect(key).not.toBeChecked();
  await expect(sheet.getByRole("checkbox", { name: "private_login" })).toHaveCount(0);
  await key.click();
  await expect(key).toBeChecked();
  await expect(sheet.getByText(/These people can use ticked keys on this bot/)).toBeVisible();
  await captureScreenshot(page, testInfo, "vault-share-bot-keys");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "vault-share-bot-keys-phone");
  await page.setViewportSize({ width: 1280, height: 720 });
  // Sharing the bot with the whole Space never ticks a key for the whole Space.
  await sheet.getByRole("switch", { name: "Everyone in Studio" }).click();
  await expect(key).not.toBeChecked();
  await expect(sheet.getByText(/Every current and future member of Studio/)).toBeVisible();
  await page.keyboard.press("Escape");

  // The owner's list says who the key is shared with.
  const settings = await openUserSettings(page, "vault");
  const apiFilter = settings.getByRole("button", { name: "API keys 1" });
  const loginRow = settings.getByRole("button", { name: /private_login/ });
  await expect(settings.getByRole("button", { name: "Logins 1" })).toBeVisible();
  await expect(loginRow).toBeVisible();
  const add = settings.getByRole("button", { name: "Add", exact: true });
  const addMenu = page.getByRole("menu");
  await add.click();
  await expect(addMenu).toBeVisible();
  await captureScreenshot(page, testInfo, "vault-add-menu");
  await page.keyboard.press("Escape");
  await expect(addMenu).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await add.click();
  await expect(addMenu).toBeVisible();
  await captureScreenshot(page, testInfo, "vault-add-menu-phone");
  await page.keyboard.press("Escape");
  await expect(addMenu).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 720 });
  await apiFilter.click();
  await expect(loginRow).toBeHidden();
  await captureScreenshot(page, testInfo, "vault-list-filtered");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "vault-list-filtered-phone");
  await page.setViewportSize({ width: 1280, height: 720 });
  const search = settings.getByRole("searchbox");
  await search.fill("private");
  await expect(settings.getByRole("button", { name: "API keys 0" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(settings.getByText("No match")).toBeVisible();
  await settings.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(search).toHaveValue("");
  await expect(loginRow).toBeVisible();
  await expect(settings.getByRole("button", { name: /example_api/ })).toContainText("Grace Guest");
  await captureScreenshot(page, testInfo, "vault-share-list");
  await settings.getByRole("button", { name: /example_api/ }).click();
  const dialog = page.getByTestId("vault-item-dialog");
  await dialog.getByRole("button", { name: "Edit" }).click();
  await expect(dialog.getByRole("checkbox", { name: "Grace Guest" })).toBeChecked();
  await expect(dialog.getByText(/through the selected bots they can access/)).toBeVisible();
  await expect(dialog.getByRole("switch", { name: "Everyone in Studio" })).not.toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "vault-share-list-phone");

  // Grace sees it, read-only, with its owner and never its value.
  const guestSettings = await openUserSettings(guest, "vault");
  const shared = guestSettings.getByText("Shared with you");
  await expect(shared).toBeVisible();
  await expect(guestSettings.getByRole("button", { name: "All 1" })).toBeVisible();
  await expect(guestSettings.getByRole("button", { name: "Logins", exact: false })).toBeHidden();
  await expect(guestSettings).toContainText("api.example.test · Ada Owner");
  await captureScreenshot(guest, testInfo, "vault-shared-with-you");
  await guest.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(guest, testInfo, "vault-shared-with-you-phone");
  await guestSettings.getByRole("searchbox").fill("ada owner");
  await guestSettings.getByRole("button", { name: /example_api/ }).click();
  const sharedDetail = guest.getByTestId("vault-item-dialog");
  await expect(sharedDetail.getByText("Ada Owner")).toBeVisible();
  await expect(sharedDetail.getByText("Selected bots")).toBeVisible();
  await expect(sharedDetail.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await expect(sharedDetail.getByRole("button", { name: "Remove" })).toHaveCount(0);
  await sharedDetail.getByRole("button", { name: "Done" }).click();
  for (const view of [page, guest]) await expect(view.locator("body")).not.toContainText(value);
  await guestContext.close();
});
