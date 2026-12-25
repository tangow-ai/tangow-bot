import type { ThreadEntry } from "@tangow/contracts";
import { ThreadEntrySchema } from "@tangow/contracts";
import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  createNamedBot,
  rpc,
  signup,
} from "./helpers";
import type { Page } from "./test";
import { expect, test } from "./test";
import { reshapeThreadPages } from "./thread-log";

const PAGE = 160;
const OLDER = 60;
/** The last history message answers this one, far above what the end of the thread shows. */
const PARENT = OLDER + 20;
const NEAR_PARENT = OLDER + PAGE - 14;

const idOf = (index: number) => `000-${String(index).padStart(4, "0")}`;

function history(botId: string): ThreadEntry[] {
  return Array.from({ length: OLDER + PAGE }, (_, index) => {
    const mine = index % 2 === 0 || index === OLDER + PAGE - 1;
    const text = mine
      ? `Question ${index}: what is left to do?`
      : [
          `## Answer ${index}`,
          "",
          "The budget is **settled** and the venue is booked.",
          ...Array.from({ length: index % 5 }, (_, line) => `- Step ${line + 1} of the plan`),
        ].join("\n");
    return ThreadEntrySchema.parse({
      id: idOf(index),
      parentId: index ? idOf(index - 1) : null,
      seq: index,
      ts: new Date(Date.UTC(2026, 8, 1, 9, index)).toISOString(),
      type: mine ? "user.message" : "bot.text",
      ...(mine ? {} : { botId }),
      payload: {
        blocks: [{ kind: "text", text }],
        ...(mine ? { source: "app" } : {}),
        ...(index === OLDER + PAGE - 4 ? { replyTo: { entryId: idOf(5) } } : {}),
        ...(index === OLDER + PAGE - 2 ? { replyTo: { entryId: idOf(NEAR_PARENT) } } : {}),
        ...(index === OLDER + PAGE - 1 ? { replyTo: { entryId: idOf(PARENT) } } : {}),
      },
    });
  });
}

/**
 * Opens a conversation behind a history no scripted run could write in a test's time. Interception
 * only adds that history to the pages the server returns: sends, events and runs stay real.
 */
async function openLongThread(page: Page) {
  await signup(page, `long-thread-${Date.now()}@tangow.test`, "password12", "Long Thread");
  await completeOnboarding(page);
  const botId = activeBotId(page);
  const entries = history(botId);
  const pages: string[] = [];
  let threadId = "";
  await reshapeThreadPages(page, (thread) => {
    threadId = String(thread.threadId);
    thread.entries = [
      ...entries.slice(OLDER),
      ...thread.entries.map((entry) =>
        ThreadEntrySchema.parse({
          ...entry,
          seq: entry.seq + entries.length,
          parentId: entry.parentId ?? entries.at(-1)!.id,
        }),
      ),
    ];
    thread.olderCursor = idOf(OLDER);
  });
  await page.route("**/rpc/threads/messages", async (route) => {
    const { before, around } = route.request().postDataJSON().json;
    if (!before && !around) return route.fallback();
    pages.push(before ? "before" : "around");
    await route.fulfill({
      json: { json: { threadId, entries: entries.slice(0, OLDER), olderCursor: null } },
    });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(row(page, OLDER + PAGE - 1)).toBeVisible();
  return { botId, pages };
}

const row = (page: Page, index: number) =>
  page.getByTestId("transcript").locator(`[data-message-id="${idOf(index)}"]`);
const top = (page: Page, index: number) =>
  row(page, index).evaluate((element) => element.getBoundingClientRect().top);
const mounted = (page: Page) =>
  page.getByTestId("transcript").locator('[data-message-id^="000-"]').count();

/** Rests a hand on every thread opened from now on, which holds off its earlier rows until released. */
async function restHand(page: Page) {
  return page.addInitScript(() => {
    const step = () => {
      if ((window as unknown as { handLifted?: boolean }).handLifted) return;
      document
        .querySelector('[data-testid="transcript"]')
        ?.dispatchEvent(new WheelEvent("wheel", { deltaY: 0 }));
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}
const liftHand = (page: Page) =>
  page.evaluate(() => Object.assign(window, { handLifted: true }) && undefined);

type Frame = { rows: number; fromEnd: number };

/** Records what each frame shows of the thread, from the first one with a message in it. */
async function recordFrames(page: Page) {
  await page.addInitScript(() => {
    const frames: Frame[] = [];
    Object.assign(window, { threadFrames: frames });
    const step = () => {
      const list = document.querySelector('[data-testid="transcript"]');
      const rows = list?.querySelectorAll('[data-message-id^="000-"]').length ?? 0;
      if (list && rows > 0)
        frames.push({ rows, fromEnd: list.scrollHeight - list.clientHeight - list.scrollTop });
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`a long thread opens on its end, then fills in above it without moving (${viewport.width})`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await recordFrames(page);
    await openLongThread(page);
    await expect.poll(() => mounted(page)).toBe(PAGE);
    await captureScreenshot(page, testInfo, `long-thread-end-${viewport.width}`);

    const frames = await page.evaluate(
      () => (window as unknown as { threadFrames: Frame[] }).threadFrames,
    );
    // The first image holds the end alone, and no later one pays for the rest at once.
    expect(frames[0]!.rows).toBeLessThan(PAGE / 2);
    const steps = frames.slice(1).map((frame, index) => frame.rows - frames[index]!.rows);
    expect(Math.max(...steps)).toBeLessThan(PAGE / 4);
    expect(Math.max(...frames.map((frame) => Math.abs(frame.fromEnd)))).toBeLessThanOrEqual(1);
  });

  test(`reading back in a long thread keeps the line in place (${viewport.width})`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await restHand(page);
    const { botId, pages } = await openLongThread(page);
    const transcript = page.getByTestId("transcript");
    // Safari, the phone's browser, has no scroll anchoring of its own.
    if (viewport.width === 390)
      await transcript.evaluate((element) => element.style.setProperty("overflow-anchor", "none"));
    const box = (await transcript.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -500);
    await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
    await page.waitForTimeout(300);
    const reading = OLDER + PAGE - 10;
    const selected = await row(page, reading)
      .getByTestId("message-user-bubble")
      .evaluate((bubble) => {
        const selection = getSelection()!;
        selection.selectAllChildren(bubble);
        return selection.toString();
      });
    expect(selected).toContain(`Question ${reading}:`);
    const place = await top(page, reading);
    expect(await mounted(page)).toBeLessThan(PAGE);

    // Earlier rows mount above the line being read, and a message lands below it.
    await liftHand(page);
    await rpc(page, "threads/send", { botId, text: "One more thing" });
    await expect(transcript.getByText("One more thing", { exact: true })).toBeAttached();
    await expect.poll(() => mounted(page)).toBe(PAGE);
    expect(Math.abs((await top(page, reading)) - place)).toBeLessThanOrEqual(1);

    expect(await page.evaluate(() => getSelection()?.toString())).toBe(selected);

    // Sent live, the message carries its real, lower number and sorts above the added history until
    // the thread is read again.
    await expect(transcript.locator("[data-message-id]").first()).toHaveAttribute(
      "data-message-id",
      idOf(OLDER),
    );
    expect(await mounted(page)).toBe(PAGE);

    // The earlier page lands above the first line the same way.
    await transcript.evaluate((element) => element.scrollTo({ top: 0 }));
    const first = await top(page, OLDER);
    await page.getByRole("button", { name: "Load earlier messages" }).click();
    await expect.poll(() => mounted(page)).toBe(PAGE + OLDER);
    expect(pages).toEqual(["before"]);
    expect(Math.abs((await top(page, OLDER)) - first)).toBeLessThanOrEqual(1);
    await expect(transcript.locator(".animate-arrive[data-message-id^='000-']")).toHaveCount(0);
    await captureScreenshot(page, testInfo, `long-thread-history-${viewport.width}`);
  });
}

test("a jump reaches a message above the rows shown first, then the latest again", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const hand = await restHand(page);
  const { botId, pages } = await openLongThread(page);
  await expect(row(page, PARENT)).toHaveCount(0);

  // The first jump starts near the edge of the mounted rows. Growing above it
  // during the smooth scroll must not stop it short of the answered message.
  await expect(row(page, NEAR_PARENT)).toBeAttached();
  await expect(row(page, NEAR_PARENT)).not.toBeInViewport();
  await liftHand(page);
  await row(page, OLDER + PAGE - 2)
    .getByTestId("reply-parent-preview")
    .press("Enter");
  await expect(row(page, NEAR_PARENT)).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Jump to latest" }).click();
  await expect(row(page, OLDER + PAGE - 1)).toBeInViewport({ ratio: 1 });

  // The answered message is in the page already: no other page is read for it.
  await row(page, OLDER + PAGE - 1)
    .getByTestId("reply-parent-preview")
    .click();
  await expect(row(page, PARENT)).toBeInViewport({ ratio: 1 });
  expect(pages).toEqual([]);
  await page.getByRole("button", { name: "Jump to latest" }).click();
  await expect(row(page, OLDER + PAGE - 1)).toBeInViewport({ ratio: 1 });

  // The new document must not start a fresh wheel gesture while its link is opening.
  await hand.dispose();
  await page.goto(`/app/${botId}?m=${idOf(5)}`);
  await expect(row(page, 5)).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("transcript").locator(".animate-arrive")).toHaveCount(0);
});

test("the latest reply wins while an earlier page is on its way", async ({ page }) => {
  await restHand(page);
  await openLongThread(page);
  const local = row(page, OLDER + PAGE - 1).getByTestId("reply-parent-preview");
  const remote = row(page, OLDER + PAGE - 4).getByTestId("reply-parent-preview");
  await expect(remote).toHaveText("Earlier message");
  await expect(row(page, PARENT)).toHaveCount(0);

  // Release the earlier response just as the second click starts revealing its parent.
  await page.route(
    "**/rpc/threads/messages",
    async (route) => {
      await liftHand(page);
      await local.click();
      await route.fallback();
    },
    { times: 1 },
  );
  const reply = page.waitForResponse("**/rpc/threads/messages");
  await remote.press("Enter");
  await reply;
  await expect(row(page, PARENT)).toBeInViewport({ ratio: 1 });
  await expect(row(page, 5)).toHaveCount(0);
});

test("a link that opens late does not bring you back to it", async ({ page }) => {
  const { botId } = await openLongThread(page);
  const scoutId = await createNamedBot(page, "Scout");
  let release = () => {};
  const left = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/rpc/threads/messages", async (route) => {
    await left;
    await route.fallback();
  });
  const asked = page.waitForRequest("**/rpc/threads/messages");
  await page.goto(`/app/${botId}?m=${idOf(5)}`);
  await asked;
  await page
    .getByRole("complementary")
    .getByRole("button", { name: /^Scout/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`/app/${scoutId}$`));

  const opened = page.waitForResponse("**/rpc/threads/messages");
  release();
  await opened;
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(new RegExp(`/app/${scoutId}$`));
});

test("the keyboard and the browser's find reach every loaded message at once", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await restHand(page);
  await openLongThread(page);
  const press = async (key: string) => {
    await page.reload({ waitUntil: "domcontentloaded" });
    // A click on the thread takes the focus from the composer.
    await row(page, OLDER + PAGE - 1).click({ position: { x: 2, y: 2 } });
    expect(await mounted(page)).toBeLessThan(PAGE);
    await page.keyboard.press(key);
  };

  await press("Home");
  await expect(row(page, OLDER)).toBeInViewport();
  await press("ControlOrMeta+a");
  expect(await page.evaluate(() => getSelection()?.toString())).toContain(`Question ${OLDER}:`);
  await press("ControlOrMeta+f");
  const findFirst = () =>
    page.evaluate((term) => {
      getSelection()?.removeAllRanges();
      return (window as Window & { find: (text: string) => boolean }).find(term);
    }, `Question ${OLDER}:`);
  expect(await findFirst()).toBe(true);

  // The browser menu takes focus without sending the Find shortcut to the document.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(row(page, OLDER + PAGE - 1)).toBeInViewport();
  expect(await mounted(page)).toBeLessThan(PAGE);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  expect(await findFirst()).toBe(true);
});

test("leaving a long thread for the Library and coming back shows its end, whole", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await restHand(page);
  await openLongThread(page);
  await page.keyboard.press("ControlOrMeta+3");
  await expect(page.getByTestId("transcript")).toBeHidden();
  await liftHand(page);
  expect(await mounted(page)).toBeLessThan(PAGE);
  await page.getByRole("tab", { name: "Home" }).click();
  await expect(row(page, OLDER + PAGE - 1)).toBeInViewport({ ratio: 1 });
  await expect.poll(() => mounted(page)).toBe(PAGE);
  await expect(row(page, OLDER + PAGE - 1)).toBeInViewport({ ratio: 1 });
});
