import { describe, expect, it } from "vitest";
import { BrowserProxySchema, parseBrowserProxy } from "./browser-proxy.js";

describe("parseBrowserProxy", () => {
  it.each([
    ["socks5://proxy.example.com:1080", "socks5://proxy.example.com:1080"],
    ["http://10.0.0.5:3128", "http://10.0.0.5:3128"],
    ["HTTPS://Proxy.Example.com:443/", "https://proxy.example.com:443"],
    ["socks5://[2001:db8::1]:1080", "socks5://[2001:db8::1]:1080"],
  ])("accepts %s", (input, normalized) => {
    expect(parseBrowserProxy(input)).toBe(normalized);
  });

  it.each([
    "socks5://u:p@h:1",
    "ftp://h:21",
    "h:1080",
    "socks5://h",
    "http://h:0",
    "http://h:99999",
    "http://h:80/path",
    "http://h:80?x",
    "socks5://h:1 --flag",
    "socks5://h:1\n",
    "socks5://h:1\nsocks5://g:2",
    "socks5://$(id):1",
    "socks5://`id`:1",
    "socks5://h:1;direct://",
    `socks5://${"a".repeat(300)}:1`,
  ])("rejects %j", (input) => {
    expect(parseBrowserProxy(input)).toBeNull();
    expect(BrowserProxySchema.safeParse(input).success).toBe(false);
  });
});
