import { AgentSecretInputSchema } from "@tangow/contracts";
import { redactSecrets } from "@tangow/core";
import type { PrismaClient, Run } from "@tangow/db";
import { usableBotIds } from "@tangow/db";

type EncryptedAgentSecret = {
  name: string;
  secret: { id: string; ciphertext: string };
};

type SecretLoader = {
  load(ciphertext: string, recordId: string): string;
};

export function decryptAgentEnvironment(
  rows: EncryptedAgentSecret[],
  secrets: SecretLoader,
): Record<string, string> {
  return Object.fromEntries(
    rows.map((row) => {
      AgentSecretInputSchema.shape.name.parse(row.name);
      return [row.name, secrets.load(row.secret.ciphertext, row.secret.id)];
    }),
  );
}

export async function hasAgentEnvironmentAccess(
  prisma: PrismaClient,
  { botId, spaceId, userId }: Pick<Run, "botId" | "spaceId" | "userId">,
): Promise<boolean> {
  const member = await prisma.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId, userId } },
    select: { id: true },
  });
  return Boolean(member && (await usableBotIds(prisma, userId, spaceId, [botId])).has(botId));
}

export async function helperEnvironmentAuthorized(
  prisma: Pick<PrismaClient, "sessionEntry" | "run">,
  { id: runId, sessionId }: Pick<Run, "id" | "sessionId">,
): Promise<boolean> {
  const entries = await prisma.sessionEntry.findMany({
    where: {
      runId,
      sessionId,
      OR: [
        { type: "run.started", payload: { path: ["environmentSecretsAllowed"], equals: true } },
        { type: "tool.result", payload: { path: ["environmentSecretsAllowed"], equals: false } },
      ],
    },
    select: { type: true },
  });
  if (
    !entries.some(({ type }) => type === "run.started") ||
    entries.some(({ type }) => type === "tool.result")
  ) {
    return false;
  }
  let ancestorId: string | null = runId;
  while (ancestorId) {
    const id: string = ancestorId;
    const ancestor = await prisma.run.findUnique({
      where: { id },
      select: {
        trigger: true,
        parentRunId: true,
        routinePromptTrusted: true,
        routine: { select: { untrustedPrompt: true } },
      },
    });
    if (!ancestor) return false;
    if (ancestor.trigger === "routine") {
      return ancestor.routinePromptTrusted && ancestor.routine?.untrustedPrompt === false;
    }
    ancestorId = ancestor.parentRunId;
  }
  return true;
}

/** The caller must first verify hasAgentEnvironmentAccess. */
export async function allowedAgentEnvironment(
  prisma: PrismaClient,
  run: Pick<Run, "botId" | "spaceId" | "userId">,
  rows: Array<{
    name: string;
    allBots: boolean;
    allowedBots: Array<{ selectedByUserId: string }>;
  }>,
  values: Record<string, string>,
): Promise<Record<string, string>> {
  const selected = rows.filter(({ allBots, allowedBots }) => allBots || allowedBots.length > 0);
  if (selected.length === 0) return {};
  const { botId, spaceId, userId } = run;

  const selectors = new Set(
    selected.flatMap(({ allowedBots }) =>
      allowedBots.map(({ selectedByUserId }) => selectedByUserId),
    ),
  );
  selectors.delete(userId);
  const stillShared = new Set(
    await Promise.all(
      [...selectors].map(async (selector) =>
        (await usableBotIds(prisma, selector, spaceId, [botId])).has(botId) ? selector : null,
      ),
    ),
  );
  const names = new Set(
    selected
      .filter(
        (row) =>
          row.allBots ||
          row.allowedBots.some(
            ({ selectedByUserId }) =>
              selectedByUserId === userId || stillShared.has(selectedByUserId),
          ),
      )
      .map(({ name }) => name),
  );
  return Object.fromEntries(Object.entries(values).filter(([name]) => names.has(name)));
}

export function formatAgentEnvironmentInstruction(
  environment: Record<string, string>,
): string | undefined {
  const names = Object.keys(environment).sort();
  if (names.length === 0) return undefined;
  return `Managed credentials are available to shell commands as these environment variables: ${names.join(", ")}. Use them without printing, logging, or embedding their values in files or messages.`;
}

export function redactAgentCommandResult(
  result: { stdout: string; stderr: string; code: number },
  secrets: string[],
) {
  return {
    ...result,
    stdout: redactSecrets(result.stdout, secrets),
    stderr: redactSecrets(result.stderr, secrets),
  };
}
