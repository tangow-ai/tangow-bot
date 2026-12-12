import { getOAuthProviderState } from "@better-auth/oauth-provider";
import type { PrismaClient } from "@tangow/db";
import { APIError } from "better-auth/api";
import type { McpCredential, McpGrantsConfig } from "./mcp-grants.js";
import { admitCredential } from "./mcp-grants.js";
import { mcpOAuthUrls } from "./mcp-oauth-config.js";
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

  const currentRequestKey = async () => {
    const query = (await getOAuthProviderState())?.query;
    const key = query ? mcpRequestKey(query, resource) : null;
    if (!key) throw invalidRequest();
    return key;
  };

  return {
    shouldRedirect: (context: {
      user: { id: string };
      session: { id: string };
      isContinuation: boolean;
    }) =>
      withHttpErrors(async () => {
        const requestKey = await currentRequestKey();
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
        const spaces = await eligibleSpaces(prisma, user.id);
        if (spaces.length !== 1) return true;
        await saveChoice(prisma, session.id, requestKey, spaces[0]!.id);
        return false;
      }),

    consentReferenceId: (context: { user: { id: string }; session: { id: string } }) =>
      withHttpErrors(async () => {
        const displayed = requestState.getStore()?.displayedSpaceId;
        if (!displayed) throw conflict();
        const choice = await usableChoice(
          prisma,
          context.session.id,
          await currentRequestKey(),
          context.user.id,
        );
        if (choice?.id !== displayed) throw conflict();
        return displayed;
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
            originalScopes: (code.query.scope ?? "").split(" ").filter(Boolean),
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
