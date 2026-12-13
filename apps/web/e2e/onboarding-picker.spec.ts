import type { Page, Route } from "@playwright/test";
import { characterById, ONBOARDING_BOTS } from "@tangow/contracts";
import { captureBothThemes, rpc, signup } from "./helpers";
import { requireModel, skipIntegrationSetup } from "./onboarding-model";
import { expect, test } from "./test";

const names = ONBOARDING_BOTS.map((bot) => characterById(bot.id).name);
const [first, second] = ONBOARDING_BOTS as unknown as [
  (typeof ONBOARDING_BOTS)[number],
  (typeof ONBOARDING_BOTS)[number],
];

const viewports = [
  { name: "desktop", width: 1280, height: 720 },
  { name: "phone", width: 390, height: 844 },
  { name: "short-phone", width: 393, height: 694 },
];

/** The sign-up lands on the primary bot's choice: a model is already there and nothing awaits setup. */
async function openPicker(page: Page, label: string) {
  await skipIntegrationSetup(page);
  await signup(page, `picker-${label}-${Date.now()}@tangow.test`, "password12", "Picker Test");
  await expect(page.getByRole("textbox", { name: "Bot name", exact: true })).toBeVisible({
    timeout: 20_000,
  });
}

/** The primary bot the server made at sign-up, as the API has it. */
async function primaryBot(page: Page) {
  const { primaryBotId } = await rpc<{ primaryBotId: string }>(page, "me", null);
  return rpc<{ id: string; name: string; avatarCharacter: string }>(page, "bots/get", {
    botId: primaryBotId,
  });
}

const radio = (page: Page, index: number) => page.getByRole("radio", { name: names[index] });
const title = (page: Page) => page.getByRole("heading", { level: 1 });
const nameField = (page: Page) => page.getByRole("textbox", { name: "Bot name", exact: true });
const layers = (page: Page) => page.locator(".rk-picker-scene img");

/** Once a slide ends the stage holds the empty plate and the chosen bot's cut-out. */
async function settled(page: Page) {
  await expect(layers(page)).toHaveCount(2);
  await expect(layers(page).first()).toHaveAttribute("src", /plateau-vide/);
}

for (const login of ["code", "browser", "connected"] as const) {
  test(`Claude subscription reaches the first bot with Sonnet via ${login}`, async ({ page }) => {
    await requireModel(page, login);
    await skipIntegrationSetup(page);
    await signup(page, `claude-${login}-${Date.now()}@tangow.test`, "password12", "Picker Test");
    if (login === "connected") {
      await page.getByRole("button", { name: "Continue", exact: true }).click();
    } else {
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      if (login === "code") {
        await expect(page.getByRole("link", { name: "claude.ai" })).toHaveAttribute(
          "href",
          "https://example.test/authorize",
        );
        await page.getByLabel("Authorization code").fill("fake#code");
        await page.getByRole("button", { name: "Submit" }).click();
      }
    }
    await expect(nameField(page)).toBeVisible();
    // Read the real persisted preference, outside the browser's model-step interception.
    expect(await rpc(page, "me", null)).toMatchObject({
      defaultProvider: "claude-code",
      defaultModel: "sonnet",
      needsModel: false,
      needsOnboarding: false,
    });
    expect(await rpc(page, "models/credentials", null)).toEqual([]);
  });
}

test("the choice starts on the plate's bot, follows the keyboard, the mouse, the chevrons and a swipe, then dresses the primary bot", async ({
  page,
}, testInfo) => {
  await openPicker(page, "choice");
  const primary = await primaryBot(page);
  await expect(page.getByRole("radiogroup", { name: "Bot" })).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(ONBOARDING_BOTS.length);
  await expect(radio(page, 0)).toBeChecked();
  await expect(nameField(page)).toHaveValue(names[0]!);

  await page.locator(".rk-picker-bots label").nth(0).click();
  await expect(radio(page, 0)).toBeChecked();
  await expect(nameField(page)).toHaveValue(names[0]!);
  await expect(title(page)).toHaveText(`Meet ${names[0]}.${first.line}`);

  // Back on Dan after another bot, the plate itself returns, where he blinks.
  await page.locator(".rk-picker-bots label").nth(1).click();
  await settled(page);
  await page.locator(".rk-picker-bots label").nth(0).click();
  await expect(layers(page)).toHaveCount(1);
  await expect(layers(page).first()).toHaveAttribute("src", /p17-/);

  await radio(page, 0).focus();
  await page.keyboard.press("ArrowRight");
  await expect(radio(page, 1)).toBeChecked();
  await expect(radio(page, 1)).toBeFocused();
  await expect(nameField(page)).toHaveValue(names[1]!);
  await expect(title(page)).toHaveText(`Meet ${names[1]}.${second.line}`);
  await settled(page);

  await page.locator(".rk-picker-bots label").nth(3).click();
  await expect(radio(page, 3)).toBeChecked();
  await expect(radio(page, 3)).toBeFocused();

  await page.getByRole("button", { name: "Next bot" }).click();
  await expect(radio(page, 4)).toBeChecked();
  await page.getByRole("button", { name: "Previous bot" }).click();
  await expect(radio(page, 3)).toBeChecked();

  const stage = await page.locator(".rk-onboarding-stage").boundingBox();
  const y = stage!.y + stage!.height / 2;
  await page.mouse.move(stage!.x + stage!.width * 0.7, y);
  await page.mouse.down();
  await page.mouse.move(stage!.x + stage!.width * 0.3, y, { steps: 4 });
  await page.mouse.up();
  await expect(radio(page, 4)).toBeChecked();

  await nameField(page).fill("Pip");
  await radio(page, 4).focus();
  await page.keyboard.press("ArrowRight");
  await expect(radio(page, 5)).toBeChecked();
  await expect(nameField(page)).toHaveValue("Pip");
  await expect(title(page)).toContainText("Meet Pip.");
  await nameField(page).fill("");
  await radio(page, 5).focus();
  await page.keyboard.press("ArrowRight");
  await expect(nameField(page)).toHaveValue("");

  const longName = "N".repeat(64);
  await nameField(page).fill(longName);
  const fits = await title(page).evaluate((h1) => h1.scrollHeight <= h1.clientHeight);
  expect(fits, "a 64-character name stays within the title's three lines").toBe(true);

  await nameField(page).fill("Pip");
  await page.locator(".rk-picker-bots label").nth(3).click();
  await expect(radio(page, 3)).toBeChecked();
  await page.getByRole("button", { name: "Continue", exact: true }).dblclick();
  await expect(title(page)).toContainText("Pip is stretching");
  await page.waitForURL(/\/app\//, { timeout: 20_000 });
  const bots = await rpc<Array<{ id: string; name: string; avatarCharacter: string | null }>>(
    page,
    "bots/list",
    {},
  );
  expect(bots.map(({ id, name, avatarCharacter }) => ({ id, name, avatarCharacter }))).toEqual([
    { id: primary.id, name: "Pip", avatarCharacter: ONBOARDING_BOTS[3]!.id },
  ]);
  await testInfo.attach("bots", { body: JSON.stringify(bots), contentType: "application/json" });

  // Once the conversation has begun, onboarding opens the bot without the choice.
  await page.goto("/onboarding");
  await page.waitForURL(new RegExp(`/app/${primary.id}$`), { timeout: 20_000 });
  await expect(nameField(page)).toHaveCount(0);
  expect(await rpc<unknown[]>(page, "bots/list", {})).toHaveLength(1);
});

test("on a short phone the picker card spans the column and keeps the highest head in frame", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await openPicker(page, "short-phone");
  await page.getByRole("radio", { name: characterById("docteur-disquette").name }).focus();
  await page.keyboard.press("Space");
  await settled(page);
  const stage = (await page.locator(".rk-onboarding-stage").boundingBox())!;
  const field = (await nameField(page).boundingBox())!;
  expect(stage.x).toBeCloseTo(field.x, 0);
  expect(stage.x + stage.width).toBeCloseTo(field.x + field.width, 0);
  expect(stage.height / stage.width).toBeLessThan(0.72);
  // The layer's height is its central square's side. Floppy, the tallest of the
  // family, spans 16.8% to 85.1% of it, his contact shadow included.
  const square = (await layers(page).last().boundingBox())!;
  expect(square.y + 0.168 * square.height).toBeGreaterThanOrEqual(stage.y);
  expect(square.y + 0.851 * square.height).toBeLessThanOrEqual(stage.y + stage.height);
  await captureBothThemes(page, testInfo, "picker-phone-short");
});

test("the strip shows whole bots only, at every width", async ({ page }) => {
  await openPicker(page, "whole");
  const widths = [...viewports.slice(0, 2), { name: "narrow", width: 320, height: 640 }];
  const shown = () =>
    page.getByRole("radiogroup", { name: "Bot" }).evaluate((row) => {
      const style = getComputedStyle(row);
      const item = row.querySelector("label")!.offsetWidth;
      const gap = Number.parseFloat(style.columnGap);
      const padding = Number.parseFloat(style.paddingInlineStart);
      return (row.clientWidth - 2 * padding + gap) / (item + gap);
    });
  /** The row and the chevrons beside it sit inside the strip. */
  const fits = () =>
    page.getByRole("radiogroup", { name: "Bot" }).evaluate((row) => {
      const strip = row.parentElement!;
      const gap = Number.parseFloat(getComputedStyle(strip).columnGap);
      const used = [...strip.children].reduce(
        (width, child) => width + (child as HTMLElement).offsetWidth,
        0,
      );
      const visible = [...strip.children].filter((child) => (child as HTMLElement).offsetWidth);
      return used + gap * (visible.length - 1) <= strip.clientWidth + 0.5;
    });
  const counts: number[] = [];
  for (const viewport of widths) {
    await page.setViewportSize(viewport);
    // The strip is measured again once the window has its new size.
    await expect
      .poll(async () => {
        const count = await shown();
        return Math.abs(count - Math.round(count)) < 0.01 && count >= 1 && (await fits());
      }, viewport.name)
      .toBe(true);
    counts.push(Math.round(await shown()));
  }
  expect(Math.max(...counts)).toBeLessThanOrEqual(ONBOARDING_BOTS.length);
  expect(new Set(counts).size, JSON.stringify(counts)).toBeGreaterThan(1);
});

test("with reduced motion the bot changes at once and the dots hold still", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openPicker(page, "reduced");
  await radio(page, 0).focus();
  await page.keyboard.press("ArrowRight");
  await expect(radio(page, 1)).toBeChecked();
  await expect(layers(page)).toHaveCount(2);

  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  // The update is held so the end screen can be read before the conversation opens.
  await page.route("**/rpc/bots/update", async (route) => {
    await held;
    await route.continue();
  });
  // A name too long for the poster title keeps to one line, so the end still reads.
  const longName = "Mon assistant perso ".padEnd(64, "o");
  await nameField(page).fill(longName);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(title(page)).toContainText(`${longName} is stretching`);
  expect(
    await page.locator(".rk-picker-title").evaluate((el) => {
      const box = el.getBoundingClientRect();
      const dots = el.querySelector(".rk-picker-dots")?.getBoundingClientRect();
      return {
        overflowX: el.scrollWidth - el.clientWidth,
        dotsShown: Boolean(
          dots && (dots.top + dots.bottom) / 2 < box.bottom && dots.right <= box.right,
        ),
      };
    }),
  ).toEqual({ overflowX: 0, dotsShown: true });
  const animations = await page
    .locator(".rk-picker-dots > span")
    .evaluateAll((dots) => dots.map((dot) => getComputedStyle(dot).animationName));
  expect(animations).toEqual(["none", "none", "none"]);
  release();
  await page.waitForURL(/\/app\//, { timeout: 20_000 });
});

for (const viewport of viewports) {
  test(`the choice and the end keep the main button where the model step has it (${viewport.name})`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    // A model to connect makes the model step the button's reference, and its arrival plays Dan waking up.
    await requireModel(page);
    await skipIntegrationSetup(page);
    await page.route("**/rpc/models/connect", (route) => route.fulfill({ json: { json: {} } }));
    // The update is held, then refused once, so the end screen and its failure can be read.
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let attempts = 0;
    await page.route("**/rpc/bots/update", async (route: Route) => {
      attempts += 1;
      if (attempts > 1) return route.continue();
      await held;
      return route.fulfill({
        status: 500,
        json: {
          json: { defined: false, code: "INTERNAL_SERVER_ERROR", status: 500, message: "Boom" },
          meta: [],
        },
      });
    });

    await signup(
      page,
      `picker-frame-${viewport.name}-${Date.now()}@tangow.test`,
      "password12",
      "A",
    );
    await expect(page.getByRole("heading", { name: "Plug in a brain." })).toBeVisible({
      timeout: 20_000,
    });
    const main = page.locator(".rk-onboarding-actions > :first-child");
    const boxes: Record<string, unknown> = {};
    const record = async (state: string) => {
      boxes[state] = await main.boundingBox();
    };
    await record("model");
    await page.getByLabel("API key", { exact: true }).fill("fake-test-key");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(nameField(page)).toBeVisible({ timeout: 20_000 });
    // Dan wakes on the plate and rests on its last frame.
    await expect(layers(page)).toHaveCount(1);
    await expect(layers(page).first()).toHaveAttribute("src", /p17-/);
    await record("picker");
    await captureBothThemes(page, testInfo, `picker-${viewport.name}-default`);

    await radio(page, 0).focus();
    await page.keyboard.press("ArrowRight");
    await settled(page);
    await record("changed");
    await captureBothThemes(page, testInfo, `picker-${viewport.name}-changed`);

    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(title(page)).toContainText(`${names[1]} is stretching`);
    await captureBothThemes(page, testInfo, `picker-${viewport.name}-end`);

    release();
    await expect(page.getByRole("alert")).toHaveText(`Couldn't set up ${names[1]}.`);
    await expect(page.getByRole("button", { name: "Try again" })).toBeFocused();
    await record("failed");
    await captureBothThemes(page, testInfo, `picker-${viewport.name}-failed`);

    expect(
      new Set(Object.values(boxes).map((box) => JSON.stringify(box))),
      JSON.stringify(boxes),
    ).toEqual(new Set([JSON.stringify(boxes.model)]));

    await page.getByRole("button", { name: "Try again" }).click();
    await page.waitForURL(/\/app\//, { timeout: 20_000 });
    const bots = await rpc<Array<{ name: string }>>(page, "bots/list", {});
    expect(bots.map((bot) => bot.name)).toEqual([names[1]]);
  });
}
