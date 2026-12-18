import type { Page } from "@playwright/test";
import type { HarnessAuthAction } from "@tangow/contracts";

// The scripted server already has a model. Intercept only for model setup, which needs
// a fresh account and a simulated CLI and doesn't exercise HTTP caching.
export async function requireModel(
  page: Page,
  claude: "unavailable" | "code" | "browser" | "connected" = "unavailable",
) {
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
  const pending = {
    status: "pending",
    loginId: "00000000-0000-4000-8000-000000000001",
    verificationUri: "https://example.test/authorize",
  };
  if (claude !== "unavailable")
    await page.addInitScript(() => {
      window.open = () => null;
    });
  await page.route("**/rpc/models/harnessAuth", (route) => {
    if (claude === "unavailable") return route.abort();
    const input: HarnessAuthAction = route.request().postDataJSON().json;
    if (input.action === "begin") return route.fulfill({ json: { json: pending } });
    if (input.action === "status" && input.loginId === pending.loginId && claude === "code")
      return route.fulfill({ json: { json: pending } });
    const connected =
      (input.action === "status" &&
        (claude === "connected" || (claude === "browser" && input.loginId === pending.loginId))) ||
      (input.action === "submit" &&
        input.loginId === pending.loginId &&
        input.code === "fake#code");
    return route.fulfill({ json: { json: { status: connected ? "connected" : "disconnected" } } });
  });
}

// The scripted integration state can vary by account. These setup flows skip it regardless of cache.
export function skipIntegrationSetup(page: Page) {
  return page.route("**/rpc/integrationSetup/get", (route) =>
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
}
