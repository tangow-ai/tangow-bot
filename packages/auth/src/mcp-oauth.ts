import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { PrismaClient } from "@tangow/db";
import type { Auth } from "./index.js";
import {
  accessScopesOf,
  digest,
  isUsableAccess,
  MCP_AUTH_METHODS,
  MCP_REFRESH_SCOPE,
  MCP_SCOPES,
  mcpOAuthUrls,
  scopesOf,
} from "./mcp-oauth-config.js";
import type { OAuthRequestState } from "./mcp-oauth-state.js";
import {
  conflict,
  eligibleSpaces,
  HttpError,
  invalidRequest,
  mcpRequestKey,
  requestState,
  StorageError,
  saveChoice,
  storage,
  usableChoice,
} from "./mcp-oauth-state.js";

// --- HTTP boundary ---

const AUTHORIZE_FIELDS = [
  "client_id",
  "redirect_uri",
  "response_type",
  "code_challenge",
  "code_challenge_method",
  "state",
  "scope",
  "prompt",
] as const;
const TOKEN_FIELDS = [
  "grant_type",
  "client_id",
  "client_secret",
  "code",
  "code_verifier",
  "redirect_uri",
  "refresh_token",
  "scope",
] as const;
const REVOKE_FIELDS = ["token", "token_type_hint", "client_id", "client_secret"] as const;
const AUTH_BASE_PATH = "/api/auth";

const OAUTH_ROUTES = new Set([
  "/oauth2/authorize",
  "/oauth2/register",
  "/oauth2/token",
  "/oauth2/revoke",
  "/oauth2/continue",
  "/oauth2/consent",
  "/mcp/authorization",
  "/mcp/authorization/space",
]);

type Fields = Record<string, unknown>;

const isRecord = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function noStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/**
 * Report only the destination, never the path or query of a callback. A custom scheme keeps its
 * host: some, such as `x-safari-https`, open a website rather than an app.
 */
function returnDestination(query: URLSearchParams) {
  const uri = new URL(query.get("redirect_uri")!);
  if (uri.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(uri.hostname))
    return { kind: "loopback" };
  if (uri.protocol === "https:") return { kind: "https", host: uri.host };
  return { kind: "scheme", scheme: uri.protocol.slice(0, -1), host: uri.host };
}

// Bound the public registration record, including optional lists and nested client metadata.
function boundedRegistration(body: Fields) {
  const name = body.client_name;
  if (
    name !== undefined &&
    (typeof name !== "string" || name.length > 80 || /[\p{Cc}\p{Cf}]/u.test(name))
  )
    return false;
  const fits = (value: unknown) => typeof value !== "string" || value.length <= 2048;
  return Object.values(body).every((value) =>
    Array.isArray(value) ? value.length <= 10 && value.every(fits) : fits(value),
  );
}

async function pruneRegistrations(prisma: PrismaClient) {
  const now = new Date();
  const expired = { expiresAt: { lte: now } };
  const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  // Both parent relations cascade. Keep a parent while any live token still references it.
  await prisma.$transaction([
    prisma.oauthAccessToken.deleteMany({ where: expired }),
    prisma.oauthRefreshToken.deleteMany({ where: { ...expired, oauthaccesstokens: { none: {} } } }),
    prisma.oauthClient.deleteMany({
      where: {
        createdAt: { lt: cutoff },
        oauthconsents: { none: {} },
        oauthaccesstokens: { none: {} },
        oauthrefreshtokens: { none: {} },
      },
    }),
  ]);
}

function hasOAuthQueryField(contentType: string, text: string): boolean {
  const type = contentType.toLowerCase();
  if (type.includes("json")) {
    try {
      const body: unknown = JSON.parse(text);
      return isRecord(body) && "oauth_query" in body;
    } catch {
      return false;
    }
  }
  if (type.includes("x-www-form-urlencoded")) {
    return new URLSearchParams(text).has("oauth_query");
  }
  return text.includes("oauth_query");
}

function requestWith(request: Request, headers: Headers, body?: string): Request {
  headers.delete("content-length");
  return new Request(request.url, { method: request.method, headers, body });
}

export function createMcpOAuthHandler(
  auth: Auth,
  prisma: PrismaClient,
  secret: string,
  enabled = true,
): (request: Request) => Promise<Response> {
  const { resource } = mcpOAuthUrls(String(auth.options.baseURL));
  const resourceOnly = (values: string[]) => values.every((value) => value === resource);

  const withoutAuthorization = (request: Request) => {
    const headers = new Headers(request.headers);
    headers.delete("authorization");
    return headers;
  };
  const withoutCookies = (request: Request) => {
    const headers = new Headers(request.headers);
    headers.delete("cookie");
    return headers;
  };

  /** A supplied Origin, even an empty one, must be trusted. Browser POSTs must supply one. */
  const requireTrustedOrigin = async (request: Request, required = true) => {
    const origin = request.headers.get("origin");
    if (origin === null && !required) return;
    const context = await auth.$context;
    if (!origin || !context.isTrustedOrigin(origin)) throw new HttpError(403, "forbidden");
  };

  const readJson = async (request: Request): Promise<Fields> => {
    let body: unknown;
    try {
      body = JSON.parse(await request.clone().text());
    } catch {
      throw invalidRequest();
    }
    if (!isRecord(body)) throw invalidRequest();
    return body;
  };

  const requireSession = async (request: Request) => {
    const session = await auth.api.getSession({ headers: withoutAuthorization(request) });
    if (!session) throw new HttpError(401, "unauthorized");
    return session;
  };

  const verifyQuery = async (query: unknown): Promise<URLSearchParams> => {
    if (typeof query !== "string" || !(await verifyOAuthQueryParams(query, secret))) {
      throw new HttpError(400, "invalid_signature");
    }
    return new URLSearchParams(query);
  };

  const requireEnabledClient = async (query: URLSearchParams) => {
    const clientId = query.get("client_id");
    const client = clientId
      ? await storage(() =>
          prisma.oauthClient.findUnique({
            where: { clientId },
            select: { disabled: true, name: true },
          }),
        )
      : null;
    if (!client || client.disabled) throw conflict();
    return client;
  };

  /** Earlier steps carry no marker, the consent step carries the current session's. */
  const requireMarker = (query: URLSearchParams, sessionId: string | null) => {
    if (query.get("ba_pl") !== sessionId) throw conflict();
  };

  const requestKeyOf = (query: URLSearchParams) => {
    const key = mcpRequestKey(query, resource);
    if (!key) throw conflict();
    return key;
  };

  const callProvider = async (request: Request) => noStore(await auth.handler(request));

  const authorize = async (request: Request, url: URL) => {
    const params = url.searchParams;
    const forwarded = new URLSearchParams();
    for (const field of AUTHORIZE_FIELDS) {
      const values = params.getAll(field);
      if (values.length > 1) throw invalidRequest();
      if (values[0] !== undefined) forwarded.set(field, values[0]);
    }
    const resources = params.getAll("resource");
    if (resources.length > 1 || !resourceOnly(resources))
      throw new HttpError(400, "invalid_target");
    forwarded.set("resource", resource);
    const scopes = scopesOf(forwarded.get("scope") ?? MCP_SCOPES.join(" "));
    if (
      !isUsableAccess(scopes) ||
      scopes.some((scope) => !(MCP_SCOPES as readonly string[]).includes(scope))
    ) {
      throw new HttpError(400, "invalid_scope");
    }
    forwarded.set("scope", scopes.join(" "));
    const prompt = forwarded.get("prompt") ?? "consent";
    if (prompt !== "consent") throw invalidRequest();
    forwarded.set("prompt", prompt);
    url.search = forwarded.toString();
    return callProvider(new Request(url, { headers: withoutAuthorization(request) }));
  };

  const register = async (request: Request) => {
    const body = await readJson(request);
    if ("oauth_query" in body) throw invalidRequest();
    const method = body.token_endpoint_auth_method;
    const metadata = JSON.stringify(body);
    if (Buffer.byteLength(metadata) > 32 * 1024 || !boundedRegistration(body))
      throw new HttpError(400, "invalid_client_metadata");
    if (
      method !== undefined &&
      !(typeof method === "string" && (MCP_AUTH_METHODS as readonly string[]).includes(method))
    ) {
      throw new HttpError(400, "invalid_client_metadata");
    }
    const headers = withoutCookies(request);
    headers.delete("authorization");
    const response = await callProvider(requestWith(request, headers, metadata));
    if (response.ok) {
      // A cleanup failure must not make a client repeat a successful registration.
      await pruneRegistrations(prisma).catch(() =>
        console.warn("OAuth registration cleanup failed"),
      );
    }
    return response;
  };

  const formEndpoint = async (request: Request, fields: readonly string[], source: boolean) => {
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("x-www-form-urlencoded")) throw invalidRequest();
    const received = new URLSearchParams(await request.clone().text());
    if (received.has("oauth_query")) throw invalidRequest();
    const forwarded = new URLSearchParams();
    for (const field of fields) {
      const value = received.get(field);
      if (value !== null) forwarded.set(field, value);
    }
    const resources = received.getAll("resource");
    if (!resourceOnly(resources)) throw new HttpError(400, "invalid_target");
    if (resources.length > 0) forwarded.set("resource", resource);
    const state: OAuthRequestState = {};
    if (source) {
      const grant = forwarded.get("grant_type");
      // A narrower refresh would rotate into a token that cannot rotate again.
      const narrowed = forwarded.get("scope");
      if (
        grant === "refresh_token" &&
        narrowed !== null &&
        !narrowed.split(/\s+/).includes(MCP_REFRESH_SCOPE)
      ) {
        throw new HttpError(400, "invalid_scope");
      }
      const code = forwarded.get("code");
      const refreshToken = forwarded.get("refresh_token");
      if (grant === "authorization_code") {
        const row = code
          ? await storage(() =>
              prisma.verification.findFirst({
                where: { identifier: digest(code) },
                orderBy: { createdAt: "desc" },
                select: { createdAt: true },
              }),
            )
          : null;
        state.source = { grant, codeCreatedAt: row?.createdAt ?? null };
      } else if (grant === "refresh_token" && refreshToken) {
        state.source = { grant, digest: digest(refreshToken) };
      }
    }
    const headers = withoutCookies(request);
    return requestState.run(state, () =>
      callProvider(requestWith(request, headers, forwarded.toString())),
    );
  };

  const signInWithQuery = async (request: Request, body: Fields) => {
    await requireTrustedOrigin(request);
    const { email, password, oauth_query: oauthQuery } = body;
    if (typeof email !== "string" || typeof password !== "string") throw invalidRequest();
    const query = await verifyQuery(oauthQuery);
    requireMarker(query, null);
    await requireEnabledClient(query);
    return callProvider(
      requestWith(
        request,
        withoutAuthorization(request),
        JSON.stringify({ email, password, oauth_query: oauthQuery }),
      ),
    );
  };

  const saveSpace = async (request: Request) => {
    await requireTrustedOrigin(request);
    const session = await requireSession(request);
    const { spaceId, oauth_query: oauthQuery } = await readJson(request);
    if (typeof spaceId !== "string") throw invalidRequest();
    const query = await verifyQuery(oauthQuery);
    requireMarker(query, null);
    await requireEnabledClient(query);
    const spaces = await eligibleSpaces(prisma, session.user.id);
    if (!spaces.some((space) => space.id === spaceId)) throw conflict();
    await saveChoice(prisma, session.session.id, requestKeyOf(query), spaceId);
    return jsonResponse(200, { ok: true });
  };

  const continueAuthorization = async (request: Request) => {
    await requireTrustedOrigin(request);
    await requireSession(request);
    const body = await readJson(request);
    if (body.postLogin !== true) throw invalidRequest();
    const query = await verifyQuery(body.oauth_query);
    requireMarker(query, null);
    await requireEnabledClient(query);
    return callProvider(
      requestWith(
        request,
        withoutAuthorization(request),
        JSON.stringify({ postLogin: true, oauth_query: body.oauth_query }),
      ),
    );
  };

  /** What the person kept of the signed request. Without its refresh scope the app would drop off. */
  const grantedScope = (query: URLSearchParams, chosen: unknown): string => {
    const requested = scopesOf(query.get("scope"));
    if (
      !Array.isArray(chosen) ||
      !chosen.every((scope) => accessScopesOf(requested).includes(scope)) ||
      !isUsableAccess(chosen)
    ) {
      throw invalidRequest();
    }
    return requested
      .filter((scope) => scope === MCP_REFRESH_SCOPE || chosen.includes(scope))
      .join(" ");
  };

  const consent = async (request: Request) => {
    await requireTrustedOrigin(request);
    const session = await requireSession(request);
    const { accept, spaceId, scopes, oauth_query: oauthQuery } = await readJson(request);
    if (typeof accept !== "boolean" || typeof spaceId !== "string") throw invalidRequest();
    const query = await verifyQuery(oauthQuery);
    const scope = accept ? grantedScope(query, scopes) : undefined;
    requireMarker(query, session.session.id);
    await requireEnabledClient(query);
    const requestKey = requestKeyOf(query);
    const choice = await usableChoice(prisma, session.session.id, requestKey, session.user.id);
    if (choice?.id !== spaceId) throw conflict();
    return requestState.run({ consent: { spaceId, requestKey } }, () =>
      callProvider(
        requestWith(
          request,
          withoutAuthorization(request),
          JSON.stringify({ accept, scope, oauth_query: oauthQuery }),
        ),
      ),
    );
  };

  const authorizationStep = async (request: Request, url: URL) => {
    const session = await requireSession(request);
    const step = url.searchParams.get("step");
    const query = await verifyQuery(url.searchParams.get("oauth_query"));
    if (step !== "space" && step !== "consent") throw invalidRequest();
    requireMarker(query, step === "consent" ? session.session.id : null);
    const client = await requireEnabledClient(query);
    const requestKey = requestKeyOf(query);
    const choice = await usableChoice(prisma, session.session.id, requestKey, session.user.id);
    if (step === "space") {
      return jsonResponse(200, {
        spaces: await eligibleSpaces(prisma, session.user.id),
        selectedSpaceId: choice?.id ?? null,
      });
    }
    if (!choice) throw conflict();
    return jsonResponse(200, {
      clientName: client.name ?? null,
      destination: returnDestination(query),
      space: choice,
      scopes: accessScopesOf(scopesOf(query.get("scope"))),
    });
  };

  const route = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const path = url.pathname.startsWith(AUTH_BASE_PATH)
      ? url.pathname.slice(AUTH_BASE_PATH.length)
      : url.pathname;
    if (OAUTH_ROUTES.has(path)) {
      if (!enabled) throw new HttpError(404, "not_found");
      await requireTrustedOrigin(request, false);
    }
    if (request.method === "GET") {
      if (path === "/oauth2/authorize") return authorize(request, url);
      if (path === "/mcp/authorization") return authorizationStep(request, url);
      return auth.handler(request);
    }
    if (request.method !== "POST") return auth.handler(request);
    switch (path) {
      case "/oauth2/register":
        return register(request);
      case "/oauth2/token":
        return formEndpoint(request, TOKEN_FIELDS, true);
      case "/oauth2/revoke":
        return formEndpoint(request, REVOKE_FIELDS, false);
      case "/oauth2/continue":
        return continueAuthorization(request);
      case "/oauth2/consent":
        return consent(request);
      case "/mcp/authorization/space":
        return saveSpace(request);
      default:
    }
    const contentType = request.headers.get("content-type") ?? "";
    const text = await request.clone().text();
    if (!hasOAuthQueryField(contentType, text)) return auth.handler(request);
    if (!enabled) throw new HttpError(404, "not_found");
    if (path === "/sign-in/email") return signInWithQuery(request, await readJson(request));
    throw invalidRequest();
  };

  return async (request) => {
    try {
      return await route(request);
    } catch (error) {
      if (error instanceof HttpError) return jsonResponse(error.status, { error: error.code });
      if (error instanceof StorageError) {
        return jsonResponse(503, { error: "temporarily_unavailable" });
      }
      return jsonResponse(500, { error: "server_error" });
    }
  };
}
