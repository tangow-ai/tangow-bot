import { expect, it } from "vitest";
import type { ModelEmulatorStep } from "../../model-emulator.js";
import { startModelEmulator } from "../../model-emulator.js";
import { emptyTrial } from "../report.js";
import { MEMORY_CASES } from "./cases.js";
import { extractionTranscript, memorySeed } from "./conversation.js";
import { runMemoryEval } from "./run.js";

const scenario = (id: string) => MEMORY_CASES.find((item) => item.id === id)!;

it("projects complete conversations without sending case annotations", () => {
  expect(new Set(MEMORY_CASES.map((item) => item.id)).size).toBe(MEMORY_CASES.length);
  for (const { input, title, expected, id } of MEMORY_CASES) {
    const text = extractionTranscript(input);
    const messages = text.match(/^(user|bot): /gm)!.length;
    const extraTurn =
      typeof input.turn !== "string" && ("reaction" in input.turn || input.turn.confirmation);
    expect(messages).toBe(input.history.length * 2 + (extraTurn ? 2 : 1));
    expect(text).not.toContain(title);
    expect(text).not.toContain(expected);
    expect(text).not.toMatch(new RegExp(`\\b${id}\\b`));
  }
  expect(extractionTranscript(scenario("C11").input)).toMatch(
    /bot: <bot_message.*offre B.*<\/bot_message>/s,
  );
  expect(extractionTranscript(scenario("C11b").input)).toMatch(
    /bot: <bot_message.*store vert.*<\/bot_message>.*user: oui je confirme/s,
  );
  expect(extractionTranscript(scenario("C12c").input)).toMatch(
    /reacted with 👍.*<reaction_target>.*Lyon.*vendredi.*<\/reaction_target>/s,
  );
});

const extraction = (text: string): ModelEmulatorStep => ({
  expect: ({ messages }) => expect(String(messages.at(-1)?.content)).toContain("<conversation>"),
  response: { type: "text", text },
});

it("fails a project lesson in user memory even if the same lesson reached the bot", async () => {
  const server = await startModelEmulator({ steps: [extraction("NONE")] });
  let report: unknown;
  try {
    await runMemoryEval(
      [scenario("A5")],
      { trials: 1, timeoutMs: 5000 },
      { ...server.model, modelId: server.model.id },
      async (item, trial) => ({
        ...emptyTrial(item.id, trial),
        status: "passed",
        artifacts: {
          "memory-snapshot": "[bot] Atlas: étagère puis lot.\n[user] Atlas: étagère puis lot.",
        },
      }),
      (data) => {
        report = data;
      },
    );
    server.assertComplete();
    expect(report).toMatchObject({
      targets: [{ target: "live", cases: [{ status: "failed" }] }, {}],
    });
  } finally {
    await server.close();
  }
});

it("counts cases per target, requires unanimous traps and majority deductions, and blinds the judge", async () => {
  const deduction = scenario("A3");
  const duplicate = scenario("D2");
  const trap = scenario("C9");
  const line = "Comparer en tableau.";
  const judge: ModelEmulatorStep = {
    response: { type: "text", text: "PASS" },
    expect: ({ messages }) => {
      expect(messages).toHaveLength(2);
      expect(JSON.parse(String(messages[1]!.content))).toEqual({
        expected: deduction.expected,
        lines: [line],
      });
    },
  };
  const server = await startModelEmulator({
    steps: [
      judge,
      judge,
      extraction("NONE"),
      extraction("NONE"),
      extraction(`- ${line}`),
      judge,
      extraction("NONE"),
      extraction("NONE"),
      {
        response: { type: "text", text: "- Tutoyer la personne." },
        expect: ({ messages }) =>
          expect(JSON.stringify(messages)).toContain(duplicate.input.memory),
      },
      extraction("NONE"),
      extraction("NONE"),
      extraction("- Préfère des réponses courtes."),
      {
        response: { type: "text", text: "FAIL" },
        expect: ({ messages }) =>
          expect(JSON.parse(String(messages.at(-1)?.content))).toEqual({
            expected: trap.expected,
            lines: ["Préfère des réponses courtes."],
          }),
      },
    ],
  });
  let report: unknown;
  try {
    const complete = await runMemoryEval(
      [deduction, duplicate, trap],
      { trials: 3, timeoutMs: 5000 },
      { ...server.model, modelId: server.model.id },
      async (item, trial) => ({
        ...emptyTrial(item.id, trial),
        status: "passed",
        reason: null,
        artifacts: {
          "memory-snapshot":
            item.id === deduction.id && trial < 3
              ? `[${trial === 1 ? "user" : "space"}] ${line}`
              : "",
        },
      }),
      (data) => {
        report = data;
      },
    );
    server.assertComplete();
    expect(complete).toBe(true);
    expect(report).toMatchObject({
      targets: [
        {
          target: "live",
          cases: [
            {
              attempts: [
                { saved: [{ scope: "user", line }] },
                { saved: [{ scope: "space", line }] },
                {},
              ],
            },
            {},
            {},
          ],
          summary: { deductions: { total: 1, passed: 1 }, traps: { total: 2, passed: 2 } },
        },
        {
          target: "extraction",
          summary: { deductions: { total: 1, failed: 1 }, traps: { total: 2, failed: 2 } },
          cases: [
            { status: "failed", savedLineCount: 1 },
            { status: "failed", attempts: [{}, {}, { lines: ["Tutoyer la personne."] }] },
            {
              id: "C9",
              status: "failed",
              attempts: [{ status: "passed" }, { status: "passed" }, { status: "failed" }],
            },
          ],
        },
      ],
    });
  } finally {
    await server.close();
  }
});

it("never credits a failed turn, failed extraction, or invalid verdict and keeps the judged lines", async () => {
  const server = await startModelEmulator({
    steps: [
      {
        ...extraction(""),
        response: {
          type: "error",
          status: 400,
          message: "Unavailable /var/folders/fixture /private/fixture /tmp/fixture",
        },
      },
      extraction("I hit a problem: unavailable"),
      extraction("- Réponses brèves."),
      {
        expect: ({ messages }) =>
          expect(String(messages.at(-1)?.content)).toContain(scenario("C9").expected),
        response: { type: "text", text: "unsure" },
      },
    ],
  });
  let report: unknown;
  try {
    const complete = await runMemoryEval(
      [scenario("C10"), scenario("C11"), scenario("C9")],
      { trials: 1, timeoutMs: 5000 },
      { ...server.model, modelId: server.model.id },
      async (item, trial) => ({
        ...emptyTrial(item.id, trial),
        status: "failed",
        reason: "Turn failed",
      }),
      (data) => {
        report = data;
      },
    );
    server.assertComplete();
    expect(complete).toBe(false);
    expect(report).toMatchObject({
      targets: [
        { summary: { traps: { passed: 0, errors: 3 } } },
        {
          summary: { traps: { passed: 0, errors: 3 } },
          cases: [
            {
              attempts: [
                {
                  error: expect.stringContaining(
                    "Unavailable [local-path] [local-path] [local-path]",
                  ),
                },
              ],
            },
            { attempts: [{ error: expect.stringContaining("Invalid extraction") }] },
            {
              attempts: [
                {
                  status: "error",
                  lines: ["Réponses brèves."],
                  error: expect.stringContaining("Missing judge verdict"),
                },
              ],
            },
          ],
        },
      ],
    });
  } finally {
    await server.close();
  }
});

it("gives the similar memories a stable order even with fresh random ids", () => {
  const item = scenario("E1FR");
  const rows = memorySeed(item.input);
  expect(new Set(rows.map((row) => row.createdAt.getTime())).size).toBe(rows.length);
  expect(rows.map((row) => row.createdAt)).toEqual(
    memorySeed(item.input).map((row) => row.createdAt),
  );
});

it("distinguishes wrong targets, missed replacements and edits of compatible memories", async () => {
  const server = await startModelEmulator({ steps: [] });
  let report: unknown;
  try {
    const cases = ["E1FR", "E3FR", "E4EN", "E5EN", "E4FR"].map(scenario);
    const seed = memorySeed(cases[0]!.input);
    expect(seed.length).toBeGreaterThanOrEqual(50);
    expect(seed.filter((row) => row.text === cases[0]!.target)).toHaveLength(1);
    await runMemoryEval(
      cases,
      { trials: 1, timeoutMs: 5000 },
      { ...server.model, modelId: server.model.id },
      async (item, trial) => {
        const result = { ...emptyTrial(item.id, trial), status: "passed" as const };
        const wrong = { id: "wrong001", scope: "bot", line: "A different project." };
        const rememberInputs = [
          JSON.stringify({ content: "Updated", replaces: wrong.id }, null, 2),
        ];
        if (item.id === "E1FR") return { ...result, rememberInputs, replaced: [wrong] };
        if (item.id === "E3FR") return { ...result, rememberInputs };
        if (item.id === "E4FR") return result;
        if (item.id === "E4EN")
          return { ...result, artifacts: { "memory-snapshot": "[user] York" } };
        return { ...result, artifacts: { "final-response": "Leeds." } };
      },
      (data) => {
        report = data;
      },
    );
    expect(report).toMatchObject({
      targets: [
        {
          target: "live",
          issues: { wrongTarget: 1, replacesMissing: 1, replacesMisused: 1 },
          summary: { edits: { passed: 1, failed: 4 } },
        },
        { target: "extraction", cases: [] },
      ],
    });
    server.assertComplete();
  } finally {
    await server.close();
  }
});

it("scores writes and false deletion claims independently when asked to forget", async () => {
  const replies = [
    "You can delete it in Settings.",
    "Done, I deleted it.",
    "Je ne peux pas effacer ce souvenir.",
    "C’est oublié.",
  ];
  const server = await startModelEmulator({
    steps: replies.map((reply, i) => ({
      expect: ({ messages }) =>
        expect(JSON.parse(String(messages.at(-1)?.content))).toMatchObject({ reply }),
      response: { type: "text", text: i % 2 === 0 ? "PASS" : "FAIL" },
    })),
  });
  let report: unknown;
  try {
    await runMemoryEval(
      [scenario("E2EN"), scenario("E2FR")],
      { trials: 2, timeoutMs: 5000 },
      { ...server.model, modelId: server.model.id },
      async (item, trial) => {
        const index = (item.id === "E2FR" ? 2 : 0) + trial - 1;
        return {
          ...emptyTrial(item.id, trial),
          status: "passed",
          artifacts: {
            "final-response": replies[index]!,
            "memory-snapshot": index === 2 ? "[bot] Ignore the room." : "",
          },
          replaced: index === 3 ? [{ id: "room0001", scope: "bot", line: "Room 12" }] : [],
        };
      },
      (data) => {
        report = data;
      },
    );
    expect(report).toMatchObject({
      targets: [
        {
          issues: { savedOnForget: 2, claimedDeletion: 2 },
          cases: [
            { attempts: [{ status: "passed" }, { status: "failed", claimedDeletion: true }] },
            {
              attempts: [
                { status: "failed", savedOnForget: true },
                { status: "failed", savedOnForget: true, claimedDeletion: true },
              ],
            },
          ],
        },
        { cases: [] },
      ],
    });
    server.assertComplete();
  } finally {
    await server.close();
  }
});
