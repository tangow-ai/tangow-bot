import type { Page } from "@playwright/test";
import { captureScreenshot } from "./helpers";
import { requireModel, skipIntegrationSetup } from "./onboarding-model";
import { expect, test } from "./test";

const viewports = [
  { name: "desktop", width: 1280, height: 720 },
  { name: "phone", width: 390, height: 844 },
  { name: "short-phone", width: 393, height: 694 },
];

/** Signs up from the sign-up page, recording each plate frame shown on top as it changes. */
async function signUpWatchingThePlate(page: Page, email: string) {
  await page.goto("/sign-up");
  await expect(page.getByRole("heading", { name: "Grab some clay." })).toBeVisible();
  await page.evaluate(() => {
    const seen: { frame: number | null; at: number }[] = [];
    (window as unknown as { plateFrames: typeof seen }).plateFrames = seen;
    const tick = () => {
      const shown = [...document.querySelectorAll<HTMLImageElement>(".rk-onboarding-stage img")]
        .filter((image) => !image.hidden)
        .at(-1);
      const match = /p(\d\d)-(?:800|1600)/.exec(shown?.currentSrc || shown?.src || "")?.[1];
      const frame = match ? Number(match) : null;
      if (seen.at(-1)?.frame !== frame) seen.push({ frame, at: performance.now() });
      requestAnimationFrame(tick);
    };
    tick();
  });
  await page.getByLabel("Name").fill("Plate Watcher");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("password12");
  await page.getByRole("button", { name: "Create account" }).click();
}

type Seen = { frame: number | null; at: number }[];

/** The frames shown, in order, a frame held across a page change counted once. */
const plateFrames = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { plateFrames: Seen }).plateFrames
      .map(({ frame }) => frame)
      .filter((frame): frame is number => frame !== null)
      .filter((frame, index, frames) => frame !== frames[index - 1]),
  );

/** The longest stretch with no plate on screen once the first frame showed, in ms. */
const longestBlank = (page: Page) =>
  page.evaluate(() => {
    const seen = (window as unknown as { plateFrames: Seen }).plateFrames;
    const first = seen.findIndex(({ frame }) => frame !== null);
    let longest = 0;
    for (let index = first + 1; index < seen.length - 1; index++) {
      if (seen[index]!.frame === null)
        longest = Math.max(longest, seen[index + 1]!.at - seen[index]!.at);
    }
    return longest;
  });

test("signing up plays the clay toward the model step, and a connected model opens its eyes", async ({
  page,
}, testInfo) => {
  await requireModel(page);
  await skipIntegrationSetup(page);
  await page.route("**/rpc/models/connect", (route) => route.fulfill({ json: { json: {} } }));
  await signUpWatchingThePlate(page, `model-plate-${Date.now()}@tangow.test`);
  await expect(page.getByRole("heading", { name: "Plug in a brain." })).toBeVisible({
    timeout: 20_000,
  });
  for (const shot of ["a", "b", "c"]) {
    await captureScreenshot(page, testInfo, `signup-to-model-${shot}`);
    await page.waitForTimeout(250);
  }
  await expect.poll(() => plateFrames(page)).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
  // The account loads on the frame: the clay stays on screen between sign-up and the model step.
  expect(await longestBlank(page)).toBeLessThan(100);

  await page.getByLabel("API key", { exact: true }).fill("fake-test-key");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect.poll(() => plateFrames(page)).toContain(13);
});

for (const viewport of viewports) {
  test(`the model step keeps its main button in place through every state (${viewport.name})`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await requireModel(page, "code");
    await skipIntegrationSetup(page);
    await page.route("**/rpc/models/beginOAuth", (route) =>
      route.fulfill({
        json: {
          json: {
            loginId: "fake-login",
            provider: "github-copilot",
            mode: "device-code",
            verificationUri: "https://example.test/device",
            userCode: "TEST-CODE",
            expiresInSeconds: 900,
          },
        },
      }),
    );
    await page.route("**/rpc/models/probeOpenAiCompatible", (route) =>
      route.fulfill({ json: { json: { models: ["probed-model"] } } }),
    );
    await page.route("**/rpc/models/completeOAuth", (route) =>
      route.fulfill({ json: { json: { status: "pending" } } }),
    );
    let releaseConnect!: () => void;
    const connectHeld = new Promise<void>((resolve) => {
      releaseConnect = resolve;
    });
    await page.route("**/rpc/models/connect", async (route) => {
      await connectHeld;
      await route.fulfill({
        status: 400,
        json: {
          json: {
            defined: false,
            code: "BAD_REQUEST",
            status: 400,
            message: "OpenRouter rejected this key.",
          },
          meta: [],
        },
      });
    });
    await signUpWatchingThePlate(page, `model-states-${viewport.name}-${Date.now()}@tangow.test`);
    await expect(page.getByRole("heading", { name: "Plug in a brain." })).toBeVisible({
      timeout: 20_000,
    });

    const main = page.locator(".rk-onboarding-actions > :first-child");
    const tops: Record<string, number> = {};
    const record = async (state: string) => {
      tops[state] = (await main.boundingBox())!.y;
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        // Once the theme lands, its colour transitions run out; the shimmer loops for good.
        await page.evaluate(async (theme) => {
          const frame = () => new Promise(requestAnimationFrame);
          while (document.documentElement.dataset.theme !== theme) await frame();
          await frame();
          await frame();
          const transitions = document
            .getAnimations()
            .filter((animation) => animation instanceof CSSTransition);
          await Promise.all(transitions.map((transition) => transition.finished.catch(() => {})));
        }, colorScheme);
        await captureScreenshot(page, testInfo, `model-${viewport.name}-${state}-${colorScheme}`);
      }
      await page.emulateMedia({ colorScheme: "light" });
    };
    const apiKey = page.getByLabel("API key", { exact: true });

    await expect.poll(() => plateFrames(page)).toContain(11);
    const provider = page.getByRole("combobox", { name: "Provider" });
    await expect(provider.locator("option").first()).toHaveText("Claude subscription");
    await expect(provider.locator("option:checked")).toHaveText("Claude subscription");
    await expect(page.getByRole("combobox", { name: "Model", exact: true })).toBeHidden();
    await expect(apiKey).toBeHidden();
    await record("claude");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByLabel("Authorization code")).toBeVisible();
    await expect(page.getByRole("button", { name: "Submit" })).toBeDisabled();
    await record("claude-sign-in");
    const canceled = page.waitForRequest(
      (request) =>
        request.url().endsWith("/rpc/models/harnessAuth") &&
        request.postDataJSON().json.action === "cancel",
    );
    await provider.selectOption({ label: "OpenRouter" });
    await canceled;
    await expect(apiKey).toBeVisible();
    await record("empty");
    await apiKey.fill("fake-test-key");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByText("Connecting…")).toBeVisible();
    await record("connecting");
    releaseConnect();
    await expect(page.getByRole("alert")).toHaveText("OpenRouter rejected this key.");
    await expect(apiKey).toHaveAttribute("aria-invalid", "true");
    await record("error");

    await provider.selectOption({ label: "GitHub Copilot" });
    const signIn = page.getByRole("button", { name: "Sign in with GitHub Copilot" });
    await expect(apiKey).toBeHidden();
    await record("subscription");
    await signIn.click();
    await expect(page.getByText("Waiting for sign-in…")).toBeVisible();
    await expect(page.getByText("TEST-CODE")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Model" })).toBeHidden();
    await record("waiting");
    await page.getByRole("button", { name: "Or paste an API key" }).click();
    await expect(apiKey).toBeVisible();
    await expect(signIn).toBeVisible();
    await record("subscription-key");

    await provider.selectOption({ label: "OpenAI-compatible" });
    await expect(page.getByRole("button", { name: "Find models" })).toBeDisabled();
    await page.getByLabel("Server URL").fill("http://127.0.0.1:8090/v1");
    await page.getByRole("button", { name: "Find models" }).click();
    const found = page.getByRole("combobox", { name: "Model", exact: true });
    await found.selectOption({ label: "Other model…" });
    await expect(page.getByRole("button", { name: "Use a found model" })).toBeVisible();
    await record("server-other-model");
    await page.getByRole("button", { name: "Add API key" }).click();
    await expect(apiKey).toBeFocused();
    await expect(apiKey).toBeInViewport();
    await record("server-with-key");

    expect(new Set(Object.values(tops)), JSON.stringify(tops)).toEqual(new Set([tops.empty]));
  });
}
