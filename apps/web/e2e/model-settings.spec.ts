import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  captureScreenshot,
  completeOnboarding,
  openBotSettings,
  openUserSettings,
  rpc,
  signup,
} from "./helpers";
import { expect, test } from "./test";

const LOCAL_MODEL_ID = "tangow-e2e-local";

test("an Anthropic key unlocks Claude in Your default without a subscription", async ({
  page,
}, testInfo) => {
  await signup(page, `claude-key-${Date.now()}@tangow.test`, "password12", "Alex");
  await completeOnboarding(page);
  const settings = await openUserSettings(page, "providers");
  const desktop = page.viewportSize()!;
  const phone = { width: 390, height: 844 };
  const key = settings.getByRole("button", { name: "Anthropic API key", exact: true });
  await expect(settings.getByRole("button", { name: "Claude subscription" })).toBeVisible();
  await key.click();
  await expect(settings.getByText("Billed to your Anthropic account.")).toBeVisible();
  await captureScreenshot(page, testInfo, "anthropic-connections-desktop");
  await settings.getByLabel("API key", { exact: true }).fill("sk-ant-test-settings");
  await settings.getByRole("button", { name: "Connect API key" }).click();
  const connected = settings.getByRole("button", { name: "Anthropic API key Connected" });
  await expect(connected).toBeVisible();
  await page.setViewportSize(phone);
  await settings.getByRole("button", { name: "Connections", exact: true }).click();
  await expect(connected).toBeVisible();
  await captureScreenshot(page, testInfo, "anthropic-connections-phone");
  await page.setViewportSize(desktop);
  await settings.getByTestId("settings-nav-models").click();
  await settings.getByRole("combobox", { name: "Your default" }).click();
  const group = settings.getByRole("group", { name: "Claude Code" });
  await expect(group.getByRole("option")).toHaveText(["Sonnet", "Opus", "Haiku"]);
  await captureScreenshot(page, testInfo, "anthropic-default-desktop");
  await page.setViewportSize(phone);
  await expect(group).toBeVisible();
  await captureScreenshot(page, testInfo, "anthropic-default-phone");
});

test("a bot on Claude Code or Codex offers their thinking levels", async ({ page }, testInfo) => {
  await signup(page, `cli-thinking-${Date.now()}@tangow.test`, "password12", "Alex");
  await completeOnboarding(page);
  await rpc(page, "models/connect", { provider: "anthropic", apiKey: "sk-ant-test-thinking" });
  // A listed ChatGPT connection stands in for a real sign-in, which a pasted key cannot make.
  await page.route("**/rpc/models/credentials", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const chatgpt = {
      id: "fake-chatgpt",
      provider: "openai-codex",
      label: "ChatGPT Plus/Pro",
      hasKey: true,
      isDefault: false,
    };
    await route.fulfill({ response, json: { ...body, json: [...body.json, chatgpt] } });
  });
  const settings = await openBotSettings(page);
  await settings.getByRole("button", { name: /^Model/ }).click();
  const botPage = page.getByTestId("bot-page");
  const model = botPage.getByRole("combobox", { name: "Model", exact: true });
  const thinking = botPage.getByRole("combobox", { name: "Thinking", exact: true });
  const saved = () =>
    page.waitForResponse(
      (response) => response.url().includes("/rpc/bots/update") && response.ok(),
    );
  const pick = async (group: string, option: string) => {
    await model.click();
    const done = saved();
    await botPage.getByRole("group", { name: group }).getByRole("option", { name: option }).click();
    await done;
  };
  await pick("Claude Code", "Opus");
  await expect(thinking.getByRole("option")).toHaveText([
    "Default (Medium)",
    "Low",
    "Medium",
    "High",
    "Extra high",
    "Max",
  ]);
  const done = saved();
  await thinking.selectOption("max");
  await done;
  await captureScreenshot(page, testInfo, "claude-code-thinking-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(thinking).toHaveValue("max");
  await captureScreenshot(page, testInfo, "claude-code-thinking-phone");
  await page.setViewportSize({ width: 1280, height: 720 });
  // Each Codex model has its own default level, so Default names none.
  await pick("ChatGPT/Codex", "GPT-6 Sol");
  await expect(thinking).toHaveValue("");
  await expect(thinking.getByRole("option").first()).toHaveText("Default");
  await captureScreenshot(page, testInfo, "codex-thinking-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "codex-thinking-phone");
});

test("a bot whose Claude or ChatGPT account is missing asks for it", async ({ page }, testInfo) => {
  await signup(page, `missing-account-${Date.now()}@tangow.test`, "password12", "Alex");
  await completeOnboarding(page);
  await rpc(page, "models/connect", { provider: "anthropic", apiKey: "sk-ant-test-missing" });
  // Listing a ChatGPT connection stands in for a real sign-in; dropping every connection
  // afterwards leaves the bot's model without its account.
  let connected = true;
  await page.route("**/rpc/models/credentials", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const chatgpt = {
      id: "fake-chatgpt",
      provider: "openai-codex",
      label: "ChatGPT Plus/Pro",
      hasKey: true,
      isDefault: false,
    };
    const json = connected ? [...body.json, chatgpt] : [];
    await route.fulfill({ response, json: { ...body, json } });
  });
  const botPage = page.getByTestId("bot-page");
  const missing = botPage.getByTestId("bot-model-missing-account");
  const model = botPage.getByRole("combobox", { name: "Model", exact: true });
  const openModel = async () => {
    const settings = await openBotSettings(page);
    await settings.getByRole("button", { name: /^Model/ }).click();
    await expect(model).toBeVisible();
  };
  const pick = async (group: string, option: string) => {
    await model.click();
    const done = page.waitForResponse(
      (response) => response.url().includes("/rpc/bots/update") && response.ok(),
    );
    await botPage.getByRole("group", { name: group }).getByRole("option", { name: option }).click();
    await done;
  };
  const capture = async (name: string) => {
    await page.mouse.move(0, 0);
    await captureScreenshot(page, testInfo, `${name}-desktop`);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(model).toBeVisible();
    await captureScreenshot(page, testInfo, `${name}-phone`);
    await page.setViewportSize({ width: 1280, height: 720 });
  };

  await openModel();
  await pick("Claude Code", "Opus");
  await expect(missing).toHaveCount(0);
  await capture("bot-model-connected");

  connected = false;
  await page.reload();
  await openModel();
  await expect(model).toContainText("Claude Code · Opus");
  await expect(missing).toContainText("can't reply until Claude is connected.");
  await capture("bot-model-missing-claude");
  await missing.getByRole("button", { name: "Connect Claude" }).click();
  await expect(page.getByRole("heading", { name: "Connections", exact: true })).toBeVisible();
  await expect(page.getByText("Claude Code", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close user settings" }).click();

  connected = true;
  await page.reload();
  await openModel();
  await pick("ChatGPT/Codex", "GPT-6 Sol");
  connected = false;
  await page.reload();
  await openModel();
  await expect(missing).toContainText("can't reply until ChatGPT is connected.");
  await capture("bot-model-missing-chatgpt");
  await missing.getByRole("button", { name: "Connect ChatGPT" }).click();
  await expect(page.getByRole("heading", { name: "Connections", exact: true })).toBeVisible();
});

test("a bot whose Claude or ChatGPT account stopped working asks to reconnect it", async ({
  page,
}, testInfo) => {
  await signup(page, `reconnect-${Date.now()}@tangow.test`, "password12", "Alex");
  await completeOnboarding(page);
  await rpc(page, "models/connect", { provider: "anthropic", apiKey: "sk-ant-test-reconnect" });
  // The server's answers stand in for a sign-in that expired and a refresh it refused.
  let broken: "none" | "claude" | "chatgpt" = "none";
  await page.route("**/rpc/models/credentials", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const chatgpt = {
      id: "fake-chatgpt",
      provider: "openai-codex",
      label: "ChatGPT Plus/Pro",
      hasKey: true,
      isDefault: false,
      ...(broken === "chatgpt" ? { needsReconnect: true } : {}),
    };
    const json = broken === "claude" ? [] : [...body.json, chatgpt];
    await route.fulfill({ response, json: { ...body, json } });
  });
  await page.route("**/rpc/models/harnessAuth", async (route) => {
    if (broken !== "claude") return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, json: { status: "disconnected", expired: true } },
    });
  });
  const botPage = page.getByTestId("bot-page");
  const card = botPage.getByTestId("bot-model-missing-account");
  const model = botPage.getByRole("combobox", { name: "Model", exact: true });
  const openModel = async () => {
    const settings = await openBotSettings(page);
    await settings.getByRole("button", { name: /^Model/ }).click();
    await expect(model).toBeVisible();
  };
  const pick = async (group: string, option: string) => {
    await model.click();
    const done = page.waitForResponse(
      (response) => response.url().includes("/rpc/bots/update") && response.ok(),
    );
    await botPage.getByRole("group", { name: group }).getByRole("option", { name: option }).click();
    await done;
  };
  const capture = async (name: string, visible = model) => {
    await page.mouse.move(0, 0);
    await captureScreenshot(page, testInfo, `${name}-desktop`);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(visible).toBeVisible();
    await captureScreenshot(page, testInfo, `${name}-phone`);
    await page.setViewportSize({ width: 1280, height: 720 });
  };

  await openModel();
  await pick("Claude Code", "Opus");
  broken = "claude";
  await page.reload();
  await openModel();
  await expect(card).toContainText("can't reply until you reconnect Claude.");
  await capture("bot-model-reconnect-claude");
  await card.getByRole("button", { name: "Reconnect Claude" }).click();
  const claudeRow = page.getByRole("button", { name: /Claude subscription/ });
  await expect(claudeRow).toContainText("Reconnect");
  await captureScreenshot(page, testInfo, "connections-reconnect-claude-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await captureScreenshot(page, testInfo, "connections-reconnect-claude-phone");
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("button", { name: "Close user settings" }).click();

  broken = "none";
  await page.reload();
  await openModel();
  await pick("ChatGPT/Codex", "GPT-6 Sol");
  broken = "chatgpt";
  await page.reload();
  await openModel();
  await expect(card).toContainText("can't reply until you reconnect ChatGPT.");
  await capture("bot-model-reconnect-chatgpt");
  await card.getByRole("button", { name: "Reconnect ChatGPT" }).click();
  await expect(page.locator('[data-opens="model:openai-codex"]')).toContainText("Reconnect");
  await captureScreenshot(page, testInfo, "connections-reconnect-chatgpt-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await captureScreenshot(page, testInfo, "connections-reconnect-chatgpt-phone");
  await page.setViewportSize({ width: 1280, height: 720 });
});

test("a ChatGPT connection lists its models under ChatGPT/Codex only", async ({
  page,
}, testInfo) => {
  await signup(page, `codex-${Date.now()}@tangow.test`, "password12", "Alex");
  await completeOnboarding(page);
  // The picker reads only the connection list, so a listed ChatGPT connection stands in for a real sign-in.
  await page.route("**/rpc/models/credentials", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const chatgpt = {
      id: "fake-chatgpt",
      provider: "openai-codex",
      label: "ChatGPT Plus/Pro",
      hasKey: true,
      isDefault: false,
    };
    await route.fulfill({ response, json: { ...body, json: [...body.json, chatgpt] } });
  });
  const settings = await openUserSettings(page, "models");
  await settings.getByRole("combobox", { name: "Your default" }).click();
  const group = settings.getByRole("group", { name: "ChatGPT/Codex" });
  await expect(group.getByRole("option", { name: "GPT-6 Sol", exact: true })).toBeVisible();
  await expect(settings.getByRole("group", { name: "ChatGPT", exact: true })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "codex-default-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(group).toBeVisible();
  await captureScreenshot(page, testInfo, "codex-default-phone");
});

test("custom connections persist reasoning support and bot thinking", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  const userName = `Reasoning ${stamp}`;
  await signup(page, `reasoning-model-${stamp}@tangow.test`, "password12", userName);
  await completeOnboarding(page);
  await openUserSettings(page, "providers");
  await page.getByPlaceholder("Search connections").fill("openai-compatible");
  await page.getByRole("button", { name: /OpenAI-compatible/ }).click();
  await page.getByLabel("OpenAI-compatible server URL").fill("http://127.0.0.1:8090/v1");
  await page.getByLabel("Model id").fill("arbitrary-model");
  await expect(page.getByRole("checkbox", { name: "Supports thinking" })).toBeHidden();
  await expect(page.getByRole("checkbox", { name: "Supports images" })).toBeHidden();
  await page.getByText("Advanced", { exact: true }).click();
  await page.getByRole("checkbox", { name: "Supports thinking" }).check();
  await page.getByRole("combobox", { name: "Reasoning effort", exact: true }).selectOption("low");
  await page.getByLabel("Maximum output tokens").fill("8192");
  await page.getByLabel("Context limit").fill("65536");
  await page.getByRole("checkbox", { name: "Supports images" }).check();
  await page.getByLabel("Maximum images per request").fill("1");
  await captureScreenshot(page, testInfo, "openai-compatible-thinking-connection");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const credentials = await rpc<
    Array<{
      modelId?: string;
      reasoning?: boolean;
      thinkingLevel?: string | null;
      maxTokens?: number;
      contextWindow?: number;
      supportsImages?: boolean;
      maxImagesPerPrompt?: number;
    }>
  >(page, "models/credentials", {});
  expect(credentials.find((entry) => entry.modelId === "arbitrary-model")?.reasoning).toBe(true);
  expect(credentials.find((entry) => entry.modelId === "arbitrary-model")?.thinkingLevel).toBe(
    "low",
  );
  expect(credentials.find((entry) => entry.modelId === "arbitrary-model")?.maxTokens).toBe(8192);
  expect(credentials.find((entry) => entry.modelId === "arbitrary-model")?.contextWindow).toBe(
    65536,
  );
  expect(credentials.find((entry) => entry.modelId === "arbitrary-model")?.supportsImages).toBe(
    true,
  );
  expect(credentials.find((entry) => entry.modelId === "arbitrary-model")?.maxImagesPerPrompt).toBe(
    1,
  );
  await page.reload();
  await openUserSettings(page, "providers");
  await page.getByText("Advanced", { exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Supports thinking" })).toBeChecked();
  await expect(page.getByRole("combobox", { name: "Reasoning effort", exact: true })).toHaveValue(
    "low",
  );
  await expect(page.getByLabel("Maximum output tokens")).toHaveValue("8192");
  await expect(page.getByLabel("Context limit")).toHaveValue("65536");
  await expect(page.getByRole("checkbox", { name: "Supports images" })).toBeChecked();
  await expect(page.getByLabel("Maximum images per request")).toHaveValue("1");
  await page.getByLabel("Maximum images per request").fill("");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const clearedCredentials = await rpc<Array<{ modelId?: string; maxImagesPerPrompt?: number }>>(
    page,
    "models/credentials",
    {},
  );
  expect(
    clearedCredentials.find((entry) => entry.modelId === "arbitrary-model")?.maxImagesPerPrompt,
  ).toBeUndefined();
  await page.getByRole("button", { name: "Close user settings" }).click();
  const settings = await openBotSettings(page);
  await settings.getByRole("button", { name: /^Model/ }).click();
  const botPage = page.getByTestId("bot-page");
  await expect(page.getByTestId("side-panel")).toHaveAttribute("data-detail", "model");
  const model = botPage.getByRole("combobox", { name: "Model", exact: true });
  await expect(model).toBeVisible();
  await model.click();
  // Each choice saves on its own the moment it changes; there is no Save button.
  const modelSaved = page.waitForResponse(
    (response) => response.url().includes("/rpc/bots/update") && response.ok(),
  );
  await botPage.getByRole("option", { name: "arbitrary-model", exact: true }).click();
  await modelSaved;
  const thinking = botPage.getByRole("combobox", { name: "Thinking", exact: true });
  await expect(thinking).toBeVisible();
  const thinkingSaved = page.waitForResponse(
    (response) => response.url().includes("/rpc/bots/update") && response.ok(),
  );
  await thinking.selectOption("low");
  await thinkingSaved;
  await expect(botPage.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  // A connected model asks for nothing.
  await expect(botPage.getByTestId("bot-model-missing-account")).toHaveCount(0);
  await captureScreenshot(page, testInfo, "openai-compatible-thinking");
  await page.reload();
  const reloaded = await openBotSettings(page);
  await reloaded.getByRole("button", { name: /^Model/ }).click();
  await expect(thinking).toHaveValue("low");

  // Without its connection the model cannot run: the page says so and opens that connection.
  await page.route("**/rpc/models/credentials", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, json: [] } });
  });
  await page.reload();
  const disconnected = await openBotSettings(page);
  await disconnected.getByRole("button", { name: /^Model/ }).click();
  const missing = botPage.getByTestId("bot-model-missing-account");
  // A custom endpoint's protocol means nothing to a person, so the account goes unnamed.
  await expect(missing).toContainText("can't reply until its model's account is connected.");
  await missing.getByRole("button", { name: "Connect account" }).click();
  await expect(page.getByRole("heading", { name: "Connections", exact: true })).toBeVisible();
  await expect(page.getByLabel("OpenAI-compatible server URL")).toBeVisible();
});

test("connects to and lists an OpenAI-compatible endpoint", async ({ page }, testInfo) => {
  const server = createServer((request, response) => {
    if (request.method === "GET" && request.url === "/v1/models") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ object: "list", data: [{ id: LOCAL_MODEL_ID }] }));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  try {
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}/v1`;
    const stamp = Date.now();
    const userName = `Local model ${stamp}`;
    await signup(page, `local-model-${stamp}@tangow.test`, "password12", userName);
    await completeOnboarding(page);

    await openUserSettings(page, "providers");
    const providerSearch = page.getByPlaceholder("Search connections");
    await providerSearch.fill("openai-compatible");
    await page.getByRole("button", { name: /OpenAI-compatible/ }).click();
    await expect(
      page.getByText("Paste the OpenAI-compatible address", { exact: false }),
    ).toBeHidden();
    await page.getByText("Setup help", { exact: true }).click();
    await expect(
      page.getByText("Paste the OpenAI-compatible address", { exact: false }),
    ).toBeVisible();
    await page.getByText("Setup help", { exact: true }).click();
    await expect(
      page.getByText("Paste the OpenAI-compatible address", { exact: false }),
    ).toBeHidden();
    await page.getByLabel("OpenAI-compatible server URL").fill(baseUrl);
    await page.getByLabel("Model id").fill("manual-model-not-listed");
    await page.getByRole("button", { name: "Find models" }).click();

    await expect(page.getByLabel("Model id")).toHaveValue("manual-model-not-listed");
    await page.getByRole("button", { name: "Use a found model" }).click();
    const discoveredModels = page.getByRole("combobox", { name: "Models from server" });
    await expect(discoveredModels).toHaveValue(LOCAL_MODEL_ID);
    await discoveredModels.selectOption("");
    await expect(page.getByLabel("Model id")).toBeVisible();
    await page.getByRole("button", { name: "Find models" }).click();
    await expect(discoveredModels).toHaveValue(LOCAL_MODEL_ID);
    await expect(page.getByText("Found 1 model.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Save" })).toBeEnabled();
    await captureScreenshot(page, testInfo, "openai-compatible-model-discovery");

    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
    await expect(page.getByRole("button", { name: /OpenAI-compatible/ })).toContainText(
      "Connected",
    );
    await captureScreenshot(page, testInfo, "openai-compatible-connected");

    // Models offers the saved ID even while Auto is on. Only a new ID needs a shortcut.
    await rpc(page, "models/setAuto", { enabled: true });
    await page.reload();
    await openUserSettings(page, "providers");
    const rows = page.getByRole("region", { name: "Models", exact: true }).getByRole("button");
    await expect(rows.first()).toHaveAccessibleName("Claude subscription");
    await expect(rows.nth(1)).toHaveAccessibleName("Anthropic API key");
    await expect(rows.nth(2)).toHaveAccessibleName(/OpenAI-compatible 1 model Connected/);
    await rows.nth(2).click();
    await expect(page.getByLabel("Model id")).toHaveValue(LOCAL_MODEL_ID);
    const useModel = page.getByRole("button", { name: "Use this model" });
    await expect(useModel).toHaveCount(0);
    await page.getByLabel("Model id").fill("other-local-model");
    await useModel.click();
    await expect(page.getByText("Model updated.")).toBeVisible();
    await expect(page.getByLabel("Model id")).toHaveValue("other-local-model");
    await expect(useModel).toHaveCount(0);

    await page.getByLabel("OpenAI-compatible server URL").fill("");
    await expect(page.getByRole("button", { name: "Find models" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();
    await page.getByLabel("OpenAI-compatible server URL").fill(baseUrl);
    await expect(page.getByRole("button", { name: "Save" })).toBeEnabled();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("model settings connect, replace, and cancel provider authentication", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  const userName = `Models ${stamp}`;
  await signup(page, `models-${stamp}@tangow.test`, "password12", userName);
  await completeOnboarding(page);

  await openUserSettings(page, "providers");
  await expect(page.getByRole("button", { name: "Close user settings" })).toBeVisible();

  const providerSearch = page.getByPlaceholder("Search connections");
  const modelProviders = page.getByRole("region", { name: "Models", exact: true });
  await providerSearch.fill("scripted");
  await modelProviders.getByRole("button", { name: /Scripted/ }).click();
  const apiKeyInput = page.getByLabel("API key");
  await expect(apiKeyInput).toHaveAttribute("autocomplete", "new-password");
  await apiKeyInput.fill("fake-scripted-key-one");
  await page.getByRole("button", { name: "Connect API key" }).click();
  await expect(page.getByText(/Connected and using Scripted runtime/)).toBeVisible();

  await expect(page.getByRole("combobox", { name: "Model", exact: true })).toHaveCount(0);
  await expect(page.getByText("Personal credential")).toHaveCount(0);
  await captureScreenshot(page, testInfo, "desktop-provider-detail");
  await page.getByLabel("Replace API key").fill("fake-scripted-key-two");
  await page.getByRole("button", { name: "Replace API key" }).click();
  await expect(page.getByText(/Connected and using Scripted runtime/)).toBeVisible();

  // Hold sign-in open without a real subscription so switching providers can cancel it.
  await page.route("**/rpc/models/beginOAuth", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        json: {
          loginId: "fake-login",
          provider: "openai-codex",
          mode: "device-code",
          verificationUri: "https://example.com/device",
          userCode: "TEST-CODE",
          expiresInSeconds: 900,
        },
      }),
    });
  });
  await page.route("**/rpc/models/completeOAuth", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ json: { status: "pending" } }),
    });
  });
  await page.evaluate(() => {
    window.open = () => null;
  });
  let finishRequests = 0;
  page.on("request", (request) => {
    if (request.url().includes("/rpc/models/finishOAuth")) finishRequests += 1;
  });

  await providerSearch.fill("openai-codex");
  await page
    .getByRole("button", { name: /^ChatGPT/ })
    .first()
    .click();
  await page.getByRole("button", { name: /Sign in with ChatGPT Plus\/Pro/ }).click();
  await expect(page.getByText("Waiting for sign-in…")).toBeVisible();

  const cancelled = page.waitForRequest((request) =>
    request.url().includes("/rpc/models/cancelOAuth"),
  );
  await providerSearch.fill("scripted");
  await modelProviders.getByRole("button", { name: /Scripted/ }).click();
  await cancelled;
  expect(finishRequests).toBe(0);
  await page.getByLabel("Replace API key").fill("fake-scripted-key-three");
  await expect(page.getByRole("button", { name: "Replace API key" })).toBeEnabled();
  await expect(page.getByText("Waiting for sign-in…")).toBeHidden();
});

test("Auto category models persist and a fixed default disables Auto", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `auto-model-${stamp}@tangow.test`, "password12", "Model routing");
  await completeOnboarding(page);
  await rpc(page, "models/connect", {
    provider: "scripted",
    apiKey: "fake-scripted-key",
    modelId: "scripted",
    label: "Scripted",
  });
  await rpc(page, "models/connect", {
    provider: "openai-compatible",
    baseUrl: "http://127.0.0.1:8090/v1",
    modelId: "local-model",
    label: "Local",
  });
  await openUserSettings(page, "models");
  const active = page.getByRole("combobox", { name: "Your default", exact: true });
  const disclosure = page.getByText("How Auto chooses", { exact: true });
  await active.click();
  await page.getByRole("option", { name: "Auto", exact: true }).first().click();
  await disclosure.click();
  for (const { category, model } of [
    { category: "Quick", model: "Scripted" },
    { category: "Everyday", model: "local-model" },
    { category: "Complex", model: "Scripted" },
  ]) {
    await page.getByRole("combobox", { name: category, exact: true }).click();
    await page
      .getByRole("region", { name: category, exact: true })
      .getByRole("option", { name: new RegExp(model) })
      .click();
    await expect(page.getByRole("combobox", { name: category, exact: true })).toContainText(model);
  }
  await page.reload();
  await openUserSettings(page, "models");
  await expect(active).toHaveText("Auto");
  await expect(page.getByRole("combobox", { name: "Quick" })).toBeHidden();
  await disclosure.click();
  await expect(page.getByRole("combobox", { name: "Quick", exact: true })).toContainText(
    "Scripted",
  );
  await expect(page.getByRole("combobox", { name: "Everyday", exact: true })).toContainText(
    "local-model",
  );
  await expect(page.getByRole("combobox", { name: "Complex", exact: true })).toContainText(
    "Scripted",
  );
  await captureScreenshot(page, testInfo, "auto-models-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  const phoneRow = await page.getByRole("region", { name: "Complex", exact: true }).boundingBox();
  expect(phoneRow && phoneRow.x + phoneRow.width).toBeLessThanOrEqual(390);
  await captureScreenshot(page, testInfo, "auto-models-phone");
  await page.getByRole("combobox", { name: "Complex", exact: true }).click();
  await page.getByRole("option", { name: "Default", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Complex", exact: true })).toHaveText("Default");
  await active.click();
  await page.getByRole("option", { name: "local-model", exact: true }).click();
  await expect(disclosure).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.reload();
  await openUserSettings(page, "models");
  await expect(active).toHaveText("local-model");
});
