import { captureBothThemes, completeOnboarding, signup } from "./helpers";
import { expect, test } from "./test";

type BridgeCalls = { calls: string[] };

test("the quick bar writes to the primary bot and hands over to the app", async ({
  page,
}, testInfo) => {
  // The macOS bridge as the bar's window sees it: it records what the page asks of the desktop.
  await page.addInitScript(() => {
    const calls: string[] = [];
    Object.defineProperty(window, "bridge", { value: { calls } });
    Object.defineProperty(window, "tangowDesktop", {
      value: {
        platform: "darwin",
        window: {
          close: async () => {
            calls.push("close");
          },
          minimize: async () => {},
          toggleMaximize: async () => {},
          state: async () => ({ minimized: false, maximized: false, fullScreen: false }),
        },
        oauth: { onCallback: () => () => {} },
        update: {
          state: async () => ({
            phase: "idle",
            currentVersion: "0.1.2",
            availableVersion: null,
            percent: null,
            message: null,
            checkedAt: null,
          }),
        },
        quickBar: {
          openInApp: async () => {
            calls.push("openInApp");
          },
          resize: async (height: number) => {
            calls.push(`resize:${height}`);
          },
        },
      },
    });
  });
  const calls = () =>
    page.evaluate(() => (window as unknown as { bridge: BridgeCalls }).bridge.calls.slice());

  await signup(page, `quick-bar-${Date.now()}@tangow.test`, "password12", "Quick Bar");
  await completeOnboarding(page);
  // The bar's own window: 680 for the bar and 40 around it for its shadow.
  await page.setViewportSize({ width: 760, height: 640 });
  await page.goto("/app/quick");

  const bar = page.getByTestId("quick-bar");
  const field = bar.getByRole("combobox", { name: "Message Chief" });
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("placeholder", "Message Chief");
  await expect(bar.getByTestId("quick-bar-messages")).toHaveCount(0);
  await field.fill("Remind me to call the kitchen fitter tomorrow at 9");
  await expect(bar.getByRole("button", { name: "Send" })).toBeVisible();
  await captureBothThemes(page, testInfo, "quick-bar-closed");

  // A message that did not leave stays in the bar. The refused call is intercepted, since the API
  // cannot be set up to refuse it; nothing here depends on HTTP caching.
  await page.route("**/rpc/threads/send", (route) => route.abort());
  await field.press("Enter");
  await expect(bar.getByTestId("composer-error")).toHaveText("Argh, your message didn't send");
  await expect(field).toHaveValue("Remind me to call the kitchen fitter tomorrow at 9");
  await captureBothThemes(page, testInfo, "quick-bar-unsent");
  // Typing again takes the sentence away.
  await field.press("End");
  await field.press("!");
  await expect(bar.getByTestId("composer-error")).toHaveCount(0);
  await field.press("Backspace");
  await page.unroute("**/rpc/threads/send");

  // The answer unfolds below the field, which stays on top for the next message.
  await field.press("Enter");
  const messages = bar.getByTestId("quick-bar-messages");
  await expect(
    messages.getByText("Remind me to call the kitchen fitter tomorrow at 9", { exact: true }),
  ).toBeVisible();
  await expect(messages.getByText(/done\. i handled: Remind me to call/)).toBeVisible({
    timeout: 30_000,
  });
  await expect(bar.getByRole("button", { name: "Stop" })).toHaveCount(0, { timeout: 30_000 });
  await expect(field).toHaveValue("");
  await captureBothThemes(page, testInfo, "quick-bar-reply");

  // Past its height the bar scrolls inside, and opens the last reply on its start.
  const question =
    "what is missing from the kitchen quote I have open compared with the other one, on fitting, " +
    "removing the old kitchen, the splashback and how long the works take before I sign anything";
  for (const turn of [1, 2]) {
    await field.fill(`Question ${turn}: ${question}`);
    await field.press("Enter");
    await expect(
      messages.getByText(`done. i handled: Question ${turn}:`, { exact: false }),
    ).toBeVisible({
      timeout: 30_000,
    });
    await expect(bar.getByRole("button", { name: "Stop" })).toHaveCount(0, { timeout: 30_000 });
  }
  await expect
    .poll(() => messages.evaluate((element) => element.scrollHeight > element.clientHeight))
    .toBe(true);
  expect(await messages.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await captureBothThemes(page, testInfo, "quick-bar-long");

  // Opening the bar again starts a new exchange; the working line shows while the bot works.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(messages).toHaveCount(0);
  await field.fill("Keep working on the comparison until I stop you");
  await field.press("Enter");
  await expect(bar.locator('[data-slot="working-line"]')).toBeVisible({ timeout: 30_000 });
  await expect(bar.getByRole("button", { name: "Stop" })).toBeVisible();
  await captureBothThemes(page, testInfo, "quick-bar-working");
  await bar.getByRole("button", { name: "Stop" }).click();
  await expect(bar.locator('[data-slot="working-line"]')).toHaveCount(0, { timeout: 30_000 });

  await bar.getByRole("button", { name: "Open in Tangow" }).click();
  await page.keyboard.press("Escape");
  const recorded = await calls();
  expect(recorded).toContain("openInApp");
  expect(recorded.at(-1)).toBe("close");
  expect(recorded.some((call) => call.startsWith("resize:"))).toBe(true);
});
