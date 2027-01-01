import {
  captureBothThemes,
  captureScreenshot,
  completeOnboarding,
  createNamedBot,
  openNewGroup,
  rpc,
  signup,
} from "./helpers";
import type { Page } from "./test";
import { expect, test } from "./test";
import { at, showThread } from "./thread-log";

async function createBot(page: Page, name: string) {
  return createNamedBot(page, name);
}

test("create group from + and see two bots in one transcript", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `group-${stamp}@tangow.test`, "password12", "Group E2E");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);

  const researcherId = await createBot(page, "Researcher");
  const writerId = await createBot(page, "Research Writer");

  await openNewGroup(page);
  await page.locator("label:has-text('Name') input").fill("Draft team");
  const panel = page.getByTestId("side-panel");
  await panel.getByRole("button", { name: "Researcher" }).click();
  await panel.getByRole("button", { name: "Research Writer" }).click();
  await captureScreenshot(page, testInfo, "group-creation");
  await page.route("**/rpc/groups/create", async (route) => route.abort("failed"));
  await page.getByRole("button", { name: "Create channel", exact: true }).click();
  await expect(panel.getByRole("alert")).toHaveText("Could not create channel");
  await captureBothThemes(page, testInfo, "plain-error");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel.getByRole("alert")).toBeInViewport();
  await captureBothThemes(page, testInfo, "plain-error-phone");
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByRole("button", { name: "Create channel", exact: true })).toBeEnabled();
  await page.unroute("**/rpc/groups/create");
  await page.getByRole("button", { name: "Create channel", exact: true }).click();
  await page.waitForURL(/\/app\/g\/[^/]+$/);
  const groupUrl = page.url();
  const draftGroupId = new URL(groupUrl).pathname.split("/").at(-1)!;
  const reviewGroup = await rpc<{ id: string }>(page, "groups/create", {
    name: "Review team",
    botIds: [researcherId, writerId],
  });
  await rpc(page, "voice/connect", {
    provider: "scripted",
    apiKey: "fake-group-voice-key",
  });
  await page.reload();
  await expect(page).toHaveURL(groupUrl);
  await expect(page.getByRole("combobox", { name: "Message Draft team" })).toBeVisible();

  // The shared author heading can be above the rows shown on the first frame.
  const snapshot = await rpc<{ members: Array<{ botId: string }> }>(page, "threads/get", {
    groupId: draftGroupId,
  });
  const restore = await showThread(
    page,
    Array.from({ length: 48 }, (_, index) => ({
      id: `update-${index}`,
      type: "bot.text" as const,
      ts: at(1),
      botId: index === 47 ? writerId : researcherId,
      payload: { blocks: [{ kind: "text", text: `Progress update ${index}` }] },
    })),
    {
      members: snapshot.members.map((member) => ({
        ...member,
        status: member.botId === researcherId ? "running" : "idle",
      })),
    },
  );
  const groupAvatar = page.getByTestId("bot-settings-trigger").getByRole("img", {
    name: /Researcher.*Research Writer|Research Writer.*Researcher/,
  });
  await expect(groupAvatar.locator('[data-working="true"]')).toHaveCount(1);
  const history = page.getByTestId("transcript");
  await expect(history.getByText("Progress update 47")).toBeInViewport();
  await expect(history.getByText("Progress update 0", { exact: true })).toBeAttached();
  await expect(history.locator('[data-slot="message-row-author"]')).toHaveText([
    "Researcher",
    "Research Writer",
  ]);
  await expect(history.getByText("Progress update 47")).toBeInViewport();
  await captureScreenshot(page, testInfo, "group-avatar-active");
  await restore();
  await page.reload();

  await page.getByTestId("bot-settings-trigger").click();
  const desktopSettings = page.getByTestId("side-panel");
  const groupName = desktopSettings.locator("label:has-text('Name') input");
  await groupName.fill("Unsaved Draft team name");
  const sidebar = page.locator("aside").first();
  await sidebar.getByRole("button", { name: /^Review team/ }).click();
  await expect(groupName).toHaveValue("Review team");
  await sidebar.getByRole("button", { name: /^Draft team/ }).click();
  await expect(groupName).toHaveValue("Draft team");
  await page.route("**/rpc/groups/update", async (route) => route.abort("failed"));
  await desktopSettings.getByRole("button", { name: "Save", exact: true }).click();
  await expect(desktopSettings.getByRole("alert")).toHaveText("Could not save channel");
  await expect(desktopSettings.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await page.unroute("**/rpc/groups/update");
  await desktopSettings.getByRole("button", { name: "Save", exact: true }).click();

  await page
    .getByRole("combobox", { name: "Message Draft team" })
    .fill("@Researcher unfinished draft");
  await sidebar.getByRole("button", { name: /^Review team/ }).click();
  await expect(page.getByRole("combobox", { name: "Message Review team" })).toHaveValue("");
  await sidebar.getByRole("button", { name: /^Draft team/ }).click();
  await expect(page.getByRole("combobox", { name: "Message Draft team" })).toHaveValue("");

  const composer = page.getByRole("combobox", { name: "Message Draft team" });
  await composer.fill("@Res");
  await captureScreenshot(page, testInfo, "group-mention-picker");
  await page.getByRole("option", { name: "@Research Writer", exact: true }).click();
  const tokens = page.getByTestId("composer-bar").locator('[data-slot="entity-mention-field"]');
  await expect(tokens.filter({ hasText: "Research Writer" })).toBeVisible();
  await page.keyboard.insertText("turn the sources into a draft. @Res");
  await page.getByRole("option", { name: "@Researcher", exact: true }).click();
  await expect(tokens.filter({ hasText: /^@Researcher$/ })).toBeVisible();
  await page.keyboard.insertText("gather sources.");
  await expect(composer).toHaveValue(
    "@Research Writer turn the sources into a draft. @Researcher gather sources.",
  );
  await composer.press("Enter");

  await expect(page.getByTestId("transcript")).toContainText(/handled|on it|gather/i, {
    timeout: 60_000,
  });
  const transcript = page.getByTestId("transcript");
  await expect(transcript.getByText("Researcher", { exact: true }).first()).toBeVisible();
  await expect(transcript.getByText("Research Writer", { exact: true }).first()).toBeVisible();
  // Messages name Researcher inline too; its own row is the one under its name.
  const researcherRow = transcript
    .locator("[data-message-id]")
    .filter({ has: page.locator('[data-slot="message-row-author"]', { hasText: /^Researcher$/ }) })
    .first();
  const researcherSpeak = researcherRow.getByRole("button", { name: "Speak this reply" });
  // The hover pill only takes pointer events while its row is hovered.
  await expect
    .poll(async () => {
      await researcherRow.hover();
      return researcherSpeak.evaluate((element) => getComputedStyle(element).pointerEvents);
    })
    .toBe("auto");
  const [speechRequest] = await Promise.all([
    page.waitForRequest(
      (request) => request.url().includes("/api/voice/speak") && request.method() === "POST",
    ),
    researcherSpeak.click(),
  ]);
  expect(speechRequest.postDataJSON()).toMatchObject({ botId: researcherId });
  await captureScreenshot(page, testInfo, "group-transcript");

  await composer.fill("@Res");
  await page.getByRole("option", { name: "@Research Writer", exact: true }).click();
  await expect(tokens.filter({ hasText: "Research Writer" })).toBeVisible();
  await page.keyboard.insertText("ask me which city to use");
  await composer.press("Enter");
  // threads/get can observe waiting_input before the shell realtime feed paints the ask card.
  await expect
    .poll(
      async () => {
        const snapshot = await rpc<{ run?: { status: string } | null }>(page, "threads/get", {
          groupId: draftGroupId,
        });
        return snapshot.run?.status ?? null;
      },
      { timeout: 60_000 },
    )
    .toBe("waiting_input");
  const cityAsk = page.locator("p").filter({ hasText: /^Which city should I use\?$/ });
  if ((await cityAsk.count()) === 0) {
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("combobox", { name: "Message Draft team" })).toBeVisible({
      timeout: 15_000,
    });
  }
  await expect(cityAsk).toBeVisible({ timeout: 15_000 });
  await page.getByRole("textbox", { name: "Answer", exact: true }).fill("Paris");
  await page.getByRole("textbox", { name: "Answer", exact: true }).press("Enter");
  const parisAnswer = page.getByRole("group", { name: "Your answer: Paris" });
  await expect(parisAnswer).toBeVisible({ timeout: 30_000 });

  // Only bot replies carry Reply; your own messages have no hover pill.
  const replyButton = researcherRow.getByRole("button", { name: "Reply", exact: true });
  await expect
    .poll(async () => {
      await researcherRow.hover();
      return replyButton.evaluate((element) => getComputedStyle(element).pointerEvents);
    })
    .toBe("auto");
  await replyButton.click();
  await expect(page.getByTestId("reply-chip")).toContainText(/Replying to/);
  await page.getByRole("button", { name: "Cancel reply" }).click();

  let releaseReviewSnapshot!: () => void;
  let sawReviewSnapshot!: () => void;
  const reviewSnapshotReleased = new Promise<void>((resolve) => {
    releaseReviewSnapshot = resolve;
  });
  const reviewSnapshotIntercepted = new Promise<void>((resolve) => {
    sawReviewSnapshot = resolve;
  });
  await page.route("**/rpc/threads/get", async (route) => {
    if (route.request().postData()?.includes(reviewGroup.id) !== true) {
      await route.continue();
      return;
    }
    sawReviewSnapshot();
    await reviewSnapshotReleased;
    await route.continue();
  });
  await sidebar.getByRole("button", { name: /^Review team/ }).click();
  await reviewSnapshotIntercepted;
  await expect(page).toHaveURL(new RegExp(`/app/g/${reviewGroup.id}$`));
  await expect(parisAnswer).toHaveCount(0);
  releaseReviewSnapshot();
  await expect(page.getByRole("combobox", { name: "Message Review team" })).toBeVisible();
  await page.unroute("**/rpc/threads/get");
  await sidebar.getByRole("button", { name: /^Draft team/ }).click();
  await expect(parisAnswer).toBeVisible();

  await composer.fill(
    "@Researcher write path notes/group-preview.md and attach it to the thread says # Group artifact",
  );
  await composer.press("Enter");
  const groupMarkdown = page.getByRole("button", { name: "Preview group-preview.md" });
  await expect(groupMarkdown).toBeVisible({ timeout: 30_000 });
  await groupMarkdown.click();
  const markdownDialog = page.getByRole("dialog", { name: "group-preview.md" });
  await expect(markdownDialog.getByRole("heading", { name: "Group artifact" })).toBeVisible();
  await markdownDialog.getByRole("button", { name: "Close preview" }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("link", { name: "Back" })).toBeVisible();
  expect((await transcript.boundingBox())?.width).toBeGreaterThan(350);
  await page.getByTestId("bot-settings-trigger").click();
  const settings = page.getByTestId("side-panel");
  await expect(settings).toHaveAttribute("data-panel", "group-settings");
  expect((await settings.boundingBox())?.width).toBeLessThanOrEqual(390);
  await captureScreenshot(page, testInfo, "group-settings-mobile");

  await rpc(page, "groups/remove", { groupId: reviewGroup.id });
  await page.goto(`/app/g/${reviewGroup.id}`);
  await page.waitForURL(/\/app\/(?!g\/)[^/]+$/);
  await expect(page.getByRole("combobox", { name: /Message/ })).toBeVisible();
});

test("archive a group from its panel, then restore it from the archived list", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `group-archive-${stamp}@tangow.test`, "password12", "Archive E2E");
  await completeOnboarding(page);
  const plannerId = await createBot(page, "Planner");
  const scoutId = await createBot(page, "Scout");
  const group = await rpc<{ id: string }>(page, "groups/create", {
    name: "Kitchen renovation",
    botIds: [plannerId, scoutId],
  });
  await page.goto(`/app/g/${group.id}`);

  await page.getByTestId("bot-settings-trigger").click();
  const panel = page.getByTestId("side-panel");
  await expect(panel.getByRole("button", { name: "Archive channel", exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "group-panel-archive");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "group-panel-archive-390");
  await page.setViewportSize({ width: 1280, height: 800 });

  await panel.getByRole("button", { name: "Archive channel", exact: true }).click();
  const sidebar = page.locator("aside").first();
  await expect(sidebar.getByRole("button", { name: /^Kitchen renovation/ })).toHaveCount(0);
  await sidebar.getByRole("button", { name: /^Archived/ }).click();
  await expect(sidebar.getByText("Kitchen renovation", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "group-archived-list");

  await sidebar.getByRole("button", { name: "Restore Kitchen renovation" }).click();
  await expect(sidebar.getByRole("button", { name: /^Kitchen renovation/ })).toBeVisible();
});
