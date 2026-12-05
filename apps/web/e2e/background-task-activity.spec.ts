import type { BotActivityItem } from "@tangow/contracts";
import { activeBotId, captureBothThemes, completeOnboarding, openBotTab, signup } from "./helpers";
import { expect, test } from "./test";

const phone = { width: 390, height: 844 };

test("the Activity tab lists a running background task and stops it", async ({
  page,
}, testInfo) => {
  const desktop = page.viewportSize()!;
  await signup(page, `background-task-${Date.now()}@tangow.test`, "password12", "Background Task");
  await completeOnboarding(page);
  const botId = activeBotId(page);

  // The scripted runtime ends a helper at once, so no real task stays active long enough to stop.
  // The list is answered with a running task until Stop is pressed, then with it cancelled;
  // the stop call itself reaches the real server. Disabling HTTP caching is acceptable here:
  // this test exercises how the row reacts to a stop, not caching.
  let stopped = false;
  const at = new Date().toISOString();
  const task: BotActivityItem = {
    kind: "routine_run",
    run: {
      runId: "00000000-0000-4000-8000-000000000001",
      botId,
      botName: "Chief",
      groupId: null,
      groupName: null,
      threadId: "00000000-0000-4000-8000-000000000002",
      status: "running",
      trigger: "helper",
      notificationsEnabled: false,
      promptSnippet: "Compare hotels in Lisbon",
      helperName: "Lisbon hotels",
      createdAt: at,
      updatedAt: at,
      routineId: null,
      routineName: null,
      sourceMessageId: null,
      startedAt: null,
      completedAt: null,
      failureKind: null,
    },
  };
  await page.route(/\/rpc\/bots\/activity/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const run = { ...task.run, status: stopped ? "cancelled" : "running" };
    await route.fulfill({
      response,
      json: { ...body, json: { ...body.json, items: [{ ...task, run }, ...body.json.items] } },
    });
  });

  const botPage = await openBotTab(page, "Activity");
  await expect(botPage.getByRole("heading", { name: "In progress" })).toBeVisible();
  const row = botPage.getByTestId("activity-helper");
  await expect(row).toContainText("Lisbon hotels");
  await expect(row).toContainText("Since");
  await expect(row.getByRole("button")).toHaveCount(1);
  await page.mouse.move(0, 0);
  await captureBothThemes(page, testInfo, "background-task-activity");
  await page.setViewportSize(phone);
  await expect(row.getByRole("button", { name: "Stop" })).toBeVisible();
  await captureBothThemes(page, testInfo, "background-task-activity-phone");
  await page.setViewportSize(desktop);

  const stopCall = page.waitForResponse(
    (response) => response.url().includes("/rpc/runs/stop") && response.ok(),
  );
  stopped = true;
  await row.getByRole("button", { name: "Stop" }).click();
  await stopCall;

  await expect(botPage.getByRole("heading", { name: "In progress" })).toHaveCount(0);
  // Ended, the task is an ordinary line that opens its report.
  await expect(row).toHaveCount(0);
  const ended = botPage.getByTestId("activity-run");
  await expect(ended).toContainText("Lisbon hotels");
  await expect(ended).toContainText("Cancelled");
  await expect(ended).toHaveAttribute("aria-expanded", "false");
});
