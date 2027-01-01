import {
  activeBotId,
  captureBothThemes,
  completeOnboarding,
  createNamedBot,
  rpc,
  signup,
} from "./helpers";
import type { Page } from "./test";
import { expect, test } from "./test";

async function askAndWait(page: Page, botId: string, text: string) {
  await page.getByPlaceholder(/Message/).fill(text);
  await page.keyboard.press("Enter");
  await expect.poll(() => runStatus(page, botId), { timeout: 60_000 }).toBe("waiting_input");
}

async function runStatus(page: Page, botId: string) {
  return (await rpc<{ run?: { status: string } | null }>(page, "threads/get", { botId })).run
    ?.status;
}

test("answers a card in Your turn and opens a conversation beside it", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signup(page, `your-turn-${Date.now()}@tangow.test`, "password12", "Your Turn");
  await completeOnboarding(page);
  const tab = page.getByTestId("rail-tab-your-turn");
  const dot = tab.getByTestId("rail-dot");
  await expect(dot).toHaveCount(0);
  // Nothing waits: the empty queue sits in the middle of the page, not at its top.
  await tab.click();
  await expect(page.getByTestId("your-turn")).toContainText("Nothing on your plate.");
  await captureBothThemes(page, testInfo, "your-turn-nothing-1440");
  await page.getByTestId("rail-tab-home").click();

  const scoutId = await createNamedBot(page, "Scout");
  await askAndWait(page, scoutId, "which city should I use?");
  const pickerId = await createNamedBot(page, "Picker");
  await askAndWait(page, pickerId, "pick from these cities with tappable choices");

  await expect(dot).toBeVisible({ timeout: 15_000 });
  await tab.click();
  const feed = page.getByTestId("your-turn");
  const items = feed.getByTestId("your-turn-item");
  await expect(items).toHaveCount(2);
  // A queue: the bot that has waited longest leads.
  await expect(items.first()).toContainText("Scout");
  await captureBothThemes(page, testInfo, "your-turn-1440");

  // The conversation opens beside the queue, on the card.
  const conversation = page.getByTestId("conversation-column");
  const picker = items.filter({ hasText: "Picker" });
  await picker.getByTestId("your-turn-open").click();
  await expect(page).toHaveURL(new RegExp(`/app/${pickerId}`));
  await expect(feed).toBeVisible();
  const close = page.getByTestId("close-beside-thread");
  await expect(close).toBeVisible();
  await expect(conversation.getByRole("button", { name: "Berlin" })).toBeVisible();

  // Answered where it is listed: the card folds away, its run goes on, and the card in the
  // conversation beside settles too.
  await picker.getByRole("button", { name: "Seoul" }).click();
  await expect(items).toHaveCount(1, { timeout: 15_000 });
  await expect(dot).toBeVisible();
  await expect(conversation.getByRole("button", { name: "Berlin" })).toHaveCount(0, {
    timeout: 15_000,
  });
  await expect.poll(() => runStatus(page, pickerId), { timeout: 60_000 }).not.toBe("waiting_input");

  await items.first().getByTestId("your-turn-open").click();
  await expect(page).toHaveURL(new RegExp(`/app/${scoutId}`));
  await expect(conversation.getByPlaceholder("Type your answer")).toBeVisible();
  await captureBothThemes(page, testInfo, "your-turn-beside-1440");

  // Answered in the conversation, the card leaves the queue too.
  const answerBox = page.getByTestId("conversation-column").getByPlaceholder("Type your answer");
  await answerBox.fill("Lisbon");
  await answerBox.press("Enter");
  await expect(items).toHaveCount(0, { timeout: 15_000 });
  await expect(feed).toContainText("Nothing on your plate.");
  await expect(dot).toHaveCount(0);
  await captureBothThemes(page, testInfo, "your-turn-empty-1440");

  await close.click();
  await expect(close).toHaveCount(0);
  await expect(feed).toBeVisible();

  // Any other chat leaves Your turn, and Back returns to it.
  await page.getByTestId("sidebar-pinned-bot").click();
  await expect(feed).toHaveCount(0);
  await page.goBack();
  await expect(feed).toBeVisible();
});

test("at phone width Your turn opens from the list and leaves for the conversation", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signup(page, `your-turn-phone-${Date.now()}@tangow.test`, "password12", "Your Turn");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.getByTestId("rail-tab-your-turn").click();
  await expect(page.getByTestId("your-turn")).toContainText("Nothing on your plate.");
  await captureBothThemes(page, testInfo, "your-turn-nothing-390");

  const scoutId = await createNamedBot(page, "Scout");
  await askAndWait(page, scoutId, "which city should I use?");

  await page.goto("/app");
  const tab = page.getByTestId("rail-tab-your-turn");
  await expect(tab.getByTestId("rail-dot")).toBeVisible();
  await tab.click();
  const feed = page.getByTestId("your-turn");
  await expect(feed.getByTestId("your-turn-item")).toHaveCount(1);
  // The rail stays at the foot of the queue, so the queue needs no Back of its own.
  await expect(page.getByTestId("rail-tab-home")).toBeVisible();
  await expect(feed.getByRole("button", { name: "Back" })).toHaveCount(0);
  await captureBothThemes(page, testInfo, "your-turn-390");

  await feed.getByTestId("your-turn-open").click();
  await expect(page).toHaveURL(new RegExp(`/app/${scoutId}`));
  await expect(feed).toHaveCount(0);
});

type Json = Record<string, unknown>;

/** Lists `waiting()` in the first space, on top of what the server answers. */
async function listWaiting(page: Page, waiting: () => Json) {
  for (const procedure of ["spaces/list", "bootstrap"]) {
    await page.route(`**/rpc/${procedure}`, async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { json: Json & { spaces?: Json[] } };
      const [first, ...others] = body.json.spaces ?? [];
      if (first) body.json.spaces = [{ ...first, ...waiting() }, ...others];
      await route.fulfill({ response, json: body });
    });
  }
}

/**
 * The served app has no mail connector, so the waiting mail is listed here and Send is answered
 * here: the queue shows what the server would, and the test sees what Send asked for.
 */
async function waitingMail(page: Page, botId: string) {
  const sent: Json[] = [];
  const item = {
    botId,
    botName: "Scout",
    avatarCharacter: null,
    groupId: null,
    groupName: null,
    runId: "mail-run",
    entryId: "mail-card",
    createdAt: new Date().toISOString(),
    card: {
      kind: "ask",
      approvalEffectId: "mail-effect",
      text: "Send this email?",
      status: "pending",
      actions: [
        { id: "allow", label: "Send" },
        { id: "deny", label: "Discard" },
      ],
      draft: {
        app: { name: "Mail", account: "ana@example.com" },
        recipients: [{ role: "to", address: "bo@example.com" }],
        subject: "Thursday instead of Wednesday",
        body: "Hi Bo,\n\nWednesday won't work for me after all. Could we do Thursday instead?\n\nAna",
      },
    },
  };
  await listWaiting(page, () => (sent.length === 0 ? { pending: [item] } : {}));
  await page.route(/\/rpc\/threads\/answer(?:\?|$)/, async (route) => {
    sent.push((route.request().postDataJSON() as { json: Json }).json);
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ json: {} }) });
  });
  return sent;
}

for (const width of [1440, 390]) {
  test(`a mail draft is read and sent where Your turn lists it (${width})`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: width > 1000 ? 900 : 844 });
    await signup(page, `your-turn-mail-${width}-${Date.now()}@tangow.test`, "password12", "Ana");
    await completeOnboarding(page);
    const sent = await waitingMail(page, activeBotId(page));
    // At phone width the rail sits at the foot of the list, which the conversation covers.
    await page.goto(width > 1000 ? page.url() : "/app");
    const tab = page.getByTestId("rail-tab-your-turn");
    await expect(tab).toHaveAccessibleName(/1 waiting/);
    await tab.click();
    const item = page.getByTestId("your-turn").getByTestId("your-turn-item");
    await expect(item).toHaveCount(1);
    // The whole mail, not a line that opens its conversation.
    await expect(item).toContainText("bo@example.com");
    await expect(item).toContainText("Could we do Thursday instead?");
    await captureBothThemes(page, testInfo, `your-turn-mail-${width}`);

    const here = page.url();
    await item.getByRole("button", { name: "Send" }).click();
    await expect.poll(() => sent.at(0)).toMatchObject({ messageId: "mail-card", answer: "allow" });
    await expect(page).toHaveURL(here);
    await expect(item).toHaveCount(0, { timeout: 15_000 });
  });
}

for (const width of [1440, 390]) {
  test(`a question is answered where Your turn lists it (${width})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width > 1000 ? 900 : 844 });
    await signup(page, `your-turn-reply-${width}-${Date.now()}@tangow.test`, "password12", "Ana");
    await completeOnboarding(page);
    const from = {
      botId: activeBotId(page),
      avatarCharacter: null,
      groupId: null,
      groupName: null,
    };
    const questions = [
      {
        ...from,
        botName: "Scout",
        runId: "posters-run",
        entryId: "posters",
        createdAt: new Date(Date.now() - 60_000).toISOString(),
        request: {
          context: "The printer delivers the posters on Friday morning.",
          question: "Where should they go?",
        },
      },
      {
        ...from,
        botName: "Picker",
        runId: "museum-run",
        entryId: "museum",
        createdAt: new Date().toISOString(),
        request: {
          question: "When do you want to visit the museum?",
          options: ["Tuesday at 10", "Thursday at 2"],
        },
      },
    ];
    const sent: Json[] = [];
    await listWaiting(page, () => ({
      replyRequests: questions.filter(
        ({ entryId }) => !sent.some(({ replyRequestId }) => replyRequestId === entryId),
      ),
    }));
    await page.route(/\/rpc\/threads\/send(?:\?|$)/, async (route) => {
      sent.push((route.request().postDataJSON() as { json: Json }).json);
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ json: {} }) });
    });
    await page.goto(width > 1000 ? page.url() : "/app");
    await page.getByTestId("rail-tab-your-turn").click();
    const items = page.getByTestId("your-turn").getByTestId("your-turn-item");
    await expect(items).toHaveCount(2);
    await captureBothThemes(page, testInfo, `your-turn-questions-${width}`);

    const museum = items.filter({ hasText: "Picker" });
    await museum.getByRole("button", { name: "Thursday at 2" }).click();
    await expect(museum.getByRole("textbox")).toHaveValue("Thursday at 2");
    await museum.getByRole("button", { name: "Send" }).click();
    await expect
      .poll(() => sent)
      .toEqual([expect.objectContaining({ replyRequestId: "museum", text: "Thursday at 2" })]);
    await expect(items).toHaveCount(1, { timeout: 15_000 });
  });
}
