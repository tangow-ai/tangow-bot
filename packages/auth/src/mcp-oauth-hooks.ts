import { getOAuthProviderState } from "@better-auth/oauth-provider";
import type { PrismaClient } from "@tangow/db";
import { personalSpaceId } from "@tangow/db";
import { APIError } from "better-auth/api";
import type { McpCredential, McpGrantsConfig } from "./mcp-grants.js";
import { admitCredential } from "./mcp-grants.js";
import { MCP_CONFIGURE_SCOPE, mcpOAuthUrls, scopesOf } from "./mcp-oauth-config.js";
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

/** Hooks wired into the provider by `createAuth`. */
export function createMcpOAuthHooks(prisma: PrismaClient, config: McpGrantsConfig) {
  const { resource } = mcpOAuthUrls(config.authUrl);

  const withHttpErrors = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof StorageError) {
        throw new APIError("SERVICE_UNAVAILABLE", { error: "temporarily_unavailable" });
      }
      if (error instanceof HttpError) {
        throw new APIError(error.status === 409 ? "CONFLICT" : "BAD_REQUEST", {
          error: error.code,
        });
      }
      throw error;
    }
  };

  const currentRequest = async () => {
    const query = (await getOAuthProviderState())?.query;
    const key = query ? mcpRequestKey(query, resource) : null;
    if (!query || !key) throw invalidRequest();
    return { key, scopes: scopesOf(new URLSearchParams(query).get("scope")) };
  };

  /** The space the person need not pick: their only one, or their own when nothing is configured. */
  const settledSpace = async (userId: string, scopes: readonly string[]) => {
    const spaces = await eligibleSpaces(prisma, userId);
    if (spaces.length === 1) return spaces[0];
    if (scopes.includes(MCP_CONFIGURE_SCOPE)) return undefined;
    const personal = await storage(() => personalSpaceId(prisma, userId));
    return spaces.find((space) => space.id === personal);
  };

  return {
    shouldRedirect: (context: {
      user: { id: string };
      session: { id: string };
      isContinuation: boolean;
    }) =>
      withHttpErrors(async () => {
        const { key: requestKey, scopes } = await currentRequest();
        const { user, session } = context;
        if (context.isContinuation) {
          if (!(await usableChoice(prisma, session.id, requestKey, user.id))) throw conflict();
          return false;
        }
        await storage(() =>
          prisma.mcpOAuthSelection.deleteMany({
            where: { sessionId: session.id, expiresAt: { lte: new Date() } },
          }),
        );
        const space = await settledSpace(user.id, scopes);
        if (!space) return true;
        await saveChoice(prisma, session.id, requestKey, space.id);
        return false;
      }),

    consentReferenceId: (context: { user: { id: string }; session: { id: string } }) =>
      withHttpErrors(async () => {
        const consent = requestState.getStore()?.consent;
        if (!consent) throw conflict();
        const choice = await usableChoice(
          prisma,
          context.session.id,
          consent.requestKey,
          context.user.id,
        );
        if (choice?.id !== consent.spaceId) throw conflict();
        return consent.spaceId;
      }),

    customTokenResponseFields: (info: {
      grantType: string;
      user?: { id: string } | null;
      scopes: string[];
      verificationValue?: {
        query: { client_id?: string; scope?: string };
        userId: string;
        referenceId?: string;
        resource?: string[];
      };
    }) =>
      withHttpErrors(async () => {
        const deny = () => new APIError("BAD_REQUEST", { error: "invalid_grant" });
        const source = requestState.getStore()?.source;
        let credential: McpCredential;
        if (info.grantType === "authorization_code") {
          const code = info.verificationValue;
          if (source?.grant !== "authorization_code" || !source.codeCreatedAt || !code)
            throw deny();
          if (!code.query.client_id) throw deny();
          credential = {
            clientId: code.query.client_id,
            userId: code.userId,
            referenceId: code.referenceId,
            resources: code.resource,
            createdAt: source.codeCreatedAt,
            originalScopes: scopesOf(code.query.scope),
            effectiveScopes: info.scopes,
          };
        } else if (info.grantType === "refresh_token") {
          if (source?.grant !== "refresh_token") throw deny();
          const row = await storage(() =>
            prisma.oauthRefreshToken.findUnique({ where: { token: source.digest } }),
          );
          if (!row) throw deny();
          credential = {
            clientId: row.clientId,
            userId: row.userId,
            referenceId: row.referenceId,
            resources: row.resources,
            createdAt: row.createdAt,
            expiresAt: row.expiresAt,
            revoked: row.revoked,
            confirmation: row.confirmation,
            originalScopes: row.scopes,
            effectiveScopes: info.scopes,
          };
        } else {
          throw deny();
        }
        if (!info.user || info.user.id !== credential.userId) throw deny();
        const { result } = await storage(() => admitCredential({ prisma, config }, credential));
        if (result !== "ok") throw deny();
        return {};
      }),
  };
}
