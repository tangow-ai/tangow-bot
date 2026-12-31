import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { summarize } from "../../performance-report.ts";
import { auth, fixtures } from "./fixtures.mjs";
import { armTransition } from "./observe.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { samples: { type: "string", default: "5" }, validate: { type: "boolean" } },
});
const samples = Number(values.samples);
assert(
  Number.isSafeInteger(samples) && samples > 0 && positionals.length <= 2,
  "Usage: pnpm perf:navigation [--validate] [--samples=5] [base-dist] [candidate-dist]",
);
const dirs = positionals.length ? positionals : ["apps/web/dist"];
const builds = await Promise.all(
  dirs.map(async (dir, i) => ({
    dir,
    label: i ? "candidate" : "base",
    indexHash: createHash("sha256")
      .update(await readFile(path.join(dir, "index.html")))
      .digest("hex"),
  })),
);
const data = { 20: fixtures(20), 200: fixtures(200) };
const origin = "https://navigation.test";
const viewport = { width: 1360, height: 840 };

async function journey(browser, build, { count, cpu, delay }, wrongTarget = false) {
  const page = await browser.newPage({
    viewport,
    locale: "en-US",
    timezoneId: "UTC",
    serviceWorkers: "block",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const { responses, bravo, updated } = data[count];
  let alpha = responses.bootstrap.thread;
  let injected = false;
  const subscriptions = [];
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
    // Intercept the whole origin to run offline. Both clicks happen after assets have loaded.
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const key = url.pathname.slice(5);
      try {
        assert.equal(url.origin, origin);
        if (url.pathname === "/api/auth/get-session") return await route.fulfill({ json: auth });
        if (!url.pathname.startsWith("/rpc/")) {
          const file = url.pathname === "/app/Alpha" ? "index.html" : url.pathname;
          return await route.fulfill({ path: path.join(build.dir, file) });
        }
        let json = responses[key];
        if (key.startsWith("threads/")) {
          const { botId, cursor } = request.postDataJSON().json;
          assert(botId === "Alpha" || botId === "Bravo");
          const snapshot = botId === "Alpha" ? alpha : bravo;
          if (key === "threads/subscribe") {
            subscriptions.push({ botId, cursor });
            return; // Hold the quiet stream open until navigation aborts it.
          }
          if (key === "threads/head")
            json = { threadId: snapshot.threadId, cursor: snapshot.cursor };
          if (key === "threads/get") {
            if (delay) await wait(delay);
            injected = wrongTarget && snapshot === updated;
            json = injected ? bravo : snapshot;
          }
        }
        assert(json !== undefined, `Unhandled RPC ${key}`);
        await route.fulfill({ json: { json } });
      } catch (error) {
        errors.push(String(error));
        await route.abort().catch(() => {});
      }
    });
    await page.goto(`${origin}/app/Alpha`, { waitUntil: "domcontentloaded" });
    const transcript = page.getByTestId("transcript");
    const initial = transcript.locator(`[data-message-id="Alpha-${count - 1}"]`);
    await initial.waitFor({ timeout: 5000 });
    await page.evaluate(() => document.fonts.ready);
    await wait(350);
    assert(
      await initial.evaluate(
        (row) =>
          row.innerText.includes("Alpha update") &&
          row.getBoundingClientRect().bottom <= innerHeight,
      ),
    );
    assert.equal(await transcript.locator(`[data-message-id="Alpha-${count}"]`).count(), 0);
    async function transition(bot, expected) {
      const offset = subscriptions.length;
      await page.evaluate(armTransition, { bot, count });
      await page
        .getByTestId("bots-sidebar")
        .getByRole("button", { name: new RegExp(`^${bot}`) })
        .click({ timeout: 3000 });
      const result = await page.evaluate(() => window.transitionResult);
      const counts = {};
      for (const { procedure } of result.requests) counts[procedure] = (counts[procedure] ?? 0) + 1;
      const retries =
        Math.max(0, (counts["threads/get"] ?? 0) - 1) +
        Math.max(0, (counts["threads/subscribe"] ?? 0) - 1) +
        (counts["threads/head"] ?? 0);
      if (!subscriptions.slice(offset).some((s) => s.botId === bot && s.cursor === expected.cursor))
        errors.push("Missing subscription at target cursor");
      return { ...result, counts, retries, errors: errors.splice(0) };
    }
    const open = await transition("Bravo", bravo);
    alpha = updated;
    const back = await transition("Alpha", updated);
    return { open, back, injected };
  } catch (error) {
    throw new Error([...errors, error.message].join("\n"));
  } finally {
    await page.close();
  }
}

function summary(rows) {
  const valid = rows.filter((r) => !r.error && !r.errors.length);
  const stats = (field) => (valid.length ? summarize(valid.map((r) => r[field])) : null);
  return {
    samples: rows.length,
    failures: rows.length - valid.length,
    firstMs: stats("firstMs"),
    confirmedMs: stats("confirmedMs"),
    movementPx: stats("movementPx"),
    emptyFrames: stats("emptyFrames"),
    longTasks: stats("longTaskCount"),
    retries: stats("retries"),
  };
}

async function validate(browser, build) {
  const profile = { count: 20, cpu: 1, delay: 0 };
  const normal = await journey(browser, build, profile);
  const slow = await journey(browser, build, { ...profile, delay: 600 });
  const wrong = await journey(browser, build, profile, true);
  for (const row of [normal.open, normal.back, slow.open, slow.back, wrong.open]) {
    assert.deepEqual(row.errors, []);
    assert.equal(row.error, null);
  }
  assert(
    slow.back.confirmedMs - normal.back.confirmedMs > 400,
    "Injected delay did not move confirmation",
  );
  assert(
    wrong.injected &&
      wrong.back.requests.some((r) => r.procedure === "threads/get" && r.response !== null),
  );
  assert.equal(wrong.back.error, "Missing visible Alpha-20 after response");
  assert.equal(wrong.back.confirmedMs, null);
  console.log(
    build.label,
    "Confirmation (ms)",
    normal.back.confirmedMs,
    slow.back.confirmedMs,
    "Wrong target rejected",
  );
}

async function measure(browser) {
  const scenario = createHash("sha256").update(JSON.stringify(data));
  for (const file of ["index.mjs", "observe.mjs", "fixtures.mjs"])
    scenario.update(await readFile(new URL(file, import.meta.url)));
  const report = {
    scenario: scenario.digest("hex"),
    chromium: browser.version(),
    node: process.version,
    viewport,
    builds: builds.map(({ label, indexHash }) => ({ label, indexHash })),
    profiles: [],
  };
  const dir = "artifacts/navigation";
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}.json`);
  console.log(file);
  for (const count of [20, 200])
    for (const cpu of [1, 4])
      for (const delay of [0, 150]) {
        const profile = { count, cpu, delay, rows: [], summary: [] };
        report.profiles.push(profile);
        for (let i = 0; i < samples; i++)
          for (const build of builds) {
            const result = await journey(browser, build, profile);
            for (const phase of ["open", "back"]) {
              const row = result[phase];
              profile.rows.push({
                build: build.label,
                phase,
                ...row,
                longTaskCount: row.longTasks.length,
              });
              if (row.error || row.errors.length) {
                console.error(build.label, phase, row.error, row.errors);
                process.exitCode = 1;
              }
            }
          }
        for (const { label } of builds)
          for (const phase of ["open", "back"]) {
            const rows = profile.rows.filter((r) => r.build === label && r.phase === phase);
            const stats = summary(rows);
            profile.summary.push({ build: label, phase, ...stats });
            console.log(
              count,
              cpu,
              delay,
              label,
              phase,
              "failures",
              stats.failures,
              "first ms",
              stats.firstMs,
              "confirmed ms",
              stats.confirmedMs,
            );
          }
        await writeFile(
          file,
          JSON.stringify(report, (_, v) => (typeof v === "number" ? Number(v.toFixed(2)) : v), 2),
        );
        if (process.exitCode) return;
      }
}

const browser = await chromium.launch({ headless: true });
try {
  if (values.validate) for (const build of builds) await validate(browser, build);
  else await measure(browser);
} finally {
  await browser.close();
}
