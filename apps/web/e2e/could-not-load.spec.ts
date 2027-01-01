import type { Page } from "@playwright/test";
import {
  captureScreenshot,
  completeOnboarding,
  openBotTab,
  openUserSettings,
  signup,
} from "./helpers";
import { expect, test } from "./test";

/** Fails every call to `procedure` until the returned function lets them through. */
async function failCalls(page: Page, procedure: string) {
  const url = `**/rpc/${procedure}`;
  await page.route(url, (route) => route.abort());
  return () => page.unroute(url);
}

test("a read that failed says so, and Retry reads again", async ({ page }, testInfo) => {
  await signup(page, `could-not-load-${Date.now()}@tangow.test`, "password12", "Could Not Load");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);

  const searchAgain = await failCalls(page, "search/query");
  await page.keyboard.press("ControlOrMeta+K");
  const palette = page.getByTestId("command-palette");
  await page.getByTestId("command-palette-search").fill("zzz");
  await expect(palette.getByText("Could not load · Retry")).toBeVisible();
  await expect(palette.getByText("No results")).toHaveCount(0);
  await captureScreenshot(page, testInfo, "could-not-load-search");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "could-not-load-search-phone");
  await page.setViewportSize({ width: 1280, height: 800 });
  await searchAgain();
  // From the keyboard, where the list would otherwise take Enter for itself.
  await palette.getByRole("button", { name: "Retry" }).press("Enter");
  await expect(palette.getByText("No results")).toBeVisible();
  await expect(page.getByTestId("command-palette-search")).toBeFocused();
  await page.keyboard.press("Escape");

  const knowledge = await openBotTab(page, "Knowledge");
  await expect(knowledge.getByTestId("bot-knowledge-memory")).toContainText("MEMORY.md");
  const memoryAgain = await failCalls(page, "memory/list");
  await knowledge.getByText("MEMORY.md").first().click();
  await expect(page.getByText("Could not load · Retry")).toBeVisible();
  await captureScreenshot(page, testInfo, "could-not-load-memory");
  await memoryAgain();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("heading", { name: "MEMORY.md" })).toBeVisible();

  const workAgain = await failCalls(page, "scratchpad/list");
  await page.reload();
  const work = (await openBotTab(page, "Knowledge")).getByTestId("bot-scratchpad");
  await expect(work.getByText("Could not load · Retry")).toBeVisible();
  await expect(work.getByText("None yet")).toHaveCount(0);
  await work.scrollIntoViewIfNeeded();
  await captureScreenshot(page, testInfo, "could-not-load-open-work");
  await workAgain();
  await work.getByRole("button", { name: "Retry" }).click();
  await expect(work.getByText("None yet")).toBeVisible();

  const usageAgain = await failCalls(page, "usage/breakdown");
  await openUserSettings(page, "usage");
  const usage = page.getByTestId("usage-settings");
  await expect(usage.getByText("Could not load · Retry")).toBeVisible();
  await captureScreenshot(page, testInfo, "could-not-load-usage");
  await page.emulateMedia({ colorScheme: "dark" });
  await captureScreenshot(page, testInfo, "could-not-load-usage-dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "could-not-load-usage-phone-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await captureScreenshot(page, testInfo, "could-not-load-usage-phone");
  await usageAgain();
  await usage.getByRole("button", { name: "Retry" }).click();
  await expect(usage.getByText("No usage in this period.")).toBeVisible();
});
