import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const server = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const reply = (value: unknown) => res.end(JSON.stringify(value));
  if (req.headers.cookie || req.headers.origin !== "tangow://") return res.writeHead(403).end();
  if (req.url === "/api/auth/sign-in/email") {
    if (JSON.parse(body).password === "wrong")
      return res.writeHead(307, { Location: "/redirect" }).end();
    res.setHeader("Set-Cookie", "ignored=yes; Path=/");
    return reply({ token: "fixture" });
  }
  if (req.url === "/redirect") return reply({ token: "fixture" });
  if (req.headers.authorization !== "Bearer fixture") return res.writeHead(401).end();
  if (req.url === "/rpc/me") return reply({ json: { spaceId: "home", primaryBotId: null } });
  if (req.url === "/rpc/spaces/list")
    return reply({ json: { spaces: [{ id: "home", bots: [], botSections: [] }] } });
  if (req.url === "/api/auth/sign-out") return reply({});
  res.writeHead(404).end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const { port } = server.address() as AddressInfo;
await writeFile("TangowUITests/Fixture.swift", `let port = ${port}\n`);
const child = spawn("bash", ["verify.sh"], { stdio: "inherit" });
const [code] = await once(child, "exit");
server.close();
process.exitCode = code ?? 1;
