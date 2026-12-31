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
  await dialog.getByLabel("Instructions (Optional)").fill("Use for release automation.");
  await dialog.getByRole("button", { name: "Bots Chief" }).click();
  await expect(dialog.getByRole("switch", { name: "All bots" })).not.toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "Chief" })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "Vault helper" })).not.toBeChecked();
  await dialog.getByRole("checkbox", { name: "Chief" }).click();
  await dialog.getByRole("checkbox", { name: "Vault helper" }).click();
  await expect(dialog.getByRole("button", { name: "Bots Vault helper" })).toBeVisible();
  await capture("vault-select-bots");
  await dialog.getByRole("button", { name: "Bots Vault helper" }).click();
  await dialog.getByRole("button", { name: "Header", exact: true }).click();
  await dialog.getByLabel("Header name").fill("X-Example-Key");
  await capture("vault-add-header");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row).toContainText("api.example.test");

  await add.click();
  await page.getByRole("menuitem", { name: "API key", exact: true }).click();
  await dialog.getByLabel("Site").fill("api.example.test");
  await dialog.getByLabel("Name").fill("example_api");
  await dialog.getByLabel("Key").fill("fake-colliding-key");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Name already in use");
  await capture("vault-name-conflict");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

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
  await expect(dialog.getByText("Use for release automation.")).toBeVisible();
  await expect(dialog.getByText("Vault helper", { exact: true })).toBeVisible();
  await capture("vault-detail");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  await row.click();
  await dialog.getByRole("button", { name: "Edit" }).click();
  await expect(dialog.getByRole("button", { name: "Bots Vault helper" })).toBeVisible();
  await capture("vault-edit-bots");
  await expect(dialog.getByLabel("Key")).toHaveValue("");
  await dialog.getByRole("button", { name: "Bearer", exact: true }).click();
  await expect(dialog.getByText("Enter the key to change where or how it is sent")).toBeVisible();
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await dialog.getByLabel("Key").fill(second);
  await save.click();
  await expect(dialog).toBeHidden();

  await row.click();
  await expect(dialog.getByText("Bearer", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Use for release automation.")).toBeVisible();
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

test("adds and edits a multi-site login without exposing its password", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  const password = `fake-website-password-${stamp}`;
  await signup(page, `vault-login-${stamp}@tangow.test`, "password12", "Vault owner");
  await completeOnboarding(page);
  await createNamedBot(page, "Vault helper");

  const settings = await openUserSettings(page, "vault");
  const dialog = page.getByTestId("vault-item-dialog");
  const site = dialog.getByLabel("Website", { exact: true });
  const secondSite = dialog.getByLabel("Website 2", { exact: true });
  const secret = dialog.getByLabel("Password", { exact: true });
  const instructions = dialog.getByLabel("Instructions (Optional)", { exact: true });
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const row = settings.getByRole("button", {
    name: "app.example.test app_example_test",
    exact: true,
  });
  const namedRow = settings.getByRole("button", {
    name: "app.example.test demo@example.test",
    exact: true,
  });
  const search = settings.getByRole("searchbox", { name: "Search the vault" });

  async function addLogin() {
    await settings.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("menuitem", { name: "Login", exact: true }).click();
    await expect(dialog.getByRole("heading", { name: "New login" })).toBeVisible();
  }

  async function capture(name: string) {
    await captureScreenshot(page, testInfo, name);
    await page.setViewportSize({ width: 390, height: 844 });
    await captureScreenshot(page, testInfo, `${name}-phone`);
    await page.setViewportSize({ width: 1280, height: 720 });
  }

  await addLogin();
  await expect(dialog.getByRole("button", { name: "Bots No bots" })).toBeVisible();
  await capture("vault-login-add");
  await site.fill("http://app.example.test/account/sign-in");
  await secret.fill(password);
  await save.click();
  await expect(dialog.getByRole("alert")).toHaveText("Enter an HTTPS site address.");

  await site.fill("app.example.test/login");
  await expect(dialog.getByRole("alert")).toBeHidden();
  const addWebsite = dialog.getByRole("button", { name: "Add a website", exact: true });
  await addWebsite.click();
  await secondSite.fill("docs.example.test");
  await addWebsite.click();
  await dialog.getByRole("button", { name: "Remove website 3" }).click();
  const loginInfo = dialog.getByText("Your bots can use this login to sign in for you");
  await expect(loginInfo).toBeHidden();
  await dialog.getByRole("button", { name: "Bots No bots" }).click();
  await expect(dialog.getByRole("checkbox", { name: "Vault helper" })).not.toBeChecked();
  await dialog.getByRole("checkbox", { name: "Vault helper" }).click();
  await dialog.getByRole("button", { name: "Bots Vault helper" }).click();
  await expect(loginInfo).toBeVisible();
  await capture("vault-login-add-two-sites");
  await save.click();

  await search.fill("docs.example.test");
  await expect(row).toBeVisible();
  await row.click();
  await expect(dialog.getByRole("heading", { name: "app.example.test" })).toBeVisible();
  await expect(dialog.getByText("docs.example.test", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Vault helper", { exact: true })).toBeVisible();
  await expect(dialog).not.toContainText(password);

  const edit = dialog.getByRole("button", { name: "Edit", exact: true });
  await edit.click();
  await expect(site).toHaveValue("app.example.test");
  await expect(secondSite).toHaveValue("docs.example.test");
  await expect(dialog.getByLabel("Username or email (Optional)")).toHaveValue("");
  await expect(secret).toHaveValue("");
  await expect(dialog.getByText("Leave blank to keep the current value")).toBeVisible();
  await instructions.fill("Use for the documentation dashboard.");
  await dialog.getByLabel("Username or email (Optional)").fill("demo@example.test");
  await save.click();

  await namedRow.click();
  await expect(dialog.getByText("Use for the documentation dashboard.")).toBeVisible();
  await capture("vault-login-detail");
  await edit.click();
  await expect(instructions).toHaveValue("Use for the documentation dashboard.");
  await capture("vault-login-edit");
  await secondSite.fill("help.example.test");
  await expect(dialog.getByText("Enter the password to change websites")).toBeVisible();
  await expect(save).toBeDisabled();
  await secret.fill(`fake-rotated-${stamp}`);
  await save.click();

  await search.fill("demo@example.test");
  await expect(namedRow).toBeVisible();
  await namedRow.click();
  await expect(dialog.getByText("help.example.test", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Use for the documentation dashboard.")).toBeVisible();
  await edit.click();
  await expect(secret).toHaveValue("");
  await instructions.clear();
  await dialog.getByLabel("Username or email (Optional)").clear();
  await save.click();
  await row.click();
  await expect(dialog.getByText("Use for the documentation dashboard.")).toBeHidden();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();

  await addLogin();
  await site.fill("app.example.test");
  await secret.fill("fake-second-account-password");
  await save.click();
  const secondRow = settings.getByRole("button", {
    name: "app.example.test app_example_test_2",
    exact: true,
  });
  await expect(row).toBeVisible();
  await expect(secondRow).toBeVisible();
  await capture("vault-login-list");
  await secondRow.click();
  await expect(dialog.getByText("help.example.test", { exact: true })).toBeHidden();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await row.click();
  await expect(dialog.getByText("help.example.test", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Remove app.example.test?");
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
  const loginRow = settings.getByRole("button", { name: /app\.example\.test demo@example\.test/ });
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

  const everyone = dialog.getByRole("switch", { name: "Everyone in Studio" });
  await everyone.click();
  const listKeys = () =>
    rpc<{ mine: Array<{ name: string; space: boolean }> }>(page, "vault/list", {});
  await expect.poll(listKeys).toMatchObject({
    mine: expect.arrayContaining([expect.objectContaining({ name: "example_api", space: true })]),
  });
  const { userId } = await rpc<{ userId: string }>(guest, "me", undefined);
  await rpc(page, "spaces/removeMember", { spaceId, userId });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.reload();
  await openUserSettings(page, "vault");
  await settings.getByRole("button", { name: /example_api/ }).click();
  await dialog.getByRole("button", { name: "Edit" }).click();
  await expect(everyone).toBeChecked();
  await captureScreenshot(page, testInfo, "vault-shared-with-empty-space");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "vault-shared-with-empty-space-phone");
  await everyone.click();
  await expect.poll(listKeys).toMatchObject({
    mine: expect.arrayContaining([expect.objectContaining({ name: "example_api", space: false })]),
  });
  await guestContext.close();
});

test("saves complete contact details and links a card from the vault", async ({
  page,
}, testInfo) => {
  const number = "4242-4242-4242-4242";
  await signup(page, `vault-records-${Date.now()}@tangow.test`, "password12", "Vault owner");
  await completeOnboarding(page);
  const botId = await createNamedBot(page, "Vault helper");
  await rpc(page, "vault/put", {
    name: "example_api",
    origin: "https://api.example.test",
    auth: { type: "bearer" },
    value: "fake-api-key",
  });
  await rpc(page, "vault/put", {
    name: "example_login",
    origin: "https://app.example.test",
    auth: { type: "login" },
    value: "fake-password",
    bots: [botId],
  });
  const settings = await openUserSettings(page, "vault");
  const dialog = page.getByTestId("vault-item-dialog");
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const edit = dialog.getByRole("button", { name: "Edit", exact: true });
  const done = dialog.getByRole("button", { name: "Done", exact: true });
  const card = settings.getByRole("button", { name: /Travel card/ });
  const contact = settings.getByRole("button", { name: /Example home/ });
  const search = settings.getByRole("searchbox", { name: "Search the vault" });
  const instructionsHelp = "Bots read this to know when to use this entry";

  async function add(type: "Card" | "Contact details") {
    await settings.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("menuitem", { name: type, exact: true }).click();
  }

  async function capture(name: string, scrollTo?: string) {
    await page.setViewportSize({ width: 1280, height: 720 });
    const target =
      scrollTo === instructionsHelp
        ? dialog.getByText(instructionsHelp, { exact: true })
        : scrollTo && dialog.getByLabel(scrollTo, { exact: true });
    if (target) await target.scrollIntoViewIfNeeded();
    await captureScreenshot(page, testInfo, name);
    await page.setViewportSize({ width: 390, height: 844 });
    if (target) await target.scrollIntoViewIfNeeded();
    await captureScreenshot(page, testInfo, `${name}-phone`);
    await page.setViewportSize({ width: 1280, height: 720 });
  }

  await add("Contact details");
  await expect(dialog.getByRole("heading", { name: "New contact details" })).toBeVisible();
  await capture("vault-contact-add", "Full name");
  await expect(dialog.getByLabel("Instructions", { exact: true })).toHaveAccessibleDescription(
    instructionsHelp,
  );
  await capture("vault-contact-add-bottom", instructionsHelp);
  await dialog.getByLabel("Full name").fill("Alex Example");
  await expect(save).toBeEnabled();
  await dialog.getByLabel("Address", { exact: true }).fill("42 Example Lane");
  await dialog.getByLabel("Address line 2").fill("Unit 5");
  await dialog.getByLabel("City").fill("Example City");
  await dialog.getByLabel("State or region").fill("Example Region");
  await dialog.getByLabel("Country").selectOption("US");
  await dialog.getByLabel("Postal code").fill("01234");
  await dialog.getByLabel("Phone", { exact: true }).fill("+1 202 555 0100");
  await dialog.getByRole("button", { name: "Add a phone" }).click();
  await dialog.getByLabel("Phone 2").fill("+1 202 555 0101");
  await dialog.getByLabel("Email", { exact: true }).fill("alex@example.test");
  await dialog.getByRole("button", { name: "Add an email" }).click();
  await dialog.getByLabel("Email 2").fill("alt@example.test");
  await dialog.getByLabel("Label", { exact: true }).fill("Example home");
  await dialog.getByLabel("Instructions", { exact: true }).fill("Use for personal deliveries.");
  await expect(dialog.getByRole("button", { name: "Bots No bots" })).toBeVisible();
  await save.click();
  await expect(contact).toBeVisible();

  await add("Card");
  await expect(dialog.getByRole("heading", { name: "New card" })).toBeVisible();
  await capture("vault-card-add", "Card number");
  await expect(dialog.getByLabel("Instructions (Optional)")).toHaveAccessibleDescription(
    instructionsHelp,
  );
  await capture("vault-card-add-bottom", instructionsHelp);
  const numberField = dialog.getByLabel("Card number", { exact: true });
  const securityCode = dialog.getByLabel("Security code", { exact: true });
  const expiry = dialog.getByLabel("Expiry date", { exact: true });
  const billing = dialog.getByLabel("Billing address (Optional)", { exact: true });
  await numberField.fill(number);
  await securityCode.fill("007");
  await expiry.fill("1349");
  await save.click();
  await expect(dialog.getByRole("alert")).toHaveText("Enter an expiry date in MM / YY format");
  await expiry.fill("1249");
  await expect(securityCode).toHaveAttribute("type", "password");
  await dialog.getByRole("button", { name: "Show security code" }).click();
  await expect(securityCode).toHaveAttribute("type", "text");
  await dialog.getByRole("button", { name: "Hide security code" }).click();
  await dialog.getByLabel("Name on card (Optional)").fill("Alex Example");
  await dialog.getByLabel("Nickname (Optional)").fill("Travel card");
  await billing.selectOption({ label: "Example home" });
  await dialog.getByLabel("Instructions (Optional)").fill("Use for travel bookings.");
  await dialog.getByRole("button", { name: "Bots No bots" }).click();
  const helper = dialog.getByRole("checkbox", { name: "Vault helper" });
  await expect(helper).not.toBeChecked();
  await helper.click();
  await save.click();
  await expect(card).toContainText("•••• 4242");
  await capture("vault-records-filters");

  await page.setViewportSize({ width: 390, height: 844 });
  const filters = settings.getByRole("group", { name: "Type" });
  const all = await filters.getByRole("button", { name: "All 4" }).boundingBox();
  const contacts = filters.getByRole("button", { name: "Contacts 1", exact: true });
  const contactsBox = await contacts.boundingBox();
  expect(contactsBox?.y).toBe(all?.y);
  await contacts.click();
  await expect(card).toBeHidden();
  await capture("vault-contact-list");

  await search.fill("example home");
  await contact.click();
  await expect(dialog.getByText("alt@example.test", { exact: false })).toBeVisible();
  await expect(dialog.getByText("+1 202 555 0101", { exact: false })).toBeVisible();
  await expect(dialog.getByText("United States")).toBeVisible();
  await expect(dialog.getByText("42 Example Lane")).toBeVisible();
  await capture("vault-contact-detail");

  await edit.click();
  await expect(dialog.getByLabel("Email 2")).toHaveValue("alt@example.test");
  await capture("vault-contact-edit", "Full name");
  await capture("vault-contact-edit-bottom", "Instructions");
  await dialog.getByRole("button", { name: "Remove email" }).click();
  await save.click();
  await contact.click();
  await expect(dialog.getByText("alt@example.test", { exact: false })).toBeHidden();
  await done.click();

  await settings.getByRole("button", { name: "Cards 1", exact: true }).click();
  await expect(contact).toBeHidden();
  await capture("vault-card-list");
  await search.fill("4242");
  await card.click();
  await expect(dialog.getByText("•••• 4242")).toBeVisible();
  await expect(dialog.getByText("Example home", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Vault helper", { exact: true })).toBeVisible();
  await expect(dialog).not.toContainText(number);
  await capture("vault-card-detail");

  await edit.click();
  await expect(numberField).toHaveValue("");
  await expect(securityCode).toHaveValue("");
  await expect(billing.locator("option:checked")).toHaveText("Example home");
  await capture("vault-card-edit", "Card number");
  await expiry.fill("11/2049");
  await dialog.getByLabel("Nickname (Optional)").clear();
  await save.click();
  const renamedCard = settings.getByRole("button", { name: /Alex Example.*4242/ });
  await renamedCard.click();
  await expect(dialog.getByText("11/49")).toBeVisible();
  await dialog.getByRole("button", { name: "Remove", exact: true }).click();
  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toContainText("Remove Alex Example •••• 4242?");
  await confirmation.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(renamedCard).toBeHidden();
});

test("the space owner manages an environment secret with shared bots and no value readback", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const stamp = Date.now();
  const first = "test-environment-value";
  const second = "test-environment-replacement";
  await signup(page, `environment-owner-${stamp}@tangow.test`, "password12", "Vault owner");
  await completeOnboarding(page);
  const { spaceId } = await rpc<{ spaceId: string }>(page, "me", undefined);
  const guestEmail = `environment-guest-${stamp}@tangow.test`;
  const inviteUrl = await inviteToSpace(page, spaceId, guestEmail);
  const guestContext = await browser.newContext({ baseURL });
  const guest = await guestContext.newPage();
  const privateReads: string[] = [];
  guest.on("request", (request) => {
    if (new URL(request.url()).pathname === "/rpc/agentSecrets/list")
      privateReads.push(request.url());
  });
  await signup(guest, guestEmail, "password12", "Vault guest");
  await completeOnboarding(guest);
  await guest.goto(inviteUrl);
  await guest.getByRole("button", { name: "Join", exact: true }).click();
  await guest.waitForURL(/\/app/);
  const headers = { "x-tangow-space-id": spaceId };
  const sharedRunner = await rpc<{ id: string }>(
    guest,
    "bots/create",
    { name: "Shared runner", title: "", description: "", computerMode: "team" },
    headers,
  );
  await rpc(
    guest,
    "bots/share",
    { botId: sharedRunner.id, visibility: "space", userIds: [] },
    headers,
  );

  await rpc(page, "agentSecrets/put", { name: "LEGACY_TOKEN", value: first, bots: "all" });
  await page.reload();
  const settings = await openUserSettings(page, "vault");
  const add = settings.getByRole("button", { name: "Add", exact: true });
  const dialog = page.getByTestId("vault-environment-secret-dialog");
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const name = dialog.getByLabel("Name", { exact: true });
  const value = dialog.getByLabel("Value", { exact: true });
  const desktop = page.viewportSize();

  async function capture(label: string) {
    await captureScreenshot(page, testInfo, label);
    await page.setViewportSize({ width: 390, height: 844 });
    await captureScreenshot(page, testInfo, `${label}-phone`);
    if (desktop) await page.setViewportSize(desktop);
  }

  await expect(settings.getByRole("button", { name: /LEGACY_TOKEN.*All bots/ })).toBeVisible();
  await add.click();
  await page.getByRole("menuitem", { name: "Environment secret", exact: true }).click();
  await expect(dialog.getByText("No bots")).toBeVisible();
  await expect(value).toHaveAttribute("type", "password");
  await capture("vault-environment-form");
  await dialog.getByRole("button", { name: /Bots.*No bots/ }).click();
  const sharedBot = dialog.getByRole("checkbox", { name: "Shared runner" });
  await expect(sharedBot).not.toBeChecked();
  await capture("vault-environment-add");

  await name.fill("invalid-name");
  await value.fill(first);
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("Use uppercase letters");
  await name.fill("LEGACY_TOKEN");
  await save.click();
  const collision = page.getByRole("alertdialog");
  await expect(collision).toContainText("already exists");
  await collision.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(value).toHaveValue(first);
  await save.click();
  await collision.getByRole("button", { name: "Edit existing secret" }).click();
  await expect(dialog.getByRole("heading", { name: "Edit environment secret" })).toBeVisible();
  await expect(value).toHaveValue("");
  await expect(dialog.getByText("All bots")).toBeVisible();
  await dialog.getByRole("button", { name: /Bots.*All bots/ }).click();
  await dialog.getByRole("switch", { name: "All bots" }).click();
  await dialog.getByRole("checkbox", { name: "Shared runner" }).check();
  await capture("vault-environment-edit");
  await save.click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () => rpc<{ name: string; bots: string[] }[]>(page, "agentSecrets/list", undefined))
    .toContainEqual(expect.objectContaining({ name: "LEGACY_TOKEN", bots: [sharedRunner.id] }));

  await rpc(
    guest,
    "bots/share",
    { botId: sharedRunner.id, visibility: "private", userIds: [] },
    headers,
  );
  await page.reload();
  await openUserSettings(page, "vault");
  await settings.getByRole("button", { name: /LEGACY_TOKEN/ }).click();
  await dialog.getByRole("button", { name: /Bots.*Selected bots/ }).click();
  await expect(dialog.getByText("Shared runner")).toHaveCount(0);
  await expect(save).toBeDisabled();
  const chief = dialog.getByRole("checkbox", { name: "Chief" });
  await chief.check();
  await expect(save).toBeEnabled();
  await chief.uncheck();
  await expect(save).toBeDisabled();
  await capture("vault-environment-hidden-bot");
  await chief.check();
  await save.click();
  await expect(dialog).toBeHidden();
  const { primaryBotId } = await rpc<{ primaryBotId: string }>(page, "me", undefined);
  await expect
    .poll(async () => rpc<{ name: string; bots: string[] }[]>(page, "agentSecrets/list", undefined))
    .toContainEqual(
      expect.objectContaining({
        name: "LEGACY_TOKEN",
        bots: [primaryBotId, sharedRunner.id].sort(),
      }),
    );

  await add.click();
  await page.getByRole("menuitem", { name: "Environment secret", exact: true }).click();
  await name.fill("DEPLOY_TOKEN");
  await value.fill(first);
  await save.click();
  const row = settings.getByRole("button", { name: /DEPLOY_TOKEN/ });
  await expect(row).toBeVisible();
  await settings.getByRole("button", { name: "Environment secrets 2", exact: true }).click();
  await capture("vault-environment-list");
  await row.click();
  await expect(value).toHaveValue("");
  await capture("vault-environment-detail");
  await value.fill(second);
  await save.click();
  await expect(dialog).toBeHidden();
  await row.click();
  await expect(value).toHaveValue("");
  await dialog.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(row).toBeHidden();

  const guestSettings = await openUserSettings(guest, "vault");
  await expect(guestSettings.getByText("Nothing in your vault yet")).toBeVisible();
  await guestSettings.getByRole("button", { name: "Add", exact: true }).click();
  await expect(guest.getByRole("menuitem", { name: "API key", exact: true })).toBeVisible();
  await expect(
    guest.getByRole("menuitem", { name: "Environment secret", exact: true }),
  ).toHaveCount(0);
  expect(privateReads).toEqual([]);
  await guestContext.close();
});
