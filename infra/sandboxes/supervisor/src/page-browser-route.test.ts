import { PassThrough, Readable } from "node:stream";
import { resolveSupervisorToken } from "@tangow/core";
import { beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ exec: vi.fn(), inspect: vi.fn() }));
vi.mock("dockerode", () => ({
  default: class {
    getContainer() {
      return mock;
    }
  },
}));

import { supervisorApp } from "./index.js";

beforeEach(() => {
  mock.exec.mockReset();
  mock.inspect.mockReset();
  mock.inspect.mockResolvedValue({
    Config: {
      Labels: { "tangow.managed": "true", "tangow.botId": "home", "tangow.spaceId": "space" },
    },
  });
  mock.exec.mockImplementation(async (options: { Cmd: string[] }) => ({
    start: async () =>
      Readable.from([
        Buffer.from(
          options.Cmd.includes("/usr/local/bin/tangow-page-browser")
            ? JSON.stringify({
                ok: true,
                url: "https://example.test",
                title: "Fixture",
                tree: "",
                elements: [
                  {
                    ref: "e1",
                    role: "textbox",
                    name: "Expiry",
                    frameOrigin: "https://frame.test",
                    valueStatus: "filled",
                  },
                ],
              })
            : "",
        ),
      ]),
    inspect: async () => ({ ExitCode: 0 }),
  }));
});

async function snapshot(id: string, screen: string, lease: string, home = "home") {
  return supervisorApp.request(`/computers/${id}/browser`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${resolveSupervisorToken(process.env)}`,
      "content-type": "application/json",
      "x-tangow-bot-id": home,
      "x-tangow-space-id": "space",
      "x-tangow-screen-id": screen,
      "x-tangow-screen-lease-id": lease,
    },
    body: JSON.stringify({ command: "snapshot" }),
  });
}

it("resolves the owned display and refuses an older fence before running the helper", async () => {
  expect(await (await snapshot("computer-lease", "first", "run:2")).json()).toMatchObject({
    ok: true,
    elements: [{ ref: "e1", frameOrigin: "https://frame.test", valueStatus: "filled" }],
  });
  expect(await (await snapshot("computer-lease", "second", "other:2")).json()).toMatchObject({
    ok: true,
  });
  expect(mock.exec.mock.calls.at(-1)?.[0]).toMatchObject({
    Env: [
      "DISPLAY=:2",
      "TANGOW_CDP_PORT=9223",
      "HOME=/home/tangow",
      "TANGOW_BROWSER_WATCH_STDIN=1",
    ],
  });
  mock.exec.mockClear();
  expect(await (await snapshot("computer-lease", "first", "run:1")).json()).toMatchObject({
    ok: false,
  });
  expect(mock.exec).not.toHaveBeenCalled();
});

it("rejects another computer identity before any command executes", async () => {
  expect(
    await (await snapshot("computer-identity", "first", "run:1", "foreign-home")).json(),
  ).toMatchObject({ ok: false });
  expect(mock.exec).not.toHaveBeenCalled();
});

it.each(["http", "https"])(
  "rejects %s URL credentials before executing any command",
  async (scheme) => {
    const response = await supervisorApp.request("/computers/computer-credentials/browser", {
      method: "POST",
      headers: {
        authorization: `Bearer ${resolveSupervisorToken(process.env)}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        command: "navigate",
        url: `${scheme}://example:fake-password@example.test`,
      }),
    });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(mock.exec).not.toHaveBeenCalled();
    expect(mock.inspect).not.toHaveBeenCalled();
  },
);

it.each([
  { command: "act", actions: [{ kind: "click", ref: "test-ref" }] },
  {
    command: "sign_in",
    origin: "https://example.test",
    passwordRef: "e2",
    password: "dummy-login-value",
  },
  {
    command: "fill_protected",
    pageOrigin: "https://example.test",
    fields: [{ kind: "number", ref: "e2", origin: "https://example.test" }],
    values: ["4242424242424242"],
  },
])("closes helper stdin on cancellation of $command", async (body) => {
  const stream = new PassThrough();
  const controller = new AbortController();
  const write = vi.spyOn(stream, "write");
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const defaultExec = mock.exec.getMockImplementation()!;
  mock.exec.mockImplementation(async (options: { Cmd: string[]; AttachStdin?: boolean }) => {
    if (!options.Cmd.includes("/usr/local/bin/tangow-page-browser")) return defaultExec(options);
    expect(options.AttachStdin).toBe(true);
    return {
      start: async (options: { stdin: boolean }) => {
        expect(options.stdin).toBe(true);
        started();
        return stream;
      },
      inspect: async () => ({ ExitCode: 130 }),
    };
  });
  const response = supervisorApp.request("/computers/computer-cancel/browser", {
    method: "POST",
    signal: controller.signal,
    headers: {
      authorization: `Bearer ${resolveSupervisorToken(process.env)}`,
      "content-type": "application/json",
      "x-tangow-bot-id": "home",
      "x-tangow-space-id": "space",
    },
    body: JSON.stringify(body),
  });
  await ready;
  if (body.password || body.values) {
    await vi.waitFor(() =>
      expect(write).toHaveBeenCalledExactlyOnceWith(
        `${JSON.stringify(body.password ?? body.values)}\n`,
      ),
    );
    expect(JSON.stringify(mock.exec.mock.calls)).not.toMatch(/dummy-login-value|4242424242424242/);
  }
  controller.abort();
  expect(await (await response).json()).toMatchObject({ ok: false, uncertain: true });
  expect(stream.destroyed).toBe(true);
});
