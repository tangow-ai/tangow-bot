import { describe, expect, it } from "vitest";
import { isBlockedAuthPath } from "./index.js";
import { mcpOAuthUrls } from "./mcp-oauth-config.js";
import { mcpRequestKey } from "./mcp-oauth-state.js";

describe("OAuth endpoints exposed through the auth route", () => {
  it.each([
    ["GET", "/oauth2/authorize"],
    ["POST", "/oauth2/register"],
    ["POST", "/oauth2/token"],
    ["POST", "/oauth2/revoke"],
    ["POST", "/oauth2/consent"],
    ["POST", "/oauth2/continue"],
    ["GET", "/mcp/authorization"],
    ["POST", "/mcp/authorization/space"],
    ["POST", "/sign-in/email"],
    ["GET", "/get-session"],
  ])("serves %s %s", (method, path) => {
    expect(isBlockedAuthPath(path, method)).toBe(false);
  });

  it.each([
    ["POST", "/oauth2/authorize"],
    ["GET", "/oauth2/token"],
    ["GET", "/oauth2/consent"],
    ["GET", "/mcp/authorization/space"],
    ["POST", "/oauth2/introspect"],
    ["GET", "/oauth2/introspect"],
    ["GET", "/oauth2/userinfo"],
    ["GET", "/oauth2/clients"],
    ["POST", "/oauth2/create-client"],
    ["GET", "/oauth2/get-consents"],
    ["GET", "/oauth2/authorize/"],
    ["GET", "/OAuth2/introspect"],
    ["GET", "//oauth2/introspect"],
    ["GET", "/mcp/other"],
    ["GET", "/organization/list-members"],
  ])("blocks %s %s", (method, path) => {
    expect(isBlockedAuthPath(path, method)).toBe(true);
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
