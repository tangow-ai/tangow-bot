// Needs the Vite dev server: the fixture is served from source and is not a build entry.
import { homeWidgetHtml, normalizeHomeWidget } from "@tangow/core/home-widget";
import { captureScreenshot } from "./helpers";
import { expect, test } from "./test";

const html = `
<div class="stack">
  <h1>Launch overview</h1>
  <div class="grid"><div class="card stat"><div class="value">3</div><div class="label">Ready to launch</div></div><div class="card"><span class="badge">On track</span><p>Research, writing and support.</p></div></div>
  <figure class="media"><img src="https://media.example.test/view.svg" alt="Mountain landscape"><figcaption>A view from the trail</figcaption></figure>
  <div class="row"><button class="button" onclick="this.textContent='Reviewed'">Review checklist</button><a href="https://destination.example.test/view">Read the guide</a></div>
  <small id="parent"></small><small id="network"></small>
</div>
<script>
try { window.parent.document.body; document.getElementById('parent').textContent = 'Parent accessible'; }
catch { document.getElementById('parent').textContent = 'Parent blocked'; }
fetch('https://network.example.test/data').then(() => document.getElementById('network').textContent = 'Fetch allowed', () => document.getElementById('network').textContent = 'Fetch blocked');
</script>`;

test("artifact widgets isolate scripts and network, retain links, and open in full screen", async ({
  page,
  context,
}, testInfo) => {
  let reads = 0;
  const networkRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("network.example.test")) networkRequests.push(request.url());
  });
  // Interception supplies immutable artifact bytes and HTTPS media without external services.
  // HTTP caching is irrelevant here: this spec checks sandbox and frame lifecycle, not caching.
  await page.route("**/rpc/artifacts/get", async (route) => {
    reads += 1;
    await route.fulfill({
      json: {
        json: {
          id: "widget-1",
          name: "view.html",
          mimeType: "text/html",
          contentBase64: Buffer.from(html).toString("base64"),
        },
      },
    });
  });
  await context.route("https://media.example.test/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450"><path fill="#ddd" d="M0 0h800v450H0z"/><path fill="#777" d="m0 450 300-350 200 200 120-130 180 280"/></svg>',
    }),
  );
  await context.route("https://destination.example.test/**", (route) =>
    route.fulfill({ body: "Guide destination" }),
  );
  await page.goto("/e2e/fixtures/widget.html");
  const inline = page.frameLocator("iframe").first();
  await expect(inline.getByText("Parent blocked", { exact: true })).toBeVisible();
  await expect(inline.getByText("Fetch blocked", { exact: true })).toBeVisible();
  await expect(inline.getByAltText("Mountain landscape")).toBeVisible();
  expect(
    await inline
      .getByAltText("Mountain landscape")
      .evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0),
  ).toBe(true);
  await expect(page.locator("iframe")).toHaveAttribute("srcdoc", /Content-Security-Policy/);
  expect(networkRequests).toEqual([]);
  const contentHeight = await inline
    .locator("body")
    .evaluate((body) => Math.ceil(body.getBoundingClientRect().height));
  expect(contentHeight).toBeGreaterThan(640);
  await expect(page.locator("iframe")).toHaveCSS("height", `${contentHeight}px`);
  const popupPromise = context.waitForEvent("page");
  await inline.getByRole("link", { name: "Read the guide" }).click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL("https://destination.example.test/view");
  await popup.close();
  await expect(inline.getByRole("button", { name: "Review checklist" })).toBeVisible();
  await inline.getByRole("button", { name: "Review checklist" }).click();
  await expect(inline.getByRole("button", { name: "Reviewed", exact: true })).toBeVisible();
  await page.evaluate(() => {
    window.postMessage(JSON.stringify({ tangowWidgetHeight: 1 }), "*");
    document.documentElement.dataset.theme = "dark";
  });
  await expect(inline.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(inline.getByRole("button", { name: "Reviewed", exact: true })).toBeVisible();
  await expect(page.locator("iframe")).toHaveCSS("height", `${contentHeight}px`);
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await expect(inline.locator("html")).toHaveAttribute("data-theme", "light");
  await captureScreenshot(page, testInfo, "widget-desktop");
  await page.getByRole("button", { name: "Open in full screen" }).focus();
  await page.getByRole("button", { name: "Open in full screen" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.frameLocator("iframe").getByRole("button", { name: "Review checklist" }),
  ).toBeVisible();
  await captureScreenshot(page, testInfo, "widget-full-screen");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(inline.getByRole("button", { name: "Reviewed", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "widget-phone");
  expect(reads).toBe(1);
});

test("an iPhone widget's drawing keeps its shape and fits whole on any screen", async ({
  page,
}, testInfo) => {
  const line = (value: string, size: number, weight = "regular") => ({
    type: "text",
    value,
    size,
    weight,
  });
  const drawn = normalizeHomeWidget(
    {
      summary: "Train de 8 h 04",
      expires_at: "2026-03-12T09:00:00Z",
      layout: {
        background: { linear: ["#14327A", "#2C6DB5"], from: [0, 0], to: [1, 1] },
        tree: {
          type: "vstack",
          align: "leading",
          width: "fill",
          height: "fill",
          children: [
            line("Lyon Part-Dieu", 17, "semibold"),
            line("8 h 04", 64, "bold"),
            { type: "spacer" },
            line("Voiture 12, place 45", 17),
            line("Arrivée à 10 h 02, puis le tram T3 jusqu'au bureau du quai", 17),
            line("Voie 12", 17),
          ].map((node) => ({ ...node, ...("value" in node && { color: "#FFFFFF" }) })),
        },
      },
    },
    new Date("2026-03-12T08:00:00Z"),
  );
  if ("errors" in drawn) throw new Error(drawn.errors.join());
  await page.route("**/rpc/artifacts/get", (route) =>
    route.fulfill({
      json: {
        json: {
          id: "widget-1",
          name: "train.html",
          mimeType: "text/html",
          contentBase64: Buffer.from(homeWidgetHtml(drawn.frames[0]!)).toString("base64"),
        },
      },
    }),
  );
  await page.goto("/e2e/fixtures/widget.html");
  const widget = page.frameLocator("iframe").getByRole("img", { name: "Train de 8 h 04" });
  for (const { name, width } of [
    { name: "desktop", width: 1280 },
    { name: "phone", width: 390 },
  ]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(() =>
        widget.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const inside = [...element.querySelectorAll(".light .text")].every((text) => {
            const { right, bottom } = text.getBoundingClientRect();
            return right <= box.right && bottom <= box.bottom;
          });
          return { inside, ratio: Math.round((100 * box.width) / box.height) };
        }),
      )
      .toEqual({ inside: true, ratio: 214 });
    await captureScreenshot(page, testInfo, `iphone-widget-${name}`);
  }
});

test("an iPhone widget's rings and gaps keep the size they were given", async ({ page }) => {
  const drawn = normalizeHomeWidget(
    {
      summary: "Un quart",
      expires_at: "2026-03-12T09:00:00Z",
      layout: {
        tree: {
          type: "hstack",
          children: [
            {
              type: "circle",
              width: 40,
              height: 40,
              trim: [0, 0.25],
              stroke: "foreground",
              strokeWidth: 8,
            },
            { type: "spacer", width: 12 },
            { type: "text", value: "25 %" },
          ],
        },
      },
    },
    new Date("2026-03-12T08:00:00Z"),
  );
  if ("errors" in drawn) throw new Error(drawn.errors.join());
  await page.setContent(homeWidgetHtml(drawn.frames[0]!));
  const measured = await page.locator("#home-widget .light").evaluate((element) => {
    const ring = element.querySelector("svg")!.getBoundingClientRect();
    const text = element.querySelector(".text")!.getBoundingClientRect();
    // The middle of each quarter, clockwise from the right.
    const quarters = [45, 135, 225, 315].map((degrees) => {
      const [x, y] = [Math.cos, Math.sin].map((f) => 20 + 20 * f((degrees * Math.PI) / 180));
      const hit = document.elementFromPoint(ring.x + x!, ring.y + y!);
      return hit instanceof SVGGeometryElement;
    });
    return { quarters, gap: Math.round(text.left - ring.right) };
  });
  expect(measured).toEqual({ quarters: [true, false, false, false], gap: 12 });
});

test("caps and shrinks content height, then hides a widget that navigates its own frame", async ({
  page,
}) => {
  // Interception supplies an artifact that navigates itself; caching does not affect this lifecycle proof.
  await page.route("**/rpc/artifacts/get", (route) =>
    route.fulfill({
      json: {
        json: {
          contentBase64: Buffer.from(
            `<button onclick="document.getElementById('panel').hidden=true">Collapse</button><button onclick="location.href='about:blank'">Leave</button><div id="panel" style="height:25000px"></div>`,
          ).toString("base64"),
        },
      },
    }),
  );
  await page.goto("/e2e/fixtures/widget.html");
  await expect(page.locator("iframe")).toHaveCSS("height", "20000px");
  const frame = page.frameLocator("iframe");
  await frame.getByRole("button", { name: "Collapse" }).click();
  const collapsed = await frame
    .locator("body")
    .evaluate((body) => Math.ceil(body.getBoundingClientRect().height));
  expect(collapsed).toBeLessThan(200);
  await expect(page.locator("iframe")).toHaveCSS("height", `${collapsed}px`);
  await frame.getByRole("button", { name: "Leave" }).click();
  await expect(page.locator("iframe")).toBeHidden();
});

test("kit markup gets keyboard tabs, sortable columns and a bar chart, and stays readable when it does not fit", async ({
  page,
}, testInfo) => {
  const photo = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="#8a9a7b"/></svg>')}`;
  const kit = `
<div class="stack">
  <div class="checklist"><div class="checklist-head"><strong>Before you go</strong><small>2/4</small></div><div class="track" aria-hidden="true" style="--kit-value:0.5"></div><ul class="tasks" role="list"><li class="task"><input type="checkbox" disabled checked aria-labelledby="kit-task-1"><div id="kit-task-1"><p>Passport valid until 2030</p></div></li><li class="task"><input type="checkbox" disabled checked aria-labelledby="kit-task-2"><div id="kit-task-2"><p>Rail pass ordered</p></div></li><li class="task"><input type="checkbox" disabled aria-labelledby="kit-task-3"><div id="kit-task-3"><p>Activate the eSIM</p></div></li><li class="task"><input type="checkbox" disabled aria-labelledby="kit-task-4"><div id="kit-task-4"><p>Plug adapter, type A</p></div></li></ul></div>
  <div class="meter"><strong id="kit-meter-1">Trip budget</strong><div class="meter-head"><span class="value">3 840 €</span><small>/ 5 000 €</small><small>77%</small></div><div class="track" role="meter" aria-labelledby="kit-meter-1" aria-describedby="kit-meter-1-note" aria-valuemin="0" aria-valuemax="5000" aria-valuenow="3840" aria-valuetext="3 840 € / 5 000 €" data-mark style="--kit-value:0.768;--kit-mark:0.72"></div><small id="kit-meter-1-note">Mark: €3,600 planned by now</small></div>
  <div class="meter"><strong id="kit-meter-2">Savings</strong><div class="meter-head"><span class="value">1 200 €</span><small>/ 2 000 €</small><small>60%</small></div><div class="track" role="meter" aria-labelledby="kit-meter-2" aria-valuemin="0" aria-valuemax="2000" aria-valuenow="1200" aria-valuetext="1 200 € / 2 000 €" style="--kit-value:0.6"></div></div>
  <div data-kit="tabs" aria-label="Kyoto days"><section class="stack" data-tab="Day 3"><p>Tuesday, April 16 · Kyoto and Nara</p><ol class="timeline" role="list"><li><span class="time">07:00</span><span><strong>Fushimi Inari</strong><small>Before the crowds · 2 h on foot</small></span></li><li data-kind="transit"><span class="time">10:30</span><span><strong>Train to Nara</strong><small>JR Nara Line · 45 min</small></span></li><li><span class="time">12:30</span><span><strong>Lunch in Naramachi</strong><small>Booked for 2</small></span></li><li><span class="time">14:30</span><span><strong>Nara Park and Tōdai-ji</strong><small>The deer, then the Great Buddha</small></span></li><li data-kind="transit"><span class="time">18:30</span><span><strong>Back to Kyoto</strong><small>JR Nara Line · 45 min</small></span></li><li><span class="time">9:45 PM</span><span><strong>Night walk in Pontochō</strong></span></li></ol></section><section class="stack" data-tab="Day 4"><p>Wednesday, April 17 · Kyoto</p><ol class="timeline" role="list"><li><span class="time">09:00</span><span><strong>Kiyomizu-dera</strong><small>1 h 30 on foot</small></span></li><li><span class="time">13:00</span><span><strong>Lunch in Gion</strong></span></li></ol></section></div>
  <div class="compare" data-options="3"><table role="table"><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Quote</th><th scope="col" role="columnheader">Sakura Voyages</th><th scope="col" role="columnheader">Kyoto Trails</th><th scope="col" role="columnheader">Japan Authentic</th></tr></thead><tbody role="rowgroup"><tr role="row"><th scope="row" role="rowheader">Price per person</th><td role="cell"><span class="compare-option" aria-hidden="true">Sakura Voyages</span><span>€3,890</span></td><td role="cell"><span class="compare-option" aria-hidden="true">Kyoto Trails</span><span>€4,190</span></td><td role="cell"><span class="compare-option" aria-hidden="true">Japan Authentic</span><span><strong>€3,650</strong></span></td></tr><tr role="row"><th scope="row" role="rowheader">Length</th><td role="cell"><span class="compare-option" aria-hidden="true">Sakura Voyages</span><span>12 days</span></td><td role="cell"><span class="compare-option" aria-hidden="true">Kyoto Trails</span><span><strong>14 days</strong></span></td><td role="cell"><span class="compare-option" aria-hidden="true">Japan Authentic</span><span>11 days</span></td></tr><tr role="row"><th scope="row" role="rowheader">Nights in Kyoto</th><td role="cell"><span class="compare-option" aria-hidden="true">Sakura Voyages</span><span>2</span></td><td role="cell"><span class="compare-option" aria-hidden="true">Kyoto Trails</span><span><strong>4</strong></span></td><td role="cell"><span class="compare-option" aria-hidden="true">Japan Authentic</span><span>2</span></td></tr><tr role="row"><th scope="row" role="rowheader">Pace</th><td role="cell"><span class="compare-option" aria-hidden="true">Sakura Voyages</span><span>Brisk</span></td><td role="cell"><span class="compare-option" aria-hidden="true">Kyoto Trails</span><span>Relaxed</span></td><td role="cell"><span class="compare-option" aria-hidden="true">Japan Authentic</span><span>Brisk</span></td></tr></tbody><tbody class="compare-same" role="rowgroup"><tr role="row"><th scope="row" role="rowheader">Flights</th><td role="cell" colspan="3"><span>Return, included</span></td></tr><tr role="row"><th scope="row" role="rowheader">Guide</th><td role="cell" colspan="3"><span>French-speaking</span></td></tr></tbody></table></div>
  <div class="compare" data-options="2"><table role="table"><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Hotel</th><th scope="col" role="columnheader">Gion Inn</th><th scope="col" role="columnheader">Station Hotel</th></tr></thead><tbody role="rowgroup"><tr role="row"><th scope="row" role="rowheader">Per night</th><td role="cell"><span class="compare-option" aria-hidden="true">Gion Inn</span><span><strong>€240</strong></span></td><td role="cell"><span class="compare-option" aria-hidden="true">Station Hotel</span><span>€310</span></td></tr><tr role="row"><th scope="row" role="rowheader">Walk to Yasaka</th><td role="cell"><span class="compare-option" aria-hidden="true">Gion Inn</span><span>5 min</span></td><td role="cell"><span class="compare-option" aria-hidden="true">Station Hotel</span><span>25 min</span></td></tr></tbody><tbody class="compare-same" role="rowgroup"><tr role="row"><th scope="row" role="rowheader">Breakfast</th><td role="cell" colspan="2"><span>Included</span></td></tr></tbody></table></div>
  <div data-kit="tabs" aria-label="Trip days">
    <section data-tab="Day 1"><p>Canal walk</p></section>
    <section data-tab="Day 2"><p>Museum</p></section>
    <section data-tab="Day 3"><p>Gardens</p></section>
  </div>
  <table data-kit="chart sort">
    <caption>Units by region</caption>
    <thead><tr><th>Region</th><th>March</th><th>February</th></tr></thead>
    <tbody>
      <tr><th>South</th><td>240</td><td>220</td></tr>
      <tr><th>North</th><td>1,320</td><td>280</td></tr>
      <tr><th>West</th><td>180</td><td>200</td></tr>
    </tbody>
  </table>
  <div data-kit="tabs"><section data-tab="Only"><p>Single panel</p></section></div>
  <div data-kit="tabs">
    <table data-tab="Share" data-kit="chart" hidden>
      <caption>Share of time</caption>
      <thead><tr><th>Task</th><th>Share</th></tr></thead>
      <tbody><tr><th>Reading</th><td>0.125</td></tr><tr><th>Writing</th><td data-value="0.5">half</td></tr></tbody>
    </table>
    <section data-tab="Notes"><p>Notes panel</p><pre><code>const total = rows.map((row) => row.cells[1].textContent).filter(Boolean).reduce(add, 0);</code></pre></section>
  </div>
  <table data-kit="chart"><thead><tr><th>Fund</th><th>Value</th></tr></thead><tbody><tr><th>Main</th><td>$123,456,789.00</td></tr></tbody></table>
  <div class="row"><span class="badge">Live</span><dl><dt>Check-in</dt><dd>3 pm</dd></dl></div>
  <div class="grid">
    <div class="card"><table data-kit="chart"><thead><tr><th>City</th><th>Rain</th></tr></thead><tbody><tr><th>San Francisco</th><td>12</td></tr><tr><th>Los Angeles</th><td>4</td></tr></tbody></table></div>
    <div class="card"><table data-kit="chart"><thead><tr><th>City</th><th>Rain</th></tr></thead><tbody><tr><th>Portland</th><td>30</td></tr><tr><th>Seattle</th><td>38</td></tr></tbody></table><div class="item"><img src="${photo}" alt="Laptop"><span><strong>Studio laptop</strong></span><span class="value">€1,299.00</span></div></div>
  </div>
  <a class="item" href="https://example.test/inn"><img src="${photo}" alt="Courtyard"><span><strong>Kyoto Machiya Inn</strong><small>Gion · 5 min to Yasaka</small></span><span class="value">€240</span></a>
  <div class="item"><span><strong>Ace Hotel Kyoto</strong><small>Karasuma</small></span><span class="value">€310</span></div>
  <div class="item"><img src="${photo}" alt="Suite"><span><strong>Garden suite</strong></span><span class="value">€1,299.00 per night including taxes and fees</span></div>
  <div class="rail" tabindex="0" aria-label="Watches">
    <div class="card stack"><figure class="media"><img src="${photo}" alt="Dress watch"></figure><p><strong>36 mm</strong> · Classic</p></div>
    <div class="card stack"><figure class="media"><img src="${photo}" alt="Field watch"></figure><p><strong>40 mm</strong> · Everyday</p></div>
    <div class="card stack"><figure class="media"><img src="${photo}" alt="Diver watch"></figure><p><strong>44 mm</strong> · Sporty</p></div>
  </div>
  <p class="row"><span class="badge" data-tone="success">Open now</span><span class="badge">Mild</span></p>
  <table data-kit="chart" data-type="line" hidden>
    <caption>5K times</caption>
    <thead><tr><th>Run</th><th>Time</th></tr></thead>
    <tbody><tr><td>Run 1</td><td>28:10</td></tr><tr><td>Run 2</td><td>26:55</td></tr><tr><td>Run 3</td><td>25:40</td></tr></tbody>
  </table>
  <table data-kit="chart" data-type="line" hidden>
    <thead><tr><th>Day</th><th>Score</th><th>Goal</th></tr></thead>
    <tbody><tr><td>Mon</td><td>3</td><td>5</td></tr><tr><td>Tue</td><td>3</td><td>5</td></tr></tbody>
  </table>
  <table data-kit="chart" data-type="line" hidden>
    <caption>Profit</caption>
    <thead><tr><th>Month</th><th>Net profit</th><th>Target</th></tr></thead>
    <tbody><tr><td>Jan</td><td>$120</td><td>$150</td></tr><tr><td>Feb</td><td>-$50</td><td>$150</td></tr><tr><td>Mar</td><td>$75</td><td>$150</td></tr></tbody>
  </table>
</div>`;
  // Interception supplies the artifact bytes; this spec checks the kit's behaviour, not caching.
  await page.route("**/rpc/artifacts/get", (route) =>
    route.fulfill({ json: { json: { contentBase64: Buffer.from(kit).toString("base64") } } }),
  );
  await page.goto("/e2e/fixtures/widget.html");
  const frame = page.frameLocator("iframe");
  const tabs = frame.getByRole("tablist", { name: "Trip days" });
  const trip = frame.locator('[aria-label="Trip days"][data-kit]');
  await expect(tabs.getByRole("tab")).toHaveText(["Day 1", "Day 2", "Day 3"]);
  await expect(trip.getByRole("tabpanel")).toHaveText("Canal walk");
  await tabs.getByRole("tab", { name: "Day 1" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tabs.getByRole("tab", { name: "Day 2" })).toBeFocused();
  await expect(trip.getByRole("tabpanel")).toHaveText("Museum");
  await page.keyboard.press("End");
  await expect(trip.getByRole("tabpanel")).toHaveText("Gardens");
  await tabs.getByRole("tab", { name: "Day 1" }).click();
  await expect(trip.getByRole("tabpanel")).toHaveText("Canal walk");
  expect(
    await tabs
      .getByRole("tab", { name: "Day 1" })
      .evaluate((tab) => tab.getBoundingClientRect().height),
  ).toBeGreaterThanOrEqual(44);

  // The meter takes its name and description from the visible label and note around it.
  const budget = frame.getByRole("meter", { name: "Trip budget" });
  await expect(budget).toHaveAccessibleDescription("Mark: €3,600 planned by now");

  // Every event's title starts in one column, however long its time.
  const titles = await frame
    .locator(".timeline strong:visible")
    .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().x));
  expect(new Set(titles).size).toBe(1);

  // One panel is not a tab set: it stays as written.
  await expect(frame.getByText("Single panel")).toBeVisible();
  await expect(frame.getByRole("tab", { name: "Only" })).toHaveCount(0);

  const bars = frame.locator("figure:not([role=img])").first().locator(".kit-chart-bar");
  await expect(bars).toHaveText(["240", "220", "1,320", "280", "180", "200"]);
  const widths = await bars.evaluateAll((elements) =>
    elements.map((element) => Number.parseFloat(getComputedStyle(element, "::after").width)),
  );
  expect(widths[2]).toBeGreaterThan(widths[0]!);
  expect(widths[0]).toBeGreaterThan(widths[4]!);
  await expect(
    frame.locator("figure:not([role=img])").first().locator(".kit-chart-legend span"),
  ).toHaveText(["March", "February"]);

  const region = () => frame.locator("table[data-kit~=sort] tbody th").allTextContents();
  const march = frame.getByRole("columnheader", { name: "March" });
  await march.getByRole("button").click();
  await expect(march).toHaveAttribute("aria-sort", "descending");
  expect(await region()).toEqual(["North", "South", "West"]);
  await march.getByRole("button").click();
  await expect(march).toHaveAttribute("aria-sort", "ascending");
  expect(await region()).toEqual(["West", "South", "North"]);
  const name = frame.getByRole("columnheader", { name: "Region" });
  await name.getByRole("button").click();
  await expect(name).toHaveAttribute("aria-sort", "ascending");
  await expect(march).toHaveAttribute("aria-sort", "none");
  expect(await region()).toEqual(["North", "South", "West"]);

  // A hidden table charted as a tab panel: its chart stays in the panel and carries the data.
  const share = frame.getByRole("img", { name: /Share of time/ });
  await expect(share).toHaveAccessibleName(
    "Share of time. Reading: Share 0.125. Writing: Share half",
  );
  const shares = await share
    .locator(".kit-chart-bar")
    .evaluateAll((elements) =>
      elements.map((element) => Number.parseFloat(getComputedStyle(element, "::after").width)),
    );
  expect(shares[1]! / shares[0]!).toBeCloseTo(4, 1);
  await frame.getByRole("tab", { name: "Notes" }).click();
  await expect(share).toBeHidden();
  await expect(frame.getByText("Notes panel")).toBeVisible();
  await frame.getByRole("tab", { name: "Share" }).click();

  // Clock times draw a line that ends at the latest point, named from the data; a flat series
  // has no shape to draw, so its table shows instead.
  const runs = frame.getByRole("img", { name: /5K times/ });
  await expect(runs).toHaveAccessibleName(
    "5K times. Run 1: Time 28:10. Run 2: Time 26:55. Run 3: Time 25:40",
  );
  await expect(runs.locator(".kit-line-head")).toHaveText("25:40");
  await expect(runs.locator(".kit-chart-legend")).toHaveText("Time");
  await expect(runs.locator(".kit-line-axis span")).toHaveText(["Run 1", "Run 3"]);
  // The fastest, latest run sits at the plot's bottom end.
  const plot = await runs.locator(".kit-line-plot").boundingBox();
  const dot = await runs.locator(".kit-line-dot").boundingBox();
  expect(dot!.x + dot!.width / 2).toBeCloseTo(plot!.x + plot!.width, 0);
  expect(dot!.y + dot!.height / 2).toBeCloseTo(plot!.y + plot!.height - 1, 0);
  await expect(frame.getByRole("table").filter({ hasText: "Mon" })).toBeVisible();
  // A negative amount with a currency sign still counts, so the first column leads.
  await expect(frame.getByRole("img", { name: /Profit/ }).locator(".kit-line-head")).toHaveText(
    "$75",
  );

  await captureScreenshot(page, testInfo, "widget-kit-desktop");
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await expect(frame.locator("html")).toHaveAttribute("data-theme", "dark");
  await captureScreenshot(page, testInfo, "widget-kit-desktop-dark");
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await frame.getByRole("tab", { name: "Notes" }).click();
  // Bars in two side-by-side cards keep a visible length on a phone.
  const narrow = await frame
    .locator(".card .kit-chart-bar")
    .evaluateAll((elements) =>
      elements.map((element) => Number.parseFloat(getComputedStyle(element, "::after").width)),
    );
  expect(Math.min(...narrow)).toBeGreaterThan(8);
  // Facts beside a badge in a row keep their width instead of collapsing to a letter per line.
  expect(await frame.locator(".row dl").evaluate((list) => list.clientWidth)).toBeGreaterThan(100);
  // An item in a narrow card keeps its title readable next to a long price.
  expect(
    await frame
      .locator(".card .item > span:not(.value)")
      .evaluate((title) => title.getBoundingClientRect().width),
  ).toBeGreaterThan(40);
  // So does an item whose value is longer than the row, at full width on a phone.
  expect(
    await frame
      .getByText("Garden suite")
      .evaluate((title) => title.parentElement!.getBoundingClientRect().width),
  ).toBeGreaterThan(40);
  // A long line of code and a long chart value wrap instead of widening the page on a phone,
  // and a rail of cards scrolls inside itself.
  expect(await frame.locator("html").evaluate((root) => root.scrollWidth <= root.clientWidth)).toBe(
    true,
  );
  const rail = frame.locator(".rail");
  expect(await rail.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  await rail.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => rail.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  // On a phone, three options turn each criterion into a heading over one line per option,
  // while two options stay side by side in the table.
  await expect(frame.locator('.compare[data-options="3"] tr').first()).toHaveCSS(
    "display",
    "block",
  );
  await expect(frame.locator('.compare[data-options="2"] tr').first()).toHaveCSS(
    "display",
    "table-row",
  );
  // Stacked, the comparison still exposes its rows and cells to assistive tech.
  await expect(frame.getByRole("rowheader", { name: "Length" })).toBeVisible();
  await frame.getByRole("tab", { name: "Share" }).click();
  await captureScreenshot(page, testInfo, "widget-kit-phone");
});

test("a widget that could not load says so in one line and loads again on Retry", async ({
  page,
}, testInfo) => {
  let reads = 0;
  // Interception fails the first read, then supplies the bytes; this spec checks the retry.
  await page.route("**/rpc/artifacts/get", (route) => {
    reads += 1;
    if (reads === 1) return route.fulfill({ status: 500, json: {} });
    return route.fulfill({
      json: { json: { contentBase64: Buffer.from("<p>Loaded again</p>").toString("base64") } },
    });
  });
  await page.goto("/e2e/fixtures/widget.html");
  await expect(page.getByText("Could not load this file.")).toBeVisible();
  await captureScreenshot(page, testInfo, "widget-error");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.frameLocator("iframe").getByText("Loaded again")).toBeVisible();
  expect(reads).toBe(2);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("the full-screen button sits in the title row above the widget, at touch size", async ({
    page,
  }, testInfo) => {
    // Interception supplies a widget whose top end corner holds a value a button could cover.
    await page.route("**/rpc/artifacts/get", (route) =>
      route.fulfill({
        json: {
          json: {
            contentBase64: Buffer.from(
              `<div class="grid"><div class="stat"><div class="label">March</div><div class="value">1,220</div></div><div class="stat"><div class="label">February</div><div class="value">1,160</div></div></div>`,
            ).toString("base64"),
          },
        },
      }),
    );
    await page.goto("/e2e/fixtures/widget.html");
    await expect(page.frameLocator("iframe").getByText("1,160")).toBeVisible();
    await expect(page.getByText("Launch overview", { exact: true })).toBeVisible();
    const open = page.getByRole("button", { name: "Open in full screen" });
    await expect(open).toBeVisible();
    const frame = await page.locator("iframe").boundingBox();
    const button = await open.boundingBox();
    expect(button!.y + button!.height).toBeLessThanOrEqual(frame!.y + 1);
    expect(button!.height).toBeGreaterThanOrEqual(44);
    await captureScreenshot(page, testInfo, "widget-touch-phone");
    await open.tap();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
});
