// VERIFY_NIGHT_EVAL=1 pnpm exec vitest run packages/testkit/src/evals/memory/night.live.test.ts
// Set VERIFY_NIGHT_EVAL=codex for GPT-6 Sol. Uses local sign-in and disposable Postgres. Compare each
// report's snapshots with the fixture's expected outcomes for semantic grading.
import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  EncryptedSecretStore,
  harnessRegistry,
  ModelCallRuntime,
  memoryNight,
} from "@tangow/adapters";
import { activeMemory, createDb, personSpaces } from "@tangow/db";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadAgentMemoryContext } from "../../../../adapters/src/memory-context.js";
import { searchMemory } from "../../../../adapters/src/memory-search.js";
import { memorySpaceChoices } from "../../../../adapters/src/memory-tools.js";
import { MarkdownMemoryStore } from "../../../../memory/src/index.js";
import { channelCases, seedChannelNight } from "./channel-night.js";
import { gradeJournal, journals } from "./long-notes.js";
import { householdCases, seedSharedNight } from "./shared-night.js";

// Only replace profile lookup and process launch. The product builds the CLI arguments,
// runs MCP and executes every read and edit.
vi.mock("../../../../adapters/src/claude-code-auth.js", () => ({
  claudeKey: async () => null,
  claudeProfile: async () => "local",
  SIGN_IN_REQUIRED: "Sign in",
  startClaude: (_: string, args: string[], cwd: string) => {
    const child = spawn("claude", args, {
      cwd,
      stdio: ["pipe", "pipe", "ignore"],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        USER: process.env.USER,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        ENABLE_TOOL_SEARCH: "false",
      },
    });
    const trial = observer.getStore()!;
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (!line.includes('"subtype":"init"')) return;
      trial.model = JSON.parse(line).model;
    });
    child.stdin.on("error", () => {});
    return child;
  },
}));

type Scenario = {
  id: string;
  today: string;
  note?: string;
  journal?: (typeof journals)[number];
  noteDate?: string;
  delete?: string;
  memories?: [string, string, string, string, (string | null)?][];
  expected?: { onlyActive?: string[] };
  messages: {
    id: string;
    text: string;
    author: string;
    type?: "run.recap";
    date?: string;
    replyTo?: string;
  }[];
  batch?: number;
  crashAfter?: number;
};
const folder = join(import.meta.dirname, "night");
const codex = process.env.VERIFY_NIGHT_EVAL === "codex";
const provider = codex ? "codex" : "claude-code";
const model = codex ? "gpt-6-sol" : "claude-sonnet-5-6";
const output = join("test-report/evals/night", model);
const observer = new AsyncLocalStorage<{
  model?: string;
  calls: number;
  remaining?: number;
  stop: AbortController;
}>();
const day = 86400000;

describe.skipIf(!codex && process.env.VERIFY_NIGHT_EVAL !== "1")(
  "nightly memory on synthetic conversations",
  () => {
    let pg: StartedPostgreSqlContainer;
    beforeAll(async () => {
      if (codex) {
        const { models } = harnessRegistry.codex;
        if (models.kind !== "managed") throw new Error("Missing Codex");
        const home = process.env.CODEX_HOME ?? join(homedir(), ".codex");
        const apiKey = JSON.parse(readFileSync(join(home, "auth.json"), "utf8")).tokens
          ?.access_token;
        if (!apiKey) throw new Error("Sign in to Codex first");
        vi.spyOn(models, "access").mockResolvedValue({ apiKey });
      } else execFileSync("claude", ["auth", "status", "--json"], { stdio: "pipe" });
      pg = await new PostgreSqlContainer("postgres:16-alpine").start();
      execFileSync("pnpm", ["--filter", "@tangow/db", "exec", "prisma", "migrate", "deploy"], {
        stdio: "pipe",
        env: { ...process.env, DATABASE_URL: pg.getConnectionUri() },
      });
      mkdirSync(output, { recursive: true });
      const { transport } = harnessRegistry[provider];
      if (transport.kind !== "controller") throw new Error("Missing CLI");
      const create = transport.create;
      vi.spyOn(transport, "create").mockImplementation((...args) => {
        const runtime = create(...args);
        const run = runtime.run.bind(runtime);
        runtime.run = (request, context) => {
          const trial = observer.getStore()!;
          trial.calls++;
          if (codex) trial.model = request.model.id;
          return run(
            {
              ...request,
              onToolCompleted: async (event) => {
                if (
                  !event.error &&
                  ["remember", "retire"].includes(event.name) &&
                  trial.remaining &&
                  --trial.remaining === 0
                )
                  trial.stop.abort();
              },
            },
            context,
          );
        };
        return runtime;
      });
    });
    afterAll(async () => {
      vi.restoreAllMocks();
      await pg?.stop();
    });

    async function database(dbName: string) {
      const result = await pg.exec([
        "psql",
        "-U",
        pg.getUsername(),
        "-d",
        "postgres",
        "-c",
        `CREATE DATABASE ${dbName} TEMPLATE "${pg.getDatabase()}"`,
      ]);
      if (result.exitCode) throw new Error("Could not provision trial");
      const url = new URL(pg.getConnectionUri());
      url.pathname = `/${dbName}`;
      return createDb(url.href);
    }

    it.concurrent.each(
      channelCases.flatMap((scenario) =>
        [1, 2, 3].map((attempt) => ({ scenario, id: scenario.id, attempt })),
      ),
    )(
      "channel $id attempt $attempt",
      async ({ scenario, id, attempt }) => {
        const { prisma, pool } = await database(`channel_${id}_${attempt}`);
        try {
          const { userId, groupId, tomorrow } = await seedChannelNight(
            prisma,
            provider,
            codex ? model : "sonnet",
            scenario,
          );
          const trial = { calls: 0, stop: new AbortController() };
          const deps = {
            prisma,
            secretStore: new EncryptedSecretStore("synthetic"),
            runtime: new ModelCallRuntime(),
          };
          const review = (day: string) =>
            observer.run(trial, () => memoryNight(deps, userId, new Date(day)));
          await review("2026-03-11");
          if (tomorrow) {
            expect(await prisma.memory.count({ where: { groupId } })).toBe(0);
            await prisma.sessionEntry.create({
              data: { ...tomorrow, createdAt: new Date("2026-03-11T12:00Z") },
            });
            await review("2026-03-12");
          }
          const rows = await prisma.memory.findMany({
            where: { groupId, replacedById: null, endedAt: null },
            select: { text: true, sourceMessageId: true },
          });
          const report = {
            trial,
            rows,
            failed: (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).nightFailed,
          };
          writeFileSync(
            join(output, `channel-${id}-${attempt}.json`),
            JSON.stringify(report, null, 2),
            { mode: 0o600 },
          );
          expect(report.failed).toBe(false);
          expect(trial).toMatchObject({
            calls: tomorrow || scenario.messages.length > 50 ? 2 : 1,
            model,
          });
          expect(rows).toHaveLength(scenario.expected ? 1 : 0);
          for (const detail of scenario.expected ?? []) expect(rows[0]!.text).toMatch(detail);
          if (scenario.expected)
            expect(rows[0]!.sourceMessageId).toBe(`msg-${scenario.messages.length - 1}`);
        } finally {
          await prisma.$disconnect();
          await pool.end();
        }
      },
      900000,
    );

    it.concurrent.each(
      [1, 2, 3].flatMap((attempt) =>
        ["shared", "clean", "large", ...householdCases].map((id) => ({ id, attempt })),
      ),
    )(
      "$id attempt $attempt",
      async ({ id, attempt }) => {
        const { prisma, pool } = await database(`${id}_${attempt}`);
        const reports = [];
        const failures: string[] = [];
        try {
          const clean = id === "clean";
          const grade = await seedSharedNight(prisma, provider, codex ? model : "sonnet", id);
          const deps = {
            prisma,
            secretStore: new EncryptedSecretStore("synthetic"),
            runtime: new ModelCallRuntime(),
          };
          const snapshot = () => prisma.memory.findMany({ orderBy: { id: "asc" } });
          const original = await snapshot();
          const bots = await prisma.bot.findMany();
          const spaces = memorySpaceChoices(await personSpaces(prisma, "person"));
          const store = new MarkdownMemoryStore(prisma);
          let previous = original;
          let input = 0,
            outputCount = 0;
          for (let pass = 1; pass <= (clean ? 1 : 2); pass++) {
            const trial = {
              calls: 0,
              stop: new AbortController(),
              model: undefined as string | undefined,
            };
            const start = Date.now();
            await observer.run(trial, () => memoryNight(deps, "person"));
            const durationMs = Date.now() - start;
            const rows = await snapshot();
            const { latest, ...result } = grade(rows);
            // Non-personal runs can only see retained bot facts. A primary can recall other spaces.
            for (const bot of bots) {
              const { id: botId, userId, spaceId } = bot;
              const actor = {
                userId,
                spaceId,
                traceId: "trial",
                operationId: "trial",
                signal: trial.stop.signal,
              };
              const context =
                (await loadAgentMemoryContext(store, bot, actor, { personal: true })) ?? "";
              const outside =
                (await loadAgentMemoryContext(store, bot, actor, { personal: false })) ?? "";
              for (const source of original) {
                if (
                  source.hiddenAt ||
                  (source.botId
                    ? source.botId !== botId
                    : source.spaceId && source.spaceId !== spaceId)
                )
                  continue;
                const fact = latest(source.id);
                if (!fact) {
                  resultMissing(source.id);
                  continue;
                }
                const key = `[${fact.id}]`;
                if (outside.includes(key) !== (fact.botId === botId))
                  result.failures.push(`Wrong non-personal context for ${botId} / ${source.id}`);
                if (context.includes(key)) continue;
                if (botId === "North" && source.botId && fact.spaceId !== spaceId && fact.spaceId) {
                  const scope = {
                    userId,
                    ownerId: userId,
                    botId,
                    spaceId,
                    botIds: [botId],
                    sharedBotIds: [],
                    memorySpaces: spaces,
                  };
                  const read = await searchMemory(prisma, scope, "memory_read", { id: fact.id });
                  if ("sources" in read && read.sources?.[0]?.id === fact.id) continue;
                }
                resultMissing(source.id);
              }
              function resultMissing(id: string) {
                result.failures.push(`${botId} lost access to ${id}`);
              }
            }
            const { _sum } = await prisma.usageRecord.aggregate({
              where: { category: "night" },
              _sum: { inputTokens: true, outputTokens: true },
            });
            const { nightFailed } = await prisma.user.findUniqueOrThrow({
              where: { id: "person" },
            });
            if (nightFailed || trial.calls !== 1 || trial.model !== model)
              result.failures.push("Incomplete or unexpected model run");
            const changed = JSON.stringify(previous) !== JSON.stringify(rows);
            if ((clean || pass === 2) && changed) result.failures.push("Unexpected write");
            if (pass === 1 && !clean) {
              const threshold = id === "large" ? 0.8 : 0.9;
              if (
                result.merged < result.merges * threshold ||
                result.moved < result.moves * threshold ||
                result.missed.includes("time zone")
              )
                failures.push(`Missed: ${result.missed.join(", ")}`);
            }
            reports.push({
              pass,
              durationMs,
              calls: trial.calls,
              model: trial.model,
              inputTokens: (_sum.inputTokens ?? 0) - input,
              outputTokens: (_sum.outputTokens ?? 0) - outputCount,
              ...result,
              rows,
            });
            failures.push(...result.failures);
            if (nightFailed || !changed) break;
            previous = rows;
            input = _sum.inputTokens ?? 0;
            outputCount = _sum.outputTokens ?? 0;
          }
          expect(failures).toEqual([]);
        } finally {
          writeFileSync(join(output, `${id}-${attempt}.json`), JSON.stringify(reports, null, 2), {
            mode: 0o600,
          });
          await prisma.$disconnect();
          await pool.end();
        }
      },
      1300000,
    );

    const scenarios: Scenario[] = [
      ...journals.map((journal) => ({
        id: journal.id,
        journal,
        today: "2026-03-16",
        note: journal.note,
        noteDate: "2026-02-01",
        messages: [],
      })),
      ...readdirSync(folder)
        .filter((file) => file.endsWith(".json"))
        .map((file) => JSON.parse(readFileSync(join(folder, file), "utf8"))),
    ];
    const trials = scenarios.flatMap((scenario) =>
      [1, 2, 3].map((attempt) => ({ scenario, attempt, id: scenario.id })),
    );
    it.concurrent.each(trials)(
      "$id attempt $attempt",
      async ({ scenario: s, attempt }) => {
        const dbName = `night_${trials.findIndex((t) => t.scenario === s && t.attempt === attempt)}`;
        const { prisma, pool } = await database(dbName);
        const userId = "person",
          spaceId = "Atelier",
          botId = "Studio",
          organizationId = "example";
        const target = { userId, spaceId, botId };
        const today = Date.parse(s.today);
        const createdAt = new Date(today);
        const snapshots: unknown[] = [];
        const started = Date.now();
        let failures: string[] = [];
        try {
          await prisma.user.create({
            data: { id: userId, email: "person@example.test", name: "Test", dreamOn: true },
          });
          await prisma.organization.create({
            data: { id: organizationId, name: "Example", slug: "example", createdAt },
          });
          await prisma.member.create({
            data: { id: userId, userId, organizationId, role: "member", createdAt },
          });
          await prisma.space.create({ data: { id: spaceId, name: spaceId, organizationId } });
          await prisma.spaceMember.create({
            data: { id: userId, userId, spaceId, organizationId, createdAt },
          });
          await prisma.bot.create({
            data: {
              id: botId,
              userId,
              spaceId,
              name: botId,
              color: "blue",
              modelProvider: provider,
              modelId: codex ? model : "sonnet",
            },
          });
          const { id: threadId, sessionId } = await prisma.thread.create({ data: target });
          if (s.note)
            await prisma.memoryDocument.create({
              data: {
                ...target,
                scope: "bot",
                path: "MEMORY.md",
                content: s.note,
                createdAt: new Date(s.noteDate!),
              },
            });
          const prior = (s.memories ?? []).flatMap(([id, _, date, text, source]) =>
            source !== undefined ? [] : [{ id: `s-${id}`, author: "person", date, text }],
          );
          const history: Scenario["messages"] = [...prior, ...s.messages];
          const entries = history.map((m, i) => ({
            id: m.id,
            sessionId,
            seq: i + 1,
            parentId: history[i - 1]?.id ?? null,
            type: m.type ?? (m.author === "person" ? "user.message" : "bot.text"),
            createdAt: new Date((m.date ? Date.parse(m.date) : today - day) + i * 60000),
            botId: m.type === "run.recap" ? botId : null,
            payload:
              m.type === "run.recap"
                ? {
                    recap: {
                      state: "available",
                      facts: { version: 1, decisions: [m.text], references: [] },
                    },
                  }
                : {
                    source: "app",
                    blocks: [{ kind: "text", text: m.text }],
                    ...(m.replyTo && { replyTo: { entryId: m.replyTo } }),
                  },
          }));
          const deps = {
            prisma,
            secretStore: new EncryptedSecretStore("synthetic"),
            runtime: new ModelCallRuntime(),
          };
          const cursor = async () =>
            (await prisma.thread.findUniqueOrThrow({ where: { id: threadId } })).dreamedSeq;
          const snapshot = async () => ({
            cursor: await cursor(),
            note: (await prisma.memoryDocument.findFirst())?.content,
            rows: await prisma.memory.findMany({
              select: {
                id: true,
                text: true,
                createdAt: true,
                sourceMessageId: true,
                replacedById: true,
                endedAt: true,
              },
              orderBy: { id: "asc" },
            }),
          });
          const dispatch = async (date: Date, remaining?: number) => {
            const trial = { calls: 0, remaining, stop: new AbortController() };
            await observer
              .run(trial, () =>
                memoryNight(
                  {
                    ...deps,
                    shutdownSignal: trial.stop.signal,
                  },
                  userId,
                  date,
                ),
              )
              .catch((error) => {
                if (!trial.stop.signal.aborted) throw error;
              });
            return trial;
          };
          const size = s.batch ?? Math.max(s.messages.length, 1);
          for (let offset = 0; offset < Math.max(s.messages.length, 1); offset += size) {
            const date = new Date(today + (day * offset) / size);
            const batch = entries.slice(
              offset ? prior.length + offset : 0,
              prior.length + offset + size,
            );
            if (batch.length) await prisma.sessionEntry.createMany({ data: batch });
            if (!offset)
              for (const [id, , timestamp, text, msg] of s.memories ?? []) {
                const source =
                  msg === null ? null : entries.find((e) => e.id === (msg ?? `s-${id}`))!;
                await prisma.memory.create({
                  data: {
                    ...target,
                    id,
                    text,
                    sourceThreadId: source ? threadId : null,
                    sourceMessageId: source?.id,
                    createdAt: source?.createdAt ?? new Date(timestamp),
                    hiddenAt: s.delete === id ? date : null,
                  },
                });
              }
            if (!offset && s.crashAfter) {
              const trial = await dispatch(date, s.crashAfter);
              snapshots.push(await snapshot());
              expect(trial.stop.signal.aborted).toBe(true);
              expect(await cursor()).toBeNull();
            }
            expect(await dispatch(date)).toMatchObject({
              calls: Math.max(1, Math.ceil(batch.length / 50)),
              model,
            });
            const state = await snapshot();
            snapshots.push(state);
            expect(await cursor()).toBe(batch.at(-1)?.seq ?? -1);
            const active = await prisma.memory.findMany({ where: activeMemory });
            if (s.expected?.onlyActive)
              expect(active.map((row) => row.id).sort()).toEqual(s.expected.onlyActive);
            if (s.journal) failures = gradeJournal(s.journal, active, state.note ?? "");
            expect(new Set(active.map((m) => m.text)).size).toBe(active.length);
            for (const row of active)
              if (row.sourceMessageId)
                expect(history.find((m) => m.id === row.sourceMessageId)?.author).toBe("person");
          }
          expect((await dispatch(new Date(today + 10 * day))).calls).toBe(0);
          expect(await snapshot()).toEqual(snapshots.at(-1));
          expect(failures).toEqual([]);
        } finally {
          const durationMs = Date.now() - started;
          const { _sum } = await prisma.usageRecord.aggregate({
            where: { category: "night" },
            _sum: { inputTokens: true, outputTokens: true },
          });
          writeFileSync(
            join(output, `${s.id}-${attempt}.json`),
            JSON.stringify({ durationMs, ..._sum, failures, snapshots }, null, 2),
            { mode: 0o600 },
          );
          await prisma.$disconnect();
          await pool.end();
        }
      },
      900000,
    );
  },
);
