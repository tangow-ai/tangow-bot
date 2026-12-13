import { captureScreenshot, completeOnboarding, openUserSettings, rpc, signup } from "./helpers";
import { expect, test } from "./test";

test("model dropdown search and provider group headers", async ({ page }, testInfo) => {
  const stamp = Date.now();
  const userName = `Model picker ${stamp}`;
  await signup(page, `model-picker-${stamp}@tangow.test`, "password12", userName);
  await completeOnboarding(page);

  await rpc(page, "models/connect", {
    provider: "openrouter",
    apiKey: "fake-openrouter-key",
    modelId: "minimax/minimax-m3.1-flash:free",
    label: "OpenRouter",
  });
  await openUserSettings(page, "models");
  await page.getByRole("combobox", { name: "Your default", exact: true }).click();
  await page.getByRole("option", { name: "Auto", exact: true }).first().click();
  await page.getByText("How Auto chooses", { exact: true }).click();
  const modelCombobox = page.getByRole("combobox", { name: "Quick", exact: true });
  await modelCombobox.click();

  const modelSearch = page.getByRole("combobox", { name: "Search models" });
  const modelOptions = page.getByRole("listbox", { name: "Model options" });
  await expect(modelSearch).toBeVisible();
  await expect(modelSearch).toHaveAttribute("placeholder", "Search");
  await expect(modelOptions).toBeVisible();
  await expect(modelOptions.getByText("openrouter", { exact: true })).toBeVisible();

  await captureScreenshot(page, testInfo, "model-picker-dropdown-groups");

  await modelSearch.fill("claude");
  const optionTexts = await modelOptions.getByRole("option").allTextContents();
  expect(optionTexts.length).toBeGreaterThan(0);
  expect(optionTexts.every((text) => /claude/i.test(text))).toBe(true);
  await expect(page.getByText("No matching models")).toBeHidden();

  await captureScreenshot(page, testInfo, "model-picker-dropdown-filtered");

  const firstActive = await modelSearch.getAttribute("aria-activedescendant");
  expect(firstActive).toBeTruthy();
  await modelSearch.press("ArrowDown");
  await expect(modelSearch).toBeFocused();
  const afterDown = await modelSearch.getAttribute("aria-activedescendant");
  expect(afterDown).toBeTruthy();
  expect(afterDown).not.toBe(firstActive);

  await modelSearch.press("Home");
  await expect(modelSearch).toBeFocused();
  await expect(modelSearch).toHaveAttribute("aria-activedescendant", firstActive!);

  await modelSearch.press("End");
  await expect(modelSearch).toBeFocused();
  const afterEnd = await modelSearch.getAttribute("aria-activedescendant");
  expect(afterEnd).toBeTruthy();
  expect(afterEnd).not.toBe(firstActive);

  await modelSearch.press("ArrowUp");
  await expect(modelSearch).toBeFocused();
  const afterUp = await modelSearch.getAttribute("aria-activedescendant");
  expect(afterUp).toBeTruthy();
  expect(afterUp).not.toBe(afterEnd);

  const highlighted = page.locator(`[id="${afterUp}"]`);
  const selectedLabel = ((await highlighted.locator("span").first().textContent()) ?? "").trim();
  expect(selectedLabel.length).toBeGreaterThan(0);
  await modelSearch.press("Enter");
  await expect(modelSearch).toBeHidden();
  await expect(modelCombobox).toHaveText(selectedLabel);

  await modelCombobox.click();
  await expect(modelSearch).toBeVisible();
  await modelSearch.fill("minimax-m3.1-flash");
  await expect(modelOptions.getByRole("option")).toHaveCount(1);
  await expect(modelOptions.getByRole("option")).toContainText("MiniMax M3.1 Flash");
  await captureScreenshot(page, testInfo, "updated-model-catalog-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  // A phone-sized search field prevents iOS zoom, and each result is a touch target.
  await expect(modelSearch).toHaveCSS("font-size", "16px");
  const height = await modelOptions.getByRole("option").evaluate((row) => row.clientHeight);
  expect(height).toBeGreaterThanOrEqual(44);
  await captureScreenshot(page, testInfo, "updated-model-catalog-phone");

  await modelSearch.fill("claude");
  await expect(modelOptions.getByRole("option").first()).toContainText(/claude/i);
  await captureScreenshot(page, testInfo, "model-picker-dropdown-filtered-phone");

  await modelSearch.fill("no-model-matches-this");
  await expect(page.getByText("No matching models")).toBeVisible();
  await expect(modelOptions.getByRole("option")).toHaveCount(0);
});
