// A made-up account with one 200-entry conversation: 40 images, 10 files, 10 link cards.
// node server.mjs [port]. Reads pictures from ./art (see art.sh). Every start names its messages and
// artifacts anew, so no app finds them in its cache. /count says how many artifacts were asked for.
import { createServer } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
const port = Number(process.argv[2] ?? 3990);
const art = Object.fromEntries(readdirSync(new URL("./art/", import.meta.url)).map((f) => [f.split(".")[0], readFileSync(new URL(`./art/${f}`, import.meta.url)).toString("base64")]));
const run = Date.now().toString(36);
const asked = [];
const start = Date.parse("2026-01-05T09:00:00.000Z");
const words = "The notes are ready to read, and the venue is booked for the spring. ";
let photo = 0, page = 0;
const entries = Array.from({ length: 200 }, (_, i) => {
  const mine = i % 4 === 0;
  const blocks = [];
  if (i % 5 === 2) {
    const n = photo++ % 40;
    blocks.push({ kind: "image", artifactId: `${run}-p${n}`, mimeType: n % 2 ? "image/png" : "image/jpeg", name: `photo ${n}` });
  } else if (i % 20 === 6) {
    blocks.push({ kind: "text", text: "Here is the file." }, { kind: "file", artifactId: `${run}-f${i}`, mimeType: "application/pdf", name: `Budget ${i}.pdf`, size: 48_000 + i });
  } else if (i % 20 === 13) {
    const n = page++, url = `https://www.example.com/plan/${n}`;
    blocks.push({ kind: "text", text: `Read this\n\n${url}` }, { kind: "link_preview", url, format: n % 2 ? "compact" : "large", title: `The spring plan, week ${n}`, image: { artifactId: `${run}-c${n}`, width: 1200, height: 628 } });
  } else blocks.push({ kind: "text", text: mine ? `Question ${i}` : `**Answer ${i}**\n\n${words.repeat(1 + (i % 4))}\n\n- one\n- two` });
  return { id: `${run}-e${i}`, sessionId: "s", seq: i + 1, parentId: i ? `${run}-e${i - 1}` : null, ts: new Date(start + i * 60_000).toISOString(), type: mine ? "user.message" : "assistant.text", payload: { blocks, ...(mine && { source: "app" }) }, ...(!mine && { runId: `${run}-r${i}`, botId: "b" }) };
});
const bot = { id: "b", spaceId: "home", name: "Scroller", title: "", description: "", instructions: "", preview: "Ready.", avatarCharacter: "atlas", unread: false, notifyOnFinish: true, isOwner: true, pinned: false, archivedAt: null, sectionId: null, status: "completed", threadId: "t", updatedAt: "2026-01-05T11:00:00.123Z", createdAt: "2026-01-05T09:00:00.123Z" };
const me = { userId: "me", id: "me", name: "Sam Lee", email: "sam@example.invalid", spaceId: "home", primaryBotId: null, image: null };
const answers = {
  me: () => me,
  "spaces/list": () => ({ current: { id: "home", name: "Personal", bots: [bot], groups: [], botSections: [] }, spaces: [{ id: "home", name: "Personal", role: "owner", bots: [bot], groups: [], botSections: [] }] }),
  "threads/get": () => ({ threadId: "t", botId: "b", cursor: Math.floor(Date.now() / 1000), entries, olderCursor: null, progress: [], run: null, activeRuns: [] }),
  health: () => ({ ok: true, status: "ok", service: "tangow" }),
  "threads/markRead": () => ({ ok: true }),
};
createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const reply = (value, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
  const path = req.url.split("?")[0];
  if (path === "/count") return reply({ asked: new Set(asked).size, requests: asked.length, unknown: asked.filter((id) => !id.startsWith(`${run}-`)).length });
  if (path === "/api/auth/sign-in/email") return reply({ token: "fixture", redirect: false, user: { id: "me", ...me } });
  if (path === "/api/auth/get-session") return reply({ session: { id: "x", token: "fixture", userId: "me", expiresAt: "2030-01-01T00:00:00.000Z" }, user: { ...me, emailVerified: true } });
  if (path === "/rpc/threads/subscribe") {
    res.writeHead(200, { "Content-Type": "text/event-stream" }).flushHeaders();
    const beat = setInterval(() => res.write(": keepalive\n\n"), 5000);
    return res.on("close", () => clearInterval(beat));
  }
  if (path === "/rpc/artifacts/get") {
    const id = JSON.parse(body).json.artifactId;
    asked.push(id);
    const bytes = id.startsWith(`${run}-`) ? art[id.slice(run.length + 1)] : undefined;
    // About what a phone network takes to start answering.
    return setTimeout(() => bytes ? reply({ json: { id, name: id, mimeType: "image/jpeg", size: bytes.length, contentBase64: bytes } }) : reply({ json: { message: "Resource not found" } }, 404), 100);
  }
  const answer = answers[path.replace("/rpc/", "")];
  if (answer) return reply({ json: answer() });
  console.log("unknown", req.method, req.url, body.slice(0, 200));
  reply({ json: { message: "Resource not found" } }, 404);
}).listen(port, "127.0.0.1", () => console.log("ready", port));
