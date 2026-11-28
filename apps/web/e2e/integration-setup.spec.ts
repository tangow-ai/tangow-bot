import type { Page } from "@playwright/test";
import { captureBothThemes, captureScreenshot, completeOnboarding, signup } from "./helpers";
import { expect, test } from "./test";

const ownerSetup = {
  canConfigure: true,
  needsSetup: true,
  webUrl: "https://example.test/integrations/setup",
  providers: [{ id: "composio", configured: false }],
};

async function mockOwnerSetup(page: Page) {
  await page.route("**/rpc/integrationSetup/get", (route) =>
    route.fulfill({ json: { json: ownerSetup } }),
  );
}

test("setup lists every integration and saves only the typed Composio key", async ({
  page,
}, testInfo) => {
  const saved: unknown[] = [];
  await mockOwnerSetup(page);
  await page.route("**/rpc/integrationSetup/save", (route) => {
    saved.push(route.request().postDataJSON());
    return route.fulfill({ json: { json: { ok: true } } });
  });
  await signup(page, `integration-setup-${Date.now()}@tangow.test`, "password12", "Setup Test");
  await expect(page.getByRole("heading", { name: "Hand it some tools." })).toBeVisible();
  for (const name of ["Direct MCP", "Composio", "Executor"]) {
    await expect(page.getByRole("button", { name: `Connect ${name}`, exact: true })).toBeVisible();
  }
  await expect(page.getByLabel("API key", { exact: true })).toBeHidden();
  await expect(page.getByRole("button", { name: "Not now", exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "integration-setup-options");
  await page.getByRole("button", { name: "Connect Composio", exact: true }).click();
  await expect(page.getByRole("button", { name: "Connect", exact: true })).toBeDisabled();
  await page.getByLabel("API key", { exact: true }).fill("fake-composio-key");
  await captureScreenshot(page, testInfo, "integration-setup-composio");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect
    .poll(() => saved)
    .toEqual([{ json: { provider: "composio", apiKey: "fake-composio-key" } }]);
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("textbox", { name: "Bot name", exact: true }).fill("Chief");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Message Chief" })).toBeVisible({
    timeout: 20_000,
  });
});

test("direct MCP connects a URL and assigns it to the first bot", async ({ page }, testInfo) => {
  await mockOwnerSetup(page);
  let serverId = "";
  await page.route("**/rpc/mcp/oauth/begin", (route) => {
    serverId = route.request().postDataJSON().json.serverId;
    return route.fulfill({ json: { json: { status: "already_connected" } } });
  });
  await signup(page, `direct-mcp-setup-${Date.now()}@tangow.test`, "password12", "Direct MCP");
  await page.getByRole("button", { name: "Connect Direct MCP", exact: true }).click();
  await page.getByLabel("Server URL", { exact: true }).fill("https://mcp.example.test/mcp");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect.poll(() => serverId).not.toBe("");
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "integration-setup-direct-connected");
  let createCalls = 0;
  let releaseCreate!: () => void;
  const createGate = new Promise<void>((resolve) => {
    releaseCreate = resolve;
  });
  await page.route("**/rpc/bots/create", async (route) => {
    createCalls += 1;
    await createGate;
    await route.continue();
  });

  const assigned = page.waitForResponse(
    (response) => response.url().includes("/rpc/mcp/assignments/approve") && response.ok(),
  );
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("textbox", { name: "Bot name", exact: true }).fill("Chief");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Chief is stretching" })).toBeVisible();
  await expect.poll(() => createCalls).toBe(1);
  releaseCreate();
  const response = await assigned;
  expect(response.request().postDataJSON().json.serverId).toBe(serverId);
  await page.waitForURL(/\/app\//);
  await expect(page.getByRole("combobox", { name: "Message Chief" })).toBeVisible();
});

test("Executor reconnect saves a replacement token before authorization", async ({ page }) => {
  await mockOwnerSetup(page);
  await signup(page, `executor-reconnect-${Date.now()}@tangow.test`, "password12", "Executor Test");
  await expect(page.getByRole("heading", { name: "Hand it some tools." })).toBeVisible();
  const server = await page.evaluate(async () => {
    const response = await fetch("/rpc/mcp/servers/create", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tangow-space-id": localStorage.getItem("tangow:space-id") ?? "",
      },
      body: JSON.stringify({
        json: {
          slug: "existing-executor",
          name: "Executor",
          transport: "streamable_http",
          endpoint: "http://localhost:8765/mcp",
          secret: "fake-old-token",
          headers: { "X-Test": "fake-header" },
        },
      }),
    });
    if (!response.ok) throw new Error(`Server creation failed: ${response.status}`);
    return (await response.json()).json;
  });
  let saved = false;
  await page.route("**/rpc/mcp/servers/update", async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      json: { id: server.id, secret: "fake-new-token" },
    });
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    const updated = (await response.json()).json;
    expect(updated.headerKeys).toEqual(["X-Test"]);
    expect(updated.revision).toBe(server.revision + 1);
    saved = true;
    await route.fulfill({ response });
  });
  await page.route("**/rpc/mcp/oauth/begin", (route) => {
    expect(saved).toBe(true);
    return route.fulfill({ json: { json: { status: "already_connected" } } });
  });
  await page.getByRole("button", { name: "Connect Executor", exact: true }).click();
  await page.getByLabel("Server URL", { exact: true }).fill("http://localhost:8765/mcp");
  await page.getByLabel("Access token", { exact: true }).fill("fake-new-token");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect.poll(() => saved).toBe(true);
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toBeHidden();
});

test("remote members skip server setup and keep direct MCP connections", async ({
  page,
}, testInfo) => {
  await page.route("**/rpc/integrationSetup/get", (route) =>
    route.fulfill({
      json: {
        json: {
          canConfigure: false,
          needsSetup: false,
          providers: [],
          webUrl: "https://example.test/integrations/setup",
        },
      },
    }),
  );
  await signup(page, `remote-member-${Date.now()}@tangow.test`, "password12", "Remote Member");
  await expect(page.getByRole("heading", { name: "Hand it some tools." })).toBeHidden();
  await expect(page.getByRole("heading", { name: "Create your first bot" })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "remote-member-onboarding");
  await completeOnboarding(page);
  await page.goto("/integrations/setup?mode=mcp");
  await expect(page.getByRole("heading", { name: "Custom apps" })).toBeVisible();
  for (const name of ["Composio", "Executor"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeHidden();
  }
  await expect(page.getByRole("textbox", { name: "App URL", exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "remote-member-mcp");
  await page.goto("/integrations/setup");
  await page.waitForURL(/\/app/);
  await expect(page.getByRole("heading", { name: "Server integrations" })).toBeHidden();
});

test("configured server owners manage providers from settings", async ({ page }, testInfo) => {
  await page.route("**/rpc/bootstrap", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { json: { ...body.json, me: { ...body.json.me, isDeploymentOwner: true } } },
    });
  });
  await page.route("**/rpc/integrationSetup/get", (route) =>
    route.fulfill({
      json: {
        json: {
          canConfigure: true,
          needsSetup: false,
          providers: [{ id: "composio", configured: true }],
          webUrl: "https://example.test/integrations/setup",
        },
      },
    }),
  );
  await signup(page, `configured-owner-${Date.now()}@tangow.test`, "password12", "Server Owner");
  await expect(page.getByRole("heading", { name: "Hand it some tools." })).toBeHidden();
  await completeOnboarding(page);
  await page.getByTestId("user-menu-trigger").click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByTestId("user-settings");
  const link = settings.getByRole("link", { name: "Server integrations", exact: true });
  await expect(link).toBeVisible();
  await captureScreenshot(page, testInfo, "server-integrations-settings");
  await link.click();
  await expect(page.getByRole("heading", { name: "Server integrations" })).toBeVisible();
  await page.getByRole("button", { name: "Composio", exact: true }).click();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "server-integrations-configured");
});

const viewports = [
  { name: "desktop", width: 1280, height: 720 },
  { name: "phone", width: 390, height: 844 },
  { name: "short-phone", width: 393, height: 694 },
];

for (const viewport of viewports) {
  test(`the integrations step keeps its main button where the model step has it (${viewport.name})`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.route("**/rpc/me", async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { json: Record<string, unknown> };
      await route.fulfill({
        response,
        json: {
          json: {
            ...body.json,
            needsModel: true,
            defaultProvider: "openrouter",
            defaultModel: "openai/gpt-5.6-luna",
          },
        },
      });
    });
    await mockOwnerSetup(page);
    await page.route("**/rpc/models/connect", (route) => route.fulfill({ json: { json: {} } }));
    await page.route("**/rpc/integrationSetup/save", (route) =>
      route.request().postDataJSON().json.apiKey === "bad-key"
        ? route.fulfill({
            status: 400,
            json: {
              json: {
                defined: false,
                code: "BAD_REQUEST",
                status: 400,
                message: "Composio rejected this key.",
              },
              meta: [],
            },
          })
        : route.fulfill({ json: { json: { ok: true } } }),
    );
    await signup(
      page,
      `integrations-frame-${viewport.name}-${Date.now()}@tangow.test`,
      "password12",
      "Frame",
    );
    await expect(page.getByRole("heading", { name: "Plug in a brain." })).toBeVisible({
      timeout: 20_000,
    });

    const main = page.locator(".rk-onboarding-actions > :first-child");
    const boxes: Record<string, unknown> = {};
    const record = async (state: string, capture = true) => {
      boxes[state] = await main.boundingBox();
      if (capture)
        await captureBothThemes(page, testInfo, `integrations-${viewport.name}-${state}`);
    };
    await record("model", false);
    await page.getByLabel("API key", { exact: true }).fill("fake-test-key");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Hand it some tools." })).toBeVisible({
      timeout: 20_000,
    });

    const apiKey = page.getByLabel("API key", { exact: true });
    const connect = page.getByRole("button", { name: "Connect", exact: true });
    const back = page.getByRole("button", { name: "Back", exact: true });
    await record("list");
    await page.getByRole("button", { name: "Connect Direct MCP", exact: true }).click();
    await expect(page.getByLabel("Server URL", { exact: true })).toBeFocused();
    await record("direct");
    await back.click();
    await expect(page.getByRole("button", { name: "Not now", exact: true })).toBeFocused();
    await page.getByRole("button", { name: "Connect Composio", exact: true }).click();
    await record("composio");
    await apiKey.fill("bad-key");
    await connect.click();
    await expect(page.getByRole("alert")).toHaveText("Composio rejected this key.");
    await record("error");
    await back.click();
    await expect(page.getByRole("alert")).toBeHidden();
    await page.getByRole("button", { name: "Connect Executor", exact: true }).click();
    await expect(page.getByLabel("Access token", { exact: true })).toBeVisible();
    await record("executor");
    await back.click();
    await page.getByRole("button", { name: "Connect Composio", exact: true }).click();
    await expect(apiKey).toHaveValue("");
    await apiKey.fill("good-key");
    await connect.click();
    await expect(page.getByText("Connected", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeFocused();
    await record("list-connected");

    expect(
      new Set(Object.values(boxes).map((box) => JSON.stringify(box))),
      JSON.stringify(boxes),
    ).toEqual(new Set([JSON.stringify(boxes.model)]));
  });
}
