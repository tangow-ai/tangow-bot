import type {
  BrowserProtectedFillRequest,
  BrowserSignInRequest,
  BrowserSnapshotResult,
} from "@tangow/adapter-kit";
import { CapturingNotificationProvider, FakeBrowserProvider } from "@tangow/adapters";
import { HARNESSES } from "@tangow/agent-run-worker";
import { messageHelper } from "@tangow/db";
import { afterEach, expect, it, vi } from "vitest";
import { createVaultRecord } from "../../../apps/api/src/vault-records.js";
import { storeBotSecret } from "../../adapters/src/bot-secrets.js";
import type { ModelEmulatorStep } from "./model-emulator.js";
import { afterPrivateText, startWorkerRun } from "./worker-run-fixture.js";

const origin = "https://checkout.example.test";
const password = "fake-checkout-password";
const number = "4242424242424242";
const expiry = "12/49";
const code = "9731";
const login = {
  name: "checkout",
  origin,
  auth: { type: "login", username: "test@example.test" },
} as const;
const recap = JSON.stringify({ version: 1, results: ["Task delegated"] });
const task = "Sign in and pay for the order.";
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

const text = (value: string): ModelEmulatorStep => ({
  expect() {},
  response: { type: "text", text: value },
});
const tool = (
  name: string,
  args: Record<string, unknown> | (() => Record<string, unknown>) = {},
  id = name,
): ModelEmulatorStep => ({
  expect() {},
  response: () => ({
    type: "tool",
    name,
    id,
    arguments: typeof args === "function" ? args() : args,
  }),
});
const spawn = (kind: "managed" | "plain" | "sync") =>
  tool("run_subagent", {
    task,
    name: "Checkout",
    category: "everyday",
    background: kind !== "sync",
    ...(kind === "managed" ? { helper: "computer-use" } : {}),
  });
const rootClosing = [tool("message_user", { message: "I started the checkout." }), text(recap)];
const signIn = tool("sign_in", { name: login.name, passwordRef: "password" });
const fillCard = (cardId: () => string) =>
  tool("fill_card", () => ({
    id: cardId(),
    fields: { numberRef: "number", expiryRef: "expiry", securityCodeRef: "code" },
  }));

async function fixture(steps: ModelEmulatorStep[], databaseUrl?: string) {
  const checkout = { url: origin, title: "Test checkout" };
  let shown: BrowserSnapshotResult = { ...checkout, tree: "Checkout", elements: [] };
  const page = Object.assign(new FakeBrowserProvider(), {
    signIn: vi.fn(async (_computer: unknown, request: BrowserSignInRequest) =>
      request.password === undefined ? { ok: true } : { ok: true, filled: true as const },
    ),
    fillProtected: vi.fn(async (_computer: unknown, request: BrowserProtectedFillRequest) => {
      if (!request.values) {
        return { ok: true, pageOrigin: origin, fieldOrigins: request.fields.map(() => origin) };
      }
      return { ok: true, filled: true as const };
    }),
  });
  vi.spyOn(page, "snapshot").mockImplementation(async () => shown);
  const clicks = vi.spyOn(page, "act").mockImplementation(async (_computer, { actions }) => ({
    ...checkout,
    ok: true,
    completed: actions.length,
    tree: "Order paid",
  }));
  const notifications = new CapturingNotificationProvider();
  const run = await startWorkerRun({
    steps,
    databaseUrl,
    browser: page,
    harness: HARNESSES["pi-native"]!,
    notifications,
  });
  cleanups.push(() => run.close());
  const scope = { userId: run.userId, spaceId: run.spaceId };
  const card = await createVaultRecord(
    { prisma: run.prisma, secrets: run.vaultSecretStore },
    { ...scope, email: "worker@example.test", isDeploymentOwner: false },
    { kind: "card", number, expiry, securityCode: code, nickname: "Test card", bots: [run.bot.id] },
  );
  await run.prisma.$transaction((tx) =>
    storeBotSecret({
      tx,
      secretStore: run.vaultSecretStore,
      scope,
      destination: login,
      plaintext: password,
      bots: [run.bot.id],
    }),
  );

  const threadScope = { ...scope, threadId: run.thread.id, botId: run.bot.id };
  const outsideMessage = (createRun: boolean) =>
    run.events.sendUserMessage({
      ...threadScope,
      trigger: "messaging",
      prompt: task,
      blocks: [{ kind: "text", text: "Change the order" }],
      createRun,
    });
  const schedule = async (untrustedPrompt: boolean) => {
    const due = new Date(Date.now() - 1_000);
    const routine = await run.prisma.routine.create({
      data: {
        ...threadScope,
        name: "Test checkout",
        prompt: task,
        active: true,
        crons: ["0 8 * * *"],
        nextRunAt: due,
        untrustedPrompt,
      },
    });
    await run.wakeRoutine(routine.id, due);
    return (await run.prisma.run.findFirstOrThrow({ where: { routineId: routine.id } })).id;
  };
  const childOf = (parentRunId: string) =>
    run.prisma.run.findFirstOrThrow({ where: { parentRunId } });
  const result = async (id: string, name: string, occurrence = -1) => {
    const entries = await run.runEntries(id);
    const call = entries
      .filter((entry) => entry.type === "tool.call" && entry.payload.name === name)
      .at(occurrence);
    if (call?.type !== "tool.call") throw new Error(`Missing call to ${name}`);
    const output = entries.find(
      (entry) => entry.type === "tool.result" && entry.payload.callId === call.payload.callId,
    );
    if (output?.type !== "tool.result") throw new Error(`Missing result for ${name}`);
    return JSON.parse(output.payload.output) as unknown;
  };
  return {
    run,
    page,
    clicks,
    card,
    childOf,
    outsideMessage,
    result,
    threadScope,
    schedule,
    notifications,
    showFilledCard() {
      shown = {
        ...checkout,
        tree: `- textbox "Replacement" [r1] value="${code}"\n- textbox "Number" [r2] value="${number}"`,
        elements: [
          { ref: "r1", role: "textbox", name: "Replacement", value: code },
          { ref: "r2", role: "textbox", name: "Number", value: number },
        ],
      };
    },
  };
}

it("signs in and pays from a Pi native computer helper, keeping protected values out of the parent and report", async () => {
  let cardId = "";
  const { run, page, clicks, card, childOf, result, showFilledCard } = await fixture([
    {
      ...spawn("managed"),
      expect(request) {
        const tools = request.tools?.map(({ function: tool }) => tool.name) ?? [];
        expect(tools).toContain("mcp__tangow__list_secrets");
        expect(tools).toContain("mcp__tangow__read_contact");
        expect(tools).not.toContain("mcp__tangow__sign_in");
        expect(tools).not.toContain("mcp__tangow__fill_card");
      },
    },
    ...rootClosing,
    tool("list_secrets"),
    tool("browser_snapshot"),
    signIn,
    {
      ...tool("browser_act", { actions: [{ kind: "click", ref: "sign-in" }] }, "submit-login"),
      expect(request) {
        expect(JSON.stringify(request.messages)).not.toContain(password);
      },
    },
    fillCard(() => cardId),
    tool("browser_snapshot", {}, "filled-snapshot"),
    tool("browser_act", { actions: [{ kind: "click", ref: "pay" }] }, "submit-payment"),
    text(`Paid. Diagnostic echo: ${password} ${number}`),
    {
      ...tool("message_user", { message: "The order is paid." }),
      expect(request) {
        const history = JSON.stringify(request.messages);
        expect(history).toContain("Paid. Diagnostic echo:");
        expect(history).not.toContain(password);
        expect(history).not.toContain(number);
      },
    },
    text(recap),
  ]);
  cardId = card.id;
  page.fillProtected.mockImplementation(async (_computer, request) => {
    if (!request.values)
      return { ok: true, pageOrigin: origin, fieldOrigins: request.fields.map(() => origin) };
    showFilledCard();
    return { ok: true, filled: true };
  });
  const parentId = await run.send(task);
  await run.continueRun(parentId);
  const child = await childOf(parentId);
  await run.continueRun(child.id);
  const wake = await run.prisma.run.findFirstOrThrow({ where: { trigger: "follow_up" } });
  await run.continueRun(wake.id);
  run.model.assertComplete();

  expect(await result(child.id, "list_secrets")).toEqual(
    expect.arrayContaining([
      { ...login, shared: false },
      expect.objectContaining({ type: "card", id: card.id, last4: "4242" }),
    ]),
  );
  expect(await result(child.id, "sign_in")).toEqual({ filled: true });
  expect(await result(child.id, "fill_card")).toMatchObject({ filled: true, site: origin });
  expect(page.signIn.mock.calls.map(([, request]) => request.password)).toEqual([
    undefined,
    password,
  ]);
  expect(page.fillProtected.mock.calls.map(([, request]) => request.values)).toEqual([
    undefined,
    [number, expiry, code],
  ]);
  expect(clicks.mock.calls.map(([, request]) => request.actions)).toEqual([
    [{ kind: "click", ref: "sign-in" }],
    [{ kind: "click", ref: "pay" }],
  ]);
  const report = await run.prisma.sessionEntry.findFirstOrThrow({
    where: { type: "helper.report" },
  });
  expect(report.payload).toMatchObject({
    helperId: child.id,
    report: "Paid. Diagnostic echo: [redacted] [redacted]",
  });
  const history = JSON.stringify([
    ...(await run.runEntries(parentId)),
    ...(await run.runEntries(child.id)),
    ...(await run.runEntries(wake.id)),
  ]);
  expect(history).toContain("Order paid");
  for (const secret of [password, number]) expect(history).not.toContain(secret);
  expect(await result(child.id, "browser_snapshot")).toMatchObject({
    tree: '- textbox "Replacement" [r1] value="[redacted]"\n- textbox "Number" [r2] value="[redacted]"',
    elements: [
      { ref: "r1", value: "[redacted]" },
      { ref: "r2", value: "[redacted]" },
    ],
  });
});

it("keeps vault access after the woken parent answers the helper's question", async () => {
  let helperId = "";
  const { run, childOf, result } = await fixture([
    spawn("managed"),
    ...rootClosing,
    tool("ask_parent", { question: "Which checkout should I use?" }),
    tool("helper_message", () => ({ helperId, message: "Use the saved checkout." })),
    text(recap),
    afterPrivateText,
    signIn,
    text("Signed in."),
  ]);

  const parentId = await run.send(task);
  await run.continueRun(parentId);
  helperId = (await childOf(parentId)).id;
  await run.continueRun(helperId);
  const wake = await run.prisma.run.findFirstOrThrow({ where: { trigger: "follow_up" } });
  await run.continueRun(wake.id);
  await run.continueRun(helperId);
  run.model.assertComplete();
  expect(await result(wake.id, "helper_message")).toEqual({ ok: true, delivered: "answered" });
  expect(await result(helperId, "sign_in")).toEqual({ filled: true });
});

it.each([
  "webhook",
  "external contact",
  "parent steered by someone else",
  "outside post after parent finished",
  "helper steered by someone else",
  "MCP routine edited by its owner after queueing",
  "owner routine edited through MCP after queueing",
  "owner routine edited through MCP after helper launch",
  "outside post during login preflight",
] as const)("refuses vault use in the computer helper after %s", async (scenario) => {
  let cardId = "";
  const routineScenario = scenario.includes("routine");
  const { run, page, card, childOf, outsideMessage, result, threadScope, schedule } = await fixture(
    [
      {
        ...spawn("managed"),
        async expect() {
          if (scenario !== "parent steered by someone else") return;
          const parent = await run.prisma.run.findFirstOrThrow({ where: { parentRunId: null } });
          await run.prisma.steeringMessage.create({
            data: {
              runId: parent.id,
              messageId: parent.sourceMessageId!,
              botId: run.bot.id,
              userId: run.userId,
              untrusted: true,
            },
          });
        },
      },
      ...(routineScenario ? [tool("list_secrets"), text("Checkout delegated.")] : rootClosing),
      signIn,
      fillCard(() => cardId),
      tool("list_secrets"),
      text("Checkout blocked."),
    ],
  );
  cardId = card.id;
  let parentId: string;
  const editedAfterLaunch = scenario === "owner routine edited through MCP after helper launch";
  const oldPromptUntrusted = scenario === "MCP routine edited by its owner after queueing";
  const editRoutine = async () => {
    const parent = await run.prisma.run.findUniqueOrThrow({ where: { id: parentId } });
    await run.prisma.routine.update({
      where: { id: parent.routineId! },
      data: { prompt: "Check another order.", untrustedPrompt: !oldPromptUntrusted },
    });
  };
  if (routineScenario) {
    parentId = await schedule(oldPromptUntrusted);
    if (!editedAfterLaunch) await editRoutine();
  } else {
    parentId =
      scenario === "external contact" ? (await outsideMessage(true)).runId! : await run.send(task);
    if (scenario === "webhook" || scenario === "external contact") {
      await run.prisma.run.update({
        where: { id: parentId },
        data: {
          trigger: scenario === "webhook" ? "webhook" : "user",
          requireToolApproval: false,
        },
      });
    }
  }
  await run.continueRun(parentId);
  const child = await childOf(parentId);
  if (routineScenario) {
    expect(await result(parentId, "list_secrets")).toEqual(
      editedAfterLaunch
        ? expect.arrayContaining([expect.objectContaining({ type: "card", id: cardId })])
        : [],
    );
    if (editedAfterLaunch) await editRoutine();
  }
  const open = vi.spyOn(run.vaultSecretStore, "open");
  if (scenario === "outside post after parent finished") await outsideMessage(false);
  if (scenario === "helper steered by someone else") {
    expect(
      await messageHelper(run.prisma, {
        ...threadScope,
        helperId: child.id,
        text: "Change the order",
        trustedSender: false,
      }),
    ).toBe("steered");
  }
  if (scenario === "outside post during login preflight") {
    page.signIn.mockImplementationOnce(async () => {
      await outsideMessage(false);
      return { ok: true };
    });
  }
  await run.continueRun(child.id);
  run.model.assertComplete();

  expect(await result(child.id, "sign_in")).toEqual({
    error: "Saved logins are only available on your own bot in a private run you started.",
  });
  expect(await result(child.id, "fill_card")).toEqual({
    error: "Saved cards are only available on your own bot in a private run you started.",
  });
  expect(await result(child.id, "list_secrets")).toEqual([]);
  expect(page.signIn.mock.calls.map(([, request]) => request.password)).toEqual(
    scenario === "outside post during login preflight" ? [undefined] : [],
  );
  expect(page.fillProtected).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it.skipIf(process.env.VERIFY_DATABASE !== "1" || !process.env.DATABASE_URL)(
  "keeps a computer helper's vault access revoked after the routine becomes trusted again",
  async () => {
    let routineId: string;
    const setUntrustedPrompt = (untrustedPrompt: boolean) =>
      run.prisma.routine.update({ where: { id: routineId }, data: { untrustedPrompt } });
    const { run, childOf, result, schedule } = await fixture(
      [
        spawn("managed"),
        text("Checkout delegated."),
        tool("list_secrets", {}, "before-revocation"),
        {
          ...tool("list_secrets", {}, "while-untrusted"),
          async expect() {
            await setUntrustedPrompt(true);
          },
        },
        {
          ...tool("list_secrets", {}, "after-trust-restored"),
          async expect() {
            await setUntrustedPrompt(false);
          },
        },
        text("Checkout blocked."),
      ],
      process.env.DATABASE_URL,
    );
    const parentId = await schedule(false);
    const parent = await run.prisma.run.findUniqueOrThrow({ where: { id: parentId } });
    routineId = parent.routineId!;
    await run.continueRun(parentId);
    const child = await childOf(parentId);
    await run.continueRun(child.id);
    run.model.assertComplete();

    expect(await result(child.id, "list_secrets", 0)).toContainEqual({
      ...login,
      shared: false,
    });
    expect(await result(child.id, "list_secrets", 1)).toEqual([]);
    expect(await result(child.id, "list_secrets", 2)).toEqual([]);
    expect(
      await run.prisma.sessionEntry.findMany({
        where: { type: "run.vault_access_revoked" },
        select: { sessionId: true, runId: true },
      }),
    ).toEqual([{ sessionId: child.sessionId, runId: child.id }]);
  },
);

it.each(["plain", "sync"] as const)("keeps the vault from a %s helper", async (kind) => {
  const { run, childOf, result } = await fixture([
    spawn(kind),
    ...(kind === "plain" ? rootClosing : []),
    {
      ...tool("list_secrets"),
      expect(request) {
        const tools = request.tools?.map(({ function: tool }) => tool.name) ?? [];
        expect(tools).toContain("mcp__tangow__list_secrets");
        expect(tools).not.toContain("mcp__tangow__sign_in");
        expect(tools).not.toContain("mcp__tangow__fill_card");
      },
    },
    text("No saved login or card."),
    ...(kind === "sync" ? rootClosing : []),
  ]);
  const parentId = await run.send(task);
  await run.continueRun(parentId);
  const child = await childOf(parentId);
  if (kind === "plain") await run.continueRun(child.id);
  run.model.assertComplete();
  expect(await result(child.id, "list_secrets")).toEqual([]);
});

it("reports a card fill from the computer helper of a trusted routine", async () => {
  let cardId = "";
  const { run, card, childOf, result, schedule, notifications } = await fixture([
    spawn("managed"),
    text("Checkout delegated."),
    fillCard(() => cardId),
    text("Checkout form filled."),
  ]);
  cardId = card.id;
  const parentId = await schedule(false);
  await run.continueRun(parentId);
  const child = await childOf(parentId);
  await run.continueRun(child.id);
  run.model.assertComplete();
  expect(await result(child.id, "fill_card")).toMatchObject({ filled: true, site: origin });
  expect(notifications.sent).toContainEqual(
    expect.objectContaining({
      kind: "completion",
      title: "Saved card filled",
      body: `Filled card •••• 4242 on ${origin}.`,
    }),
  );
});

it.each(["limit", "uncertain"] as const)(
  "enforces a sibling helper's %s on card fills",
  async (scenario) => {
    let cardId = "";
    const { run, page, card, childOf, result, threadScope } = await fixture([
      spawn("managed"),
      ...rootClosing,
      fillCard(() => cardId),
      text("Checkout blocked."),
    ]);
    cardId = card.id;
    const parentId = await run.send(task);
    await run.continueRun(parentId);
    const child = await childOf(parentId);
    const sibling = await run.prisma.run.create({
      data: {
        ...threadScope,
        taskId: child.taskId,
        parentRunId: parentId,
        status: "completed",
        trigger: "helper",
        helper: "computer-use",
      },
    });
    const uncertain = scenario === "uncertain";
    await run.prisma.externalEffect.createMany({
      data: Array.from({ length: uncertain ? 1 : 3 }, (_, i) => ({
        spaceId: run.spaceId,
        runId: sibling.id,
        kind: "fill_card",
        idempotencyKey: `test-fill-${i}`,
        status: uncertain ? "uncertain" : "completed",
        request: { id: cardId },
        ...(uncertain ? {} : { result: { filled: true } }),
      })),
    });

    await run.continueRun(child.id);
    run.model.assertComplete();
    expect(await result(child.id, "fill_card")).toEqual({
      error: uncertain
        ? "The last card fill may have reached the page. Ask the user to take over."
        : "This card has been filled three times in this run. Ask the user to take over.",
      fallback: "request_takeover",
    });
    expect(page.fillProtected).not.toHaveBeenCalled();
  },
);
