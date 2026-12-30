import { oauthProvider } from "@better-auth/oauth-provider";
import type { TransactionalEmail, TransactionalEmailProvider } from "@tangow/adapter-kit";
import type { AuthErrorCode } from "@tangow/core";
import { decodeAttachmentBase64, emailAllowed, isMessagingEmail } from "@tangow/core";
import type { PrismaClient } from "@tangow/db";
import { bootstrapUserSpace, hasLiveOwnerInvitation } from "@tangow/db";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { bearer, organization } from "better-auth/plugins";
import {
  MCP_ACCESS_TOKEN_EXPIRES_IN,
  MCP_CODE_EXPIRES_IN,
  MCP_GRANT_TYPES,
  MCP_REFRESH_REUSE_INTERVAL,
  MCP_REFRESH_TOKEN_EXPIRES_IN,
  MCP_SCOPES,
  mcpOAuthUrls,
} from "./mcp-oauth-config.js";
import { createMcpOAuthHooks } from "./mcp-oauth-hooks.js";
import { resolveSignupPolicy } from "./signup-policy.js";

export * from "./mcp-external-agents.js";
export * from "./mcp-grants.js";
export * from "./mcp-oauth.js";
export * from "./mcp-oauth-config.js";
export { resolveSignupPolicy } from "./signup-policy.js";

export interface AuthEnv {
  secret: string;
  baseURL: string;
  webOrigin: string;
  signupsEnabled: string | undefined;
  signupAllowlist: string | undefined;
  extraOrigins?: string[];
  email?: TransactionalEmailProvider;
  onEmailError?: (error: unknown) => void;
  /** Runs before the user is deleted with the organizations only they belong to, and their spaces. */
  beforeDeleteUser?: (
    userId: string,
    removed: { personalOrganizationIds: string[] },
  ) => Promise<void>;
}

// `user.image` is a self-service field on a public endpoint and it rides in every
// get-session response, so only small self-contained raster data URLs are allowed.
// The allowlist rejects `data:image/svg+xml` (scriptable) and http(s) URLs, which
// would make a self-hosted deployment fetch third-party images and leak the
// viewer's IP on every render.
const PROFILE_IMAGE_PREFIXES = [
  "data:image/png;base64,",
  "data:image/jpeg;base64,",
  "data:image/webp;base64,",
];
const PROFILE_IMAGE_MAX_LENGTH = 32 * 1024;

export function assertProfileImage(image: unknown): void {
  if (image === null || image === undefined || image === "") return;
  if (typeof image !== "string" || image.length > PROFILE_IMAGE_MAX_LENGTH) {
    throw new APIError("BAD_REQUEST", { message: "Profile photo must be under 32 KB" });
  }
  const prefix = PROFILE_IMAGE_PREFIXES.find((candidate) => image.startsWith(candidate));
  if (!prefix) {
    throw new APIError("BAD_REQUEST", {
      message: "Profile photo must be a PNG, JPEG, or WebP data URL",
    });
  }
  try {
    decodeAttachmentBase64(image.slice(prefix.length));
  } catch {
    throw new APIError("BAD_REQUEST", { message: "Profile photo is not valid base64" });
  }
}

function signupRefusal(code: AuthErrorCode, message: string) {
  return new APIError("BAD_REQUEST", { code, message });
}

export function createAuth(prisma: PrismaClient, env: AuthEnv) {
  const urls = mcpOAuthUrls(env.baseURL);
  const hooks = createMcpOAuthHooks(prisma, {
    authUrl: env.baseURL,
    signupsEnabled: env.signupsEnabled,
    signupAllowlist: env.signupAllowlist,
  });
  // Every token depends on its grant, so this cuts all external agents of the person at once.
  const disconnectAgents = async (userId: string) => {
    await prisma.oauthConsent.deleteMany({ where: { userId } });
  };
  return betterAuth({
    appName: "Tangow",
    secret: env.secret,
    baseURL: env.baseURL,
    onAPIError: { errorURL: `${urls.origin}/oauth/error` },
    trustedOrigins: buildTrustedOrigins(env),
    database: prismaAdapter(prisma, { provider: "postgresql" }),
    emailAndPassword: {
      enabled: true,
      // Signup policy is mutable deployment state, so the request hook below
      // enforces it instead of freezing an environment value at process start.
      disableSignUp: false,
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: ({ user }) => disconnectAgents(user.id),
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: env.email
        ? async ({ user, url }) => {
            // Keep the response timing generic. Production providers track and retry the promise,
            // while the composition root drains accepted delivery during graceful shutdown.
            void env.email
              ?.send(passwordResetEmail(user, url))
              .catch((error) => env.onEmailError?.(error));
          }
        : undefined,
    },
    emailVerification: {
      sendOnSignIn: true,
      autoSignInAfterVerification: false,
      sendVerificationEmail: env.email
        ? async ({ user, url }) => {
            const verificationUrl = new URL(url);
            verificationUrl.searchParams.set(
              "callbackURL",
              new URL("/sign-in", env.webOrigin).href,
            );
            await env.email!.send(verificationEmail(user.email, verificationUrl.href));
          }
        : undefined,
    },
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => {
          const memberships = await prisma.member.findMany({
            where: { userId: user.id },
            select: {
              organizationId: true,
              organization: { select: { members: { select: { userId: true, role: true } } } },
            },
          });
          // People invited to a Space join its organization as plain members,
          // so an organization is personal when this user is its only owner.
          const personalOrganizationIds = memberships
            .filter(({ organization }) =>
              organization.members.every(
                (member) => member.userId === user.id || member.role !== "owner",
              ),
            )
            .map(({ organizationId }) => organizationId);
          await env.beforeDeleteUser?.(user.id, { personalOrganizationIds });

          await prisma.$transaction([
            prisma.deploymentSettings.updateMany({
              where: { ownerUserId: user.id },
              data: { ownerUserId: null },
            }),
            // Messaging identities are deliberately FK-free, so clear them
            // here or the unique address would point at a deleted bot forever.
            prisma.messagingIdentity.deleteMany({
              where: { userId: user.id },
            }),
            prisma.organization.deleteMany({
              where: { id: { in: personalOrganizationIds } },
            }),
          ]);
        },
      },
    },
    plugins: [
      bearer(),
      organization({
        allowUserToCreateOrganization: false,
        creatorRole: "owner",
      }),
      oauthProvider({
        scopes: [...MCP_SCOPES],
        grantTypes: [...MCP_GRANT_TYPES],
        codeExpiresIn: MCP_CODE_EXPIRES_IN,
        // Prisma cannot store the provider's default null list, so the row names the scopes it allows.
        resources: [{ identifier: urls.resource, allowedScopes: [...MCP_SCOPES] }],
        enforcePerClientResources: false,
        accessTokenExpiresIn: MCP_ACCESS_TOKEN_EXPIRES_IN,
        refreshTokenExpiresIn: MCP_REFRESH_TOKEN_EXPIRES_IN,
        refreshTokenReuseInterval: MCP_REFRESH_REUSE_INTERVAL,
        disableJwtPlugin: true,
        storeTokens: "hashed",
        storeClientSecret: "encrypted",
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationRequirePKCE: true,
        clientRegistrationDefaultApplicationType: "infer",
        loginPage: `${urls.origin}/sign-in`,
        consentPage: `${urls.origin}/oauth/consent`,
        postLogin: {
          page: `${urls.origin}/oauth/space`,
          shouldRedirect: hooks.shouldRedirect,
          consentReferenceId: hooks.consentReferenceId,
        },
        customTokenResponseFields: hooks.customTokenResponseFields,
      }),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        for (const value of [ctx.body?.email, ctx.body?.newEmail]) {
          if (typeof value === "string" && isMessagingEmail(value)) {
            throw new APIError("BAD_REQUEST", { message: "Email is not available" });
          }
        }
        let policy =
          ctx.path === "/sign-up/email" || ctx.path === "/sign-in/email"
            ? await resolveSignupPolicy(prisma, env)
            : undefined;
        // The deployment owner's invite link admits its invited email past the allowlist. Without
        // email delivery it also stands in for mailbox proof, since nothing else can provide it.
        let invited = false;
        if (ctx.path === "/sign-up/email") {
          if (!policy?.enabled) {
            throw signupRefusal("REGISTRATION_CLOSED", "Registration is closed");
          }
          invited = policy.allowlist.length > 0 && (await signupHoldsInvite(prisma, ctx.body));
          if (!invited && !emailAllowed(String(ctx.body?.email ?? ""), policy.allowlist)) {
            throw signupRefusal("EMAIL_NOT_ALLOWED", "Email is not allowed to register");
          }
          if (!invited && policy.allowlist.length > 0 && !env.email) {
            throw signupRefusal("EMAIL_DELIVERY_REQUIRED", "Registration requires email delivery");
          }
        }
        // Return a request-local override; mutating the shared auth options
        // would leak a concurrent request's policy into another signup.
        return {
          context: {
            context: {
              ...(policy
                ? {
                    options: {
                      emailAndPassword: {
                        requireEmailVerification:
                          policy.allowlist.length > 0 && !(invited && !env.email),
                      },
                    },
                  }
                : {}),
              internalAdapter: {
                ...ctx.context.internalAdapter,
                // Authorize at lookup: bearer conversion happens after before
                // hooks, and auth mutations also read sessions through here.
                findSession: async (token: string) => {
                  const session = await ctx.context.internalAdapter.findSession(token);
                  if (!session || isMessagingEmail(session.user.email)) return null;
                  if (session.user.emailVerified) return session;
                  policy ??= await resolveSignupPolicy(prisma, env);
                  return policy.allowlist.length === 0 ? session : null;
                },
              },
            },
          },
        };
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/change-password") return;
        // The new token is only returned when the change succeeded and signed out other devices.
        const changed = ctx.context.returned as { token?: string | null; user?: { id: string } };
        if (changed?.token && changed.user) await disconnectAgents(changed.user.id);
      }),
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session, ctx) => {
            // The auth adapter can still be inside the signup transaction.
            const user = await ctx?.context.internalAdapter.findUserById(session.userId);
            const policy = await resolveSignupPolicy(prisma, env);
            if (
              !user ||
              isMessagingEmail(user.email) ||
              (!user.emailVerified && policy.allowlist.length > 0)
            ) {
              throw new APIError("FORBIDDEN", { message: "Email verification required" });
            }
            // Unverified signup must not provision resources or claim the
            // deployment owner. Bootstrap only at the first admitted session.
            const membership = await prisma.spaceMember.findFirst({ where: { userId: user.id } });
            if (!membership) {
              const admitted =
                emailAllowed(user.email, policy.allowlist) ||
                (await hasLiveOwnerInvitation(prisma, { email: user.email }));
              if (!policy.enabled || !admitted) {
                throw new APIError("FORBIDDEN", { message: "Registration is closed" });
              }
              await bootstrapUserSpace(prisma, user, env);
            }
          },
        },
      },
      user: {
        create: {
          before: async (user, ctx) => {
            if (isMessagingEmail(user.email)) {
              throw new APIError("BAD_REQUEST", { message: "Email is not available" });
            }
            assertProfileImage(user.image);
            // The request hook cannot hand state down here, so check the link again. Without
            // email delivery the inviter's link is the only proof this server can get.
            if (
              !env.email &&
              ctx?.path === "/sign-up/email" &&
              (await signupHoldsInvite(prisma, { ...ctx.body, email: user.email }))
            ) {
              return { data: { ...user, emailVerified: true } };
            }
          },
        },
        update: {
          before: async (user) => {
            if (user.email && isMessagingEmail(user.email)) {
              throw new APIError("BAD_REQUEST", { message: "Email is not available" });
            }
            assertProfileImage(user.image);
          },
        },
      },
    },
  });
}

/** Whether a sign-up body carries the owner's live invite link issued to its own email. */
async function signupHoldsInvite(prisma: PrismaClient, body: unknown): Promise<boolean> {
  if (!body || typeof body !== "object") return false;
  const { email, inviteToken } = body as { email?: unknown; inviteToken?: unknown };
  if (typeof email !== "string" || typeof inviteToken !== "string" || !inviteToken) return false;
  return hasLiveOwnerInvitation(prisma, { email, token: inviteToken });
}

export function verificationEmail(email: string, url: string): TransactionalEmail {
  return {
    to: email,
    subject: "Verify your Tangow email",
    text: `Verify your email, then return to Tangow to sign in:\n\n${url}\n\nThis link expires in one hour. If you did not register, ignore this email.`,
    html: `<p><a href="${escapeHtml(url)}">Verify email</a>, then return to Tangow to sign in.</p><p>This link expires in one hour. If you did not register, ignore this email.</p>`,
  };
}

export function passwordResetEmail(
  user: { id: string; email: string; name: string },
  resetUrl: string,
): TransactionalEmail {
  const name = user.name.trim() || "there";
  const safeName = escapeHtml(name);
  const safeUrl = escapeHtml(resetUrl);
  return {
    to: user.email,
    subject: "Reset your Tangow password",
    text: [
      `Hi ${name},`,
      "",
      "Reset your Tangow password using this link:",
      resetUrl,
      "",
      "This link expires in one hour. If you did not request this, you can ignore this email.",
    ].join("\n"),
    html: `<p>Hi ${safeName},</p><p>Reset your Tangow password:</p><p><a href="${safeUrl}">Reset password</a></p><p>This link expires in one hour. If you did not request this, you can ignore this email.</p>`,
  };
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!,
  );
}

export type Auth = ReturnType<typeof createAuth>;

/** Assemble Better Auth trustedOrigins, adding localhost↔127.0.0.1 twins for loopback. */
export function buildTrustedOrigins(env: Pick<AuthEnv, "webOrigin" | "baseURL" | "extraOrigins">) {
  const configured = [env.webOrigin, env.baseURL, ...(env.extraOrigins ?? [])];
  const twins = [env.webOrigin, env.baseURL].flatMap(loopbackTwinOrigins);
  return [...new Set([...configured, ...twins])];
}

function isLoopbackHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

/** Same-scheme/port localhost and 127.0.0.1 variants when `origin` is loopback. */
function loopbackTwinOrigins(origin: string): string[] {
  try {
    const url = new URL(origin);
    if (!isLoopbackHost(url.hostname)) return [];
    const twins: string[] = [];
    for (const host of ["localhost", "127.0.0.1"] as const) {
      if (host === url.hostname) continue;
      const twin = new URL(origin);
      twin.hostname = host;
      twins.push(twin.origin);
    }
    return twins;
  } catch {
    return [];
  }
}

/** Space membership goes through the app; these endpoints would leak member emails and bypass it. */
export function isBlockedAuthPath(path: string, method: string): boolean {
  return path.startsWith("/organization/") || isBlockedOAuthPath(path, method);
}

/** The only method each exposed OAuth endpoint answers: `POST /oauth2/authorize` would skip the checks of the GET. */
const OAUTH_ENDPOINTS = new Map([
  ["/oauth2/authorize", "GET"],
  ["/oauth2/register", "POST"],
  ["/oauth2/token", "POST"],
  ["/oauth2/revoke", "POST"],
  ["/oauth2/consent", "POST"],
  ["/oauth2/continue", "POST"],
  ["/mcp/authorization", "GET"],
  ["/mcp/authorization/space", "POST"],
]);

/** Expose only the OAuth endpoints a client or the consent screens use, never provider management, introspection or keys. */
function isBlockedOAuthPath(path: string, method: string): boolean {
  const normalized = path.replace(/\/{2,}/g, "/").toLowerCase();
  const guarded =
    normalized === "/oauth2" ||
    normalized.startsWith("/oauth2/") ||
    normalized === "/mcp" ||
    normalized.startsWith("/mcp/");
  return guarded && OAUTH_ENDPOINTS.get(path) !== method.toUpperCase();
}
