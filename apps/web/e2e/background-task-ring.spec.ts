import type { BotActivityItem } from "@tangow/contracts";
import { activeBotId, captureBothThemes, completeOnboarding, signup } from "./helpers";
import { expect, test } from "./test";

const phone = { width: 390, height: 844 };

test("a running background task shows as a ring in the header and a line under its message", async ({
  page,
}, testInfo) => {
  const desktop = page.viewportSize()!;
  await signup(page, `background-ring-${Date.now()}@tangow.test`, "password12", "Ring");
  await completeOnboarding(page);
  const botId = activeBotId(page);

  // The scripted runtime ends a helper at once, so no real task stays running while the page is
  // looked at. threads.get, the bootstrap thread and the activity list are answered with the tasks
  // below, on top of the real answer.
  let labels: string[] = [];
  let parentRunId = "";
  const at = new Date().toISOString();
  const withTasks = (thread: { entries: { type: string; runId?: string; payload: unknown }[] }) => {
    const launch = thread.entries
      .filter(
        (entry) =>
          entry.type === "assistant.text" &&
          JSON.stringify(entry.payload).includes("I've started that"),
      )
      .at(-1);
    parentRunId = launch?.runId ?? parentRunId;
    return {
      ...thread,
      backgroundTasks: labels.map((label, index) => ({
        runId: `00000000-0000-4000-8000-00000000000${index + 1}`,
        label,
        createdAt: at,
        parentRunId,
      })),
    };
  };
  await page.route(/\/rpc\/threads\/get$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, json: withTasks(body.json) } });
  });
  // A reload opens the thread from the bootstrap answer, not from threads.get.
  await page.route(/\/rpc\/bootstrap$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const thread = body.json.thread && withTasks(body.json.thread);
    await route.fulfill({ response, json: { ...body, json: { ...body.json, thread } } });
  });
  await page.route(/\/rpc\/bots\/activity/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const running = labels.map(
      (label, index): BotActivityItem => ({
        kind: "routine_run",
        run: {
          runId: `00000000-0000-4000-8000-00000000000${index + 1}`,
          botId,
          botName: "Chief",
          groupId: null,
          groupName: null,
          threadId: "00000000-0000-4000-8000-000000000009",
          status: "running",
          trigger: "helper",
          notificationsEnabled: false,
          promptSnippet: label,
          helperName: label,
          createdAt: at,
          updatedAt: at,
          routineId: null,
          routineName: null,
          sourceMessageId: null,
          startedAt: null,
          completedAt: null,
          failureKind: null,
        },
      }),
    );
    await route.fulfill({
      response,
      json: { ...body, json: { ...body.json, items: [...running, ...body.json.items] } },
    });
  });

  const composer = page.getByPlaceholder(/Message/);
  const transcript = page.getByTestId("transcript");
  const trigger = page.getByTestId("bot-settings-trigger");
  const ring = trigger.locator('[data-slot="background-task-ring"]');
  await composer.fill("research Lisbon hotels in the background");
  await page.keyboard.press("Enter");
  await expect(transcript.getByText("I've started that, I'll come back with it.")).toBeVisible({
    timeout: 30_000,
  });
  await expect(transcript.getByText(/the helper reported back/)).toBeVisible({ timeout: 30_000 });
  await expect(ring).toHaveCount(0);

  labels = ["Lisbon hotels"];
  await page.reload();
  await expect(ring).toHaveText("1");
  await expect(trigger).toHaveAccessibleName("Chief, 1 task running");
  const launchBubble = transcript
    .getByTestId("message-bot-bubble")
    .filter({ hasText: "I've started that" });
  const line = launchBubble.getByRole("link", { name: "Lisbon hotels · Running" });
  await expect(line).toBeVisible();
  // The other bot messages, and the reply that came after, carry no line.
  await expect(transcript.getByRole("link", { name: /· Running/ })).toHaveCount(1);
  await captureBothThemes(page, testInfo, "background-task-ring");
  await page.setViewportSize(phone);
  await expect(ring).toBeVisible();
  await captureBothThemes(page, testInfo, "background-task-ring-phone");
  await page.setViewportSize(desktop);

  // The ring and the line both open the bot's Activity, where the task is in progress.
  const botPage = page.getByTestId("side-panel").getByTestId("bot-page");
  for (const opener of [line, trigger]) {
    await opener.click();
    await expect(botPage.getByRole("tab", { name: "Activity", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(botPage.getByRole("heading", { name: "In progress" })).toBeVisible();
    await expect(botPage.getByTestId("activity-helper")).toContainText("Lisbon hotels");
    await page.getByTestId("open-settings-panel").click();
    await expect(page.getByTestId("side-panel")).not.toHaveAttribute("data-panel", "bot");
  }

  // When the last task ends, the thread is read again and the ring and the lines go.
  labels = [];
  await composer.fill("hello again");
  await page.keyboard.press("Enter");
  await expect(ring).toHaveCount(0);
  await expect(transcript.getByRole("link", { name: /· Running/ })).toHaveCount(0);
});
