import {
  activeBotId,
  captureBothThemes,
  completeOnboarding,
  openUserSettings,
  rpc,
  signup,
} from "./helpers";
import { expect, test } from "./test";

test("the Mac app's shortcut is recorded in settings and opens the primary bot", async ({
  page,
}, testInfo) => {
  // The macOS bridge, as the desktop preload would expose it; another app holds ⌃Space.
  await page.addInitScript(() => {
    let state = { accelerator: "Alt+Space" as string | null, active: true };
    const listeners = new Set<() => void>();
    Object.defineProperty(window, "tangowDesktop", {
      value: {
        platform: "darwin",
        window: {
          close: async () => {},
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
        shortcut: {
          state: async () => state,
          set: async (accelerator: string | null) => {
            if (accelerator === "Control+Space") return { ...state, taken: true };
            state = { accelerator, active: accelerator !== null };
            return state;
          },
          onOpenPrimary: (listener: () => void) => {
            listeners.add(listener);
            // As the preload does: a press that opened the app reaches the page once it listens.
            if (sessionStorage.getItem("pendingPress")) {
              sessionStorage.removeItem("pendingPress");
              void Promise.resolve().then(listener);
            }
            return () => listeners.delete(listener);
          },
        },
      },
    });
    Object.defineProperty(window, "pressDesktopShortcut", {
      value: () => {
        for (const listener of listeners) listener();
      },
    });
  });
  await signup(page, `desktop-shortcut-${Date.now()}@tangow.test`, "password12", "Shortcut Tester");
  await completeOnboarding(page);
  const primaryId = activeBotId(page);

  const settings = await openUserSettings(page, "profile");
  const row = settings.getByTestId("desktop-shortcut");
  await expect(row.getByRole("button", { name: "⌥Space" })).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  await captureBothThemes(page, testInfo, "desktop-shortcut-row");

  await row.getByRole("button", { name: "⌥Space" }).click();
  await expect(row.getByRole("button", { name: "Press keys…" })).toBeFocused();
  // Escape cancels the recording, not Settings.
  await page.keyboard.press("Escape");
  await expect(row.getByRole("button", { name: "⌥Space" })).toBeVisible();

  await row.getByRole("button", { name: "⌥Space" }).click();
  // Pressing the shortcut in use while recording stays in Settings.
  await page.evaluate(() =>
    (window as unknown as { pressDesktopShortcut: () => void }).pressDesktopShortcut(),
  );
  await page.keyboard.press("Meta+Shift+KeyK");
  await expect(row.getByRole("button", { name: "⇧⌘K" })).toBeVisible();

  await row.getByRole("button", { name: "⇧⌘K" }).click();
  await page.keyboard.press("Control+Space");
  await expect(row.getByText("Another app uses ⌃Space")).toBeVisible();
  await expect(row.getByRole("button", { name: "⇧⌘K" })).toBeVisible();
  await captureBothThemes(page, testInfo, "desktop-shortcut-taken");

  await row.getByRole("switch").click();
  await expect(row.getByRole("button")).toHaveCount(0);
  await row.getByRole("switch").click();
  await expect(row.getByRole("button", { name: "⌥Space" })).toBeVisible();

  await page.evaluate(() =>
    (window as unknown as { pressDesktopShortcut: () => void }).pressDesktopShortcut(),
  );
  await expect(settings).toHaveCount(0);
  expect(activeBotId(page)).toBe(primaryId);
  await expect(page.getByTestId("composer-bar").locator("textarea")).toBeFocused();

  // A press that had to open the app again lands on the primary bot, not the last conversation.
  const other = await rpc<{ id: string }>(page, "bots/create", {
    name: "Other",
    title: "",
    description: "",
    instructions: "",
    notifyOnFinish: true,
    computerMode: "team",
  });
  await page.goto(`/app/${other.id}`);
  await expect(page.getByTestId("composer-bar")).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem("pendingPress", "1"));
  await page.reload();
  await expect.poll(() => activeBotId(page)).toBe(primaryId);
  await expect(page.getByTestId("composer-bar").locator("textarea")).toBeFocused();
});
