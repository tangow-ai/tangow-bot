import { DEBUG_MODE_KEY } from "../src/lib/debug-mode";
import { captureBothThemes } from "./helpers";
import { expect, test } from "./test";

test("a crash shows one line and Reload instead of a blank page", async ({ page }, testInfo) => {
  // A page whose code never arrives fails while React draws it.
  const code = "**/src/pages/Auth.tsx*";
  await page.route(code, (route) => route.abort());
  await page.goto("/sign-in");
  const crash = page.getByRole("alert");
  await expect(crash).toHaveText("Yikes, this screen just crashedReload");
  await captureBothThemes(page, testInfo, "crash-screen");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureBothThemes(page, testInfo, "crash-screen-phone");

  await page.evaluate((key) => localStorage.setItem(key, "1"), DEBUG_MODE_KEY);
  await page.reload();
  await expect(crash).toContainText("TypeError");

  await page.unroute(code);
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
});
