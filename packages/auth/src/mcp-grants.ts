import type { PrismaClient } from "@tangow/db";

// PLACEHOLDER: slice 1 (OAuth provider) replaces this file with the real implementation.
// Only the §1.1 grant contract below is stable; the factory always answers "unavailable".
export type McpGrantResult =
  | {
      status: 200;
      grantId: string;
      userId: string;
      spaceId: string;
      email: string;
      isDeploymentOwner: boolean;
    }
  | { status: 401 }
  | { status: 403 }
  | { status: 503 };

export interface McpGrants {
  readonly resourceMetadataUrl: string;
  resolveMcpGrant(token: string): Promise<McpGrantResult>;
  recordMcpUse(grantId: string): Promise<void>;
}

export function createMcpGrants(
  _prisma: PrismaClient,
  config: {
    authUrl: string;
    signupsEnabled: string | undefined;
    signupAllowlist: string | undefined;
  },
): McpGrants {
  return {
    resourceMetadataUrl: new URL("/.well-known/oauth-protected-resource/mcp", config.authUrl).href,
    resolveMcpGrant: async () => ({ status: 503 }),
    recordMcpUse: async () => undefined,
  };
}
