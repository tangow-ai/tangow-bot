import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, it } from "vitest";
import { EVAL_CASES } from "./cases.js";
import { MEMORY_CASES } from "./memory/cases.js";

it.each([
  { flags: [], example: "workspace-memory-isolation:", count: EVAL_CASES.length },
  { flags: ["--memory"], example: "C12c:", count: MEMORY_CASES.length },
])(
  "lists $count cases offline without a generated database client or adapters",
  ({ flags, example, count }) => {
    const guard = `
    import { registerHooks } from 'node:module';
    registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === '@tangow/db' || specifier === '@tangow/adapters') {
          throw new Error('Runtime imported before database generation');
        }
        return nextResolve(specifier, context);
      }
    });
  `;
    const output = execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--import",
        `data:text/javascript,${encodeURIComponent(guard)}`,
        path.resolve(import.meta.dirname, "../cli/evals.ts"),
        "--list",
        ...flags,
      ],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect(output).toContain(example);
    expect(output.trim().split("\n")).toHaveLength(count);
  },
);
