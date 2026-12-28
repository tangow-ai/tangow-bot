import {
  captureScreenshot,
  completeOnboarding,
  createNamedBot,
  inviteToSpace,
  openBotTab,
  rpc,
  signup,
} from "./helpers";
import { expect, test } from "./test";

test("a member's run saves for a shared bot's team, and its owner reads and deletes it", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `team-memory-owner-${stamp}@tangow.test`, "password12", "Studio");
  await completeOnboarding(page);
  const { spaceId } = await rpc<{ spaceId: string }>(page, "me", undefined);
  const guestEmail = `team-memory-guest-${stamp}@tangow.test`;
  const inviteUrl = await inviteToSpace(page, spaceId, guestEmail);
  const botId = await createNamedBot(page, "Release notes");
  await rpc(page, "bots/share", { botId, visibility: "space", userIds: [] });
  await page
    .getByPlaceholder("Message Release notes")
    .fill("Remember to start drafts with a one-line summary.");
  await page.keyboard.press("Enter");
  await expect(
    page.getByTestId("message-bot-bubble").getByText("noted — i will keep that in memory."),
  ).toBeVisible();

  const guestContext = await browser.newContext({ baseURL });
  const guest = await guestContext.newPage();
  await signup(guest, guestEmail, "password12", "Grace Guest");
  await completeOnboarding(guest);
  await guest.goto(inviteUrl);
  await guest.getByRole("button", { name: "Join", exact: true }).click();
  await guest.waitForURL(/\/app/);
  await guest
    .locator("aside")
    .first()
    .getByRole("button", { name: /^Release notes/ })
    .click();
  await guest
    .getByPlaceholder("Message Release notes")
    .fill("Remember for the team that release notes go out on Thursdays");
  await guest.keyboard.press("Enter");
  // The reply in the thread, not its preview in the sidebar row.
  await expect(
    guest.getByTestId("message-bot-bubble").getByText("noted for the team."),
  ).toBeVisible();
  await expect(guest.getByText("Saved for the team", { exact: true })).toBeVisible();
  await guest.mouse.move(1, 1);
  await captureScreenshot(guest, testInfo, "team-memory-thread-line");
  await guest.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(guest, testInfo, "team-memory-thread-line-phone");
  await guestContext.close();

  // The owner finds the save under Team memory, beside their own memory of the bot, without access to the member’s conversation.
  await page.reload();
  const knowledge = (await openBotTab(page, "Knowledge")).getByTestId("bot-knowledge");
  const team = knowledge.getByTestId("bot-knowledge-team-memory");
  const teamRow = team.getByText("release notes go out on Thursdays");
  await expect(teamRow).toBeVisible();
  await expect(team.getByRole("button", { name: /^Open in chat/ })).toHaveCount(0);
  await expect(knowledge.getByTestId("bot-knowledge-memory")).toContainText("MEMORY.md");
  await knowledge.getByRole("button", { name: /start drafts with a one-line summary/ }).click();
  await expect(
    knowledge.getByTestId("bot-knowledge-memory").getByRole("button", { name: /^Open in chat/ }),
  ).toBeVisible();
  await captureScreenshot(page, testInfo, "team-memory-section");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await openBotTab(page, "Knowledge");
  await expect(teamRow).toBeVisible();
  await captureScreenshot(page, testInfo, "team-memory-section-phone");

  // Unsharing keeps what the team saved, on screen as in the prompt.
  await rpc(page, "bots/share", { botId, visibility: "private", userIds: [] });
  await page.reload();
  await openBotTab(page, "Knowledge");
  await expect(teamRow).toBeVisible();

  await team
    .getByRole("button", { name: "Delete release notes go out on Thursdays", exact: true })
    .click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(team).toHaveCount(0);

  // A private bot that never had team memory shows no section for it.
  await createNamedBot(page, "Drafts");
  const teamRead = page.waitForResponse(
    (response) =>
      response.url().includes("/rpc/memory/list") &&
      Boolean(response.request().postData()?.includes('"team"')),
  );
  await openBotTab(page, "Knowledge");
  await teamRead;
  await expect(knowledge.getByTestId("bot-knowledge-memory")).toBeVisible();
  await expect(team).toHaveCount(0);
});
