import { DEBUG_MODE_KEY } from "../src/lib/debug-mode";
import { captureBothThemes, completeOnboarding, signup } from "./helpers";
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

test("Reload leaves a conversation that crashes", async ({ page }) => {
  await signup(page, `crash-${Date.now()}@tangow.test`, "password12", "Crash");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  const code = "**/src/pages/SettingsOverlay.tsx*";
  await page.route(code, (route) => route.abort());
  await page.getByTestId("user-menu-trigger").click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("this screen just crashed");

  await page.unroute(code);
  const frontPage = page.waitForRequest(
    (request) => request.isNavigationRequest() && new URL(request.url()).pathname === "/app",
  );
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await frontPage;
  await expect(page.getByRole("combobox", { name: /^Message / })).toBeVisible();
});
