import { readFile } from "node:fs/promises";
import type { Page, TestInfo } from "@playwright/test";
import type { Me, MemoryDocument, MemoryRecord } from "@tangow/contracts";
import { createDb } from "../../../packages/db/src/client";
import {
  activeBotId,
  captureBothThemes,
  captureScreenshot,
  completeOnboarding,
  openBotTab,
  openUserSettings,
  realSandboxTimeout,
  rpc,
  signup,
} from "./helpers";
import { expect, test } from "./test";

const desktop = { width: 1280, height: 960 };

async function capture(page: Page, testInfo: TestInfo, name: string) {
  await page.mouse.move(0, 0);
  await captureScreenshot(page, testInfo, `${name}-desktop`);
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, `${name}-phone`);
  await page.setViewportSize(desktop);
}

test("a failed nightly review can be retried and a removed memory restored in place", async ({
  page,
}, testInfo) => {
  await signup(page, `review-${Date.now()}@tangow.test`, "password12", "Studio");
  await completeOnboarding(page);
  await rpc(page, "models/connect", {
    provider: "scripted",
    apiKey: "fake-scripted-key",
    modelId: "scripted",
  });
  const { userId, spaceId } = await rpc<Me>(page, "me", {});
  const botId = activeBotId(page);
  const target = { userId, spaceId, botId };
  // Seed the isolated harness database with a disconnected bot and two retired facts.
  if (!process.env.VERIFY_DATABASE) throw new Error("Run with the web E2E harness");
  const { prisma, pool } = createDb(process.env.DATABASE_URL!);
  const first = "The spring catalogue is due on 12 March.";
  try {
    const endedAt = new Date();
    const prefix = crypto.randomUUID().slice(0, 7);
    await prisma.memory.createMany({
      data: [
        { id: `${prefix}1`, userId, text: "Compare options in a table." },
        { id: `${prefix}2`, userId, text: "Start with the conclusion." },
        { id: `${prefix}3`, ...target, text: "Keep captions under two lines." },
        { id: `${prefix}4`, ...target, text: first, endedAt },
        { id: `${prefix}5`, ...target, text: "The press pass expires on 30 November.", endedAt },
      ],
    });
    await prisma.memoryDocument.updateMany({
      where: { ...target, scope: "bot" },
      data: { content: "Drafts use short captions." },
    });
    await prisma.bot.update({
      where: { id: botId },
      data: { modelProvider: "openai-compatible", modelId: "offline" },
    });
    await page.setViewportSize(desktop);
    await openUserSettings(page, "memory");
    const toggle = page.getByRole("switch", { name: "Review every night" });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(page.getByText("Last review failed for Chief")).toBeVisible();
    await capture(page, testInfo, "night-failed");
    await prisma.bot.update({
      where: { id: botId },
      data: { modelProvider: "scripted", modelId: "scripted" },
    });
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.getByText(/^Last review (?!failed)/)).toBeVisible();
    await capture(page, testInfo, "night-on");
    const picker = page.getByRole("combobox", { name: "Model", exact: true });
    await picker.click();
    await page.getByRole("option", { name: /Scripted/ }).click();
    await expect(picker).toContainText("Scripted");
    await expect(page.getByRole("combobox", { name: "Search model" })).toContainText(
      "Each bot's own",
    );
    await toggle.click();
    await expect(picker).toHaveCount(0);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
  await page.getByLabel("Close memory settings").click();
  const memory = (await openBotTab(page, "Knowledge")).getByTestId("bot-knowledge-memory");
  await memory.getByRole("button", { name: "Removed 2" }).click();
  await expect(memory.getByText(first)).toBeVisible();
  await capture(page, testInfo, "night-removed");
  await memory.getByRole("button", { name: `Restore ${first}` }).click();
  await expect(memory.getByRole("button", { name: "Removed 1" })).toBeVisible();
  await expect(memory.getByRole("button", { name: first })).toBeVisible();
  await capture(page, testInfo, "memory-bot");
  await memory.getByRole("button", { name: first }).click();
  await expect(memory.getByRole("button", { name: `Delete ${first}` })).toBeVisible();
  await memory
    .getByRole("textbox", { name: "Memory" })
    .fill("The spring catalogue is due on 14 March.");
  await memory.getByRole("button", { name: "Save", exact: true }).click();
  await expect(memory.getByText("The spring catalogue is due on 14 March.")).toBeVisible();
});

test("the memory search model persists and can return to each bot's own", async ({
  page,
}, testInfo) => {
  await signup(page, `memory-model-${Date.now()}@tangow.test`, "password12", "Design");
  await completeOnboarding(page);
  await rpc(page, "models/connect", { provider: "anthropic", apiKey: "sk-ant-test-memory" });
  await openUserSettings(page, "memory");
  const picker = page.getByRole("combobox", { name: "Search model", exact: true });
  await expect(picker).toContainText("Each bot's own");
  await expect(page.getByText("Nothing yet")).toBeVisible();
  await captureBothThemes(page, testInfo, "memory-empty-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureBothThemes(page, testInfo, "memory-empty-phone");
  await page.setViewportSize({ width: 1280, height: 960 });
  await picker.click();
  const options = page.getByRole("listbox", { name: "Model options" });
  await expect(options.getByRole("option").first()).toHaveText("Each bot's own");
  await expect(options.getByText("Claude Code", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "memory-model");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "memory-model-phone");
  await options.getByRole("option", { name: "Haiku" }).click();
  await expect(picker).toContainText("Haiku");
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.reload();
  await openUserSettings(page, "memory");
  await expect(picker).toContainText("Haiku");
  await picker.click();
  await options.getByRole("option", { name: "Each bot's own" }).click();
  await expect(picker).toContainText("Each bot's own");
});

test("account memory expands independently and opens a message in another space", async ({
  page,
}, testInfo) => {
  await signup(page, `memory-spaces-${Date.now()}@tangow.test`, "password12", "Taylor Reed");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  const homeBot = activeBotId(page);
  const composer = page.getByRole("combobox", { name: "Message Chief" });
  const preferences = [
    "I use metric units.",
    "I read summaries first.",
    "I like tables.",
    "I prefer short replies.",
  ];
  for (const [index, fact] of [...preferences, "Planning starts on Mondays."].entries()) {
    await composer.fill(
      `Remember about ${index < preferences.length ? "me" : "this space"} that ${fact}`,
    );
    await page.keyboard.press("Enter");
    await expect(
      page.getByTestId("message-bot-bubble").getByText("noted.", { exact: true }),
    ).toHaveCount(index + 1);
  }

  await rpc(page, "models/connect", { provider: "anthropic", apiKey: "sk-ant-test-memory" });
  const desktop = { width: 1280, height: 960 };
  const phone = { width: 390, height: 844 };
  const settings = page.getByTestId("user-settings");
  const memory = settings.getByTestId("account-memory");
  async function capture(name: string) {
    await captureBothThemes(page, testInfo, `${name}-desktop`);
    await page.setViewportSize(phone);
    await captureBothThemes(page, testInfo, `${name}-phone`);
    await page.setViewportSize(desktop);
  }

  async function showSettings(name: string) {
    await page.setViewportSize(desktop);
    await openUserSettings(page, "memory");
    await expect(memory.getByText("Planning starts on Mondays.")).toBeVisible();
    await expect(memory.getByRole("combobox")).toBeVisible();
    await expect(memory.getByText(preferences[0]!)).toHaveCount(0);
    await capture(`memory-${name}`);
    await page.setViewportSize(phone);
    await settings.getByRole("button", { name: "Settings", exact: true }).click();
    await captureBothThemes(page, testInfo, `settings-${name}-phone`);
    await settings.getByTestId("settings-list-memory").click();
    await page.setViewportSize(desktop);
  }

  await showSettings("one");
  await page.getByLabel("Close memory settings").click();
  const studio = await rpc<{ id: string }>(page, "spaces/create", { name: "Studio" });
  const result = await page.request.post("/rpc/bots/create", {
    headers: { "x-tangow-space-id": studio.id },
    data: { json: { name: "Scout", title: "", description: "", notifyOnFinish: true } },
  });
  const { json: bot } = await result.json();
  await page.goto(`/app/${bot.id}`);
  const scout = page.getByRole("combobox", { name: "Message Scout" });
  await scout.fill("Remember about this space that Designs are reviewed on Friday.");
  await page.keyboard.press("Enter");
  await expect(
    page.getByTestId("message-bot-bubble").getByText("noted.", { exact: true }),
  ).toBeVisible();
  await showSettings("two");
  await expect(memory.getByText("Designs are reviewed on Friday.")).toBeVisible();
  const download = page.waitForEvent("download");
  await memory.getByRole("button", { name: "Download as markdown" }).click();
  const markdown = await readFile((await (await download).path())!, "utf8");
  expect(markdown).toMatch(
    /# About you.*I use metric units.*# About Personal.*Planning starts on Mondays.*# About Studio.*Designs are reviewed on Friday/s,
  );
  await memory.getByRole("button", { name: "Show all 4" }).click();
  await expect(memory.getByText(preferences[0]!)).toBeVisible();
  await capture("memory-expanded");
  const field = memory.getByRole("textbox", { name: "Memory", exact: true });
  const save = memory.getByRole("button", { name: "Save", exact: true });
  await memory.getByRole("button", { name: "Add", exact: true }).first().click();
  await expect(save).toBeDisabled();
  const added = "Use plain language.";
  await field.fill(added);
  await capture("memory-adding");
  await field.press("Enter");
  await memory.getByText(added).click();
  await expect(save).toBeDisabled();
  await field.press("Escape");
  await expect(memory.getByText(added)).toBeVisible();
  await memory.getByText(preferences[1]!).click();
  await field.fill("Start with a short summary.");
  await expect(memory.getByRole("button", { name: added })).toBeDisabled();
  await capture("memory-editing");
  await save.click();
  await memory.getByText("Start with a short summary.").click();
  await expect(memory.getByText("Open in chat")).toHaveCount(0);
  const records = await rpc<MemoryRecord[]>(page, "memory/listRecords", {});
  const id = records.find((row) => row.text === "Start with a short summary.")!.id;
  await rpc(page, "memory/save", { id, text: "Summarize in a sentence." });
  await field.fill("Summarize in a paragraph.");
  await save.click();
  await expect(memory.getByRole("alert")).toHaveText(
    "Memory changed elsewhere. Your edits weren’t saved.",
  );
  await expect(field).toHaveValue("Summarize in a paragraph.");
  await expect(save).toBeDisabled();
  await expect(field).toBeFocused();
  await memory.getByRole("button", { name: "Cancel" }).press("Escape");
  await expect(memory.getByText("Summarize in a sentence.")).toBeVisible();
  await memory.getByText("Planning starts on Mondays.").click();
  await capture("memory-line");
  // The thread consumes the message parameter as soon as the jump finishes.
  await Promise.all([
    page.waitForURL(new RegExp(`/app/${homeBot}[?]m=.+`)),
    memory.getByRole("button", { name: /^Open in chat Planning/ }).click(),
  ]);
  await expect(page.getByTestId("space-switcher")).toHaveAccessibleName("Personal, switch space");
  await expect(
    page.getByTestId("message-user-bubble").filter({ hasText: "Planning starts on Mondays." }),
  ).toBeInViewport();

  // Simulate an older server and a refused delete. These RPCs do not depend on HTTP caching.
  await page.route("**/rpc/memory/account", (route) =>
    route.fulfill({ status: 404, contentType: "text/plain", body: "404 Not Found" }),
  );
  await openUserSettings(page, "memory");
  await expect(memory.getByText("Planning starts on Mondays.")).toBeVisible();
  await expect(memory.getByText("About Studio")).toHaveCount(0);
  await settings.getByTestId("settings-space-switcher").click();
  await page.getByRole("menuitemradio", { name: "Studio" }).click();
  const studioLine = memory.getByText("Designs are reviewed on Friday.");
  await expect(studioLine).toBeVisible();
  await expect(memory.getByText("Planning starts on Mondays.")).toHaveCount(0);

  await page.route("**/rpc/memory/delete", (route) => route.fulfill({ status: 404 }));
  await studioLine.click();
  await memory.getByRole("button", { name: /^Delete Designs/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(memory.getByRole("alert")).toHaveText("Could not delete memory");
  await expect(field).toHaveValue("Designs are reviewed on Friday.");
});

test("memory and skills are readable and editable in the app", async ({ page }, testInfo) => {
  const stamp = Date.now();
  const userName = "Design";
  await signup(page, `knowledge-${stamp}@tangow.test`, "password12", userName);
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);

  await page.getByPlaceholder(/Message/).fill("Remember about me that I prefer short replies.");
  await page.keyboard.press("Enter");
  await expect(
    page.getByTestId("message-bot-bubble").getByText("noted.", { exact: true }),
  ).toBeVisible();

  await page
    .getByPlaceholder(/Message/)
    .fill("Remember about this space that Planning starts on Mondays.");
  await page.keyboard.press("Enter");
  await expect(
    page.getByTestId("message-bot-bubble").getByText("noted.", { exact: true }),
  ).toHaveCount(2);

  // Ask the agent for a working file up front so the Files tab has something
  // real to show by the time memory and skills are done.
  const chiefId = activeBotId(page);
  const fileMarker = `file-${stamp}`;
  await page
    .getByPlaceholder(/Message/)
    .fill(`write a file in your home called notes/result.csv that says ${fileMarker}`);
  await page.keyboard.press("Enter");

  const [note] = await rpc<MemoryDocument[]>(page, "memory/list", { scope: "user" });
  await rpc(page, "memory/update", { documentId: note!.id, content: "Household notes" });

  // Personal documents live in Settings → Memory. Open that before bot
  // settings so the Knowledge Memory tab cannot steal this click.
  await openUserSettings(page, "memory");
  await expect(page.getByLabel("Close memory settings")).toBeVisible();
  const spaceDocs = page.getByTestId("account-memory");
  const memoryRow = spaceDocs.getByRole("button", { name: /MEMORY\.md/ });
  await expect(memoryRow).toBeVisible();
  const docEditor = spaceDocs.locator("textarea");
  const preference = spaceDocs.getByText("I prefer short replies.", { exact: true });
  await expect(preference).toBeVisible();
  await expect(spaceDocs.getByText("Planning starts on Mondays.")).toBeVisible();
  await captureScreenshot(page, testInfo, "82-about-you");
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "82-about-you-phone");
  await page.setViewportSize(viewport);
  await preference.click();
  await Promise.all([
    page.waitForURL(/\?m=.+/),
    spaceDocs.getByRole("button", { name: "Open in chat I prefer short replies." }).click(),
  ]);
  await expect(
    page
      .getByTestId("message-user-bubble")
      .filter({ hasText: "Remember about me that I prefer short replies." }),
  ).toBeInViewport();
  await expect(page.getByLabel("Close memory settings")).toHaveCount(0);
  await openUserSettings(page, "memory");
  await memoryRow.click();
  const marker = `Edited in e2e ${stamp}`;
  await docEditor.fill(`# Memory\n\n${marker}\n`);
  await expect(spaceDocs.getByRole("button", { name: "I prefer short replies." })).toBeDisabled();
  await captureScreenshot(page, testInfo, "83-space-memory-editor");
  let releaseSave!: () => void;
  const saveGate = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route(
    "**/rpc/memory/update",
    async (route) => {
      await saveGate;
      await route.continue();
    },
    { times: 1 },
  );
  await spaceDocs.getByRole("button", { name: "Save", exact: true }).click();
  try {
    await expect(docEditor).toBeDisabled();
    await expect(memoryRow).toBeDisabled();
    await expect(spaceDocs.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
  } finally {
    releaseSave();
  }
  await expect(docEditor).toHaveCount(0);

  // The save persisted: reopen the document and find the marker.
  await memoryRow.click();
  await expect(docEditor).toHaveValue(new RegExp(marker));
  await captureScreenshot(page, testInfo, "84-space-memory-saved");
  const sharedDocuments = await rpc<MemoryDocument[]>(page, "memory/list", { scope: "user" });
  expect(sharedDocuments).toContainEqual(
    expect.objectContaining({ content: `# Memory\n\n${marker}\n`, revision: 3 }),
  );
  // Another editor saves while this draft is open.
  const sharedDocument = sharedDocuments.find((doc) => doc.path === "MEMORY.md")!;
  const newer = "Use bullet points.";
  await rpc(page, "memory/update", { documentId: sharedDocument.id, content: newer });
  const draft = "Keep summaries short.";
  await docEditor.fill(draft);
  await spaceDocs.getByRole("button", { name: "Save", exact: true }).click();
  await expect(spaceDocs.getByRole("alert")).toHaveText(
    "Memory changed elsewhere. Your edits weren’t saved.",
  );
  await expect(docEditor).toBeEditable();
  await expect(docEditor).toHaveValue(draft);
  await captureScreenshot(page, testInfo, "84a-memory-conflict");
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "84b-memory-conflict-narrow");
  await page.setViewportSize(desktop);
  await spaceDocs.getByRole("button", { name: "Cancel", exact: true }).click();
  await memoryRow.click();
  await expect(docEditor).toHaveValue(newer);
  await docEditor.fill(`${newer} ${draft}`);
  await spaceDocs.getByRole("button", { name: "Save", exact: true }).click();
  await expect(docEditor).toHaveCount(0);

  // Export must fetch fresh content and exclude the bot's private document.
  const latestMarker = `Latest shared memory ${stamp}`;
  await rpc(page, "memory/update", { documentId: sharedDocument.id, content: latestMarker });
  const downloadPromise = page.waitForEvent("download");
  await spaceDocs.getByRole("button", { name: "Download as markdown" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("memory.md");
  const exported = await readFile((await download.path())!, "utf8");
  expect(exported).toContain(latestMarker);
  expect(exported).toContain("I prefer short replies.");
  expect(exported).toContain("Planning starts on Mondays.");
  expect(exported).not.toContain(draft);
  expect(exported.match(/^## MEMORY\.md$/gm)).toHaveLength(1);
  await preference.click();
  await spaceDocs
    .getByRole("button", { name: "Delete I prefer short replies.", exact: true })
    .click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(preference).toHaveCount(0);

  await page.getByLabel("Close memory settings").click();
  await expect(page.getByLabel("Close memory settings")).toHaveCount(0);

  // The bot's memory, files and skills live on the Knowledge tab of its page.
  await page
    .locator("main")
    .getByRole("button", { name: /^Chief/ })
    .click();
  const botPage = await openBotTab(page, "Knowledge");
  /** Remount the bot page so its sections refetch after an out-of-band RPC. */
  const reopenKnowledge = async () => {
    await page.reload();
    await openBotTab(page, "Knowledge");
  };
  const knowledge = botPage.getByTestId("bot-knowledge");
  await expect(knowledge).toBeVisible();

  // The empty bot note opens in the wide panel. Leaving the field saves nothing.
  const panel = page.getByTestId("side-panel");
  const botMemory = knowledge.getByTestId("bot-knowledge-memory");
  const botMemoryRow = botMemory.getByRole("button", { name: /MEMORY\.md/ });
  await expect(botMemoryRow).toBeVisible();
  await botMemoryRow.click();
  await expect(panel).toHaveAttribute("data-detail", "memory");
  await expect(panel).toHaveAttribute("data-size", "wide");
  const botDocEditor = panel.locator("textarea");
  await expect(botDocEditor).toHaveValue("");
  const botMarker = `Bot memory e2e ${stamp}`;
  await botDocEditor.fill(`# Chief\n\n${botMarker}\n`);
  await botDocEditor.blur();
  await captureScreenshot(page, testInfo, "80-knowledge-bot-memory");
  expect(
    await rpc<MemoryDocument[]>(page, "memory/list", { botId: chiefId, scope: "bot" }),
  ).toContainEqual(expect.objectContaining({ revision: 1 }));
  // Back on Knowledge, the row stays on screen while the list reads again.
  let releaseMemoryRefresh!: () => void;
  const memoryRefreshGate = new Promise<void>((resolve) => {
    releaseMemoryRefresh = resolve;
  });
  await page.route(
    "**/rpc/memory/list",
    async (route) => {
      await memoryRefreshGate;
      await route.continue();
    },
    { times: 1 },
  );
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  try {
    await expect(panel).toHaveAttribute("data-size", "default");
    await expect(botMemoryRow).toBeFocused();
    await expect(botMemory).not.toContainText("Nothing remembered yet");
  } finally {
    releaseMemoryRefresh();
  }
  await expect(botMemory.getByText("rev 2")).toBeVisible();
  expect(
    await rpc<MemoryDocument[]>(page, "memory/list", { botId: chiefId, scope: "bot" }),
  ).toContainEqual(expect.objectContaining({ content: `# Chief\n\n${botMarker}\n`, revision: 2 }));
  await botMemoryRow.click();
  await expect(botDocEditor).toHaveValue(new RegExp(botMarker));
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(panel).toHaveAttribute("data-size", "default");

  // Skills: its own section on the Knowledge tab; the editor opens in the wide
  // panel. Create one, reopen it, edit, then delete it. Builtin catalog is
  // currently empty; user skills still cover create/edit/delete.
  const skillsSection = botPage.getByTestId("bot-skills");
  await expect(skillsSection.getByText("Skills", { exact: true })).toBeVisible();
  await skillsSection.getByRole("button", { name: "New skill", exact: true }).click();
  await expect(panel).toHaveAttribute("data-detail", "skill");
  await expect(panel).toHaveAttribute("data-size", "wide");
  const editor = panel.getByTestId("bot-knowledge-skill-editor").locator("textarea");
  await editor.fill(
    [
      "---",
      "name: greet-politely",
      "description: Say hello before anything else.",
      "---",
      "",
      "Always open with a greeting.",
    ].join("\n"),
  );
  await captureScreenshot(page, testInfo, "81-knowledge-skill-editor");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel).toHaveAttribute("data-size", "default");
  const skillRow = skillsSection.getByRole("button", { name: /greet-politely/ });
  await expect(skillRow).toBeVisible();
  await expect(skillsSection.getByText("Say hello before anything else.")).toBeVisible();
  await captureScreenshot(page, testInfo, "82-knowledge-skill-listed");
  const composer = page.getByRole("combobox", { name: /^Message/ });
  await composer.fill("/");
  await expect(
    page.getByRole("button", { name: "Skill greet-politely", exact: true }),
  ).toBeVisible();
  await composer.fill("");

  // Import: a plain-text .skill lands in the list like a hand-made skill.
  await skillsSection.getByTestId("bot-knowledge-skill-import").setInputFiles({
    name: "imported.skill",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(
      ["---", "name: imported-skill", "description: Came from a file.", "---", "", "Body."].join(
        "\n",
      ),
    ),
  });
  await expect(skillsSection.getByRole("button", { name: /imported-skill/ })).toBeVisible();

  // Scoping: a hand-made skill is visible to every agent; the agent's own switch
  // writes a per-bot override that hides it from Chief's catalog only.
  type CatalogEntry = { id: string; name: string; availability: string; visibleBotIds: string[] };
  const listFor = (botId?: string) =>
    rpc<CatalogEntry[]>(page, "agentSkills/list", botId ? { botId } : undefined);
  const before = (await listFor()).find((entry) => entry.name === "greet-politely");
  expect(before?.availability).toBe("all");
  expect(before?.visibleBotIds).toContain(chiefId);

  const skillCard = skillsSection
    .getByTestId("bot-knowledge-skill")
    .filter({ hasText: "greet-politely" });
  const chiefSwitch = skillCard.getByRole("switch", { name: "greet-politely" });
  await expect(chiefSwitch).toHaveAttribute("aria-checked", "true");
  await chiefSwitch.click();
  await expect(chiefSwitch).toHaveAttribute("aria-checked", "false");
  await captureScreenshot(page, testInfo, "82b-knowledge-skill-scoped");
  await expect
    .poll(async () => (await listFor(chiefId)).some((entry) => entry.name === "greet-politely"))
    .toBe(false);
  expect((await listFor()).some((entry) => entry.name === "greet-politely")).toBe(true);
  await chiefSwitch.click();
  await expect(chiefSwitch).toHaveAttribute("aria-checked", "true");
  await expect
    .poll(async () => (await listFor(chiefId)).some((entry) => entry.name === "greet-politely"))
    .toBe(true);

  // A skill disabled for every agent is not installable, so it leaves this list.
  // The section reads the catalog on mount, hence the reopen.
  await rpc(page, "agentSkills/setAccess", {
    skillId: before?.id,
    availability: "disabled",
  });
  await reopenKnowledge();
  await expect(skillCard).toHaveCount(0);
  await rpc(page, "agentSkills/setAccess", { skillId: before?.id, availability: "all" });
  await reopenKnowledge();
  await expect(skillCard).toHaveCount(1);

  // A built-in skill uses the same viewer without mutation controls. The
  // editor reads the skill as it mounts, so every read answers read-only until unrouted.
  await page.route("**/rpc/agentSkills/get", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, json: { ...body.json, readOnly: true, source: "builtin" } },
    });
  });
  await skillRow.click();
  await expect(editor).toHaveAttribute("readonly", "");
  await expect(panel.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await expect(panel).toHaveAttribute("data-size", "default");
  await page.unroute("**/rpc/agentSkills/get");
  await skillRow.click();
  await expect(editor).toHaveValue(/Always open with a greeting/);
  await editor.fill(
    [
      "---",
      "name: greet-politely",
      "description: Say hello before anything else.",
      "---",
      "",
      "Open with a warm greeting.",
    ].join("\n"),
  );
  let releaseSkillRefresh!: () => void;
  const skillRefreshGate = new Promise<void>((resolve) => {
    releaseSkillRefresh = resolve;
  });
  await page.route(
    "**/rpc/agentSkills/list",
    async (route) => {
      await skillRefreshGate;
      await route.continue();
    },
    { times: 1 },
  );
  // Saved, the panel goes back to Knowledge, which reads the catalog again.
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  try {
    await expect(editor).toBeHidden();
    await expect(panel).toHaveAttribute("data-size", "default");
    await expect(skillRow).toBeFocused();
    await captureScreenshot(page, testInfo, "85-skill-refresh-pending");
  } finally {
    releaseSkillRefresh();
  }
  await skillRow.click();
  await expect(editor).toHaveValue(/warm greeting/);
  await captureScreenshot(page, testInfo, "85b-knowledge-skill-edited");
  await panel.getByRole("button", { name: "Delete", exact: true }).click();
  await panel.getByRole("button", { name: "Confirm delete", exact: true }).click();
  await expect(panel).toHaveAttribute("data-size", "default");
  await expect(skillRow).toBeHidden();
  await composer.fill("/");
  await expect(page.getByRole("button", { name: "Skill greet-politely", exact: true })).toHaveCount(
    0,
  );
  await composer.fill("");
  expect(await rpc<Array<{ name: string }>>(page, "agentSkills/list", {})).not.toContainEqual(
    expect.objectContaining({ name: "greet-politely" }),
  );

  // Files: the agent's working folder, browsable down to a readable file.
  await expect
    .poll(
      async () => {
        const entries = await rpc<Array<{ path: string }>>(page, "computer/files", {
          botId: chiefId,
          path: "",
        });
        return entries.some((entry) => entry.path === "notes");
      },
      {
        timeout: realSandboxTimeout(90_000, 20_000),
        message: "the agent must finish writing notes/result.csv",
      },
    )
    .toBe(true);

  // Files are read when the tab opens, so open it again now that the file exists.
  await reopenKnowledge();
  const files = knowledge.getByTestId("bot-knowledge-files");
  const notesRow = files.getByRole("button", { name: "notes/", exact: true });
  await expect(notesRow).toBeVisible();
  await notesRow.click();
  const csvRow = files.getByRole("button", { name: /result\.csv/ });
  await expect(csvRow).toBeVisible();
  await captureScreenshot(page, testInfo, "85-knowledge-files-list");
  await csvRow.click();
  await expect(files.locator("textarea")).toHaveValue(new RegExp(fileMarker));
  await expect(files.getByRole("button", { name: "Download", exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "86-knowledge-files-preview");
});

test("night apps can be switched off and observations saved or deleted", async ({
  page,
}, testInfo) => {
  await signup(page, `insights-${Date.now()}@tangow.test`, "password12", "Studio");
  await completeOnboarding(page);
  const { userId, spaceId, primaryBotId } = await rpc<Me>(page, "me", {});
  if (!process.env.VERIFY_DATABASE) throw new Error("Run with the web E2E harness");
  const { prisma, pool } = createDb(process.env.DATABASE_URL!);
  const prefix = crypto.randomUUID().slice(0, 7);
  const fact = "Keeps mornings free for writing.";
  const keep = "Friday afternoon meetings are usually moved.";
  const drop = "The print deadline has slipped three times, and the newsletter depends on it.";
  const connect = (displayName: string, spaceId: string, provider = displayName.toUpperCase()) =>
    prisma.connection.create({
      data: { userId, spaceId, displayName, provider, status: "connected" },
    });
  try {
    const thread = await prisma.thread.findUniqueOrThrow({ where: { botId: activeBotId(page) } });
    const calendar = await connect("Work", spaceId, "GOOGLECALENDAR");
    const slack = await connect("Slack", spaceId);
    await connect("Gmail", spaceId);
    await connect("Linear", spaceId);
    await connect("Notion", spaceId);
    await prisma.user.update({
      where: { id: userId },
      data: { dreamOn: true, nightEndedAt: new Date() },
    });
    await prisma.memory.createMany({
      data: [
        {
          id: `${prefix}1`,
          userId,
          text: fact,
          seenIn: [calendar.id],
          createdAt: new Date("2026-12-12T12:00Z"),
        },
        {
          id: `${prefix}2`,
          userId,
          spaceId,
          text: "Planning starts on Mondays.",
          seenIn: [calendar.id],
          sourceThreadId: thread.id,
        },
      ],
    });
    await prisma.observation.createMany({
      data: [
        {
          id: `${prefix}3`,
          userId,
          text: keep,
          seenIn: [calendar.id],
          firstSeenAt: new Date("2026-12-03T12:00Z"),
          lastSeenAt: new Date(),
        },
        {
          id: `${prefix}4`,
          userId,
          text: drop,
          seenIn: [calendar.id, slack.id],
          firstSeenAt: new Date("2026-12-08T12:00Z"),
          lastSeenAt: new Date("2026-12-09T12:00Z"),
        },
      ],
    });
    await page.setViewportSize(desktop);
    const settings = await openUserSettings(page, "memory");
    const noticed = settings.getByRole("button", { name: /Noticed in your apps/ });
    await expect(noticed).toHaveAttribute("aria-expanded", "false");
    const apps = settings.getByRole("button", { name: "Apps All" });
    await expect(apps).toBeVisible();
    await expect(settings.getByText(fact)).toBeVisible();
    await capture(page, testInfo, "insights-memory");
    await settings.getByText(fact).click();
    await expect(settings.getByText(/^Google Calendar,/)).toBeVisible();
    await expect(settings.getByText("Open in chat")).toHaveCount(0);
    await capture(page, testInfo, "insights-origin");
    await settings.getByRole("button", { name: "Cancel" }).click();
    const confirmed = settings.getByText("Planning starts on Mondays.");
    await confirmed.click();
    await expect(settings.getByText("Open in chat")).toBeVisible();
    await expect(settings.getByText(/^Chief,/)).toBeVisible();
    await settings.getByRole("button", { name: "Cancel" }).click();
    await apps.click();
    const gmail = settings.getByRole("switch", { name: "Gmail", exact: true });
    await expect(gmail).toBeChecked();
    await expect(
      settings.getByRole("switch", { name: "Google Calendar, Work", exact: true }),
    ).toBeVisible();
    await expect(settings.getByRole("heading", { name: "Personal", exact: true })).toHaveCount(0);
    await capture(page, testInfo, "insights-apps");
    await gmail.click();
    const back = settings.getByRole("button", { name: "Back to Memory" });
    await back.click();
    await expect(settings.getByRole("button", { name: "Apps 4 of 5" })).toBeVisible();
    await noticed.click();
    await expect(settings.getByText(drop)).toBeVisible();
    await settings.getByText(drop).scrollIntoViewIfNeeded();
    await capture(page, testInfo, "insights-open");
    await settings.getByRole("button", { name: `Save to memory ${keep}` }).click();
    await expect(noticed).toHaveText("Noticed in your apps 1");
    await expect(settings.getByText(keep)).toHaveCount(0);
    await settings.getByRole("button", { name: `Delete ${drop}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(noticed).toHaveCount(0);
    const saved = await rpc<MemoryRecord[]>(page, "memory/listRecords", { botId: primaryBotId });
    expect(saved.find((row) => row.text === keep)?.apps).toEqual(["Google Calendar"]);
    await page.getByLabel("Close memory settings").click();
    const studio = await rpc<{ id: string }>(page, "spaces/create", { name: "Studio" });
    await connect("Gmail", studio.id);
    await openUserSettings(page, "memory");
    await settings.getByRole("button", { name: "Apps 5 of 6" }).click();
    await expect(settings.getByRole("heading", { name: /^(Personal|Studio)$/ })).toHaveText([
      "Personal",
      "Studio",
    ]);
    const homeMail = settings.getByRole("switch", { name: "Gmail, Personal", exact: true });
    const studioMail = settings.getByRole("switch", { name: "Gmail, Studio", exact: true });
    await expect(homeMail).not.toBeChecked();
    await expect(studioMail).toBeChecked();
    await expect(
      settings.getByRole("switch", { name: "Google Calendar, Work, Personal" }),
    ).toBeVisible();
    await capture(page, testInfo, "insights-spaces");
    await studioMail.click();
    await expect(studioMail).not.toBeChecked();
    await homeMail.click();
    await expect(homeMail).toBeChecked();
    await expect(studioMail).not.toBeChecked();
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
});
