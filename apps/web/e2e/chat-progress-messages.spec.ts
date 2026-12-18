import type { ProductEvent } from "@tangow/contracts";
import { captureScreenshot } from "./helpers";
import { expect, test } from "./test";

const viewports = [
  { name: "desktop-1440x900", width: 1440, height: 900 },
  { name: "mobile-390x844", width: 390, height: 844 },
];

test("a reply grows in one bubble and the published message replaces it", async ({
  page,
}, testInfo) => {
  const bubbles = page.getByTestId("message-bot-bubble");
  const run = { runId: "run-1", botId: "bot-1" };
  const createdAt = "2026-12-15T10:00:00.000Z";
  const send = (seq: number, type: ProductEvent["type"], payload: ProductEvent["payload"]) =>
    page.evaluate(
      (detail) => {
        window.dispatchEvent(new CustomEvent("thread-update", { detail }));
      },
      {
        ...run,
        seq,
        type,
        payload,
        id: `event-${seq}`,
        spaceId: "space-1",
        threadId: "thread-1",
        createdAt,
      } satisfies ProductEvent,
    );
  const publish = (seq: number, id: string, parentId: string | null, text: string) =>
    send(seq, "session.entry.appended", {
      entries: [
        {
          ...run,
          id,
          parentId,
          seq: parentId === null ? 0 : 1,
          ts: createdAt,
          type: "assistant.text",
          payload: { toPerson: true, midTurn: true, blocks: [{ kind: "text", text }] },
        },
      ],
    });
  const first = "Checking your calendars…";
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.goto("/e2e/fixtures/chat-progress-messages.html");
    await publish(1, "first", null, first);
    await send(2, "thread.progress", { text: "Reading calendars", activity: true });
    await expect(bubbles).toHaveText([first]);
    await send(3, "thread.progress", { text: "Tuesday" });
    await expect(bubbles).toHaveText([first, "Tuesday"]);
    await send(4, "thread.progress", { delta: " **afternoon**" });
    await expect(bubbles).toHaveText([first, "Tuesday afternoon"]);
    await captureScreenshot(page, testInfo, `active-${viewport.name}`);
    await publish(5, "second", "first", "Tuesday **afternoon** is free.");
    await expect(bubbles).toHaveText([first, "Tuesday afternoon is free."]);
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", viewport.width);
    await captureScreenshot(page, testInfo, `complete-${viewport.name}`);
  }
});
