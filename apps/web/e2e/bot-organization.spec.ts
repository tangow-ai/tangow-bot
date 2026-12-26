import {
  activeBotId,
  captureBothThemes,
  captureScreenshot,
  completeOnboarding,
  createNamedBot,
  createNamedGroup,
  rpc,
  signup,
} from "./helpers";
import { expect, test } from "./test";

test("channel sections persist", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `bot-organize-${stamp}@tangow.test`, "password12", "Test User");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  await createNamedGroup(page, "Crew");

  const sidebar = page.locator("aside").first();
  const bot = sidebar.getByRole("button", { name: /^Crew/ });

  await bot.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to", exact: true }).hover();
  const moveMenu = page.getByRole("menu", { name: "Move to", exact: true });
  await expect(moveMenu).toBeVisible();
  await captureScreenshot(page, testInfo, "move-to-section-menu");
  await moveMenu.getByText("New section").click();
  const dialog = page.getByRole("dialog", { name: "New section" });
  await dialog.getByLabel("Name").fill("Projects");
  await dialog.getByRole("button", { name: "Create" }).click();

  const projects = sidebar.locator('[data-sidebar-group^="section:"]');
  await expect(projects).toContainText("Projects");
  await expect(projects).toContainText("Crew");
  await captureScreenshot(page, testInfo, "bot-sections");

  await page.reload();
  await expect(projects).toContainText("Projects");
  await expect(projects).toContainText("Crew");

  await bot.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to", exact: true }).hover();
  await page
    .getByRole("menu", { name: "Move to", exact: true })
    .getByRole("menuitem", { name: "Rename section", exact: true })
    .click();
  const renameDialog = page.getByRole("dialog", { name: "Rename section" });
  await renameDialog.getByLabel("Name").fill("Delivery");
  await captureScreenshot(page, testInfo, "rename-bot-section");
  await renameDialog.getByRole("button", { name: "Save" }).click();
  await expect(projects).toContainText("Delivery");
  await expect(projects).not.toContainText("Projects");

  const header = projects.getByRole("button", { name: "Collapse Delivery" });
  await expect(header.locator("img")).toHaveAttribute("src", /briefcase/);
  await captureBothThemes(page, testInfo, "bot-section-icon");
  await header.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Change icon", exact: true }).click();
  const iconDialog = page.getByRole("dialog", { name: "Change icon" });
  const icons = iconDialog.getByRole("radiogroup", { name: "Icon" });
  await expect(icons.getByRole("radio", { name: "Briefcase" })).toBeFocused();
  await captureBothThemes(page, testInfo, "change-bot-section-icon");
  await icons.getByRole("radio", { name: "Safe" }).click();
  await expect(iconDialog).toBeHidden();
  await expect(header.locator("img")).toHaveAttribute("src", /safe/);
  await page.reload();
  await expect(header.locator("img")).toHaveAttribute("src", /safe/);

  await bot.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to", exact: true }).hover();
  const moveTargets = page.getByRole("menu", { name: "Move to", exact: true });
  await expect(
    moveTargets.getByRole("menuitem", { name: "Delivery" }).locator("img"),
  ).toHaveAttribute("src", /safe/);
  await captureScreenshot(page, testInfo, "move-to-section-with-icon");
  await moveTargets.getByRole("menuitem", { name: "Unassigned", exact: true }).click();
  await expect(sidebar.locator('[data-sidebar-group="unassigned"]')).toContainText("Crew");
});

test("a direct chat with a bot sits in Direct messages, moves to a section and back", async ({
  page,
}, testInfo) => {
  await signup(page, `bot-in-dms-${Date.now()}@tangow.test`, "password12", "Test User");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  await createNamedBot(page, "Helper");
  await createNamedBot(page, "Scout");

  const sidebar = page.locator("aside").first();
  const directMessages = sidebar.locator('[data-sidebar-group="bots"]');
  await expect(
    directMessages.getByRole("button", { name: "Collapse Direct messages" }),
  ).toBeVisible();
  await expect(directMessages).toContainText("Helper");
  await captureBothThemes(page, testInfo, "direct-messages-section-header");

  const helper = sidebar.getByRole("button", { name: /^Helper/ });
  await helper.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to", exact: true }).hover();
  await page.getByRole("menu", { name: "Move to", exact: true }).getByText("New section").click();
  const dialog = page.getByRole("dialog", { name: "New section" });
  await dialog.getByLabel("Name").fill("Projects");
  await dialog.getByRole("button", { name: "Create" }).click();
  const projects = sidebar.locator('[data-sidebar-group^="section:"]');
  await expect(projects).toContainText("Helper");
  await expect(directMessages).not.toContainText("Helper");
  await expect(directMessages).toContainText("Scout");
  await captureBothThemes(page, testInfo, "bot-moved-to-section");

  await helper.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to", exact: true }).hover();
  const backHome = page
    .getByRole("menu", { name: "Move to", exact: true })
    .getByRole("menuitem", { name: "Direct messages", exact: true });
  await expect(backHome.locator("img")).toHaveAttribute("src", /talkie/);
  await captureScreenshot(page, testInfo, "move-bot-to-direct-messages");
  await backHome.click();
  await expect(directMessages).toContainText("Helper");
  await expect(projects).toHaveCount(0);
  await page.reload();
  await expect(directMessages).toContainText("Helper");
  await captureBothThemes(page, testInfo, "bot-back-in-direct-messages");
});

test("bots and channels can be dragged onto a section, and bots back onto Direct messages", async ({
  page,
}, testInfo) => {
  await signup(page, `drag-to-section-${Date.now()}@tangow.test`, "password12", "Drag User");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  const helperId = await createNamedBot(page, "Helper");
  await createNamedBot(page, "Scout");
  await createNamedBot(page, "Pilot");
  await createNamedBot(page, "Rover");
  await rpc(page, "botSections/create", { botId: helperId, name: "Projects" });
  await createNamedGroup(page, "Crew");

  const sidebar = page.locator("aside").first();
  const directMessages = sidebar.locator('[data-sidebar-group="bots"]');
  const projects = sidebar.locator('[data-sidebar-group^="section:"]');
  const projectsHeader = projects.getByRole("button", { name: "Collapse Projects" });
  const row = (name: string) => sidebar.getByRole("button", { name: new RegExp(`^${name}`) });
  await expect(projects).toContainText("Helper");
  await expect(directMessages).toContainText("Scout");

  await row("Scout").dragTo(projectsHeader);
  await expect(projects).toContainText("Scout");
  await expect(directMessages).not.toContainText("Scout");

  // Open Scout, then hold Pilot over Projects: the drop state shows over the open chat.
  await row("Scout").click();
  const pilot = await row("Pilot").boundingBox();
  const target = await projectsHeader.boundingBox();
  if (!pilot || !target) throw new Error("rows not laid out");
  await page.mouse.move(pilot.x + pilot.width / 2, pilot.y + pilot.height / 2);
  await page.mouse.down();
  // Start the drag on the row itself, so no other control is caught hovered during it.
  await page.mouse.move(pilot.x + pilot.width / 2, pilot.y + pilot.height / 2 - 4);
  // Chromium fires dragover only when two moves land on the same element: the header's empty middle.
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
  await page.mouse.move(target.x + target.width / 2 + 4, target.y + target.height / 2);
  await expect(projects).toHaveClass(/outline-ring/);
  await expect(directMessages).not.toHaveClass(/outline-ring/);
  await captureScreenshot(page, testInfo, "drag-to-section-highlight-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await captureScreenshot(page, testInfo, "drag-to-section-highlight-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
  await page.mouse.up();
  await expect(projects).toContainText("Pilot");
  await expect(directMessages).not.toContainText("Pilot");

  await row("Helper").dragTo(directMessages.getByRole("button", { name: /Direct messages/ }));
  await expect(directMessages).toContainText("Helper");
  await expect(projects).not.toContainText("Helper");

  await row("Crew").dragTo(projectsHeader);
  await expect(projects).toContainText("Crew");

  await page.reload();
  await expect(projects).toContainText("Scout");
  await expect(projects).toContainText("Pilot");
  await expect(projects).toContainText("Crew");
  await expect(directMessages).toContainText("Helper");
  await expect(directMessages).toContainText("Rover");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Back" }).click();
  await expect(projects).toBeVisible();
  await captureBothThemes(page, testInfo, "drag-to-section-phone-list");

  // A mouse still drags in a phone-wide window: only touch gives the hold to the menu.
  await row("Rover").dragTo(projectsHeader);
  await expect(projects).toContainText("Rover");
  await page.reload();
  await expect(projects).toContainText("Rover");
});

test("sections sort by their header, Direct messages included, and Direct messages hide", async ({
  page,
}, testInfo) => {
  await signup(page, `sort-sections-${Date.now()}@tangow.test`, "password12", "Sort User");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  const helperId = await createNamedBot(page, "Helper");
  const scoutId = await createNamedBot(page, "Scout");
  await createNamedBot(page, "Pilot");
  const projects = await rpc<{ id: string }>(page, "botSections/create", {
    botId: helperId,
    name: "Projects",
  });
  const ops = await rpc<{ id: string }>(page, "botSections/create", {
    botId: scoutId,
    name: "Ops",
  });
  await page.reload();

  const sidebar = page.locator("aside").first();
  const order = () =>
    sidebar
      .locator("[data-sidebar-group]")
      .evaluateAll((groups) => groups.map((group) => group.getAttribute("data-sidebar-group")));
  const header = (name: string) =>
    sidebar.getByRole("button", { name: `Collapse ${name}`, exact: true });
  const saved = () =>
    page.waitForResponse(
      (response) => response.url().includes("/rpc/botSections/") && response.ok(),
    );
  const P = `section:${projects.id}`;
  const O = `section:${ops.id}`;
  await expect.poll(order).toEqual([P, O, "bots"]);

  // Hold Direct messages over Ops: a line between the two sections shows where it lands.
  const from = await header("Direct messages").boundingBox();
  const to = await header("Ops").boundingBox();
  if (!from || !to) throw new Error("headers not laid out");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 4);
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.move(to.x + to.width / 2 + 4, to.y + to.height / 2);
  // Captured in place: the pointer has to stay over Projects for the drop.
  await captureScreenshot(page, testInfo, "sort-sections-drop-line-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await captureScreenshot(page, testInfo, "sort-sections-drop-line-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
  const dropSaved = saved();
  await page.mouse.up();
  await dropSaved;
  await expect.poll(order).toEqual([P, "bots", O]);
  await page.reload();
  await expect.poll(order).toEqual([P, "bots", O]);

  await header("Projects").focus();
  const keySaved = saved();
  await page.keyboard.press("Alt+ArrowDown");
  await keySaved;
  await expect.poll(order).toEqual(["bots", P, O]);
  await expect(header("Projects")).toBeFocused();
  await page.reload();
  await expect.poll(order).toEqual(["bots", P, O]);

  await header("Direct messages").click({ button: "right" });
  const hide = page.getByRole("menuitem", { name: "Hide direct messages", exact: true });
  await expect(hide).toBeVisible();
  await captureBothThemes(page, testInfo, "hide-direct-messages-menu");
  const hideSaved = saved();
  await hide.click();
  await hideSaved;
  await expect.poll(order).toEqual([P, O]);
  await page.reload();
  await expect.poll(order).toEqual([P, O]);

  await header("Projects").click({ button: "right" });
  const show = page.getByRole("menuitem", { name: "Show direct messages", exact: true });
  await captureBothThemes(page, testInfo, "show-direct-messages-menu");
  await show.click();
  await expect.poll(order).toEqual(["bots", P, O]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Back" }).click();
  await expect(header("Direct messages")).toBeVisible();
  await captureBothThemes(page, testInfo, "sorted-sections-phone-list");

  // A mouse still sorts sections in a phone-wide window.
  const opsBox = await header("Ops").boundingBox();
  const dmBox = await header("Direct messages").boundingBox();
  if (!opsBox || !dmBox) throw new Error("headers not laid out");
  await page.mouse.move(opsBox.x + opsBox.width / 2, opsBox.y + opsBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(opsBox.x + opsBox.width / 2, opsBox.y + opsBox.height / 2 - 4);
  await page.mouse.move(dmBox.x + dmBox.width / 2, dmBox.y + dmBox.height / 2, { steps: 8 });
  await page.mouse.move(dmBox.x + dmBox.width / 2 + 4, dmBox.y + dmBox.height / 2);
  const phoneSaved = saved();
  await page.mouse.up();
  await phoneSaved;
  await expect.poll(order).toEqual([O, "bots", P]);
  await page.reload();
  await expect.poll(order).toEqual([O, "bots", P]);
});

test("bots can be reordered by drag or keyboard and keep that order", async ({ page }) => {
  const stamp = Date.now();
  await signup(page, `bot-reorder-${stamp}@tangow.test`, "password12", "Bot Order");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);

  const create = (name: string) =>
    rpc<{ id: string }>(page, "bots/create", {
      name,
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: true,
      computerMode: "team",
    });
  // Chief, the primary bot, sits above the roster; three more bots fill it.
  const { id: gammaId } = await create("Gamma");
  const alpha = await create("Alpha");
  const beta = await create("Beta");
  await page.reload();

  const sidebar = page.locator("aside").first();
  const rows = sidebar.locator("[data-roster-bot-id]");
  const order = () =>
    rows.evaluateAll((items) => items.map((item) => item.getAttribute("data-roster-bot-id")));
  await expect.poll(order).toEqual([gammaId, alpha.id, beta.id]);

  let releaseStaleList!: () => void;
  let markStaleListReady!: () => void;
  let markStaleListDelivered!: () => void;
  const staleListReady = new Promise<void>((resolve) => {
    markStaleListReady = resolve;
  });
  const staleListDelivered = new Promise<void>((resolve) => {
    markStaleListDelivered = resolve;
  });
  const staleListGate = new Promise<void>((resolve) => {
    releaseStaleList = resolve;
  });
  let interceptedList = false;
  await page.route("**/rpc/spaces/list", async (route) => {
    if (interceptedList) {
      await route.continue();
      return;
    }
    interceptedList = true;
    const staleResponse = await route.fetch();
    markStaleListReady();
    await staleListGate;
    await route.fulfill({ response: staleResponse });
    markStaleListDelivered();
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await staleListReady;

  const reorderSaved = page.waitForResponse(
    (response) => response.url().includes("/rpc/bots/reorder") && response.ok(),
  );
  await sidebar
    .locator(`[data-roster-bot-id="${beta.id}"]`)
    .dragTo(sidebar.locator(`[data-roster-bot-id="${gammaId}"]`));
  await reorderSaved;
  releaseStaleList();
  await staleListDelivered;
  await expect.poll(order).toEqual([beta.id, gammaId, alpha.id]);
  await page.reload();
  await expect.poll(order).toEqual([beta.id, gammaId, alpha.id]);

  const betaRow = sidebar.locator(`[data-roster-bot-id="${beta.id}"]`);
  await betaRow.focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(order).toEqual([gammaId, beta.id, alpha.id]);
  await page.reload();
  await expect.poll(order).toEqual([gammaId, beta.id, alpha.id]);

  let releaseRejectedReorder!: () => void;
  let markRejectedReorderStarted!: () => void;
  const rejectedReorderStarted = new Promise<void>((resolve) => {
    markRejectedReorderStarted = resolve;
  });
  const rejectReorder = new Promise<void>((resolve) => {
    releaseRejectedReorder = resolve;
  });
  await page.route(
    "**/rpc/bots/reorder",
    async (route) => {
      markRejectedReorderStarted();
      await rejectReorder;
      await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
    },
    { times: 1 },
  );
  await sidebar
    .locator(`[data-roster-bot-id="${alpha.id}"]`)
    .dragTo(sidebar.locator(`[data-roster-bot-id="${gammaId}"]`));
  await rejectedReorderStarted;

  const queuedReorderSaved = page.waitForResponse(
    (response) => response.url().includes("/rpc/bots/reorder") && response.ok(),
  );
  await sidebar
    .locator(`[data-roster-bot-id="${beta.id}"]`)
    .dragTo(sidebar.locator(`[data-roster-bot-id="${alpha.id}"]`));
  releaseRejectedReorder();
  await queuedReorderSaved;
  await expect.poll(order).toEqual([beta.id, alpha.id, gammaId]);
  await page.reload();
  await expect.poll(order).toEqual([beta.id, alpha.id, gammaId]);
});

test("chat composer controls are vertically centered", async ({ page }) => {
  const stamp = Date.now();
  await signup(page, `composer-layout-${stamp}@tangow.test`, "password12", "Composer Layout");
  await completeOnboarding(page);

  // Send only mounts once there is a draft to send.
  await page.getByRole("combobox", { name: "Message Chief" }).fill("hi");

  const centers = await page.getByTestId("composer-bar").evaluate((composer) =>
    ["Attach file", "Message Chief", "Dictate", "Send"].map((label) => {
      const element = composer.querySelector<HTMLElement>(`[aria-label="${label}"]`);
      if (!element) throw new Error(`Missing composer control: ${label}`);
      const box = element.getBoundingClientRect();
      return box.top + box.height / 2;
    }),
  );

  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
});

test("group chats share every context-menu action", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `group-organize-${stamp}@tangow.test`, "password12", "Group Menu");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);

  const chiefId = activeBotId(page);
  const partner = await rpc<{ id: string }>(page, "bots/create", {
    name: "Partner",
    title: "",
    description: "",
    instructions: "",
    notifyOnFinish: true,
    computerMode: "team",
  });
  await rpc(page, "groups/create", {
    name: "Group menu",
    botIds: [chiefId, partner.id],
  });
  await page.reload();

  const sidebar = page.locator("aside").first();
  const group = sidebar.getByRole("button", { name: /^Group menu/ });
  await group.click({ button: "right" });
  for (const action of [
    "Pin",
    "Silence notifications",
    "Move to",
    "Mark as Unread",
    "Edit Profile",
    "Duplicate",
    "Clear conversation",
    "Archive",
    "Delete",
  ]) {
    await expect(page.getByRole("menuitem", { name: action, exact: true })).toBeVisible();
  }
  await captureScreenshot(page, testInfo, "group-context-menu-desktop");

  await page.getByRole("menuitem", { name: "Mark as Unread", exact: true }).click();
  await group.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Mark as Read", exact: true }).click();

  await group.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
  await expect(sidebar.locator('[data-sidebar-group="pinned"]')).toContainText("Group menu");

  await group.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Unpin", exact: true }).click();
  await group.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to", exact: true }).hover();
  await page
    .getByRole("menu", { name: "Move to", exact: true })
    .getByRole("menuitem", { name: "New section", exact: true })
    .click();
  const sectionDialog = page.getByRole("dialog", { name: "New section" });
  await sectionDialog.getByLabel("Name").fill("Teams");
  await sectionDialog.getByRole("button", { name: "Create" }).click();
  await expect(sidebar.locator('[data-sidebar-group^="section:"]')).toContainText("Group menu");

  await group.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Clear conversation", exact: true }).click();
  await expect(
    page.getByRole("alertdialog", { name: "Clear Group menu’s conversation?" }),
  ).toBeVisible();
  await captureScreenshot(page, testInfo, "group-clear-conversation-confirmation");
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(
    page.getByRole("alertdialog", { name: "Clear Group menu’s conversation?" }),
  ).toHaveCount(0);

  await group.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
  const copy = sidebar.getByRole("button", { name: /^Group menu copy/ });
  await expect(copy).toBeVisible();

  await copy.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("alertdialog", { name: "Delete Group menu copy?" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();

  await copy.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await expect(sidebar.getByRole("button", { name: /^Group menu copy/ })).toHaveCount(0);
  await expect(sidebar.getByText("Archived", { exact: true })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Back" }).click();
  await group.click({ button: "right" });
  await captureScreenshot(page, testInfo, "group-context-menu-mobile");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 800 });

  await group.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit Profile", exact: true }).click();
  await expect(page.getByTestId("side-panel")).toHaveAttribute("data-panel", "group-settings");
});

test("silencing a group dims its name until notifications resume", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `group-mute-${stamp}@tangow.test`, "password12", "Group Mute");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  const chiefId = activeBotId(page);
  const partnerId = await createNamedBot(page, "Partner");
  await rpc(page, "groups/create", { name: "Quiet crew", botIds: [chiefId, partnerId] });
  await page.reload();

  const sidebar = page.locator("aside").first();
  const group = sidebar.getByRole("button", { name: /^Quiet crew/ });
  const name = group.getByText("Quiet crew", { exact: true });
  await expect(name).toHaveClass(/text-foreground/);

  await group.click({ button: "right" });
  const silenceItem = page.getByRole("menuitem", { name: "Silence notifications", exact: true });
  await expect(silenceItem).toBeVisible();
  await captureScreenshot(page, testInfo, "group-mute-menu");
  await silenceItem.click();
  await expect(name).toHaveClass(/text-foreground-subtle/);
  await captureScreenshot(page, testInfo, "group-muted-desktop");
  // On a phone the list is its own screen, behind the open chat.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Back" }).click();
  await expect(name).toHaveClass(/text-foreground-subtle/);
  await captureScreenshot(page, testInfo, "group-muted-390");
  await page.setViewportSize({ width: 1280, height: 800 });

  await group.click({ button: "right" });
  const resumeItem = page.getByRole("menuitem", { name: "Resume notifications", exact: true });
  await expect(resumeItem).toBeVisible();
  await captureScreenshot(page, testInfo, "group-resume-menu");
  await resumeItem.click();
  await expect(name).toHaveClass(/text-foreground/);
  await expect(name).not.toHaveClass(/text-foreground-subtle/);
});
