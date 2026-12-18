import type { Page } from "@playwright/test";
import { captureBothThemes, captureScreenshot, completeOnboarding, rpc, signup } from "./helpers";
import { expect, test } from "./test";

// A 240 x 180 picture: sky, sun and a hill.
const picture =
  "iVBORw0KGgoAAAANSUhEUgAAAPAAAAC0CAIAAAAl/ja/AAACpklEQVR42u3dwU3EMABFwW2KPuiDYqiBHmiGMy1QAAduSEDYzSb280ivgW/NMbEvz69vUqaLIxDQEtAS0BLQAloCWgJaAloCWkBLQEtAS0BLQAtoCWgJaAloCWgBLQEtAS0BLQEtoCWgJaAloCWgBbSm7uP9ZXtAq+A4IBtojlOygaY5ZRpolFOsgaY5ZRpolFOsgaY5ZRpomlOmgaY5ZRpomlOmgQYaaNE8qmmgaU6ZBhpooEXzqKaBpjllGmiggRbQQGsFzaebBhpooAU00FpE87mmgQYaaAENtIAGWkADDTTQAhpoAQ20gAZaQAMNNNACGmgBDbSABhpooIFm2vfQAhpoAQ20/PUNNNBAAw000GLa3XZa1/QIhwM00ECLaTf4K2x6nGMBGmigxbR3CpU0PdqBAM20t77F9JCagca6Qxlopmuagca6QxlopmuagSY74hhoslOOgVYzoAW0BLQEtAS0gJaAloCWgJaAFtAS0BLQEtAS0AJaAloCWgJaAlpAS0BLQEtAS0ALaAloCWgJaAloZUE/PD59tchge1cBvchye5cD3V5ub3vvb6CTy+1t790EurTc3vbe/4EOLLe3vfdK0PMut7e991bQ0y23t713N9CzLLe3vXd/0IMvt7e9946gx1xub3vvEaCHWm5ve++hoEdYbm977zmgT1xub3vvyaCPX25ve+8ooA9bbm9773Cg773c3vbecUHfabm97b0TgN53ub3tvTOB3mW5ve29U4K+Zbm97b1zg75iub3tvRHQ25fb295bA/3ncnvbe7Ogf1pub3tvH/S35fa29y4EWisEtICWgJaAloAW0BLQEtAS0BLQAloCWgJaAloCWkBLQEtAS0BLQAtoCWgJaAloCWgBLQEtAS0BLQEtoCWgpWP7BGDHQWT3vQzBAAAAAElFTkSuQmCC";

const b64 = (text: string) => Buffer.from(text).toString("base64");

/** A valid PDF of `pages` pages, each with a line of large text a viewer can paint. */
function makePdf(pages: number, line: (page: number) => string) {
  const objects: string[] = ["<< /Type /Catalog /Pages 2 0 R >>"];
  const font = 3 + pages * 2;
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i * 2} 0 R`).join(" ");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  for (let i = 0; i < pages; i++) {
    const stream = `BT /F1 36 Tf 72 700 Td (${line(i + 1)}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + i * 2} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  }
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  let out = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out);
}
const WINTER_PDF = makePdf(3, (n) => `Page ${n} of 3, Winter checklist`).toString("base64");

test("the Library opens from the rail and ⌘3, remembers its space, opens documents and images, and leads back to the conversation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signup(page, `library-${Date.now()}@tangow.test`, "password12", "Library");
  await completeOnboarding(page);
  const studio = await rpc<{ id: string }>(page, "spaces/create", { name: "Studio" });

  // The server lists the real Markdown file; an image joins the first space's list, and its bytes.
  await page.route("**/rpc/artifacts/list", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (route.request().headers()["x-tangow-space-id"] !== studio.id && Array.isArray(body.json)) {
      body.json.push({
        ...body.json[0],
        id: "img-1",
        versions: [{ ...body.json[0].versions[0], id: "img-1" }],
        name: "view.png",
        mimeType: "image/png",
        createdAt: new Date().toISOString(),
      });
    }
    await route.fulfill({ response, json: body });
  });
  await page.route("**/rpc/artifacts/get", async (route, request) => {
    if (request.postDataJSON()?.json?.artifactId !== "img-1") return route.fallback();
    await route.fulfill({
      json: {
        json: { id: "img-1", name: "view.png", mimeType: "image/png", contentBase64: picture },
      },
    });
  });
  await page.reload();
  await page
    .getByPlaceholder(/Message/)
    .fill("write path notes/library.md and attach it to the thread says # Quarterly report");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Preview library.md" })).toBeVisible({
    timeout: 30_000,
  });

  // The rail's tab opens the page: the column steps aside and the rail stays.
  await page.getByRole("tab", { name: "Library" }).click();
  const library = page.getByTestId("library");
  await expect(library).toBeVisible();
  await expect(page.getByTestId("bots-sidebar")).toHaveAttribute("data-collapsed", "true");
  // What bots handed over in their own conversations sits on the Bots shelf, as on Home.
  await expect(library.getByRole("heading", { name: "Bots" })).toBeVisible();
  const cards = library.getByTestId("library-card");
  await expect(cards).toHaveCount(2);
  // The sheet shows the document's own title, read from its first lines, not the raw Markdown.
  const document = cards.filter({ hasText: "library.md" });
  await expect(document).toContainText("Quarterly report");
  await expect(document).not.toContainText("# Quarterly");
  await expect(cards.filter({ hasText: "view.png" }).locator("img")).toHaveAttribute(
    "src",
    /^blob:/,
  );

  // A space with nothing in it shows nothing, and the choice outlives a reload.
  await library.getByTestId("library-filter").click();
  await page.getByRole("menuitem", { name: "Studio" }).click();
  await expect(cards).toHaveCount(0);
  await expect(library.getByText("What your bots make shows up here.")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("library-filter")).toHaveText("Studio");
  await page.getByTestId("library-filter").click();
  await page.getByRole("menuitem", { name: "All spaces" }).click();

  // A document opens in its viewer, which leads back to the message that carried it.
  await page.getByRole("tab", { name: "Home" }).click();
  await expect(library).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+3");
  await expect(cards).toHaveCount(2);
  await cards.filter({ hasText: "library.md" }).click();
  const viewer = page.getByRole("dialog", { name: "library.md" });
  await expect(viewer.getByRole("heading", { name: "Quarterly report" })).toBeVisible();
  await viewer.getByRole("button", { name: "View in conversation" }).click();
  await expect(page).toHaveURL(/\/app\/[^/?]+\?m=/);
  await expect(library).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Preview library.md" })).toBeVisible();

  // An image opens in the image viewer, which carries the same way back.
  await page.keyboard.press("ControlOrMeta+3");
  await cards.filter({ hasText: "view.png" }).click();
  const image = page.getByRole("dialog", { name: "Image, from Chief" });
  await expect(image.locator("img")).toHaveAttribute("src", /^blob:/);
  await expect(image.getByRole("button", { name: "View in conversation" })).toBeVisible();
  await page.keyboard.press("Escape");

  // At phone width a card is 148 wide, so the next one shows beside it.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(cards.first()).toBeVisible();
  expect((await cards.first().boundingBox())?.width).toBe(148);
});

type Seed = {
  name: string;
  mimeType: string;
  bot: string;
  body?: string;
  versions?: number;
  isWidget?: boolean;
};

const BRIEF =
  "# Quarterly report\n\nRevenue grew **12%** over the quarter.\n\n- Churn held at 2%\n- Two launches shipped\n\nNext: [plan](https://example.test) the autumn push.";
// A long document as bots write them: a note in italics, headings, lists and long paragraphs.
const GUIDE = [
  "# Lisbon in a few pages",
  "",
  "*Prepared from general knowledge; check prices and opening hours before you book.*",
  "",
  "## In short",
  "",
  "Lisbon spreads over seven hills along the Tagus. The old centre is compact and most of it is walkable, though the climbs are steep and the cobbles slippery after rain.",
  "",
  "## Must-sees",
  "",
  "- **Belém Tower** and the Jerónimos Monastery, best early in the morning",
  "- **Alfama**, its lanes and the castle above it",
  "- **Tram 28** across the old districts, crowded after ten",
  "",
  "## Getting around",
  "",
  "A rechargeable card covers the metro, trams, buses and the river ferries.",
].join("\n");
// A trip card with its own look, as bots write them, and a page only its script draws.
const TRIP_BUDGET = `<style>body{margin:0;padding:16px;background:#fff4e0;color:#3b2a14;font-family:sans-serif}h1{margin:0 0 8px;font-size:28px}p{font-size:18px;margin:4px 0}table{width:100%;margin-top:12px;border-collapse:collapse;font-size:18px}td{padding:6px 0;border-bottom:1px solid #d9b98a}</style><h1>Trip budget</h1><p>Four days in Lisbon</p><p>Flights and rooms are booked</p><table><tr><td>Flights</td><td>420</td></tr><tr><td>Rooms</td><td>360</td></tr><tr><td>Food</td><td>180</td></tr></table>`;
// Taller than its card: the crop falls mid-paragraph and fades into the card.
const OFFSITE_AGENDA = `<style>body{margin:0;padding:16px;font-family:sans-serif}h1{margin:0 0 8px;font-size:24px}p{font-size:17px;margin:0 0 10px;line-height:1.4}</style><h1>Spring offsite</h1><p>Two days by the lake for the design and product teams, with the roadmap review on the first morning.</p><p>Afternoons are kept free for walks, a boat trip and long lunches, and the evenings for a shared dinner.</p><p>Travel is booked for everyone; rooms are in the main house.</p>`;
const LIVE_MAP =
  "<div id=\"root\"></div><script>document.getElementById('root').textContent='Drawn'</script>";
const SEEDS: Seed[] = [
  { name: "lisbon-guide.md", mimeType: "text/markdown", bot: "Work", body: GUIDE, versions: 2 },
  { name: "brief-v3.md", mimeType: "text/markdown", bot: "Work", body: BRIEF, versions: 3 },
  {
    name: "nanny-housekeeping-checklist-for-the-winter-holidays-final.pdf",
    mimeType: "application/pdf",
    bot: "Work",
    versions: 2,
  },
  {
    name: "sales.csv",
    mimeType: "text/csv",
    bot: "Work",
    body: 'Region,Units,Revenue,Note\nNorth,120,4800,"Seasonal, up 4%"\nSouth,95,3900,Steady\nEast,143,5720,Best quarter\nWest,88,3520,Stock shortage',
  },
  { name: "lisbon.png", mimeType: "image/png", bot: "Travel", versions: 2 },
  { name: "porto.png", mimeType: "image/png", bot: "Travel", versions: 2 },
  { name: "Itinerary", mimeType: "text/html", bot: "Travel", isWidget: true, body: "<p>Day 1</p>" },
  { name: "Trip budget", mimeType: "text/html", bot: "Travel", isWidget: true, body: TRIP_BUDGET },
  { name: "Live map", mimeType: "text/html", bot: "Travel", isWidget: true, body: LIVE_MAP },
  {
    name: "Spring offsite agenda for the design and product teams by the lake",
    mimeType: "text/html",
    bot: "Travel",
    isWidget: true,
    body: OFFSITE_AGENDA,
  },
  {
    name: "A-very-long-file-name-for-the-spring-offsite-planning-notes-final-v2-reviewed.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    bot: "Travel",
  },
  { name: "mystery.xyz", mimeType: "application/x-unknown", bot: "Other" },
];

async function openLibrary(page: Page) {
  await page.keyboard.press("ControlOrMeta+3");
  await expect(page.getByTestId("library")).toBeVisible();
}

test("the Library shelves documents, spreadsheets, images, widgets and piles of versions", async ({
  page,
  context,
}, testInfo) => {
  // Headless Chromium ships no PDF viewer; say it has one, as the browsers people use do.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "pdfViewerEnabled", { get: () => true });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await signup(page, `library-shelves-${Date.now()}@tangow.test`, "password12", "Shelves");
  await completeOnboarding(page);
  const bot = (name: string) =>
    rpc<{ id: string }>(page, "bots/create", {
      name,
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: true,
      computerMode: "team",
    });
  const work = await bot("Work bot");
  const travel = await bot("Travel bot");
  const other = await bot("Other bot");
  // Sections hold channels: a channel's object follows its section, a bot's own the Bots shelf.
  const channel = (name: string, botId: string) =>
    rpc<{ id: string }>(page, "groups/create", { name, botIds: [botId] });
  const workCrew = await channel("Work crew", work.id);
  const travelCrew = await channel("Travel crew", travel.id);
  await rpc(page, "botSections/create", { groupId: workCrew.id, name: "Work", icon: "briefcase" });
  await rpc(page, "botSections/create", {
    groupId: travelCrew.id,
    name: "Travel",
    icon: "suitcase",
  });

  await openLibrary(page);
  const library = page.getByTestId("library");
  await expect(library.getByText("What your bots make shows up here.")).toBeVisible();
  await captureBothThemes(page, testInfo, "library-empty-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureBothThemes(page, testInfo, "library-empty-390");
  await page.setViewportSize({ width: 1280, height: 800 });

  const botIds: Record<string, string> = { Work: work.id, Travel: travel.id, Other: other.id };
  const groupIds: Record<string, string> = { Work: workCrew.id, Travel: travelCrew.id };
  const seeded = SEEDS.map((seed, index) => ({
    id: `seed-${index}`,
    name: seed.name,
    mimeType: seed.mimeType,
    size: 2048,
    createdAt: new Date(Date.now() - index * 3_600_000).toISOString(),
    botId: botIds[seed.bot],
    botName: `${seed.bot} bot`,
    groupId: groupIds[seed.bot] ?? null,
    isWidget: seed.isWidget ?? false,
    messageId: `message-${index}`,
    // Newest first: the entry itself, then its older versions, a day apart.
    versions: Array.from({ length: seed.versions ?? 1 }, (_, back) => ({
      id: back === 0 ? `seed-${index}` : `seed-${index}-v${(seed.versions ?? 1) - back}`,
      messageId: back === 0 ? `message-${index}` : `message-${index}-${back}`,
      size: 2048,
      createdAt: new Date(Date.now() - index * 3_600_000 - back * 86_400_000).toISOString(),
    })),
  }));
  await page.route("**/rpc/artifacts/list", (route) => route.fulfill({ json: { json: seeded } }));
  await page.route("**/rpc/artifacts/get", async (route, request) => {
    const [, index, older] =
      /^seed-(\d+)(?:-v(\d+))?$/.exec(String(request.postDataJSON()?.json?.artifactId)) ?? [];
    const seed = SEEDS[Number(index)];
    if (!seed) return route.fallback();
    // An older version says which draft it is, so picking one shows it.
    const body = older ? `${seed.body}\n\nDraft ${older}` : seed.body;
    const content =
      seed.mimeType === "image/png"
        ? picture
        : seed.mimeType === "application/pdf"
          ? WINTER_PDF
          : b64(body ?? "");
    await route.fulfill({
      json: { json: { ...seeded[Number(index)], contentBase64: content } },
    });
  });
  await page.reload();
  await openLibrary(page);
  const cards = library.getByTestId("library-card");
  await expect(cards).toHaveCount(SEEDS.length);
  await expect(library.getByRole("heading", { name: "Work" })).toBeVisible();
  await expect(library.getByRole("heading", { name: "Travel" })).toBeVisible();
  await expect(library.getByRole("heading", { name: "Bots" })).toBeVisible();
  await expect(cards.filter({ hasText: "sales.csv" })).toContainText("Revenue");
  await expect(cards.filter({ hasText: "3 versions" })).toHaveCount(1);
  // Two piles side by side keep a visible gap: their fanned sheets never meet.
  const gaps = await cards.evaluateAll((items) =>
    items.slice(0, -1).map((item, index) => {
      const right = Math.max(
        ...[...item.querySelectorAll("span, div")].map((el) => el.getBoundingClientRect().right),
      );
      const left = Math.min(
        ...[...items[index + 1].querySelectorAll("span, div")].map(
          (el) => el.getBoundingClientRect().left,
        ),
      );
      return item.closest("ul") === items[index + 1].closest("ul") ? left - right : Infinity;
    }),
  );
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(4);
  await expect(cards.filter({ hasText: "lisbon.png" }).locator("img")).toHaveAttribute(
    "src",
    /^blob:/,
  );
  await captureBothThemes(page, testInfo, "library-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(cards.first()).toBeVisible();
  await captureBothThemes(page, testInfo, "library-390");

  // An image opens in the full-screen viewer, captured below.
  // A widget card draws its page, scaled down and sandboxed; a page only code draws keeps its tile.
  await page.setViewportSize({ width: 1280, height: 800 });
  const travelShelf = library.getByRole("heading", { name: "Travel" });
  await travelShelf.scrollIntoViewIfNeeded();
  for (const name of ["Itinerary", "Trip budget", "Spring offsite agenda"]) {
    await expect(cards.filter({ hasText: name }).locator("iframe")).toHaveAttribute("sandbox", "");
  }
  await expect(cards.filter({ hasText: "Live map" }).locator("iframe")).toHaveCount(0);
  await expect(travelShelf).toBeVisible();
  await captureBothThemes(page, testInfo, "library-widgets-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  // The shelf's three pages side by side: the bare one, the styled one and the drawn one.
  await cards
    .filter({ hasText: "Itinerary" })
    .evaluate((card) => card.scrollIntoView({ block: "center", inline: "start" }));
  await captureBothThemes(page, testInfo, "library-widgets-390");
  await page.setViewportSize({ width: 1280, height: 800 });
  await cards.filter({ hasText: "lisbon.png" }).click();
  await expect(page.getByRole("dialog").locator("img")).toHaveAttribute("src", /^blob:/);
  await captureBothThemes(page, testInfo, "library-image-viewer-desktop");
  await page.keyboard.press("Escape");

  // A CSV opens as a table; a quoted comma stays inside its cell.
  await cards.filter({ hasText: "sales.csv" }).click();
  const sales = page.getByRole("dialog", { name: "sales.csv" });
  await expect(sales.getByRole("columnheader")).toHaveText(["Region", "Units", "Revenue", "Note"]);
  await expect(sales.getByRole("cell", { name: "Seasonal, up 4%" })).toBeVisible();
  await captureScreenshot(page, testInfo, "library-csv-desktop");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await cards.filter({ hasText: "sales.csv" }).click();
  await expect(sales.getByRole("cell", { name: "Seasonal, up 4%" })).toBeAttached();
  await captureScreenshot(page, testInfo, "library-csv-390");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 800 });

  // A pile opens on its newest version; any older one can be picked from the viewer.
  await cards.filter({ hasText: "brief-v3.md" }).click();
  const brief = page.getByRole("dialog", { name: "brief-v3.md" });
  await expect(brief).toContainText("Revenue grew");
  await expect(brief).not.toContainText("Draft");
  await brief.getByRole("button", { name: "Version 3 of 3" }).click();
  // The open version is the checked one, for a screen reader too.
  const versions = page.getByRole("menuitemradio");
  await expect(versions).toHaveCount(3);
  await expect(versions.first()).toHaveAttribute("aria-checked", "true");
  await captureBothThemes(page, testInfo, "library-versions-desktop");
  await versions.last().click();
  await expect(brief.getByRole("button", { name: "Version 1 of 3" })).toBeVisible();
  await expect(brief).toContainText("Draft 1");
  await page.keyboard.press("Escape");
  await expect(brief).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });

  // At phone width the viewers put the version picker and its neighbour on a row of their own.
  await cards.filter({ hasText: "brief-v3.md" }).click();
  await page.getByRole("button", { name: "Version 3 of 3" }).click();
  await captureBothThemes(page, testInfo, "library-versions-390");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await cards.filter({ hasText: "lisbon.png" }).click();
  await expect(page.getByRole("button", { name: "Version 2 of 2" })).toBeVisible();
  await captureBothThemes(page, testInfo, "library-image-versions-390");
  await page.keyboard.press("Escape");

  // A browser opens a PDF in a tab of its own; a pile first keeps its sheet, for the other
  // versions and the way back. Headless Chromium has no viewer, so it turns the tab's blob
  // address into a download; its URL is the proof.
  await cards.filter({ hasText: "nanny-housekeeping" }).click();
  const sheet = page.getByRole("dialog", { name: /^nanny-housekeeping/ });
  await expect(sheet.getByRole("button", { name: "Version 2 of 2" })).toBeVisible();
  const tabAddress = new Promise<string>((resolve) =>
    context.once("page", (tab) => tab.once("download", (download) => resolve(download.url()))),
  );
  await sheet.getByRole("button", { name: /^Preview nanny-housekeeping/ }).click();
  expect(await tabAddress).toMatch(/^blob:/);
  await page.keyboard.press("Escape");

  // The last shelf, with its card of an unknown type, scrolled fully into view.
  await cards.last().scrollIntoViewIfNeeded();
  await captureBothThemes(page, testInfo, "library-other-390");
  await page.setViewportSize({ width: 1280, height: 800 });
  await cards.last().scrollIntoViewIfNeeded();
  await captureBothThemes(page, testInfo, "library-other-desktop");

  // The desktop app reads the PDF in the preview dialog, with the way back to its conversation.
  await page.addInitScript(() => {
    (window as unknown as { tangowDesktop: object }).tangowDesktop = {};
  });
  await page.reload();
  await openLibrary(page);
  for (const [size, shot] of [
    [{ width: 1280, height: 800 }, "library-pdf-desktop"],
    [{ width: 390, height: 844 }, "library-pdf-390"],
  ] as const) {
    await page.setViewportSize(size);
    await cards.filter({ hasText: "nanny-housekeeping" }).click();
    const viewer = page.getByRole("dialog", { name: /^nanny-housekeeping/ });
    await expect(viewer.locator("iframe")).toHaveAttribute("src", /^blob:/);
    await expect(viewer.locator("iframe")).toHaveAttribute("title", /^nanny-housekeeping/);
    await expect(viewer.getByRole("button", { name: "Version 2 of 2" })).toBeVisible();
    await expect(viewer.getByRole("button", { name: "View in conversation" })).toBeVisible();
    await page.waitForTimeout(2000);
    await captureBothThemes(page, testInfo, shot);
    await page.keyboard.press("Escape");
  }
});
