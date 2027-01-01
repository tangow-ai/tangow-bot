import { isMessagingEmail } from "@tangow/core";
import type { PrismaClient } from "@tangow/db";
import type { McpAccessScope } from "./mcp-oauth-config.js";
import { accessScopesOf, digest, isUsableAccess, mcpOAuthUrls } from "./mcp-oauth-config.js";
import { resolveSignupPolicy } from "./signup-policy.js";

export type McpGrantResult =
  | {
      status: 200;
      grantId: string;
      clientName: string | null;
      userId: string;
      spaceId: string;
      email: string;
      isDeploymentOwner: boolean;
      scopes: McpAccessScope[];
    }
  | { status: 401 }
  | { status: 403 }
  | { status: 503 };

export interface McpGrants {
  readonly resourceMetadataUrl: string;
  resolveMcpGrant(token: string): Promise<McpGrantResult>;
  recordMcpUse(grantId: string): Promise<void>;
}

export interface McpGrantsConfig {
  authUrl: string;
  signupsEnabled: string | undefined;
  signupAllowlist: string | undefined;
}

/** What a token or an authorization code says about itself, before any lookup. */
export interface McpCredential {
  clientId: string;
  userId: string | null | undefined;
  referenceId: string | null | undefined;
  resources: readonly string[] | null | undefined;
  createdAt: Date | null | undefined;
  /** Absent for authorization codes, which the provider expires itself. */
  expiresAt?: Date | null;
  revoked?: Date | null;
  confirmation?: unknown;
  /** The scopes the credential was originally authorized for. */
  originalScopes: readonly string[];
  /** The scopes it carries now. */
  effectiveScopes: readonly string[];
}

export interface McpAdmissionContext {
  client: { disabled: boolean | null } | null;
  eligible: boolean;
  grant: { createdAt: Date; scopes: readonly string[]; resources: readonly string[] } | null;
  identityAdmitted: boolean;
}

/** `denied` is a stale or unusable credential, `scope` a valid one without the permission. */
export type McpAdmission = "ok" | "denied" | "scope";

const covers = (granted: readonly string[], needed: readonly string[]) =>
  needed.every((scope) => granted.includes(scope));

const isExactly = (values: readonly string[] | null | undefined, resource: string) =>
  values?.length === 1 && values[0] === resource;

/** Section 4.6 of the plan, in order, without storage access. */
export function evaluateCredential(
  credential: McpCredential,
  context: McpAdmissionContext,
  resource: string,
  now = new Date(),
): McpAdmission {
  const { userId, referenceId, createdAt } = credential;
  if (!userId || !referenceId || !createdAt) return "denied";
  if (credential.expiresAt && credential.expiresAt.getTime() <= now.getTime()) return "denied";
  if (credential.revoked) return "denied";
  if (credential.confirmation !== null && credential.confirmation !== undefined) return "denied";
  if (!context.client || context.client.disabled) return "denied";
  if (!context.eligible) return "denied";
  if (!isExactly(credential.resources, resource)) return "denied";
  const { grant } = context;
  if (!grant || !isExactly(grant.resources, resource)) return "denied";
  if (grant.createdAt.getTime() > createdAt.getTime()) return "denied";
  if (!covers(grant.scopes, credential.originalScopes)) return "denied";
  if (!covers(grant.scopes, credential.effectiveScopes)) return "denied";
  if (!context.identityAdmitted) return "denied";
  if (!isUsableAccess(credential.effectiveScopes)) return "scope";
  return "ok";
}

export interface McpAdmissionDeps {
  prisma: PrismaClient;
  config: McpGrantsConfig;
}

/** Rejects missing users and messaging identities, and unverified email under an allowlist. */
export async function isIdentityAdmitted(
  { prisma, config }: McpAdmissionDeps,
  user: { email: string; emailVerified: boolean } | null,
): Promise<boolean> {
  if (!user || isMessagingEmail(user.email)) return false;
  const policy = await resolveSignupPolicy(prisma, config);
  return user.emailVerified || policy.allowlist.length === 0;
}

/** Loads what the credential depends on and evaluates it. Storage failures throw. */
export async function admitCredential(
  deps: McpAdmissionDeps,
  credential: McpCredential,
): Promise<{ result: McpAdmission; grantId?: string; email?: string; clientName?: string | null }> {
  const { prisma, config } = deps;
  const { userId, referenceId } = credential;
  if (!userId || !referenceId) return { result: "denied" };
  const [client, membership, grant, user] = await Promise.all([
    prisma.oauthClient.findUnique({
      where: { clientId: credential.clientId },
      select: { disabled: true, name: true },
    }),
    prisma.spaceMember.findFirst({
      where: { spaceId: referenceId, userId, space: { deletingAt: null } },
      select: { id: true },
    }),
    prisma.oauthConsent.findUnique({
      where: {
        clientId_userId_referenceId: { clientId: credential.clientId, userId, referenceId },
      },
      select: { id: true, createdAt: true, scopes: true, resources: true },
    }),
    prisma.user.findUnique({ where: { id: userId }, select: { email: true, emailVerified: true } }),
  ]);
  const result = evaluateCredential(
    credential,
    {
      client,
      eligible: Boolean(membership),
      grant,
      identityAdmitted: await isIdentityAdmitted(deps, user),
    },
    mcpOAuthUrls(config.authUrl).resource,
  );
  return { result, grantId: grant?.id, email: user?.email, clientName: client?.name };
}

export function createMcpGrants(prisma: PrismaClient, config: McpGrantsConfig): McpGrants {
  const urls = mcpOAuthUrls(config.authUrl);
  return {
    resourceMetadataUrl: urls.protectedResourceMetadata,
    async resolveMcpGrant(token) {
      try {
        const row = await prisma.oauthAccessToken.findUnique({ where: { token: digest(token) } });
        if (!row) return { status: 401 };
        const { result, grantId, email, clientName } = await admitCredential(
          { prisma, config },
          {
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
          },
        );
        if (result === "denied") return { status: 401 };
        if (result === "scope") return { status: 403 };
        if (!grantId || !email || !row.userId || !row.referenceId) return { status: 401 };
        const settings = await prisma.deploymentSettings.findUnique({
          where: { id: "default" },
          select: { ownerUserId: true },
        });
        return {
          status: 200,
          grantId,
          clientName: clientName ?? null,
          userId: row.userId,
          spaceId: row.referenceId,
          email,
          isDeploymentOwner: settings?.ownerUserId === row.userId,
          scopes: accessScopesOf(row.scopes),
        };
      } catch {
        return { status: 503 };
      }
    },
    async recordMcpUse(grantId) {
      const now = new Date();
      try {
        await prisma.oauthConsent.updateMany({
          where: { id: grantId, OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: now } }] },
          data: { lastUsedAt: now },
        });
      } catch {
        // Accounting must never fail a configuration request.
      }
    },
  };
}
