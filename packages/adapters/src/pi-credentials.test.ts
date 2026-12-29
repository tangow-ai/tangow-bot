import type { OAuthCredential } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import type { AgentModelOAuthUpdate } from "@tangow/adapter-kit";
import { describe, expect, it } from "vitest";
import { PiRuntimeCredentialStore } from "./pi-credentials.js";

/** A stored sign-in that records what each refresh writes back. */
function storedSignIn(initial: OAuthCredential) {
  let stored = initial;
  const writes: OAuthCredential[] = [];
  const update: AgentModelOAuthUpdate = async (refresh) => {
    const next = await refresh(stored);
    if (next) {
      stored = { ...next, type: "oauth" };
      writes.push(stored);
    }
    return stored;
  };
  return { update, writes };
}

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
    const signIn = storedSignIn(current);
    const store = new PiRuntimeCredentialStore("anthropic", current, signIn.update);
    const result = store.modify("anthropic", refresh);
    await expect(result).rejects.toThrow(/^Subscription refresh/);
    await expect(result).rejects.not.toThrow(/private-refresh-details/);
    expect(await store.read("anthropic")).toEqual(current);
    expect(signIn.writes).toEqual([]);
  });

  it("publishes a refresh to the stored sign-in without exposing it in metadata", async () => {
    const signIn = storedSignIn(credential({ access: "old-access" }));
    const store = new PiRuntimeCredentialStore(
      "openai-codex",
      credential({ access: "old-access" }),
      signIn.update,
    );

    await store.modify("openai-codex", async () => credential({ access: "new-access" }));

    expect(signIn.writes.map((write) => write.access)).toEqual(["new-access"]);
    expect(await store.read("openai-codex")).toMatchObject({ access: "new-access" });
    expect(await store.list()).toEqual([{ providerId: "openai-codex", type: "oauth" }]);
  });
});
