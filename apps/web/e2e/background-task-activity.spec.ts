import type { BotActivityItem } from "@tangow/contracts";
import { activeBotId, captureBothThemes, completeOnboarding, openBotTab, signup } from "./helpers";
import { expect, test } from "./test";

const phone = { width: 390, height: 844 };

const REPORT = [
  "## Lisbon hotels",
  "",
  "I compared **six hotels** near the old town for 12 to 15 June.",
  "",
  "### Shortlist",
  "",
  "- **Casa do Largo** is the quietest, with a courtyard.",
  "- **Hotel Alfama** is the cheapest and the closest to the tram.",
  "- [Booking terms](https://example.com/terms) apply to all three.",
  "",
  "| Hotel | Night | Rating |",
  "| --- | --- | --- |",
  "| Casa do Largo | 142 EUR | 9.1 |",
  "| Hotel Alfama | 98 EUR | 8.4 |",
  "| Rua Nova | 120 EUR | 8.8 |",
  "",
  "### Next step",
  "",
  "Pick one and I will check cancellation rules before you book.",
].join("\n");

test("the Activity tab lists a running background task and stops it", async ({
  page,
}, testInfo) => {
  const desktop = page.viewportSize()!;
  await signup(page, `background-task-${Date.now()}@tangow.test`, "password12", "Background Task");
  await completeOnboarding(page);
  const botId = activeBotId(page);

  // The scripted runtime ends a helper at once, so no real task stays active long enough to stop.
  // The list is answered with a running task until Stop is pressed, then with it cancelled;
  // the stop call itself reaches the real server.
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

  // The report a finished task left: headings, bold, a list and a table, as a helper writes it.
  await page.route(/\/rpc\/runs\/recap/, (route) =>
    route.fulfill({ json: { json: { text: REPORT, messageId: null } } }),
  );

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

  // A stop that cannot reach the server says so in the task's own row, which stays stoppable.
  await page.route(/\/rpc\/runs\/stop/, (route) => route.abort(), { times: 1 });
  await row.getByRole("button", { name: "Stop" }).click();
  await expect(row).toContainText("Failed to stop");
  await expect(row.getByRole("button", { name: "Stop" })).toBeEnabled();
  await page.mouse.move(0, 0);
  await captureBothThemes(page, testInfo, "background-task-stop-failed");
  await page.setViewportSize(phone);
  await captureBothThemes(page, testInfo, "background-task-stop-failed-phone");
  await page.setViewportSize(desktop);

  const stopCall = page.waitForResponse(
    (response) => response.url().includes("/rpc/runs/stop") && response.ok(),
  );
  stopped = true;
  await row.getByRole("button", { name: "Stop" }).click();
  await stopCall;

  await expect(botPage.getByRole("heading", { name: "In progress" })).toHaveCount(0);
  // Ended, the task is a line that opens its whole report in a dialog.
  await expect(row).toHaveCount(0);
  const ended = botPage.getByTestId("activity-run");
  await expect(ended).toContainText("Lisbon hotels");
  await expect(ended).toContainText("Cancelled");
  await expect(ended).toHaveAttribute("aria-haspopup", "dialog");
  await ended.click();
  const report = page.getByRole("dialog", { name: "Lisbon hotels" });
  await expect(report.getByRole("heading", { name: "Shortlist" })).toBeVisible();
  await expect(report.getByRole("cell", { name: "142 EUR" })).toBeVisible();
  // A background task has no chat to open.
  await expect(report.getByRole("button", { name: "Open in chat" })).toHaveCount(0);
  await captureBothThemes(page, testInfo, "background-task-report");
  await page.setViewportSize(phone);
  await expect(report).toBeVisible();
  await captureBothThemes(page, testInfo, "background-task-report-phone");
  await page.keyboard.press("Escape");
  await expect(report).toHaveCount(0);
});
