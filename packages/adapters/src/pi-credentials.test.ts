import type { OAuthCredential } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { describe, expect, it, vi } from "vitest";
import { PiRuntimeCredentialStore } from "./pi-credentials.js";

function credential(overrides: Partial<OAuthCredential> = {}): OAuthCredential {
  return {
    type: "oauth",
    access: "access-token",
    refresh: "refresh-token",
    expires: Date.now() + 60 * 60_000,
    ...overrides,
  };
}

describe("PiRuntimeCredentialStore", () => {
  it("does not configure openai-codex without a stored OAuth credential", async () => {
    expect(await builtinModels().getAuth("openai-codex")).toBeUndefined();
  });

  it("bridges an encrypted OAuth credential into the OAuth-only Codex provider", async () => {
    const store = new PiRuntimeCredentialStore("openai-codex", credential());
    const models = builtinModels({ credentials: store });

    const auth = await models.getAuth("openai-codex");

    expect(auth?.auth.apiKey).toBe("access-token");
    expect(await store.list()).toEqual([{ providerId: "openai-codex", type: "oauth" }]);
  });

  it.each([
    ["malformed", async () => credential({ expires: Number.NaN })],
    ["expired", async () => credential({ expires: Date.now() - 1 })],
    [
      "failed",
      async (): Promise<OAuthCredential> => {
        throw new Error("token endpoint said private-refresh-details");
      },
    ],
  ])("keeps the previous credential when a runtime refresh is %s", async (_case, refresh) => {
    const current = credential();
    const persist = vi.fn();
    const store = new PiRuntimeCredentialStore("anthropic", current, persist);
    const result = store.modify("anthropic", refresh);
    await expect(result).rejects.toThrow(/^Subscription refresh/);
    await expect(result).rejects.not.toThrow(/private-refresh-details/);
    expect(await store.read("anthropic")).toEqual(current);
    expect(persist).not.toHaveBeenCalled();
  });

  it("serializes refresh publication without exposing credential values in metadata", async () => {
    let persisted: OAuthCredential | undefined;
    const store = new PiRuntimeCredentialStore(
      "openai-codex",
      credential({ access: "old-access" }),
      async (next) => {
        persisted = next;
      },
    );

    await store.modify("openai-codex", async () => credential({ access: "new-access" }));

    expect(persisted?.access).toBe("new-access");
    expect(await store.list()).toEqual([{ providerId: "openai-codex", type: "oauth" }]);
  });
});
