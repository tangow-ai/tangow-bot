/** The signed authorization query the server put on this page's URL, without the `?`. */
export function signedOAuthQuery(search = window.location.search): string | null {
  const query = search.startsWith("?") ? search.slice(1) : search;
  return new URLSearchParams(query).has("sig") ? query : null;
}

const OWN_PAGES = new Set(["/sign-in", "/oauth/space", "/oauth/consent", "/oauth/error"]);

/**
 * Where a successful OAuth response may send the browser: one of this app's own OAuth pages,
 * or the client's callback with its original query intact. The page never navigates from its
 * own query, only from a URL the server returned after verifying it.
 */
export function oauthRedirectTarget(
  url: unknown,
  query: string,
  origin = window.location.origin,
): URL | null {
  if (typeof url !== "string") return null;
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return null;
  }
  if (target.username || target.password) return null;
  if (target.origin === origin && OWN_PAGES.has(target.pathname)) return target;
  let callback: URL;
  try {
    callback = new URL(new URLSearchParams(query).get("redirect_uri") ?? "");
  } catch {
    return null;
  }
  if (callback.username || callback.password) return null;
  const sameCallback =
    target.protocol === callback.protocol &&
    target.host === callback.host &&
    target.pathname === callback.pathname;
  const keepsQuery = [...callback.searchParams].every(([key, value]) =>
    target.searchParams.getAll(key).includes(value),
  );
  return sameCallback && keepsQuery ? target : null;
}

/** A failed request: `retry` for a network error, 429 or 5xx, `terminal` for anything else. */
export type OAuthOutcome<T> = { kind: "ok"; data: T } | { kind: "retry" } | { kind: "terminal" };

export async function oauthRequest<T>(
  path: string,
  body?: Record<string, unknown>,
): Promise<OAuthOutcome<T>> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: body ? "POST" : "GET",
      headers: {
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      credentials: "same-origin",
    });
  } catch {
    return { kind: "retry" };
  }
  if (response.status === 429 || response.status >= 500) return { kind: "retry" };
  if (!response.ok) return { kind: "terminal" };
  try {
    return { kind: "ok", data: (await response.json()) as T };
  } catch {
    return { kind: "terminal" };
  }
}

export function authorizationStepPath(step: "space" | "consent", query: string): string {
  return `/api/auth/mcp/authorization?${new URLSearchParams({ step, oauth_query: query })}`;
}

/** Follows a JSON `{ redirect, url }` answer. False when the target is not one the page may open. */
export function followOAuthRedirect(data: unknown, query: string): boolean {
  const url = (data as { url?: unknown } | null)?.url;
  const target = oauthRedirectTarget(url, query);
  if (!target) return false;
  window.location.assign(target.href);
  return true;
}
