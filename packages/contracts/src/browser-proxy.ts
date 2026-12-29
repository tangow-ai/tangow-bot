import * as z from "zod";

/**
 * The one grammar for a computer's browser proxy, checked on the raw string before any URL
 * parsing: a scheme, a host (DNS name, IPv4 or bracketed IPv6), a required port and at most one
 * trailing slash. Credentials, paths, queries and every shell or flag metacharacter fail here.
 */
const BROWSER_PROXY_PATTERN =
  /^(socks5|http|https):\/\/([A-Za-z0-9.-]{1,255}|\[[0-9A-Fa-f:.]{2,45}\]):([0-9]{1,5})\/?$/i;
const BROWSER_PROXY_MAX_LENGTH = 300;

/** The normalized `scheme://host:port`, or null when the input is not a valid proxy. */
export function parseBrowserProxy(input: string): string | null {
  if (input.length > BROWSER_PROXY_MAX_LENGTH) return null;
  const match = BROWSER_PROXY_PATTERN.exec(input);
  if (!match) return null;
  const [, scheme, host, port] = match;
  const portNumber = Number(port);
  if (portNumber < 1 || portNumber > 65535) return null;
  return `${scheme?.toLowerCase()}://${host?.toLowerCase()}:${portNumber}`;
}

/** Accepts the raw string and outputs the normalized proxy. */
export const BrowserProxySchema = z.string().transform((value, ctx) => {
  const normalized = parseBrowserProxy(value);
  if (normalized === null) {
    ctx.addIssue({ code: "custom", message: "Invalid browser proxy" });
    return z.NEVER;
  }
  return normalized;
});

/** What a client sends to set the proxy: a proxy, or null or an empty string to clear it. */
export const BrowserProxySettingSchema = z.union([
  z.null(),
  z.literal("").transform(() => null),
  BrowserProxySchema,
]);
