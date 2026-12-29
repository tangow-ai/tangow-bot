import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { captureScreenshot } from "./helpers";
import { chromium, expect, test } from "./test";

const execute = promisify(execFile);
const helper = path.resolve(
  import.meta.dirname,
  "../../../infra/sandboxes/computer/tangow-page-browser",
);

test("live page helper preserves identity, masks passwords, and reports partial actions", async () => {
  const profile = await mkdtemp(path.join(os.tmpdir(), "page-browser-test-"));
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    const port = (server.address() as { port: number }).port;
    const framePages: Record<string, string> = {
      "/checkout": `<title>Embedded checkout</title>
        <input aria-label="Cardholder" autocomplete="section-billing cc-name" value="TEST HOLDER">
        ${"<button>Page control</button>".repeat(85)}
        <iframe id="number" src="http://localhost:${port}/card-number"></iframe>
        <iframe id="expiry" src="/card-expiry" height="32"></iframe>
        <iframe src="/hidden" style="opacity:0"></iframe>
        <iframe src="/hidden" width="0" height="0"></iframe>`,
      "/card-number": `<input aria-label="Card number" autocomplete="cc-number" value="test-card-number">
        <iframe id="code" src="http://127.0.0.1:${port}/card-code" height="30"></iframe>`,
      "/card-expiry": `<select aria-label="Expiry month" autocomplete="cc-exp-month">
          <option value="dummy-expiry">Private expiry month</option>
        </select>
        <input aria-label="Expiry year" autocomplete="cc-exp-year" value="test-expiry-year">
        <input aria-label="Expiry date" autocomplete="cc-exp" value="test-expiry-date">
        <input aria-label="Framed login" type="password">`,
      "/card-code":
        '<input aria-label="Security code" autocomplete="CC-CSC" value="test-card-code">',
      "/hidden": '<input aria-label="Hidden field">',
      "/other-frame": "<button>Other tab frame control</button>",
    };
    const fixture = framePages[req.url?.split("?")[0] ?? ""];
    if (fixture) {
      res.end(`<!doctype html>${fixture}`);
      return;
    }
    res.end(`<!doctype html><title>Fixture</title><p>Readable article content</p>
      <label>Name <input id="name"></label><input aria-label="Password" type="password" value="fake-test-password">
      <button id="save" onclick="this.dataset.clicks=Number(this.dataset.clicks||0)+1">Save</button>
      <label><input type="checkbox">Agree</label><button disabled>Disabled</button><button aria-disabled="true">Later</button>
      <iframe style="display:none"></iframe><iframe width="1" height="1"></iframe>
      <select aria-label="Month"><option value="">Choose</option><option value="2027-04">avril 2027</option><option disabled>mars 2027</option><option hidden>juin 2027</option></select>
      <script>window.__tangowPageBrowser={snapshot:()=>({title:'spoofed'})};</script>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No fixture server");
  let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
  try {
    context = await chromium.launchPersistentContext(profile, {
      headless: true,
      channel: "chromium",
      args: ["--remote-debugging-port=0", "--site-per-process"],
    });
    let port = "";
    await expect(async () => {
      port = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
      expect(port).toMatch(/^\d+$/);
    }).toPass({ timeout: 5_000 });
    async function command(name: string, args: Record<string, unknown> = {}, input?: string) {
      const result = execute("python3", [helper, name, JSON.stringify(args)], {
        env: { ...process.env, TANGOW_CDP_PORT: port },
        timeout: 30_000,
      });
      if (input !== undefined) result.child.stdin?.end(input);
      return JSON.parse((await result).stdout);
    }
    const page = context.pages()[0]!;
    // Give the offline login fixture a secure origin without a certificate exception.
    // These controls are loaded once, so bypassing the HTTP cache has no effect on the test.
    await context.route("https://fixture.test/", async (route) => {
      const fixture = await fetch(`http://127.0.0.1:${address.port}`);
      await route.fulfill({ contentType: "text/html", body: await fixture.text() });
    });
    await page.goto("https://fixture.test/");
    const snapshot = await command("snapshot");
    expect(snapshot.ok).toBe(true);
    expect(snapshot.title).toBe("Fixture");
    expect(snapshot.tree).toContain("Readable article content");
    // Hidden and pixel-sized frames stay silent; a visible frame is counted, not generalized.
    expect(snapshot.tree).not.toMatch(/embedded frame/i);
    expect(JSON.stringify(snapshot)).not.toContain("fake-test-password");
    // Marked so no caller ever offers the field for typing or reports its value.
    expect(
      snapshot.elements.find((element: { name: string }) => element.name === "Password"),
    ).toMatchObject({ password: true });
    // Disabled controls stay listed but marked, the same rule that refuses to act on them.
    const named = (name: string) =>
      snapshot.elements.find((element: { name: string }) => element.name === name);
    expect(named("Disabled")).toMatchObject({ disabled: true });
    expect(named("Later")).toMatchObject({ disabled: true });
    expect(named("Save")).not.toHaveProperty("disabled");
    expect(snapshot.tree).toMatch(/^- button "Disabled" \[[^\]]+\] disabled$/m);
    // A select lists its enabled, shown option labels and reports the chosen label; nothing else
    // carries options.
    expect(
      snapshot.elements.find((element: { name: string }) => element.name === "Month"),
    ).toMatchObject({ value: "Choose", options: ["Choose", "avril 2027"] });
    expect(
      snapshot.elements
        .filter((element: { options?: string[] }) => element.options)
        .map((element: { name: string }) => element.name),
    ).toEqual(["Month"]);
    const ref = (snapshot: { elements: { name: string; ref: string }[] }, name: string) =>
      snapshot.elements.find((element) => element.name === name)!.ref;
    const login = {
      origin: new URL(page.url()).origin,
      passwordRef: ref(snapshot, "Password"),
    };
    expect(await command("sign_in", login, "null\n")).toMatchObject({ ok: true });
    // The old ref cannot target its replacement between verification and fill.
    await page.getByLabel("Password").evaluate((el) => el.replaceWith(el.cloneNode()));
    expect(await command("sign_in", login, '"dummy-replacement-test"\n')).toMatchObject({
      ok: false,
    });
    await expect(page.getByLabel("Password")).toHaveValue("fake-test-password");
    const result = await command("act", {
      actions: [
        { kind: "fill", ref: ref(snapshot, "Name"), text: "Example" },
        { kind: "click", ref: ref(snapshot, "Save") },
        { kind: "click", ref: "missing-ref" },
      ],
    });
    expect(result).toMatchObject({ ok: false, completed: 2, uncertain: false });
    await expect(page.locator("#name")).toHaveValue("Example");
    await expect(page.locator("#save")).toHaveAttribute("data-clicks", "1");

    await page.evaluate(() => {
      const frame = document.createElement("iframe");
      frame.id = "visible-frame";
      frame.width = "300";
      frame.height = "200";
      document.body.append(frame);
    });
    const framed = await command("snapshot");
    expect(framed.tree).toContain("1 embedded frame is not listed");
    expect(framed.tree).not.toContain("require desktop tools");
    await page.locator("#visible-frame").evaluate((el) => el.remove());
    // A select is filled by the option label the model read; a miss says which labels exist.
    const withSelect = await command("snapshot");
    expect(
      await command("act", {
        actions: [{ kind: "fill", ref: ref(withSelect, "Month"), text: "Avril 2027" }],
      }),
    ).toMatchObject({ ok: true, completed: 1 });
    await expect(page.getByLabel("Month")).toHaveValue("2027-04");
    const filled = await command("snapshot");
    expect(
      filled.elements.find((element: { name: string }) => element.name === "Month"),
    ).toMatchObject({ value: "avril 2027" });
    const missed = await command("act", {
      actions: [{ kind: "fill", ref: ref(filled, "Month"), text: "mai 2027" }],
    });
    expect(missed).toMatchObject({ ok: false, completed: 0 });
    expect(missed.error).toContain('options: "Choose", "avril 2027"');
    const stale = await command("snapshot");
    await page.locator("#save").evaluate((el) => {
      el.outerHTML = '<button id="save">Replacement</button>';
    });
    expect(
      await command("act", { actions: [{ kind: "click", ref: ref(stale, "Save") }] }),
    ).toMatchObject({ ok: false, completed: 0 });
    const refreshed = await command("snapshot");
    expect(ref(refreshed, "Replacement")).not.toBe(ref(stale, "Save"));
    expect(
      await command("act", { actions: [{ kind: "click", ref: ref(refreshed, "Agree") }] }),
    ).toMatchObject({ ok: true, completed: 1 });
    await expect(page.getByRole("checkbox")).toBeChecked();
    expect(
      await command("navigate", { url: `http://127.0.0.1:${address.port}/next` }),
    ).toMatchObject({ ok: true, title: "Fixture" });
    expect(
      await command("act", { actions: [{ kind: "click", ref: ref(refreshed, "Replacement") }] }),
    ).toMatchObject({ ok: false, completed: 0 });
    expect(await command("navigate", { url: "file:///tmp/fixture" })).toMatchObject({ ok: false });
    await page.route("http://insecure.test/", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<title>Insecure fixture</title><button>HTTP action</button>",
      }),
    );
    await page.goto("http://insecure.test/");
    expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
    expect(await command("snapshot")).toMatchObject({ ok: true, title: "Insecure fixture" });
    const origin = `http://127.0.0.1:${address.port}`;
    const crossOrigin = `http://localhost:${address.port}`;
    await page.goto(`${origin}/checkout`);
    const cdp = await context.newCDPSession(page);
    const targets = await cdp.send("Target.getTargets");
    // Chromium exposes an iframe target only when it has its own renderer.
    const remoteFrames = targets.targetInfos.filter((target) => target.type === "iframe");
    expect(remoteFrames).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ url: `${crossOrigin}/card-number` }),
        expect.objectContaining({ url: `${origin}/card-code` }),
      ]),
    );
    expect(remoteFrames.map((frame) => frame.url)).not.toContain(`${origin}/card-expiry`);
    const checkout = await command("snapshot");
    expect(checkout).toMatchObject({
      ok: true,
      url: `${origin}/checkout`,
      title: "Embedded checkout",
    });
    expect(checkout.elements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "Card number",
          frameOrigin: crossOrigin,
          valueStatus: "filled",
        }),
        expect.objectContaining({
          name: "Security code",
          frameOrigin: origin,
          valueStatus: "filled",
        }),
        expect.objectContaining({
          name: "Expiry month",
          frameOrigin: origin,
          valueStatus: "filled",
        }),
        expect.objectContaining({
          name: "Expiry year",
          frameOrigin: origin,
          valueStatus: "filled",
        }),
        expect.objectContaining({
          name: "Expiry date",
          frameOrigin: origin,
          valueStatus: "filled",
        }),
      ]),
    );
    expect(
      checkout.elements.filter((node: { name: string }) => node.name === "Page control"),
    ).toHaveLength(79);
    expect(checkout.tree).not.toMatch(/Hidden field|embedded frames? (is|are) not listed/i);
    const number = page.frameLocator("#number");
    const code = number.frameLocator("#code");
    const expiry = page.frameLocator("#expiry");
    expect(
      await command(
        "sign_in",
        {
          origin,
          passwordRef: ref(checkout, "Framed login"),
        },
        '"fixture-login"\n',
      ),
    ).toMatchObject({ ok: false, fallback: "request_takeover" });
    await expect(expiry.getByLabel("Framed login")).toHaveValue("");
    const updated = await command("act", {
      actions: [
        { kind: "fill", ref: ref(checkout, "Card number"), text: "new-fake-number" },
        { kind: "type", ref: ref(checkout, "Security code"), text: "-appended" },
        { kind: "fill", ref: ref(checkout, "Expiry date"), text: "new-fake-date" },
      ],
    });
    expect(updated).toMatchObject({ ok: true, completed: 3, url: `${origin}/checkout` });
    for (const result of [checkout, updated]) {
      const protectedFields = result.elements.filter(
        (node: { valueStatus?: string }) => node.valueStatus,
      );
      // An empty wire value keeps older servers from treating these text inputs as passwords.
      expect(protectedFields.map((node: { value?: string }) => node.value)).toEqual(
        Array(6).fill(""),
      );
      expect(JSON.stringify(result)).not.toMatch(
        /TEST HOLDER|test-card-|test-expiry-|dummy-expiry|Private expiry month|new-fake-/,
      );
    }
    await expect(number.getByLabel("Card number")).toHaveValue("new-fake-number");
    await expect(code.getByLabel("Security code")).toHaveValue("test-card-code-appended");
    await expect(expiry.getByLabel("Expiry date")).toHaveValue("new-fake-date");
    const reloaded = page.waitForEvent("framenavigated", (frame) =>
      frame.url().endsWith("/card-number?new"),
    );
    await page.locator("#number").evaluate((frame: HTMLIFrameElement) => {
      frame.src += "?new";
    });
    await reloaded;
    const staleFrameRef = {
      ok: false,
      completed: 0,
      uncertain: false,
      error: expect.stringContaining("Stale element ref"),
    };
    expect(
      await command("act", {
        actions: [{ kind: "fill", ref: ref(updated, "Card number"), text: "not applied" }],
      }),
    ).toMatchObject(staleFrameRef);
    await page.locator("#expiry").evaluate((frame) => frame.remove());
    expect(
      await command("act", {
        actions: [{ kind: "fill", ref: ref(updated, "Expiry date"), text: "not applied" }],
      }),
    ).toMatchObject(staleFrameRef);

    const other = await context.newPage();
    await other.goto(`${crossOrigin}/other-frame`);
    await other.setContent(`<title>Other tab</title><button>Other action</button>
      <iframe src="${origin}/other-frame"></iframe>`);
    // Playwright emulates focus on every page. Let Chromium switch focus between tabs.
    const otherCdp = await context.newCDPSession(other);
    for (const session of [cdp, otherCdp]) {
      await session.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    }
    await page.bringToFront();
    const isolated = await command("snapshot");
    expect(isolated).toMatchObject({ ok: true, title: "Embedded checkout" });
    expect(isolated.tree).not.toContain("Other tab frame control");
    await other.bringToFront();
    const otherSnapshot = await command("snapshot");
    expect(otherSnapshot).toMatchObject({ ok: true, title: "Other tab" });
    expect(otherSnapshot.tree).toContain("Other tab frame control");
    expect(otherSnapshot.tree).not.toContain("Card number");
    await expect(page).toHaveTitle("Embedded checkout");
    await expect(other).toHaveTitle("Other tab");
    // Reading an existing page neither creates nor switches tabs.
    expect(context.pages()).toHaveLength(2);
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("fills protected checkout fields only on the verified HTTPS documents", async ({
  viewport,
}, testInfo) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), "protected-checkout-"));
  const browser = await chromium.launchPersistentContext(profile, {
    headless: true,
    channel: "chromium",
    viewport,
    args: ["--remote-debugging-port=0", "--site-per-process"],
  });
  const merchant = "https://merchant.test";
  const processor = "https://processor.test";
  const verification = "https://verification.test";
  const number = "4242424242424242";
  const code = "9731";
  const document = (
    body: string,
  ) => `<!doctype html><meta name="viewport" content="width=device-width">
    <title>Test checkout</title><style>
      html { font: 16px system-ui; } input, select { font: inherit; max-width: 90%; }
      input { -webkit-text-security: disc; } iframe { display: block; border: 0; width: 100%; }
      label { display: block; }
    </style>${body}`;
  const month = `<select aria-label="Month"><option value="">Month</option><option value="12">December</option></select>`;
  const year = `<select aria-label="Year"><option value="">Year</option><option value="2049">2049</option></select>`;
  const cardField = '<label>Card number <input type="tel"></label>';
  const codeField = '<label>Security code <input type="tel"></label>';
  const expiryField = '<label>Expiry <input placeholder="MM / YY"></label>';
  const fixtures = new Map([
    [`${merchant}/`, document(`<h1>Test checkout</h1>${cardField}${expiryField}${codeField}`)],
    [
      `${merchant}/split`,
      document(`<h1>Test checkout</h1>${cardField}
      <label>Month <input type="number"></label><label>Year <input placeholder="YYYY"></label>`),
    ],
    [
      `${merchant}/framed`,
      document(`<h1>Test checkout</h1><iframe id="number" src="${processor}/"></iframe>
      <iframe id="verification" src="${verification}/"></iframe>${month}${year}`),
    ],
    [`${processor}/`, document(cardField)],
    [`${verification}/`, document(codeField)],
    [`http://insecure.test/`, document(cardField + expiryField)],
  ]);
  const page = browser.pages()[0]!;
  try {
    // Intercept the fixture documents to give Chromium independent HTTPS origins offline.
    // The test navigates between isolated documents and does not depend on the HTTP cache.
    await browser.route("**/*", (route) => {
      const body = fixtures.get(route.request().url());
      return body ? route.fulfill({ contentType: "text/html", body }) : route.abort();
    });
    const port = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
    const command = async (
      name: string,
      args: Record<string, unknown> = {},
      values?: string[] | null,
    ) => {
      const run = execute("python3", [helper, name, JSON.stringify(args)], {
        env: { ...process.env, TANGOW_CDP_PORT: port },
        timeout: 25_000,
      });
      if (values !== undefined) run.child.stdin?.end(`${JSON.stringify(values)}\n`);
      const result = await run;
      for (const secret of [
        number,
        code,
        Buffer.from(number).toString("base64"),
        "4242 4242 4242 4242",
        "4242-4242-4242-4242",
      ]) {
        expect((result.stdout + result.stderr).replace(/e[0-9a-f]{32}/g, "")).not.toContain(secret);
      }
      return JSON.parse(result.stdout);
    };
    const prepare = async (pairs: [string, string][]) => {
      const snap = await command("snapshot");
      const fields = pairs.map(([label, kind]) => ({
        kind,
        ref: snap.elements.find((node: { name: string }) => node.name === label)?.ref,
      }));
      expect(fields.every(({ ref }) => ref)).toBe(true);
      const check = () => command("fill_protected", { fields }, null);
      const bind = (verified: { pageOrigin: string; fieldOrigins: string[] }) => ({
        pageOrigin: verified.pageOrigin,
        fields: fields.map((field, i) => ({ ...field, origin: verified.fieldOrigins[i] })),
      });
      return { check, bind };
    };

    await page.goto("http://insecure.test/");
    const insecure = await prepare([
      ["Card number", "number"],
      ["Expiry", "expiry"],
    ]);
    expect(await insecure.check()).toMatchObject({ ok: false });
    await expect(page.getByLabel("Card number")).toBeEmpty();

    await page.goto(merchant);
    const simple = await prepare([
      ["Card number", "number"],
      ["Expiry", "expiry"],
      ["Security code", "securityCode"],
    ]);
    const verifiedSimple = await simple.check();
    expect(verifiedSimple).toMatchObject({ ok: true, pageOrigin: merchant });
    await expect(page.getByLabel("Card number")).toBeEmpty();
    const boundSimple = simple.bind(verifiedSimple);
    await page.getByLabel("Expiry").evaluate((el) => {
      Object.assign(el.parentElement!.style, { height: "0", overflow: "hidden" });
    });
    expect(await command("fill_protected", boundSimple, [number, "12/49", code])).toMatchObject({
      ok: false,
      uncertain: false,
    });
    await page.getByLabel("Expiry").evaluate((el) => {
      Object.assign(el.parentElement!.style, { height: "", overflow: "" });
    });
    await page.getByLabel("Expiry").evaluate((el) => {
      el.style.opacity = "0";
    });
    expect(await command("fill_protected", boundSimple, [number, "12/49", code])).toMatchObject({
      ok: false,
      uncertain: false,
    });
    await expect(page.getByLabel("Card number")).toBeEmpty();
    await page.getByLabel("Expiry", { exact: true }).evaluate((el) => {
      el.style.opacity = "1";
      el.style.transform = "translateY(4000px)";
    });
    expect(await command("fill_protected", boundSimple, [number, "12/49", code])).toMatchObject({
      ok: false,
      uncertain: false,
    });
    await page.getByLabel("Expiry", { exact: true }).evaluate((el) => {
      el.style.transform = "";
    });
    expect(await command("fill_protected", boundSimple, [number, "12/49", code])).toEqual({
      ok: true,
      filled: true,
    });
    await expect(page.getByLabel("Card number")).toHaveValue(number);
    await expect(page.getByLabel("Expiry")).toHaveValue("12 / 49");
    await expect(page.getByLabel("Security code")).toHaveValue(code);
    expect(JSON.stringify(await command("snapshot"))).not.toContain("12 / 49");

    await page.goto(merchant);
    const partial = await prepare([
      ["Card number", "number"],
      ["Expiry", "expiry"],
    ]);
    const checkedPartial = await partial.check();
    expect(checkedPartial.ok).toBe(true);
    await page.getByLabel("Card number").evaluate((el) => {
      el.addEventListener("input", () =>
        document.querySelector('[placeholder="MM / YY"]')?.remove(),
      );
    });
    const uncertain = await command("fill_protected", partial.bind(checkedPartial), [
      number,
      "12/49",
    ]);
    expect(uncertain).toMatchObject({ ok: false, uncertain: true });
    await expect(page.getByLabel("Card number")).toHaveValue(number);
    expect(JSON.stringify(await command("snapshot"))).not.toContain(number);

    await page.goto(`${merchant}/split`);
    const split = await prepare([
      ["Card number", "number"],
      ["Month", "expiryMonth"],
      ["Year", "expiryYear"],
    ]);
    const verifiedSplit = await split.check();
    expect(verifiedSplit.ok).toBe(true);
    expect(
      await command("fill_protected", split.bind(verifiedSplit), [number, "12", "49"]),
    ).toEqual({ ok: true, filled: true });
    await expect(page.getByLabel("Month")).toHaveValue("12");
    await expect(page.getByLabel("Year")).toHaveValue("2049");

    await page.goto(`${merchant}/framed`);
    const pairs: [string, string][] = [
      ["Card number", "number"],
      ["Security code", "securityCode"],
      ["Month", "expiryMonth"],
      ["Year", "expiryYear"],
    ];
    const framed = await prepare(pairs);
    const verifiedFramed = await framed.check();
    expect(verifiedFramed).toEqual({
      ok: true,
      pageOrigin: merchant,
      fieldOrigins: [processor, verification, merchant, merchant],
    });
    const boundFramed = framed.bind(verifiedFramed);
    const values = [number, code, "12", "49"];
    await page.locator("#verification").evaluate((el) => {
      el.style.opacity = "0";
    });
    expect(await command("fill_protected", boundFramed, values)).toMatchObject({
      ok: false,
      uncertain: false,
    });
    await page.locator("#verification").evaluate((el) => {
      el.style.opacity = "1";
      el.style.transform = "translateY(4000px)";
    });
    expect(await command("fill_protected", boundFramed, values)).toMatchObject({
      ok: false,
      uncertain: false,
    });
    await page.locator("#verification").evaluate((el) => {
      el.style.transform = "";
    });
    await expect(page.frameLocator("#number").getByLabel("Card number")).toBeEmpty();
    const navigation = page.waitForEvent(
      "framenavigated",
      (frame) => frame.url() === `${verification}/`,
    );
    await page.locator("#number").evaluate((el: HTMLIFrameElement, url) => {
      el.src = url;
    }, verification);
    await navigation;
    expect(await command("fill_protected", boundFramed, values)).toMatchObject({
      ok: false,
      uncertain: false,
    });
    await expect(page.frameLocator("#verification").getByLabel("Security code")).toBeEmpty();

    await page.goto(`${merchant}/framed`);
    const refreshed = await prepare(pairs);
    expect(
      await command("fill_protected", refreshed.bind(await refreshed.check()), values),
    ).toEqual({ ok: true, filled: true });
    await expect(page.frameLocator("#number").getByLabel("Card number")).toHaveValue(number);
    await expect(page.frameLocator("#verification").getByLabel("Security code")).toHaveValue(code);
    await expect(page.getByLabel("Month")).toHaveValue("12");
    await expect(page.getByLabel("Year")).toHaveValue("2049");
    expect(JSON.stringify(await command("snapshot"))).not.toContain("2049");
    await captureScreenshot(page, testInfo, "protected-checkout-desktop");
    await page.setViewportSize({ width: 390, height: 844 });
    await captureScreenshot(page, testInfo, "protected-checkout-phone");
  } finally {
    await browser.close();
    await rm(profile, { recursive: true, force: true });
  }
});
