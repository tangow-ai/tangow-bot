import type { ThreadEntry } from "@tangow/contracts";
import { ThreadEntrySchema } from "@tangow/contracts";
import { captureScreenshot, completeOnboarding, createNamedBot, signup } from "./helpers";
import type { Page } from "./test";
import { expect, test } from "./test";
import type { EntryDraft } from "./thread-log";
import { at, reshapeThreadPages, runFinished, runStarted } from "./thread-log";

const transcript = (page: Page) => page.getByTestId("transcript");
const composer = (page: Page, name: string) =>
  page.getByRole("combobox", { name: `Message ${name}` });

function planning(botId: string): ThreadEntry[] {
  const said = (id: string, minute: number, text: string): EntryDraft => ({
    id,
    ts: at(minute),
    type: "assistant.text",
    botId,
    runId: "planning-run",
    payload: { blocks: [{ kind: "text", text }] },
  });
  const drafts = [
    runStarted(botId, "planning-run", 1, "planning-trigger"),
    ...Array.from({ length: 12 }, (_, index) =>
      said(
        `planning-${index}`,
        2 + index,
        `## Step ${index}\n\nThe budget is **settled**.\n\n- Venue booked\n- Guests invited`,
      ),
    ),
    {
      ...said("planning-widget", 20, ""),
      payload: { blocks: [{ kind: "widget", title: "Seating", artifactId: "seating-artifact" }] },
    },
    said("planning-last", 21, "Everything is ready for **Friday**."),
    {
      id: "planning-choice",
      ts: at(22),
      type: "assistant.choice",
      botId,
      runId: "planning-run",
      payload: {
        block: {
          kind: "choice",
          question: "Which menu do we serve?",
          options: [
            { id: "garden", letter: "A", label: "Garden menu" },
            { id: "sea", letter: "B", label: "Sea menu" },
          ],
        },
      },
    },
    runFinished(botId, "planning-run", 23),
  ];
  return drafts.map((draft, seq) =>
    ThreadEntrySchema.parse({ ...draft, seq, parentId: drafts[seq - 1]?.id ?? null }),
  );
}

/**
 * Holds every read of `botId`'s thread until released, so the wait for the server can be looked at.
 * Only interception can hold one answer; nothing here depends on HTTP caching.
 */
async function holdReads(page: Page, botId: string) {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/rpc/threads/get", async (route) => {
    if (route.request().postDataJSON().json.botId === botId) await released;
    await route.fallback();
  });
  return release;
}

async function open(page: Page, name: string) {
  if (page.viewportSize()!.width < 768) await page.getByRole("link", { name: "Back" }).click();
  await page
    .getByTestId("bots-sidebar")
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .click();
  await expect(composer(page, name)).toBeVisible();
}

type Frame = { rowTop: number | null; endTop: number | null; fromEnd: number };

/** Records where each frame puts the last row and its last bold words, once the composer is on screen. */
async function recordFrames(page: Page, name: string) {
  await page.evaluate((label) => {
    const frames: Frame[] = [];
    Object.assign(window, { threadFrames: frames });
    const step = () => {
      if (document.querySelector(`main [aria-label="${label}"]`)) {
        const list = document.querySelector('main [data-testid="transcript"]');
        const top = (selector: string) =>
          [...(list?.querySelectorAll(selector) ?? [])].at(-1)?.getBoundingClientRect().top ?? null;
        frames.push({
          rowTop: top("[data-message-id]"),
          endTop: top("strong"),
          fromEnd: list ? list.scrollHeight - list.clientHeight - list.scrollTop : 0,
        });
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, `Message ${name}`);
  return () => page.evaluate(() => (window as unknown as { threadFrames: Frame[] }).threadFrames);
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`coming back to the last thread shows its end, read-only, until the server answers (${viewport.width})`, async ({
    page,
  }, testInfo) => {
    await signup(page, `recent-${Date.now()}@tangow.test`, "password12", "Recent Thread");
    await completeOnboarding(page);
    await createNamedBot(page, "Elsewhere");
    const botId = await createNamedBot(page, "Planner");
    let widgetReads = 0;
    // No scripted run writes a widget and a waiting card; HTTP caching plays no part in the wait.
    await page.route("**/rpc/artifacts/get", (route) => {
      widgetReads += 1;
      return route.fulfill({
        json: { json: { contentBase64: Buffer.from("<h1>Seating plan</h1>").toString("base64") } },
      });
    });
    await page.setViewportSize(viewport);
    await reshapeThreadPages(page, (thread) => {
      if (thread.botId === botId) thread.entries = planning(botId);
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    const seating = page.frameLocator("main iframe").getByRole("heading", { name: "Seating plan" });
    await expect(seating).toBeVisible();
    const choice = transcript(page).getByRole("button", { name: "Garden menu" });
    await expect(choice).toBeInViewport({ ratio: 1 });

    await open(page, "Elsewhere");
    await expect(choice).toHaveCount(0);
    const release = await holdReads(page, botId);
    const calls: string[] = [];
    page.on("request", (request) => {
      const procedure = new URL(request.url()).pathname.split("/rpc/")[1];
      if (procedure) calls.push(procedure);
    });
    widgetReads = 0;
    const frames = await recordFrames(page, "Planner");
    await open(page, "Planner");

    await expect(choice).toBeInViewport({ ratio: 1 });
    await expect(transcript(page).locator("strong").last()).toHaveText("Friday");
    await expect(page.locator("main iframe")).toHaveCount(0);
    await captureScreenshot(page, testInfo, `recent-thread-waiting-${viewport.width}`);

    // Nothing in it answers a click, and the composer already writes to this thread.
    const option = (await choice.boundingBox())!;
    await page.mouse.click(option.x + option.width / 2, option.y + option.height / 2);
    await composer(page, "Planner").fill("Also book a band");
    await page.waitForTimeout(500);
    expect(calls.filter((call) => /answer|choice|send|artifacts/i.test(call))).toEqual([]);
    expect(widgetReads).toBe(0);
    await expect(page.getByTestId("shell-root")).not.toHaveAttribute("data-ready", "true");

    release();
    await expect(seating).toBeVisible();
    await expect(composer(page, "Planner")).toHaveValue("Also book a band");
    await expect(choice).toBeEnabled();
    await page.waitForTimeout(300);
    await captureScreenshot(page, testInfo, `recent-thread-read-${viewport.width}`);

    const seen = await frames();
    expect(seen.length).toBeGreaterThan(10);
    expect(seen.filter((frame) => frame.endTop === null)).toEqual([]);
    const ends = seen.map((frame) => frame.endTop!);
    expect(Math.max(...ends) - Math.min(...ends)).toBeLessThanOrEqual(1);
    // The widget reloads at its skeleton's height, as on any opening, then is where its box was.
    expect(Math.abs(seen.at(-1)!.rowTop! - seen[0]!.rowTop!)).toBeLessThanOrEqual(1);
    expect(Math.max(...seen.map((frame) => Math.abs(frame.fromEnd)))).toBeLessThanOrEqual(1);
  });
}

test("a conversation cleared from the list does not show again on return", async ({ page }) => {
  await signup(page, `recent-clear-${Date.now()}@tangow.test`, "password12", "Recent Clear");
  await completeOnboarding(page);
  await createNamedBot(page, "Elsewhere");
  const botId = await createNamedBot(page, "Planner");
  await composer(page, "Planner").fill("The blue door code");
  await composer(page, "Planner").press("Enter");
  const secret = transcript(page).getByText("The blue door code", { exact: true });
  await expect(secret).toBeVisible();
  await expect(page.getByTestId("shell-root")).toHaveAttribute("data-ready", "true");

  const release = await holdReads(page, botId);
  await open(page, "Elsewhere");
  // Kept: without the clear, it is what the return shows.
  await open(page, "Planner");
  await expect(secret).toBeVisible();
  await open(page, "Elsewhere");

  await page
    .getByTestId("bots-sidebar")
    .getByRole("button", { name: /^Planner/ })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Clear conversation", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Clear", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await open(page, "Planner");
  await page.waitForTimeout(300);
  await expect(secret).toHaveCount(0);
  release();
  await expect(page.getByTestId("shell-root")).toHaveAttribute("data-ready", "true");
  await expect(secret).toHaveCount(0);
});
