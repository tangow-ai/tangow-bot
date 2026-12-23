import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

let reads = 0;
const server = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const reply = (value: unknown) => res.end(JSON.stringify(value));
  if (req.headers.cookie || req.headers.origin !== "tangow://") return res.writeHead(403).end();
  if (req.url === "/api/auth/sign-in/email") {
    const { password } = JSON.parse(body);
    if (password.endsWith("redirect")) return res.writeHead(307, { Location: "/redirect" }).end();
    if (password === "wrong") {
      res.statusCode = 401;
      return reply({ message: "Incorrect password." });
    }
    res.setHeader("Set-Cookie", "ignored=yes; Path=/");
    return reply({ token: "fixture" });
  }

  if (req.url === "/redirect") return reply({ token: "fixture" });
  if (req.headers.authorization !== "Bearer fixture") return res.writeHead(401).end();
  if (req.url === "/rpc/me") return reply({ json: { spaceId: "home", primaryBotId: null } });
  if (req.url === "/rpc/spaces/list") {
    reads++;
    if (reads === 3) return res.writeHead(503).end();
    if (reads === 1) {
      return reply({
        json: { current: { id: "home", bots: [] }, spaces: [{ id: "home", botSections: [] }] },
      });
    }
    const bots = [
      {
        name: "Researcher for product launches and customer interviews",
        preview: "The interview notes are ready.",
        avatarCharacter: "atlas",
        unread: true,
        notifyOnFinish: true,
      },
      {
        name: "Writer",
        preview: "Draft the reply to the refund request.",
        avatarCharacter: "ivy",
        unread: true,
        notifyOnFinish: false,
      },
      {
        name: "Planner",
        preview: "",
        title: "Weekly planning",
        avatarCharacter: "scout",
        isOwner: false,
        notifyOnFinish: false,
      },
      { name: "Release notes", preview: "", avatarCharacter: "genie", notifyOnFinish: false },
    ].map((bot, index) => ({
      id: String(index),
      isOwner: true,
      updatedAt: "2025-01-03T11:00:00.123Z",
      ...bot,
    }));
    return reply({
      json: { current: { id: "home", bots }, spaces: [{ id: "home", botSections: [] }] },
    });
  }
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
