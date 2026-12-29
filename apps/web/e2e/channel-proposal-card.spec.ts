// Needs the Vite dev server: the fixture is served from source and is not a build entry.
import { captureScreenshot } from "./helpers";
import { expect, test } from "./test";

test("a channel the primary bot proposes shows where it goes and who reads it, then opens it", async ({
  page,
}, testInfo) => {
  await page.goto("/e2e/fixtures/channel-proposal.html");
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));

  const pending = page.getByTestId("channel-proposal-pending");
  const preview = pending.getByTestId("channel-preview");
  await expect(pending.getByText("Create channel?")).toBeVisible();
  await expect(preview).toContainText(
    /^Studio\s*Find a freelance designer\s*SectionProjects\s*BotsScout, Atlas\s*Find a freelance brand designer/,
  );
  await expect(preview.getByText("remote is fine.", { exact: false })).toBeVisible();
  await expect(pending.getByText("Needs your call")).toHaveCount(0);
  const actions = pending.locator('[data-slot="framed-block-actions"][data-align="end"]');
  expect(await actions.locator("button").allTextContents()).toEqual(["Not now", "Create channel"]);

  const created = page.getByTestId("channel-proposal-created");
  await expect(created).toContainText("Channel created · Find a freelance designer");
  await expect(created.getByRole("link", { name: "Open channel" })).toHaveAttribute(
    "href",
    "/app/g/group-1",
  );
  await expect(created.getByTestId("channel-preview")).toHaveCount(0);
  await expect(page.getByTestId("channel-proposal-not-now")).toContainText("Not now");

  await page.mouse.move(0, 0);
  for (const [size, viewport] of [
    ["desktop", { width: 1280, height: 720 }],
    ["390", { width: 390, height: 844 }],
  ] as const) {
    await page.setViewportSize(viewport);
    for (const theme of ["light", "dark"]) {
      await page.evaluate(async (value) => {
        document.documentElement.setAttribute("data-theme", value);
        await new Promise(requestAnimationFrame);
        await Promise.all(document.getAnimations().map((animation) => animation.finished));
      }, theme);
      await captureScreenshot(page, testInfo, `channel-proposal-${size}-${theme}`);
    }
  }
});
