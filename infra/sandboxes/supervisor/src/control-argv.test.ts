import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { browserProfilePathForScreen } from "@tangow/core/node/desktop-runtime";
import { describe, expect, it } from "vitest";
import type { ComputerRuntime } from "./computer-runtime.js";
import { createComputerSession } from "./computer-session.js";
import { containerActionStep } from "./supervisor-logic.js";

const profile = browserProfilePathForScreen("test-bot");
const display = ":7";
const controlPath = path.resolve(import.meta.dirname, "../../computer/control.py");

function check(argv: string[]) {
  const probe = spawnSync(
    "python3",
    [
      "-c",
      [
        "import importlib.util, json, sys",
        "from unittest.mock import patch",
        "spec = importlib.util.spec_from_file_location('control_probe', sys.argv[1])",
        "module = importlib.util.module_from_spec(spec)",
        "spec.loader.exec_module(module)",
        "argv = json.loads(sys.argv[2])",
        "allowed = module.allowed_control_argv(argv, sys.argv[3])",
        "long_lived = module.is_long_lived_control(argv) if allowed else False",
        "if long_lived:",
        "  with patch.object(module.subprocess, 'Popen') as popen:",
        "    popen.return_value.wait.return_value = 0",
        "    module.run_control_argv(argv, sys.argv[3])",
        "    assert popen.call_args.args[0] == argv, 'profile must survive execution'",
        "    assert popen.call_args.kwargs['env']['DISPLAY'] == sys.argv[3]",
        "print(json.dumps({'allowed': allowed, 'longLived': long_lived}))",
      ].join("\n"),
      controlPath,
      JSON.stringify(argv),
      display,
    ],
    { encoding: "utf8" },
  );
  expect(probe.status, probe.stderr).toBe(0);
  return JSON.parse(probe.stdout);
}

describe.each([undefined, profile])(
  "supervisor/controller argv contract (profile=%s)",
  (browserProfile) => {
    it.each([
      { kind: "open" as const, path: "https://example.com" },
      { kind: "launch" as const, application: "chromium", uri: "https://example.com" },
      { kind: "launch" as const, application: "chromium" },
      { kind: "launch" as const, application: "tangow-terminal" },
      { kind: "launch" as const, application: "terminal" },
      { kind: "launch" as const, application: "files" },
      { kind: "launch" as const, application: "office" },
      { kind: "launch" as const, application: "WrItEr" },
    ])("accepts generated $kind argv and identifies a long-lived process", (action) => {
      const step = containerActionStep(action, display, browserProfile);
      if (!("argv" in step)) throw new Error("expected command");
      if (
        browserProfile &&
        (action.kind === "open" || (action.kind === "launch" && action.application === "chromium"))
      ) {
        expect(step.argv[2]).toBe(`TANGOW_BROWSER_PROFILE=${browserProfile}`);
      }
      expect(check(step.argv)).toEqual({ allowed: true, longLived: true });
    });

    it("accepts generated keyboard input without treating it as a long-lived process", () => {
      const step = containerActionStep({ kind: "key", key: "Enter" }, display, browserProfile);
      if (!("argv" in step)) throw new Error("expected command");
      expect(check(step.argv)).toEqual({ allowed: true, longLived: false });
    });
  },
);

describe("typed text reaches xdotool on stdin, never in its arguments", () => {
  const text = "--example café\nsecond line";

  function runWithXdotoolStub(args: string[], input: string) {
    const binDir = mkdtempSync(path.join(tmpdir(), "tangow-control-"));
    try {
      writeFileSync(
        path.join(binDir, "xdotool"),
        '#!/usr/bin/env python3\nimport json, sys\nprint(json.dumps({"argv": sys.argv[1:], "stdin": sys.stdin.read()}))\n',
        { mode: 0o755 },
      );
      const probe = spawnSync("python3", args, {
        encoding: "utf8",
        env: { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}` },
        input,
      });
      expect(probe.status, probe.stderr).toBe(0);
      return JSON.parse(probe.stdout) as { argv: string[]; stdin: string };
    } finally {
      rmSync(binDir, { recursive: true, force: true });
    }
  }

  it("through the control service", () => {
    const step = containerActionStep({ kind: "clipboard", text }, display);
    const received = runWithXdotoolStub(
      [
        "-B",
        "-c",
        [
          "import json, runpy, sys",
          "control = runpy.run_path(sys.argv[1])",
          "argv = json.load(sys.stdin)['argv']",
          "assert control['allowed_control_argv'](argv, sys.argv[2])",
          "control['run_control_argv'](argv, sys.argv[2])",
        ].join("\n"),
        controlPath,
        display,
      ],
      JSON.stringify(step),
    );
    expect(received.argv).not.toContain(text);
    expect(received.stdin).toBe(text);
  });

  it("through the exec fallback when the control service is unavailable", async () => {
    let received: { argv: string[]; stdin: string } | undefined;
    const session = createComputerSession({
      exec: async (_id: string, argv: string[], options: { stdin?: Buffer }) => {
        expect(argv.join(" ")).not.toContain(text);
        received = runWithXdotoolStub(argv.slice(1), options.stdin?.toString("utf8") ?? "");
        return { stdout: "", stderr: "", code: 0 };
      },
    } as unknown as ComputerRuntime);
    await session.applyComputerActions("computer", [{ kind: "clipboard", text }], display);
    expect(received?.argv).not.toContain(text);
    expect(received?.stdin).toBe(text);
  });
});

describe("controller argv restrictions", () => {
  it.each([
    ["env", `DISPLAY=${display}`, `TANGOW_BROWSER_PROFILE=${profile}`],
    ["env", `DISPLAY=${display}`, "TANGOW_BROWSER_PROFILE=", "tangow-browser"],
    ["env", `DISPLAY=${display}`, `TANGOW_BROWSER_PROFILE=${profile}a`, "tangow-browser"],
    [
      "env",
      `DISPLAY=${display}`,
      `TANGOW_BROWSER_PROFILE=${profile.toUpperCase()}`,
      "tangow-browser",
    ],
    ["env", `DISPLAY=${display}`, `TANGOW_BROWSER_PROFILE=${profile}`, "tangow-terminal"],
    [
      "env",
      `DISPLAY=${display}`,
      `TANGOW_BROWSER_PROFILE=${profile}`,
      "/usr/bin/xdg-open",
      "https://example.com",
    ],
    ["env", `DISPLAY=${display}`, `TANGOW_BROWSER_PROFILE=${profile}`, "xdg-open"],
    [
      "env",
      `DISPLAY=${display}`,
      `TANGOW_BROWSER_PROFILE=${profile}`,
      "tangow-browser",
      "one",
      "two",
    ],
    ["env", "DISPLAY=:8", `TANGOW_BROWSER_PROFILE=${profile}`, "tangow-browser"],
    ["env", "DISPLAY=:8", "xdg-open", "https://example.com"],
    ["env", `DISPLAY=${display}`, "LD_PRELOAD=/tmp/unsafe", "xdg-open", "https://example.com"],
    ["env", `DISPLAY=${display}`, "TANGOW_BROWSER_PROFILE=/tmp/unsafe", "tangow-browser"],
    ["env", `DISPLAY=${display}`, `TANGOW_BROWSER_PROFILE=${profile}/../other`, "tangow-browser"],
    ["env", `DISPLAY=${display}`, `TANGOW_BROWSER_PROFILE=${profile}`, "sh", "-c", "true"],
    ["env", `DISPLAY=${display}`, `TANGOW_BROWSER_PROFILE=${profile}`, "xdotool", "key", "Return"],
    [
      "env",
      `DISPLAY=${display}`,
      `TANGOW_BROWSER_PROFILE=${profile}`,
      `TANGOW_BROWSER_PROFILE=${profile}`,
      "tangow-browser",
    ],
  ])("rejects malformed or unauthorized argv %j", (...argv) => {
    expect(check(argv).allowed).toBe(false);
  });
});
