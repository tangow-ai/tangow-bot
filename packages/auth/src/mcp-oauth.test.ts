import { describe, expect, it } from "vitest";
import { isBlockedAuthPath } from "./index.js";
import { mcpOAuthUrls } from "./mcp-oauth-config.js";
import { mcpRequestKey } from "./mcp-oauth-state.js";

describe("OAuth endpoints exposed through the auth route", () => {
  it.each([
    "/oauth2/authorize",
    "/oauth2/register",
    "/oauth2/token",
    "/oauth2/revoke",
    "/oauth2/consent",
    "/oauth2/continue",
    "/mcp/authorization",
    "/mcp/authorization/space",
    "/sign-in/email",
    "/get-session",
  ])("serves %s", (path) => {
    expect(isBlockedAuthPath(path)).toBe(false);
  });

  it.each([
    "/oauth2/introspect",
    "/oauth2/userinfo",
    "/oauth2/clients",
    "/oauth2/create-client",
    "/oauth2/get-consents",
    "/oauth2/authorize/",
    "/OAuth2/introspect",
    "//oauth2/introspect",
    "/mcp/other",
    "/organization/list-members",
  ])("blocks %s", (path) => {
    expect(isBlockedAuthPath(path)).toBe(true);
  });
});

describe("MCP discovery", () => {
  it("derives every URL from the configured origin alone", () => {
    expect(mcpOAuthUrls("https://tangow.example.test/ignored/path?x=1")).toEqual({
      origin: "https://tangow.example.test",
      issuer: "https://tangow.example.test/api/auth",
      resource: "https://tangow.example.test/mcp",
      protectedResourceMetadata:
        "https://tangow.example.test/.well-known/oauth-protected-resource/mcp",
    });
  });
});

describe("mcpRequestKey", () => {
  const resource = "http://127.0.0.1:5173/mcp";
  const base = {
    client_id: "client-1",
    redirect_uri: "http://127.0.0.1:43111/callback",
    code_challenge: "challenge",
    state: "s",
  };
  const key = (extra: Record<string, string>) =>
    mcpRequestKey(new URLSearchParams({ ...base, ...extra }), resource);

  it("ignores scope order, duplicates, signing fields and prompt", () => {
    const plain = key({ scope: "tangow:configure offline_access" });
    expect(key({ scope: "offline_access tangow:configure tangow:configure" })).toBe(plain);
    expect(
      key({ scope: "offline_access tangow:configure", sig: "x", exp: "1", prompt: "consent" }),
    ).toBe(plain);
  });

  it("tells requests apart by client, callback port, challenge, state and scope", () => {
    const plain = key({ scope: "tangow:configure" });
    const others: Record<string, string>[] = [
      { client_id: "client-2" },
      { redirect_uri: "http://127.0.0.1:43112/callback" },
      { code_challenge: "other" },
      { state: "t" },
      { scope: "offline_access" },
    ];
    for (const other of others) {
      expect(key({ scope: "tangow:configure", ...other })).not.toBe(plain);
    }
    expect(mcpRequestKey(new URLSearchParams({ client_id: "c" }), resource)).toBeNull();
  });
});
