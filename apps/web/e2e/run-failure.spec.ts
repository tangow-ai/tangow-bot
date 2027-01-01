import {
  activeBotId,
  captureBothThemes,
  completeOnboarding,
  createNamedBot,
  rpc,
  signup,
} from "./helpers";
import type { Page, TestInfo } from "./test";
import { expect, test } from "./test";
import type { EntryDraft } from "./thread-log";
import { at, showThread } from "./thread-log";

const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };
const LIMIT = "You have hit your ChatGPT usage limit (go plan). Try again in ~43000 min.";
const LONG = `Server requested 3900000s retry delay (max: 60s). 429 ${JSON.stringify({
  type: "error",
  error: {
    type: "rate_limit_error",
    message: "This request would exceed your account's rate limit. Please try again later.",
  },
})}\n${Array.from({ length: 14 }, (_, line) => `    at step ${line} (provider.js:${212 + line}:17)`).join("\n")}`;

async function capture(page: Page, testInfo: TestInfo, name: string) {
  await captureBothThemes(page, testInfo, name);
  await page.setViewportSize(PHONE);
  await captureBothThemes(page, testInfo, `${name}-phone`);
  await page.setViewportSize(DESKTOP);
}

async function setDebugMode(page: Page, on: boolean) {
  await page.evaluate(
    (value) =>
      value
        ? localStorage.setItem("tangow.display-agent-steps", "1")
        : localStorage.removeItem("tangow.display-agent-steps"),
    on,
  );
}

const asked = (id: string, minute: number, text: string): EntryDraft => ({
  id,
  ts: at(minute),
  type: "user.message",
  payload: { blocks: [{ kind: "text", text }], source: "app" },
});

const replied = (botId: string, runId: string, minute: number, text: string): EntryDraft => ({
  id: `${runId}-reply`,
  ts: at(minute),
  type: "assistant.text",
  botId,
  runId,
  payload: { blocks: [{ kind: "text", text }] },
});

const ended = (botId: string, runId: string, minute: number, error?: string): EntryDraft => ({
  id: `${runId}-recap`,
  ts: at(minute),
  type: "run.recap",
  botId,
  runId,
  payload: {
    version: 1,
    sessionId: `session-${runId}`,
    outcome: {
      ...(error ? { status: "failed", error } : { status: "completed" }),
      usage: { inputTokens: 0, outputTokens: 0 },
    },
    recap: { state: "missing", reason: error ? "interrupted" : "absent" },
  },
});

test("a failed run stays in the conversation as one plain line, its technical text in debug mode only", async ({
  page,
}, testInfo) => {
  await signup(page, `run-failure-${Date.now()}@tangow.test`, "password12", "Run Failure");
  await completeOnboarding(page);
  await page.setViewportSize(DESKTOP);
  const composer = page.getByPlaceholder(/^Message /);
  const lines = page.getByTestId("run-failure-line");
  const sentence = "Huh, your bot stopped partway through";

  // "fail this run" makes the scripted runtime throw, as a real provider error would.
  await composer.fill("fail this run");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(lines).toHaveText([sentence], { timeout: 30_000 });
  await expect(page.getByRole("status").filter({ hasText: sentence })).toHaveCount(1);
  await expect(page.getByTestId("composer-error")).toHaveCount(0);
  await expect(page.getByText("Scripted run failure")).toHaveCount(0);

  await page.reload();
  await expect(lines).toHaveText([sentence]);
  // Said when it arrived, not again to whoever opens the conversation.
  await expect(page.getByRole("status").filter({ hasText: sentence })).toHaveCount(0);

  await setDebugMode(page, true);
  await page.reload();
  await expect(page.getByText("Scripted run failure")).toHaveCount(0);
  await lines.getByRole("button", { name: "Details" }).click();
  await expect(lines.locator("pre")).toHaveText("Scripted run failure");
  await expect(lines.getByRole("button", { name: "Copy" })).toBeVisible();
  await capture(page, testInfo, "run-failure-debug");

  await setDebugMode(page, false);
  await page.reload();
  await composer.fill("Say hello");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(lines).toHaveAttribute("data-settled", "true", { timeout: 30_000 });
});

test("the line offers the repair of its own failure, until the bot answers again", async ({
  page,
}, testInfo) => {
  await signup(page, `run-repair-${Date.now()}@tangow.test`, "password12", "Run Repair");
  await completeOnboarding(page);
  await page.setViewportSize(DESKTOP);
  await page.waitForURL(/\/app\/[^/]+$/);
  const botId = activeBotId(page);
  const lines = page.getByTestId("run-failure-line");
  const panel = page.getByTestId("side-panel");
  const question = asked("ask", 23, "Find a quiet table for four on Friday around 8pm.");

  let restore = await showThread(page, [question, ended(botId, "limit", 24, LIMIT)]);
  await expect(lines).toContainText("Argh, this model has no usage left");
  await capture(page, testInfo, "run-failure-limit");
  await lines.getByRole("button", { name: "Change model" }).click();
  await expect(panel).toHaveAttribute("data-detail", "model");
  await restore();

  await setDebugMode(page, true);
  restore = await showThread(page, [question, ended(botId, "limit", 24, LONG)]);
  await lines.getByRole("button", { name: "Details" }).click();
  await capture(page, testInfo, "run-failure-long-details");
  await setDebugMode(page, false);
  await restore();

  restore = await showThread(page, [
    question,
    ended(botId, "signed-out", 24, "401 Invalid authentication credentials"),
  ]);
  await expect(lines).toContainText("Argh, your sign-in to this model expired");
  await lines.getByRole("button", { name: "Sign in again" }).click();
  await expect(page.getByTestId("user-settings")).toBeVisible();
  await restore();

  restore = await showThread(page, [
    question,
    ended(botId, "no-model", 24, "Connect a model in Settings before running bots."),
  ]);
  await expect(lines.getByRole("button", { name: "Connect a model" })).toBeVisible();
  await capture(page, testInfo, "run-failure-no-model");
  await restore();

  restore = await showThread(page, [
    asked("plan", 20, "Plan our weekend in Lisbon."),
    replied(botId, "cut", 21, "Saturday: Alfama in the morning. For the evening, I am checking"),
    ended(botId, "cut", 21, "socket hang up"),
    question,
    ended(botId, "limit", 24, LIMIT),
    asked("again", 25, "Try again please"),
    replied(botId, "done", 26, "Table for four at Le Verre Volé, Friday at 8pm."),
    ended(botId, "done", 26),
  ]);
  await expect(lines).toHaveCount(2);
  await expect(page.locator('[data-testid="run-failure-line"][data-settled="true"]')).toHaveCount(
    2,
  );
  await expect(lines.getByRole("button")).toHaveCount(0);
  await capture(page, testInfo, "run-failure-settled");
  await restore();

  await showThread(page, [
    asked("plan", 20, "Plan our weekend in Lisbon."),
    replied(botId, "cut", 21, "Saturday: Alfama in the morning. For the evening, I am checking"),
    ended(botId, "cut", 21, "socket hang up"),
  ]);
  await expect(lines).toHaveText(["Huh, your bot stopped partway through"]);
  await capture(page, testInfo, "run-failure-cut-reply");
});

test("a routine's failure and a group member's offer the same repair on the bot that failed", async ({
  page,
}, testInfo) => {
  await signup(page, `run-members-${Date.now()}@tangow.test`, "password12", "Run Members");
  await completeOnboarding(page);
  await page.setViewportSize(DESKTOP);
  const ivy = await createNamedBot(page, "Ivy");
  const lotus = await createNamedBot(page, "Lotus");
  const panel = page.getByTestId("side-panel");

  const routine = (runId: string, minute: number): EntryDraft[] => [
    {
      id: `${runId}-started`,
      ts: at(minute),
      type: "routine.started",
      botId: lotus,
      runId,
      payload: {
        sessionId: `session-${runId}`,
        routineId: "brief",
        name: "Morning brief",
        trigger: "routine",
        scheduledAt: at(minute),
        model: { provider: "e2e", id: "e2e-model" },
      },
    },
    {
      id: `${runId}-finished`,
      ts: at(minute),
      type: "routine.finished",
      botId: lotus,
      runId,
      payload: {
        status: "failed",
        error: LIMIT,
        usage: { inputTokens: 0, outputTokens: 0 },
        result: "",
      },
    },
  ];
  const restore = await showThread(page, [...routine("one", 10), ...routine("two", 20)]);
  await expect(page.getByTestId("routine-run-line")).toHaveCount(1);
  await capture(page, testInfo, "run-failure-routine");
  await page.getByRole("button", { name: "Change model" }).click();
  await expect(panel).toHaveAttribute("data-detail", "model");
  await restore();

  const group = await rpc<{ id: string }>(page, "groups/create", {
    name: "Weekend plans",
    botIds: [ivy, lotus],
  });
  await page.goto(`/app/g/${group.id}`);
  await showThread(page, [
    asked("both", 20, "Can you two sort out Friday?"),
    replied(ivy, "ivy", 21, "Friday works for everyone. I sent the invite."),
    ended(ivy, "ivy", 21),
    ended(lotus, "lotus", 22, LIMIT),
  ]);
  const failed = page.locator('[data-message-id="lotus-recap"]');
  await expect(failed.locator('[data-slot="message-row-author"]')).toHaveText("Lotus");
  await capture(page, testInfo, "run-failure-group");
  await failed.getByRole("button", { name: "Change model" }).click();
  await expect(panel).toHaveAttribute("data-detail", "model");
  await expect(panel).toContainText("Lotus");

  // Only the member's model opens beside a group: going back closes it.
  await panel.getByRole("button", { name: "Chat", exact: true }).click();
  await expect(panel).toHaveAttribute("data-panel", "closed");
  await failed.getByRole("button", { name: "Change model" }).click();
  await expect(panel).toHaveAttribute("data-detail", "model");

  // The member's page belongs to this group: another conversation does not keep it open.
  await page.getByTestId("bots-sidebar").getByText("Ivy", { exact: true }).click();
  await expect(panel).toHaveAttribute("data-panel", "closed");
});
