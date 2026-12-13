import { captureBothThemes, completeOnboarding, rpc, signup } from "./helpers";
import { expect, test } from "./test";

test("a channel the primary bot creates in another space opens from its card, its brief signed by the primary bot", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `channel-authors-${stamp}@tangow.test`, "password12", "Ada Owner");
  await completeOnboarding(page);
  const { primaryBotId } = await rpc<{ primaryBotId: string }>(page, "me", null);
  const studio = await rpc<{ id: string }>(page, "spaces/create", { name: "Studio" });
  // Scout lives in Studio; Chief, the primary bot, stays in the personal space.
  const response = await page.request.post("/rpc/bots/create", {
    headers: { "x-tangow-space-id": studio.id },
    data: {
      json: {
        name: "Scout",
        title: "",
        description: "",
        notifyOnFinish: true,
        computerMode: "team",
      },
    },
  });
  expect(response.ok()).toBe(true);
  const scoutId = ((await response.json()) as { json: { id: string } }).json.id;

  await page.goto(`/app/${primaryBotId}`);
  const composer = page.getByRole("combobox", { name: "Message Chief" });
  await composer.fill(
    `Propose a channel named "Lisbon trip" for bot ${scoutId}: Plan four days in Lisbon in May.`,
  );
  await composer.press("Enter");
  await page.getByRole("button", { name: "Create channel", exact: true }).click();

  // The card's link opens the channel in Studio, not in the space Chief's thread is in.
  await page.getByRole("link", { name: /^Channel created · Lisbon trip/ }).click();
  await page.waitForURL(/\/app\/g\/[^/]+$/);
  const brief = page
    .getByTestId("transcript")
    .locator("[data-message-id]")
    .filter({ hasText: "Plan four days in Lisbon in May." });
  await expect(brief).toContainText("Chief");

  await captureBothThemes(page, testInfo, "channel-brief-author-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(brief).toContainText("Chief");
  await captureBothThemes(page, testInfo, "channel-brief-author-390");
});
