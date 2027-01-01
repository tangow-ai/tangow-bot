import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  discoverAuthorizationServerMetadata,
  discoverOAuthProtectedResourceMetadata,
  exchangeAuthorization,
  extractWWWAuthenticateParams,
  refreshAuthorization,
  registerClient,
  startAuthorization,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Page, TestInfo } from "@playwright/test";
import { captureScreenshot, completeOnboarding, openUserSettings, rpc, signup } from "./helpers";
import { expect, test } from "./test";
import { at, showThread } from "./thread-log";

const PASSWORD = "password12";
const CONFIGURE = "offline_access tangow:configure";
const EVERYTHING = `${CONFIGURE} tangow:chat tangow:memory`;
const PHONE = { width: 390, height: 844 };

/** A loopback callback, the way a desktop MCP client listens for the browser's return. */
async function listenForCallback() {
  let received: (url: URL) => void = () => {};
  const callback = new Promise<URL>((resolve) => {
    received = resolve;
  });
  const server = createServer((request, response) => {
    received(new URL(request.url ?? "/", "http://127.0.0.1"));
    response.end("You can close this tab.");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    redirectUrl: `http://127.0.0.1:${port}/callback`,
    callback,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** What a public MCP client does before it opens the browser: discover, register, build the URL. */
async function startClient(origin: string, redirectUrl: string, scope: string) {
  const serverUrl = new URL("/mcp", origin);
  const challenge = await fetch(serverUrl, {
    method: "POST",
    headers: { accept: "application/json, text/event-stream", "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  expect(challenge.status).toBe(401);
  const { resourceMetadataUrl } = extractWWWAuthenticateParams(challenge);
  expect(resourceMetadataUrl?.origin).toBe(serverUrl.origin);
  const resource = await discoverOAuthProtectedResourceMetadata(serverUrl, { resourceMetadataUrl });
  // The SDK refuses a server whose advertised resource is not the URL it was given.
  expect(resource.resource).toBe(serverUrl.href);
  const issuer = resource.authorization_servers![0]!;
  const metadata = await discoverAuthorizationServerMetadata(issuer);
  const clientInformation = await registerClient(issuer, {
    metadata,
    clientMetadata: {
      client_name: "Local MCP client",
      redirect_uris: [redirectUrl],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope,
    },
  });
  const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
    metadata,
    clientInformation,
    redirectUrl,
    scope,
    state: "e2e-state",
    resource: serverUrl,
  });
  const tokens = (code: string) =>
    exchangeAuthorization(issuer, {
      metadata,
      clientInformation,
      authorizationCode: code,
      codeVerifier,
      redirectUri: redirectUrl,
      resource: serverUrl,
    });
  const refresh = (refreshToken: string) =>
    refreshAuthorization(issuer, {
      metadata,
      clientInformation,
      refreshToken,
      resource: serverUrl,
    });
  return { authorizationUrl, tokens, refresh };
}

/** The bots of one space, read through the app's own session and the space header. */
async function botNames(page: Page, spaceId: string): Promise<string[]> {
  const response = await page.request.post("/rpc/spaces/list", {
    data: {},
    headers: { "x-tangow-space-id": spaceId },
  });
  const body = (await response.json()) as { json: { current: { bots: { name: string }[] } } };
  return body.json.current.bots.map((bot) => bot.name);
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  await page.mouse.move(0, 0);
  await captureScreenshot(page, testInfo, `${name}-desktop`);
  const desktop = page.viewportSize();
  await page.setViewportSize(PHONE);
  await captureScreenshot(page, testInfo, `${name}-390x844`);
  if (desktop) await page.setViewportSize(desktop);
}

test("an MCP client configures a space, reads messages, talks to the primary bot, then is revoked", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const stamp = Date.now();
  const email = `mcp-agent-${stamp}@tangow.test`;
  await signup(page, email, PASSWORD, "Agent Owner");
  await completeOnboarding(page);
  await rpc(page, "spaces/create", { name: "Studio" });

  const listener = await listenForCallback();
  try {
    const settings = await openUserSettings(page, "external-agents");
    const command = `claude mcp add --scope user --transport http tangow ${baseURL}/mcp; claude mcp login tangow`;
    await expect(settings.locator("code")).toHaveText(command);
    await settings.getByText("Codex", { exact: true }).click();
    await expect(settings.locator("code")).toHaveText(`codex mcp add tangow --url ${baseURL}/mcp`);
    await settings.getByText("Claude", { exact: true }).click();
    await expect(
      settings.getByText("Claude can't reach this server over the internet."),
    ).toBeVisible();
    await expect(settings.locator("code")).toHaveCount(0);
    await settings.getByText("Other", { exact: true }).click();
    await expect(settings.locator("code")).toHaveText(`${baseURL}/mcp`);
    const client = await startClient(baseURL!, listener.redirectUrl, EVERYTHING);
    // A client opens the system browser, which has no session of its own yet.
    const browserContext = await browser.newContext({ baseURL });
    const system = await browserContext.newPage();
    await system.goto(client.authorizationUrl.href);

    await expect(system.getByRole("heading", { name: "Got the key?" })).toBeVisible();
    await system.getByLabel("Email").fill(email);
    await system.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await system.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(system.getByRole("heading", { name: "Choose a space" })).toBeVisible();
    await expect(system.getByRole("button", { name: "Continue" })).toBeDisabled();
    await system.getByRole("button", { name: "Studio" }).click();
    await capture(system, testInfo, "01-choose-space");
    await system.getByRole("button", { name: "Continue" }).click();

    await expect(
      system.getByRole("heading", { name: "What can Local MCP client do?" }),
    ).toBeVisible();
    await expect(system.getByText("Access goes to an app on this computer")).toBeVisible();
    await expect(system.getByRole("button", { name: "Allow" })).toBeDisabled();
    const chat = system.getByRole("switch", { name: "Talk to your primary bot" });
    await expect(chat).not.toBeChecked();
    await capture(system, testInfo, "02-choose-access");
    await chat.click();
    await expect(system.getByRole("button", { name: "Allow" })).toBeEnabled();
    await system.getByRole("switch", { name: "Read your memory" }).click();
    await system.getByRole("switch", { name: "Configure Studio" }).click();
    await capture(system, testInfo, "03-access-chosen");
    await system.getByRole("button", { name: "Allow" }).click();

    const returned = await listener.callback;
    expect(returned.searchParams.get("state")).toBe("e2e-state");
    expect(returned.searchParams.get("iss")).toBe(new URL("/api/auth", baseURL).href);
    const tokens = await client.tokens(returned.searchParams.get("code")!);
    expect(tokens.scope?.split(" ").sort()).toEqual(EVERYTHING.split(" ").sort());
    const refreshed = await client.refresh(tokens.refresh_token!);
    // A client that lost the first response may retry it inside the reuse interval.
    const retried = await client.refresh(tokens.refresh_token!);
    expect(retried.access_token).toBe(refreshed.access_token);
    await browserContext.close();

    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const row = settings.getByRole("button", { name: /Local MCP client/ });
    await expect(row).toBeVisible();
    await expect(
      settings.getByText("Read your memory · Talk to your primary bot · Configure Studio"),
    ).toBeVisible();
    await expect(settings.getByText("Never used")).toBeVisible();
    await capture(page, testInfo, "04-external-agents");
    const connect = settings.getByRole("button", { name: "Connect an agent" });
    // The local harness cannot advertise a public HTTPS origin. Intercept only this
    // uncached RPC to prove that setup uses the server address even in a different window.
    const endpoint = "https://tangow.example.com/mcp";
    await page.route("**/rpc/oauthGrants/endpoint", (route) =>
      route.fulfill({ json: { json: endpoint } }),
    );
    await connect.click();
    await expect(settings.locator("code")).toHaveText(
      `claude mcp add --scope user --transport http tangow ${endpoint}; claude mcp login tangow`,
    );
    await page.unroute("**/rpc/oauthGrants/endpoint");
    await capture(page, testInfo, "05-connect");
    await settings.getByText("Claude", { exact: true }).click();
    await expect(settings.getByRole("link", { name: "Open Claude" })).toHaveAttribute(
      "href",
      "https://claude.ai/customize/connectors",
    );
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await settings.getByRole("button", { name: "Copy", exact: true }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(endpoint);
    await settings.getByRole("button", { name: "External agents", exact: true }).last().click();
    await expect(connect).toBeFocused();

    // The agent configures the consented space, whatever space the request header names.
    const { spaces } = await rpc<{ spaces: { id: string; name: string }[] }>(
      page,
      "spaces/list",
      undefined,
    );
    const studio = spaces.find((space) => space.name === "Studio")!.id;
    const other = spaces.find((space) => space.id !== studio)!.id;
    const bearer = `Bearer ${refreshed.access_token}`;
    const mcp = new Client({ name: "e2e", version: "1.0.0" });
    await mcp.connect(
      new StreamableHTTPClientTransport(new URL("/mcp", baseURL), {
        requestInit: { headers: { authorization: bearer, "x-tangow-space-id": other } },
      }),
    );
    const listed = await mcp.callTool({ name: "list_bots" });
    expect(listed.structuredContent).toEqual({ result: [] });
    const create = () =>
      mcp.callTool({
        name: "create_bot",
        arguments: {
          name: "Agent Made",
          instructions: "Help with the project.",
          spawnKey: "e2e-agent",
        },
      });
    const created = await create();
    expect(created.isError).toBeFalsy();
    expect((await create()).structuredContent).toEqual(created.structuredContent);
    const messages = await mcp.callTool({
      name: "read_messages",
      arguments: { bot: "Agent Made" },
    });
    expect(messages.structuredContent).toMatchObject({ result: { messages: [] } });

    await settings.getByRole("button", { name: "Close user settings" }).click();
    await expect(page.getByPlaceholder("Message Chief")).toBeVisible();
    const text = "Run the project review playbook. This is a safe test.";
    const sent = await mcp.callTool({
      name: "send_message",
      arguments: { text, requestId: "review" },
    });
    expect(sent.isError).toBeFalsy();
    const { result } = sent.structuredContent as { result: { runId: string } };
    const { runId } = result;
    const reply = await mcp.callTool({ name: "wait_for_reply", arguments: { runId } });
    const answer = "Running the taught skill using its saved playbook.";
    expect(reply.structuredContent).toMatchObject({
      result: { state: "done", messages: [{ text: expect.stringContaining(answer) }] },
    });
    await expect(page.getByTestId("message-user-bubble").getByText(text)).toBeVisible();
    await expect(page.getByText("via Local MCP client", { exact: true })).toBeVisible();
    await expect(page.getByText(answer, { exact: false })).toBeVisible();
    await capture(page, testInfo, "agent-reply");
    await mcp.close();
    expect(await botNames(page, studio)).toContain("Agent Made");
    expect(await botNames(page, other)).not.toContain("Agent Made");

    await openUserSettings(page, "external-agents");
    await expect(row).toContainText("Today");
    await row.click();
    await expect(settings.getByText("Connected", { exact: true })).toBeVisible();
    await expect(settings.getByText("Talk to your primary bot", { exact: true })).toBeVisible();
    await capture(page, testInfo, "06-detail");
    const revoke = settings.getByRole("button", { name: "Revoke access" });
    await revoke.click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByText("Revoke access for Local MCP client?")).toBeVisible();
    await capture(page, testInfo, "07-confirm");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(revoke).toBeFocused();
    // Fail just the background list request. This uncached RPC cannot fail on demand in the fixture.
    await page.route(
      "**/rpc/oauthGrants/list",
      (route) => route.fulfill({ status: 503, json: { error: "temporarily_unavailable" } }),
      { times: 1 },
    );
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(settings.getByText("Couldn't load external agents.")).toBeVisible();
    await expect(revoke).toBeFocused();
    await revoke.click();
    await dialog.getByRole("button", { name: "Revoke" }).click();
    await expect(settings.locator("code")).toHaveText(command);
    await expect(client.refresh(refreshed.refresh_token!)).rejects.toThrow();
    // The same bearer is refused at once, even with the app's cookies on the request.
    const afterRevoke = await page.request.post("/mcp", {
      headers: { authorization: bearer, accept: "application/json, text/event-stream" },
      data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(afterRevoke.status()).toBe(401);
  } finally {
    await listener.close();
  }
});

test("memory alone skips the space picker and shows no space in External agents", async ({
  page,
  baseURL,
}, testInfo) => {
  await signup(page, `mcp-memory-${Date.now()}@tangow.test`, PASSWORD, "Memory Owner");
  await completeOnboarding(page);
  await rpc(page, "spaces/create", { name: "Studio" });
  const listener = await listenForCallback();
  try {
    const client = await startClient(
      baseURL!,
      listener.redirectUrl,
      "offline_access tangow:memory",
    );
    const consent = await page.context().newPage();
    // The same client name, but the access would leave this computer. Safari opens the first
    // address as a website although it is not an https link.
    for (const address of ["x-safari-https://agent.example.com", "https://agent.example.com"]) {
      const hosted = await startClient(
        baseURL!,
        `${address}/callback`,
        "offline_access tangow:memory",
      );
      await consent.goto(hosted.authorizationUrl.href);
      await expect(
        consent.getByText(`Access goes to ${address.replace(/^https:\/\//, "")}`, { exact: true }),
      ).toBeVisible();
    }
    await capture(consent, testInfo, "08-hosted-agent");
    await consent.goto(client.authorizationUrl.href);
    await expect(consent.getByRole("switch")).toHaveCount(1);
    await expect(consent.getByRole("button", { name: "Allow" })).toBeDisabled();
    await consent.getByRole("switch", { name: "Read your memory" }).click();
    await consent.getByRole("button", { name: "Allow" }).click();
    const returned = await listener.callback;
    await client.tokens(returned.searchParams.get("code")!);
    await consent.close();
    const settings = await openUserSettings(page, "external-agents");
    await expect(settings.getByText("Read your memory", { exact: true })).toBeVisible();
    const row = settings.getByRole("button", { name: /Local MCP client/ });
    await row.click();
    await expect(settings.getByText(/Configure /)).toHaveCount(0);
    await settings.getByRole("button", { name: "External agents", exact: true }).last().click();
    await expect(row).toBeFocused();
  } finally {
    await listener.close();
  }
});

test("a single space is chosen automatically and Deny returns access_denied", async ({
  page,
  browser,
  baseURL,
}) => {
  const email = `mcp-deny-${Date.now()}@tangow.test`;
  await signup(page, email, PASSWORD, "Deny Owner");
  await completeOnboarding(page);

  const listener = await listenForCallback();
  try {
    const client = await startClient(baseURL!, listener.redirectUrl, CONFIGURE);
    // This browser is already signed in: authorization goes straight to consent.
    await page.goto(client.authorizationUrl.href);
    await expect(
      page.getByRole("heading", { name: "What can Local MCP client do?" }),
    ).toBeVisible();
    await expect(page.getByRole("switch")).toHaveCount(1);
    await expect(page.getByRole("switch", { name: /^Configure / })).not.toBeChecked();
    await expect(page.getByRole("button", { name: "Allow" })).toBeDisabled();
    await page.getByRole("button", { name: "Deny" }).click();

    const returned = await listener.callback;
    expect(returned.searchParams.get("error")).toBe("access_denied");
    expect(returned.searchParams.get("state")).toBe("e2e-state");

    const context = await browser.newContext({ baseURL });
    const tab = await context.newPage();
    // Reusing a stale link is a dead end: the app has to start again.
    await tab.goto(`/oauth/consent?${client.authorizationUrl.searchParams}`);
    await expect(
      tab.getByRole("heading", { name: "Start again from your external agent." }),
    ).toBeVisible();
    await expect(tab.getByRole("button")).toHaveCount(0);
    await context.close();
  } finally {
    await listener.close();
  }
});

test("the picker retries after a failed request and says when no space is available", async ({
  page,
}) => {
  const query = new URLSearchParams({ client_id: "client", sig: "signature" });
  let serverDown = true;
  // No account can lack a space through the app, and the server error needs forcing, so this
  // is the one place the helper's answers are scripted. HTTP caching is irrelevant to them.
  await page.route("**/api/auth/mcp/authorization?step=space*", async (route) => {
    if (serverDown) {
      await route.fulfill({ status: 503, json: { error: "temporarily_unavailable" } });
      return;
    }
    await route.fulfill({ json: { spaces: [], selectedSpaceId: null } });
  });
  await page.goto(`/oauth/space?${query}`);
  await expect(page.getByRole("heading", { name: "Couldn't reach Tangow." })).toBeVisible();
  serverDown = false;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(
    page.getByRole("heading", { name: "You don't have access to a space." }),
  ).toBeVisible();
  await expect(page.getByRole("button")).toHaveCount(0);
});

test("agent requests fold at five displayed lines as the thread changes width", async ({
  page,
}, testInfo) => {
  await signup(page, `thread-${Date.now()}@tangow.test`, PASSWORD, "Project Owner");
  await completeOnboarding(page);
  // Fixed messages let us exercise the line boundary on resize. This only tests layout, not caching.
  const agent = (id: string, text: string, name = "Claude Code") => ({
    id,
    ts: at(14),
    type: "user.message" as const,
    payload: { source: "channel", agent: { name }, blocks: [{ kind: "text", text }] },
  });
  const restore = await showThread(page, [
    agent(
      "short",
      "Find a time for the project review on Friday. Check the design calendar and keep the morning free for the team to finish the prototype. Include a second option for anyone in another time zone and make sure the room is free.",
    ),
    agent(
      "brief",
      "Compare the notes from our last two project reviews with the launch checklist. Pull out the decisions we still need to make, starting with the ones that could change the release date. For each one, include the options we discussed and who can make the final call. Keep the summary short enough to read before the meeting and leave out anything we already agreed on. End with the most important question for the group and link to the original notes so everyone can check the details.",
    ),
  ]);
  const bubble = (id: string) =>
    page.locator(`[data-message-id="${id}"]`).getByTestId("message-user-bubble");
  const brief = bubble("brief");
  const more = (id: string) => bubble(id).getByRole("button", { name: "Show more" });
  await expect(more("brief")).toBeVisible();
  const desktop = page.viewportSize()!;
  for (const [label, size] of [
    ["desktop", desktop],
    ["390x844", PHONE],
  ] as const) {
    await page.setViewportSize(size);
    await expect(more("short")).toHaveCount(label === "desktop" ? 0 : 1);
    const text = brief.getByTestId("message-user-text");
    await expect
      .poll(() =>
        text.evaluate(
          (node) => node.clientHeight / Number.parseFloat(getComputedStyle(node).lineHeight),
        ),
      )
      .toBe(5);
    await page.mouse.move(0, 0);
    await captureScreenshot(page, testInfo, `agent-folded-${label}`);
    await more("brief").click();
    await expect
      .poll(() => text.evaluate((node) => node.clientHeight === node.scrollHeight))
      .toBe(true);
    await page.mouse.move(0, 0);
    await captureScreenshot(page, testInfo, `agent-open-${label}`);
    await brief.getByRole("button", { name: "Show less" }).click();
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.mouse.move(0, 0);
    await captureScreenshot(page, testInfo, `agent-dark-${label}`);
    await page.emulateMedia({ colorScheme: "light" });
  }
  await page.setViewportSize(desktop);
  await expect(more("short")).toHaveCount(0);
  await page.locator('[data-message-id="brief"]').hover();
  await page.locator('[data-message-id="brief"]').getByRole("button", { name: "Reply" }).click();
  await expect(page.getByTestId("reply-chip")).toContainText("Replying to Claude Code");
  await restore();
  await page.setViewportSize(PHONE);
  await showThread(page, [
    agent(
      "rtl",
      "راجع ملاحظات الاجتماع وحدد القرارات التي يجب اتخاذها قبل يوم الجمعة. ".repeat(5),
      "Relay".repeat(50),
    ),
  ]);
  await expect(more("rtl")).toBeVisible();
  await expect(bubble("rtl")).toHaveCSS("direction", "rtl");
  const frame = page.getByTestId("message-bubble-frame");
  expect(await frame.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await captureScreenshot(page, testInfo, "agent-rtl-390x844");
});
