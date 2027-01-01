import type { Page, TestInfo } from "@playwright/test";
import type { HomeWidgetLibrary } from "@tangow/contracts";
import { ThreadEntrySchema } from "@tangow/contracts";
import { homeWidgetHtml, homeWidgetIdeas, normalizeHomeWidget } from "@tangow/core/home-widget";
import {
  activeBotId,
  captureBothThemes,
  captureScreenshot,
  completeOnboarding,
  rpc,
  signup,
} from "./helpers";
import { expect, test } from "./test";
import { at, reshapeThreadPages, runFinished, runStarted } from "./thread-log";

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
  for (const name of ["Itinerary", "Trip budget"]) {
    await expect(cards.filter({ hasText: name }).locator("iframe")).toHaveAttribute("sandbox", "");
  }
  await expect(cards.filter({ hasText: "Live map" }).locator("iframe")).toHaveCount(0);
  await expect(travelShelf).toBeVisible();
  await captureBothThemes(page, testInfo, "library-widgets-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  // The bare page, the styled one and the drawn one side by side; the long page is on desktop.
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
    (window as unknown as { tangowDesktop: object }).tangowDesktop = { window: {} };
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

async function captureWidgets(page: Page, info: TestInfo, name: string) {
  for (const size of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await captureBothThemes(page, info, `home-${name}-${size.width}`);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

// The scripted bot cannot publish an iPhone drawing or mark one shown. Supply those reads
// locally, including the historical artifacts. These interactions do not depend on HTTP caching.
async function widgetLibrary(page: Page) {
  await signup(page, `widget-library-${Date.now()}@tangow.test`, "password12", "Bibliothèque");
  await completeOnboarding(page);
  const botId = activeBotId(page);
  const { spaceId } = await rpc<{ spaceId: string }>(page, "me", null);
  const primaryBot = { botId, spaceId, name: "Atlas" };
  await rpc(page, "bots/update", { botId, name: primaryBot.name });
  await page.evaluate(() => localStorage.setItem("tangow.uiLocale", "fr"));
  const widgets: HomeWidgetLibrary["widgets"] = [
    {
      id: "default",
      title: null,
      spaceId,
      botName: primaryBot.name,
      isDefault: true,
      shown: false,
      html: null,
      open: { botId, spaceId },
      versions: [],
    },
  ];
  await page.route("**/rpc/homeWidget/library", (route) =>
    route.fulfill({ json: { json: { primaryBot, widgets } } }),
  );
  const papers = ["Lisbonne.md", "Valise.md", "Budget.md"].map((name, index) => ({
    id: `paper-${index}`,
    botId,
    botName: primaryBot.name,
    groupId: null,
    name,
    mimeType: "text/markdown",
    size: 128,
    isWidget: false,
    messageId: `paper-message-${index}`,
    createdAt: at(12 - index),
    versions: [],
  }));
  const files: Record<string, string> = {
    "paper-0":
      "# Lisbonne en quatre jours\n\nAlfama le matin, avant la foule.\n\nDéjeuner au marché de Campo de Ourique.\n\nCoucher de soleil au miradouro da Graça.",
    "paper-1": "# À emporter\n\nPasseport\n\nAdaptateur\n\nCrème solaire\n\nChaussures de marche",
    "paper-2": "# Budget\n\nVols 180 €\n\nHôtel 340 €\n\nRepas 120 €",
  };
  await page.route("**/rpc/artifacts/list", (route) =>
    route.fulfill({ json: { json: papers.map((paper) => ({ ...paper, versions: [paper] })) } }),
  );
  await page.route("**/rpc/artifacts/get", (route) =>
    route.fulfill({
      json: {
        json: {
          contentBase64: b64(files[route.request().postDataJSON().json.artifactId]!),
        },
      },
    }),
  );
  return { widgets, botId, spaceId, files };
}

function spending(remaining: boolean) {
  const drawn = normalizeHomeWidget(
    {
      summary: remaining ? "Reste 560 €" : "1 240 € dépensés",
      expires_at: at(59),
      layout: {
        tree: {
          type: "vstack",
          width: "fill",
          height: "fill",
          align: "leading",
          spacing: 8,
          children: [
            { type: "text", value: "Décembre", size: 15, color: "muted" },
            { type: "spacer" },
            {
              type: "hstack",
              width: "fill",
              children: [
                { type: "text", value: "1 240 €", size: 36, weight: "bold" },
                { type: "spacer" },
                {
                  type: "text",
                  value: remaining ? "reste 560 €" : "dépensés",
                  size: 16,
                  weight: "semibold",
                },
              ],
            },
            ...(remaining
              ? [{ type: "progress", width: "fill", value: 1240 / 1800, height: 10 }]
              : []),
            { type: "spacer" },
            {
              type: "text",
              value: "Courses 420    Sorties 310    Transport 260    Maison 250",
              size: 13,
            },
          ],
        },
      },
    },
    new Date(at(1)),
  );
  if ("errors" in drawn) throw new Error(drawn.errors.join());
  return homeWidgetHtml(drawn.frames[0]!);
}

test("iOS widgets open from the shelf and chat, reply to an old drawing and delete the shown card", async ({
  page,
}, info) => {
  const { widgets, botId, spaceId, files } = await widgetLibrary(page);
  const main = widgets[0]!;
  main.shown = true;
  main.html = homeWidgetIdeas("fr", "Atlas").cards[0]!.html;
  files.current = spending(true);
  files.older = spending(false);
  const versions = ["current", "older"].map((artifactId, i) => ({
    botId,
    spaceId,
    artifactId,
    messageId: `drawing-${artifactId}`,
    createdAt: at(30 - i * 10),
    editable: true,
  }));
  widgets.unshift({
    ...main,
    id: "budget",
    title: "Dépenses",
    isDefault: false,
    html: files.current,
    versions,
  });
  const entries = [
    ...versions.toReversed().flatMap(({ artifactId, messageId, createdAt }, i) => [
      runStarted(botId, artifactId, 19 + i * 10, "request"),
      ...(i
        ? []
        : [
            {
              id: "intro",
              ts: createdAt,
              type: "assistant.text",
              botId,
              runId: artifactId,
              payload: {
                blocks: [{ kind: "text", text: "Voici tes dépenses." }],
              },
            },
          ]),
      {
        id: messageId,
        ts: createdAt,
        type: "assistant.text",
        botId,
        runId: artifactId,
        payload: {
          blocks: [{ kind: "widget", artifactId, title: "Dépenses", homeWidgetId: "budget" }],
        },
      },
      runFinished(botId, artifactId, 21 + i * 10, "completed"),
    ]),
    {
      id: "garden-request",
      type: "user.message",
      ts: at(32),
      payload: {
        source: "app",
        blocks: [{ kind: "text", text: "Supprime le widget des plantes." }],
      },
    },
    runStarted(botId, "garden", 32, "garden-request"),
    {
      id: "answer",
      type: "assistant.text",
      botId,
      runId: "garden",
      ts: at(33),
      payload: {
        blocks: [{ kind: "text", text: "C’est fait." }],
      },
    },
    runFinished(botId, "garden", 34, "completed"),
    {
      id: "deleted",
      type: "home_widget.deleted",
      botId,
      runId: "garden",
      ts: at(35),
      payload: { title: "Plantes" },
    },
  ];
  await reshapeThreadPages(
    page,
    (thread) => {
      thread.entries = entries.map((entry, i) =>
        ThreadEntrySchema.parse({ ...entry, seq: i, parentId: entries[i - 1]?.id ?? null }),
      );
      thread.olderCursor = null;
    },
    /\/rpc\/(bootstrap|threads\/(get|messages))$/,
  );
  await page.route("**/rpc/homeWidget/remove", (route) => {
    const id = route.request().postDataJSON().json.id;
    if (id === "budget") widgets.shift();
    return route.fulfill({ json: { json: { ok: true } } });
  });
  await page.reload();
  await expect(page.getByText("Widget supprimé · Plantes")).toBeVisible();
  await captureWidgets(page, info, "deletion-line");
  const composer = page.getByTestId("composer-bar").locator("textarea");
  await composer.fill("Ajoute le solde.");
  await openLibrary(page);
  const library = page.getByTestId("library");
  const card = library.getByRole("button", { name: /Dépenses/ });
  await expect(card).toContainText("Affiché · 2 versions");
  await expect(card.frameLocator("iframe").getByRole("img", { name: "Reste 560 €" })).toBeVisible();
  await expect(card.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(library.getByText("Lisbonne en quatre jours")).toBeVisible();
  await captureWidgets(page, info, "shelf");
  await card.click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.frameLocator("iframe").getByRole("img", { name: "Reste 560 €" }),
  ).toBeVisible();
  await captureWidgets(page, info, "viewer");
  let releaseDrawing!: () => void;
  const loading = new Promise<void>((resolve) => {
    releaseDrawing = resolve;
  });
  await page.route("**/rpc/artifacts/get", async (route) => {
    if (route.request().postDataJSON().json.artifactId === "older") await loading;
    await route.fallback();
  });
  await dialog.getByRole("button", { name: /Version 2 sur 2/ }).click();
  await page.getByRole("menuitemradio").last().click();
  await expect(dialog.locator('[aria-busy="true"]')).toBeVisible();
  await captureWidgets(page, info, "loading");
  releaseDrawing();
  await expect(
    dialog.frameLocator("iframe").getByRole("img", { name: "1 240 € dépensés" }),
  ).toBeVisible();
  await expect(dialog.locator('[aria-busy="true"]')).toHaveCount(0);
  await captureWidgets(page, info, "older");
  await dialog.getByRole("button", { name: "Modifier" }).click();
  const chip = page.getByTestId("reply-chip");
  await expect(chip).toContainText("Dépenses");
  await expect(
    chip.frameLocator("iframe").getByRole("img", { name: "1 240 € dépensés" }),
  ).toBeVisible();
  await captureWidgets(page, info, "reply");
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue("Ajoute le solde.");
  await page.getByRole("button", { name: "Dépenses", exact: true }).first().click();
  await expect(dialog.getByRole("button", { name: /Version 1 sur 2/ })).toBeVisible();
  await dialog.getByRole("button", { name: "Voir dans la conversation" }).click();
  await expect(page).not.toHaveURL(/\?m=/);
  await expect(composer).toHaveValue("Ajoute le solde.");
  // A synthetic entry cannot be replied to on the server. Check which real request leaves the composer.
  const reply = page.waitForRequest("**/rpc/threads/send");
  await page.route("**/rpc/threads/send", (route) => {
    entries.push(
      {
        id: "edit",
        ts: at(36),
        type: "user.message",
        payload: {
          source: "app",
          blocks: [{ kind: "text", text: route.request().postDataJSON().json.text }],
        },
      },
      runStarted(botId, "update", 37, "edit"),
      {
        id: "updated",
        ts: at(38),
        type: "assistant.text",
        botId,
        runId: "update",
        payload: { blocks: [{ kind: "text", text: "J’ai ajouté le solde." }] },
      },
      runFinished(botId, "update", 39),
    );
    return route.fulfill({ json: { json: {} } });
  });
  await composer.press("Enter");
  expect((await reply).postDataJSON().json.replyToMessageId).toBe("drawing-older");
  await expect(page.getByTestId("reply-chip")).toHaveCount(0);
  await expect(page.getByTestId("transcript").getByText("Ajoute le solde.")).toBeInViewport();
  await expect(page.getByText("J’ai ajouté le solde.")).toBeInViewport();
  await openLibrary(page);
  await library.getByRole("button", { name: /Choisi par Atlas/ }).click();
  await expect(dialog.getByRole("button", { name: /Supprimer|Version/ })).toHaveCount(0);
  await captureWidgets(page, info, "default");
  await dialog.getByRole("button", { name: "Modifier" }).click();
  await expect(composer).toHaveValue("Dans le widget « Choisi par Atlas » : ");
  await expect(chip).toHaveCount(0);
  await openLibrary(page);
  await card.click();
  await dialog.getByRole("button", { name: "Supprimer" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("choisi par Atlas");
  await captureWidgets(page, info, "delete");
  const budget = widgets[0]!;
  await confirm.getByRole("button", { name: "Supprimer" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toHaveCount(0);

  // Another device adds and then removes a widget while this window is in the background.
  widgets.unshift({ ...budget, id: "local", shown: false });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await card.click();
  await expect(dialog).toBeVisible();
  widgets.shift();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(dialog).toHaveCount(0);
  await expect(card).toHaveCount(0);
});

test("iOS widget ideas prefill once and only the plus sends a request", async ({ page }, info) => {
  await widgetLibrary(page);
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/rpc/threads/send")) sent.push(request.postDataJSON().json.text);
  });
  await reshapeThreadPages(page, (thread) => {
    thread.entries = [];
  });
  await page.reload();
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  const ideas = page.getByRole("button", { name: "Essayer" });
  await expect(ideas).toHaveCount(3);
  await expect(page.getByText("Lisbonne en quatre jours")).toBeVisible();
  await captureWidgets(page, info, "ideas");
  await ideas.first().click();
  const composer = page.getByTestId("composer-bar").locator("textarea");
  await expect(composer).toHaveValue(
    "Un widget qui me dit quand partir : le matin vers le boulot, le soir vers la maison.",
  );
  await expect(composer).toBeFocused();
  await captureWidgets(page, info, "try");
  await composer.fill("Mon trajet change demain.");
  await openLibrary(page);
  await ideas.nth(1).click();
  await expect(composer).toHaveValue(
    "Mon trajet change demain.\nUn widget qui trouve le meilleur moment pour courir, entre la pluie et mes réunions.",
  );
  await page.reload();
  await expect(composer).toHaveValue("");
  expect(sent).toEqual([]);
  await openLibrary(page);
  await page.getByRole("button", { name: "Nouveau widget" }).click();
  await expect(composer).toBeVisible();
  await page.goBack();
  await expect(ideas.first()).toBeVisible();
  await page.reload();
  await expect(ideas.first()).toBeVisible();
  expect(sent).toEqual(["Je voudrais un nouveau widget iOS."]);

  // A widget can take someone out of another space while they are still writing.
  const side = await rpc<{ id: string }>(page, "spaces/create", { name: "Studio" });
  const response = await page.request.post("/rpc/bots/create", {
    headers: { "x-tangow-space-id": side.id },
    data: {
      json: {
        name: "Tempo",
        title: "",
        description: "",
        instructions: "",
        notifyOnFinish: true,
        computerMode: "team",
      },
    },
  });
  const { json: bot } = await response.json();
  await page.goto(`/app/${bot.id}`);
  await expect(composer).toHaveAccessibleName(/Tempo/);
  await composer.fill("Finissons la présentation.");
  await openLibrary(page);
  await ideas.last().click();
  await expect(composer).toHaveAccessibleName(/Atlas/);
  await expect(composer).toHaveValue(
    "Un widget qui montre ce qu'il me reste ce mois-ci, et si je dépense trop vite.",
  );
  await page.goBack();
  await expect(ideas.first()).toBeVisible();
  await page.goBack();
  await expect(composer).toHaveAccessibleName(/Tempo/);
  await expect(composer).toHaveValue("Finissons la présentation.");
});
