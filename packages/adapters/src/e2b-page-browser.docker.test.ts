import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import {
  managedDesktopOperationCommand,
  shellQuote,
  stopAllDesktopBrowsersCommand,
} from "@tangow/core/node/desktop-runtime";
import { describe, expect, it } from "vitest";
import { dockerE2BMachine } from "./e2b-machine.test-support.js";
import { E2BSandboxProvider } from "./e2b-sandbox.js";

const context = {
  operationId: "browser-proof",
  traceId: "browser-proof",
  userId: "user",
  spaceId: "space",
  botId: "bot",
  screenLeaseId: "run:1",
  signal: new AbortController().signal,
};
const computer = { id: "machine", providerRef: "machine", kind: "e2b" as const, botId: "home" };
const image = process.env.TANGOW_COMPUTER_IMAGE ?? "tangow/computer:local";
const environment = {
  homeDir: "/home/user",
  workspaceDir: "/home/user/tangow-home",
  browserProfilesDir: "/home/user/tangow-home/.browser-profiles",
  displayStart: 20,
  portStart: 6100,
};
const key = createHash("sha256").update("bot").digest("hex").slice(0, 32);
const registry = `/tmp/tangow/desktop-assignments/${key}`;

async function ready(f: Awaited<ReturnType<typeof dockerE2BMachine>>, command: string) {
  const result = await f.exec(
    `for i in $(seq 1 200); do if ${command}; then exit 0; fi; sleep 0.025; done; exit 1`,
  );
  expect(result.exitCode, result.stderr).toBe(0);
}

describe.skipIf(process.env.VERIFY_DOCKER_TEAM_SCREENS !== "1")(
  "E2B browser on canonical Linux",
  () => {
    it("navigates, snapshots, fills and clicks the same visible Chrome as computer actions", async () => {
      const f = await dockerE2BMachine(image);
      try {
        const localHelper = await readFile(
          new URL("../../../infra/sandboxes/computer/tangow-page-browser", import.meta.url),
        );
        expect(
          (await f.exec("sha256sum /usr/local/bin/tangow-page-browser")).stdout.split(" ")[0],
        ).toBe(createHash("sha256").update(localHelper).digest("hex"));
        const html =
          "<title>Browser form</title><h1>Browser agreement</h1><label>Name<input id=\"name\"></label><label>Password<input id=\"password\" type=\"password\"></label><button onclick=\"document.title='Saved '+document.querySelector('#name').value+(document.querySelector('#password').value==='dummy-login-value'?' with password':'');document.querySelector('h1').textContent=document.title\">Save</button>";
        const origin = "https://127.0.0.1:8123";
        const server = `import ssl\nfrom http.server import BaseHTTPRequestHandler, HTTPServer\nclass Handler(BaseHTTPRequestHandler):\n def do_GET(self):\n  self.send_response(200); self.end_headers(); self.wfile.write(${JSON.stringify(html)}.encode())\nserver = HTTPServer(('127.0.0.1',8123),Handler)\ntls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)\ntls.load_cert_chain('/tmp/login.crt', '/tmp/login.key')\nserver.socket = tls.wrap_socket(server.socket,server_side=True)\nserver.serve_forever()`;
        expect(
          (
            await f.exec(
              `openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -keyout /tmp/login.key -out /tmp/login.crt >/dev/null 2>&1
             python3 -c ${shellQuote(server)} </dev/null >/tmp/form.log 2>&1 &`,
            )
          ).exitCode,
        ).toBe(0);
        const provider = new E2BSandboxProvider("test-key", f.sdk);
        await provider.act(
          computer,
          { actions: [{ kind: "launch", application: "terminal" }], observe: false },
          context,
        );
        // Trust only this offline fixture's certificate in the browser on the assigned display.
        expect(
          (
            await f.exec(`pin=$(openssl x509 -in /tmp/login.crt -pubkey -noout | openssl pkey -pubin -outform DER | openssl dgst -sha256 -binary | openssl base64 -A)
          DISPLAY=:20 HOME=/home/user tangow-browser --ignore-certificate-errors-spki-list="$pin" ${origin} </dev/null >/tmp/form-browser.log 2>&1 &`)
          ).exitCode,
        ).toBe(0);
        await ready(f, "curl -fsS http://127.0.0.1:9241/json/version >/dev/null");
        const navigate = await provider.pageBrowser(
          computer,
          { command: "navigate", url: `${origin}/form` },
          context,
        );
        expect(navigate).toMatchObject({ ok: true, title: "Browser form" });
        const before = await provider.pageBrowser(computer, { command: "snapshot" }, context);
        expect(before.ok).toBe(true);
        const name = before.elements?.find((node) => node.name === "Name");
        const save = before.elements?.find((node) => node.name === "Save");
        expect(name?.ref).toBeTruthy();
        expect(save?.ref).toBeTruthy();
        const passwordRef = before.elements?.find((node) => node.password)?.ref;
        expect(passwordRef).toBeTruthy();
        const password = "dummy-login-value";
        const signIn = async (target: string, value: string | null, ref = passwordRef) => {
          const result = await f.exec(
            `printf '%s\\n' ${shellQuote(JSON.stringify(value))} | TANGOW_CDP_PORT=9241 tangow-page-browser sign_in ${shellQuote(
              JSON.stringify({
                origin: target,
                usernameRef: name!.ref,
                username: "Ada",
                passwordRef: ref,
              }),
            )}`,
          );
          expect(result.exitCode, result.stderr).toBe(0);
          expect(result.stdout + result.stderr).not.toContain(password);
          return JSON.parse(result.stdout);
        };
        expect(await signIn("https://example.test", null)).toMatchObject({ ok: false });
        expect(await signIn(origin, null, name!.ref)).toMatchObject({ ok: false });
        expect(await signIn(origin, null)).toEqual({ ok: true });
        expect(await signIn(origin, password)).toEqual({ ok: true, filled: true });
        const acted = await provider.pageBrowser(
          computer,
          {
            command: "act",
            actions: [{ kind: "click", ref: save!.ref }],
          },
          context,
        );
        expect(acted).toMatchObject({ ok: true, completed: 1, title: "Saved Ada with password" });
        expect(JSON.stringify(acted)).not.toContain(password);
        expect(
          JSON.stringify(await provider.pageBrowser(computer, { command: "snapshot" }, context)),
        ).not.toContain(password);
        await ready(f, "DISPLAY=:20 xdotool getactivewindow getwindowname | grep -q 'Saved Ada'");
        const observation = await provider.observe(computer, context);
        expect(observation.image.length).toBeGreaterThan(1000);
        if (process.env.COMPUTER_BROWSER_PROOF_PNG)
          await writeFile(process.env.COMPUTER_BROWSER_PROOF_PNG, observation.image);
        const policy = `
import runpy
helper = runpy.run_path("/usr/local/bin/tangow-page-browser")
client = helper["CdpClient"](helper["discover_ws_url"](9241))
client.connect()
session = helper["attach_page"](client)
client.call("Page.navigate", {"url": "chrome://policy"}, session_id=session)
import time
for _ in range(100):
    try:
        context = helper["ensure_world"](client, helper["main_frame"](client, session))
        row = helper["eval_json"](client, session, context, """
          (() => {
            const find = (root) => Array.from(root.querySelectorAll("*")).flatMap(el =>
              el.localName === "policy-row" ? [el] : el.shadowRoot ? find(el.shadowRoot) : []);
            const rows = Array.from(document.querySelectorAll("*")).flatMap(el =>
              el.shadowRoot ? find(el.shadowRoot) : []);
            return rows.map(el => el.shadowRoot?.textContent || el.textContent)
              .find(text => text.includes("PasswordManagerEnabled"));
          })()
        """)
        if row:
            print(row)
            break
    except RuntimeError:
        pass
    time.sleep(0.1)
`;
        const effectivePolicy = await f.exec(`python3 -c ${shellQuote(policy)}`);
        expect(effectivePolicy.stdout).toMatch(/PasswordManagerEnabled[\s\S]*false/i);
      } finally {
        await f.close();
      }
    }, 120_000);

    it("refuses release/reallocation before dispatch and while the command is unarmed", async () => {
      const f = await dockerE2BMachine(image);
      try {
        const provider = new E2BSandboxProvider("test-key", f.sdk);
        await provider.observe(computer, context);
        f.setBeforePermit(async () => {
          await provider.releaseScreen(computer, context);
          await provider.observe(computer, {
            ...context,
            botId: "other",
            screenLeaseId: "other:2",
          });
        });
        const result = await provider.pageBrowser(
          computer,
          { command: "navigate", url: "http://127.0.0.1:8123/must-not-navigate" },
          context,
        );
        expect(result).toMatchObject({ ok: false, fallback: "computer_act" });
        expect((await f.exec(`test ! -f ${registry}.slot`)).exitCode).toBe(0);
        // A greater fence must not resurrect an absent slot or supersede a current lease.
        for (const slot of ["", "0\nnew:2\nview-token\n"]) {
          await f.exec(
            slot ? `printf %s ${shellQuote(slot)} >${registry}.slot` : `rm -f ${registry}.slot`,
          );
          const operation = managedDesktopOperationCommand(
            "bot",
            "run:3",
            environment,
            ["touch", "/tmp/forbidden"],
            1000,
          );
          const denied = await f.exec(
            `printf 'TANGOW_DESKTOP_OPERATION\n' | bash -c ${shellQuote(operation)}`,
          );
          expect(denied.exitCode).toBe(75);
        }
        expect((await f.exec("test ! -e /tmp/forbidden")).exitCode).toBe(0);
        const unarmed = managedDesktopOperationCommand(
          "bot",
          "run:1",
          environment,
          ["touch", "/tmp/forbidden"],
          150,
        );
        const expired = await f.exec(`sleep 0.5 | bash -c ${shellQuote(unarmed)}`);
        expect([124, 137]).toContain(expired.exitCode);
        expect((await f.exec("test ! -e /tmp/forbidden")).exitCode).toBe(0);
      } finally {
        await f.close();
      }
    }, 120_000);

    it("terminates an armed blocked helper and a lock waiter on cancellation", async () => {
      const f = await dockerE2BMachine(image);
      try {
        const provider = new E2BSandboxProvider("test-key", f.sdk);
        await provider.observe(computer, context);
        // The fixed helper path remains real; a loopback CDP peer accepts and never responds.
        const blocked =
          "import socket,time\ns=socket.socket();s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1);s.bind(('127.0.0.1',9241));s.listen();open('/tmp/listening','w').close();c,a=s.accept();time.sleep(60)";

        for (const lockWait of [false, true]) {
          const controller = new AbortController();
          if (!lockWait) {
            f.setBeforePermit(async () => {
              await f.exec(stopAllDesktopBrowsersCommand(environment));
              await f.exec(`python3 -c ${shellQuote(blocked)} </dev/null >/tmp/blocked.log 2>&1 &`);
              await ready(f, "test -f /tmp/listening");
            });
          } else {
            f.setBeforePermit(async () => {
              await f.exec(
                `flock ${registry}.lifecycle-lock sh -c 'touch /tmp/locked; sleep 60' </dev/null >/tmp/lock.log 2>&1 &`,
              );
              await ready(f, "test -f /tmp/locked");
            });
          }
          const operation = provider.pageBrowser(
            computer,
            { command: "snapshot" },
            { ...context, signal: controller.signal },
          );
          await ready(
            f,
            lockWait
              ? `pgrep -f '^flock -w .* 8$' >/dev/null`
              : "pgrep -f '^python3 /usr/local/bin/tangow-page-browser snapshot' >/dev/null",
          );
          const pid = f.pid;
          if (!lockWait) {
            const release = await f.exec(`flock -n ${registry}.lifecycle-lock true`);
            expect(release.exitCode).toBe(1);
          }
          controller.abort();
          await expect(operation).rejects.toThrow();
          await ready(
            f,
            `! ps -eo pgid=,stat= | awk '$1 == ${pid} && $2 !~ /^Z/ { found=1 } END { exit !found }'`,
          );
          expect(
            (await f.exec("pgrep -f '^python3 /usr/local/bin/tangow-page-browser' || true")).stdout,
          ).toBe("");
        }
      } finally {
        await f.close();
      }
    }, 120_000);
  },
);
