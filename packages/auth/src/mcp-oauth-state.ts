import { AsyncLocalStorage } from "node:async_hooks";
import type { PrismaClient } from "@tangow/db";
import { compareText, digest, MCP_CODE_EXPIRES_IN, scopesOf } from "./mcp-oauth-config.js";

/** What the hooks may learn about the request being served, and nothing else. */
export interface OAuthRequestState {
  /** The answered request. The provider narrows its scopes first, which would change the key. */
  consent?: { spaceId: string; requestKey: string };
  source?:
    | { grant: "authorization_code"; codeCreatedAt: Date | null }
    | { grant: "refresh_token"; digest: string };
}

export const requestState = new AsyncLocalStorage<OAuthRequestState>();

export class StorageError extends Error {}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export async function storage<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (cause) {
    throw new StorageError("storage failure", { cause });
  }
}

export const conflict = () => new HttpError(409, "invalid_request");
export const invalidRequest = () => new HttpError(400, "invalid_request");

/** Identifies one authorization request across the picker, the consent step and the hooks. */
export function mcpRequestKey(query: string | URLSearchParams, resource: string): string | null {
  const params = typeof query === "string" ? new URLSearchParams(query) : query;
  const clientId = params.get("client_id");
  const redirectUri = params.get("redirect_uri");
  const codeChallenge = params.get("code_challenge");
  if (!clientId || !redirectUri || !codeChallenge) return null;
  const scopes = scopesOf(params.get("scope")).sort();
  return digest(
    JSON.stringify([
      clientId,
      redirectUri,
      codeChallenge,
      params.get("state") ?? null,
      scopes,
      resource,
    ]),
  );
}

export interface McpSpace {
  id: string;
  name: string;
}

export async function eligibleSpaces(prisma: PrismaClient, userId: string): Promise<McpSpace[]> {
  const rows = await storage(() =>
    prisma.spaceMember.findMany({
      where: { userId, space: { deletingAt: null } },
      select: { space: { select: { id: true, name: true } } },
    }),
  );
  return rows
    .map((row) => row.space)
    .sort((a, b) => compareText(a.name, b.name) || compareText(a.id, b.id));
}

/** The space chosen for this request: unexpired and still eligible. */
export async function usableChoice(
  prisma: PrismaClient,
  sessionId: string,
  requestKey: string,
  userId: string,
): Promise<McpSpace | null> {
  const row = await storage(() =>
    prisma.mcpOAuthSelection.findUnique({
      where: { sessionId_requestKey: { sessionId, requestKey } },
    }),
  );
  if (!row || row.expiresAt.getTime() <= Date.now()) return null;
  const member = await storage(() =>
    prisma.spaceMember.findFirst({
      where: { spaceId: row.spaceId, userId, space: { deletingAt: null } },
      select: { space: { select: { id: true, name: true } } },
    }),
  );
  return member?.space ?? null;
}

export async function saveChoice(
  prisma: PrismaClient,
  sessionId: string,
  requestKey: string,
  spaceId: string,
) {
  const expiresAt = new Date(Date.now() + MCP_CODE_EXPIRES_IN * 1000);
  await storage(() =>
    prisma.mcpOAuthSelection.upsert({
      where: { sessionId_requestKey: { sessionId, requestKey } },
      create: { sessionId, requestKey, spaceId, expiresAt },
      update: { spaceId, expiresAt },
    }),
  );
}
