import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout } from "node:timers/promises";
import { crc32, deflateSync } from "node:zlib";

let memory = {
  id: "doc",
  scope: "bot",
  path: "Writing style",
  content: "Use short sentences and concrete examples.",
  revision: 1,
  updatedAt: "2026-01-01T00:00:00Z",
};
let nightFailed = true;
let dreamOn = true;
let nightModel: { provider: string; modelId: string } | null = null;
const review = () => ({
  dreamOn,
  nightModel,
  nightFailed,
  timezone: "Europe/Paris",
  nightStartedAt: "2026-03-16T02:00:00Z",
  nightEndedAt: "2026-03-16T02:12:00Z",
});
let recall: { provider: string; modelId: string } | null = null;
let personal = { ...memory, id: "personal", scope: "user", path: "Preferences" };
let calendarRead = true;
let calendarWrites = 0;
let taskRecaps = 0;
let taskLogs = 0;
let failNightRead = false;
let disconnected = false;
const findings = [
  { id: "weekly", text: "The studio meets on Tuesday mornings.", apps: ["Calendar", "Mail"] },
  { id: "draft", text: "The next draft is due on Friday.", apps: ["Mail"] },
].map((row) => ({
  ...row,
  firstSeenAt: "2026-03-10T12:00:00Z",
  lastSeenAt: "2026-03-12T12:00:00Z",
}));
let correctionAttempts = 0;
const records = [
  {
    id: "brief",
    text: "Keep summaries short and use examples.",
    scope: "user",
    source: { botId: "1", messageId: "e185" },
    canDelete: true,
  },
  {
    id: "review",
    text: "We review drafts on Fridays.",
    scope: "space",
    source: null,
    apps: ["Calendar", "Mail"],
    canDelete: false,
  },
  {
    id: "outline",
    text: "Start each draft with an outline.",
    scope: "bot",
    source: { botId: "1", messageId: "e185" },
    canDelete: true,
  },
  { id: "team", text: "Use the shared glossary.", scope: "team", source: null, canDelete: false },
].map((row) => ({ ...row, createdAt: "2026-03-12T12:00:00Z" }));
const removedNote = {
  id: "old",
  scope: "bot",
  text: "Send the outline on Monday mornings.",
  createdAt: "2026-03-12T12:00:00Z",
  source: null,
  canDelete: true,
};
let chosen = false;
let staleKey = false;
const prompts: object[] = [];
function promptEntry(type: string, payload: object) {
  const seq = prompts.length + 1;
  prompts.push({
    id: `p${seq}`,
    sessionId: "cards",
    seq,
    parentId: seq === 1 ? null : `p${seq - 1}`,
    ts: new Date().toISOString(),
    botId: "extra1",
    runId: "plan",
    type,
    payload,
  });
}
promptEntry("run.started", {
  trigger: { kind: "direct" },
  model: { provider: "p", id: "m" },
  effort: null,
});
const city = {
  kind: "ask",
  text: "Which city?",
  actions: [
    { id: "paris", label: "Paris" },
    { id: "rome", label: "Rome" },
  ],
};
promptEntry("assistant.ask", { block: city });
const travel: object[] = [];
function travelEntry(type: string, payload: object) {
  const seq = travel.length + 1;
  travel.push({
    id: `s${seq}`,
    sessionId: "travel",
    seq,
    parentId: seq === 1 ? null : `s${seq - 1}`,
    ts: new Date(start + seq * 1000).toISOString(),
    botId: "extra2",
    runId: "travel",
    type,
    payload,
  });
}
let proposals = false;
let approved = false;
let reads = 0;
let sharedPrimary = false;
let sharedHelper = false;
let stopFailed = false;
let starting = false;
let executor = false;
let needsModel = false;
let firstName = "Chief";
let filing = false;
let multiple = false;
let showCity = false;
let showApps = false;
let maintenance = false;
let recovering = false;
let authorized = false;
let checks = 0;
let pendingApp = "";
const mail = {
  kind: "app_connect",
  connectorId: "composio",
  provider: "gmail",
  name: "Gmail",
  description: "Search and draft email.",
  status: "pending",
};
let locatedCity = false;
const empty = (name: string) => ({ id: name, name, bots: [], groups: [], botSections: [] });
let searches = 0;
let created = false;
/** Bots whose conversation was opened. */
const seen = new Set<string>();
const sends: { text: string; clientNonce: string }[] = [];
let refused = 0;
let opened = false;
let asked = 0;
const start = Date.parse("2026-01-05T09:00:00.000Z");
for (let i = 0; i < 32; i++)
  travelEntry("assistant.text", {
    blocks: [{ kind: "text", text: `Stop ${i + 1} on the route.` }],
  });
travelEntry("run.started", {
  trigger: { kind: "direct" },
  model: { provider: "p", id: "m" },
  effort: null,
});
travelEntry("assistant.ask", {
  block: {
    kind: "ask",
    text: "Plan the trip",
    questions: [
      {
        id: "route",
        header: "Route",
        question: "Which **cities**?",
        multiSelect: true,
        options: [
          { id: "paris", label: "Paris", recommended: true, description: "Two nights" },
          { id: "rome", label: "Rome" },
        ],
      },
      { id: "date", header: "Dates", question: "When?", required: false },
    ],
  },
});
const entries: object[] = [];
function say(type: "user.message" | "assistant.text", text: string, runId?: string) {
  const seq = entries.length + 1;
  const entry = {
    id: `e${seq}`,
    sessionId: "s",
    seq,
    parentId: seq === 1 ? null : `e${seq - 1}`,
    ts: new Date(start + seq * 60_000).toISOString(),
    type,
    payload: {
      blocks: [{ kind: "text", text }],
      ...(type === "user.message" && { source: "app" }),
    },
    ...(runId && { runId, botId: "0" }),
  };
  entries.push(entry);
  return entry;
}
for (let n = 1; n <= 200; n++) {
  if (n % 2) say("user.message", `Question ${n}`);
  else
    say("assistant.text", `Answer ${n}\n\n${"The notes are ready to read. ".repeat(6)}`, `r${n}`);
}
let cursor = 1;
let run: { id: string; botId: string; status: string; error: null } | null = null;
let written = "";
const streams = new Set<ServerResponse>();
let expandedRun = false;
let olderRequests = 0;
function emit(type: string, payload: object) {
  cursor++;
  const event = {
    id: `v${cursor}`,
    spaceId: "home",
    threadId: "t",
    botId: "0",
    runId: "run",
    seq: cursor,
    type,
    createdAt: new Date().toISOString(),
    payload,
  };
  for (const stream of streams)
    stream.write(`event: message\ndata: ${JSON.stringify({ json: event })}\n\n`);
}
/** Thinks, writes a word at a time, loses the connection halfway, and finishes. */
async function answer() {
  run = { id: "run", botId: "0", status: "running", error: null };
  emit("run.started", {});
  await setTimeout(2500);
  for (let word = 1; word <= 30; word++) {
    written += `word${word} `;
    emit("thread.progress", { delta: `word${word} ` });
    if (word === 15) for (const stream of streams) stream.destroy();
    await setTimeout(80);
  }
  const entry = say("assistant.text", written, "run");
  written = "";
  emit("session.entry.appended", { entries: [entry] });
  run = null;
  emit("run.completed", {});
}

/** A group of four bots and two people. Its creator is not the one signed in. */
const crew = {
  id: "crew",
  name: "Launch crew for the spring release and its partners",
  unread: true,
  muted: false,
  pinned: false,
  sectionId: "work",
  creatorId: "noor",
  leadBotId: null,
  preview: "The venue is booked.",
  updatedAt: "2025-01-03T11:00:00.123Z",
  members: [
    {
      botId: "0",
      name: "Researcher for product launches and interviews",
      avatarCharacter: "atlas",
    },
    { botId: "1", name: "Writer", avatarCharacter: "ivy" },
    { botId: "2", name: "Planner", avatarCharacter: "scout" },
    { botId: "3", name: "Release notes", avatarCharacter: "genie" },
  ],
  people: [
    { userId: "me", name: "Example Workspace Account", image: null },
    { userId: "noor", name: "Noor Haddad", image: null },
  ],
};
const planning = {
  ...crew,
  id: "planning",
  name: "Planning",
  canManage: true,
  creatorId: "me",
  members: crew.members.slice(1, 3),
  description: "Organize the next release.",
  people: [crew.people[0]],
  leadBotId: "1",
  preview: "",
};
const quick = {
  id: "quick",
  name: "New Bot",
  preview: "",
  avatarCharacter: "scout",
  isOwner: true,
};
let quickCreated = false;
let editorial: typeof planning | undefined;
let creating = false;
let left = false;
const talk: object[] = [];
const speaking = new Map<string, { botId: string; text: string }>();
const listeners = new Set<ServerResponse>();
let count = 1;
function post(
  from: { authorId: string } | { botId: string; runId: string },
  text: string,
  answer?: object,
) {
  const seq = talk.length + 1;
  const entry = {
    id: `c${seq}`,
    sessionId: "c",
    seq,
    parentId: seq === 1 ? null : `c${seq - 1}`,
    ts: new Date(start + seq * 60_000).toISOString(),
    type: "runId" in from ? "assistant.text" : "user.message",
    payload: {
      blocks: [{ kind: "text", text }],
      ...("authorId" in from && { source: "app", authorId: from.authorId, ...answer }),
    },
    ...("runId" in from && from),
  };
  talk.push(entry);
  return entry;
}
post({ authorId: "noor" }, "Where are we on the launch?");
post({ authorId: "noor" }, "I can book the venue today.");
post({ botId: "0", runId: "c0" }, "**Three** interviews are left.");
post({ botId: "0", runId: "c1" }, "The last one is on Friday.");
post({ botId: "1", runId: "c2" }, "The announcement is ready to read.");
post({ authorId: "me" }, "Thank you both.");
post({ authorId: "noor" }, "The venue is booked.");
function tell(type: string, payload: object, botId = "0", runId?: string) {
  count++;
  const event = { id: `w${count}`, spaceId: "home", threadId: "crew", botId, runId, seq: count };
  const frame = { json: { ...event, type, createdAt: new Date().toISOString(), payload } };
  for (const listener of listeners)
    listener.write(`event: message\ndata: ${JSON.stringify(frame)}\n\n`);
}
/** Works for a while, then writes `length` words. */
async function speak(botId: string, length: number) {
  const runId = `crew${botId}`;
  speaking.set(runId, { botId, text: "" });
  tell("run.started", {}, botId, runId);
  await setTimeout(3000);
  for (let word = 1; word <= length; word++) {
    const delta = `${botId === "0" ? "launch" : "draft"}${word} `;
    speaking.get(runId)!.text += delta;
    tell("thread.progress", { delta }, botId, runId);
    await setTimeout(150);
  }
  const entry = post({ botId, runId }, speaking.get(runId)!.text);
  speaking.delete(runId);
  tell("session.entry.appended", { entries: [entry] }, botId, runId);
  tell("run.completed", {}, botId, runId);
}
type Sent = {
  text?: string;
  reaction?: string;
  messageId?: string;
  replyToMessageId?: string;
  clientNonce?: string;
  mentions?: { kind: string; id: string }[];
};
/** What a message says besides its words. A reaction is a reply that holds only an emoji. */
const answering = ({ messageId, replyToMessageId, clientNonce }: Sent) => ({
  clientNonce,
  ...((messageId ?? replyToMessageId) && { replyTo: { entryId: messageId ?? replyToMessageId } }),
});
/** What the second helper and the person said. It takes replies and reactions, and never answers. */
const notes: object[] = [];
const readers = new Set<ServerResponse>();
function note(text: string, runId?: string, answer?: object) {
  const seq = notes.length + 1;
  const entry = {
    id: `n${seq}`,
    sessionId: "n",
    seq,
    parentId: seq === 1 ? null : `n${seq - 1}`,
    ts: new Date(start + seq * 60_000).toISOString(),
    type: runId ? "assistant.text" : "user.message",
    payload: { blocks: [{ kind: "text", text }], ...(!runId && { source: "app", ...answer }) },
    ...(runId && { runId, botId: "extra3" }),
  };
  notes.push(entry);
  return entry;
}
for (let n = 1; n <= 12; n++) {
  note(`Is stop ${n} booked?`);
  note(`Stop ${n} is booked. The guide knows when you arrive.`, `n${n}`);
}
let replies = 0;
function noted(call: string, sent: Sent, res: ServerResponse) {
  const reply = (json: unknown) => res.end(JSON.stringify({ json }));
  if (call === "subscribe") {
    res.writeHead(200, { "Content-Type": "text/event-stream" }).flushHeaders();
    readers.add(res);
    res.on("close", () => readers.delete(res));
    return;
  }
  if (call === "get")
    return reply({
      threadId: "extra3",
      cursor: notes.length,
      entries: notes,
      olderCursor: null,
      progress: [],
      run: null,
      activeRuns: [],
    });
  // One reaction is refused, and the first message sent is lost.
  if (sent.reaction === "😮") {
    res.statusCode = 404;
    return reply({ message: "Resource not found" });
  }
  if (call === "send" && !replies++) return res.writeHead(503).end();
  if (call === "send" || call === "react") {
    const entry = note(sent.reaction ?? sent.text ?? "", undefined, answering(sent));
    const event = {
      id: `n${notes.length}`,
      spaceId: "home",
      threadId: "extra3",
      botId: "extra3",
      seq: notes.length,
      type: "session.entry.appended",
      createdAt: new Date().toISOString(),
      payload: { entries: [entry] },
    };
    for (const reader of readers)
      reader.write(`event: message\ndata: ${JSON.stringify({ json: event })}\n\n`);
  }
  return reply({ ok: true });
}
/** Answers a call about the group. */
async function gather(call: string, sent: Sent, res: ServerResponse) {
  const { text } = sent;
  const reply = (json: unknown) => res.end(JSON.stringify({ json }));
  if (left) {
    res.statusCode = 404;
    return reply({ message: "Resource not found" });
  }
  if (call === "markRead") crew.unread = false;
  if (call === "subscribe") {
    res.writeHead(200, { "Content-Type": "text/event-stream" }).flushHeaders();
    listeners.add(res);
    res.on("close", () => listeners.delete(res));
    return;
  }
  if (call === "react")
    tell("session.entry.appended", {
      entries: [post({ authorId: "me" }, sent.reaction ?? "", answering(sent))],
    });
  if (call === "send") {
    // A name picked from the list comes with its bot.
    if (text?.includes("@Writer") && sent.mentions?.[0]?.id !== "1")
      return res.writeHead(400).end();
    left = text === "Goodbye";
    tell("session.entry.appended", {
      entries: [post({ authorId: "me" }, text ?? "", answering(sent))],
    });
    if (!left)
      for (const [bot, words] of [
        ["0", 40],
        ["1", 20],
      ] as const)
        void speak(bot, words);
  }
  if (call !== "get") return reply({ ok: true });
  const runs = [...speaking].map(([id, { botId }]) => ({
    id,
    botId,
    userId: "me",
    status: "running",
  }));
  return reply({
    threadId: "crew",
    groupId: "crew",
    groupName: crew.name,
    members: crew.members,
    people: crew.people,
    cursor: count,
    entries: talk,
    olderCursor: null,
    progress: [...speaking].flatMap(([runId, { botId, text }]) =>
      text
        ? [
            {
              id: runId,
              spaceId: "home",
              threadId: "crew",
              botId,
              runId,
              seq: count,
              type: "thread.progress",
              createdAt: new Date().toISOString(),
              payload: { text },
            },
          ]
        : [],
    ),
    run: runs[0] ?? null,
    activeRuns: runs,
  });
}
/** A made-up landscape: a sky, a sun and hills. */
function landscape(width: number, height: number, hue: number) {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const hill = height * (0.62 + 0.08 * Math.sin((x / width) * 6 + hue));
      const sun = Math.hypot(x - width * 0.7, y - height * 0.32) < width * 0.08;
      const shade = y > hill ? 0.35 + (0.3 * (y - hill)) / height : 0.6 + (0.4 * y) / height;
      for (let c = 0; c < 3; c++)
        rows[y * (width * 3 + 1) + 1 + x * 3 + c] = sun
          ? 250
          : 255 * shade * (0.7 + 0.3 * Math.sin(hue + c * 2.1));
    }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const artifacts: Record<string, Buffer> = {
  plan: Buffer.from(
    "# Spring exhibition\n\n## Opening day\n\nDoors open at **10 am**. Meet at the east entrance.\n\n- Hang the prints\n- Check the lighting\n- Welcome the artists",
  ),
  earlier: Buffer.from("# Winter exhibition\n\nFirst draft"),
  costs: Buffer.from("Item,Qty,Cost\nFrames,12,240\nPrints,24,120\nLights,6,180"),
  chart: Buffer.from(
    '<table data-kit="chart" hidden><thead><tr><th>Day</th><th>Visitors</th></tr></thead><tbody><tr><td>Fri</td><td>120</td></tr><tr><td>Sat</td><td>240</td></tr></tbody></table><a href="https://localhost:8443/[day]|{}^%">Details</a>',
  ),
  notes: Buffer.from("Venue, travel and printing.\n"),
  flaky: landscape(640, 480, 4),
  page: landscape(640, 335, 1),
  ...Object.fromEntries([0, 1, 2, 3, 4].map((n) => [`shot${n}`, landscape(800, 600, n * 1.5)])),
};
const tries = new Map<string, number>();
const picture = (artifactId: string, name = "photo.png") => ({
  kind: "image",
  artifactId,
  mimeType: "image/png",
  name,
});
const preview = (host: string, more: object) => [
  { kind: "text", text: `https://${host}/plan` },
  { kind: "link_preview", url: `https://${host}/plan`, ...more },
];
/** What the first helper and the person sent each other. */
const gallery = [
  [
    "user.message",
    { kind: "text", text: "Five views of the venue" },
    ...[0, 1, 2, 3, 4].map((n) => picture(`shot${n}`, `View ${n}.png`)),
  ],
  [
    "assistant.text",
    { kind: "text", text: "Here are the budget notes." },
    {
      kind: "file",
      artifactId: "notes",
      mimeType: "text/plain",
      name: "Budget notes.txt",
      size: 28,
    },
  ],
  [
    "assistant.text",
    ...preview("www.example.com", {
      format: "large",
      title: "The spring plan, week by week",
      image: { artifactId: "page", width: 640, height: 335 },
    }),
  ],
  [
    "user.message",
    ...preview("tickets.example.org", { format: "compact", title: "Tickets for the opening" }),
  ],
  ["assistant.text", picture("flaky")],
].map(([type, ...blocks], n) => ({
  id: `g${n}`,
  sessionId: "g",
  seq: n + 1,
  parentId: n ? `g${n - 1}` : null,
  ts: new Date(start + n * 60_000).toISOString(),
  type,
  payload: { blocks, ...(type === "user.message" && { source: "app" }) },
  ...(type === "assistant.text" && { runId: `g${n}`, botId: "extra0" }),
}));

let live = false;
let control = false;
let requested = true;
const server = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const reply = (value: unknown) => res.end(JSON.stringify(value));
  if (live && req.url?.startsWith("/novnc/session/")) {
    if (req.headers.authorization || req.headers.cookie) return res.writeHead(403).end();
    return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>
        body{margin:0;background:#172a38;color:#213246;font:16px system-ui;display:grid;place-items:center;height:100vh}
        main{background:#f8fafc;box-shadow:0 12px 40px #0018;width:82%;border-radius:14px;overflow:hidden}
        header{background:#e2e8ee;color:#526373;padding:12px}
        article{padding:22px} h2{margin:0} input{font:inherit;width:100%;padding:8px;box-sizing:border-box}
        button{margin-top:16px;padding:10px 20px;background:#1a675d;color:white;border:0;border-radius:8px;font:inherit}
      </style>
      <main><header>● ● ● &nbsp; Field notes</header><article><h2>Spring garden</h2>
      <p>Which seeds should we order?</p><input placeholder="Add a note"><button onclick="this.textContent='Saved';location.href='/outside'">Save</button></article></main>
      <script>
      window.open?.("/outside");
      window.alert?.("Blocked");
      window.ReactNativeWebView.postMessage(JSON.stringify({type:"tangow-screen-state",version:1,state:"connected"}));
      </script>`);
  }
  if (req.headers.cookie || req.headers.origin !== "tangow://") return res.writeHead(403).end();
  if (req.url === "/rpc/health" && !req.headers.authorization) return reply({ json: { ok: true } });
  if (req.url === "/api/auth/capabilities")
    return reply({ passwordReset: true, resetUrl: "https://example.invalid/reset" });
  if (req.url === "/api/auth/sign-up/email") {
    const { name } = JSON.parse(body);
    if (name === "executor") {
      executor = starting = showApps = true;
      needsModel = false;
    }
    return reply({ token: name === "clay" ? null : "fixture" });
  }
  if (
    req.url === "/api/auth/send-verification-email" ||
    req.url === "/api/auth/request-password-reset"
  )
    return reply({});
  if (req.url === "/api/auth/sign-in/email") {
    const { password } = JSON.parse(body);
    if (password.endsWith("redirect")) return res.writeHead(307, { Location: "/redirect" }).end();
    if (password === "unverified") {
      res.statusCode = 403;
      return reply({ code: "EMAIL_NOT_VERIFIED" });
    }
    if (password === "wrong") {
      res.statusCode = 401;
      return reply({ code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" });
    }
    res.setHeader("Set-Cookie", "ignored=yes; Path=/");
    executor = false;
    sharedHelper = false;
    stopFailed = false;
    sharedPrimary = password === "sharing";
    starting = password === "onboard";
    needsModel = starting;
    firstName = "Chief";
    tries.clear();
    filing = password === "organize";
    proposals = password === "proposals";
    approved = false;
    multiple = proposals || password === "spaces";
    showCity = password === "turns";
    live = password === "desktop";
    requested = true;
    control = false;
    maintenance = password === "manage";
    recovering = false;
    creating = password === "creation";
    quickCreated = false;
    editorial = undefined;
    showApps =
      proposals || live || starting || password === "apps" || maintenance || creating || filing;
    authorized = false;
    checks = 0;
    pendingApp = "";
    locatedCity = false;
    created = false;
    return reply({ token: "fixture" });
  }

  if (req.url === "/redirect") return reply({ token: "fixture" });
  if (req.headers.authorization !== "Bearer fixture") return res.writeHead(401).end();
  if (req.url === "/rpc/bots/remove" && JSON.parse(body).json.deleteMemories === true)
    return reply({ json: { ok: true } });
  if (req.url === "/api/auth/get-session") return reply({ user: { image: null } });
  if (live && req.url?.startsWith("/rpc/computer/")) {
    const { botId, reason } = JSON.parse(body).json;
    if (req.url.endsWith("/status") || req.url.endsWith("/boot"))
      return reply({
        json: {
          botId,
          mode: "team",
          state: "running",
          controlHolder: control ? "user" : "bot",
          controlBotId: botId,
          takeoverRequested: requested,
          updateAvailable: true,
          screenAvailable: true,
        },
      });
    if (req.url.endsWith("/screenUrl"))
      return reply({
        json: {
          url: `http://127.0.0.1:${port}/novnc/session/${control ? "control" : "view"}/1.fixture/embed.html`,
        },
      });
    if (req.url.endsWith("/takeover")) {
      control = true;
      return reply({ json: {} });
    }
    if (req.url.endsWith("/release") && reason === "done") {
      control = false;
      requested = false;
      return reply({ json: { ok: true } });
    }
    if (req.url.endsWith("/heartbeat")) return reply({ json: { ok: true } });
  }
  if (req.url === "/rpc/computer/list")
    return reply({
      json: maintenance
        ? [
            {
              botId: "a",
              bots: [{ name: "Writer" }, { name: "Planner" }],
              browserProxy: null,
              status: {
                mode: "team",
                state: "running",
                controlHolder: "none",
                canUpdate: true,
                updateAvailable: true,
              },
            },
          ]
        : [],
    });
  const operation = {
    id: "one",
    action: "recover",
    name: "Writer",
    botId: "a",
    mode: "team",
    status: "running",
    stage: "recreating",
  };
  if (req.url === "/rpc/computer/recover") {
    recovering = true;
    return reply({ json: operation });
  }
  if (req.url === "/rpc/computer/updates") return reply({ json: recovering ? [operation] : [] });
  const skill = {
    id: "draft",
    name: "draft-reply",
    description: "Write a reply using the conversation history.",
    readOnly: false,
    source: "user",
    availability: "selected",
    visibleBotIds: ["a"],
  };
  if (maintenance && req.url === "/rpc/agentSkills/list") return reply({ json: [skill] });
  if (maintenance && req.url === "/rpc/agentSkills/get")
    return reply({
      json: {
        ...skill,
        content:
          "---\nname: draft-reply\ndescription: Write a reply using the conversation history.\n---\n\nRead the conversation before drafting a response.",
      },
    });
  if (req.url === "/rpc/autoReview/get")
    return reply({ json: { enabled: false, checkerAvailable: true } });
  if (req.url === "/rpc/agentSkills/list")
    return reply({
      json: [
        {
          id: "summary",
          name: "Summarize",
          description: "Write a short summary",
          availability: "all",
          readOnly: false,
          source: "user",
          visibleBotIds: [],
        },
      ],
    });
  if (req.url === "/rpc/agentSkills/get")
    return reply({
      json: {
        id: "summary",
        name: "Summarize",
        content:
          "---\nname: summarize\ndescription: Write a short summary\n---\nUse short sentences.",
        readOnly: false,
      },
    });
  if (req.url === "/rpc/spaces/members")
    return reply({
      json: {
        members: [
          { userId: "me", name: "Owner" },
          { userId: "reader", name: "Guest Reader" },
          {
            userId: "other",
            name: "Editor",
            image: `data:image/png;base64,${landscape(48, 48, 30).toString("base64")}`,
          },
        ],
      },
    });
  if (req.url === "/rpc/mcp/assignments/list") return reply({ json: [] });
  if (starting) {
    if (req.url === "/rpc/models/probeOpenAiCompatible")
      return reply({ json: { models: ["Swift", "Summit"] } });
    if (req.url === "/rpc/models/connect") {
      // Keep the pending state visible for the simulator screenshot.
      await setTimeout(3000);
      needsModel = false;
      return reply({ json: { isDefault: true } });
    }
    if (req.url === "/rpc/models/credentials") return reply({ json: [] });
    if (req.url === "/rpc/threads/messages") return reply({ json: { entries: [] } });
    if (executor && req.url === "/rpc/bots/get") return res.writeHead(404).end();
    if (req.url === "/rpc/bots/get")
      return reply({
        json: { name: firstName, avatarCharacter: "punk", spawnKey: "onboarding:first" },
      });
    if (req.url === "/rpc/bots/update") {
      const { name, avatarCharacter, botId } = JSON.parse(body).json;
      if (avatarCharacter !== "ivy" || botId !== "main") return res.writeHead(400).end();
      firstName = name;
      return reply({ json: { name } });
    }
    if (req.url?.startsWith("/rpc/onboarding/")) return reply({ json: { ok: true } });
  }
  if (req.url === "/rpc/bots/share" || req.url === "/rpc/bots/sharing") {
    const input = JSON.parse(body).json;
    if (input.botId === "extra5") {
      if (req.url === "/rpc/bots/share") sharedHelper = input.visibility === "space";
      return reply({
        json: { visibility: sharedHelper ? "space" : "private", userIds: [], connectors: [] },
      });
    }
    if (
      req.url === "/rpc/bots/share" &&
      input.botId === "main" &&
      input.visibility === "private" &&
      input.userIds.length === 0 &&
      sharedPrimary
    ) {
      // Only a second request stops sharing. Reading again is not enough.
      if (!stopFailed) {
        stopFailed = true;
        return res.writeHead(500).end();
      }
      sharedPrimary = false;
    }
    return reply({
      json: { visibility: sharedPrimary ? "space" : "private", userIds: [], connectors: [] },
    });
  }
  if (req.url === "/rpc/bots/get") {
    const { botId } = JSON.parse(body).json;
    return reply({
      json: {
        name: botId === "main" ? "Main bot" : botId === "extra5" ? "Helper 5" : "Writer",
        isShared: botId === "extra5" ? sharedHelper : botId === "main" && sharedPrimary,
        spaceId: "home",
        title: "Drafts notes and replies",
        description: "Prepares weekly updates and customer replies for review.",
        status: "idle",
        avatarCharacter: "ivy",
        isOwner: true,
      },
    });
  }
  const createdAt = "2026-01-05T10:30:00.000Z";
  if (req.url === "/rpc/messaging/status") return reply({ json: { providers: ["slack"] } });
  if (req.url === "/rpc/routines/list") {
    const weekly = {
      id: "weekly",
      botId: "1",
      name: "Weekly digest",
      prompt: "Summarize this week’s notes and list the next steps.",
      active: true,
      notify: true,
      requireToolApproval: true,
      webhookEnabled: false,
      githubEnabled: false,
      messageProvider: null,
      crons: ["0 9 * * 1"],
      timezone: "Europe/Paris",
      nextRunAt: null,
      lastRunAt: null,
      lastRunStatus: null,
      lastRunFailureKind: null,
      createdAt,
    };
    return reply({
      json: [
        weekly,
        { ...weekly, id: "draft", name: "Review drafts", active: false, crons: ["0 14 * * 1-5"] },
        {
          ...weekly,
          id: "brief",
          name: "Morning brief",
          lastRunStatus: "failed",
          lastRunFailureKind: "provider",
        },
      ],
    });
  }
  if (req.url === "/rpc/bots/activity")
    return reply({
      json: {
        items: [
          {
            kind: "routine_run",
            run: {
              runId: "task",
              trigger: "helper",
              helperName: "Review notes",
              status: "running",
              routineId: null,
              createdAt,
            },
          },
          {
            kind: "routine_run",
            run: {
              runId: "digest",
              trigger: "routine",
              routineName: "Weekly digest",
              status: "completed",
              routineId: "weekly",
              createdAt,
            },
          },
          { kind: "bot_created", botName: "Writer", botId: "1", createdAt },
        ],
        nextCursor: null,
      },
    });
  if (req.url === "/rpc/runs/entries" || req.url === "/rpc/runs/recap") {
    const { runId } = JSON.parse(body).json;
    const running = runId === "task";
    if (running && req.url === "/rpc/runs/recap") {
      if (++taskRecaps <= 2) return res.writeHead(503).end();
      return reply({ json: { text: null, messageId: null } });
    }
    if ((running || runId === "digest") && req.url === "/rpc/runs/entries") {
      if (running && ++taskLogs === 1) return res.writeHead(503).end();
      const entry = (seq: number, type: string, payload: object) => ({
        id: `step${seq}`,
        seq,
        type,
        runId,
        botId: "1",
        sessionId: "weekly",
        parentId: seq === 1 ? null : `step${seq - 1}`,
        ts: new Date(Date.parse(createdAt) + (seq - 1) * 23000).toISOString(),
        payload,
      });
      const entries = [
        entry(1, "run.started", {
          model: { provider: "local", id: "swift" },
          effort: "medium",
          trigger: { kind: running ? "helper" : "routine" },
          ...(!running && {
            routing: {
              provider: "local",
              modelId: "scribe",
              mode: "auto",
              requestedCategory: "writing",
              category: "writing",
            },
          }),
        }),
        entry(2, "tool.call", { callId: "read", name: "read_file", input: "notes.md" }),
        entry(3, "tool.result", {
          callId: "read",
          output: "Schedule two interviews",
          isError: false,
          artifactIds: [],
        }),
      ];
      if (!running)
        entries.push(
          entry(4, "run.finished", {
            status: "completed",
            usage: { inputTokens: 12345, outputTokens: 567 },
          }),
        );
      return reply({ json: { entries } });
    }
  }
  if (req.url === "/rpc/runs/entries" && JSON.parse(body).json.runId === "run4" && !expandedRun) {
    expandedRun = true;
    const event = {
      id: "finished",
      type: "run.completed",
      threadId: "follow",
      seq: 7,
      runId: "run6",
      botId: "extra6",
      payload: {},
      createdAt: new Date(start).toISOString(),
    };
    for (const stream of streams)
      stream.write(`event: message\ndata: ${JSON.stringify({ json: event })}\n\n`);
  }
  if (req.url === "/rpc/runs/entries" || req.url === "/rpc/sessions/entries")
    return reply({
      json: {
        entries: [
          {
            id: "work",
            seq: 1,
            type: "assistant.text",
            sessionId: "weekly",
            parentId: null,
            ts: new Date(start).toISOString(),
            botId: "extra6",
            runId: "run4",
            payload: {
              blocks: [
                { kind: "text", text: "## Weekly digest\n\nSchedule two interviews" },
                { kind: "steps", steps: [{ label: "Plan", count: 1 }] },
              ],
            },
          },
        ],
      },
    });
  if (req.url === "/rpc/runs/recap")
    return reply({
      json: {
        text: "## Weekly digest\n\nThe **draft** is ready.\n\n- Review the [outline](https://example.invalid/outline)\n- Schedule two interviews",
        messageId: null,
      },
    });
  if (req.url === "/rpc/memory/nightApps") {
    if (failNightRead) {
      failNightRead = false;
      return res.writeHead(503).end();
    }
    if (disconnected) return reply({ json: [] });
    const home = { spaceId: "home", space: "Personal", kind: "connection" };
    return reply({
      json: [
        {
          ...home,
          id: "calendar",
          name: "Calendar",
          accountName: "Studio",
          nightRead: calendarRead,
        },
        { ...home, id: "mail", name: "Mail", accountName: "Inbox", nightRead: true },
        ...(nightModel
          ? [
              {
                id: "notes",
                name: "Notes",
                spaceId: "lab",
                space: "Lab",
                kind: "mcp",
                nightRead: false,
              },
            ]
          : []),
      ],
    });
  }
  if (req.url === "/rpc/memory/setNightRead") {
    const input = JSON.parse(body).json;
    if (input.id === "mail") {
      disconnected = true;
      res.statusCode = 404;
      return reply({ json: { message: "Resource not found" } });
    }
    if (++calendarWrites === 1) {
      failNightRead = true;
      return res.writeHead(503).end();
    }
    calendarRead = input.nightRead;
    return reply({ json: { ok: true } });
  }
  if (req.url === "/rpc/memory/observations") return reply({ json: findings });
  if (req.url === "/rpc/memory/dismissObservation") {
    const index = findings.findIndex((row) => row.id === JSON.parse(body).json.id);
    if (index >= 0) findings.splice(index, 1);
    return reply({ json: { ok: true } });
  }
  if (req.url === "/rpc/memory/account") {
    const about = records
      .filter((row) => row.scope === "user")
      .map((row) => ({
        ...row,
        source: row.source && { ...row.source, botName: "Writer", spaceId: "home" },
      }));
    const work = records.filter((row) => row.scope === "space");
    return reply({
      json: [
        { spaceId: null, spaceName: null, records: about, documents: [personal] },
        {
          spaceId: "home",
          spaceName: "Personal",
          records: work,
          documents: [
            ...["Reading", "Writing", "Planning"].map((path) => ({ ...personal, path, id: path })),
          ],
        },
        { spaceId: "lab", spaceName: "Lab", records: [], documents: [] },
      ],
    });
  }
  if (req.url === "/rpc/memory/restore" && JSON.parse(body).json.id === removedNote.id) {
    records.push(removedNote);
    return reply({ json: { ok: true } });
  }
  if (req.url === "/rpc/memory/listRecords") {
    const { botId, removed, groupId } = JSON.parse(body).json;
    if (groupId) {
      const facts = [
        "Launch on Friday.",
        "Publish the guide first.",
        "Use the blue cover.",
        "Send a recap.",
      ];
      return reply({
        json:
          groupId === "crew"
            ? facts.map((text, index) => ({
                ...removedNote,
                id: String(index),
                scope: "group",
                text,
              }))
            : [],
      });
    }
    if (removed)
      return reply({
        json: records.includes(removedNote)
          ? []
          : [{ ...removedNote, endedAt: "2026-03-16T02:12:00Z" }],
      });
    return reply({
      json: records.filter((row) => ["bot", "team"].includes(row.scope) === Boolean(botId)),
    });
  }
  if (req.url === "/rpc/memory/save") {
    const { id, text, spaceId } = JSON.parse(body).json;
    if (id === "brief") {
      res.statusCode = 409;
      return reply({
        json: { code: "CONFLICT", message: "Memory changed elsewhere. Your edits weren’t saved." },
      });
    }
    if (id === "corrected") {
      const row = records.find((item) => item.id === "corrected" || item.id === "replacement")!;
      row.id = "replacement";
      row.text = text;
      if (++correctionAttempts <= 2) return res.writeHead(503).end();
      return reply({ json: { id: row.id } });
    }
    const previous = records.find((row) => row.id === id);
    if (previous) {
      previous.text = text;
      previous.id = "corrected";
      return reply({ json: { id: previous.id } });
    }
    if (spaceId !== null) return res.writeHead(400).end();
    records.push({ ...removedNote, id: "added", scope: "user", text });
    return reply({ json: { id: "added" } });
  }
  if (req.url === "/rpc/memory/delete") {
    const { id } = JSON.parse(body).json;
    const index = records.findIndex((row) => row.id === id && row.canDelete);
    if (index < 0) {
      res.statusCode = 404;
      return reply({ json: { message: "Resource not found" } });
    }
    records.splice(index, 1);
    return reply({ json: { ok: true } });
  }
  if (req.url === "/rpc/memory/list") {
    const { scope } = JSON.parse(body).json;
    const team = { ...memory, scope: "team", id: "team", path: "Team notes", content: "Notes" };
    return reply({ json: scope === "user" ? [personal] : [memory, team] });
  }
  if (req.url === "/rpc/memory/update") {
    const { revision, content, documentId } = JSON.parse(body).json;
    if (documentId === personal.id && !JSON.parse(body).json.account)
      return res.writeHead(403).end();
    if (documentId === personal.id && revision === personal.revision) {
      personal = { ...personal, content, revision: revision + 1 };
      return reply({ json: personal });
    }
    if (memory.revision === 1) memory = { ...memory, revision: 2, content: "New note" };
    if (documentId !== memory.id || revision !== memory.revision) {
      res.statusCode = 409;
      return reply({
        json: { code: "CONFLICT", message: "Memory changed elsewhere. Your edits weren’t saved." },
      });
    }
    memory = { ...memory, content, revision: revision + 1 };
    return reply({ json: memory });
  }
  if (req.url === "/rpc/bots/sharing")
    return reply({ json: { visibility: "people", userIds: ["other"], connectors: [] } });
  if (req.url === "/rpc/computer/files")
    return reply({
      json: JSON.parse(body).json.path
        ? [{ kind: "file", path: "Drafts/Notes.txt", size: 78 }]
        : [{ kind: "dir", path: "Drafts", size: 0 }],
    });
  if (req.url === "/rpc/computer/readFile")
    return reply({
      json: { content: "Draft notes\n\nReview the interview outline before Friday." },
    });
  if (req.url === "/rpc/scratchpad/list")
    return reply({ json: [{ id: "note", title: "Check interview outline", status: "open" }] });
  if (req.url === "/rpc/bots/listArchived")
    return reply({ json: [{ id: "draft", name: "Draft helper" }] });
  if (req.url === "/rpc/groups/listArchived")
    return reply({
      json: [
        { id: "team", name: "Planning", canManage: true },
        { id: "notes", name: "Notes", canManage: false },
      ],
    });
  if (req.url === "/rpc/integrationSetup/get")
    return reply({
      json: { canConfigure: true, needsSetup: executor, webUrl: "http://127.0.0.1", providers: [] },
    });
  if (req.url === "/rpc/models/list")
    return reply({
      json: [
        {
          provider: "demo",
          providerName: "Example AI",
          id: "small",
          label: "Swift",
          auth: "api-key",
          thinkingLevels: ["low", "high"],
        },
        {
          provider: "demo",
          providerName: "Example AI",
          id: "large",
          label: "Summit",
          auth: "api-key",
        },
        {
          provider: "openai-compatible",
          providerName: "OpenAI compatible",
          id: "custom",
          label: "Custom",
          auth: "api-key",
          placeholder: true,
        },
      ],
    });
  if (req.url === "/rpc/models/credentials")
    return reply({ json: [{ provider: "demo", modelId: "small", label: "Example AI" }] });
  if (req.url === "/rpc/models/routing")
    return reply({
      json: {
        auto: true,
        categories: [
          { category: "fast", provider: "demo", modelId: "small", thinkingLevel: "low" },
        ],
      },
    });
  if (req.url === "/rpc/models/harnessAuth") return reply({ json: { status: "disconnected" } });
  if (req.url === "/rpc/voice/catalog")
    return reply({ json: [{ id: "studio", name: "Studio", transcribe: true }] });
  if (req.url === "/rpc/voice/credentials")
    return reply({ json: [{ provider: "studio", voiceId: "one" }] });
  if (req.url === "/rpc/voice/status") return reply({ json: { ready: true, provider: "studio" } });
  if (req.url === "/rpc/voice/voices")
    return reply({
      json: [
        { id: "one", label: "Breeze" },
        { id: "two", label: "River" },
      ],
    });
  if (req.url === "/rpc/usage/breakdown")
    return reply({
      json:
        JSON.parse(body).json.period === "7d"
          ? []
          : ["Writer", "Researcher"].map((name, i) => ({
              bot: { id: name, name, deleted: false, avatarCharacter: i ? "atlas" : "ivy" },
              provider: "demo",
              model: i ? "Summit" : "Swift",
              category: JSON.parse(body).json.memoryCategories ? (i ? "recall" : "night") : null,
              hasRun: true,
              runs: 4 - i,
              compactions: 0,
              inputTokens: 12670 - i * 5300,
              outputTokens: 3200 - i * 1400,
            })),
    });
  if (
    proposals &&
    req.url === "/rpc/connections/catalog" &&
    req.headers["x-tangow-space-id"] !== "home"
  )
    return res.writeHead(400).end();
  if (req.url === "/rpc/connections/catalog")
    return reply({
      json: [
        "Gmail",
        "Slack",
        "Notion",
        "Calendar",
        "Drive",
        "GitHub",
        "Dropbox",
        "Linear",
        "Notes",
      ].map((name) => ({
        connectorId: "composio",
        slug: name.toLowerCase(),
        name,
        connected: name === "Gmail",
      })),
    });
  if (req.url === "/rpc/connections/list")
    return reply({
      json: [
        ...(pendingApp
          ? [
              {
                id: pendingApp,
                displayName: pendingApp,
                connectorId: "composio",
                provider: pendingApp,
                status: "pending",
              },
            ]
          : []),
        ...["Studio", "Personal"].map((displayName, i) => ({
          id: String(i),
          displayName,
          connectorId: "composio",
          provider: "gmail",
          status: "connected",
        })),
      ],
    });
  if (req.url === "/rpc/connections/tools")
    return reply({
      json: [
        { name: "search_messages", description: "Find messages by sender or subject." },
        { name: "draft_email", description: "Prepare an email for review." },
      ],
    });
  if (
    req.url === "/rpc/connections/begin" &&
    ["slack", "notion"].includes(JSON.parse(body).json.provider)
  ) {
    pendingApp = JSON.parse(body).json.provider;
    return reply({ json: { connectionId: pendingApp, authorizationUrl: null } });
  }
  if (req.url === "/rpc/connections/complete" && JSON.parse(body).json.connectionId === pendingApp)
    return reply({ json: { status: "pending" } });
  if (req.url === "/rpc/connections/begin")
    return reply({ json: { connectionId: "new", authorizationUrl: null } });
  if (req.url === "/rpc/connections/complete")
    return reply({ json: { status: ++checks < 4 ? "pending" : "connected" } });
  if (req.url === "/rpc/onboarding/appConnected") {
    const { botId, connectorId, provider } = JSON.parse(body).json;
    if (botId !== "extra4" || connectorId !== "composio" || provider !== "gmail")
      return res.writeHead(400).end();
    authorized = true;
    return reply({ json: { ok: true } });
  }
  if (req.url === "/rpc/mcp/servers/list")
    return reply({
      json: [
        {
          id: "one",
          name: "Notebook",
          slug: "notebook",
          description: "",
          enabled: true,
          endpoint: "https://notes.example.test/mcp",
          transport: "streamable_http",
          oauthStatus: "connected",
        },
      ],
    });
  if (creating && req.url === "/rpc/bots/create") {
    quickCreated = true;
    return reply({ json: quick });
  }
  if (creating && req.url === "/rpc/groups/create") {
    const input = JSON.parse(body).json;
    editorial = {
      ...planning,
      id: "editorial",
      name: input.name,
      description: input.description,
      members: planning.members.filter((m) => input.botIds.includes(m.botId)),
    };
    return reply({ json: editorial });
  }
  if (req.url === "/rpc/groups/list")
    return reply({
      json: [planning, { ...crew, canManage: false }, ...(editorial ? [editorial] : [])],
    });
  if (creating && req.url === "/rpc/bots/list")
    return reply({ json: crew.members.slice(1, 3).map((m) => ({ ...m, id: m.botId })) });
  if (req.url === "/rpc/bots/list")
    return reply({
      json: [
        { id: "a", name: "Writer", isOwner: true },
        { id: "b", name: "Planner", isOwner: true },
      ],
    });
  if (req.url === "/rpc/mcp/assignments/all")
    return reply({
      json: [{ botId: "a", serverId: "one", allowAllTools: true, allowedTools: [] }],
    });
  if (req.url === "/rpc/preferences/update") {
    const input = JSON.parse(body).json;
    if (input.dreamOn !== undefined) {
      dreamOn = input.dreamOn;
      nightFailed = false;
      return reply({ json: { ...review(), nightEndedAt: null } });
    }
    if (input.nightModel !== undefined) {
      nightModel = input.nightModel;
      nightFailed = true;
      return reply({ json: review() });
    }
    const { memoryModel } = input;
    if (memoryModel?.modelId === "large") return res.writeHead(503).end();
    if (memoryModel !== undefined) recall = memoryModel;
    return reply({ json: { ok: true } });
  }
  if (req.url === "/rpc/me")
    return reply({
      json: {
        userId: "me",
        name: "Example Workspace Account",
        ...review(),
        memoryModel: recall,
        isDeploymentOwner: showApps,
        email: "workspace-account@example.invalid",
        spaceId: "home",
        primarySpaceId: "home",
        needsModel,
        needsOnboarding: needsModel || executor,
        primaryBotId: starting ? "main" : created ? "archive" : reads > 0 ? "main" : null,
      },
    });
  if (filing && req.url === "/rpc/bots/update" && JSON.parse(body).json.sectionId === null) {
    res.statusCode = 409;
    return reply({ json: { message: "Move refused" } });
  }
  if (req.url === "/rpc/botSections/list")
    return reply({ json: [{ id: "work", name: "Projects", icon: "briefcase" }] });
  if (req.url === "/rpc/spaces/list") {
    if (!showApps) reads++;
    if (!showApps && reads === 3) return res.writeHead(503).end();
    if (!showApps && reads === 1) {
      return reply({
        json: {
          current: { id: "home", bots: [], groups: [] },
          spaces: [{ id: "home", name: "Personal", botSections: [] }],
        },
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
      // Enough chats for Home to scroll.
      ...Array.from({ length: 12 }, (_, n) => ({
        id: `extra${n}`,
        name: `Helper ${n}`,
        isShared: n === 5 && sharedHelper,
        preview: "",
        avatarCharacter: "punk",
        notifyOnFinish: true,
      })),
      {
        id: "3",
        name: "Release notes",
        preview: "",
        avatarCharacter: "genie",
        notifyOnFinish: false,
      },
      {
        id: "main",
        isShared: sharedPrimary,
        name: starting ? firstName : "Main bot",
        preview: "",
        avatarCharacter: "punk",
        notifyOnFinish: true,
      },
      ...(created
        ? [
            {
              id: "archive",
              name: "Archivist",
              preview: "",
              avatarCharacter: "ivy",
              notifyOnFinish: true,
            },
          ]
        : []),
    ].map((bot, index) => ({
      id: String(index),
      isOwner: true,
      ...(index < 2 && { sectionId: "work" }),
      updatedAt: "2025-01-03T11:00:00.123Z",
      ...bot,
      status: index === 0 && run ? run.status : "completed",
      ...(seen.has(String(index)) && { unread: false }),
    }));
    return reply({
      json: {
        current: {
          id: "home",
          bots: [
            ...bots.filter((b) => !showCity || b.id !== "extra1"),
            ...(quickCreated ? [quick] : []),
          ],
          groups: creating
            ? [planning, crew, ...(editorial ? [editorial] : [])]
            : left
              ? []
              : [crew],
        },
        spaces: [
          ...(multiple ? [empty("Lab")] : []),
          ...(filing
            ? [
                {
                  ...empty("Studio"),
                  bots: [
                    {
                      id: "design",
                      name: "Design",
                      preview: "",
                      unread: true,
                      avatarCharacter: "ivy",
                    },
                  ],
                },
              ]
            : []),
          {
            id: "home",
            name: "Personal",
            canRename: maintenance,
            ...(filing ? { directMessages: { hidden: false, position: null } } : {}),
            botSections: [{ id: "work", name: "Projects", icon: "briefcase" }],
          },
          ...(filing
            ? [
                {
                  ...empty("Archive"),
                  bots: Array.from({ length: 24 }, (_, i) => ({
                    id: `archive-${i}`,
                    name: `Archive ${i}`,
                    preview: "",
                    avatarCharacter: "ivy",
                  })),
                },
              ]
            : []),
          ...(showCity
            ? [
                {
                  ...empty("Lab"),
                  bots: bots.filter((b) => b.id === "extra1"),
                  pending:
                    prompts.length === 2
                      ? [
                          {
                            entryId: "p2",
                            runId: "plan",
                            botId: "extra1",
                            botName: "Helper 1",
                            groupId: null,
                            groupName: null,
                            avatarCharacter: "punk",
                            card: city,
                            createdAt: new Date(start).toISOString(),
                          },
                        ]
                      : [],
                },
              ]
            : []),
          ...(multiple ? ["Studio 1", "Studio 2", "Studio 3", "Studio 4"].map(empty) : []),
        ],
      },
    });
  }
  if (req.url === "/rpc/search/query") {
    const { q } = JSON.parse(body).json;
    if (q === "x") {
      created = true;
      await setTimeout(2000);
    }
    if (proposals && q === "launch" && req.headers["x-tangow-space-id"] === "Lab") {
      return reply({
        json: {
          hits: [
            {
              kind: "conversation",
              groupId: "launch",
              title: "Launch",
              snippet: "Welcome aboard.",
            },
          ],
        },
      });
    }
    if (q === "platform") {
      return reply({
        json: {
          hits: [
            {
              kind: "message",
              botId: "extra6",
              title: "Platform change",
              snippet: "Platform seven.",
              messageId: "platform",
            },
          ],
        },
      });
    }
    if (q === "notes" && !searches++) return res.writeHead(503).end();
    const hits = [
      { kind: "conversation", botId: "archive", title: "Archive", snippet: "Saved notes" },
      {
        kind: "message",
        botId: "1",
        title: "Interview notes",
        snippet: "Draft the reply.",
        messageId: "first",
      },
      {
        kind: "message",
        groupId: "crew",
        title: "Venue notes",
        snippet: "The venue is booked.",
        messageId: "c7",
      },
      { kind: "message", botId: "1", title: "Reading", snippet: "Line 185", messageId: "e185" },
      { kind: "file", botId: "2", title: "Launch notes.pdf", snippet: "Schedule for next week" },
      {
        kind: "conversation",
        botId: "3",
        title: "Release notes",
        snippet: "Changes in this release",
      },
      // Enough results to scroll.
      ...Array.from({ length: 12 }, (_, n) => ({
        kind: "message",
        botId: "1",
        title: `Older notes ${n}`,
        snippet: "Kept for later.",
        messageId: `older${n}`,
      })),
    ];
    return reply({ json: { hits: q === "notes" ? hits : [] } });
  }
  if (req.url === "/rpc/artifacts/list") {
    if (req.headers["x-tangow-space-id"] !== "home") return reply({ json: [] });
    const version = (id: string, n = 1) => ({
      id,
      messageId: `g${n}`,
      createdAt: new Date(start + n * 60000).toISOString(),
      size: artifacts[id]!.length,
    });
    return reply({
      json: [
        ["plan", "Schedule.md", "text/markdown"],
        ["costs", "Budget.csv", "text/csv"],
        ["chart", "Attendance", "text/html"],
        ["shot3", "Venue.png", "image/png"],
      ].map(([id, name, mimeType]) => ({
        ...version(id!),
        botId: "extra0",
        groupId: null,
        botName: "Helper 0",
        name,
        mimeType,
        isWidget: id === "chart",
        versions: id === "plan" ? [version(id), version("earlier", 0)] : [version(id!)],
      })),
    });
  }
  if (req.url === "/rpc/artifacts/get") {
    const { artifactId, botId, groupId } = JSON.parse(body).json;
    const launchIcon =
      proposals &&
      groupId === "launch" &&
      artifactId === "page" &&
      req.headers["x-tangow-space-id"] === "Lab";
    const bytes = (launchIcon || botId === "extra0") && artifacts[artifactId];
    const tried = tries.get(artifactId) ?? 0;
    tries.set(artifactId, tried + 1);
    // One fails at first. Another is no picture, for its thumbnail then for its page. A third is slow.
    if (!bytes || (artifactId === "flaky" && tried < 1)) return res.writeHead(503).end();
    const sent = artifactId === "shot0" && tried < 2 ? Buffer.from("not a picture") : bytes;
    if (artifactId === "shot1") await setTimeout(8000);
    return reply({ json: { id: artifactId, contentBase64: sent.toString("base64") } });
  }
  if (req.url === "/rpc/onboarding/choose") {
    const { json } = JSON.parse(body);
    if (json.botId !== "extra4" || json.optionId !== "week") return res.writeHead(400).end();
    chosen = true;
    return reply({ json: { ok: true } });
  }
  if (req.url === "/rpc/threads/clear") return res.writeHead(500).end();
  if (req.url?.startsWith("/rpc/threads/")) {
    if (JSON.parse(body).json.botId === "extra4" && req.url.endsWith("/react"))
      return reply({ json: { ok: true } });
    if (JSON.parse(body).json.botId === "extra4" && req.url.endsWith("/get")) {
      const entry = {
        id: "focus",
        sessionId: "focus",
        seq: 1,
        parentId: null,
        ts: new Date().toISOString(),
        type: "bot.text",
        payload: {
          blocks: showApps
            ? [{ ...mail, status: authorized ? "connected" : "pending" }]
            : [
                chosen
                  ? { kind: "text", text: "Week selected" }
                  : {
                      kind: "choice",
                      question: "What first?",
                      options: [
                        { id: "mail", letter: "A", label: "Emails" },
                        { id: "week", letter: "B", label: "Plan my week" },
                      ],
                    },
              ],
        },
      };
      return reply({
        json: {
          threadId: "extra4",
          entries: showApps
            ? [
                ...Array.from({ length: 32 }, (_, i) => ({
                  ...entry,
                  id: `note${i}`,
                  seq: i + 1,
                  payload: { blocks: [{ kind: "text", text: `Message ${i + 1}` }] },
                })),
                { ...entry, seq: 33 },
              ]
            : [entry],
          cursor: showApps ? 33 : chosen ? 2 : 1,
          olderCursor: null,
          run: null,
          activeRuns: [],
          progress: [],
        },
      });
    }
    const { json } = JSON.parse(body);
    if (proposals && json.groupId === "launch" && req.url.endsWith("/get")) {
      if (req.headers["x-tangow-space-id"] !== "Lab") return res.writeHead(400).end();
      return reply({
        json: {
          threadId: "launch",
          groupId: "launch",
          groupName: "Launch",
          members: crew.members,
          people: [
            {
              userId: "guest",
              name: "Guest",
              image: `data:image/png;base64,${landscape(64, 64, 3).toString("base64")}`,
            },
          ],
          entries: [
            {
              id: "welcome",
              sessionId: "launch",
              seq: 1,
              parentId: null,
              type: "user.message",
              runId: "past",
              botId: "1",
              ts: new Date(start).toISOString(),
              payload: { authorId: "guest", blocks: [{ kind: "text", text: "Welcome aboard." }] },
            },
            {
              id: "guide",
              sessionId: "launch",
              seq: 2,
              parentId: "welcome",
              type: "assistant.text",
              runId: "past",
              botId: "1",
              ts: new Date(start + 60000).toISOString(),
              payload: {
                blocks: [
                  {
                    kind: "text",
                    text: "Read [https://example.test/guide](https://example.test/guide) and [the checklist](https://example.test/list).",
                  },
                  {
                    kind: "link_mention",
                    url: "https://example.test/guide",
                    title: "Launch guide",
                    icon: { artifactId: "page" },
                  },
                  { kind: "link_mention", url: "https://example.test/list", title: "Tasks" },
                ],
              },
            },
          ],
          cursor: 2,
          run: null,
          activeRuns: [],
          progress: [],
          olderCursor: null,
        },
      });
    }
    if (proposals && json.botId === "1") {
      if (req.url.endsWith("/answer")) {
        if (json.answer !== "allow" || json.messageId !== "p1") return res.writeHead(400).end();
        approved = true;
        return reply({ json: { ok: true } });
      }
      if (req.url.endsWith("/get")) {
        const entries: object[] = [];
        function add(type: string, payload: object) {
          const seq = entries.length + 1;
          entries.push({
            id: `p${seq}`,
            seq,
            sessionId: "plans",
            parentId: seq === 1 ? null : `p${seq - 1}`,
            ts: createdAt,
            botId: "1",
            runId: "plans",
            type,
            payload,
          });
        }
        add("effect.requested", {
          effectId: "plan",
          effectKind: "channel_proposal",
          proposal: {},
          card: {
            kind: "ask",
            text: "Create channel?",
            approvalEffectId: "plan",
            proposal: "channel",
            actions: [
              { id: "allow", label: "Create channel", outcome: "created" },
              { id: "deny", label: "Not now", outcome: "cancelled" },
            ],
            channel: {
              space: "Lab",
              name: "Launch",
              section: "Projects",
              bots: [{ id: "1", name: "Writer" }],
              brief: "Prepare a launch announcement for Friday.",
            },
          },
        });
        if (approved) {
          add("effect.resolved", { effectId: "plan", decision: "approved", answerId: "allow" });
          add("effect.applied", { target: "p1", groupId: "launch", spaceId: "Lab" });
          add("effect.requested", {
            effectId: "mail",
            effectKind: "send_mail",
            proposal: { body: "Ready for Friday." },
            card: {
              kind: "ask",
              text: "Send?",
              approvalEffectId: "mail",
              draft: {
                app: { name: "Mail", logo: null },
                body: "Ready for Friday.",
                subject: "Launch",
                recipients: [{ role: "to", address: "team@example.invalid" }],
                failure: { reason: "Disconnected", disconnected: true },
              },
              actions: [
                { id: "allow", label: "Send" },
                { id: "deny", label: "Discard" },
              ],
            },
          });
        }
        const run = { id: "plans", botId: "1", status: "waiting_input", error: null };
        return reply({
          json: {
            threadId: "plans",
            entries,
            cursor: entries.length,
            progress: [],
            olderCursor: null,
            run,
            activeRuns: [run],
          },
        });
      }
    }
    if ((json.botId === "quick" || json.groupId === "editorial") && req.url.endsWith("/get"))
      return reply({
        json: {
          threadId: json.botId ?? json.groupId,
          entries: [],
          cursor: 0,
          run: null,
          activeRuns: [],
          progress: [],
          olderCursor: null,
        },
      });
    if (live && json.botId === "extra6" && req.url.endsWith("/get")) {
      const run = { id: "garden", botId: "extra6", status: "waiting_takeover" };
      return reply({
        json: {
          threadId: "garden",
          cursor: 1,
          olderCursor: null,
          run,
          activeRuns: [run],
          progress: [],
          entries: [
            {
              id: "note",
              seq: 1,
              parentId: null,
              ts: new Date(start).toISOString(),
              type: "assistant.text",
              botId: "extra6",
              runId: run.id,
              payload: {
                blocks: [
                  { kind: "computer", state: "Needs you", text: "Please check the planting list." },
                ],
              },
            },
          ],
        },
      });
    }
    if (json.botId === "extra6" && json.around?.entryId === "platform") {
      return reply({
        json: {
          threadId: "follow",
          entries: [
            {
              id: "platform",
              sessionId: "follow",
              seq: 1,
              parentId: null,
              type: "user.message",
              runId: "past",
              botId: "extra6",
              ts: new Date(start).toISOString(),
              payload: { blocks: [{ kind: "text", text: "Platform seven." }] },
            },
          ],
          olderCursor: null,
        },
      });
    }
    if (json.groupId === "crew") return gather(req.url.slice(13), json, res);
    if (
      (json.botId === "extra6" || json.botId === "extra7") &&
      (req.url.endsWith("/get") || req.url.endsWith("/peerMessages"))
    ) {
      const entry = (seq: number, type: string, payload: unknown, runId = `run${seq}`) => ({
        id: `follow${seq}`,
        sessionId: "follow",
        seq,
        parentId: seq === 1 ? null : `follow${seq - 1}`,
        type,
        runId,
        botId: "extra6",
        ts: new Date(start + seq * 60000).toISOString(),
        payload,
      });
      const peer = { kind: "bot", botId: "extra7", name: "Helper 7" };
      if (json.botId === "extra7")
        return reply({
          json: {
            threadId: "other",
            entries: [
              entry(1, "assistant.text", {
                blocks: [
                  {
                    kind: "child_bot",
                    botId: "extra6",
                    name: "Helper 6",
                    title: "Return to the plan",
                    status: "created",
                  },
                ],
              }),
            ],
            cursor: 1,
            progress: [],
            activeRuns: [],
          },
        });
      if (req.url.endsWith("/peerMessages")) {
        if (!json.before) olderRequests = 0;
        else if (++olderRequests !== 2) return res.writeHead(503).end();
        return reply({
          json: {
            olderCursor: json.before ? null : "follow31",
            entries: Array.from({ length: 30 }, (_, i) => {
              const n = (json.before ? 1 : 31) + i;
              return entry(n, "bot.message.received", {
                from: peer,
                text: n === 60 ? "The first train leaves at nine." : `Route ${n} via Central`,
                intent: "result",
                exchangeId: `route${n}`,
              });
            }),
          },
        });
      }
      const messages = [
        entry(2, "bot.message.sent", {
          to: peer,
          text: "Check the train times.",
          intent: "request",
          exchangeId: "times",
        }),
        entry(3, "bot.message.received", {
          from: peer,
          text: "The first train leaves at nine.",
          intent: "result",
          exchangeId: "times",
        }),
      ];
      const entries = [
        entry(1, "assistant.text", {
          blocks: [
            {
              kind: "child_bot",
              botId: "extra7",
              name: "Helper 7",
              title: "Checks the timetable",
              status: "created",
            },
          ],
        }),
        ...messages,
        entry(4, "routine.started", {
          name: "Weekly digest",
          sessionId: "weekly",
          routineId: "digest",
        }),
        entry(
          5,
          "routine.finished",
          {
            status: "completed",
            result: "| Destination | Departure |\n|---|---|\n| Central | 09:00 |\n| Park | 10:00 |",
            usage: { inputTokens: 1, outputTokens: 1 },
          },
          "run4",
        ),
        entry(6, "assistant.text", {
          blocks: [
            { kind: "text", text: "I’m checking the return journey." },
            {
              kind: "steps",
              steps: [
                {
                  label: "Read",
                  count: 1,
                  calls: [
                    { name: "Read", input: "Timetable", output: "Return at 18:30" },
                    ...(expandedRun
                      ? [{ name: "Guide", input: "", output: "", sessionId: "guide" }]
                      : []),
                  ],
                },
              ],
            },
          ],
        }),
      ];
      return reply({
        json: {
          threadId: "follow",
          botId: "extra6",
          entries,
          cursor: expandedRun ? 8 : 6,
          progress: [],
          olderCursor: null,
          run: null,
          activeRuns: [],
          backgroundTasks: [
            {
              label: "Return journey",
              runId: "return",
              parentRunId: "run6",
              createdAt: new Date(start).toISOString(),
            },
          ],
        },
      });
    }
    if (json.botId === "extra5" && req.url.endsWith("/get")) {
      const entries = [
        "Here is the timetable for the morning.",
        "| Stop | Arrival | Platform |\n| --- | --- | --- |\n| Central | 09:00 | 2 |\n| Riverside | 09:30 | 4 |\n| Park | 10:00 | 1 |\n| Hill | 10:10 | 3 |\n| Forest | 10:15 | 1 |\n| Lake | 10:25 | 2 |\n| Grove | 10:35 | 3 |\n| Market | 10:45 | 1 |\n| Bridge | 10:50 | 4 |\n| Pier | 11:00 | 2 |\n| Harbor | 11:10 | 1 |\n| Beach | 11:25 | 2 |",
        "Your tickets are valid on all three trains.",
      ].map((text, i) => ({
        id: `read${i}`,
        sessionId: "reading",
        seq: i + 1,
        parentId: i ? `read${i - 1}` : null,
        type: "assistant.text",
        runId: `read${i}`,
        botId: "extra5",
        ts: new Date(start + i * 60_000).toISOString(),
        payload: { blocks: [{ kind: "text", text }] },
      }));
      return reply({
        json: {
          threadId: "reading",
          entries,
          cursor: 3,
          progress: [],
          olderCursor: null,
          run: null,
          activeRuns: [],
        },
      });
    }
    if (json.botId === "extra3") return noted(req.url.slice(13), json, res);
    if (req.url.endsWith("/markRead")) {
      seen.add(json.botId);
      return reply({ json: { ok: true } });
    }
    if (json.botId === "extra2" && req.url.endsWith("/get")) {
      const run = {
        id: "travel",
        botId: "extra2",
        status: travel.length > 36 ? "queued" : "waiting_input",
        error: null,
      };
      return reply({
        json: {
          threadId: "travel",
          entries: travel,
          cursor: travel.length,
          progress: [],
          olderCursor: null,
          run,
          activeRuns: [run],
        },
      });
    }
    if (json.botId === "extra2" && req.url.endsWith("/answer")) {
      if (json.runId !== "travel" || json.messageId !== `s${travel.length}`)
        return res.writeHead(409).end();
      if (json.answer === "deny") {
        await setTimeout(4000);
        res.statusCode = 400;
        return reply({ json: { message: "Discard refused" } });
      }
      if (travel.length === 34) {
        const { answers } = JSON.parse(json.answer);
        if (
          answers.route.selected?.join() !== "rome" ||
          answers.route.other !== "Lyon" ||
          !answers.date.skipped
        )
          return res.writeHead(400).end();
        travelEntry("card.answered", { target: "s34", answers });
        const draft = {
          app: { name: "Mail", logo: null, account: "travel@example.invalid" },
          recipients: [{ role: "to", address: "team@example.invalid" }],
          subject: "Trip",
          fields: { to: null, subject: true },
          body: "Here is the route.",
        };
        travelEntry("effect.requested", {
          effectId: "send",
          effectKind: "send_mail",
          proposal: { body: draft.body },
          card: {
            kind: "ask",
            approvalEffectId: "send",
            text: "Send?",
            draft,
            actions: [
              { id: "allow", label: "Send" },
              { id: "deny", label: "Discard" },
            ],
          },
        });
      } else {
        if (json.answer !== "allow" || json.edits?.text !== "Here is the route. Enjoy!")
          return res.writeHead(400).end();
        travelEntry("effect.resolved", {
          effectId: "send",
          decision: "approved",
          answerId: "allow",
        });
        travelEntry("effect.applied", {
          target: "s36",
          sent: { at: new Date().toISOString(), edited: true },
        });
      }
      return reply({ json: { ok: true } });
    }
    if (json.botId === "extra1" && req.url.endsWith("/answer")) {
      if (!locatedCity || req.headers["x-tangow-space-id"] !== "Lab")
        return res.writeHead(400).end();
      if (prompts.length === 6 && json.messageId === "p6" && json.runId === "plan") {
        if (json.answer !== "example") {
          res.statusCode = 400;
          return reply({ json: { message: "sample" } });
        }
        staleKey = true;
        promptEntry("card.answered", { target: "p6" });
        promptEntry("effect.requested", {
          effectId: "digest",
          effectKind: "create_routine",
          proposal: { name: "Digest" },
          card: {
            kind: "ask",
            text: "Create routine?",
            approvalEffectId: "digest",
            proposal: "routine",
            routine: {
              name: "Digest",
              schedule: "Daily",
              prompt: "Summarize upcoming trips.",
              notify: true,
            },
            actions: [
              { id: "allow", label: "Create routine" },
              { id: "deny", label: "Not now", outcome: "cancelled" },
            ],
          },
        });
        return reply({ json: { ok: true } });
      }
      if (
        prompts.length === 8 &&
        json.messageId === "p8" &&
        json.answer === "deny" &&
        json.runId === "plan"
      ) {
        promptEntry("effect.resolved", {
          effectId: "digest",
          decision: "denied",
          answerId: "deny",
        });
        promptEntry("effect.requested", {
          effectId: "bot",
          effectKind: "spawn_bot",
          proposal: { name: "Scout" },
          card: {
            kind: "ask",
            text: "Create bot “Scout”?",
            detail: "Instructions: Research trips",
            approvalEffectId: "bot",
            spawnBot: {
              name: "Scout",
              title: "Research",
              instructions: "Research trips",
              prompt: "Find routes",
              computerMode: "",
            },
            actions: [
              { id: "allow", label: "Create bot", outcome: "created" },
              { id: "deny", label: "Cancel", outcome: "cancelled" },
            ],
          },
        });
        return reply({ json: { ok: true } });
      }
      if (
        prompts.length === 10 &&
        json.messageId === "p10" &&
        json.runId === "plan" &&
        json.answer === "allow" &&
        json.edits?.name === "Scout Pro"
      ) {
        promptEntry("effect.resolved", {
          effectId: "bot",
          decision: "approved",
          answerId: "allow",
        });
        return reply({ json: { ok: true } });
      }
      const first = prompts.length === 2;
      if (
        json.runId !== "plan" ||
        json.messageId !== (first ? "p2" : "p4") ||
        json.answer !== (first ? "paris" : "always") ||
        prompts.length > 4
      )
        return res.writeHead(409).end();
      if (first) promptEntry("card.answered", { target: json.messageId, answer: json.answer });
      else
        promptEntry("effect.resolved", {
          effectId: "publish",
          decision: "approved",
          answerId: json.answer,
        });
      if (!first)
        promptEntry("assistant.ask", {
          block: { kind: "ask", text: "Save the key?", input: "secret", purpose: "api_key" },
        });
      if (first)
        promptEntry("effect.requested", {
          effectId: "publish",
          effectKind: "chat_post",
          proposal: { channel: "travel", text: "Paris itinerary" },
          card: {
            kind: "ask",
            text: "Publish the itinerary?",
            detail: "Post the Paris itinerary to the travel channel.",
            approvalEffectId: "publish",
            actions: ["allow", "always", "deny"].map((id) => ({ id, label: id })),
          },
        });
      return reply({ json: { ok: true } });
    }
    if (json.botId === "extra1" && (req.url.endsWith("/get") || json.around?.entryId === "p2")) {
      if (json.around?.entryId === "p2") locatedCity = true;
      const stale = staleKey;
      staleKey = false;
      const run = {
        id: "plan",
        botId: "extra1",
        status: prompts.length === 11 ? "queued" : "waiting_input",
        error: null,
      };
      return reply({
        json: {
          threadId: "cards",
          entries: stale ? prompts.slice(0, 6) : prompts,
          progress: [],
          cursor: stale ? 6 : prompts.length,
          olderCursor: null,
          run,
          activeRuns: [run],
        },
      });
    }
    if ((json.botId === "0" || json.botId === "extra6") && req.url.endsWith("/subscribe")) {
      res.writeHead(200, { "Content-Type": "text/event-stream" }).flushHeaders();
      streams.add(res);
      res.on("close", () => streams.delete(res));
      return;
    }
    if (json.botId !== "0") {
      if (req.url.endsWith("/subscribe")) return res.writeHead(200).flushHeaders();
      if (json.before === "first") {
        await setTimeout(2000);
        return reply({
          json: { threadId: json.botId, olderCursor: null, entries: entries.slice(0, 2) },
        });
      }
      if (json.around?.entryId === "first") {
        return reply({
          json: {
            threadId: json.botId,
            olderCursor: "first",
            entries: [
              {
                ...(entries[2] as object),
                id: "first",
                payload: { blocks: [{ kind: "text", text: "Draft the reply." }] },
              },
            ],
          },
        });
      }
      const messages =
        json.botId === "1"
          ? entries.map((entry, i) => ({
              ...entry,
              type: "user.message",
              payload: {
                source: "app",
                blocks: [{ kind: "text", text: i === 199 ? "Latest reply" : `Line ${i + 1}` }],
              },
            }))
          : json.botId === "extra0"
            ? multiple
              ? gallery.map((entry, i) =>
                  i === 1
                    ? {
                        ...entry,
                        payload: {
                          blocks: [
                            { kind: "text", text: "Here is the spring exhibition plan." },
                            {
                              kind: "file",
                              artifactId: "plan",
                              name: "Schedule.md",
                              mimeType: "text/markdown",
                              size: artifacts.plan!.length,
                            },
                            { kind: "widget", artifactId: "chart", title: "Attendance" },
                          ],
                        },
                      }
                    : entry,
                )
              : gallery
            : [];
      if (json.around?.entryId === "e185") {
        return reply({
          json: { threadId: json.botId, olderCursor: null, entries: messages.slice(84, 190) },
        });
      }
      const page = {
        entries: messages,
        olderCursor: null,
        progress: [],
        run: json.botId === "1" ? { id: "work", botId: "1", status: "running" } : null,
        activeRuns: [],
      };
      return reply({ json: { threadId: json.botId, cursor: messages.length, ...page } });
    }
    if (req.url.endsWith("/get")) {
      // After the fifth failure the app waits 4 s or more between its own tries. Only a request that
      // comes sooner is answered, so nothing but the retry button can open the conversation.
      opened ||= refused >= 5 && Date.now() - asked < 3500;
      asked = Date.now();
      if (!opened) {
        refused++;
        return res.writeHead(503).end();
      }
      const progress = written
        ? [
            {
              id: "p",
              spaceId: "home",
              threadId: "t",
              botId: "0",
              runId: "run",
              seq: cursor,
              type: "thread.progress",
              createdAt: new Date().toISOString(),
              payload: { text: written },
            },
          ]
        : [];
      return reply({
        json: {
          threadId: "t",
          cursor,
          entries: entries.slice(-200),
          olderCursor: null,
          progress,
          run,
          activeRuns: run ? [run] : [],
        },
      });
    }
    if (req.url.endsWith("/send")) {
      sends.push(json);
      // The first attempt fails; its retry is only taken with the same nonce.
      if (sends.length === 1) return res.writeHead(503).end();
      if (json.clientNonce !== sends[0]?.clientNonce) {
        res.statusCode = 400;
        return reply({ json: { message: "A retry must keep its nonce" } });
      }
      const entry = say("user.message", json.text);
      emit("session.entry.appended", { entries: [entry] });
      void answer();
      return reply({ json: { ok: true } });
    }
  }
  if (req.url === "/api/auth/sign-out") return reply({});
  res.writeHead(404).end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const { port } = server.address() as AddressInfo;
await writeFile("TangowUITests/Fixture.swift", `let port = ${port}\n`);
const child = spawn("bash", ["verify.sh", ...process.argv.slice(2)], { stdio: "inherit" });
const [code] = await once(child, "exit");
server.close();
process.exitCode = code ?? 1;
