import { expect, it } from "vitest";
import { storeBotSecret } from "../../adapters/src/bot-secrets.js";
import { startWorkerRun } from "./worker-run-fixture.js";

const api = {
  name: "test_api",
  origin: "https://api.example.test",
  auth: { type: "bearer" },
} as const;
const login = {
  name: "site_login",
  origin: "https://login.example.test",
  auth: { type: "login", username: "test@example.test" },
} as const;

it.each(["user", "webhook"] as const)(
  "lists logins only for an eligible %s run",
  async (trigger) => {
    const run = await startWorkerRun({
      computerScope: "none",
      steps: [
        {
          expect() {},
          response: { type: "tool", name: "list_secrets", id: "list-vault", arguments: {} },
        },
        {
          expect() {},
          response: {
            type: "tool",
            name: "message_user",
            id: "say",
            arguments: { message: "Done." },
          },
        },
        {
          expect() {},
          response: { type: "text", text: '{"version":1,"results":["Listed available items"]}' },
        },
      ],
    });
    try {
      await run.prisma.$transaction(async (tx) => {
        for (const destination of [api, login]) {
          await storeBotSecret({
            tx,
            scope: { userId: run.userId, spaceId: run.spaceId },
            secretStore: run.vaultSecretStore,
            destination,
            bots: [run.bot.id],
            plaintext: "fake-fixture-credential",
          });
        }
      });
      const runId = await run.send("List the available Vault items.");
      await run.prisma.run.update({
        where: { id: runId },
        data: { trigger, requireToolApproval: false },
      });
      await run.continueRun(runId);
      run.model.assertComplete();
      const entries = await run.runEntries(runId);
      const call = entries.find(
        (entry) => entry.type === "tool.call" && entry.payload.name === "list_secrets",
      );
      if (call?.type !== "tool.call") throw new Error("Missing Vault list call");
      const entry = entries.find(
        (entry) => entry.type === "tool.result" && entry.payload.callId === call.payload.callId,
      );
      if (entry?.type !== "tool.result") throw new Error("Missing Vault list result");
      expect(JSON.parse(entry.payload.output)).toEqual([
        ...(trigger === "user" ? [{ ...login, shared: false }] : []),
        { ...api, shared: false },
      ]);
    } finally {
      await run.close();
    }
  },
);
