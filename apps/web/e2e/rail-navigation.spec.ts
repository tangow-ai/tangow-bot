import {
  activeBotId,
  captureBothThemes,
  completeOnboarding,
  createNamedBot,
  rpc,
  signup,
} from "./helpers";
import type { Locator, Page } from "./test";
import { expect, test } from "./test";

async function askAndWait(page: Page, botId: string, text: string) {
  await page.getByPlaceholder(/Message/).fill(text);
  await page.keyboard.press("Enter");
  await expect
    .poll(
      async () =>
        (await rpc<{ run?: { status: string } | null }>(page, "threads/get", { botId })).run
          ?.status,
      { timeout: 60_000 },
    )
    .toBe("waiting_input");
}

const box = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (!found) throw new Error("no bounding box");
  return found;
};
const width = async (locator: Locator) => (await box(locator)).width;

test("the rail moves between Home and Your turn beside the list column", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signup(page, `rail-${Date.now()}@tangow.test`, "password12", "Rail");
  await completeOnboarding(page);
  const chiefId = activeBotId(page);

  const sidebar = page.getByTestId("bots-sidebar");
  const pane = page.getByTestId("bots-sidebar-pane");
  const column = page.getByTestId("sidebar-column");
  const rail = page.getByRole("navigation", { name: "Navigation" });
  const primary = rail.getByTestId("sidebar-pinned-bot");
  const tabs = rail.getByRole("tablist");
  const home = tabs.getByRole("tab", { name: "Home" });
  const yourTurn = tabs.getByRole("tab", { name: "Your turn" });
  const thumb = rail.getByTestId("rail-thumb");
  const feed = page.getByTestId("your-turn");
  const thumbUnder = (tab: Locator) =>
    expect.poll(async () => Math.round((await box(thumb)).y - (await box(tab)).y)).toBe(0);

  // Nothing waits yet: Your turn has no dot.
  await expect(yourTurn.getByTestId("rail-dot")).toHaveCount(0);

  const scoutId = await createNamedBot(page, "Scout");
  await askAndWait(page, scoutId, "which city should I use?");
  const oldId = await createNamedBot(page, "Old");
  await rpc(page, "bots/archive", { botId: oldId });
  const anaId = await createNamedBot(page, "Ana");
  // Scout is the last conversation opened from the list, then the primary bot's thread.
  await column.getByRole("button", { name: /^Scout/ }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${scoutId}$`));
  await primary.click();
  await expect(page).toHaveURL(new RegExp(`/app/${chiefId}$`));

  // A 56 rail beside the 264 column: the primary bot, Home, Your turn, Search, Customize, account.
  expect(await width(pane)).toBe(320);
  expect(await width(rail)).toBe(56);
  expect(await width(column)).toBe(264);
  const stack = [
    primary,
    home,
    yourTurn,
    rail.getByRole("button", { name: "Search" }),
    rail.getByRole("button", { name: "Customize" }),
    rail.getByTestId("user-menu-trigger"),
  ];
  const tops = await Promise.all(stack.map(async (item) => (await box(item)).y));
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  await expect(page.getByTestId("sidebar-pinned-bot")).toHaveCount(1);
  // The avatar keeps clear of the pane's rounded corner.
  const paneBox = await box(pane);
  const avatarBox = await box(primary);
  expect(avatarBox.y - paneBox.y).toBeGreaterThanOrEqual(12);
  await expect(primary).toHaveAccessibleName("Chief");
  await expect(rail.getByTestId("user-menu-trigger")).toHaveAccessibleName("Rail");
  await expect(tabs).toHaveAttribute("aria-orientation", "vertical");
  await expect(yourTurn.getByTestId("rail-dot")).toBeVisible();

  // The primary bot's thread is open: the rail marks its avatar, not a tab.
  await expect(primary).toHaveAttribute("aria-current", "page");
  await expect(thumb).toHaveCount(0);
  // Home keeps its own place: it returns to the last conversation opened there, Scout.
  await home.click();
  await expect(page).toHaveURL(new RegExp(`/app/${scoutId}$`));
  await thumbUnder(home);
  await expect(primary).not.toHaveAttribute("aria-current", "page");
  await expect(sidebar).toHaveAttribute("data-collapsed", "false");
  await expect(home).toHaveAttribute("aria-selected", "true");
  await expect(column.getByRole("button", { name: /^Scout/ })).toBeVisible();
  await column.getByRole("button", { name: "Archived" }).click();
  await expect(column.getByTestId("archived-bot-open")).toHaveText("Old");
  await captureBothThemes(page, testInfo, "rail-home-1280");

  // Home again hides the column: the rail stays, its icons where they were.
  const before = await Promise.all(stack.map(async (item) => (await box(item)).x));
  await home.click();
  await expect(sidebar).toHaveAttribute("data-collapsed", "true");
  await expect(column).toBeHidden();
  expect(await width(pane)).toBe(56);
  expect(await Promise.all(stack.map(async (item) => (await box(item)).x))).toEqual(before);
  await captureBothThemes(page, testInfo, "rail-column-hidden-1280");
  await page.reload();
  await expect(sidebar).toHaveAttribute("data-collapsed", "true");
  await home.click();
  await expect(sidebar).toHaveAttribute("data-collapsed", "false");

  // Search opens the palette; the column and the thumb stay where they were.
  await rail.getByRole("button", { name: "Search" }).click();
  await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sidebar).toHaveAttribute("data-collapsed", "false");
  await thumbUnder(home);

  // Your turn takes the main area and hides the column, without touching its preference.
  await yourTurn.click();
  await expect(feed).toBeVisible();
  await expect(column).toBeHidden();
  expect(await width(pane)).toBe(56);
  await thumbUnder(yourTurn);
  await captureBothThemes(page, testInfo, "rail-your-turn-1280");
  // A card's conversation opens beside the queue; the thumb stays under Your turn.
  await feed.getByTestId("your-turn-open").first().click();
  await expect(page).toHaveURL(new RegExp(`/app/${scoutId}`));
  await expect(feed).toBeVisible();
  await thumbUnder(yourTurn);
  // Home leaves Your turn and the column comes back.
  await home.click();
  await expect(feed).toHaveCount(0);
  await expect(column).toBeVisible();
  await expect(page.getByTestId("conversation-column")).toBeVisible();
  // Back from Your turn returns to Home.
  await yourTurn.click();
  await expect(feed).toBeVisible();
  await page.goBack();
  await expect(feed).toHaveCount(0);
  await expect(home).toHaveAttribute("aria-selected", "true");

  // Open Ana from the list, then the primary bot: the rail marks its avatar.
  await column.getByRole("button", { name: /^Ana/ }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${anaId}$`));
  await primary.click();
  await expect(page).toHaveURL(new RegExp(`/app/${chiefId}$`));
  await expect(thumb).toHaveCount(0);
  // The primary bot's thread opens beside the list: the column stays.
  await expect(column).toBeVisible();
  await expect(column.getByRole("button", { name: /^Chief/ })).toHaveCount(0);
  // Home brings Ana back, even after a reload and through Your turn, and keeps the column.
  await page.reload();
  await expect(primary).toHaveAttribute("aria-current", "page");
  await home.click();
  await expect(page).toHaveURL(new RegExp(`/app/${anaId}$`));
  await thumbUnder(home);
  await expect(column).toBeVisible();
  await primary.click();
  await yourTurn.click();
  await thumbUnder(yourTurn);
  await home.click();
  await expect(feed).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/app/${anaId}$`));
  await thumbUnder(home);
  await expect(sidebar).toHaveAttribute("data-collapsed", "false");

  // The tabs move with the arrow keys, and focus shows.
  await home.focus();
  await page.keyboard.press("ArrowDown");
  await expect(yourTurn).toBeFocused();
  await expect(yourTurn).toHaveAttribute("aria-selected", "true");
  await expect(yourTurn).not.toHaveCSS("box-shadow", "none");
  await page.keyboard.press("ArrowUp");
  await expect(home).toBeFocused();
  await expect(feed).toHaveCount(0);

  // At 768 the thread and its composer still fit beside the rail and the column.
  await page.setViewportSize({ width: 768, height: 800 });
  const composer = page.getByTestId("composer-bar");
  await expect(composer).toBeVisible();
  const asideBox = await box(sidebar);
  expect((await box(composer)).x).toBeGreaterThanOrEqual(asideBox.x + asideBox.width);
});

test("the rail's shortcuts reach the primary bot, Home, Your turn and the column", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signup(page, `rail-keys-${Date.now()}@tangow.test`, "password12", "Rail Keys");
  await completeOnboarding(page);
  const chiefId = activeBotId(page);
  const scoutId = await createNamedBot(page, "Scout");
  await expect(page).toHaveURL(new RegExp(`/app/${scoutId}$`));

  const apple = await page.evaluate(() => /Mac/i.test(navigator.platform));
  const mod = apple ? "Meta" : "Control";
  const columnKey = apple ? "Control+Meta+s" : "Control+Shift+s";
  const sidebar = page.getByTestId("bots-sidebar");
  const tabs = page.getByRole("navigation", { name: "Navigation" }).getByRole("tablist");

  await page.keyboard.press(columnKey);
  await expect(sidebar).toHaveAttribute("data-collapsed", "true");
  // ⌘1 brings the column back and never hides it.
  await page.keyboard.press(`${mod}+1`);
  await expect(sidebar).toHaveAttribute("data-collapsed", "false");
  await page.keyboard.press(`${mod}+1`);
  await expect(sidebar).toHaveAttribute("data-collapsed", "false");

  await page.keyboard.press(`${mod}+2`);
  await expect(tabs.getByRole("tab", { name: "Your turn" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByTestId("your-turn")).toBeVisible();

  await page.keyboard.press(`${mod}+j`);
  await expect(page).toHaveURL(new RegExp(`/app/${chiefId}$`));
  await page.keyboard.press(`${mod}+1`);
  await expect(page).toHaveURL(new RegExp(`/app/${scoutId}$`));
});

test("at phone width the rail lies along the foot of the list, clear of its last row", async ({
  page,
}, testInfo) => {
  await signup(page, `rail-phone-${Date.now()}@tangow.test`, "password12", "Rail");
  await completeOnboarding(page);
  for (let index = 1; index <= 22; index++) {
    await rpc(page, "bots/create", {
      name: `Helper ${index}`,
      title: "",
      description: "",
      notifyOnFinish: true,
      computerMode: "team",
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app");
  const rail = page.getByRole("navigation", { name: "Navigation" });
  await expect(rail).toBeVisible();
  // The primary bot's disc and the tabs' capsule share a baseline, the pair centred.
  const disc = await box(rail.getByTestId("sidebar-pinned-bot").locator(".."));
  const capsule = await box(rail.getByRole("tablist").locator(".."));
  const centre =
    (Math.min(disc.x, capsule.x) + Math.max(disc.x + disc.width, capsule.x + capsule.width)) / 2;
  expect(disc.y + disc.height).toBe(capsule.y + capsule.height);
  expect(Math.abs(centre - 195)).toBeLessThanOrEqual(2);
  await captureBothThemes(page, testInfo, "rail-list-390");

  // Scrolled to its end, the list's last row sits above the rail.
  const last = page.getByRole("button", { name: /^Helper 22/ });
  await last.scrollIntoViewIfNeeded();
  await page
    .getByTestId("sidebar-column")
    .locator(".rk-scroll")
    .evaluate((list) => {
      list.scrollTop = list.scrollHeight;
    });
  const lastBox = await box(last);
  expect(lastBox.y + lastBox.height).toBeLessThanOrEqual((await box(rail)).y);
  await captureBothThemes(page, testInfo, "rail-list-end-390");
});
