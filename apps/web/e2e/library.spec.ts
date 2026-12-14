import { completeOnboarding, rpc, signup } from "./helpers";
import { expect, test } from "./test";

test("the Library opens from the rail and ⌘3, remembers its space, and leads back to the conversation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signup(page, `library-${Date.now()}@tangow.test`, "password12", "Library");
  await completeOnboarding(page);
  await rpc<{ id: string }>(page, "spaces/create", { name: "Studio" });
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
  await expect(library.getByRole("heading", { name: "Other" })).toBeVisible();
  const cards = library.getByTestId("library-card");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("library.md");
  // The sheet shows the document's own title, read from its first lines, not the raw Markdown.
  await expect(cards.first()).toContainText("Quarterly report");
  await expect(cards.first()).not.toContainText("# Quarterly");

  // A space with nothing in it shows nothing, and the choice outlives a reload.
  await library.getByTestId("library-filter").click();
  await page.getByRole("menuitem", { name: "Studio" }).click();
  await expect(cards).toHaveCount(0);
  await expect(library.getByText("What your bots make shows up here.")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("library-filter")).toHaveText("Studio");
  await page.getByTestId("library-filter").click();
  await page.getByRole("menuitem", { name: "All spaces" }).click();

  // ⌘3 opens it from a conversation; a card leads to the message that carried it.
  await page.getByRole("tab", { name: "Home" }).click();
  await expect(library).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+3");
  await expect(library).toBeVisible();
  await expect(cards).toHaveCount(1);
  await cards.first().click();
  await expect(page).toHaveURL(/\/app\/[^/?]+\?m=/);
  await expect(library).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Preview library.md" })).toBeVisible();

  // At phone width a card is 148 wide, so the next one shows beside it.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.keyboard.press("ControlOrMeta+3");
  await expect(cards.first()).toBeVisible();
  expect((await cards.first().boundingBox())?.width).toBe(148);
});
