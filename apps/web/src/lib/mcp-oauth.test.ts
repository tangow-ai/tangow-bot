import { describe, expect, it } from "vitest";
import { oauthRedirectTarget, signedOAuthQuery } from "./mcp-oauth";

const origin = "https://tangow.example.test";
const callback = "http://127.0.0.1:43111/callback?client=local";
const query = new URLSearchParams({ client_id: "c", redirect_uri: callback, sig: "s" }).toString();
const target = (url: unknown) => oauthRedirectTarget(url, query, origin)?.href ?? null;

describe("signedOAuthQuery", () => {
  it("returns the query only when the server signed it", () => {
    expect(signedOAuthQuery("?client_id=c&sig=s")).toBe("client_id=c&sig=s");
    expect(signedOAuthQuery("?client_id=c")).toBeNull();
    expect(signedOAuthQuery("")).toBeNull();
  });
});

describe("oauthRedirectTarget", () => {
  it("follows the OAuth pages of this origin and the callback with its code", () => {
    expect(target(`${origin}/oauth/consent?sig=1`)).toBe(`${origin}/oauth/consent?sig=1`);
    expect(target(`${origin}/sign-in?sig=1`)).not.toBeNull();
    const withCode = `${callback}&code=abc&state=xyz&iss=${encodeURIComponent(`${origin}/api/auth`)}`;
    expect(target(withCode)).toBe(withCode);
  });

  it("refuses other pages, other hosts, credentials and relative URLs", () => {
    expect(target(`${origin}/app`)).toBeNull();
    expect(target("https://evil.test/oauth/consent")).toBeNull();
    expect(target("/oauth/consent")).toBeNull();
    expect(target(`https://user:secret@tangow.example.test/oauth/consent`)).toBeNull();
    expect(target("http://user:secret@127.0.0.1:43111/callback?client=local&code=1")).toBeNull();
    expect(target(undefined)).toBeNull();
  });

  it("matches the callback's scheme, port, path and original query exactly", () => {
    expect(target("http://127.0.0.1:43112/callback?client=local&code=1")).toBeNull();
    expect(target("http://127.0.0.1:43111/other?client=local&code=1")).toBeNull();
    expect(target("https://127.0.0.1:43111/callback?client=local&code=1")).toBeNull();
    expect(target("http://127.0.0.1:43111/callback?code=1")).toBeNull();
    expect(target("http://127.0.0.1:43111/callback?client=other&code=1")).toBeNull();
  });

  it("supports a native app's custom scheme", () => {
    const native = "cursor://anysphere.cursor-retrieval/oauth/callback";
    const url = oauthRedirectTarget(
      `${native}?code=1&state=2`,
      new URLSearchParams({ redirect_uri: native, sig: "s" }).toString(),
      origin,
    );
    expect(url?.href).toBe(`${native}?code=1&state=2`);
  });
});
