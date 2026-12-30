import type { PrismaClient } from "@tangow/db";
import type { McpCredential, McpGrantsConfig } from "./mcp-grants.js";
import { evaluateCredential, isIdentityAdmitted } from "./mcp-grants.js";
import type { McpAccessScope } from "./mcp-oauth-config.js";
import { accessScopesOf, compareText, mcpOAuthUrls } from "./mcp-oauth-config.js";

export interface ExternalAgent {
  id: string;
  clientName: string | null;
  spaceId: string;
  spaceName: string;
  createdAt: string;
  lastUsedAt: string | null;
  scopes: McpAccessScope[];
}

export interface ExternalAgents {
  list(userId: string): Promise<ExternalAgent[]>;
  revoke(userId: string, grantId: string): Promise<{ ok: true }>;
}

/** Grants of one person that still have a live access or refresh token. */
export function createExternalAgents(
  prisma: PrismaClient,
  config: McpGrantsConfig,
): ExternalAgents {
  const { resource } = mcpOAuthUrls(config.authUrl);
  return {
    async list(userId) {
      const now = new Date();
      const grants = await prisma.oauthConsent.findMany({
        where: { userId },
        include: {
          oauthclient: { select: { name: true, disabled: true } },
          spaceMember: { select: { space: { select: { name: true, deletingAt: true } } } },
        },
      });
      if (grants.length === 0) return [];
      const live = { userId, revoked: null, expiresAt: { gt: now } };
      const [user, accessTokens, refreshTokens] = await Promise.all([
        prisma.user.findUnique({
          where: { id: userId },
          select: { email: true, emailVerified: true },
        }),
        prisma.oauthAccessToken.findMany({ where: live }),
        prisma.oauthRefreshToken.findMany({ where: live }),
      ]);
      const identityAdmitted = await isIdentityAdmitted({ prisma, config }, user);
      const credentials: McpCredential[] = [...accessTokens, ...refreshTokens].map((row) => ({
        clientId: row.clientId,
        userId: row.userId,
        referenceId: row.referenceId,
        resources: row.resources,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        revoked: row.revoked,
        confirmation: row.confirmation,
        originalScopes: row.scopes,
        effectiveScopes: row.scopes,
      }));
      return grants
        .filter((grant) => {
          const space = grant.spaceMember.space;
          return credentials
            .filter((c) => c.clientId === grant.clientId && c.referenceId === grant.referenceId)
            .some(
              (credential) =>
                evaluateCredential(
                  credential,
                  {
                    client: grant.oauthclient,
                    eligible: space.deletingAt === null,
                    grant,
                    identityAdmitted,
                  },
                  resource,
                  now,
                ) === "ok",
            );
        })
        .map((grant) => ({
          id: grant.id,
          clientName: grant.oauthclient.name,
          spaceId: grant.referenceId,
          spaceName: grant.spaceMember.space.name,
          createdAt: grant.createdAt.toISOString(),
          lastUsedAt: grant.lastUsedAt?.toISOString() ?? null,
          scopes: accessScopesOf(grant.scopes),
        }))
        .sort(
          (a, b) =>
            (a.lastUsedAt === null ? 1 : 0) - (b.lastUsedAt === null ? 1 : 0) ||
            (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? "") ||
            compareText(a.clientName ?? "", b.clientName ?? "") ||
            compareText(a.spaceName, b.spaceName) ||
            compareText(a.id, b.id),
        );
    },
    async revoke(userId, grantId) {
      await prisma.oauthConsent.deleteMany({ where: { id: grantId, userId } });
      return { ok: true };
    },
  };
}
