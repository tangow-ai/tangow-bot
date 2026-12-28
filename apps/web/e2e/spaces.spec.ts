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
  await expect(page.getByTestId("space-switcher")).toHaveCount(0);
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
  await expect(page.getByTestId("space-switcher")).toHaveCount(0);
  await captureScreenshot(page, testInfo, "create-space-chat-approval");
  await page.getByRole("button", { name: "Create space", exact: true }).click();
  await expect(page.getByText("Created", { exact: true })).toBeVisible();

  // Two spaces: the column shows one, and its header names it and offers the other.
  const switcher = page.getByTestId("space-switcher");
  await expect(switcher).toBeVisible({ timeout: 15_000 });
  await expect(switcher).toHaveAccessibleName(/, switch space$/);
  const { spaces: listed } = await rpc<{ spaces: Array<{ id: string; name: string }> }>(
    page,
    "spaces/list",
    {},
  );
  const supportSpaceId = listed.find((space) => space.name === "Customer support")?.id;
  expect(supportSpaceId).toBeTruthy();
  await switcher.click();
  // All spaces, then the two spaces.
  await expect(page.getByRole("menuitemradio")).toHaveCount(3);
  await page.getByRole("menuitemradio", { name: "Customer support" }).click();
  await expect
    .poll(() => page.evaluate(() => window.localStorage.getItem("tangow:space-id")))
    .toBe(supportSpaceId);

  // The new space starts empty; Chief, the primary bot, stays above every space.
  await expect(switcher).toHaveAccessibleName("Customer support, switch space");
  await expect(sidebar.getByTestId("column-create-bot")).toBeVisible();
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
  await expect(switcher).toHaveAccessibleName("Personal, switch space");
});

test("a new space starts empty and can be deleted from the space menu", async ({
  page,
}, testInfo) => {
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
  const switcher = page.getByTestId("space-switcher");
  await expect(switcher).toHaveAccessibleName("Temporary, switch space");
  await expect(sidebar.getByRole("button", { name: /^Chief/ })).toHaveCount(1);
  await expect(page.locator("main").getByText("Nobody works here. Yet.")).toBeVisible();
  await captureScreenshot(page, testInfo, "new-space-empty");

  // Deletion sits in the space menu, for the active space.
  await switcher.click();
  await captureScreenshot(page, testInfo, "space-actions-menu");
  await page.getByRole("menuitem", { name: "Delete space" }).click();
  const deleteSpaceDialog = page.getByRole("alertdialog", { name: "Delete Temporary?" });
  await expect(deleteSpaceDialog).toBeVisible();
  await captureScreenshot(page, testInfo, "delete-space-dialog");
  await deleteSpaceDialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(switcher).toHaveCount(0);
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
  await expect(page.getByTestId("space-switcher")).toHaveAccessibleName("Side, switch space");
  await createBotFromPicker(page, { name: "Helper" });

  // Delete the only bot in the new space: the app must stay put instead of
  // forcing onboarding again.
  const sideBot = sidebar.getByRole("button", { name: /^Helper/ });
  await sideBot.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const deleteDialog = page.getByRole("alertdialog", { name: /Delete Helper/ });
  await expect(deleteDialog).toBeVisible();
  await deleteDialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(sideBot).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/onboarding/);
  await page.reload();
  await expect(page).not.toHaveURL(/\/onboarding/);
  await expect(page.getByTestId("space-switcher")).toHaveAccessibleName("Side, switch space");
  await expect(sidebar.getByTestId("column-create-bot")).toBeVisible();
  await expect(page.locator("main").getByText("Nobody works here. Yet.")).toBeVisible();

  await page.getByTestId("space-switcher").click();
  await page.getByRole("menuitem", { name: "Delete space" }).click();
  await page
    .getByRole("alertdialog", { name: "Delete Side?" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(page.getByTestId("space-switcher")).toHaveCount(0);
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

test("each space reopens its last conversation, and an empty one offers a new bot", async ({
  page,
}) => {
  await signup(page, `spaces-switch-${Date.now()}@tangow.test`, "password12", "Space Owner");
  await completeOnboarding(page);
  const sidebar = page.locator("aside").first();
  const switcher = page.getByTestId("space-switcher");
  const title = page.getByTestId("bot-settings-trigger");
  const switchTo = async (name: string) => {
    await switcher.click();
    await page.getByRole("menuitemradio", { name }).click();
  };
  const addSpace = async (name: string) => {
    await openNewSpace(page);
    const dialog = page.getByRole("dialog", { name: "New space" });
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByRole("button", { name: "Create space", exact: true }).click();
    await expect(switcher).toHaveAccessibleName(`${name}, switch space`);
  };

  await addSpace("Side");
  await createBotFromPicker(page, { name: "Helper" });
  await createBotFromPicker(page, { name: "Scout" });
  // Open the bot that is not first in the column, so reopening it cannot be the first-bot fallback.
  const firstName =
    (await sidebar
      .getByRole("button", { name: /^(Helper|Scout)/ })
      .first()
      .textContent()) ?? "";
  const last = firstName.startsWith("Helper") ? "Scout" : "Helper";
  const other = last === "Helper" ? "Scout" : "Helper";
  await sidebar.getByRole("button", { name: new RegExp(`^${last}`) }).click();
  await expect(title).toContainText(last);

  await addSpace("Empty");
  await expect(sidebar.getByTestId("column-create-bot")).toBeVisible();
  await expect(page.locator("main").getByText("Nobody works here. Yet.")).toBeVisible();

  // Side reopens on the last one opened there, not on its first bot.
  await switchTo("Side");
  await expect(title).toContainText(last);
  await expect(sidebar.getByRole("button", { name: new RegExp(`^${other}`) })).toBeVisible();

  // A space's dot switches to it directly, and the arrows walk along the dots.
  await sidebar.getByRole("button", { name: "Empty", exact: true }).click();
  await expect(switcher).toHaveAccessibleName("Empty, switch space");
  await expect(page.locator("main").getByText("Nobody works here. Yet.")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(switcher).toHaveAccessibleName("Side, switch space");
  // A dot says only where a space sits: Side's never-opened bot stays out of its name.
  await expect(sidebar.getByRole("button", { name: "Side", exact: true })).toBeFocused();
  await sidebar.getByRole("button", { name: "Empty", exact: true }).click();
  await expect(switcher).toHaveAccessibleName("Empty, switch space");

  // At phone width the list is the page: switching spaces stays on it.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app");
  await switchTo("Side");
  await expect(switcher).toHaveAccessibleName("Side, switch space");
  await expect(page).toHaveURL(/\/app$/);
  await expect(sidebar.getByRole("button", { name: new RegExp(`^${last}`) })).toBeVisible();
});

test("switching spaces brings the chat it opens with the space's lists, bot or channel", async ({
  page,
}) => {
  await signup(page, `spaces-one-read-${Date.now()}@tangow.test`, "password12", "Space Owner");
  await completeOnboarding(page);
  const switcher = page.getByTestId("space-switcher");
  const composer = page.getByPlaceholder(/^Message /);
  await openNewSpace(page);
  const dialog = page.getByRole("dialog", { name: "New space" });
  await dialog.getByLabel("Name").fill("Side");
  await dialog.getByRole("button", { name: "Create space", exact: true }).click();
  await expect(switcher).toHaveAccessibleName("Side, switch space");
  await createBotFromPicker(page, { name: "Helper" });
  const helperId = new URL(page.url()).pathname.split("/").pop() ?? "";
  const { spaces } = await rpc<{ spaces: Array<{ id: string; name: string }> }>(
    page,
    "spaces/list",
    {},
  );
  const side = spaces.find((space) => space.name === "Side")?.id ?? "";
  // A channel of Side, made the way the app asks: with Side as the request's space.
  const created = await page.request.post("/rpc/groups/create", {
    data: { json: { name: "Plans", botIds: [helperId] } },
    headers: { "x-tangow-space-id": side },
  });
  const channel = ((await created.json()) as { json: { id: string } }).json;
  const switchTo = async (name: string) => {
    await switcher.click();
    await page.getByRole("menuitemradio", { name }).click();
    await expect(switcher).toHaveAccessibleName(`${name}, switch space`);
  };
  const threadReads: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/rpc/threads/get")) threadReads.push(request.url());
  });

  // Side reopens on its channel, Personal on its bot: neither waits on a second read.
  await page.goto(`/app/g/${channel.id}`);
  await expect(composer).toHaveAttribute("placeholder", "Message Plans");
  await switchTo("Personal");
  await expect(composer).toBeVisible();
  threadReads.length = 0;
  await switchTo("Side");
  await expect(page).toHaveURL(new RegExp(`/app/g/${channel.id}$`));
  await expect(composer).toHaveAttribute("placeholder", "Message Plans");
  const bootstrapped = page.waitForResponse((response) =>
    response.url().includes("/rpc/bootstrap"),
  );
  await switchTo("Personal");
  await bootstrapped;
  // Personal's own chat is on screen, so a second read would already have been sent.
  await expect(composer).toHaveAttribute("placeholder", "Message Chief");
  expect(threadReads).toEqual([]);
});

test("a sideways trackpad swipe over the list moves from one space to the next", async ({
  page,
}, testInfo) => {
  await signup(page, `spaces-swipe-${Date.now()}@tangow.test`, "password12", "Space Owner");
  await completeOnboarding(page);
  const sidebar = page.locator("aside").first();
  const switcher = page.getByTestId("space-switcher");
  const pager = page.getByTestId("space-pager");
  const title = page.getByTestId("bot-settings-trigger");
  for (const [name, bot] of [
    ["Side", "Helper"],
    ["Work", "Scout"],
  ] as const) {
    await openNewSpace(page);
    const dialog = page.getByRole("dialog", { name: "New space" });
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByRole("button", { name: "Create space", exact: true }).click();
    await expect(switcher).toHaveAccessibleName(`${name}, switch space`);
    await createBotFromPicker(page, { name: bot });
  }
  await expect(title).toContainText("Scout");
  // Real wheel input over the list. Like a trackpad's, a flick runs on after the fingers lift.
  const wheel = async (deltas: number[], slant = 0) => {
    const box = (await pager.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    // Wheel events that follow at once belong to the swipe before.
    await page.waitForTimeout(300);
    for (const delta of deltas) {
      await page.mouse.wheel(delta, delta * slant);
      await page.waitForTimeout(16);
    }
  };
  const flick = (first: number) => Array.from({ length: 40 }, (_, i) => first * 0.93 ** i);
  const width = (await pager.boundingBox())!.width;

  // The neighbouring space opens on its own conversation, with only its chats left in the list.
  await wheel(flick(-40));
  await expect(switcher).toHaveAccessibleName("Side, switch space");
  await expect(title).toContainText("Helper");
  await expect(sidebar.getByRole("button", { name: /^Helper/ })).toBeVisible();
  await expect(sidebar.locator("[data-roster-bot-id]")).toHaveCount(1);
  await captureScreenshot(page, testInfo, "space-swiped");

  // The page stays under the fingers; let go before halfway, it comes back and nothing switches.
  const furthest = pager.evaluate(
    (view) =>
      new Promise<number>((resolve) => {
        let far = 0;
        const look = () => {
          const at =
            view.getBoundingClientRect().x - view.firstElementChild!.getBoundingClientRect().x;
          far = Math.max(far, at);
          if (far > 0 && at === 0) resolve(far);
          else requestAnimationFrame(look);
        };
        look();
      }),
  );
  await wheel(Array(12).fill(width / 40));
  expect(await furthest).toBeCloseTo(width * 0.3, 0);
  await expect(switcher).toHaveAccessibleName("Side, switch space");
  await expect(title).toContainText("Helper");

  // A scroll that only leans sideways stays a scroll, however long.
  await wheel(flick(60), 1.2);
  await expect(switcher).toHaveAccessibleName("Side, switch space");

  // However hard the flick, its momentum moves one space.
  await wheel(flick(150));
  await expect(title).toContainText("Scout");
  await expect(switcher).toHaveAccessibleName("Work, switch space");

  // Past the last space comes All spaces, then the first space again, both ways.
  await wheel(flick(40));
  await expect(switcher).toHaveAccessibleName("All spaces, switch space");
  await expect(sidebar.locator("[data-space-block]")).toHaveCount(3);
  await wheel(flick(40));
  await expect(switcher).toHaveAccessibleName("Personal, switch space");
  await expect(sidebar.locator("[data-space-block]")).toHaveCount(0);
  await wheel(flick(-40));
  await expect(switcher).toHaveAccessibleName("All spaces, switch space");
  await wheel(flick(-40));
  await expect(switcher).toHaveAccessibleName("Work, switch space");

  // A dot still switches, and the list follows it.
  await expect(sidebar.locator("[data-space-block]")).toHaveCount(0);
  await sidebar.getByRole("button", { name: "Side", exact: true }).click();
  await expect(sidebar.getByRole("button", { name: /^Helper/ })).toBeVisible();
  await expect(title).toContainText("Helper");
});
