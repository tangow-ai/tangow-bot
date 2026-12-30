import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SecretStore } from "@tangow/adapter-kit";
import type { PrismaClient } from "@tangow/db";
import { getLogger } from "@tangow/logging";
import { z } from "zod";
import { OpenBaoSecretStore } from "./openbao-secret-store.js";
import { EncryptedSecretStore, LOCAL_SECRET_VERSION_PREFIX } from "./secrets.js";

const engineUrl = z.url({ protocol: /^https?$/ });
const engineCredential = z.object({ roleId: z.string().min(1), secretId: z.string().min(1) });

class OpenBaoVaultSecretStore implements SecretStore {
  constructor(
    private readonly engine: OpenBaoSecretStore,
    private readonly local: EncryptedSecretStore,
  ) {}

  seal(plaintext: string, recordId: string) {
    return this.engine.seal(plaintext, recordId);
  }

  open(ciphertext: string, recordId: string) {
    return ciphertext.startsWith(LOCAL_SECRET_VERSION_PREFIX)
      ? this.local.open(ciphertext, recordId)
      : this.engine.open(ciphertext, recordId);
  }
}

export function createVaultSecretStore(encryptionKey: string, env: NodeJS.ProcessEnv): SecretStore {
  switch (env.VAULT_ENGINE?.trim() || "local") {
    case "local":
      return new EncryptedSecretStore(encryptionKey);
    case "openbao": {
      const baseUrl = engineUrl.safeParse(env.VAULT_ENGINE_URL);
      if (!baseUrl.success)
        throw new Error("VAULT_ENGINE=openbao requires a valid VAULT_ENGINE_URL");
      try {
        const directory = env.VAULT_ENGINE_CREDENTIAL_DIR;
        const credential = engineCredential.parse(
          directory
            ? {
                roleId: readFileSync(join(directory, "role-id"), "utf8").trim(),
                secretId: readFileSync(join(directory, "secret-id"), "utf8").trim(),
              }
            : JSON.parse(env.VAULT_ENGINE_CREDENTIAL ?? ""),
        );
        return new OpenBaoVaultSecretStore(
          new OpenBaoSecretStore({ baseUrl: baseUrl.data, ...credential }),
          new EncryptedSecretStore(encryptionKey),
        );
      } catch {
        // The parse error can quote the credential, so it is not rethrown.
        throw new Error(
          "VAULT_ENGINE=openbao requires readable AppRole credentials via VAULT_ENGINE_CREDENTIAL_DIR or VAULT_ENGINE_CREDENTIAL",
        );
      }
    }
    default:
      throw new Error("VAULT_ENGINE must be local or openbao");
  }
}

export async function migrateLocalBotSecrets(
  prisma: PrismaClient,
  store: SecretStore,
): Promise<void> {
  if (!(store instanceof OpenBaoVaultSecretStore)) return;
  const rows = await prisma.botSecret.findMany({
    where: { ciphertext: { startsWith: LOCAL_SECRET_VERSION_PREFIX } },
    select: { id: true, ciphertext: true },
  });
  const counts = { resealed: 0, unreadable: 0, skipped: 0, sealFailed: false };
  for (const { id, ciphertext } of rows) {
    const opened = await store.open(ciphertext, id);
    if (!opened.ok) {
      counts.unreadable += 1;
      continue;
    }
    let sealed: string;
    try {
      sealed = await store.seal(opened.plaintext, id);
    } catch {
      counts.sealFailed = true;
      break;
    }
    const { count } = await prisma.botSecret.updateMany({
      where: { id, ciphertext },
      data: { ciphertext: sealed },
    });
    counts.resealed += count;
    counts.skipped += 1 - count;
  }
  const level = counts.sealFailed || counts.unreadable ? "warn" : "info";
  getLogger()[level]("vault.local_keys_migration", counts);
}
