import type {
  AuthOperationOptions,
  Credential,
  CredentialInfo,
  CredentialStore,
  OAuthCredential,
} from "@earendil-works/pi-ai";
import type { AgentModelOAuthCredential, AgentModelOAuthUpdate } from "@tangow/adapter-kit";

/** Provider SDKs may return incomplete data even on a successful HTTP response. */
export function isUsableOAuthCredential(
  value: Credential,
  now = Date.now(),
): value is OAuthCredential {
  return (
    value.type === "oauth" &&
    typeof value.access === "string" &&
    value.access.trim() !== "" &&
    typeof value.refresh === "string" &&
    value.refresh.trim() !== "" &&
    Number.isFinite(value.expires) &&
    value.expires > now
  );
}

export function toOAuthCredential(value: AgentModelOAuthCredential): OAuthCredential {
  return { ...value, type: "oauth" };
}

/**
 * Request-scoped Pi store for one already-authorized provider. Pi's default
 * in-memory store cannot see Tangow's encrypted database; refreshes are
 * serialized here and run against the stored credential through `updateOAuth`.
 */
export class PiRuntimeCredentialStore implements CredentialStore {
  private credential?: Credential;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly providerId: string,
    credential?: Credential,
    private readonly updateOAuth?: AgentModelOAuthUpdate,
  ) {
    this.credential = credential;
  }

  async read(providerId: string, options?: AuthOperationOptions): Promise<Credential | undefined> {
    options?.signal?.throwIfAborted();
    return providerId === this.providerId ? this.credential : undefined;
  }

  async list(options?: AuthOperationOptions): Promise<readonly CredentialInfo[]> {
    options?.signal?.throwIfAborted();
    return this.credential ? [{ providerId: this.providerId, type: this.credential.type }] : [];
  }

  modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    if (providerId !== this.providerId) return Promise.resolve(undefined);
    const previous = this.chain;
    const operation = previous.then(async () => {
      options?.signal?.throwIfAborted();
      const refresh = async (current: Credential | undefined) => {
        let next: Credential | undefined;
        try {
          next = await fn(current);
        } catch {
          options?.signal?.throwIfAborted();
          // Pi refreshes here mid-run, and its exception can quote the token endpoint's response.
          throw new Error("Subscription refresh failed. Sign in again.");
        }
        options?.signal?.throwIfAborted();
        if (next?.type === "oauth" && next !== current && !isUsableOAuthCredential(next))
          throw new Error("Subscription refresh returned an invalid credential.");
        return next;
      };
      if (this.updateOAuth && this.credential?.type === "oauth") {
        // Another store may have rotated the refresh token since this one was built.
        const stored = await this.updateOAuth(async (latest) => {
          const start = toOAuthCredential(latest);
          const next = await refresh(start);
          if (next === undefined || next === start) return undefined;
          if (next.type !== "oauth")
            throw new Error("Subscription refresh returned an invalid credential.");
          return next;
        });
        this.credential = toOAuthCredential(stored);
        return this.credential;
      }
      const next = await refresh(this.credential);
      if (next !== undefined) this.credential = next;
      return this.credential;
    });
    this.chain = operation.catch(() => undefined);
    return operation;
  }

  delete(providerId: string, options?: AuthOperationOptions): Promise<void> {
    if (providerId !== this.providerId) return Promise.resolve();
    const previous = this.chain;
    const operation = previous.then(() => {
      options?.signal?.throwIfAborted();
      this.credential = undefined;
    });
    this.chain = operation.catch(() => undefined);
    return operation;
  }
}
