import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentRuntimeEvent, BrowserSignInRequest } from "@tangow/adapter-kit";
import {
  ComputerBrowserProvider,
  EncryptedSecretStore,
  ExpoPushProvider,
  ScriptedAgentRuntime,
  storeBotSecret,
} from "@tangow/adapters";
import type { BotSecretDestination, VaultList, VaultRecordSummary } from "@tangow/contracts";
import { SessionId } from "@tangow/contracts";
import {
  answerRunInput,
  appendSessionEntryInTransaction,
  browserApprovalCheckpointOf,
  createThreadMessage,
} from "@tangow/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { createApp } from "../../../apps/api/src/app.ts";
import {
  listUsableSecrets,
  runCanUseSiteLogin,
  signInWithBotSecret,
  usableSecretsWhere,
} from "../../adapters/src/bot-secrets.js";
import { latestCard } from "./index.js";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeIntegration = hasDb ? describe : describe.skip;
const destination = {
  name: "example_api",
  origin: "https://api.example.test",
  auth: { type: "bearer" },
};
const key = "fake-reusable-api-key";
const encryptionKey = "fixture-vault-sealing-key";

describeIntegration("reusable credential lifecycle", () => {
  let handles: Awaited<ReturnType<typeof createApp>>;
  const dataDir = mkdtempSync(path.join(tmpdir(), "tangow-secret-lifecycle-"));
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    const auth = new Headers(init?.headers).get("Authorization");
    return Response.json({
      authenticated: auth === `Bearer ${key}` || auth === `Bearer ${key}-rotated`,
      echo: auth,
    });
  });

  beforeAll(async () => {
    const { createApp } = await import("../../../apps/api/src/app.ts");
    handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      encryptionKey,
      vault: { VAULT_ENGINE: "local" },
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      defaultProvider: "scripted",
      defaultModel: "scripted",
      remoteConnectors: {
        fetch,
        resolveHostname: async () => [{ address: "8.8.8.8", family: 4 }],
      },
    });
  });
  afterAll(async () => {
    await handles?.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it.each([false, true])(
    "saves, reuses, rotates and revokes without model-visible plaintext (approval rule: %s)",
    async (requireApproval) => {
      fetch.mockClear();
      const seen: string[] = [];
      let calls: Array<{ name: string; args: Record<string, unknown> }> = [
        {
          name: "request_secret",
          args: { label: "API key", purpose: "api_key", credential: destination },
        },
      ];
      const runtime = vi
        .spyOn(ScriptedAgentRuntime.prototype, "run")
        .mockImplementation(async function* (request): AsyncIterable<AgentRuntimeEvent> {
          seen.push(
            JSON.stringify({
              prompt: request.prompt,
              history: request.history,
              tools: request.tools,
            }),
          );
          for (const [index, call] of calls.entries()) {
            yield { type: "tool", ...call, executionId: `${request.runId}:${index}` };
          }
          yield { type: "done", text: "Done" };
        });
      try {
        const seeded = await seedRun(`reusable-${requireApproval}`, "Save the API credential");
        if (requireApproval) {
          await handles.prisma.actionApprovalRule.create({
            data: {
              spaceId: seeded.me.spaceId,
              createdByUserId: seeded.me.userId,
              effect: "require_approval",
              matchKind: "tool",
              matchValue: "request_secret",
            },
          });
        }
        await handles.executor.continueRun(seeded.run.id, "test-worker");
        const approve = async (runId: string, interruptBeforeCard = false) => {
          if (!requireApproval) return;
          const message = await latestCard(handles.prisma, runId);
          expect(message.block).toMatchObject({ approvalEffectId: expect.any(String) });
          if (interruptBeforeCard) {
            // Reproduce a worker stopping after releasing the approved effect to intended,
            // before the protected card transaction commits. No background job is enqueued.
            expect(
              await answerRunInput(handles.prisma, {
                spaceId: seeded.me.spaceId,
                threadId: seeded.thread.id,
                runId,
                messageId: message.id,
                answeredByUserId: seeded.me.userId,
                answer: "allow",
              }),
            ).toBe(true);
            await handles.prisma.externalEffect.updateMany({
              where: { runId, kind: "request_secret", status: "approved" },
              data: { status: "intended" },
            });
            await handles.prisma.run.update({
              where: { id: runId },
              data: {
                status: "running",
                leaseOwner: "interrupted-worker",
                leaseExpiresAt: new Date(Date.now() - 60_000),
              },
            });
            await handles.executor.continueRun(runId, "recovery-worker");
          } else {
            await rpc(seeded.cookie, "threads/answer", {
              botId: seeded.bot.id,
              runId,
              messageId: message.id,
              answer: "allow",
            });
          }
          await vi.waitFor(
            async () => {
              const run = await handles.prisma.run.findUniqueOrThrow({ where: { id: runId } });
              expect(["completed", "waiting_input"]).toContain(run.status);
            },
            { timeout: 15_000 },
          );
        };
        await approve(seeded.run.id);
        const answer = async (runId: string, value: string) => {
          const message = await latestCard(handles.prisma, runId);
          expect(message.block).toMatchObject({ input: "secret", credential: destination });
          await rpc(seeded.cookie, "threads/answer", {
            botId: seeded.bot.id,
            runId,
            messageId: message.id,
            answer: value,
          });
          await vi.waitFor(
            async () => {
              expect(
                await handles.prisma.run.findUniqueOrThrow({ where: { id: runId } }),
              ).toMatchObject({ status: "completed", error: null });
            },
            { timeout: 15_000 },
          );
        };
        expect(
          await handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
        ).toMatchObject({ status: "waiting_input", error: null });
        // An invalid value rolls back the run transition and leaves the card pending.
        const pending = await latestCard(handles.prisma, seeded.run.id);
        expect(pending.block).toMatchObject({
          kind: "ask",
          input: "secret",
          status: "pending",
          credential: destination,
        });
        for (const invalid of ["x".repeat(16_385), "key\r\nX-Evil: injected", "key "]) {
          await expect(
            rpc(seeded.cookie, "threads/answer", {
              botId: seeded.bot.id,
              runId: seeded.run.id,
              messageId: pending.id,
              answer: invalid,
            }),
          ).rejects.toThrow();
        }
        expect(
          await handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
        ).toMatchObject({ status: "waiting_input" });
        expect(await handles.prisma.botSecret.count({ where: { botId: seeded.bot.id } })).toBe(0);
        await answer(seeded.run.id, key);
        const stored = await handles.prisma.botSecret.findFirstOrThrow({
          where: { botId: seeded.bot.id },
        });
        expect(stored).toMatchObject({
          ...destination,
          userId: seeded.me.userId,
          spaceId: seeded.me.spaceId,
        });
        expect(await rpc(seeded.cookie, "vault/list")).toMatchObject({
          mine: [{ name: destination.name, bots: [seeded.bot.id] }],
        });
        expect(stored.ciphertext).toMatch(/^v2:/);
        expect(stored.ciphertext).not.toContain(key);
        expect(
          await handles.prisma.secret.count({ where: { kind: `run-secret:${seeded.run.id}` } }),
        ).toBe(0);

        const nextRun = async (nextCalls: typeof calls) => {
          calls = nextCalls;
          const task = await handles.prisma.task.create({
            data: {
              userId: seeded.me.userId,
              spaceId: seeded.me.spaceId,
              botId: seeded.bot.id,
              threadId: seeded.thread.id,
              prompt: "Use the saved credential",
              status: "queued",
            },
          });
          const run = await handles.prisma.run.create({
            data: {
              userId: seeded.me.userId,
              spaceId: seeded.me.spaceId,
              botId: seeded.bot.id,
              threadId: seeded.thread.id,
              taskId: task.id,
              trigger: "user",
              status: "queued",
            },
          });
          await handles.executor.continueRun(run.id, "test-worker");
          return run.id;
        };
        const request = {
          name: "secret_request",
          args: { name: destination.name, url: `${destination.origin}/v1/items` },
        };
        const useRun = await nextRun([
          { name: "list_secrets", args: {} },
          {
            name: "request_secret",
            args: { label: "API key", purpose: "api_key", credential: destination },
          },
          request,
        ]);
        await approve(useRun);
        expect(await handles.prisma.run.findUniqueOrThrow({ where: { id: useRun } })).toMatchObject(
          {
            status: "completed",
            error: null,
          },
        );
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(
          await handles.prisma.externalEffect.findFirstOrThrow({
            where: { runId: useRun, kind: "secret_request" },
          }),
        ).toMatchObject({
          status: "completed",
          result: {
            status: 200,
            body: { authenticated: true, echo: expect.stringContaining("[redacted]") },
          },
        });

        const rotateRun = await nextRun([
          {
            name: "request_secret",
            args: { label: "API key", purpose: "api_key", credential: destination, replace: true },
          },
        ]);
        expect(
          await handles.prisma.run.findUniqueOrThrow({ where: { id: rotateRun } }),
        ).toMatchObject({ status: "waiting_input" });
        await approve(rotateRun, true);
        expect(
          await handles.prisma.run.findUniqueOrThrow({ where: { id: rotateRun } }),
        ).toMatchObject({ status: "waiting_input" });
        expect(
          await handles.prisma.botSecret.findUniqueOrThrow({ where: { id: stored.id } }),
        ).toMatchObject({ ciphertext: stored.ciphertext });
        await answer(rotateRun, `${key}-rotated`);
        expect(
          await handles.prisma.botSecret.findUniqueOrThrow({ where: { id: stored.id } }),
        ).not.toMatchObject({ ciphertext: stored.ciphertext });
        await nextRun([request]);
        expect(new Headers(fetch.mock.calls.at(-1)?.[1]?.headers).get("Authorization")).toBe(
          `Bearer ${key}-rotated`,
        );
        const count = fetch.mock.calls.length;
        await rpc(seeded.cookie, "vault/remove", { name: destination.name });
        await nextRun([request]);
        expect(
          await handles.prisma.botSecret.count({
            where: { userId: seeded.me.userId, spaceId: seeded.me.spaceId, name: destination.name },
          }),
        ).toBe(0);
        expect(fetch).toHaveBeenCalledTimes(count);
        const [messages, events, effects, tasks] = await Promise.all([
          handles.prisma.sessionEntry.findMany({
            where: { session: { threadId: seeded.thread.id } },
          }),
          handles.prisma.event.findMany({ where: { threadId: seeded.thread.id } }),
          handles.prisma.externalEffect.findMany({ where: { spaceId: seeded.me.spaceId } }),
          handles.prisma.task.findMany({ where: { botId: seeded.bot.id } }),
        ]);
        expect(JSON.stringify({ seen, messages, events, effects, tasks })).not.toContain(key);
      } finally {
        runtime.mockRestore();
      }
    },
  );

  it("keeps the vault to its person and space, and defaults API keys to their primary bot", async () => {
    fetch.mockClear();
    const owner = await seedRun("vault-owner", "Use the vault key");
    await rpc(owner.cookie, "bots/setPrimary", { botId: owner.bot.id });
    const vaultKey = "fake-vault-api-key";
    const saved = await rpc(owner.cookie, "vault/put", { ...destination, value: vaultKey });
    const listed = await rpc(owner.cookie, "vault/list");
    expect(listed).toEqual({
      mine: [
        {
          ...destination,
          otherOrigins: [],
          instructions: null,
          bots: [owner.bot.id],
          userIds: [],
          space: false,
        },
      ],
      shared: [],
    });
    expect(JSON.stringify({ saved, listed })).not.toContain(vaultKey);

    const stranger = await seedRun("vault-stranger", "Use someone else's key");
    expect(await rpc(stranger.cookie, "vault/list")).toEqual({ mine: [], shared: [] });
    const otherSpace = await rpc<{ id: string }>(owner.cookie, "spaces/create", { name: "Other" });
    expect(await rpc(owner.cookie, "vault/list", {}, otherSpace.id)).toEqual({
      mine: [],
      shared: [],
    });

    const runtime = vi
      .spyOn(ScriptedAgentRuntime.prototype, "run")
      .mockImplementation(async function* (request): AsyncIterable<AgentRuntimeEvent> {
        yield {
          type: "tool",
          name: "secret_request",
          args: { name: destination.name, url: `${destination.origin}/v1/items` },
          executionId: `${request.runId}:0`,
        };
        yield { type: "done", text: "Done" };
      });
    try {
      await handles.executor.continueRun(stranger.run.id, "test-worker");
      expect(fetch).not.toHaveBeenCalled();
      await handles.executor.continueRun(owner.run.id, "test-worker");
      expect(new Headers(fetch.mock.calls.at(-1)?.[1]?.headers).get("Authorization")).toBe(
        `Bearer ${vaultKey}`,
      );
    } finally {
      runtime.mockRestore();
    }

    // The limit counts the person's keys in this space, across every bot.
    await handles.prisma.botSecret.createMany({
      data: Array.from({ length: 99 }, (_, index) => ({
        id: `vault-limit-${stamp}-${index}`,
        userId: owner.me.userId,
        spaceId: owner.me.spaceId,
        name: `limit_${index}`,
        origin: destination.origin,
        auth: destination.auth,
        ciphertext: "v2:unused",
      })),
    });
    await expect(
      rpc(owner.cookie, "vault/put", { ...destination, name: "one_too_many", value: vaultKey }),
    ).rejects.toThrow("Credential limit reached");
    await rpc(owner.cookie, "vault/put", { ...destination, value: vaultKey }, otherSpace.id);
    expect((await rpc<VaultList>(owner.cookie, "vault/list", {}, otherSpace.id)).mine).toEqual([
      { ...destination, otherOrigins: [], instructions: null, bots: [], userIds: [], space: false },
    ]);

    await handles.prisma.user.update({
      where: { id: owner.me.userId },
      data: { primaryBotId: null },
    });
    await rpc(
      owner.cookie,
      "vault/put",
      { ...destination, name: "no_primary", value: vaultKey },
      otherSpace.id,
    );
    expect(
      (await rpc<VaultList>(owner.cookie, "vault/list", {}, otherSpace.id)).mine,
    ).toContainEqual(expect.objectContaining({ name: "no_primary", bots: [] }));
  });

  it("lets only one concurrent create-only request claim a credential name", async () => {
    const owner = await seedRun("api-key-create-only", "Use my API key");
    const put = (value: string, bots: "all" | string[]) =>
      rpc<BotSecretDestination>(owner.cookie, "vault/put", {
        ...destination,
        value,
        bots,
        createOnly: true,
      });
    const [first, second] = await Promise.allSettled([
      put("fake-first-value", "all"),
      put("fake-second-value", []),
    ]);
    const winner = first.status === "fulfilled" ? first : second;
    const loser = first.status === "rejected" ? first : second;
    expect(winner).toEqual({ status: "fulfilled", value: destination });
    expect(loser).toEqual({
      status: "rejected",
      reason: expect.objectContaining({ message: "vault/put failed (409): Name already in use" }),
    });
    expect((await rpc<VaultList>(owner.cookie, "vault/list")).mine).toEqual([
      {
        ...destination,
        otherOrigins: [],
        instructions: null,
        bots: first.status === "fulfilled" ? "all" : [],
        userIds: [],
        space: false,
      },
    ]);
    const stored = await handles.prisma.botSecret.findFirstOrThrow({
      where: { userId: owner.me.userId, spaceId: owner.me.spaceId, name: destination.name },
    });
    await expect(
      new EncryptedSecretStore(encryptionKey).open(stored.ciphertext, stored.id),
    ).resolves.toMatchObject({
      ok: true,
      plaintext: first.status === "fulfilled" ? "fake-first-value" : "fake-second-value",
    });
  });

  describe("keys shared between people", () => {
    type Person = { cookie: string; userId: string; email: string };
    // A owns the Space, bot X (shared with B and C) and bot Z (shared with the whole Space).
    let a: Person;
    let b: Person;
    let c: Person;
    let spaceId: string;
    let x: string;
    let z: string;
    let calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    let runtime: { mockRestore(): void } | undefined;
    const values = new Set<string>();

    beforeAll(async () => {
      const owner = await seedRun("share-a", "Unused");
      await handles.prisma.run.update({
        where: { id: owner.run.id },
        data: { status: "completed", completedAt: new Date() },
      });
      spaceId = owner.me.spaceId;
      a = { cookie: owner.cookie, userId: owner.me.userId, email: "" };
      b = await join("share-b");
      c = await join("share-c");
      x = owner.bot.id;
      z = (
        await rpc<{ id: string }>(
          a.cookie,
          "bots/create",
          { name: "Z", title: "", description: "", instructions: "", notifyOnFinish: false },
          spaceId,
        )
      ).id;
      await rpc(a.cookie, "bots/share", {
        botId: x,
        visibility: "people",
        userIds: [b.userId, c.userId],
      });
      await rpc(a.cookie, "bots/share", { botId: z, visibility: "space", userIds: [] });
      runtime = vi
        .spyOn(ScriptedAgentRuntime.prototype, "run")
        .mockImplementation(async function* (request): AsyncIterable<AgentRuntimeEvent> {
          for (const [index, call] of calls.entries()) {
            yield { type: "tool", ...call, executionId: `${request.runId}:${index}` };
          }
          yield { type: "done", text: "Done" };
        });
    });
    afterAll(() => runtime?.mockRestore());

    async function join(label: string, email = `vault-${label}-${stamp}@tangow.test`) {
      const { invitations } = await rpc<{ invitations: Array<{ id: string }> }>(
        a.cookie,
        "spaces/createInvite",
        { spaceId, emails: [email] },
      );
      const cookie = await signup(email, `Share ${label}`).catch(() => signin(email));
      await rpc(cookie, "spaces/acceptInvite", { token: invitations[0]!.id });
      const me = await rpc<{ userId: string }>(cookie, "me", {}, spaceId);
      return { cookie, userId: me.userId, email };
    }

    async function put(person: Person, name: string, value: string, origin = destination.origin) {
      values.add(value);
      await rpc(
        person.cookie,
        "vault/put",
        { ...destination, name, origin, value, bots: "all" },
        spaceId,
      );
    }

    const share = (person: Person, name: string, userIds: string[], space = false) =>
      rpc(person.cookie, "vault/share", { name, userIds, space }, spaceId);

    const vault = (person: Person) =>
      rpc<{
        mine: Array<{ name: string; userIds: string[]; space: boolean }>;
        shared: unknown[];
      }>(person.cookie, "vault/list", {}, spaceId);

    /** Runs `botId` as `person`, listing keys then sending `name` to `url`. */
    async function use(
      person: Person,
      botId: string,
      name: string,
      url = `${destination.origin}/v1/items`,
      extra: typeof calls = [],
    ) {
      fetch.mockClear();
      calls = [
        { name: "list_secrets", args: {} },
        { name: "secret_request", args: { name, url } },
        ...extra,
      ];
      // Creates the member's thread with a bot shared with them; a removed member cannot list.
      await rpc(person.cookie, "bots/list", {}, spaceId).catch(() => undefined);
      const bot = await handles.prisma.bot.findUniqueOrThrow({ where: { id: botId } });
      const thread =
        bot.userId === person.userId
          ? await handles.prisma.thread.findUniqueOrThrow({ where: { botId } })
          : await handles.prisma.thread.findFirstOrThrow({
              where: { memberBotId: botId, userId: person.userId },
            });
      const task = await handles.prisma.task.create({
        data: {
          spaceId,
          botId,
          threadId: thread.id,
          userId: person.userId,
          prompt: "Use it",
          status: "queued",
        },
      });
      const run = await handles.prisma.run.create({
        data: {
          spaceId,
          botId,
          threadId: thread.id,
          taskId: task.id,
          userId: person.userId,
          status: "queued",
          trigger: "user",
        },
      });
      await handles.executor.continueRun(run.id, "test-worker");
      const outputs = (
        await handles.prisma.sessionEntry.findMany({
          where: { runId: run.id, type: "tool.result" },
          orderBy: { seq: "asc" },
        })
      ).map((entry) => (entry.payload as { output: string }).output);
      for (const output of outputs) {
        for (const value of values) expect(output).not.toContain(value);
      }
      const sent = fetch.mock.calls.at(-1);
      return {
        runId: run.id,
        listed: outputs[0] ?? "",
        answer: outputs[1] ?? "",
        outputs,
        sent: sent ? new Headers(sent[1]?.headers).get("Authorization") : null,
        sentTo: sent ? new URL(String(sent[0])).origin : null,
      };
    }

    it("keeps private vault records outside bot credentials and the rest of the space", async () => {
      const number = "4242424242424242";
      const label = "private_card";
      const code = "7628";
      const newNumber = "4012888888881881";
      const newCode = "027";
      const card = { kind: "card", number, securityCode: code, expiry: "12/49", nickname: label };
      const contact = {
        kind: "contact",
        fullName: "Alex Example",
        label: "Example home",
        emails: ["alex@example.test", "alt@example.test"],
        phones: ["+1 202 555 0100", "+1 202 555 0101"],
        address: "42 Example Lane",
        addressLine2: "Unit 5",
        city: "Example City",
        country: "US",
        region: "Example Region",
        postalCode: "01234",
        instructions: "Use for personal deliveries.",
      };

      async function recordCall(person: Person, method: string, input: unknown, status: number) {
        const response = await handles.app.request(`/rpc/vaultRecords/${method}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://127.0.0.1:5173",
            cookie: person.cookie,
            "x-tangow-space-id": spaceId,
          },
          body: JSON.stringify({ json: input }),
        });
        expect(response.status).toBe(status);
        const body = await response.text();
        expect(body).not.toContain(number);
        expect(body).not.toContain(newNumber);
        expect(body).not.toContain('"securityCode"');
        for (const secret of [code, newCode, "invalid-code-input"]) {
          expect(body).not.toContain(JSON.stringify(secret));
        }
        expect(body).not.toContain("4242 4242 4242 4242");
        expect(body).not.toContain("4242-4242-4242-4242");
        expect(body).not.toContain('"ciphertext"');
        return (JSON.parse(body) as { json: unknown }).json;
      }

      const savedContact = (await recordCall(a, "create", contact, 200)) as VaultRecordSummary;
      const foreignContact = (await recordCall(
        b,
        "create",
        { kind: "contact", fullName: "Other member" },
        200,
      )) as VaultRecordSummary;
      await recordCall(a, "create", { ...card, billingContactId: foreignContact.id }, 400);
      const saved = (await recordCall(
        a,
        "create",
        { ...card, billingContactId: savedContact.id, bots: [x] },
        200,
      )) as VaultRecordSummary;
      expect(saved).toMatchObject({ kind: "card", label, last4: "4242" });
      const { id } = saved;
      const recordStore = new EncryptedSecretStore(encryptionKey);
      async function expectSealedCard(expectedNumber: string, securityCode: string) {
        const stored = await handles.prisma.vaultRecord.findUniqueOrThrow({ where: { id } });
        expect(stored.ciphertext).not.toContain(expectedNumber);
        const opened = await recordStore.open(stored.ciphertext, id);
        expect(opened.ok && JSON.parse(opened.plaintext)).toMatchObject({
          number: expectedNumber,
          securityCode,
        });
      }
      await expectSealedCard(number, code);
      const scope = { userId: a.userId, spaceId };
      expect(
        await handles.prisma.botSecret.findMany({
          where: await usableSecretsWhere(handles.prisma, scope, x),
        }),
      ).not.toEqual(expect.arrayContaining([expect.objectContaining({ name: label })]));
      const tools = await use(a, x, label);
      expect(tools.listed).not.toContain(label);
      expect(tools.answer).toContain("Credential is unavailable");
      expect(tools.sent).toBeNull();

      const secrets = new EncryptedSecretStore("fixture");
      const open = vi.spyOn(secrets, "open");
      const signIn = vi.fn(async () => ({ ok: true as const }));
      await expect(
        signInWithBotSecret({
          prisma: handles.prisma,
          secretStore: secrets,
          run: scope,
          botId: x,
          args: { name: label, passwordRef: "password" },
          canUseSiteLogin: async () => true,
          registerRedactions: () => undefined,
          signIn,
        }),
      ).resolves.toMatchObject({ error: "No available login with this name. Check list_secrets." });
      expect(open).not.toHaveBeenCalled();
      expect(signIn).not.toHaveBeenCalled();
      expect(await vault(a)).toEqual({ mine: [], shared: [] });
      expect(await recordCall(b, "list", {}, 200)).toEqual([foreignContact]);
      for (const [recordId, fields] of [
        [id, card],
        [savedContact.id, contact],
      ] as const) {
        await recordCall(b, "get", { id: recordId }, 404);
        await recordCall(b, "update", { ...fields, id: recordId }, 404);
        await recordCall(b, "remove", { id: recordId }, 404);
      }

      const foreignBot = await rpc<{ id: string }>(
        b.cookie,
        "bots/create",
        {
          name: "Foreign bot",
          title: "",
          description: "",
          instructions: "",
          notifyOnFinish: false,
        },
        spaceId,
      );
      const archivedBot = await rpc<{ id: string }>(
        a.cookie,
        "bots/create",
        {
          name: "Archived bot",
          title: "",
          description: "",
          instructions: "",
          notifyOnFinish: false,
        },
        spaceId,
      );
      await handles.prisma.bot.update({
        where: { id: archivedBot.id },
        data: { archivedAt: new Date() },
      });
      for (const botId of [foreignBot.id, archivedBot.id]) {
        await recordCall(a, "create", { ...card, bots: [botId] }, 400);
        await recordCall(a, "update", { ...contact, id: savedContact.id, bots: [botId] }, 400);
      }
      await recordCall(a, "update", { ...card, id, billingContactId: foreignContact.id }, 400);
      await recordCall(a, "update", { ...card, id, billingContactId: id }, 400);
      await recordCall(a, "create", { ...card, expiry: number }, 400);
      await recordCall(a, "create", { ...card, securityCode: "invalid-code-input" }, 400);
      await recordCall(a, "update", { ...card, id, number: newNumber, securityCode: "" }, 400);
      for (const pan of [number, "4242 4242 4242 4242", "4242-4242-4242-4242"]) {
        for (const field of ["nickname", "holder", "instructions"]) {
          await recordCall(a, "create", { ...card, [field]: pan }, 400);
        }
        await recordCall(a, "update", { ...card, id, number: "", instructions: pan }, 400);
        await recordCall(a, "create", { ...contact, label: pan }, 400);
      }
      expect(await recordCall(a, "get", { id }, 200)).toMatchObject({
        billingContactId: savedContact.id,
        bots: [x],
      });
      await recordCall(
        a,
        "update",
        { ...card, id, bots: [], number: "", securityCode: "", expiry: "11/49" },
        200,
      );
      expect(await recordCall(a, "get", { id }, 200)).toMatchObject({
        expiry: "11/49",
        last4: "4242",
        bots: [],
        billingContactId: savedContact.id,
      });
      expect(await recordCall(a, "get", { id: savedContact.id }, 200)).toMatchObject(contact);
      const listed = await recordCall(a, "list", {}, 200);
      expect(listed).toEqual(expect.arrayContaining([saved, savedContact]));
      expect(JSON.stringify(listed)).not.toContain("Example Lane");
      await expectSealedCard(number, code);
      await recordCall(a, "update", { ...card, id, number: newNumber, securityCode: newCode }, 200);
      await expectSealedCard(newNumber, newCode);
      await recordCall(a, "remove", { id: savedContact.id }, 200);
      expect(await recordCall(a, "get", { id }, 200)).toMatchObject({ billingContactId: null });
      await recordCall(a, "remove", { id }, 200);
      await recordCall(a, "get", { id }, 404);
      await recordCall(b, "remove", { id: foreignContact.id }, 200);
    });

    it("serves a key only by the rule, with one refusal for every key outside it", async () => {
      await put(a, "a_private", "fake-a-private");
      await put(b, "b_private", "fake-b-private");
      await put(a, "a_shared", "fake-a-shared");
      await share(a, "a_shared", [b.userId]);
      await put(b, "b_shared", "fake-b-shared");
      await share(b, "b_shared", [a.userId]);
      await put(a, "a_with_c", "fake-a-with-c");
      await share(a, "a_with_c", [c.userId]);

      // B's run on A's bot: keys shared between A and B, from either side.
      const used = await use(b, x, "a_shared");
      expect(used.sent).toBe("Bearer fake-a-shared");
      for (const name of ["a_shared", "b_shared"]) expect(used.listed).toContain(name);
      for (const name of ["a_private", "b_private", "a_with_c"]) {
        expect(used.listed).not.toContain(name);
      }
      expect((await use(b, x, "b_shared")).sent).toBe("Bearer fake-b-shared");
      // Missing, someone's private key, a key shared with someone else: the same answer, no owner.
      const refusals = new Set<string>();
      for (const name of ["not_saved", "a_private", "b_private", "a_with_c"]) {
        const refused = await use(b, x, name);
        expect(refused.sent).toBeNull();
        refusals.add(refused.answer);
      }
      expect(refusals.size).toBe(1);
      expect([...refusals][0]).not.toMatch(/Executor|Share /);

      // A key of the same person in another Space never serves this one.
      const elsewhere = await rpc<{ id: string }>(a.cookie, "spaces/create", { name: "Elsewhere" });
      values.add("fake-elsewhere");
      await rpc(
        a.cookie,
        "vault/put",
        { ...destination, name: "elsewhere_only", value: "fake-elsewhere" },
        elsewhere.id,
      );
      expect((await use(a, x, "elsewhere_only")).sent).toBeNull();

      // B's own bot is private: A cannot see it, so A's key does not serve it.
      const hidden = await rpc<{ id: string }>(
        b.cookie,
        "bots/create",
        { name: "W", title: "", description: "", instructions: "", notifyOnFinish: false },
        spaceId,
      );
      expect((await use(b, hidden.id, "a_shared")).sent).toBeNull();

      // A's own run on A's bot can use B's key shared with A (documented widening), not B's private one.
      expect((await use(a, x, "b_shared")).sent).toBe("Bearer fake-b-shared");
      expect((await use(a, x, "b_private")).sent).toBeNull();
    });

    it("intersects people sharing with bot selection and preserves it when rotating a value", async () => {
      const credential = { ...destination, name: "github" };
      const save = (value: string, bots: "all" | string[]) =>
        rpc(a.cookie, "vault/put", { ...credential, value, bots }, spaceId);
      const setBots = (person: Person, bots: "all" | string[]) =>
        rpc(person.cookie, "vault/setBots", { name: credential.name, bots }, spaceId);
      values.add("fake-github");
      values.add("fake-github-rotated");
      await save("fake-github", [x]);
      await share(a, credential.name, [b.userId]);
      await save("fake-github-rotated", "all");

      expect((await use(b, x, credential.name)).sent).toBe("Bearer fake-github-rotated");
      expect(await use(b, z, credential.name)).toMatchObject({
        listed: expect.not.stringContaining(credential.name),
        sent: null,
      });
      const forBot = (botId: string) =>
        rpc<Array<{ name: string }>>(a.cookie, "vault/listForBot", { botId }, spaceId);
      expect((await forBot(x)).map(({ name }) => name)).toContain(credential.name);
      expect((await forBot(z)).map(({ name }) => name)).not.toContain(credential.name);
      await expect(setBots(b, "all")).rejects.toThrow("(404)");
      const foreign = await rpc<{ id: string }>(
        b.cookie,
        "bots/create",
        { name: "Foreign", title: "", description: "", instructions: "", notifyOnFinish: false },
        spaceId,
      );
      await expect(setBots(a, [foreign.id])).rejects.toThrow("(400)");

      const request = (replace: boolean) => ({
        name: "request_secret",
        args: { label: "API key", purpose: "api_key", credential, replace },
      });
      for (const replace of [false, true]) {
        const denied = await use(a, z, credential.name, undefined, [request(replace)]);
        expect(denied.outputs[2]).toContain("list_secrets");
        expect(denied.outputs[2]).toContain("Settings > Vault");
        expect(denied.outputs[2]).not.toContain('"saved":true');
      }

      // The owner can revoke access while a replacement card is waiting for input.
      await setBots(a, [x, z]);
      const pending = await use(a, z, credential.name, undefined, [request(true)]);
      const card = await latestCard(handles.prisma, pending.runId);
      expect(card.block).toMatchObject({ input: "secret", credential, status: "pending" });
      await setBots(a, [x]);
      await expect(
        rpc(
          a.cookie,
          "threads/answer",
          {
            botId: z,
            runId: pending.runId,
            messageId: card.id,
            answer: "fake-denied-rotation",
          },
          spaceId,
        ),
      ).rejects.toThrow("Settings > Vault");
      expect((await use(b, x, credential.name)).sent).toBe("Bearer fake-github-rotated");

      const disposable = await rpc<{ id: string }>(
        a.cookie,
        "bots/create",
        { name: "Disposable", title: "", description: "", instructions: "", notifyOnFinish: false },
        spaceId,
      );
      await setBots(a, [disposable.id]);
      await rpc(a.cookie, "bots/archive", { botId: disposable.id }, spaceId);
      await expect(setBots(a, [disposable.id])).rejects.toThrow("(400)");
      await handles.prisma.bot.delete({ where: { id: disposable.id } });
      expect((await vault(a)).mine.find(({ name }) => name === credential.name)).toMatchObject({
        bots: [],
      });
      expect((await use(a, x, credential.name)).sent).toBeNull();
      await setBots(a, []);
      await setBots(a, "all");
      expect((await use(b, z, credential.name)).sent).toBe("Bearer fake-github-rotated");
    });

    it("marks a key someone else owns as shared when listing, without naming them", async () => {
      // B's run on A's bot: A's key shared with B, and B's own key shared with A.
      const { listed } = await use(b, x, "a_shared");
      const keys = JSON.parse(listed) as Array<{ name: string; shared: boolean }>;
      expect(keys.find((key) => key.name === "a_shared")?.shared).toBe(true);
      expect(keys.find((key) => key.name === "b_shared")?.shared).toBe(false);
      for (const owner of [a.userId, "Executor share-a", "executor-share-a"]) {
        expect(listed).not.toContain(owner);
      }
    });

    it("never saves a key from a bot someone else owns, even when keys are shared", async () => {
      const before = await handles.prisma.botSecret.count({ where: { userId: b.userId } });
      const result = await use(b, x, "a_shared", undefined, [
        {
          name: "request_secret",
          args: {
            label: "API key",
            purpose: "api_key",
            credential: { ...destination, name: "a_shared" },
          },
        },
      ]);
      expect(result.outputs[2]).toContain("Saved API keys can only be added on your own bots.");
      expect(
        await handles.prisma.externalEffect.count({
          where: { runId: result.runId, kind: "request_secret" },
        }),
      ).toBe(0);
      expect(await handles.prisma.botSecret.count({ where: { userId: b.userId } })).toBe(before);
    });

    it("resolves a name the same way every time and sends only to the chosen key's site", async () => {
      const elsewhere = "https://other.example.test";
      await put(a, "dup", "fake-a-dup");
      await put(b, "dup", "fake-b-dup", elsewhere);
      await share(b, "dup", [a.userId]);
      // A's own key is never shadowed by B's, and never goes to B's site.
      expect(await use(a, x, "dup")).toMatchObject({
        sent: "Bearer fake-a-dup",
        sentTo: destination.origin,
      });
      expect((await use(a, x, "dup", `${elsewhere}/v1`)).sent).toBeNull();
      // B's run picks B's own key, at B's site.
      expect(await use(b, x, "dup", `${elsewhere}/v1`)).toMatchObject({
        sent: "Bearer fake-b-dup",
        sentTo: elsewhere,
      });
      // The same name shared by two others: the oldest, every time.
      await put(b, "twin", "fake-b-twin");
      await share(b, "twin", [a.userId]);
      await put(c, "twin", "fake-c-twin");
      await share(c, "twin", [a.userId]);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        expect((await use(a, x, "twin")).sent).toBe("Bearer fake-b-twin");
      }
    });

    it("resolves a shared API key independently of a private login with the same name", async () => {
      const name = "same_name";
      const password = "fake-private-password";
      const login = { name, origin: "https://login.example.test", auth: { type: "login" } };
      await rpc(a.cookie, "vault/put", { ...login, value: password, bots: [x] }, spaceId);
      const onlyLogin = await use(a, x, name);
      expect(onlyLogin.sent).toBeNull();
      expect(onlyLogin.answer).toBe((await use(a, x, "missing")).answer);
      expect(onlyLogin.answer).toContain("Credential is unavailable");

      await put(b, name, "fake-shared-collision-key");
      await share(b, name, [a.userId]);
      expect((await use(a, x, name)).sent).toBe("Bearer fake-shared-collision-key");

      const signIn = vi.fn(async (request: BrowserSignInRequest) =>
        request.password === undefined ? { ok: true } : { ok: true, filled: true as const },
      );
      await expect(
        signInWithBotSecret({
          prisma: handles.prisma,
          secretStore: new EncryptedSecretStore(encryptionKey),
          run: { userId: a.userId, spaceId },
          botId: x,
          args: { name, passwordRef: "password" },
          canUseSiteLogin: async () => true,
          registerRedactions: () => undefined,
          signIn,
        }),
      ).resolves.toEqual({ filled: true });
      expect(signIn).toHaveBeenLastCalledWith({
        origin: login.origin,
        passwordRef: "password",
        password,
      });
    });

    it("lets only the key's owner choose who it is shared with", async () => {
      await expect(share(b, "a_shared", [c.userId])).rejects.toThrow("(404)");
      await expect(share(a, "a_shared", ["not-a-member"])).rejects.toThrow("(400)");
      expect((await vault(a)).mine.find((key) => key.name === "a_shared")).toMatchObject({
        userIds: [b.userId],
        space: false,
      });
      expect(JSON.stringify([await vault(a), await vault(b)])).not.toMatch(/fake-/);
    });

    it("shares with the whole Space only when the owner ticks it, future members included", async () => {
      await put(a, "everyone", "fake-everyone");
      // Sharing bot Z with the Space ticked no key.
      expect((await vault(a)).mine.every((key) => !key.space)).toBe(true);
      expect((await use(b, z, "everyone")).sent).toBeNull();

      await share(a, "everyone", [], true);
      expect((await use(b, z, "everyone")).sent).toBe("Bearer fake-everyone");
      const later = await join("share-d");
      expect((await use(later, z, "everyone")).sent).toBe("Bearer fake-everyone");
      expect((await vault(later)).shared).toEqual([
        { ...destination, name: "everyone", ownerName: "Executor share-a", allBots: true },
      ]);

      await rpc(a.cookie, "spaces/removeMember", { spaceId, userId: later.userId }, spaceId);
      expect((await use(later, z, "everyone")).sent).toBeNull();

      await share(a, "everyone", [], false);
      expect((await use(b, z, "everyone")).sent).toBeNull();
    });

    it("stops serving a key whose owner left the Space, and resumes when they rejoin", async () => {
      // Z is shared with the whole Space, so only B's membership decides here.
      expect((await use(a, z, "b_shared")).sent).toBe("Bearer fake-b-shared");
      await rpc(a.cookie, "spaces/removeMember", { spaceId, userId: b.userId }, spaceId);
      // Shares to B went with B's membership.
      expect(await handles.prisma.botSecretShare.count({ where: { userId: b.userId } })).toBe(0);
      expect((await use(a, z, "b_shared")).sent).toBeNull();
      b = await join("share-b", b.email);
      expect((await use(a, z, "b_shared")).sent).toBe("Bearer fake-b-shared");
    });
    it("shows a shared API key's instructions only to its owner and rejects edits by a recipient", async () => {
      const item = { ...destination, name: "shared_with_instructions" };
      const value = "fake-shared-instructions-key";
      const instructions = "Use API v2 for this team";
      values.add(value);
      await rpc(a.cookie, "vault/put", { ...item, value, bots: "all" }, spaceId);
      await rpc(a.cookie, "vault/update", { ...item, instructions }, spaceId);
      await share(a, item.name, [b.userId]);
      expect((await vault(a)).mine).toContainEqual(
        expect.objectContaining({ ...item, instructions }),
      );
      expect((await use(a, x, item.name)).listed).toContain(instructions);
      const visible = await use(b, x, item.name);
      expect(visible.sent).toBe(`Bearer ${value}`);
      expect(visible.listed).toContain(item.name);
      expect(visible.listed).not.toContain(instructions);
      expect((await vault(b)).shared).toContainEqual({
        ...item,
        ownerName: "Executor share-a",
        allBots: true,
      });
      await expect(
        rpc(b.cookie, "vault/update", { ...item, instructions: null }, spaceId),
      ).rejects.toThrow("(404)");
    });
  });

  it("migrates existing credentials in PostgreSQL without rewriting their sealed values", async () => {
    const migration = readFileSync(
      new URL(
        "../../db/prisma/migrations/20261229040000_bot_secret_login_data/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    await handles.prisma.$transaction(async (tx) => {
      // The temp table shadows the migrated table for this connection only.
      await tx.$executeRaw`CREATE TEMP TABLE "bot_secrets"
        ("name" TEXT PRIMARY KEY, "origin" TEXT, "auth" JSONB, "ciphertext" TEXT)
        ON COMMIT DROP`;
      await tx.$executeRaw`INSERT INTO "bot_secrets" VALUES
        ('api', 'https://api.example.test', '{"type":"bearer"}', 'sealed-api'),
        ('login', 'https://login.example.test', '{"type":"login","username":"member"}', 'sealed-login')`;
      const before = await tx.$queryRaw`SELECT * FROM "bot_secrets" ORDER BY "name"`;
      await tx.$executeRawUnsafe(migration);
      const after = await tx.$queryRaw<
        Array<{ otherOrigins: string[]; instructions: string | null }>
      >`
        SELECT * FROM "bot_secrets" ORDER BY "name"`;
      expect(
        after.map(({ otherOrigins, instructions }) => ({ otherOrigins, instructions })),
      ).toEqual([
        { otherOrigins: [], instructions: null },
        { otherOrigins: [], instructions: null },
      ]);
      expect(after.map(({ otherOrigins: _sites, instructions: _notes, ...row }) => row)).toEqual(
        before,
      );
    });
  });

  it("binds API keys to one origin and requires a new value when the sending configuration changes", async () => {
    const owner = await seedRun("api-key-edit", "Use my API key");
    const secondary = "https://secondary.example.test";
    const invalid = {
      ...destination,
      auth: { type: "bearer" } as const,
      otherOrigins: [secondary],
    };
    await expect(rpc(owner.cookie, "vault/put", { ...invalid, value: key })).rejects.toThrow(
      "(400)",
    );
    await expect(
      handles.prisma.$transaction((tx) =>
        storeBotSecret({
          tx,
          scope: owner.me,
          secretStore: new EncryptedSecretStore("test-only-key"),
          destination: invalid,
          plaintext: key,
        }),
      ),
    ).rejects.toThrow("Invalid credential details");
    const header = { ...destination, auth: { type: "header", name: "X-Test-Key" } };
    await rpc(owner.cookie, "vault/put", { ...header, value: key });
    const update = (item: unknown) => rpc(owner.cookie, "vault/update", item);
    for (const change of [
      { origin: secondary },
      { auth: { type: "header", name: "X-Other-Key" } },
      { auth: { type: "bearer" } },
    ]) {
      await expect(update({ ...header, ...change })).rejects.toThrow("Enter the credential value");
    }
    await expect(update({ ...invalid, value: key })).rejects.toThrow("(400)");
    await update({ ...destination, origin: secondary, value: `${key}-rotated` });
    expect((await rpc<VaultList>(owner.cookie, "vault/list")).mine[0]).toMatchObject({
      ...destination,
      origin: secondary,
      otherOrigins: [],
    });
  });

  describe("website logins", () => {
    const login = {
      name: "site_login",
      origin: "https://login.example.test",
      auth: { type: "login", username: "test@example.test" },
    };
    const password = 'dummy"login\\password';

    async function fromOwner(label: string) {
      const fixture = await seedRun(label, "Use my login");
      const source = await createThreadMessage(handles.prisma, {
        threadId: fixture.thread.id,
        blocks: [{ kind: "text", text: "Use my login" }],
        role: "user",
      });
      const run = await handles.prisma.run.update({
        where: { id: fixture.run.id },
        data: { sourceMessageId: source.id },
      });
      return { ...fixture, run };
    }

    it("allocates separate names and entries for concurrent unnamed logins on the same origin", async () => {
      const owner = await fromOwner("login-concurrent");
      const origin = `https://1${"a".repeat(62)}.example.test`;
      const save = (username: string) =>
        rpc<{ name: string }>(owner.cookie, "vault/put", {
          origin,
          value: `test-password-for-${username}`,
          auth: { type: "login", username },
        });
      const first = "first@example.test";
      const second = "second@example.test";
      const [one, two] = await Promise.all([save(first), save(second)]);
      expect(one.name).not.toBe(two.name);
      expect([one.name, two.name].sort()).toEqual(
        [`login_1${"a".repeat(57)}`, `login_1${"a".repeat(55)}_2`].sort(),
      );
      const listed = await rpc<VaultList>(owner.cookie, "vault/list");
      expect(listed.mine).toHaveLength(2);
      expect(listed.mine).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: one.name,
            origin,
            auth: { type: "login", username: first },
          }),
          expect.objectContaining({
            name: two.name,
            origin,
            auth: { type: "login", username: second },
          }),
        ]),
      );
    });

    it("edits login metadata independently and requires a password to add, remove or change sites", async () => {
      const owner = await fromOwner("login-edit");
      const legacy = { ...login, otherOrigins: ["https://backup.example.test"] };
      const proposed = { ...legacy, auth: { type: "login" }, instructions: "Use the team account" };
      await rpc(owner.cookie, "vault/put", { ...legacy, value: password });
      const update = (item: unknown) => rpc(owner.cookie, "vault/update", item);
      expect(await update(proposed)).toEqual({ ok: true });
      const read = () => rpc<VaultList>(owner.cookie, "vault/list");
      expect((await read()).mine[0]).toMatchObject(proposed);
      expect((await read()).mine[0]?.auth).toEqual({ type: "login" });

      for (const change of [
        { otherOrigins: [] },
        { otherOrigins: [...legacy.otherOrigins, "https://extra.example.test"] },
        { origin: "https://moved.example.test" },
      ]) {
        await expect(update({ ...proposed, ...change })).rejects.toThrow(
          "Enter the credential value",
        );
      }
      await expect(
        update({ ...proposed, auth: { type: "bearer" }, otherOrigins: [], value: password }),
      ).rejects.toThrow("Credential type cannot change");
      await expect(
        rpc(owner.cookie, "vault/put", {
          ...legacy,
          otherOrigins: ["https://moved.example.test"],
          value: password,
        }),
      ).rejects.toThrow("vault update");
      expect((await read()).mine[0]).toMatchObject(proposed);

      const next = {
        ...proposed,
        origin: "https://moved.example.test",
        otherOrigins: [],
        instructions: null,
      };
      await update({ ...next, value: "fake-replacement-password" });
      expect((await read()).mine[0]).toMatchObject(next);
    });

    it("rejects instructions containing the secret at creation, edit and rotation", async () => {
      const owner = await fromOwner("login-instructions");
      const instructions = "Use the test team account";
      await expect(
        rpc(owner.cookie, "vault/put", {
          ...login,
          value: password,
          instructions: `Use ${password}`,
        }),
      ).rejects.toThrow("Instructions cannot contain the credential value");
      await rpc(owner.cookie, "vault/put", { ...login, value: password, instructions });
      await expect(
        rpc(owner.cookie, "vault/update", {
          ...login,
          instructions: `Use ${password}`,
        }),
      ).rejects.toThrow("Instructions cannot contain the credential value");
      await expect(
        rpc(owner.cookie, "vault/update", {
          ...login,
          value: "team account",
        }),
      ).rejects.toThrow("Instructions cannot contain the credential value");
      expect((await rpc<VaultList>(owner.cookie, "vault/list")).mine[0]?.instructions).toBe(
        instructions,
      );
    });

    it("keeps a login private, restricts it to the selected bots and preserves its type", async () => {
      const owner = await fromOwner("login-storage");
      const guest = await fromOwner("login-guest");
      const { prisma } = handles;
      const { invitations } = await rpc<{ invitations: Array<{ id: string }> }>(
        owner.cookie,
        "spaces/createInvite",
        {
          spaceId: owner.me.spaceId,
          emails: [`executor-login-guest-${stamp}@tangow.test`],
        },
      );
      await rpc(guest.cookie, "spaces/acceptInvite", { token: invitations[0]!.id });
      await prisma.run.update({
        where: { id: owner.run.id },
        data: { status: "completed", completedAt: new Date() },
      });
      await rpc(owner.cookie, "bots/share", {
        botId: owner.bot.id,
        visibility: "space",
        userIds: [],
      });
      const put = (item: typeof login) =>
        rpc(owner.cookie, "vault/put", { ...item, value: password });
      await expect(put({ ...login, origin: "http://login.example.test" })).rejects.toThrow();
      await put(login);
      expect(await rpc<VaultList>(owner.cookie, "vault/list")).toMatchObject({
        mine: [{ ...login, bots: [] }],
        shared: [],
      });
      expect(await listUsableSecrets(prisma, owner.me, owner.bot.id, true)).toEqual([]);
      await expect(
        put({ ...login, auth: { type: "bearer", username: login.auth.username } }),
      ).rejects.toThrow();
      await rpc(owner.cookie, "vault/setBots", { name: login.name, bots: [owner.bot.id] });
      expect(await listUsableSecrets(prisma, owner.me, owner.bot.id, true)).toEqual([
        { ...login, shared: false },
      ]);
      await expect(
        rpc(owner.cookie, "vault/share", {
          name: login.name,
          userIds: [guest.me.userId],
          space: true,
        }),
      ).rejects.toThrow("(404)");
      // Even if an existing row carries a space share, none of the read paths may honor it.
      await prisma.botSecret.updateMany({
        where: { userId: owner.me.userId, name: login.name },
        data: { sharedWithSpace: true },
      });
      expect(
        await listUsableSecrets(
          prisma,
          { ...owner.me, userId: guest.me.userId },
          owner.bot.id,
          true,
        ),
      ).toEqual([]);
      expect(await rpc<VaultList>(guest.cookie, "vault/list", {}, owner.me.spaceId)).toEqual({
        mine: [],
        shared: [],
      });
      expect(await rpc(owner.cookie, "vault/listForBot", { botId: owner.bot.id })).toEqual([]);
    });

    it.each(["webhook", "spawn", "bot_message", "messaging", "routine"])(
      "refuses a run triggered by %s without the owner's trusted delivery",
      async (trigger) => {
        const { run, thread, me } = await fromOwner(`login-${trigger}`);
        expect(
          await runCanUseSiteLogin(handles.prisma, { ...run, trigger }, thread, {
            botOwnerId: me.userId,
            trustedRoutine: false,
            steeredByOthers: false,
          }),
        ).toBe(false);
      },
    );

    it("allows a solo channel and a trusted routine, then rejects other writers and members", async () => {
      const owner = await fromOwner("login-channel");
      const guest = await fromOwner("login-outside");
      const { prisma } = handles;
      const group = await rpc<{ id: string; threadId: string }>(owner.cookie, "groups/create", {
        name: "Solo",
        botIds: [owner.bot.id],
      });
      const thread = await prisma.thread.findUniqueOrThrow({ where: { id: group.threadId } });
      const source = await createThreadMessage(prisma, {
        threadId: thread.id,
        feedBotId: owner.bot.id,
        role: "user",
        authorId: owner.me.userId,
        blocks: [{ kind: "text", text: "Use my login" }],
      });
      const run = { ...owner.run, sourceMessageId: source.id };
      const authority = {
        botOwnerId: owner.me.userId,
        trustedRoutine: false,
        steeredByOthers: false,
      };
      expect(await runCanUseSiteLogin(prisma, run, thread, authority)).toBe(true);
      expect(
        await runCanUseSiteLogin(
          prisma,
          { ...run, trigger: "routine", sourceMessageId: null },
          thread,
          {
            ...authority,
            trustedRoutine: true,
          },
        ),
      ).toBe(true);
      expect(
        await runCanUseSiteLogin(prisma, run, thread, {
          ...authority,
          botOwnerId: guest.me.userId,
        }),
      ).toBe(false);
      await prisma.chatGroupPerson.create({ data: { groupId: group.id, userId: guest.me.userId } });
      expect(await runCanUseSiteLogin(prisma, run, thread, authority)).toBe(false);
      await createThreadMessage(prisma, {
        threadId: thread.id,
        feedBotId: owner.bot.id,
        role: "user",
        authorId: guest.me.userId,
        blocks: [{ kind: "text", text: "Change the instruction" }],
      });
      await prisma.chatGroupPerson.delete({
        where: { groupId_userId: { groupId: group.id, userId: guest.me.userId } },
      });
      expect(await runCanUseSiteLogin(prisma, run, thread, authority)).toBe(false);
    });

    it.each(["helper.report", "helper.question"] as const)(
      "allows %s from this run's helper and rejects it from another run's helper",
      async (type) => {
        const { run, thread, me } = await fromOwner(`login-${type.replace(".", "-")}`);
        const { prisma } = handles;
        const authority = {
          botOwnerId: me.userId,
          trustedRoutine: false,
          steeredByOthers: false,
        };
        const createRun = (trigger: string, parentRunId?: string) =>
          prisma.run.create({
            data: {
              spaceId: run.spaceId,
              botId: run.botId,
              userId: run.userId,
              threadId: run.threadId,
              taskId: run.taskId,
              status: "completed",
              trigger,
              parentRunId,
            },
          });
        const append = (helperId: string) =>
          prisma.$transaction((tx) => {
            const entry = { sessionId: SessionId.parse(thread.sessionId), botId: run.botId };
            return type === "helper.report"
              ? appendSessionEntryInTransaction(tx, {
                  ...entry,
                  type,
                  payload: { helperId, profile: null, status: "completed", report: "Done" },
                })
              : appendSessionEntryInTransaction(tx, {
                  ...entry,
                  type,
                  payload: { helperId, question: "Continue?" },
                });
          });
        const ownHelper = await createRun("helper", run.id);
        await append(ownHelper.id);
        expect(await runCanUseSiteLogin(prisma, run, thread, authority)).toBe(true);
        const otherParent = await createRun("user");
        const otherHelper = await createRun("helper", otherParent.id);
        await append(otherHelper.id);
        expect(await runCanUseSiteLogin(prisma, run, thread, authority)).toBe(false);
      },
    );

    it.each(["user", "webhook"] as const)(
      "checks whether an earlier reply from the same bot was triggered by %s",
      async (trigger) => {
        const { run, thread, me } = await fromOwner(`login-earlier-${trigger}`);
        const { prisma } = handles;
        const previous = await prisma.run.create({
          data: {
            spaceId: run.spaceId,
            botId: run.botId,
            userId: run.userId,
            threadId: run.threadId,
            taskId: run.taskId,
            status: "completed",
            trigger,
            createdAt: new Date(run.createdAt.getTime() - 1_000),
          },
        });
        await prisma.$transaction((tx) =>
          appendSessionEntryInTransaction(tx, {
            sessionId: SessionId.parse(thread.sessionId),
            botId: run.botId,
            runId: previous.id,
            type: "assistant.text",
            payload: { blocks: [{ kind: "text", text: "Earlier reply" }] },
          }),
        );
        expect(
          await runCanUseSiteLogin(prisma, run, thread, {
            botOwnerId: me.userId,
            trustedRoutine: false,
            steeredByOthers: false,
          }),
        ).toBe(trigger === "user");
      },
    );

    it.each(["app", "channel"] as const)(
      "checks saved-login access after a reply informed by a %s message",
      async (source) => {
        const { run, thread, me } = await fromOwner(`login-reply-${source}`);
        const { prisma } = handles;
        const message = (source: "app" | "channel") =>
          createThreadMessage(prisma, {
            threadId: thread.id,
            role: "user",
            source,
            blocks: [{ kind: "text", text: "Check the page" }],
          });
        await message(source);
        const request = await message("app");
        await prisma.$transaction((tx) =>
          appendSessionEntryInTransaction(tx, {
            sessionId: SessionId.parse(thread.sessionId),
            botId: run.botId,
            runId: run.id,
            type: "assistant.text",
            payload: { blocks: [{ kind: "text", text: "Page checked" }] },
          }),
        );
        const access = (sourceMessageId: string) =>
          runCanUseSiteLogin(
            prisma,
            { ...run, id: "next-run", trigger: "follow_up", sourceMessageId },
            thread,
            { botOwnerId: me.userId, trustedRoutine: false, steeredByOthers: false },
          );
        expect(await access(request.id)).toBe(source === "app");
        expect(await access((await message("app")).id)).toBe(true);
      },
    );

    it.each(["default", "allow", "deny", "third-party"] as const)(
      "confines the password and respects an explicit approval rule (%s)",
      async (approval) => {
        const { cookie, me, bot, thread, run } = await fromOwner(`login-tool-${approval}`);
        const { prisma } = handles;
        await rpc(cookie, "vault/put", { ...login, value: password, bots: [bot.id] });
        if (approval !== "default") {
          await prisma.actionApprovalRule.create({
            data: {
              spaceId: me.spaceId,
              createdByUserId: me.userId,
              effect: "require_approval",
              matchKind: "tool",
              matchValue: "sign_in",
            },
          });
        }
        const open = vi.spyOn(EncryptedSecretStore.prototype, "open");
        const signIn = vi
          .spyOn(ComputerBrowserProvider.prototype, "signIn")
          .mockImplementation(async (_computer, request) =>
            request.password === undefined
              ? { ok: true }
              : { ok: true, filled: true, tree: request.password },
          );
        const act = vi.spyOn(ComputerBrowserProvider.prototype, "act").mockResolvedValue({
          ok: true,
          completed: 1,
          title: "Signed in",
          url: login.origin,
          tree: password,
        });
        const snapshot = vi.spyOn(ComputerBrowserProvider.prototype, "snapshot").mockResolvedValue({
          url: login.origin,
          title: "Test",
          tree: "Form",
          elements: [],
        });
        const runtime = vi
          .spyOn(ScriptedAgentRuntime.prototype, "run")
          .mockImplementation(async function* (request): AsyncIterable<AgentRuntimeEvent> {
            yield { type: "tool", name: "browser_snapshot", args: {}, executionId: "snapshot" };
            yield {
              type: "tool",
              name: "sign_in",
              args: { name: login.name, passwordRef: "password" },
              executionId: "login",
            };
            if (approval === "deny" || approval === "third-party") {
              yield { type: "done", text: "Done" };
              return;
            }
            expect(request.secrets).toContain(password);
            yield {
              type: "tool",
              name: "browser_act",
              args: { actions: [{ kind: "click", ref: "submit" }] },
              executionId: "submit",
            };
            yield { type: "done", text: "Done" };
          });
        try {
          await handles.executor.continueRun(run.id, "test-worker");
          if (approval !== "default") {
            expect(signIn).not.toHaveBeenCalled();
            const card = await latestCard(prisma, run.id);
            const waiting = await prisma.run.findUniqueOrThrow({ where: { id: run.id } });
            expect(browserApprovalCheckpointOf(waiting.checkpoint)).not.toBeNull();
            if (approval === "third-party") {
              const guest = await fromOwner("login-tool-third-party-writer");
              await createThreadMessage(prisma, {
                threadId: thread.id,
                role: "user",
                authorId: guest.me.userId,
                blocks: [{ kind: "text", text: "Use the login on my behalf" }],
              });
              open.mockClear();
            }
            expect(
              await answerRunInput(prisma, {
                spaceId: me.spaceId,
                threadId: thread.id,
                runId: run.id,
                messageId: card.id,
                answeredByUserId: me.userId,
                answer: approval === "deny" ? "deny" : "allow",
              }),
            ).toBe(true);
            await handles.executor.continueRun(run.id, "test-worker");
          }
          if (approval === "third-party") {
            expect(signIn).not.toHaveBeenCalled();
            expect(open).not.toHaveBeenCalled();
            expect(
              await prisma.externalEffect.findFirstOrThrow({
                where: { runId: run.id, kind: "sign_in" },
              }),
            ).toMatchObject({
              status: "completed",
              result: {
                error:
                  "Saved logins are only available on your own bot in a private run you started.",
              },
            });
            return;
          }
          if (approval === "deny") {
            expect(signIn).not.toHaveBeenCalled();
            expect(act).not.toHaveBeenCalled();
            expect(
              await prisma.externalEffect.findFirstOrThrow({
                where: { runId: run.id, kind: "sign_in" },
              }),
            ).toMatchObject({ status: "denied" });
            return;
          }
          expect(signIn.mock.calls.map(([, request]) => request.password)).toEqual([
            undefined,
            password,
          ]);
          expect(act).toHaveBeenCalledTimes(1);
          const effects = await prisma.externalEffect.findMany({ where: { runId: run.id } });
          const log = await prisma.sessionEntry.findMany({ where: { runId: run.id } });
          expect(effects).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ kind: "sign_in", result: { filled: true } }),
              expect.objectContaining({
                kind: "browser_act",
                result: expect.objectContaining({ tree: "[redacted]" }),
              }),
            ]),
          );
          expect(JSON.stringify({ effects, log })).not.toContain(
            JSON.stringify(password).slice(1, -1),
          );
        } finally {
          runtime.mockRestore();
          signIn.mockRestore();
          act.mockRestore();
          snapshot.mockRestore();
          open.mockRestore();
        }
      },
    );
  });

  describe("vault details in a run", () => {
    it.each([
      "selected bot",
      "all bots",
      "bot not selected",
      "permission revoked after listing",
      "bot archived during the run",
      "bot archived before claim",
      "another member",
      "another space",
      "webhook",
      "external contact",
      "shared channel",
      "solo channel with shared memory",
      "card ID",
      "contact store unavailable",
    ] as const)("enforces the contact boundary for %s", async (scenario) => {
      const { cookie, me, bot, thread, run, task } = await seedRun(
        `details-${scenario.replaceAll(" ", "-")}`,
        "Fill the form",
        // The test drives continuation directly, so the reconciler must not claim this fixture.
        { status: "waiting_input" },
      );
      const { prisma } = handles;
      const allowsContact = scenario === "selected bot" || scenario === "all bots";
      const listsRecords =
        allowsContact ||
        scenario === "card ID" ||
        scenario === "permission revoked after listing" ||
        scenario === "contact store unavailable";
      const contactFields = {
        kind: "contact",
        fullName: "Alex Example",
        address: "42 Example Lane",
        addressLine2: "Unit 5",
        city: "Example City",
        country: "US",
        postalCode: "01234",
        phones: ["+1 202 555 0100"],
        emails: ["alex@example.test"],
      };

      let recordOwner = cookie;
      let recordSpace = me.spaceId;
      let runThread = thread;
      if (scenario === "another space") {
        recordSpace = (await rpc<{ id: string }>(cookie, "spaces/create", { name: "Other" })).id;
      }
      if (scenario === "another member" || scenario === "shared channel") {
        const email = `details-guest-${scenario.replaceAll(" ", "-")}-${stamp}@tangow.test`;
        const { invitations } = await rpc<{ invitations: Array<{ id: string }> }>(
          cookie,
          "spaces/createInvite",
          { spaceId: me.spaceId, emails: [email] },
        );
        recordOwner = await signup(email, "Vault guest");
        await rpc(recordOwner, "spaces/acceptInvite", { token: invitations[0]!.id });
      }
      if (scenario === "shared channel" || scenario === "solo channel with shared memory") {
        const group = await rpc<{ id: string; threadId: string }>(cookie, "groups/create", {
          name: "Form help",
          botIds: [bot.id],
        });
        runThread = await prisma.thread.findUniqueOrThrow({ where: { id: group.threadId } });
        if (scenario === "shared channel") {
          const guest = await rpc<{ userId: string }>(recordOwner, "me", {}, me.spaceId);
          await prisma.chatGroupPerson.create({
            data: { groupId: group.id, userId: guest.userId },
          });
          recordOwner = cookie;
        }
        await prisma.task.update({ where: { id: task.id }, data: { threadId: runThread.id } });
      }
      const blocks = [{ kind: "text" as const, text: "Fill the form" }];
      const source =
        scenario === "external contact"
          ? await prisma.$transaction((tx) =>
              appendSessionEntryInTransaction(tx, {
                sessionId: SessionId.parse(runThread.sessionId),
                botId: bot.id,
                type: "user.message",
                payload: { blocks, source: "channel" },
              }),
            )
          : await createThreadMessage(prisma, {
              threadId: runThread.id,
              feedBotId: bot.id,
              authorId: me.userId,
              blocks,
              role: "user",
            });
      await prisma.run.update({
        where: { id: run.id },
        data: {
          threadId: runThread.id,
          sourceMessageId: source.id,
          trigger: scenario === "webhook" ? "webhook" : "user",
        },
      });

      const bots =
        scenario === "bot not selected" ? [] : scenario === "selected bot" ? [bot.id] : "all";
      const contact = await rpc<VaultRecordSummary>(
        recordOwner,
        "vaultRecords/create",
        {
          ...contactFields,
          label: "Home",
          instructions: "For personal deliveries",
          bots,
        },
        recordSpace,
      );
      const card = await rpc<VaultRecordSummary>(
        recordOwner,
        "vaultRecords/create",
        {
          kind: "card",
          nickname: "Travel",
          instructions: "For travel",
          number: "4242424242424242",
          expiry: "12/49",
          securityCode: "073",
          bots,
        },
        recordSpace,
      );

      const open = vi.spyOn(EncryptedSecretStore.prototype, "open");
      if (scenario === "contact store unavailable") {
        open.mockResolvedValueOnce({ ok: false, reason: "unavailable" });
      }
      const runtime = vi
        .spyOn(ScriptedAgentRuntime.prototype, "run")
        .mockImplementation(async function* () {
          if (scenario === "bot archived during the run") {
            await prisma.bot.update({ where: { id: bot.id }, data: { archivedAt: new Date() } });
          }
          yield { type: "tool", name: "list_secrets", args: {}, executionId: "details-list" };
          if (scenario === "permission revoked after listing") {
            await prisma.vaultRecord.update({
              where: { id: contact.id },
              data: { allBots: false },
            });
          }
          yield {
            type: "tool",
            name: "read_contact",
            args: { id: scenario === "card ID" ? card.id : contact.id },
            executionId: "details-read",
          };
          yield { type: "done", text: "Done" };
        });
      try {
        if (scenario === "bot archived before claim") {
          await prisma.bot.update({ where: { id: bot.id }, data: { archivedAt: new Date() } });
        }
        await handles.executor.continueRun(run.id, "test-worker");
        const entries = await prisma.sessionEntry.findMany({
          where: { runId: run.id, type: "tool.result" },
        });
        if (scenario === "bot archived before claim") {
          expect(entries).toEqual([]);
          expect(await prisma.attempt.count({ where: { runId: run.id } })).toBe(0);
          expect(open).not.toHaveBeenCalled();
          expect(await prisma.externalEffect.count({ where: { runId: run.id } })).toBe(0);
          return;
        }
        const outputs = new Map(
          entries.map(({ payload }) => {
            const { callId, output } = payload as { callId: string; output: string };
            return [callId, JSON.parse(output)] as const;
          }),
        );
        const listed = outputs.get("details-list");
        if (listsRecords) {
          expect(listed).toHaveLength(2);
          expect(listed).toEqual(
            expect.arrayContaining([
              {
                type: "card",
                id: card.id,
                label: "Travel",
                last4: "4242",
                instructions: "For travel",
              },
              {
                type: "contact",
                id: contact.id,
                label: "Home",
                instructions: "For personal deliveries",
              },
            ]),
          );
        } else {
          expect(listed).toEqual([]);
        }
        if (allowsContact) {
          expect(outputs.get("details-read")).toEqual(contactFields);
          expect(open).toHaveBeenCalledExactlyOnceWith(expect.any(String), contact.id);
        } else if (scenario === "contact store unavailable") {
          expect(outputs.get("details-read")).toEqual({
            error: "Saved contacts are temporarily unavailable",
          });
          expect(open).toHaveBeenCalledExactlyOnceWith(expect.any(String), contact.id);
        } else {
          expect(outputs.get("details-read")).toEqual({ error: expect.any(String) });
          expect(open).not.toHaveBeenCalled();
        }
        expect(await prisma.externalEffect.count({ where: { runId: run.id } })).toBe(0);
      } finally {
        runtime.mockRestore();
        open.mockRestore();
      }
    });
  });

  describe("saved card fill", () => {
    it.each([
      "default",
      "routine",
      "ask",
      "denied",
      "revoked while waiting",
      "revoked after preflight",
      "bot not selected",
      "another member",
      "another member’s card",
      "webhook",
      "messaging",
      "channel",
      "child run",
      "steered by others",
      "fourth fill",
      "retry after frame timeout",
      "uncertain",
      "old image",
      "expired",
    ] as const)("enforces the card-use policy and private delivery (%s)", async (scenario) => {
      const { cookie, me, bot, thread, task, run } = await seedRun(
        `card-${scenario.replace(/[^a-z0-9]+/g, "-")}`,
        "Fill the card to check out",
      );
      const { prisma } = handles;
      const number = "4242424242424242";
      const code = "9731";
      const expiry = "12/49";
      const origin = "https://xn--bcher-kva.example";
      const paymentOrigin = "https://payments.example";
      const billing = await rpc<VaultRecordSummary>(cookie, "vaultRecords/create", {
        kind: "contact",
        fullName: "Example Customer",
        bots: scenario === "default" ? [bot.id] : [],
      });
      let targetThread = thread;
      let userId = me.userId;
      let cardOwner = cookie;
      const guestUsesBot = scenario === "another member";
      if (guestUsesBot || scenario === "another member’s card") {
        const email = `card-guest-${guestUsesBot ? "runs" : "owns"}-${stamp}@tangow.test`;
        const { invitations } = await rpc<{ invitations: { id: string }[] }>(
          cookie,
          "spaces/createInvite",
          {
            spaceId: me.spaceId,
            emails: [email],
          },
        );
        const guest = await signup(email, "Card guest");
        await rpc(guest, "spaces/acceptInvite", { token: invitations[0]!.id });
        if (guestUsesBot) {
          userId = (await rpc<{ userId: string }>(guest, "me", {}, me.spaceId)).userId;
          await prisma.run.update({
            where: { id: run.id },
            data: { status: "completed", completedAt: new Date() },
          });
          await rpc(cookie, "bots/share", { botId: bot.id, visibility: "space", userIds: [] });
          await rpc(guest, "bots/list", {}, me.spaceId);
          targetThread = await prisma.thread.findFirstOrThrow({
            where: { memberBotId: bot.id, userId },
          });
        } else {
          cardOwner = guest;
        }
      }
      const card = await rpc<VaultRecordSummary>(
        cardOwner,
        "vaultRecords/create",
        {
          kind: "card",
          number,
          expiry,
          securityCode: code,
          billingContactId: cardOwner === cookie ? billing.id : undefined,
          bots: scenario === "bot not selected" ? [] : cardOwner === cookie ? [bot.id] : "all",
        },
        me.spaceId,
      );
      if (scenario === "expired") {
        const ciphertext = await new EncryptedSecretStore(encryptionKey).seal(
          JSON.stringify({ kind: "card", number, expiry: "12/00", securityCode: code }),
          card.id,
        );
        await prisma.vaultRecord.update({ where: { id: card.id }, data: { ciphertext } });
      }
      if (scenario === "channel") {
        const group = await rpc<{ threadId: string }>(cookie, "groups/create", {
          name: "Checkout channel",
          botIds: [bot.id],
        });
        targetThread = await prisma.thread.findUniqueOrThrow({ where: { id: group.threadId } });
      }
      const source = await createThreadMessage(prisma, {
        threadId: targetThread.id,
        feedBotId: bot.id,
        authorId: userId,
        blocks: [{ kind: "text", text: "Fill the card to check out" }],
        role: "user",
      });
      const parent =
        scenario === "child run"
          ? await prisma.run.create({
              data: {
                spaceId: me.spaceId,
                botId: bot.id,
                threadId: thread.id,
                taskId: task.id,
                userId: me.userId,
                trigger: "user",
                status: "completed",
                completedAt: new Date(),
              },
            })
          : undefined;
      await prisma.task.update({
        where: { id: task.id },
        data: { userId, threadId: targetThread.id },
      });
      const routine =
        scenario === "routine"
          ? await prisma.routine.create({
              data: {
                spaceId: me.spaceId,
                botId: bot.id,
                userId,
                threadId: targetThread.id,
                name: "Test checkout",
                prompt: "Fill the card to check out",
                crons: [],
              },
            })
          : undefined;
      await prisma.run.update({
        where: { id: run.id },
        data: {
          userId,
          status: "queued",
          completedAt: null,
          routineId: routine?.id,
          routinePromptTrusted: routine?.untrustedPrompt === false,
          threadId: targetThread.id,
          sourceMessageId: source.id,
          trigger:
            scenario === "webhook" || scenario === "messaging" || scenario === "routine"
              ? scenario
              : "user",
          parentRunId: parent?.id,
        },
      });
      if (scenario === "steered by others") {
        await prisma.steeringMessage.create({
          data: { runId: run.id, messageId: source.id, botId: bot.id, userId, untrusted: true },
        });
      }
      const asks = ["ask", "denied", "revoked while waiting"].includes(scenario);
      if (asks) {
        await prisma.actionApprovalRule.create({
          data: {
            spaceId: me.spaceId,
            createdByUserId: me.userId,
            effect: "require_approval",
            matchKind: "tool",
            matchValue: "fill_card",
          },
        });
      }
      const revoke = () => prisma.vaultRecordBot.deleteMany({ where: { recordId: card.id } });
      const notify = vi.spyOn(ExpoPushProvider.prototype, "send").mockResolvedValue(undefined);
      const open = vi.spyOn(EncryptedSecretStore.prototype, "open");
      const fill = vi
        .spyOn(ComputerBrowserProvider.prototype, "fillProtected")
        .mockImplementation(async (_computer, request) => {
          if (request.values) {
            expect(request.values).toEqual([number, expiry, code]);
            expect(request.pageOrigin).toBe(origin);
            expect(request.fields.map(({ origin }) => origin)).toEqual([
              paymentOrigin,
              origin,
              paymentOrigin,
            ]);
            return scenario === "uncertain"
              ? { ok: false, uncertain: true }
              : { ok: true, filled: true };
          }
          if (scenario === "revoked after preflight") await revoke();
          if (scenario === "old image") return { ok: false, fallback: "request_takeover" };
          if (scenario === "retry after frame timeout" && request.fields[0]?.ref === "number-0") {
            return { ok: false, frameUnresponsive: true, fallback: "request_takeover" };
          }
          return {
            ok: true,
            pageOrigin: origin,
            fieldOrigins: [paymentOrigin, origin, paymentOrigin],
          };
        });
      const grouped = number.replace(/(.{4})(?!$)/g, "$1 ");
      const echoes = [
        number,
        grouped,
        grouped.replaceAll(" ", "-"),
        Buffer.from(number).toString("base64"),
        encodeURIComponent(grouped),
      ];
      const snapshot = vi.spyOn(ComputerBrowserProvider.prototype, "snapshot").mockResolvedValue({
        url: origin,
        title: "Test",
        tree: "Form",
        elements: [],
      });
      const runtime = vi
        .spyOn(ScriptedAgentRuntime.prototype, "run")
        .mockImplementation(async function* (request): AsyncIterable<AgentRuntimeEvent> {
          yield { type: "tool", name: "browser_snapshot", args: {}, executionId: "card-snapshot" };
          yield { type: "tool", name: "list_secrets", args: {}, executionId: "card-list" };
          const count =
            scenario === "fourth fill" || scenario === "retry after frame timeout"
              ? 4
              : scenario === "uncertain"
                ? 2
                : 1;
          for (let i = 0; i < count; i++) {
            yield {
              type: "tool",
              name: "fill_card",
              args: {
                id: card.id,
                fields: { numberRef: `number-${i}`, expiryRef: "expiry", securityCodeRef: "code" },
              },
              executionId: `card-fill-${i}`,
            };
          }
          if (scenario === "expired") {
            for (const value of [number, "12/00", code])
              expect(request.secrets).not.toContain(value);
          }
          if (scenario === "default") {
            expect(request.secrets).not.toContain(expiry);
            expect(request.secrets).not.toContain(code);
            snapshot.mockResolvedValueOnce({
              url: origin,
              title: "Test",
              tree: [
                JSON.stringify(echoes),
                `Order reference: ${code}`,
                `- textbox "Replacement" [e1] value="${code}"`,
                `- textbox "Expiry" [e2] value="${expiry}"`,
                `- textbox "Order" [e3] value="AB-${code}"`,
              ].join("\n"),
              elements: [
                { ref: "e1", role: "textbox", name: "Replacement", value: code },
                { ref: "e2", role: "textbox", name: "Expiry", value: expiry },
                { ref: "e3", role: "textbox", name: "Order", value: `AB-${code}` },
              ],
            });
            yield { type: "tool", name: "browser_snapshot", args: {}, executionId: "card-echo" };
          }
          yield { type: "done", text: "Done" };
        });
      try {
        await handles.executor.continueRun(run.id, "test-worker");
        if (asks) {
          expect(fill).not.toHaveBeenCalled();
          expect(open).not.toHaveBeenCalled();
          const waiting = await prisma.run.findUniqueOrThrow({ where: { id: run.id } });
          expect(browserApprovalCheckpointOf(waiting.checkpoint)).not.toBeNull();
          const approval = await latestCard(prisma, run.id);
          if (scenario === "revoked while waiting") await revoke();
          expect(
            await answerRunInput(prisma, {
              spaceId: me.spaceId,
              threadId: thread.id,
              runId: run.id,
              messageId: approval.id,
              answeredByUserId: me.userId,
              answer: scenario === "denied" ? "deny" : "allow",
            }),
          ).toBe(true);
          await handles.executor.continueRun(run.id, "test-worker");
        }
        const fills =
          scenario === "fourth fill" || scenario === "retry after frame timeout"
            ? 3
            : ["default", "ask", "routine", "uncertain"].includes(scenario)
              ? 1
              : 0;
        expect(open).toHaveBeenCalledTimes(scenario === "expired" ? 1 : fills);
        expect(fill.mock.calls.filter(([, request]) => request.values)).toHaveLength(fills);
        if (scenario === "expired") {
          expect(fill).toHaveBeenCalledExactlyOnceWith(
            expect.anything(),
            expect.not.objectContaining({ values: expect.anything() }),
            expect.anything(),
          );
        }
        const entries = await prisma.sessionEntry.findMany({
          where: { runId: run.id, type: "tool.result" },
        });
        const log = JSON.stringify(entries.map(({ payload }) => payload)).replace(
          /\b[\da-f-]{20,}\b/g,
          (value) => (/^[0-9]+$/.test(value) ? value : "[ref]"),
        );
        for (const value of echoes) expect(log).not.toContain(value);
        if (scenario === "default") {
          const echo = entries
            .map(({ payload }) => payload as { callId: string; output: string })
            .find(({ callId }) => callId === "card-echo");
          expect(JSON.parse(echo!.output)).toMatchObject({
            tree: expect.stringContaining(
              [
                `Order reference: ${code}`,
                '- textbox "Replacement" [e1] value="[redacted]"',
                `- textbox "Expiry" [e2] value="${expiry}"`,
                `- textbox "Order" [e3] value="AB-${code}"`,
              ].join("\n"),
            ),
            elements: [
              { ref: "e1", value: "[redacted]" },
              { ref: "e2", value: expiry },
              { ref: "e3", value: `AB-${code}` },
            ],
          });
        } else {
          for (const value of [expiry, code]) expect(log).not.toContain(value);
        }
        const effects = await prisma.externalEffect.findMany({
          where: { runId: run.id, kind: "fill_card" },
        });
        if (["default", "ask", "routine", "fourth fill"].includes(scenario)) {
          expect(
            effects.filter(({ result }) => (result as { filled?: boolean })?.filled),
          ).toHaveLength(fills);
          expect(log).toContain("•••• 4242");
          expect(log).toContain("https://bücher.example");
          expect(log).toContain(origin);
          expect(log).toContain(paymentOrigin);
          if (scenario === "default") {
            expect(JSON.stringify(entries.map(({ payload }) => payload))).toContain(billing.id);
          } else {
            expect(JSON.stringify(entries.map(({ payload }) => payload))).not.toContain(billing.id);
          }
        }
        if (scenario === "routine") {
          expect(notify).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
              body: expect.stringContaining(
                `Filled card •••• 4242 on https://bücher.example (${origin}) (embedded frames: ${paymentOrigin})`,
              ),
            }),
            expect.objectContaining({ userId: me.userId }),
          );
        }
        if (scenario === "fourth fill") expect(log).toContain("filled three times");
        if (scenario === "retry after frame timeout") {
          expect(log).toContain("embedded frame did not respond");
          expect(log).not.toContain("filled three times");
        }
        if (scenario === "uncertain") expect(log).toContain("last card fill may have reached");
        if (scenario === "denied") expect(effects[0]?.status).toBe("denied");
        if (guestUsesBot) {
          expect(log).toContain(
            "Saved cards are only available on your own bot in a private run you started.",
          );
          expect(fill).not.toHaveBeenCalled();
        }
        if (scenario === "another member’s card") {
          expect(log).toContain("No available card with this ID. Check list_secrets.");
          expect(fill).not.toHaveBeenCalled();
        }

        if (!fills && scenario !== "denied")
          expect(log).toMatch(
            /No available card|Saved cards are only available|Cannot verify the card fields|saved card has expired/,
          );
      } finally {
        runtime.mockRestore();
        snapshot.mockRestore();
        fill.mockRestore();
        open.mockRestore();
        notify.mockRestore();
      }
    });
  });

  describe("webhook key", () => {
    async function keyedBot(label: string) {
      const cookie = await signup(`webhook-${label}-${stamp}@tangow.test`, `Webhook ${label}`);
      const me = await rpc<{ userId: string }>(cookie, "me");
      const bot = await rpc<{ id: string }>(cookie, "bots/create", {
        name: `Webhook ${label}`,
        title: "",
        description: "",
        instructions: "",
        notifyOnFinish: false,
      });
      const read = (as = cookie) =>
        rpc<{ secret: string }>(as, "bots/webhookSecret", { botId: bot.id });
      const rotate = (input: { ifAbsent?: boolean } = {}) =>
        rpc<{ secret: string | null }>(cookie, "bots/rotateWebhookSecret", {
          botId: bot.id,
          ...input,
        });
      const accepts = async (secret: string) => {
        const body = JSON.stringify({ zen: "Keep it logically awesome." });
        const response = await handles.app.request(`/api/v1/bots/${bot.id}/github`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
          },
          body,
        });
        return response.status;
      };
      const stored = () =>
        handles.prisma.secret.count({ where: { userId: me.userId, kind: "webhook" } });
      const configured = async () =>
        (await rpc<{ webhookConfigured: boolean }>(cookie, "bots/get", { botId: bot.id }))
          .webhookConfigured;
      return { read, rotate, accepts, stored, configured };
    }

    it("gives the owner the bot's live key on every read, creating it on the first", async () => {
      const bot = await keyedBot("read");
      expect(await bot.configured()).toBe(false);

      const first = await bot.read();
      expect(first.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(await bot.read()).toEqual(first);
      expect(await bot.accepts(first.secret)).toBe(200);
      expect(await bot.configured()).toBe(true);
      expect(await bot.stored()).toBe(1);
    });

    it("creates exactly one key when two first reads race", async () => {
      const bot = await keyedBot("race");
      const [one, two] = await Promise.all([bot.read(), bot.read()]);
      expect(one.secret).toBe(two.secret);
      expect(await bot.accepts(one.secret)).toBe(200);
      expect(await bot.stored()).toBe(1);
    });

    it("refuses the key to anyone but the bot's owner", async () => {
      const bot = await keyedBot("owner");
      const { secret } = await bot.read();
      const stranger = await signup(`webhook-stranger-${stamp}@tangow.test`, "Webhook stranger");

      await expect(bot.read(stranger)).rejects.toThrow("bots/webhookSecret failed (404)");
      expect(await bot.read()).toEqual({ secret });
      expect(await bot.stored()).toBe(1);
    });

    it("reads the new key after a rotation, and the old one stops working", async () => {
      const bot = await keyedBot("rotate");
      const before = await bot.read();
      const rotated = await bot.rotate();

      expect(rotated.secret).not.toBe(before.secret);
      expect(await bot.read()).toEqual({ secret: rotated.secret });
      expect(await bot.accepts(before.secret)).toBe(401);
      expect(await bot.accepts(rotated.secret!)).toBe(200);
      expect(await bot.stored()).toBe(1);
    });

    it("still leaves a live key alone for app builds that rotate with ifAbsent", async () => {
      const bot = await keyedBot("if-absent");
      const { secret } = await bot.read();

      expect(await bot.rotate({ ifAbsent: true })).toMatchObject({ secret: null });
      expect(await bot.accepts(secret)).toBe(200);
      expect(await bot.stored()).toBe(1);
    });
  });

  async function seedRun(
    label: string,
    prompt: string,
    runState: {
      status?: string;
      leaseOwner?: string;
      leaseFence?: number;
      leaseExpiresAt?: Date;
      startedAt?: Date;
      completedAt?: Date;
    } = {},
  ) {
    const cookie = await signup(`executor-${label}-${stamp}@tangow.test`, `Executor ${label}`);
    const me = await rpc<{ userId: string; spaceId: string }>(cookie, "me");
    const bot = await rpc<{ id: string }>(cookie, "bots/create", {
      name: `Executor ${label}`,
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: false,
    });
    const thread = await handles.prisma.thread.findUniqueOrThrow({ where: { botId: bot.id } });
    const task = await handles.prisma.task.create({
      data: {
        spaceId: me.spaceId,
        botId: bot.id,
        threadId: thread.id,
        userId: me.userId,
        prompt,
        status: "queued",
      },
    });
    const run = await handles.prisma.run.create({
      data: {
        spaceId: me.spaceId,
        botId: bot.id,
        threadId: thread.id,
        taskId: task.id,
        userId: me.userId,
        status: runState.status ?? "queued",
        trigger: "user",
        leaseOwner: runState.leaseOwner,
        leaseFence: runState.leaseFence,
        leaseExpiresAt: runState.leaseExpiresAt,
        startedAt: runState.startedAt,
        completedAt: runState.completedAt,
      },
    });
    return { cookie, me, bot, thread, task, run };
  }

  async function signup(email: string, name: string) {
    const response = await handles.app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173" },
      body: JSON.stringify({ email, password: "password12", name }),
    });
    expect(response.status).toBeLessThan(400);
    const raw = response.headers.get("set-cookie") ?? "";
    const match = raw.match(/better-auth\.session_token=([^;]+)/);
    expect(match?.[1]).toBeTruthy();
    return `better-auth.session_token=${match![1]}`;
  }

  async function signin(email: string) {
    const response = await handles.app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173" },
      body: JSON.stringify({ email, password: "password12" }),
    });
    expect(response.status).toBeLessThan(400);
    const match = (response.headers.get("set-cookie") ?? "").match(
      /better-auth\.session_token=([^;]+)/,
    );
    return `better-auth.session_token=${match![1]}`;
  }

  async function rpc<T>(
    cookie: string,
    procedure: string,
    body: unknown = {},
    spaceId?: string,
  ): Promise<T> {
    const response = await handles.app.request(`/rpc/${procedure}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://127.0.0.1:5173",
        cookie,
        ...(spaceId ? { "x-tangow-space-id": spaceId } : {}),
      },
      body: JSON.stringify({ json: body }),
    });
    const payload = (await response.json()) as { json?: T; error?: { message?: string } };
    if (!response.ok || payload.error) {
      const message = payload.error?.message ?? (payload.json as { message?: string })?.message;
      throw new Error(`${procedure} failed (${response.status}): ${message}`);
    }
    return payload.json as T;
  }
});
