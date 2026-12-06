import { captureScreenshot, signup } from "./helpers";
import { expect, test } from "./test";

test("onboarding skips model connect when a default model is already available", async ({
  page,
}, testInfo) => {
  await page.route("**/rpc/me", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { json: Record<string, unknown> };
    await route.fulfill({
      response,
      json: { json: { ...body.json, needsModel: false } },
    });
  });

  await page.route("**/rpc/integrationSetup/get", (route) =>
    route.fulfill({
      json: {
        json: {
          canConfigure: false,
          needsSetup: false,
          webUrl: "https://example.test/integrations/setup",
          providers: [],
        },
      },
    }),
  );

  const creates: unknown[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/rpc/bots/create")) creates.push(request.postDataJSON());
  });
  const stamp = Date.now();
  await signup(
    page,
    `model-auto-skip-${stamp}@tangow.test`,
    "password12",
    `Model auto skip ${stamp}`,
  );

  await expect(page.getByRole("heading", { name: "Plug in a brain." })).toBeHidden();
  await expect(page.getByRole("heading", { name: "Hand it some tools." })).toBeHidden();
  await expect(page.getByRole("heading", { name: "Create your first bot" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Skip for now" })).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Description" })).toHaveCount(0);
  for (const name of ["Composio", "Executor"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeHidden();
  }

  await page.getByRole("textbox", { name: "Bot name", exact: true }).fill("Chief");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Message Chief" })).toBeVisible({
    timeout: 20_000,
  });
  // The server made Chief, the primary bot: the client creates no bot.
  expect(creates).toEqual([]);
  await expect(page.getByTestId("sidebar-pinned-bot")).toHaveAttribute("data-primary", "true");
  await captureScreenshot(page, testInfo, "onboarding-model-auto-skip");
});
