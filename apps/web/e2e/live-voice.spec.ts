import type { Locator, Page, TestInfo } from "@playwright/test";
import type { Bot, LiveVoiceCause, VoiceCatalogEntry } from "@tangow/contracts";
import {
  captureScreenshot,
  captureBothThemes as captureThemes,
  completeOnboarding,
  createNamedBot,
  openUserSettings,
  rpc,
  signup,
} from "./helpers";
import {
  answerScriptedVoice,
  botIsHeard,
  botIsMuted,
  botSpeaks,
  endLiveVoice,
  hear,
  holdVoiceStream,
  liveVoice,
  providerReceived,
  providerSends,
  replaceLiveVoice,
  TEST_MICROPHONE,
} from "./live-voice-peer";
import { expect, test } from "./test";
import type { EntryDraft } from "./thread-log";
import { at, finishedRuns, showThread, threadEntries } from "./thread-log";

function picture(width: number, height: number) {
  const tall = height > width;
  const [sky, low, far, near] = tall
    ? ["#4f7cae", "#f7d9a8", "#8a6f86", "#2f3b4c"]
    : ["#eaf6ff", "#fffdf4", "#d9ecd2", "#a9d08e"];
  const person = `<path d="M320 1200q10-330 280-340 270 10 280 340z" fill="#c4553d"/><circle cx="600" cy="690" r="150" fill="#e2b08c"/><path d="M440 690q-10-210 160-210t160 210q-60-110-160-110t-160 110z" fill="#3a2a25"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 1200 1200" preserveAspectRatio="xMidYMax slice"><defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset="1" stop-color="${low}"/></linearGradient></defs><path d="M-900-1200h3000v2400h-3000z" fill="url(#sky)"/><circle cx="930" cy="420" r="90" fill="#fff6d0"/><path d="M-900 900l500-240 420 180 380-260 520 300 460-190 720 260v250h-3000z" fill="${far}"/><path d="M-900 1060q700-170 1500-20t1500-60v220h-3000z" fill="${near}"/>${tall ? person : ""}</svg>`;
  return Buffer.from(svg).toString("base64");
}

test.use({ permissions: ["microphone"], launchOptions: { args: TEST_MICROPHONE } });

async function signUpWithVoice(page: Page, provider = "scripted") {
  await answerScriptedVoice(page);
  await signup(page, `live-voice-${Date.now()}@tangow.test`, "password12", "Live Voice");
  await completeOnboarding(page);
  await rpc(page, "voice/connect", { provider, apiKey: "fake-scripted-voice-key" });
  await page.reload();
}

/** Holds the next voice while it opens, until the returned function is called. */
async function holdOpening(page: Page) {
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/rpc/voice/live", (route) => answered.then(() => route.continue()), {
    times: 1,
  });
  return answer;
}

async function expectRoomAround(page: Page) {
  const box = (await page.getByTestId("voice-pill").boundingBox())!;
  const back = (await page.getByRole("link", { name: "Back" }).boundingBox())!;
  const actions = (await page.getByTestId("open-computer-panel").locator("..").boundingBox())!;
  expect(box.x - (back.x + back.width)).toBeGreaterThanOrEqual(8);
  expect(actions.x - (box.x + box.width)).toBeGreaterThanOrEqual(8);
}

/** What the pill paints: a disc's border is transparent, so it does not count. */
function pillLayout(page: Page) {
  return page.getByTestId("voice-pill").evaluate((pill) => {
    const [title, ...discs] = [...pill.querySelectorAll("button:not(.invisible)")] as HTMLElement[];
    const bars = pill.querySelector("[data-testid=voice-bars]");
    const row = [title!, bars!, ...discs].map((element) => element.getBoundingClientRect());
    const actions = document.querySelector("[data-testid=open-computer-panel]")!.parentElement!;
    const glass = (element: Element) => {
      const style = getComputedStyle(element);
      return [style.background, style.boxShadow, style.backdropFilter].join();
    };
    return {
      width: pill.getBoundingClientRect().width,
      gaps: row
        .slice(1)
        .map((box, index) => Math.round((box.left - row[index]!.right) * 100) / 100),
      discs: discs.map((disc) => disc.clientWidth),
      bars: [...bars!.children].map((bar) => bar.getBoundingClientRect().width),
      sameGlass: glass(pill) === glass(actions),
    };
  });
}

test("voice mode starts from the composer, mutes and ends from the header", async ({
  page,
}, testInfo) => {
  await signUpWithVoice(page);
  const disc = page.getByTestId("open-voice");
  const pill = page.getByTestId("voice-pill");
  const mute = pill.getByRole("button", { name: "Mute microphone" });
  const end = pill.getByRole("button", { name: "End voice" });
  const announced = page.getByRole("status").filter({ hasText: /^Voice / });
  const title = page.getByTestId("bot-settings-trigger");
  const avatar = title.locator("> *").first();
  const bars = page.getByTestId("voice-bars");
  const tallestBarInASecond = () =>
    bars.evaluate(async (row) => {
      let tallest = 0;
      for (const end = performance.now() + 1_000; performance.now() < end; ) {
        await new Promise(requestAnimationFrame);
        for (const bar of row.children) {
          tallest = Math.max(tallest, bar.getBoundingClientRect().height);
        }
      }
      return tallest;
    });
  await expect(disc).toBeVisible();
  await captureBothThemes(page, testInfo, "voice-disc");
  const resting = await avatar.boundingBox();

  const answer = await holdOpening(page);
  await disc.click();
  await expect(end).toBeVisible();
  await expect(bars).toHaveCount(0);
  await expect(mute).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Voice" })).toBeFocused();
  const light = page.getByTestId("voice-light");
  await expect(light).toBeVisible();
  await captureBothThemes(page, testInfo, "voice-opening");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureBothThemes(page, testInfo, "voice-opening-phone");
  await page.setViewportSize({ width: 1280, height: 720 });
  answer();
  await expect.poll(() => liveVoice(page)).toEqual({ connection: "connected", microphone: true });
  await expect.poll(() => botIsHeard(page)).toBe(true);
  await expect(bars).toBeVisible();
  await expect(mute).toBeFocused();
  await expect(announced).toHaveText("Voice on");
  await expect(light).toHaveCount(0);
  expect(await tallestBarInASecond()).toBeGreaterThan(4);
  await hear(page, "voice");
  await expect.poll(tallestBarInASecond).toBe(20);
  await captureBothThemes(page, testInfo, "voice-loud");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await tallestBarInASecond()).toBe(3);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await avatar.boundingBox()).toEqual(resting);
  await expect(disc).toHaveCount(0);
  await hear(page, "silence");
  await expect.poll(tallestBarInASecond).toBe(3);
  const layout = await pillLayout(page);
  expect(layout).toMatchObject({
    // The bars stand where "Resume" ends, a little wider than they are with the microphone.
    gaps: [expect.closeTo(24, 0), 12, 12, 12],
    discs: [32, 32, 32],
    bars: [3, 3, 3, 3, 3],
    sameGlass: true,
  });
  await captureBothThemes(page, testInfo, "voice-pill");

  await hear(page, "voice");
  await mute.click();
  await expect(mute).toHaveAttribute("aria-pressed", "true");
  expect((await liveVoice(page)).microphone).toBe(false);
  await expect.poll(tallestBarInASecond).toBe(3);
  expect(await pillLayout(page)).toEqual(layout);
  await captureBothThemes(page, testInfo, "voice-muted");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureBothThemes(page, testInfo, "voice-muted-phone");
  await mute.click();
  await expect(mute).toHaveAttribute("aria-pressed", "false");
  expect((await liveVoice(page)).microphone).toBe(true);
  await captureBothThemes(page, testInfo, "voice-loud-phone");
  await hear(page, "silence");
  await captureBothThemes(page, testInfo, "voice-pill-phone");

  await page.keyboard.press("Escape");
  await expect(end).toBeVisible();
  expect((await liveVoice(page)).connection).toBe("connected");

  const cross = (await end.boundingBox())!;
  await page.mouse.click(cross.x - 5, cross.y + 16);
  await expect(pill).toHaveCount(0);
  await expect(disc).toBeFocused();
  await captureBothThemes(page, testInfo, "voice-disc-phone");

  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  await rpc(page, "bots/update", { botId: chief!.id, name: "Maximilien" });
  await page.reload();
  await expect(disc).toBeVisible();
  await expect(avatar).toBeVisible();
  const restingOnPhone = await avatar.boundingBox();
  await disc.click();
  await expect.poll(async () => (await liveVoice(page)).connection).toBe("connected");
  expect(await avatar.boundingBox()).toEqual(restingOnPhone);
  await expectRoomAround(page);
  await captureBothThemes(page, testInfo, "voice-pill-phone-long-name");
});

test("voice mode pauses when it ends on its own, and resumes", async ({ page }, testInfo) => {
  await signUpWithVoice(page);
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  const disc = page.getByTestId("open-voice");
  const pill = page.getByTestId("voice-pill");
  const mute = pill.getByRole("button", { name: "Mute microphone" });
  const resume = pill.getByRole("button", { name: "Resume" });
  const listening = { connection: "connected", microphone: true };
  await disc.click();
  await expect.poll(() => liveVoice(page)).toEqual(listening);
  await mute.click();

  await replaceLiveVoice(page, chief!.id);
  await expect(resume).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Voice paused" })).toHaveCount(1);
  await expect(mute).toHaveCount(0);
  await expect(page.getByTestId("voice-bars")).toHaveCount(0);
  await expect(disc).toHaveCount(0);
  await captureBothThemes(page, testInfo, "voice-paused");
  const paused = await pill.boundingBox();
  const answer = await holdOpening(page);
  await resume.click();
  await expect(mute).toBeFocused();
  expect(await pill.boundingBox()).toEqual(paused);
  answer();
  await expect.poll(() => liveVoice(page)).toEqual(listening);
  expect(await pill.boundingBox()).toEqual(paused);

  await replaceLiveVoice(page, chief!.id);
  await expect(resume).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectRoomAround(page);
  await captureBothThemes(page, testInfo, "voice-paused-phone");

  await rpc(page, "bots/update", { botId: chief!.id, name: "Maximilien" });
  await page.reload();
  await disc.click();
  await expect.poll(() => liveVoice(page)).toEqual(listening);
  await replaceLiveVoice(page, chief!.id);
  await expect(resume).toBeVisible();
  await restingPill(page);
  await expectRoomAround(page);
  expect(await resume.evaluate((button) => button.scrollWidth > button.clientWidth)).toBe(false);
  const capsule = (await resume.boundingBox())!;
  const cross = pill.getByRole("button", { name: "End voice" });
  const crossBox = (await cross.boundingBox())!;
  expect(crossBox.x - (capsule.x + capsule.width)).toBeCloseTo(12);
  for (const button of [resume, cross]) {
    expect(await button.evaluate((element) => element.clientHeight)).toBe(32);
  }
  await captureBothThemes(page, testInfo, "voice-paused-phone-long-name");
});

async function nearestToPill(page: Page) {
  await restingPill(page);
  return page.getByTestId("voice-pill").evaluate(async (pill) => {
    const dialogs = [...document.querySelectorAll('[role="dialog"]')];
    const opening = dialogs.flatMap((dialog) => dialog.getAnimations());
    await Promise.all(opening.map((animation) => animation.finished));
    const from = pill.getBoundingClientRect();
    const seen = [...document.querySelectorAll<HTMLElement>("button, a[href], h1, input, textarea")]
      .filter((element) => {
        const box = element.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return !pill.contains(element) && box.width > 0 && top !== null && element.contains(top);
      })
      .map((element) => {
        const box = element.getBoundingClientRect();
        const across = Math.max(box.left - from.right, from.left - box.right);
        const down = Math.max(box.top - from.bottom, from.top - box.bottom);
        const name = element.getAttribute("aria-label") ?? element.textContent ?? "";
        return { name, gap: Math.max(across, down) };
      });
    return seen.reduce((nearest, next) => (next.gap < nearest.gap ? next : nearest));
  });
}

async function expectPillClear(page: Page, where: string) {
  const nearest = await nearestToPill(page);
  expect(nearest.gap, `${where}: ${nearest.name}`).toBeGreaterThanOrEqual(16);
  const title = page.getByTestId("bot-settings-trigger").locator("span");
  if (!(await title.isVisible())) return;
  const room = page.viewportSize()!.width < 768 ? 160 : 240;
  const { full, shown } = await title.evaluate((name) => ({
    full: name.scrollWidth,
    shown: name.clientWidth,
  }));
  expect(shown, `${where}: the title`).toBeGreaterThanOrEqual(Math.min(full, room));
}

/** With animations disabled, Playwright ends the scroll-driven one that fades a cut name. */
const captureBothThemes = (page: Page, testInfo: TestInfo, name: string) =>
  captureThemes(page, testInfo, name, "allow");

/** A cut name runs to the edge of its box, faded, and one word space follows; a whole one has no fade. */
async function expectNameCut(page: Page, cut: boolean, where: string) {
  await restingPill(page);
  const read = () =>
    page.getByTestId("voice-pill").evaluate((pill) => {
      const name = pill.querySelector<HTMLElement>("button span[dir=auto]")!;
      const text = document.createRange();
      text.selectNodeContents(name);
      const box = name.getBoundingClientRect();
      const rest = name.nextSibling;
      const at = (from: number, to: number) => {
        const range = document.createRange();
        range.setStart(rest!, from);
        range.setEnd(rest!, to);
        return range.getBoundingClientRect();
      };
      const style = getComputedStyle(name);
      return {
        ellipsis: style.textOverflow === "ellipsis",
        fade: style.getPropertyValue("--scroll-fade-e"),
        hidden: text.getBoundingClientRect().width - box.width,
        // The space before "is", against the one between "is" and "waiting".
        extra: rest ? at(1, 2).left - box.right - at(3, 4).width : 0,
      };
    });
  await expect.poll(async () => (await read()).fade, where).toBe(cut ? "24px" : "0px");
  const seen = await read();
  expect(seen.ellipsis, where).toBe(false);
  if (cut) expect(seen.hidden, where).toBeGreaterThan(1);
  else expect(Math.abs(seen.hidden), where).toBeLessThan(1);
  expect(Math.abs(seen.extra), where).toBeLessThanOrEqual(1);
}

async function expectContentUnderPill(cover: Locator, where: string) {
  const gap = () =>
    cover.evaluate((root) => {
      const pill = document.querySelector('[data-testid="voice-pill"]')!.getBoundingClientRect();
      const drawn = [...root.querySelectorAll<HTMLElement>("*")].filter((element) => {
        const { backgroundColor, boxShadow } = getComputedStyle(element);
        const filled = !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(backgroundColor);
        const text = [...element.childNodes].some((node) => node.nodeType === 3 && node.nodeValue);
        const box = element.getBoundingClientRect();
        if (box.width < 2 || box.height < 2) return false;
        // What runs behind the pill counts too; only a surface may start above it.
        if (text || /^(img|svg)$/i.test(element.tagName)) return box.bottom > pill.top;
        return box.top >= pill.bottom && (filled || boxShadow !== "none");
      });
      return Math.min(...drawn.map((element) => element.getBoundingClientRect().top)) - pill.bottom;
    });
  // Two readings apart, so a layout that only passes through 24 does not count.
  const off = async () => {
    const first = await gap();
    await cover.page().waitForTimeout(150);
    return Math.max(Math.abs(first - 24), Math.abs((await gap()) - 24));
  };
  await expect.poll(off, where).toBeLessThanOrEqual(2);
}

async function expectPillRaised(page: Page, where: string) {
  await restingPill(page);
  const picture = page.locator('[role="dialog"][data-theme="dark"] img[style]');
  if (await page.getByRole("button", { name: "Close image preview" }).isVisible()) {
    await expect(picture).toBeVisible();
    await expect.poll(() => picture.evaluate((img) => img.clientHeight)).toBeGreaterThan(200);
  }
  const seen = await page.getByTestId("voice-pill").evaluate((pill) => {
    const from = pill.getBoundingClientRect();
    const pictures = [
      ...document.querySelectorAll('[role="dialog"][data-theme="dark"] img[style]'),
    ];
    const numbers = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
    const fill = numbers(getComputedStyle(pill).backgroundColor);
    const ink = numbers(getComputedStyle(pill.querySelector("button span")!).color);
    const luminance = (color: number[]) => {
      const [r, g, b] = color.map((value) => {
        const part = value / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const [low, high] = [luminance(fill.slice(0, 3)), luminance(ink.slice(0, 3))].sort(
      (a, b) => a - b,
    );
    return {
      offCentre: Math.abs(from.x + from.width / 2 - window.innerWidth / 2),
      above: pictures.every((img) => img.getBoundingClientRect().top >= from.bottom + 16),
      opacity: fill[3] ?? 1,
      contrast: (high! + 0.05) / (low! + 0.05),
    };
  });
  expect(seen.offCentre, where).toBeLessThan(1);
  expect(seen.above, `${where}: the picture`).toBe(true);
  expect(seen.opacity, where).toBeGreaterThan(0.9);
  expect(seen.contrast, where).toBeGreaterThan(7);
}

async function expectStackedCloseTargets(cross: Locator) {
  const end = cross.page().getByTestId("voice-pill").getByRole("button", { name: "End voice" });
  const [above, below] = await Promise.all(
    [cross, end].map((button) =>
      button.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const spread = Number.parseFloat(getComputedStyle(element, "::after").top) || 0;
        return {
          axis: box.x + box.width / 2,
          top: box.top + spread,
          bottom: box.bottom - spread,
        };
      }),
    ),
  );
  expect(above!.axis).toBeCloseTo(below!.axis, 0);
  for (const target of [above!, below!]) {
    expect(target.bottom - target.top).toBeGreaterThanOrEqual(44);
  }
  expect(above!.bottom).toBeLessThanOrEqual(below!.top);
}

test("the voice follows the person out of its conversation and back", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  await signUpWithVoice(page);
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  const name = "Maximilien the Second of Montparnasse";
  await rpc(page, "bots/update", { botId: chief!.id, name });
  await rpc(page, "spaces/create", { name: "Family" });
  const other = "Quarterly accounting, Lisbon office";
  const otherId = await createNamedBot(page, other);
  await page.goto(`/app/${chief!.id}`);

  const pill = page.getByTestId("voice-pill");
  const disc = page.getByTestId("open-voice");
  const back = pill.getByRole("button", { name, exact: true });
  const detached = page.locator("[data-voice-detached]");
  const list = page.locator("aside").first();
  const listening = { connection: "connected", microphone: true };
  await disc.click();
  await expect.poll(() => liveVoice(page)).toEqual(listening);
  await expect(detached).toHaveCount(0);

  const row = list.getByRole("button", { name: other });
  const resting = (await row.boundingBox())!.y;
  await row.click();
  await expect(detached).toBeVisible();
  expect((await row.boundingBox())!.y).toBe(resting);
  await expect(page).toHaveURL(new RegExp(otherId));
  await expect(disc).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Dictate" })).toHaveCount(0);
  await expectPillClear(page, "another bot");
  expect(await pillLayout(page)).toMatchObject({ gaps: [12, 12, 12, 12], sameGlass: true });
  await captureBothThemes(page, testInfo, "detached-other-bot");

  await page.getByTestId("bot-settings-trigger").click();
  await expect(page.getByTestId("side-panel")).not.toHaveAttribute("data-panel", "closed");
  await expectPillClear(page, "beside the bot page");
  await captureBothThemes(page, testInfo, "detached-bot-page");
  await page.getByTestId("side-panel").getByRole("button", { name: "Close panel" }).click();
  await expect(page.getByTestId("side-panel")).toHaveAttribute("data-panel", "closed");
  for (const width of [600, 800, 1024]) {
    await page.setViewportSize({ width, height: 720 });
    await expectPillClear(page, `${width} wide`);
    await captureBothThemes(page, testInfo, `detached-${width}`);
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  const mute = pill.getByRole("button", { name: "Mute microphone" });
  await mute.click();
  expect((await liveVoice(page)).microphone).toBe(false);
  await captureBothThemes(page, testInfo, "detached-muted");
  await mute.click();
  expect(await liveVoice(page)).toEqual(listening);
  await page.keyboard.press("Escape");
  expect(await liveVoice(page)).toEqual(listening);

  for (const tab of ["Library", "Your turn"]) {
    await page.getByRole("tab", { name: tab }).click();
    await expect(page.getByRole("heading", { name: tab, level: 1 })).toBeVisible();
    await expectPillClear(page, tab);
    await captureBothThemes(page, testInfo, `detached-${tab.toLowerCase().replace(" ", "-")}`);
  }
  await page.getByRole("tab", { name: "Home" }).click();

  const switcher = page.getByTestId("space-switcher");
  await switcher.click();
  await page.getByRole("menuitemradio", { name: "Family" }).click();
  await expect(switcher).toHaveAccessibleName("Family, switch space");
  await expect(detached).toBeVisible();
  expect(await liveVoice(page)).toEqual(listening);
  await captureBothThemes(page, testInfo, "detached-other-space");

  for (const [section, shot] of [
    [undefined, "settings"],
    ["external-agents", "settings-agents"],
  ] as const) {
    await openUserSettings(page, section);
    await expectPillClear(page, shot);
    expect(await liveVoice(page)).toEqual(listening);
    await captureBothThemes(page, testInfo, `detached-${shot}`);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("user-settings")).toHaveCount(0);
  }

  await back.click();
  await expect(page).toHaveURL(new RegExp(chief!.id));
  await expect(detached).toHaveCount(0);
  await expect(pill).toBeVisible();
  expect(await liveVoice(page)).toEqual(listening);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Back" }).click();
  await expect(detached).toBeVisible();
  await expectPillClear(page, "phone list");
  await captureBothThemes(page, testInfo, "detached-phone-list");
  const settings = page.getByTestId("user-settings");
  for (const section of [
    undefined,
    "memory",
    "usage",
    "providers",
    "models",
    "external-agents",
  ] as const) {
    await openUserSettings(page, section);
    await expect(settings.getByRole("heading").first()).toBeVisible();
    await expectPillClear(page, `phone settings, ${section}`);
    await expectContentUnderPill(settings, `phone settings, ${section}`);
    await expectStackedCloseTargets(settings.getByRole("button", { name: /^Close/ }));
    await captureBothThemes(page, testInfo, `detached-phone-settings-${section ?? "list"}`);
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
  }
  await page.getByTestId("user-menu-trigger").click();
  await page.getByRole("button", { name: "Customize", exact: true }).click();
  const customize = page.getByRole("dialog", { name: /Customize|Integrations/ });
  for (const section of ["Customize", "Integrations"]) {
    if (section !== "Customize") await customize.getByRole("button", { name: section }).click();
    await expect(customize.getByRole("heading", { name: section, exact: true })).toBeVisible();
    await expectPillClear(page, `phone ${section}`);
    await expectContentUnderPill(customize, `phone ${section}`);
    await expectStackedCloseTargets(customize.getByRole("button", { name: /^Close/ }));
    await captureBothThemes(page, testInfo, `detached-phone-customize-${section.toLowerCase()}`);
  }
  await page.keyboard.press("Escape");
  await expect(customize).toHaveCount(0);
  await list.getByRole("button", { name: other }).click();
  await expect(page.getByPlaceholder(`Message ${other}`)).toBeVisible();
  await expect(disc).toHaveCount(0);
  await expectPillClear(page, "phone, another bot");
  const wide = (await pill.boundingBox())!;
  expect([wide.x, wide.width]).toEqual([16, 358]);
  await captureBothThemes(page, testInfo, "detached-phone-other-bot");
  await page.getByRole("link", { name: "Back" }).click();
  await page.getByRole("tab", { name: "Your turn" }).click();
  await expect(page.getByRole("heading", { name: "Your turn", level: 1 })).toBeVisible();
  await expectPillClear(page, "phone, Your turn");
  await captureBothThemes(page, testInfo, "detached-phone-your-turn");

  await pill.getByRole("button", { name: "End voice" }).click();
  await expect(pill).toHaveCount(0);
  await expect.poll(async () => (await liveVoice(page)).connection).not.toBe("connected");
});

test("the pill stays above what covers the conversation, and leads back", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  await signUpWithVoice(page);
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  const name = "Maximilien the Second of Montparnasse";
  await rpc(page, "bots/update", { botId: chief!.id, name });
  const peerId = await createNamedBot(page, "Ana");
  await page.getByPlaceholder("Message Ana").fill("which city should I use?");
  await page.keyboard.press("Enter");
  await expect(page.getByPlaceholder("Type your answer")).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => localStorage.setItem("tangow.display-agent-steps", "1"));
  // No messaging provider is configured here, so its settings are only offered by a fixture.
  await page.route("**/rpc/messaging/status", (route) =>
    route.fulfill({
      json: { json: { enabled: true, providers: ["slack"], openSignup: false, identities: [] } },
    }),
  );
  await page.goto(`/app/${chief!.id}`);
  await page.getByPlaceholder(`Message ${name}`).fill("Say hello");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("message-bot-bubble").first()).toBeVisible({ timeout: 30_000 });
  const files: Record<string, string> = {
    widget: Buffer.from("<h1>Trains to Lisbon</h1>").toString("base64"),
    portrait: picture(1200, 2000),
    bright: picture(2400, 1350),
    notes: Buffer.from(`# Lisbon\n\n${"A line to read.\n\n".repeat(60)}`).toString("base64"),
  };
  await page.route("**/rpc/artifacts/get", (route) => {
    const id = Object.keys(files).find((file) => route.request().postData()?.includes(file));
    const picture = id === "portrait" || id === "bright";
    const type = picture ? { mimeType: "image/svg+xml" } : {};
    return route.fulfill({ json: { json: { ...type, contentBase64: files[id!] } } });
  });
  const blocks = [
    { kind: "image", artifactId: "portrait", mimeType: "image/svg+xml", name: "portrait.svg" },
    { kind: "image", artifactId: "bright", mimeType: "image/svg+xml", name: "bright.svg" },
    { kind: "widget", artifactId: "widget", title: "Trains" },
    { kind: "file", artifactId: "notes", mimeType: "text/markdown", name: "notes.md", size: 900 },
  ];
  const showOwnThread = await showThread(
    page,
    [
      {
        id: "sent",
        ts: at(1),
        type: "bot.message.sent",
        botId: chief!.id,
        payload: {
          to: { kind: "bot", botId: peerId, name: "Ana" },
          text: "Which train?",
          intent: "request",
          hop: 1,
          exchangeId: "sent",
        },
      },
      { id: "files", ts: at(2), type: "bot.text", botId: chief!.id, payload: { blocks } },
    ],
    { run: null },
  );

  const pill = page.getByTestId("voice-pill");
  const back = pill.getByRole("button", { name, exact: true });
  const detached = page.locator("[data-voice-detached]");
  const panel = page.getByTestId("side-panel");
  const listening = { connection: "connected", microphone: true };
  const covers: [string, () => Promise<unknown>, Locator][] = [
    [
      "viewer",
      () => page.locator('[data-slot="image-stack"]').click(),
      page.getByRole("button", { name: "Close image preview" }),
    ],
    [
      "widget",
      () => page.getByRole("button", { name: "Open in full screen" }).click(),
      page.getByRole("dialog", { name: "Trains" }),
    ],
    [
      "reader",
      () => page.getByRole("button", { name: "Preview notes.md" }).click(),
      page.getByRole("dialog", { name: "notes.md" }),
    ],
    [
      "peer",
      () => page.getByTestId("peer-receipt-chip").getByRole("button").press("Enter"),
      page.getByTestId("peer-conversation-view"),
    ],
  ];
  await page.getByTestId("open-voice").click();
  await expect.poll(() => liveVoice(page)).toEqual(listening);

  for (const [size, width, height] of [
    ["", 1280, 720],
    ["-row", 1024, 720],
    ["-phone", 390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const [cover, open, opened] of covers) {
      await open();
      await expect(opened).toBeVisible();
      await expect(back).toBeVisible();
      await expectPillClear(page, `${cover}, ${width} wide`);
      await expectPillRaised(page, `${cover}, ${width} wide`);
      if (width === 390) {
        const box = (await page.getByRole("dialog").boundingBox())!;
        if (box.x === 0) await expectContentUnderPill(page.getByRole("dialog"), cover);
        else expect([box.x, box.y, box.width], cover).toEqual([16, 128, 358]);
      }
      await captureBothThemes(page, testInfo, `detached-cover-${cover}${size}`);
      if (cover === "viewer") {
        await page.keyboard.press("ArrowRight");
        await expectPillRaised(page, `tall picture, ${width} wide`);
        await captureBothThemes(page, testInfo, `detached-cover-viewer-tall${size}`);
      }
      await page.keyboard.press("Escape");
      await expect(opened).toHaveCount(0);
      await expect(detached).toHaveCount(0);
    }
    if (width !== 1024) {
      await page.getByTestId("open-settings-panel").click();
      await panel.getByRole("tab", { name: "Activity" }).click();
      if (width === 390) {
        await expectPillClear(page, "bot page on a phone");
        await expectContentUnderPill(panel, "bot page on a phone");
        await panel.getByRole("tab", { name: "Settings" }).click();
        for (const detail of ["instructions", "model"]) {
          await panel.locator(`[data-opens="${detail}"]`).click();
          await expectContentUnderPill(panel, `the bot's ${detail} on a phone`);
          await captureBothThemes(page, testInfo, `detached-cover-bot-${detail}-phone`);
          await panel.getByRole("button", { name: "Settings" }).click();
        }
        await panel.getByRole("tab", { name: "Activity" }).click();
        await captureBothThemes(page, testInfo, "detached-cover-bot-page-phone");
      }
      await panel.getByTestId("activity-run").first().click();
      const run = page.getByTestId("session-view");
      await expect(run).toBeVisible();
      await expectPillClear(page, `run view, ${width} wide`);
      await expectPillRaised(page, `run view, ${width} wide`);
      await captureBothThemes(page, testInfo, `detached-cover-run${size}`);
      await back.focus();
      await page.keyboard.press("Escape");
      await expect(run).toHaveCount(0);
      await expect(panel).toHaveAttribute("data-panel", "bot");
      if (width === 390) await back.click();
      else await panel.getByRole("button", { name: "Close panel" }).click();
      await expect(panel).toHaveAttribute("data-panel", "closed");
    }
    expect(await liveVoice(page)).toEqual(listening);
  }

  const [, openViewer, close] = covers[0]!;
  await openViewer();
  const last = page.getByRole("dialog").getByRole("button").last();
  await last.focus();
  await page.keyboard.press("Tab");
  await expect(back).toBeFocused();
  // The page it would open renders later than the key; the history entry is there at once.
  const entry = () => page.evaluate(() => history.state);
  const before = await entry();
  await page.keyboard.press("ControlOrMeta+2");
  expect(await entry()).toEqual(before);
  await page.keyboard.press("Shift+Tab");
  await expect(last).toBeFocused();
  await pill.getByRole("button", { name: "End voice" }).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("dialog")).toBeFocused();
  await back.click();
  await expect(close).toHaveCount(0);
  await expect(detached).toHaveCount(0);
  expect(await liveVoice(page)).toEqual(listening);

  await showOwnThread();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("tab", { name: "Your turn" }).click();
  await page.getByTestId("your-turn-open").click();
  await expect(page.getByTestId("close-beside-thread")).toBeVisible();
  await expectPillClear(page, "beside Your turn");
  await captureBothThemes(page, testInfo, "detached-beside-your-turn");
  await page.setViewportSize({ width: 900, height: 720 });
  await expectPillClear(page, "beside Your turn, narrowed");
  const thread = page.getByTestId("conversation-column").locator(".rk-thread-mask");
  await expect(thread).toHaveCSS("padding-top", "140px");
  await captureBothThemes(page, testInfo, "detached-beside-your-turn-900");

  const version = { id: "bright", messageId: "files", size: 90, createdAt: at(2) };
  const object = {
    ...version,
    name: "bright.svg",
    mimeType: "image/svg+xml",
    botId: chief!.id,
    botName: name,
    groupId: null,
    isWidget: false,
    versions: [version, { ...version, id: "bright-1", createdAt: at(1) }],
  };
  await page.route("**/rpc/artifacts/list", (route) => route.fulfill({ json: { json: [object] } }));
  await page.getByRole("tab", { name: "Library" }).click();
  for (const width of [1280, 900, 390]) {
    await page.setViewportSize({ width, height: 720 });
    await page.getByTestId("library-card").click();
    await expect(close).toBeVisible();
    if (width === 390) {
      await expectContentUnderPill(page.getByRole("dialog"), "an image of the Library, phone");
    }
    await expectPillClear(page, `an image of the Library, ${width} wide`);
    await expectPillRaised(page, `an image of the Library, ${width} wide`);
    await captureBothThemes(page, testInfo, `detached-cover-library-image-${width}`);
    await page.keyboard.press("Escape");
    await expect(close).toHaveCount(0);
  }

  await page.setViewportSize({ width: 1280, height: 720 });
  await openUserSettings(page, "space");
  await page.getByRole("button", { name: "Manage messaging settings" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const messaging = page.getByTestId("messaging-settings");
  await expectPillClear(page, "messaging settings on a phone");
  await expectContentUnderPill(messaging, "messaging settings on a phone");
  const axis = async (button: Locator) => {
    const box = (await button.boundingBox())!;
    return box.x + box.width / 2;
  };
  await expect
    .poll(async () =>
      Math.abs(
        (await axis(messaging.getByRole("button", { name: "Close messaging settings" }))) -
          (await axis(pill.getByRole("button", { name: "End voice" }))),
      ),
    )
    .toBeLessThanOrEqual(1);
  await captureBothThemes(page, testInfo, "detached-phone-messaging");
  await page.route("**/rpc/messaging/link/start", (route) => route.fulfill({ status: 500 }));
  await messaging.getByLabel("Bot to link").selectOption({ index: 1 });
  await messaging.getByRole("button", { name: "Link a chat app" }).click();
  await expect(messaging.getByText("Couldn't update messaging settings")).toBeVisible();
  await expectContentUnderPill(messaging, "messaging error on a phone");
  await captureBothThemes(page, testInfo, "detached-phone-messaging-error");
  await page.keyboard.press("Escape");
  await expect(messaging).toHaveCount(0);

  expect(await liveVoice(page)).toEqual(listening);
  await page.evaluate(() => document.documentElement.requestFullscreen());
  await expect.poll(async () => (await liveVoice(page)).connection).not.toBe("connected");
  await page.evaluate(() => document.exitFullscreen());
  await expect(pill.getByRole("button", { name: "Resume" })).toBeVisible();
});

test("the voice pauses while the bot's computer boots, and on its screen", async ({ page }) => {
  await signUpWithVoice(page);
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  const computer = { botId: chief!.id };
  const state = async () => (await rpc<{ state: string }>(page, "computer/status", computer)).state;
  const pill = page.getByTestId("voice-pill");
  const resume = pill.getByRole("button", { name: "Resume" });
  const connection = async () => (await liveVoice(page)).connection;
  let boot = () => {};
  const booted = new Promise<void>((resolve) => {
    boot = resolve;
  });
  // Held, so that the boot screen stays; the fake computer has no screen to show.
  await page.route("**/rpc/computer/boot", (route) => booted.then(() => route.continue()));
  await page.route("**/rpc/computer/screenUrl", (route) =>
    route.fulfill({ json: { json: { url: "about:blank" } } }),
  );
  await page.getByTestId("open-voice").click();
  await expect.poll(connection).toBe("connected");
  await expect.poll(state, "the voice wakes the computer").toBe("running");
  await rpc(page, "computer/stop", computer);
  await page.getByTestId("open-computer-panel").click();
  await expect(page.getByText(/Booting up/)).toBeVisible();
  await expect.poll(connection).not.toBe("connected");
  boot();
  await expect(page.getByText(/Booting up/)).toHaveCount(0);
  await resume.click();
  await expect.poll(connection).toBe("connected");
  await page.getByTestId("computer-preview").hover();
  await page.getByTestId("computer-preview-open").click();
  await expect(page.getByTestId("computer-viewport")).toBeVisible();
  await expect.poll(connection).not.toBe("connected");
  await page.getByRole("button", { name: "Close computer" }).click();
  await expect(resume).toBeVisible();
});

test("away from its bot, the pill says the bot waits, and what it said is read once opened", async ({
  page,
}, testInfo) => {
  test.setTimeout(300_000);
  await signUpWithVoice(page, "scripted-relay");
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  const name = "Maximilien the Second of Montparnasse";
  await rpc(page, "bots/update", { botId: chief!.id, name });
  await createNamedBot(page, "Ana");
  await page.goto(`/app/${chief!.id}`);
  const pill = page.getByTestId("voice-pill");
  const list = page.locator("aside").first();
  const says = pill.getByText("is waiting for you");
  const unread = async () =>
    (await rpc<Bot[]>(page, "bots/list", undefined)).find((bot) => bot.id === chief!.id)!.unread;
  await page.getByTestId("open-voice").click();
  await expect.poll(async () => (await liveVoice(page)).connection).toBe("connected");

  const capturePill = async (state: string, suffix: string) => {
    for (const [shot, shown] of [
      ["long", "Mammoth Workshop of Wommelgem"],
      ["short", "Dan"],
    ] as const) {
      await rpc(page, "bots/update", { botId: chief!.id, name: shown });
      await page.setViewportSize({ width: 1440, height: 720 });
      await expect(
        pill.getByRole("button", { name: `${shown}${suffix}`, exact: true }),
      ).toBeVisible();
      for (const [size, width, height] of [
        ["-row", 1440, 720],
        ["", 1280, 720],
        ["-600", 600, 720],
        ["-phone", 390, 844],
        ["-375", 375, 812],
        ["-360", 360, 800],
      ] as const) {
        await page.setViewportSize({ width, height });
        const where = `${shown}, ${state}, ${width} wide`;
        await expectPillClear(page, where);
        await expectNameCut(page, shot !== "short", where);
        const box = (await pill.boundingBox())!;
        expect(box.width, where).toBeLessThanOrEqual(
          width < 480 ? width - 32 : width < 768 ? 400 : 440,
        );
        await captureBothThemes(page, testInfo, `detached-${state}-${shot}${size}`);
      }
      await page.setViewportSize({ width: 1280, height: 720 });
      await openUserSettings(page);
      await expectPillRaised(page, `${shown}, ${state}, over Settings`);
      await expectNameCut(page, shot !== "short", `${shown}, ${state}, over Settings`);
      await captureBothThemes(page, testInfo, `detached-${state}-${shot}-cover`);
      await page.keyboard.press("Escape");
    }
  };

  await list.getByRole("button", { name: "Ana" }).first().click();
  await providerSends(page, [
    { type: "speech" },
    { type: "turn", role: "person", turnId: "capital", text: "What is the capital of Italy?" },
    { type: "turn", role: "voice", text: "Rome." },
  ]);
  await expect.poll(unread).toBe(true);
  await capturePill("named", "");
  await rpc(page, "bots/update", { botId: chief!.id, name });
  expect(await unread()).toBe(true);
  await pill.getByRole("button", { name, exact: true }).click();
  await expect.poll(unread).toBe(false);

  await page.getByPlaceholder(`Message ${name}`).fill("which city should I use?");
  await page.keyboard.press("Enter");
  const answer = page.getByPlaceholder("Type your answer");
  await expect(answer).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("tab", { name: /^Your turn, 1/ })).toBeVisible();
  await expect(says).toHaveCount(0);

  await list.getByRole("button", { name: "Ana" }).first().click();
  await capturePill("waiting", " is waiting for you");
  const expectWhole = async (state: string) => {
    await rpc(page, "bots/update", { botId: chief!.id, name: "Maximilien" });
    await expect(
      pill.getByRole("button", { name: "Maximilien is waiting for you", exact: true }),
    ).toBeVisible();
    for (const width of [1440, 1280, 800]) {
      await page.setViewportSize({ width, height: 720 });
      await expectNameCut(page, false, `ten letters, ${state}, ${width} wide`);
    }
    await captureBothThemes(page, testInfo, `detached-${state}-ten-letters`);
  };
  await expectWhole("waiting");
  await rpc(page, "bots/update", { botId: chief!.id, name });
  await replaceLiveVoice(page, chief!.id);
  await expect(pill.getByRole("button", { name: "Resume" })).toBeVisible();
  await expect(pill.getByRole("button", { name: `${name} is waiting for you` })).toBeVisible();
  for (const [size, width, height] of [
    ["", 1280, 720],
    ["-phone", 390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expectNameCut(page, true, `paused, ${width} wide`);
    await captureBothThemes(page, testInfo, `detached-waiting-paused${size}`);
  }
  await expectWhole("waiting-paused");
  await page.setViewportSize({ width: 1280, height: 720 });
  await rpc(page, "bots/update", { botId: chief!.id, name: "Dan" });

  await pill.getByRole("button", { name: "Dan is waiting for you" }).click();
  await expect(page.locator("[data-voice-detached]")).toHaveCount(0);
  await expect(answer).toBeVisible();
  await expect(says).toHaveCount(0);
  // Until the thread is read, a still copy of it is shown, which takes no click.
  await answer.click();
  await answer.fill("Lisbon");
  await answer.press("Enter");
  await expect(answer).toHaveCount(0);
  await list.getByRole("button", { name: "Ana" }).first().click();
  await expect(says).toHaveCount(0);
  await expect(pill.getByRole("button", { name: "Dan", exact: true })).toBeVisible();
});

type Frame = { x: number; y: number; width: number };

/** Where the pill is drawn on every frame of a change, until it rests. */
async function pillFrames(
  page: Page,
  change: () => Promise<unknown>,
  turn?: () => Promise<unknown>,
) {
  await page.evaluate(() => {
    const frames: Frame[] = [];
    Object.assign(window, { pillFrames: frames });
    const draw = () => {
      const box = document.querySelector('[data-testid="voice-pill"]')?.getBoundingClientRect();
      if (box) frames.push({ x: box.x, y: box.y, width: box.width });
      if ((window as unknown as { pillFrames: Frame[] }).pillFrames === frames) {
        requestAnimationFrame(draw);
      }
    };
    draw();
  });
  const frames = () =>
    page.evaluate(() => (window as unknown as { pillFrames: Frame[] }).pillFrames);
  const [start] = await frames();
  await change();
  if (turn) {
    await expect
      .poll(async () => Math.abs((await frames()).at(-1)!.y - start!.y), { intervals: [20] })
      .toBeGreaterThan(20);
    await turn();
  }
  await restingPill(page);
  const seen = await frames();
  await page.evaluate(() => Object.assign(window, { pillFrames: null }));
  return seen;
}

const restingPill = (page: Page) =>
  page.evaluate(async () => {
    for (let still = 0; still < 10; still++) {
      await new Promise(requestAnimationFrame);
      const pill = document.querySelector('[data-testid="voice-pill"]');
      // The fade of a cut name follows its scroll, and never ends.
      const moving = pill
        ?.getAnimations({ subtree: true })
        .some(({ timeline }) => timeline === document.timeline);
      if (!pill || moving) still = 0;
    }
  });

function expectTravel(frames: Frame[], where: string) {
  const [from, to] = [frames[0]!, frames.at(-1)!];
  const across = [to.x - from.x, to.y - from.y] as const;
  const length = Math.hypot(...across);
  expect(length, where).toBeGreaterThan(20);
  const gone = frames.map(
    ({ x, y }) => ((x - from.x) * across[0] + (y - from.y) * across[1]) / length ** 2,
  );
  const steps = gone.slice(1).map((at, index) => Math.abs(at - gone[index]!));
  expect(Math.max(...steps), `${where}: the longest step`).toBeLessThan(0.25);
  expect(Math.min(...gone), where).toBeGreaterThan(-0.02);
  expect(Math.max(...gone), `${where}: past its place`).toBeLessThan(1.02);
}

/** The pill grows to its open width, whatever happens meanwhile. */
function expectOpening(frames: Frame[], where: string) {
  const widths = frames.map(({ width }) => width);
  const grown = widths.at(-1)! - widths[0]!;
  const steps = widths.slice(1).map((width, index) => width - widths[index]!);
  expect(grown, where).toBeGreaterThan(80);
  expect(Math.min(...steps), `${where}: it never shrinks`).toBeGreaterThan(-1);
  expect(Math.max(...steps), `${where}: the longest step`).toBeLessThan(grown / 4);
}

/** Presses `target` from within the page, on the frame where the pill is partly open. */
const pressWhileOpening = (target: Locator) =>
  target.evaluate(async (element: HTMLElement) => {
    const width = () =>
      document.querySelector('[data-testid="voice-pill"]')!.getBoundingClientRect().width;
    const closed = width();
    while (width() < closed + 20) await new Promise(requestAnimationFrame);
    element.click();
  });

async function endVoice(page: Page, whileOpening?: () => void) {
  if (!whileOpening) await restingPill(page);
  const ending = page.getByTestId("voice-pill").evaluate(async (pill, opens) => {
    const closed = pill.getBoundingClientRect().width;
    while (opens && pill.getBoundingClientRect().width < closed + 20) {
      await new Promise(requestAnimationFrame);
    }
    const from = pill.getBoundingClientRect();
    const title = pill.firstElementChild!.getBoundingClientRect().width;
    let titleMoved = 0;
    const cross = pill.querySelector<HTMLElement>('[aria-label="End voice"]')!;
    const face = pill.querySelector("button > *")!.getBoundingClientRect();
    const at = cross.getBoundingClientRect();
    const widths: number[] = [];
    let inReach = false;
    const room = () =>
      [...document.querySelectorAll('[role="dialog"], .rk-thread-mask, .rk-voice-row')]
        .map((element) => {
          const { y, height } = element.getBoundingClientRect();
          if (element.matches(".rk-thread-mask")) return getComputedStyle(element).paddingTop;
          return element.matches(".rk-voice-row") ? height : Math.round(y);
        })
        .join(" ");
    const kept = room();
    let narrowestWithRoom = from.width;
    const { liveVoice } = window as unknown as { liveVoice: { app: RTCPeerConnection } };
    const microphone = liveVoice.app.getSenders()[0]!.track!;
    cross.click();
    await new Promise(requestAnimationFrame);
    const listens = microphone.readyState === "live";
    for (;;) {
      await new Promise(requestAnimationFrame);
      const copy = document.querySelector("[data-voice-closing]");
      if (!copy) break;
      const box = copy.getBoundingClientRect();
      const [, right = 0, , left = 0] = (getComputedStyle(copy).clipPath.match(/-?[\d.]+px/g) ?? [])
        .slice(0, 4)
        .map(Number.parseFloat);
      const width = box.width - Math.max(0, right) - Math.max(0, left);
      widths.push(width);
      const drawn = copy.firstElementChild!.getBoundingClientRect().width;
      titleMoved = Math.max(titleMoved, Math.abs(drawn - title));
      if (room() === kept) narrowestWithRoom = Math.min(narrowestWithRoom, width);
      for (const button of copy.querySelectorAll("button")) button.focus();
      const under = document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2);
      inReach ||= copy.contains(document.activeElement) || Boolean(under?.closest("button, a"));
    }
    const roomLeft = room() !== kept;
    return {
      from: from.width,
      face: face.width,
      widths,
      inReach,
      listens,
      narrowestWithRoom,
      roomLeft,
      titleMoved,
    };
  }, Boolean(whileOpening));
  whileOpening?.();
  return ending;
}

test("the pill travels between its places, closes as the voice ends, only jumps with reduced motion, and a pause moves nothing", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await signUpWithVoice(page);
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  await createNamedBot(page, "Ana");
  await page.goto(`/app/${chief!.id}`);
  const pill = page.getByTestId("voice-pill");
  const resume = pill.getByRole("button", { name: "Resume" });
  const end = pill.getByRole("button", { name: "End voice" });
  const slow = await page.context().newCDPSession(page);
  await slow.send("Animation.enable");
  await slow.send("Animation.setPlaybackRate", { playbackRate: 0.25 });

  const startHeld = async () => {
    const answer = await holdOpening(page);
    await page.getByTestId("open-voice").click();
    await restingPill(page);
    return answer;
  };
  const answerCut = await startHeld();
  const cut = await endVoice(page, answerCut);
  expect(cut.widths[0], "ending as it opens").toBeCloseTo(cut.from, 0);
  expect(Math.max(...cut.widths), "ending as it opens").toBeLessThan(cut.from + 1);
  expect(cut.titleMoved, "ending as it opens").toBeLessThan(1);
  const answerLeft = await startHeld();
  const left = await pillFrames(page, async () => {
    const other = page.locator("aside").first().getByRole("button", { name: "Ana" }).first();
    const leaving = pressWhileOpening(other);
    answerLeft();
    await leaving;
  });
  expectOpening(left, "leaving as it opens");
  expectTravel(left, "leaving as it opens");
  await pill.getByRole("button", { name: chief!.name, exact: true }).click();

  const leave = async () => {
    if (page.viewportSize()!.width < 768) await page.getByRole("link", { name: "Back" }).click();
    else await page.locator("aside").first().getByRole("button", { name: "Ana" }).first().click();
  };
  const home = () => pill.getByRole("button", { name: chief!.name, exact: true }).click();
  const open = () => openUserSettings(page);
  const close = () => page.keyboard.press("Escape");
  const moves = [
    ["leaving", leave],
    ["a dialog opening", open],
    ["a dialog closing", close],
    ["returning", home],
  ] as const;
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await restingPill(page);
    for (const [move, go] of moves) {
      const frames = await pillFrames(page, go);
      // Alone on a phone, the pill already stands where a dialog leaves it room.
      if (width === 390 && move.startsWith("a dialog")) {
        expect(new Set(frames.map(({ x, y }) => `${x} ${y}`)).size, move).toBe(1);
      } else expectTravel(frames, `${move}, ${width} wide`);
    }
  }

  const start = async () => {
    await page.getByTestId("open-voice").click();
    await expect.poll(async () => (await liveVoice(page)).connection).toBe("connected");
    await expect(pill.getByTestId("voice-bars"), "the pill is open").toBeVisible();
  };
  const ends = [
    ["in the header", async () => {}],
    ["detached", leave],
    ["over a dialog", () => leave().then(open)],
  ] as const;
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const [place, go] of ends) {
      await go();
      const where = `ending ${place}, ${width} wide`;
      const ending = await endVoice(page);
      const { from, face, widths, inReach, listens } = ending;
      expect(listens, where).toBe(false);
      expect(widths[0], where).toBeCloseTo(from, 0);
      expect(
        widths.filter((seen) => seen < from - 10 && seen > face + 10).length,
        where,
      ).toBeGreaterThan(3);
      expect(Math.min(...widths), where).toBeLessThan(face + 8);
      expect(inReach, where).toBe(false);
      expect(ending.narrowestWithRoom, `${where}: the page waits`).toBeLessThan(face + 8);
      expect(ending.roomLeft, where).toBe(place !== "in the header");
      await expect(pill).toHaveCount(0);
      if (place === "over a dialog") await close();
      await page.goto(`/app/${chief!.id}`);
      await start();
    }
  }
  const closing = page.locator("[data-voice-closing]");
  await end.click();
  await expect(closing).toHaveCount(1);
  await page.getByTestId("open-voice").click();
  // Read once: a retry would outlast the closing and pass without the restart stopping it.
  expect(await closing.count()).toBe(0);
  await expect.poll(async () => (await liveVoice(page)).connection).toBe("connected");

  await page.setViewportSize({ width: 1440, height: 844 });
  await leave();
  await restingPill(page);
  const turned = await pillFrames(page, open, close);
  const steps = turned.slice(1).map(({ x, y }, index) => {
    return Math.hypot(x - turned[index]!.x, y - turned[index]!.y);
  });
  expect(Math.max(...steps), "turned back midway: the longest step").toBeLessThan(45);
  expect(turned.at(-1)).toEqual(turned[0]);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await home();
  for (const [move, go] of moves) {
    const places = new Set((await pillFrames(page, go)).map(({ x, y }) => `${x} ${y}`));
    expect(places.size, `${move}, reduced motion`).toBe(2);
  }

  expect((await endVoice(page)).widths, "ending with reduced motion").toEqual([]);
  await start();

  await leave();
  await expect(page.locator("[data-voice-detached]")).toBeVisible();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await restingPill(page);
    const listening = [await pill.boundingBox(), await end.boundingBox()];
    await replaceLiveVoice(page, chief!.id);
    await expect(resume).toBeVisible();
    expect([await pill.boundingBox(), await end.boundingBox()]).toEqual(listening);
    if (width === 390) break;
    const light = page.getByTestId("voice-light");
    await expect(light).toHaveCount(0);
    const answer = await holdOpening(page);
    await resume.click();
    await expect(pill.getByRole("button", { name: "Mute microphone" })).toBeVisible();
    expect(await light.count(), "resumed from another page").toBe(0);
    answer();
    await expect(page.getByTestId("voice-bars")).toBeVisible();
  }
  await home();
  await expect(resume).toBeFocused();
});

test("the detached pill floats over a scrolled conversation", async ({ page }, testInfo) => {
  await signUpWithVoice(page);
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  const otherId = await createNamedBot(page, "Ana");
  await showThread(
    page,
    Array.from({ length: 30 }, (_, index) => ({
      id: `line-${index}`,
      ts: at(index),
      type: "bot.text" as const,
      botId: otherId,
      payload: {
        blocks: [{ kind: "text", text: `Line ${index}: ${"a long answer ".repeat(12)}` }],
      },
    })),
    { run: null },
  );
  const list = page.locator("aside").first();
  await list.getByRole("button", { name: chief!.name }).first().click();
  await page.getByTestId("open-voice").click();
  await expect.poll(async () => (await liveVoice(page)).connection).toBe("connected");
  await list.getByRole("button", { name: "Ana" }).first().click();
  await expect(page.locator("[data-voice-detached]")).toBeVisible();
  await expect(page.getByText("Line 29:")).toBeVisible();
  for (const [width, shot] of [
    [1440, "detached-scrolled"],
    [1280, "detached-scrolled-row"],
  ] as const) {
    await page.setViewportSize({ width, height: 720 });
    await expectPillClear(page, `scrolled thread, ${width} wide`);
    await captureBothThemes(page, testInfo, shot);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expectPillClear(page, "phone, scrolled thread");
  await captureBothThemes(page, testInfo, "detached-phone-scrolled");
});

/** What the page asks a window to draw, in a second. Returns the count. */
async function countFrames(floating: Page) {
  await floating.evaluate(() => {
    const request = window.requestAnimationFrame.bind(window);
    Object.assign(window, { asked: 0 });
    window.requestAnimationFrame = (draw) => {
      (window as unknown as { asked: number }).asked += 1;
      return request(draw);
    };
  });
  return () =>
    floating.evaluate(async () => {
      const counted = window as unknown as { asked: number };
      const before = counted.asked;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return counted.asked - before;
    });
}

/** The macOS app's part: it opens the pill's window, and shows it when told. */
async function floatOnMac(page: Page) {
  await page.addInitScript(() => {
    const sizes: [number, number][] = [];
    const voicePill = {
      name: async () => "floating-pill",
      resize: async (...size: [number, number]) => void sizes.push(size),
      openApp: async () => {},
      onShown: (tell: (shown: boolean) => void) => {
        Object.assign(window, { tell });
        return () => {};
      },
    };
    const other = () => new Promise(() => {});
    const tangowDesktop = {
      platform: "darwin",
      window: { state: other },
      oauth: { onCallback: () => () => {} },
      update: { state: other },
      voicePill,
    };
    Object.assign(window, { sizes, tangowDesktop });
  });
  return {
    /** Every size the page asked for its window, in order. */
    sizes: () => page.evaluate(() => (window as unknown as { sizes: [number, number][] }).sizes),
    comeToFront: (shown: boolean) =>
      page.evaluate(
        (now) => (window as unknown as { tell: (shown: boolean) => void }).tell(now),
        shown,
      ),
  };
}

const drags = (target: Locator) =>
  target.evaluate((element) => getComputedStyle(element).getPropertyValue("app-region"));

test("on the Mac, the pill also floats in a window of its own", async ({ page }, testInfo) => {
  const { sizes, comeToFront } = await floatOnMac(page);
  await signUpWithVoice(page);
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  const shown: number[] = [];
  for (const [length, name] of [
    ["short", "Ana"],
    ["long", "Maximilien the Second of Montparnasse and of the Lower Seine"],
  ] as const) {
    await rpc(page, "bots/update", { botId: chief!.id, name });
    await page.reload();
    const opening = page.waitForEvent("popup");
    await page.getByTestId("open-voice").click();
    const floating = await opening;
    await floating.setViewportSize({ width: 472, height: 56 });
    const framesInASecond = await countFrames(floating);
    const pill = floating.getByTestId("voice-pill");
    await expect.poll(async () => (await liveVoice(page)).connection).toBe("connected");
    expect(await framesInASecond()).toBe(0);
    await comeToFront(true);
    await expect(pill.getByTestId("voice-bars")).toBeVisible();
    expect(await framesInASecond()).toBeGreaterThan(20);
    await comeToFront(false);
    expect(await framesInASecond()).toBe(0);
    // As when another app covers Tangow: its own page gets no more frames.
    await page.evaluate(() => Object.assign(window, { requestAnimationFrame: () => 0 }));
    await comeToFront(true);
    const face = pill.locator(".tangow-clay-face");
    const still = await face.innerHTML();
    await expect.poll(() => face.innerHTML(), { timeout: 15_000 }).not.toBe(still);
    await hear(page, "voice");
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(floating.locator("html")).toHaveAttribute("data-theme", colorScheme);
      await restingPill(floating);
      await captureScreenshot(floating, testInfo, `floating-${length}-${colorScheme}`, "allow");
    }
    await page.emulateMedia({ colorScheme: "light" });
    const box = (await pill.boundingBox())!;
    expect(box.height).toBe(36);
    expect(box.x + box.width / 2).toBeCloseTo(236, 0);
    await expect
      .poll(async () => (await sizes()).at(-1)!.map(Math.round))
      .toEqual([Math.round(box.width + 32), 56]);
    shown.push(box.width);
    expect(await drags(pill.getByText(name).locator(".."))).toBe("drag");
    expect(await drags(pill.getByRole("button", { name, exact: true }))).toBe("no-drag");
    expect(await drags(pill.getByRole("button", { name: "End voice" }))).toBe("no-drag");

    await pill.getByRole("button", { name: "Mute microphone" }).click();
    expect((await liveVoice(page)).microphone).toBe(false);
    const closed = floating.waitForEvent("close");
    await pill.getByRole("button", { name: "End voice" }).click();
    await closed;
    await expect(page.getByTestId("voice-pill")).toHaveCount(0);
  }
  expect(shown[0]).toBeLessThan(shown[1]!);
  expect(shown[1]).toBe(440);
});

test("on the Mac, a silent bot's reply opens its card over the other apps alone", async ({
  page,
}, testInfo) => {
  await answerScriptedVoice(page);
  await page.addInitScript(() => localStorage.setItem("tangow:voice-silent", "1"));
  const { sizes, comeToFront } = await floatOnMac(page);
  await signup(page, `voice-floats-${Date.now()}@tangow.test`, "password12", "Voice Floats");
  await completeOnboarding(page);
  await rpc(page, "voice/connect", { provider: "scripted-relay", apiKey: "fake-relay-voice-key" });
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  await rpc(page, "bots/update", { botId: chief!.id, name: "Dan" });
  await createNamedBot(page, "Ana");
  await page.goto(`/app/${chief!.id}`);
  const opening = page.waitForEvent("popup");
  await page.getByTestId("open-voice").click();
  const floating = await opening;
  await floating.setViewportSize({ width: 472, height: 232 });
  await expect.poll(async () => (await liveVoice(page)).connection).toBe("connected");
  await page.locator("aside").first().getByRole("button", { name: "Ana" }).first().click();
  await hear(page, "silence");
  const inPage = page.getByTestId("voice-pill").locator("p");
  const pill = floating.getByTestId("voice-pill");
  const text = pill.locator("p");
  await comeToFront(true);
  await expect(pill.getByTestId("voice-bars")).toBeVisible();
  // As when another app covers Tangow: its own page gets no more frames.
  await page.evaluate(() => Object.assign(window, { requestAnimationFrame: () => 0 }));

  const sentence = "Marc can start on Tuesday and needs your go-ahead before Friday evening. ";
  for (const [length, times, height] of [
    ["line", 1, 132],
    ["long", 9, 232],
  ] as const) {
    await providerSends(page, [
      { type: "speech" },
      { type: "turn", role: "person", turnId: length, text: "And then?" },
      { type: "saying", text: sentence.repeat(times).trim() },
    ]);
    await expect(text).toHaveText(sentence.repeat(times).trim());
    await expect(inPage).toHaveCount(0);
    await expect.poll(async () => (await sizes()).at(-1)).toEqual([472, height]);
    if (length === "line") {
      const between = (await sizes()).filter(([, asked]) => asked > 56 && asked < height - 4);
      expect(between, "its room comes before it grows").toEqual([]);
    }
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(floating.locator("html")).toHaveAttribute("data-theme", colorScheme);
      await expect(text, "a new theme keeps the card open").toBeVisible();
      await restingPill(floating);
      expect((await pill.boundingBox())!.height).toBe(height - 20);
      await captureScreenshot(
        floating,
        testInfo,
        `floating-card-${length}-${colorScheme}`,
        "allow",
      );
    }
    await providerSends(page, [{ type: "turn", role: "voice", text: sentence }]);
  }
  expect(await drags(text)).toBe("no-drag");
  expect(await drags(pill.getByText("Dan", { exact: true }).locator(".."))).toBe("drag");
  await comeToFront(false);
  await expect(inPage, "back in Tangow, its own pill takes the card").toBeVisible();
  await comeToFront(true);
  await expect(inPage).toHaveCount(0);
  await providerSends(page, [{ type: "speech" }]);
  await expect(text).toHaveCount(0);
  await expect.poll(async () => (await sizes()).at(-1)![1]).toBe(56);
});

test("voice mode holds the microphone while a password is asked", async ({ page }, testInfo) => {
  await signUpWithVoice(page);
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  const block = { kind: "ask", text: "What is the password?", input: "secret", status: "pending" };
  await showThread(
    page,
    [
      {
        id: "secret",
        ts: at(1),
        type: "assistant.ask",
        botId: chief!.id,
        runId: "run",
        payload: { block },
      },
    ],
    { run: null },
  );
  await page.getByTestId("open-voice").click();
  await expect.poll(() => liveVoice(page)).toEqual({ connection: "connected", microphone: false });
  const mute = page.getByRole("button", { name: "Mute microphone" });
  await expect(mute).toBeDisabled();
  await mute.hover();
  await mute.evaluate((element) => Promise.all(element.getAnimations().map((a) => a.finished)));
  await expect(mute).toHaveCSS("opacity", "0.5");
  await captureBothThemes(page, testInfo, "voice-held");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureBothThemes(page, testInfo, "voice-held-phone");
});

test("the thread marks what the voice answered alone, and only that", async ({
  page,
}, testInfo) => {
  await signUpWithVoice(page);
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  const said = (
    minute: number,
    from: "person" | "bot" | "voice",
    text: string,
    spoken = false,
  ) => ({
    id: `said-${minute}`,
    ts: at(minute),
    type: from === "person" ? ("user.message" as const) : ("bot.text" as const),
    ...(from !== "person" && { botId: chief!.id }),
    payload: {
      blocks: [{ kind: "text", text }],
      ...(from === "person" && { source: "app" }),
      ...((from === "voice" || spoken) && { voice: true }),
    },
  });
  await showThread(
    page,
    [
      said(1, "person", "Draft a two-day plan for Lisbon."),
      said(2, "bot", "Done. Day one covers Alfama and Graça, day two Belém."),
      said(3, "person", "What is the weather like there in October?", true),
      said(4, "voice", "Mild, around twenty degrees, with a few showers."),
      said(5, "person", "And what is a pastel de nata?", true),
      said(
        6,
        "voice",
        "It is a small custard tart with a crisp, flaky crust and a scorched top. Monks in Belém made the first ones before the nineteenth century. People eat them warm, often with cinnamon, and usually standing at the counter with a coffee.",
      ),
    ],
    { run: null },
  );
  const marks = page.getByRole("img", { name: "Voice", exact: true });
  await expect(marks).toHaveCount(2);
  const bubbles = page.getByTestId("message-bot-bubble");
  await expect(bubbles.getByRole("img")).toHaveCount(0);
  const boxOf = async (locator: Locator) => (await locator.boundingBox())!;
  const [plain, spoken, mark, words, next] = await Promise.all([
    boxOf(bubbles.nth(0)),
    boxOf(bubbles.nth(1)),
    boxOf(marks.first()),
    boxOf(bubbles.nth(1).getByText("Mild, around")),
    boxOf(page.getByTestId("message-user-bubble").nth(2)),
  ]);
  expect(spoken.height).toBe(plain.height);
  expect(mark.x).toBeCloseTo(words.x);
  expect(mark.y - (spoken.y + spoken.height)).toBeCloseTo(6);
  expect(next.y - (mark.y + mark.height)).toBeCloseTo(14);
  await captureBothThemes(page, testInfo, "voice-replies");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(marks).toHaveCount(2);
  await captureBothThemes(page, testInfo, "voice-replies-phone");
});

test("a key saved in Connections opens a voice that the app carries to the bot and back", async ({
  page,
}, testInfo) => {
  await answerScriptedVoice(page);
  await signup(page, `live-relay-${Date.now()}@tangow.test`, "password12", "Live Relay");
  await completeOnboarding(page);
  const disc = page.getByTestId("open-voice");

  const settings = await openUserSettings(page, "providers");
  const providers = settings.getByRole("region", { name: "Voice", exact: true });
  await providers.getByRole("button", { name: "Relay fixture" }).click();
  await settings.getByPlaceholder("Paste your API key").fill("fake-relay-voice-key");
  await settings.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(providers.getByText("Connected", { exact: true })).toBeVisible();
  const gemini = providers.getByRole("button", { name: "Google Gemini Voice mode", exact: true });
  await gemini.scrollIntoViewIfNeeded();
  await captureBothThemes(page, testInfo, "providers-gemini");
  await page.setViewportSize({ width: 390, height: 844 });
  await settings.getByRole("button", { name: "Connections", exact: true }).click();
  await gemini.scrollIntoViewIfNeeded();
  await captureBothThemes(page, testInfo, "providers-gemini-phone");
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.keyboard.press("Escape");

  await disc.click();
  await expect.poll(() => liveVoice(page)).toEqual({ connection: "connected", microphone: true });
  // Another service chosen meanwhile, from another window, is for the next voice.
  await rpc(page, "voice/connect", { provider: "scripted", apiKey: "fake-scripted-voice-key" });
  await rpc(page, "voice/setLive", { provider: "scripted" });
  const pill = page.getByTestId("voice-pill");
  const bars = page.getByTestId("voice-bars");
  const mute = pill.getByRole("button", { name: "Mute microphone" });
  const barColor = () => bars.evaluate((row) => getComputedStyle(row).color);
  const tallestBar = () =>
    bars.evaluate((row) =>
      Math.max(...[...row.children].map((bar) => bar.getBoundingClientRect().height)),
    );
  /** The tallest bar at its lowest: the bars never rest as dots in that second. */
  const lowestInASecond = () =>
    bars.evaluate(async (row) => {
      let lowest = Infinity;
      for (const end = performance.now() + 1_000; performance.now() < end; ) {
        await new Promise(requestAnimationFrame);
        const heights = [...row.children].map((bar) => bar.getBoundingClientRect().height);
        lowest = Math.min(lowest, Math.max(...heights));
      }
      return lowest;
    });
  const HIGHEST_WAVE = 12;
  await hear(page, "silence");
  const ink = await barColor();
  await restingPill(page);
  const resting = await pill.boundingBox();
  await hear(page, "voice");
  await expect.poll(tallestBar).toBe(20);
  expect(await barColor()).toBe(ink);
  await providerSends(page, [{ type: "speech" }]);
  const heardOut = lowestInASecond();
  await hear(page, "silence");
  expect(await heardOut, "the bars wait for the wave").toBeGreaterThan(5);
  await expect.poll(barColor, "it heard the person").not.toBe(ink);
  await expect.poll(tallestBar).toBeGreaterThanOrEqual(6);
  expect(await lowestInASecond()).toBeGreaterThanOrEqual(6);
  expect(await pill.boundingBox()).toEqual(resting);
  await captureBothThemes(page, testInfo, "voice-thinking");
  await providerSends(page, [{ type: "speech" }]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(tallestBar).toBe(12);
  await captureBothThemes(page, testInfo, "voice-thinking-reduced-motion");
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await page.setViewportSize({ width: 390, height: 844 });
  await providerSends(page, [{ type: "speech" }]);
  await expect.poll(tallestBar).toBeGreaterThanOrEqual(6);
  await captureBothThemes(page, testInfo, "voice-thinking-phone");
  await page.setViewportSize({ width: 1280, height: 720 });

  await providerSends(page, [{ type: "speech" }]);
  await expect.poll(tallestBar).toBeGreaterThanOrEqual(6);
  const passage = lowestInASecond();
  await botSpeaks(page, true);
  expect(await passage, "its voice lifts the bars from the wave").toBeGreaterThan(5);
  await expect.poll(tallestBar).toBeGreaterThan(HIGHEST_WAVE);
  await captureBothThemes(page, testInfo, "voice-bot-speaks");
  await mute.click();
  await expect
    .poll(tallestBar, "its voice shows over a closed microphone")
    .toBeGreaterThan(HIGHEST_WAVE);
  expect(await pill.boundingBox()).toEqual(resting);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(tallestBar).toBe(12);
  expect(await barColor()).not.toBe(ink);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await botSpeaks(page, false);
  await mute.click();
  await expect.poll(barColor).toBe(ink);
  await expect.poll(tallestBar).toBe(3);

  const words = { turnId: "turn", text: "Water the ferns" };
  await providerSends(page, [
    { type: "speech" },
    { type: "turn", role: "person", ...words },
    { type: "request", id: "call", ...words },
  ]);
  await expect(page.getByTestId("message-user-bubble")).toHaveText(words.text);
  await expect
    .poll(() => providerReceived(page), { timeout: 30_000 })
    .toEqual([{ id: "call", text: expect.stringMatching(/done/i) }]);
  await expect.poll(barColor, "the answer is written, not yet spoken").not.toBe(ink);
  await expect.poll(tallestBar).toBeGreaterThanOrEqual(6);
  await botSpeaks(page, true);
  await expect.poll(tallestBar).toBeGreaterThan(HIGHEST_WAVE);
  expect((await liveVoice(page)).connection).toBe("connected");
});

/** The shared capture waits once, but a colour inherited from a fading row starts to fade after it. */
async function captureSettled(page: Page, testInfo: TestInfo, name: string) {
  await page.mouse.move(0, 0);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.evaluate(async (theme) => {
      const moving = () =>
        document.documentElement.dataset.theme !== theme ||
        document
          .getAnimations()
          .some(
            ({ playState, effect }) =>
              playState === "running" && Number.isFinite(effect?.getComputedTiming().endTime),
          );
      for (let still = 0; still < 3; still = moving() ? 0 : still + 1)
        await new Promise(requestAnimationFrame);
    }, colorScheme);
    await captureScreenshot(page, testInfo, `${name}-${colorScheme}`, "allow");
  }
  await page.emulateMedia({ colorScheme: "light" });
}

async function expectCaptionOverRows(caption: Locator) {
  const box = await caption.evaluate((heading) => {
    const list = heading.closest("section")!;
    const name = list.querySelector("button span:not(:has(*))")!;
    const text = document.createRange();
    text.selectNodeContents(heading);
    const edge = (rect: DOMRect) => [rect.left, rect.right].map(Math.round);
    return {
      caption: edge(text.getBoundingClientRect()),
      name: edge(name.getBoundingClientRect()),
      list: edge(list.getBoundingClientRect()),
      overflow: heading.scrollWidth - heading.clientWidth,
    };
  });
  expect(box.caption[0], JSON.stringify(box)).toBe(box.name[0]);
  expect(box.caption[1]).toBeLessThanOrEqual(box.list[1]! - (box.name[0]! - box.list[0]!));
  expect(box.overflow).toBe(0);
}

test("with no service, the voice button leads through connecting one to that bot's voice", async ({
  page,
}, testInfo) => {
  await answerScriptedVoice(page);
  await signup(page, `first-voice-${Date.now()}@tangow.test`, "password12", "First Voice");
  await completeOnboarding(page);
  const longName = "Captain Barnacle of the Whispering Tide Pools";
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  const longId = await createNamedBot(page, longName);
  await page.goto(`/app/${chief!.id}`);
  const disc = page.getByTestId("open-voice");
  const pill = page.getByTestId("voice-pill");
  const settings = page.getByTestId("user-settings");
  const caption = settings.getByTestId("voice-page").getByRole("heading");
  const phone = { width: 390, height: 844 };
  const desktop = { width: 1280, height: 720 };

  async function captureList(name: string, words: string) {
    for (const size of [desktop, phone]) {
      await page.setViewportSize(size);
      await disc.click();
      await expect(caption).toHaveText(words);
      await expectCaptionOverRows(caption);
      const width = size === phone ? "-phone" : "";
      await captureSettled(page, testInfo, `voice-first-time-${name}${width}`);
      await page.keyboard.press("Escape");
      await expect(settings).toHaveCount(0);
    }
    await page.setViewportSize(desktop);
  }
  async function connect(service: string) {
    await settings.getByRole("button", { name: `${service} API key`, exact: true }).click();
    await settings.getByPlaceholder("Paste your API key").fill("fake-first-voice-key");
    await settings.getByRole("button", { name: "Connect", exact: true }).click();
  }

  await captureList("english", "Choose a service to talk to Chief");
  await page.evaluate(() => localStorage.setItem("tangow.uiLocale", "fr"));
  await page.reload();
  await captureList("french", "Choisissez un service pour parler à\u00a0Chief");
  await page.goto(`/app/${longId}`);
  await captureList("french-long", `Choisissez un service pour parler à\u00a0${longName}`);
  await page.evaluate(() => localStorage.setItem("tangow.uiLocale", "en"));
  await page.goto(`/app/${chief!.id}`);

  const kept = () =>
    page.evaluate(() => JSON.stringify([location.href, localStorage, sessionStorage]));
  await expect(disc).toBeVisible();
  const before = await kept();
  await disc.click();
  await settings.getByRole("button", { name: "Relay fixture API key", exact: true }).click();
  expect(await kept()).toBe(before);
  await page.keyboard.press("Escape");
  await openUserSettings(page, "voice");
  await settings.getByRole("button", { name: "Voice mode Choose", exact: true }).click();
  await expect(settings.getByRole("button", { name: /^Relay fixture/ })).toBeVisible();
  await expect(caption).toHaveCount(0);
  await connect("Relay fixture");
  await expect(settings.getByRole("button", { pressed: true })).toHaveAccessibleName(
    "Relay fixture",
  );
  await expect(settings.getByRole("button", { name: "Back", exact: true })).toBeFocused();
  await captureSettled(page, testInfo, "voice-connected-from-settings");
  await page.keyboard.press("Escape");
  await expect(disc).toBeVisible();
  await expect(pill).toHaveCount(0);
  expect(await liveVoice(page)).toEqual({});
  await rpc(page, "voice/disconnect", { provider: "scripted-relay" });
  await page.reload();

  await page.setViewportSize(phone);
  await disc.click();
  await connect("Relay fixture");
  await expect(settings).toHaveCount(0);
  await expect(pill).toBeVisible();
  await expect.poll(() => liveVoice(page)).toEqual({ connection: "connected", microphone: true });
  await expect.poll(() => botIsHeard(page)).toBe(true);
  await expect(page).toHaveURL(new RegExp(`/app/${chief!.id}$`));
  await captureSettled(page, testInfo, "voice-first-time-started-phone");
});

async function expectNoticePlaced(page: Page, notice: Locator, where: string) {
  const boxOf = async (locator: Locator) => (await locator.boundingBox())!;
  await expect
    .poll(async () => {
      const [line, composer] = await Promise.all([
        boxOf(notice),
        boxOf(page.getByTestId("composer-bar")),
      ]);
      return composer.y - (line.y + line.height);
    }, where)
    .toBeGreaterThanOrEqual(8);
  const header = page.getByTestId("voice-pill").or(page.getByTestId("bot-settings-trigger"));
  const [line, pill, composer] = await Promise.all([
    boxOf(notice),
    boxOf(header.first()),
    boxOf(page.getByTestId("composer-bar")),
  ]);
  expect(line.y - (pill.y + pill.height), where).toBeGreaterThanOrEqual(8);
  expect(line.x, where).toBeGreaterThanOrEqual(composer.x);
  expect(line.x + line.width, where).toBeLessThanOrEqual(composer.x + composer.width);
  expect(await notice.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  expect(await notice.evaluate((element) => element.nextElementSibling)).toBeNull();
}

test("the first voice says where it goes, until the bot's first reply", async ({
  page,
}, testInfo) => {
  await answerScriptedVoice(page);
  await signup(page, `voice-notice-${Date.now()}@tangow.test`, "password12", "Voice Notice");
  await completeOnboarding(page);
  await rpc(page, "voice/connect", { provider: "scripted-relay", apiKey: "fake-relay-voice-key" });
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  const sent: string[] = [];
  page.on("request", (request) => sent.push(request.postData() ?? ""));
  const disc = page.getByTestId("open-voice");
  const end = page.getByTestId("voice-pill").getByRole("button").last();
  const notice = page.getByRole("status").filter({ hasText: /Relay Labs|Scripted/ });
  const connection = async () => (await liveVoice(page)).connection;

  for (const [locale, name, text] of [
    ["en", "Dan", "Your voice and Dan’s replies go through Relay Labs."],
    ["fr", "Dan", "Votre voix et les réponses de Dan passent par Relay Labs."],
    [
      "fr",
      "Maximilien de la Tour",
      "Votre voix et les réponses de Maximilien de la Tour passent par Relay Labs.",
    ],
    ["en", "Dan", "Your voice and Dan’s replies go through Relay Labs."],
  ] as const) {
    await rpc(page, "bots/update", { botId: chief!.id, name });
    await page.evaluate((value) => localStorage.setItem("tangow.uiLocale", value), locale);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.reload();
    // Held open, as while the browser asks for the microphone.
    let answer = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route("**/rpc/voice/live", (route) => answered.then(() => route.continue()), {
      times: 1,
    });
    await disc.click();
    await expect(notice).toHaveText(text);
    expect(await connection()).toBeUndefined();
    answer();
    await expect.poll(connection).toBe("connected");
    const shot = `voice-notice-${locale}${name === "Dan" ? "" : "-long-name"}`;
    await expectNoticePlaced(page, notice, shot);
    await captureBothThemes(page, testInfo, shot);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoticePlaced(page, notice, `${shot}, phone`);
    await captureBothThemes(page, testInfo, `${shot}-phone`);
  }
  await end.click();
  await expect(notice).toHaveCount(0);

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.reload();
  await disc.click();
  await expect(notice).toBeVisible();
  await expect.poll(connection).toBe("connected");
  const words = { turnId: "turn", text: "Water the ferns" };
  await providerSends(page, [
    { type: "speech" },
    { type: "turn", role: "person", ...words },
    { type: "request", id: "call", ...words },
  ]);
  await expect(page.getByTestId("message-user-bubble")).toHaveText(words.text);
  await expect(page.getByTestId("message-bot-bubble").last()).toContainText(/done/i, {
    timeout: 30_000,
  });
  await expect(notice).toHaveCount(0);
  await captureBothThemes(page, testInfo, "voice-notice-gone");

  await end.click();
  await page.reload();
  await disc.click();
  await expect.poll(connection).toBe("connected");
  await expect(notice).toHaveCount(0);

  await rpc(page, "voice/connect", { provider: "scripted", apiKey: "fake-scripted-voice-key" });
  await rpc(page, "voice/setLive", { provider: "scripted" });
  await page.setViewportSize({ width: 390, height: 844 });
  await showThread(
    page,
    Array.from({ length: 20 }, (_, index) => ({
      id: `line-${index}`,
      ts: at(index),
      type: "bot.text" as const,
      botId: chief!.id,
      payload: {
        blocks: [{ kind: "text", text: `Line ${index}: ${"a long answer ".repeat(12)}` }],
      },
    })),
    { run: null },
  );
  await expect(page.getByText("Line 19:")).toBeInViewport();
  await page.getByTestId("transcript").hover();
  await page.mouse.wheel(0, -900);
  await expect(page.getByText("Line 19:")).not.toBeInViewport();
  await disc.click();
  await expect(notice).toHaveText("Your voice and Dan’s replies go through Scripted.");
  await expect.poll(connection).toBe("connected");
  await expectNoticePlaced(page, notice, "long thread, phone");
  await captureBothThemes(page, testInfo, "voice-notice-long-thread-phone");
  await page.setViewportSize({ width: 1280, height: 720 });
  await expectNoticePlaced(page, notice, "long thread");
  await captureBothThemes(page, testInfo, "voice-notice-long-thread");
  expect(sent.filter((body) => /go through|passent par/.test(body))).toEqual([]);
});

test("a silent bot writes what its voice says, in its conversation and away from it", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await answerScriptedVoice(page);
  await signup(page, `voice-silent-${Date.now()}@tangow.test`, "password12", "Voice Silent");
  await completeOnboarding(page);
  await rpc(page, "voice/connect", { provider: "scripted-relay", apiKey: "fake-relay-voice-key" });
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  await rpc(page, "bots/update", { botId: chief!.id, name: "Dan" });
  await createNamedBot(page, "Ana");
  await page.goto(`/app/${chief!.id}`);
  const silence = page.getByRole("button", { name: "Mute Dan" });
  const bubbles = page.getByTestId("message-bot-bubble");
  const asked = page.getByTestId("message-user-bubble");
  const tallestBar = () =>
    page
      .getByTestId("voice-bars")
      .evaluate((row) =>
        Math.max(...[...row.children].map((bar) => bar.getBoundingClientRect().height)),
      );
  await page.getByTestId("open-voice").click();
  await expect.poll(() => liveVoice(page)).toEqual({ connection: "connected", microphone: true });
  expect(await botIsMuted(page)).toBe(false);
  await captureBothThemes(page, testInfo, "voice-loud");
  await silence.click();
  await expect(silence).toHaveAttribute("aria-pressed", "true");
  expect(await botIsMuted(page)).toBe(true);
  await hear(page, "silence");
  const before = await bubbles.count();

  const question = "Did Marc answer about the date?";
  const answer = "Yes, last night. Marc offers to start on Tuesday and waits for your go-ahead.";
  await providerSends(page, [
    { type: "speech" },
    { type: "turn", role: "person", turnId: "asked", text: question },
    { type: "saying", text: answer.slice(0, 48) },
  ]);
  await botSpeaks(page, true);
  await expect(bubbles).toHaveCount(before + 1);
  await expect(bubbles.last()).toHaveText(answer.slice(0, 48));
  await expect.poll(tallestBar, "the bars rest while it writes").toBe(3);
  await captureBothThemes(page, testInfo, "voice-silent-writes");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureBothThemes(page, testInfo, "voice-silent-writes-phone");
  await page.setViewportSize({ width: 1280, height: 720 });
  await providerSends(page, [
    { type: "saying", text: answer },
    { type: "turn", role: "voice", text: answer },
  ]);
  await expect(asked).toHaveText(question);
  await expect(bubbles).toHaveCount(before + 1);
  await expect(bubbles.last()).toHaveText(answer);
  await captureBothThemes(page, testInfo, "voice-silent-saved");
  const unread = async () =>
    (await rpc<Bot[]>(page, "bots/list", undefined)).find((bot) => bot.id === chief!.id)!.unread;
  await expect.poll(unread, "its open conversation reads it").toBe(false);

  const pill = page.getByTestId("voice-pill");
  const list = page.locator("aside").first();
  const wider = pill.getByRole("button", { name: "Open the conversation with Dan" });
  const sizes = [
    ["", 1280, 720],
    ["-phone", 390, 844],
  ] as const;
  async function reads(text: string, shot: string, long = false) {
    for (const [size, width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await providerSends(page, [
        { type: "speech" },
        { type: "turn", role: "person", turnId: `${shot}${size}`, text: "And then?" },
        { type: "saying", text },
      ]);
      await expect(pill.locator("p")).toHaveText(text);
      await expect(wider).toHaveCount(long ? 1 : 0);
      await captureBothThemes(page, testInfo, `voice-card-${shot}${size}`);
      await providerSends(page, [{ type: "turn", role: "voice", text }]);
    }
  }
  await list.getByRole("button", { name: "Ana" }).first().click();
  await captureBothThemes(page, testInfo, "voice-silent-away");
  await expect(pill.locator("p"), "it was read in its conversation").toHaveCount(0);
  await reads("Done. It is in your notes.", "line");
  await expect.poll(unread).toBe(true);
  const sentence = "Marc can start on Tuesday and needs your go-ahead before Friday evening. ";
  await reads(sentence.repeat(4).trim(), "lines");
  await reads(sentence.repeat(9).trim(), "long", true);
  await providerSends(page, [{ type: "speech" }]);
  await expect(pill.locator("p")).toHaveCount(0);

  await page.setViewportSize({ width: 1280, height: 720 });
  await pill.getByRole("button", { name: "Dan", exact: true }).click();
  await page.getByPlaceholder("Message Dan").fill("which city should I use?");
  await page.keyboard.press("Enter");
  await expect(page.getByPlaceholder("Type your answer")).toBeVisible({ timeout: 30_000 });
  await list.getByRole("button", { name: "Ana" }).first().click();
  await expect(pill.locator("p")).toHaveText(/city/);
  for (const [name, shot] of [
    ["Dan", "question"],
    ["Mammoth Workshop of Wommelgem and Beyond", "question-long-name"],
  ] as const) {
    await rpc(page, "bots/update", { botId: chief!.id, name });
    await expect(pill.getByRole("button", { name, exact: true })).toBeVisible();
    for (const [size, width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await captureBothThemes(page, testInfo, `voice-card-${shot}${size}`);
    }
  }
});

test("the conversation says why the voice stopped by itself, until the next message", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  await holdVoiceStream(page);
  await signUpWithVoice(page);
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  await createNamedBot(page, "Ana");
  const disc = page.getByTestId("open-voice");
  const resume = page.getByTestId("voice-pill").getByRole("button", { name: "Resume" });
  const line = page.getByTestId("voice-line");
  const announced = page.getByRole("status").filter({ hasText: /Voice stopped|La voix/ });
  const limit = "Voice stopped after 30 minutes.";
  const connected = () =>
    expect.poll(async () => (await liveVoice(page)).connection).toBe("connected");

  await page.goto(`/app/${chief!.id}`);
  await page.getByPlaceholder(`Message ${chief!.name}`).fill("Water the ferns");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => finishedRuns(await threadEntries(page, { botId: chief!.id })).length, {
      timeout: 30_000,
    })
    .toBe(1);

  for (const [locale, name, reason, text] of [
    ["fr", "Dan", "idle", "La voix s'est arrêtée après 2 minutes sans parole."],
    ["fr", "Maximilien de la Tour", "limit", "La voix s'est arrêtée après 30 minutes."],
    ["en", "Dan", "idle", "Voice stopped after 2 minutes without speech."],
    ["en", "Dan", "limit", limit],
  ] as const) {
    await rpc(page, "bots/update", { botId: chief!.id, name });
    await page.evaluate((value) => localStorage.setItem("tangow.uiLocale", value), locale);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.reload();
    await expect(disc).toBeVisible();
    await expect(line).toHaveCount(0);
    await disc.click();
    await connected();
    await endLiveVoice(page, reason);
    await expect(line).toHaveText(text);
    await expect(announced).toHaveText(text);
    const shot = `voice-stopped-${reason}-${locale}${name === "Dan" ? "" : "-long-name"}`;
    await expectNoticePlaced(page, line, shot);
    await captureSettled(page, testInfo, shot);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoticePlaced(page, line, `${shot}, phone`);
    await captureSettled(page, testInfo, `${shot}-phone`);
  }

  await page.setViewportSize({ width: 1280, height: 720 });
  await resume.click();
  await expect(line).toHaveCount(0);
  await expect(announced).toHaveCount(0);
  await expect(page.getByTestId("voice-bars")).toBeVisible();
  await page.locator("aside").first().getByRole("button", { name: "Ana" }).click();
  await expect(page.getByPlaceholder("Message Ana")).toBeVisible();
  await openUserSettings(page);
  await endLiveVoice(page, "limit");
  await expect(announced).toHaveText(limit);
  await page.keyboard.press("Escape");
  await expect(line).toHaveCount(0);
  await page.goBack();
  await expect(line).toHaveText(limit);
  await captureSettled(page, testInfo, "voice-stopped-back");

  await page.getByPlaceholder("Message Dan").fill("Water them again");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("message-user-bubble").last()).toHaveText("Water them again");
  await expect(line).toHaveCount(0);
  await expect(announced).toHaveCount(0);
  await expect(resume).toBeVisible();
  await captureSettled(page, testInfo, "voice-stopped-message-sent");
});

/** Names the scripted service as a real one, wherever the app reads the catalog. */
async function nameService(page: Page, name: string) {
  await page.unroute("**/rpc/voice/catalog");
  await page.route("**/rpc/voice/catalog", async (route) => {
    const response = await route.fetch();
    const { json } = (await response.json()) as { json: VoiceCatalogEntry[] };
    const named = json.map((entry) =>
      entry.id === "scripted" ? { ...entry, live: { ...entry.live, name } } : entry,
    );
    await route.fulfill({ response, json: { json: named } });
  });
}

async function standInDesktop(page: Page, platform?: "macOS") {
  const calls = await page.evaluateHandle((mac) => {
    const received: unknown[][] = [];
    const openMicrophoneSettings = async (...args: unknown[]) => void received.push(args);
    const bridge = { window: {}, ...(mac ? { openMicrophoneSettings } : {}) };
    Object.assign(window, { tangowDesktop: bridge });
    return received;
  }, platform === "macOS");
  return () => calls.jsonValue();
}

async function failNextVoice(
  page: Page,
  how: LiveVoiceCause | "NotAllowedError" | "NotFoundError",
) {
  if (how === "NotAllowedError" || how === "NotFoundError") {
    await page.evaluate((name) => {
      navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new DOMException("Raw browser words", name));
    }, how);
    return;
  }
  const ended = { json: { type: "ended", reason: "failure", cause: how } };
  await page.route(
    "**/rpc/voice/live",
    (route) =>
      route.fulfill({
        contentType: "text/event-stream",
        body: `event: message\ndata: ${JSON.stringify(ended)}\n\n`,
      }),
    { times: 1 },
  );
}

const SPOKEN = {
  fr: [
    "Tu as reçu la facture d'électricité de décembre\u00a0?",
    "Oui, 142,30\u00a0€, prélevée le 28 décembre. Elle est rangée dans Factures 2026.",
    "Et celle de l'eau\u00a0?",
    "Pas encore. La dernière date du 14 octobre, 61,80\u00a0€.",
    "Il reste quoi à payer pour la terrasse\u00a0?",
    "Le solde du devis de Marc\u00a0: 4\u00a0850\u00a0€, à régler à la fin des travaux. L'acompte est parti le 3 décembre.",
  ],
  en: [
    "Did you get the December electricity bill?",
    "Yes, €142.30, taken on December 28. It is filed under Bills 2026.",
    "And the water one?",
    "Not yet. The last one is from October 14, €61.80.",
    "What is left to pay for the terrace?",
    "The balance of Marc's quote: €4,850, due when the work is done. The deposit left on December 3.",
  ],
};

const spokenThread = (botId: string, locale: keyof typeof SPOKEN): EntryDraft[] =>
  SPOKEN[locale].map((text, index) => {
    const blocks = [{ kind: "text", text }];
    const shared = { id: `said-${index}`, ts: at(index) };
    return index % 2
      ? { ...shared, type: "assistant.text", botId, runId: `run-${index}`, payload: { blocks } }
      : { ...shared, type: "user.message", payload: { blocks, source: "app" } };
  });

test("the conversation says why the voice did not open, and leads to what repairs it", async ({
  page,
}, testInfo) => {
  test.setTimeout(420_000);
  await signUpWithVoice(page);
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  const botId = chief!.id;
  await createNamedBot(page, "Ana");
  const disc = page.getByTestId("open-voice");
  const pill = page.getByTestId("voice-pill");
  const line = page.getByTestId("voice-line");
  const settings = page.getByTestId("user-settings");
  const announced = page.getByRole("status").filter({ hasText: /^(Argh|Mince|Aïe),/ });
  const desktop = { width: 1280, height: 800 };
  const phone = { width: 390, height: 844 };
  const long = "Maximilien de la Tour";
  await page.goto(`/app/${botId}`);

  for (const [shot, how, name, service, fr, en, frFix, enFix] of [
    [
      "refused",
      "refused",
      "Dan",
      "ChatGPT",
      "Mince, ChatGPT n'est plus connecté",
      "Argh, ChatGPT is no longer connected",
      "Reconnecter",
      "Reconnect",
    ],
    [
      "refused-long-names",
      "refused",
      long,
      "Google Gemini",
      "Mince, Google Gemini n'est plus connecté",
      "Argh, Google Gemini is no longer connected",
      "Reconnecter",
      "Reconnect",
    ],
    [
      "quota",
      "quota",
      "Dan",
      "ChatGPT",
      "Aïe, vous avez atteint votre limite de voix sur ChatGPT",
      "Argh, you've hit your ChatGPT voice limit",
      "Changer de service",
      "Change service",
    ],
    [
      "quota-long-names",
      "quota",
      long,
      "Google Gemini",
      "Aïe, vous avez atteint votre limite de voix sur Google Gemini",
      "Argh, you've hit your Google Gemini voice limit",
      "Changer de service",
      "Change service",
    ],
    [
      "unavailable",
      "unavailable",
      "Dan",
      "ChatGPT",
      "Mince, impossible de lancer la voix",
      "Argh, voice couldn't start",
    ],
    [
      "blocked-browser",
      "NotAllowedError",
      "Dan",
      "ChatGPT",
      "Mince, il faut autoriser le micro dans votre navigateur",
      "Argh, allow the microphone in your browser",
    ],
    [
      "blocked-older-app",
      "NotAllowedError",
      "Dan",
      "ChatGPT",
      "Mince, le micro est bloqué pour Tangow",
      "Argh, the microphone is blocked for Tangow",
    ],
    [
      "blocked-mac",
      "NotAllowedError",
      "Dan",
      "ChatGPT",
      "Mince, le micro est bloqué pour Tangow",
      "Argh, the microphone is blocked for Tangow",
      "Ouvrir les réglages du Mac",
      "Open Mac settings",
    ],
    [
      "no-microphone",
      "NotFoundError",
      "Dan",
      "ChatGPT",
      "Mince, aucun micro détecté",
      "Argh, no microphone found",
    ],
  ] as const) {
    await rpc(page, "bots/update", { botId, name });
    await nameService(page, service);
    for (const [locale, text, fix] of [
      ["fr", fr, frFix],
      ["en", en, enFix],
    ] as const) {
      await page.evaluate((value) => localStorage.setItem("tangow.uiLocale", value), locale);
      await page.setViewportSize(desktop);
      const restore = await showThread(page, spokenThread(botId, locale));
      await expect(disc).toBeVisible();
      await expect(line).toHaveCount(0);
      if (shot === "blocked-older-app") await standInDesktop(page);
      if (shot === "blocked-mac") await standInDesktop(page, "macOS");
      await failNextVoice(page, how);
      await disc.click();
      await expect(line.locator("p")).toHaveText(text);
      await expect(announced).toHaveText(text);
      await expect(line.getByRole("button")).toHaveText(fix ? [fix] : []);
      await expect(pill).toHaveCount(0);
      await expect(disc).toBeVisible();
      await expect(page.getByText("Raw browser words")).toHaveCount(0);
      await expectNoticePlaced(page, line, `${shot}, ${locale}`);
      await captureSettled(page, testInfo, `voice-failed-${shot}-${locale}`);
      await page.setViewportSize(phone);
      await expectNoticePlaced(page, line, `${shot}, ${locale}, phone`);
      await captureSettled(page, testInfo, `voice-failed-${shot}-${locale}-phone`);
      await restore();
    }
  }

  await page.setViewportSize(desktop);
  await page.goto(`/app/${botId}`);
  const macSettings = await standInDesktop(page, "macOS");
  await failNextVoice(page, "NotAllowedError");
  await disc.click();
  await line.getByRole("button", { name: "Open Mac settings" }).click();
  await expect(line).toHaveCount(0);
  await expect(announced).toHaveCount(0);
  await expect(disc).toBeVisible();
  expect(await macSettings()).toEqual([[]]);

  await nameService(page, "ChatGPT");
  for (const size of [desktop, phone]) {
    await page.setViewportSize(size);
    await page.goto(`/app/${botId}`);
    await failNextVoice(page, "refused");
    await disc.click();
    await line.getByRole("button", { name: "Reconnect" }).click();
    await expect(settings.getByPlaceholder("Paste a replacement key")).toBeVisible();
    if (size === phone)
      await expect(settings.getByRole("heading", { name: "ChatGPT", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
    await expect(disc).toBeFocused();
    await expect(line).toHaveCount(0);
    await expect(announced).toHaveCount(0);

    await failNextVoice(page, "quota");
    await disc.click();
    await line.getByRole("button", { name: "Change service" }).click();
    await expect(settings.getByRole("heading", { name: "Voice mode", exact: true })).toBeVisible();
    await expect(settings.getByRole("button", { pressed: true })).toHaveAccessibleName("ChatGPT");
    if (size === phone) break;
    await page.keyboard.press("Escape");
    await expect(disc).toBeFocused();
  }

  await settings.getByRole("button", { name: "Relay fixture API key", exact: true }).click();
  await settings.getByPlaceholder("Paste your API key").fill("fake-other-voice-key");
  await settings.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(settings.getByRole("button", { pressed: true })).toHaveAccessibleName(
    "Relay fixture",
  );
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await expect(disc).toBeVisible();
  await expect(pill).toHaveCount(0);
  await expect(line).toHaveCount(0);
  expect(await liveVoice(page)).toEqual({});
});

test("away from its bot, the pill offers what to do about a voice that did not resume", async ({
  page,
}, testInfo) => {
  test.setTimeout(420_000);
  await holdVoiceStream(page);
  await signUpWithVoice(page);
  const [chief] = await rpc<Bot[]>(page, "bots/list", undefined);
  const botId = chief!.id;
  await createNamedBot(page, "Ana");
  await nameService(page, "ChatGPT");
  const disc = page.getByTestId("open-voice");
  const pill = page.getByTestId("voice-pill");
  const line = page.getByTestId("voice-line");
  const listening = page.getByTestId("voice-bars");
  const settings = page.getByTestId("user-settings");
  const ana = page.locator("aside").first().getByRole("button", { name: "Ana" });
  const desktop = { width: 1280, height: 800 };
  const phone = { width: 390, height: 844 };
  const long = "Maximilien de la Tour";

  async function pauseElsewhere() {
    await disc.click();
    await expect(listening).toBeVisible();
    await ana.click();
    await expect(page.locator("[data-voice-detached]")).toBeVisible();
    await endLiveVoice(page, "idle");
  }
  async function place() {
    await restingPill(page);
    return pill.evaluate((element) => {
      const [box, face, cross] = [
        element,
        element.querySelector("button > *")!,
        element.lastElementChild!,
      ].map((part) => part.getBoundingClientRect());
      return { x: box!.x, width: box!.width, face: face!.x, cross: cross!.x };
    });
  }
  async function places() {
    const seen = [];
    for (const size of [phone, desktop]) {
      await page.setViewportSize(size);
      seen.push(await place());
    }
    return seen;
  }
  async function capture(shot: string) {
    await captureSettled(page, testInfo, shot);
    await page.setViewportSize(phone);
    await captureSettled(page, testInfo, `${shot}-phone`);
    await page.setViewportSize(desktop);
  }

  for (const [locale, words] of [
    [
      "fr",
      {
        resume: "Reprendre",
        reconnect: "Reconnecter",
        why: "Voir pourquoi",
        again: "Réessayer",
        settings: "Réglages",
      },
    ],
    [
      "en",
      {
        resume: "Resume",
        reconnect: "Reconnect",
        why: "See why",
        again: "Try again",
        settings: "Settings",
      },
    ],
  ] as const) {
    const button = (name: string) => pill.getByRole("button", { name, exact: true });
    const resume = button(words.resume);
    await page.evaluate((value) => localStorage.setItem("tangow.uiLocale", value), locale);

    for (const [name, suffix, failures] of [
      [
        "Dan",
        "",
        [
          ["refused", words.reconnect],
          ["unavailable", words.again],
          ["quota", words.why],
        ],
      ],
      [
        long,
        "-long-name",
        [
          ["unavailable", words.again],
          ["quota", words.why],
        ],
      ],
    ] as const) {
      await rpc(page, "bots/update", { botId, name });
      for (const [how, label] of failures) {
        const shot = `voice-resume-${how}-${locale}${suffix}`;
        await page.goto(`/app/${botId}`);
        await pauseElsewhere();
        await expect(resume).toBeVisible();
        const resting = await places();
        await failNextVoice(page, how);
        await resume.click();
        await expect(button(label)).toBeVisible();
        await expect(resume).toHaveCount(0);
        expect(await places(), shot).toEqual(resting);
        await capture(shot);

        if (how === "refused") {
          await button(label).press("Enter");
          await expect(settings.getByPlaceholder(/.+/).last()).toBeVisible();
          await expect(resume).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(settings).toHaveCount(0);
          await expect(resume).toBeFocused();
          await failNextVoice(page, how);
          await page.keyboard.press("Enter");
          await expect(button(label)).toBeFocused();
          await page.keyboard.press("Enter");
          await expect(settings.getByPlaceholder(/.+/).last()).toBeVisible();
          await pill.getByRole("button").last().press("Enter");
          await expect(pill).toHaveCount(0);
          await page.keyboard.press("Escape");
          await expect(settings).toHaveCount(0);
          await expect(ana).toBeFocused();
        } else if (how === "unavailable") {
          await button(label).click();
          await expect(listening).toBeVisible();
          await expect(button(label)).toHaveCount(0);
          await endLiveVoice(page, "idle");
          await page.getByTestId("user-menu-trigger").click();
          await page.getByRole("button", { name: words.settings, exact: true }).click();
          await settings.getByTestId("settings-nav-voice").click();
          const raised = await places();
          await failNextVoice(page, how);
          await resume.click();
          await expect(button(label)).toBeVisible();
          expect(await places(), `${shot}, over Settings`).toEqual(raised);
          await expectPillRaised(page, shot);
          await capture(`${shot}-settings`);
        } else {
          await button(label).focus();
          await page.keyboard.down("Enter");
          await expect(page).toHaveURL(new RegExp(botId));
          await expect(line).toBeVisible();
          await expect(pill).toHaveCount(0);
          await expect(disc).toBeFocused();
          // Still held, the key repeats on the voice button and opens nothing.
          await page.keyboard.down("Enter");
          await page.keyboard.up("Enter");
          await captureSettled(page, testInfo, `${shot}-back`);
          await expect(line).toBeVisible();
          await expect(pill).toHaveCount(0);
        }
      }
    }
  }

  const reconnect = pill.getByRole("button", { name: "Reconnect" });
  await rpc(page, "bots/update", { botId, name: "Dan" });
  await page.goto(`/app/${botId}`);
  await pauseElsewhere();
  await page.goBack();
  await openUserSettings(page, "usage");
  await failNextVoice(page, "refused");
  await pill.getByRole("button", { name: "Resume" }).click();
  await reconnect.click();
  await expect(settings).toHaveAttribute("data-settings-section", "providers");
  await expect(settings.getByPlaceholder("Paste a replacement key")).toBeVisible();
  await expect(pill.getByRole("button", { name: "Resume" })).toBeVisible();
});
