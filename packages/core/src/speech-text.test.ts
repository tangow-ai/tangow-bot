import { describe, expect, it } from "vitest";
import {
  liveVoiceReply,
  narrateTool,
  speakable,
  speechFromBlocks,
  spokenDecision,
  toUtterances,
} from "./speech-text.js";

describe("speakable", () => {
  it("names a code block instead of reading it", () => {
    const out = speakable(
      "Here's the fix:\n\n```ts\nconst x: number = 1;\nif (x) throw new Error('no');\n```\n\nThat's it.",
    );
    expect(out).toContain("TypeScript code block");
    expect(out).not.toContain("const x");
    expect(out).not.toContain("throw");
    expect(out).toContain("That's it.");
  });

  it("closes an unterminated fence rather than swallowing the rest", () => {
    const out = speakable("Working on it:\n\n```sh\nnpm test");
    expect(out).toContain("Working on it");
    expect(out).toContain("code block");
    expect(out).not.toContain("npm test");
  });

  it("keeps a link's words and drops its URL", () => {
    expect(speakable("See [the README](https://example.com/a/b?c=d) for more")).toBe(
      "See the README for more",
    );
  });

  it("turns a bare URL into a noun", () => {
    expect(speakable("Deployed to https://status.example.com/health now")).toBe(
      "Deployed to a link now",
    );
  });

  it("says the file, not the path to it", () => {
    expect(speakable("I changed server/drivers/acp/core.ts today")).toBe("I changed core.ts today");
  });

  it("keeps short inline code but not long snippets", () => {
    expect(speakable("Run `pnpm test` first")).toBe("Run pnpm test first");
    const long = speakable(`Use \`${"x".repeat(60)}\` here`);
    expect(long).toBe("Use that snippet here");
  });

  it("strips list scaffolding but keeps the pause between items", () => {
    const out = speakable("- first thing\n- second thing\n- third thing");
    expect(out).toBe("first thing. second thing. third thing");
  });

  it("reads a table as rows, not pipes", () => {
    const out = speakable("| Name | State |\n| --- | --- |\n| Scout | idle |");
    expect(out).not.toContain("|");
    expect(out).not.toContain("---");
    expect(out).toContain("Scout, idle");
  });

  it("drops emphasis markers, emoji and checkboxes", () => {
    expect(speakable("**Done** ✅ — [x] shipped the _thing_")).toBe("Done — shipped the thing");
  });

  it("gives a heading a full stop so the voice breathes", () => {
    expect(speakable("## Results\nAll green")).toBe("Results. All green");
  });

  it("collapses the punctuation its own substitutions create", () => {
    expect(speakable("Done.\n\n\n- one\n\n- two")).toBe("Done. one. two");
  });

  it("is empty for empty input", () => {
    expect(speakable("")).toBe("");
    expect(speakable("   \n\n  ")).toBe("");
  });

  it("joins message blocks into something a voice can read", () => {
    expect(
      speechFromBlocks([
        { kind: "text", text: "Done." },
        { kind: "ask", text: "Ship it?", status: "pending" },
      ]),
    ).toContain("Ship it?");
  });

  it("reads a question card's text, never what an option does (CA21)", () => {
    expect(
      speechFromBlocks([
        {
          kind: "ask",
          text: "Which fridge?",
          status: "pending",
          questions: [
            {
              id: "q1",
              question: "Which fridge?",
              options: [
                { id: "q1o1", label: "Freestanding", description: "Fits most kitchens" },
                { id: "q1o2", label: "Built-in", recommended: true },
              ],
            },
          ],
        },
      ]),
    ).toBe("Which fridge?");
  });
});

describe("toUtterances", () => {
  it("splits on sentences", () => {
    const out = toUtterances("The tests pass now. I changed two files. Want me to push it?");
    expect(out).toHaveLength(3);
    expect(out[0]).toBe("The tests pass now.");
    expect(out[2]).toBe("Want me to push it?");
  });

  it("does not split inside a decimal or an abbreviation", () => {
    const out = toUtterances(
      "It dropped to 11.7 seconds per step, i.e. about half of what it was before.",
    );
    expect(out).toHaveLength(1);
  });

  it("glues a fragment onto its neighbour", () => {
    const out = toUtterances("Yes. The whole suite is green and nothing else changed.");
    expect(out).toHaveLength(1);
    expect(out[0]).toContain("Yes.");
  });

  it("breaks a runaway sentence at a clause, never mid-word", () => {
    const long = `I looked at ${Array.from({ length: 40 }, (_, i) => `item ${i}`).join(", ")} and finished.`;
    const out = toUtterances(long, { maxChars: 120 });
    expect(out.length).toBeGreaterThan(1);
    for (const piece of out) expect(piece.length).toBeLessThanOrEqual(140);
    expect(out.join(" ")).toContain("item 39");
  });

  it("runs its input through the spoken register first", () => {
    const out = toUtterances("Fixed it.\n\n```js\nconsole.log(1)\n```\n\nShipped.");
    expect(out.join(" ")).not.toContain("console.log");
  });

  it("is empty for text that speaks to nothing", () => {
    expect(toUtterances("")).toEqual([]);
  });
});

describe("narrateTool", () => {
  it("turns tool names into something worth hearing", () => {
    expect(narrateTool("Bash")).toBe("running a command");
    expect(narrateTool("Read")).toBe("reading a file");
    expect(narrateTool("Edit")).toBe("editing a file");
    expect(narrateTool("WebSearch")).toBe("searching the web");
    expect(narrateTool("screenshot")).toBe("looking at the screen");
    expect(narrateTool("computer_observe")).toBe("looking at the screen");
    expect(narrateTool("browser_snapshot")).toBe("using the page");
    expect(narrateTool("write_file")).toBe("writing a file");
  });

  it("stays quiet for a helper, which the conversation does not show", () => {
    expect(narrateTool("run_subagent")).toBeNull();
  });

  it("sees through an MCP tool prefix", () => {
    expect(narrateTool("mcp__computer__click")).toBe("using the computer");
    expect(narrateTool("mcp__agents__ask_bot")).toBe("asking a teammate");
  });

  it("stays quiet for chips the user is already told about another way", () => {
    expect(narrateTool("auto-approved Bash:git (always allowed)")).toBeNull();
    expect(narrateTool("error: claude exited 1")).toBeNull();
    expect(narrateTool("")).toBeNull();
  });

  it("falls back to naming an unknown tool, without reading its argv", () => {
    expect(narrateTool("deploy_thing")).toBe("running deploy_thing");
    expect(narrateTool('curl -X POST "https://x/y" --data @{}')).toBeNull();
  });
});

describe("spokenDecision", () => {
  it("accepts a clear yes or no and refuses a sentence that merely contains one", () => {
    expect(spokenDecision("yes")).toBe("yes");
    expect(spokenDecision("No thanks")).toBe("no");
    expect(spokenDecision("I'm sure that's fine, go look at the logs")).toBeNull();
    expect(spokenDecision("")).toBeNull();
  });
});

describe("liveVoiceReply", () => {
  it("renders a list, table, link and code as speech before applying the limit", () => {
    expect(
      liveVoiceReply([
        { kind: "text", text: "- Apples\n- Pears" },
        { kind: "text", text: "| Fruit | Count |\n| --- | --- |\n| Apples | Two |" },
        { kind: "text", text: "See [details](https://example.com)" },
        { kind: "text", text: `\`\`\`ts\n${"const x = 1;\n".repeat(150)}\`\`\`` },
      ]),
    ).toMatch(
      /^Apples\. Pears\. Fruit, Count[. ]*Apples, Two\. See details\. \(a TypeScript code block\)$/,
    );
  });

  it("keeps a short answer intact", () => {
    expect(liveVoiceReply([{ kind: "text", text: "All done!" }])).toBe("All done!");
  });

  it("stays silent for an empty reply", () => {
    expect(liveVoiceReply([])).toBe("");
  });

  it("keeps the last complete sentence that leaves room for the referral", () => {
    const prefix = "Ready. ".repeat(209).trim();
    expect(
      liveVoiceReply([
        { kind: "text", text: `${prefix} Another complete sentence. More details follow.` },
      ]),
    ).toBe(`${prefix} The rest is in the thread.`);
  });

  it("cuts an oversized sentence at the last word that fits", () => {
    const text = "word ".repeat(301);
    expect(liveVoiceReply([{ kind: "text", text }])).toBe(
      `${"word ".repeat(294).trim()}… The rest is in the thread.`,
    );
  });

  it.each([
    [
      "numeric list",
      `Here is your agenda.\n${"- Meeting in room 10\n".repeat(100)}`,
      "Meeting in room 10",
    ],
    [
      "numeric table",
      `| Name | Amount |\n| --- | --- |\n${"| Alex | 100 |\n".repeat(180)}`,
      "Alex, 100",
    ],
    ["text without spaces", "明日は晴れです。".repeat(250), "明日は晴れです。"],
    [
      "text with only an early space",
      `天気\n${"明日は晴れです。".repeat(250)}`,
      "明日は晴れです。",
    ],
  ])("keeps content from a long %s before the referral", (_, text, content) => {
    const reply = liveVoiceReply([{ kind: "text", text }]);
    expect(reply.slice(750)).toContain(content);
    expect(reply.endsWith("The rest is in the thread.")).toBe(true);
    expect(reply.length).toBeLessThanOrEqual(1500);
  });
});
