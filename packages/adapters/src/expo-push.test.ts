import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PrismaClient } from "@tangow/db";
import type { PgliteDatabase } from "@tangow/db/pglite.test-support";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ExpoPushProvider, MAX_EXPO_PUSH_RESPONSE_BYTES } from "./expo-push.js";
import { deletePushToken, importPushTokens, savePushToken } from "./push-registrations.js";

let db: PgliteDatabase;
let prisma: PrismaClient;
let push: ExpoPushProvider;

beforeAll(async () => {
  db = await openPgliteDatabase();
  prisma = db.prisma;
  push = new ExpoPushProvider(prisma);
  for (const id of ["user-1", "user-2", "user-3", "user-4"]) {
    await prisma.user.create({ data: { id, name: id, email: `${id}@example.test` } });
  }
  await prisma.session.createMany({
    data: Array.from({ length: 12 }, (_, i) => ({
      id: `session-${i}`,
      token: `fixture-${i}`,
      userId: i === 0 ? "user-2" : "user-1",
      expiresAt: new Date("2099-01-01"),
    })),
  });
}, 60_000);

afterAll(() => db.close());
beforeEach(async () => {
  await prisma.pushRegistration.deleteMany();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const message = {
  kind: "completion" as const,
  title: "done",
  body: "ok",
  botId: "b",
  threadId: "t",
};

function register(token: string, session = 1) {
  return savePushToken(prisma, session === 0 ? "user-2" : "user-1", `session-${session}`, token);
}

async function addresses(userId = "user-1") {
  return (
    await prisma.pushRegistration.findMany({ where: { userId }, orderBy: { id: "asc" } })
  ).map((row) => row.token);
}

const notifyContext = {
  operationId: "n",
  traceId: "n",
  spaceId: "w",
  userId: "user-1",
  signal: new AbortController().signal,
};

function jsonResponse(body: unknown, status = 200) {
  return Response.json(body, { status });
}

describe("expo push", () => {
  it("reaches concurrent registrations once each and removes only the signed-out session", async () => {
    await Promise.all([register("first-device"), register("second-device", 2)]);
    await register("first-device");
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)).to);
      return jsonResponse({ data: [{ status: "ok" }] });
    });
    await push.send(message, notifyContext);
    expect(sent.sort()).toEqual(["first-device", "second-device"]);
    sent.length = 0;
    await deletePushToken(prisma, "user-1", "session-1");
    await push.send(message, notifyContext);
    expect(sent).toEqual(["second-device"]);
  });

  it("moves a phone between accounts and ignores the former session's late logout", async () => {
    await register("previous");
    await register("rotated-phone");
    expect(await addresses()).toEqual(["rotated-phone"]);
    await register("rotated-phone", 0);
    expect(await addresses()).toEqual([]);
    await deletePushToken(prisma, "user-1", "session-1");
    expect(await addresses("user-2")).toEqual(["rotated-phone"]);
  });

  it("retains the ten most recently registered devices", async () => {
    for (let i = 1; i <= 10; i++) await register(`device-${i}`, i);
    await register("device-1");
    await register("device-11", 11);
    const kept = await addresses();
    expect(kept).toHaveLength(10);
    expect(kept).not.toContain("device-2");
    expect(kept).toContain("device-1");
    expect(kept).toContain("device-11");
  });

  it("imports unambiguous files once, skipping symlinks, and never restores a removed address", async () => {
    const dir = await mkdtemp(path.resolve(tmpdir(), "tangow-push-"));
    try {
      const legacy = path.join(dir, "push-tokens");
      await mkdir(legacy);
      await writeFile(path.join(legacy, "user-1.txt"), "first-device");
      await writeFile(path.join(legacy, "user-2.txt"), "ambiguous");
      await writeFile(path.join(legacy, "user-3.txt"), "ambiguous");
      await writeFile(path.join(dir, "target"), "unrelated");
      await symlink(path.join(dir, "target"), path.join(legacy, "user-4.txt"));
      await prisma.deploymentSettings.create({ data: { id: "default" } });
      await importPushTokens(prisma, dir);
      expect(await prisma.pushRegistration.count()).toBe(1);
      await register("new-phone", 2);
      await deletePushToken(prisma, "user-1", "session-2");
      expect(await addresses()).toEqual(["first-device"]);
      // The old app can sign out without having reopened since the upgrade.
      await register("new-tablet", 3);
      await deletePushToken(prisma, "user-1", "session-1");
      expect(await addresses()).toEqual(["new-tablet"]);
      await deletePushToken(prisma, "user-1", "session-3");
      await importPushTokens(prisma, dir);
      expect(await addresses()).toEqual([]);
    } finally {
      if (
        path.isAbsolute(dir) &&
        path.dirname(dir) === path.resolve(tmpdir()) &&
        path.basename(dir).startsWith("tangow-push-")
      ) {
        await rm(dir, { recursive: true });
      }
    }
  });

  it("retries only the rate-limited phone, skipping one reassigned during the request", async () => {
    await register("accepted");
    await register("retry-me", 2);
    await register("moved-phone", 3);
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const { to } = JSON.parse(String(init.body));
      sent.push(to);
      if (to === "moved-phone") await register(to, 0);
      if (to !== "accepted" && sent.indexOf(to) === sent.lastIndexOf(to))
        return jsonResponse({}, 429);
      return jsonResponse({ data: { status: "ok" } });
    });
    await push.send(message, notifyContext);
    expect(sent.sort()).toEqual(["accepted", "moved-phone", "retry-me", "retry-me"]);
  });

  it("does not call Expo when the user has no token", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await push.send(message, {
      operationId: "n",
      traceId: "n",
      spaceId: "w",
      userId: "missing",
      signal: new AbortController().signal,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts to Expo when a token is registered", async () => {
    await register("fixture-test");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ data: { status: "ok", id: "ticket" } }));
    vi.stubGlobal("fetch", fetchMock);
    await push.send(
      {
        kind: "takeover",
        title: "Need you",
        subtitle: "Morning inbox",
        body: "on screen",
        botId: "bot-1",
        groupId: "group-1",
        threadId: "th-1",
        badge: 2,
      },
      notifyContext,
    );
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://exp.host/--/api/v2/push/send");
    const body = JSON.parse(String(init.body)) as {
      to: string;
      title: string;
      subtitle: string;
      collapseId: string;
      tag: string;
      badge: number;
      data: Record<string, string>;
    };
    expect(body.to).toBe("fixture-test");
    expect(body.title).toBe("Need you");
    expect(body.subtitle).toBe("Morning inbox");
    expect(body.collapseId).toBe("th-1");
    expect(body.tag).toBe("th-1");
    expect(body.badge).toBe(2);
    expect(body.data).toMatchObject({
      kind: "takeover",
      spaceId: "w",
      botId: "bot-1",
      groupId: "group-1",
      threadId: "th-1",
    });
  });

  it("marks an avatar push mutable so the iOS extension can show the bot", async () => {
    await register("fixture-test");
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => jsonResponse({ data: { status: "ok", id: "ticket" } }));
    vi.stubGlobal("fetch", fetchMock);
    await push.send(
      {
        kind: "completion",
        title: "Maya finished",
        body: "ok",
        botId: "b",
        threadId: "t",
        avatar: { character: "atlas", color: "#8287AD", shape: 3 },
      },
      notifyContext,
    );
    await push.send(message, notifyContext);
    const [withAvatar, plain] = fetchMock.mock.calls.map(([, init]) =>
      JSON.parse(String((init as RequestInit).body)),
    );
    expect(withAvatar.mutableContent).toBe(true);
    // The old color and shape stay for apps that predate characters.
    expect(withAvatar.data).toMatchObject({
      avatarCharacter: "atlas",
      avatarColor: "#8287AD",
      avatarShape: 3,
    });
    expect(plain).not.toHaveProperty("mutableContent");
    expect(plain.data).not.toHaveProperty("avatarColor");
  });

  it("leaves the badge out of the Expo body when no count is known", async () => {
    await register("fixture-test");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ data: { status: "ok", id: "ticket" } }));
    vi.stubGlobal("fetch", fetchMock);
    await push.send(message, notifyContext);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).not.toHaveProperty("badge");
  });

  it("throws when Expo rejects the request", async () => {
    await register("fixture-test");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(jsonResponse({ errors: [{ message: "rejected fixture-test" }] }, 500)),
    );
    await expect(push.send(message, notifyContext)).rejects.toThrow("Expo push failed (500).");
  });

  it("rejects and cancels a declared oversized response", async () => {
    await register("fixture-test");
    const response = new Response("oversized", {
      headers: { "content-length": String(MAX_EXPO_PUSH_RESPONSE_BYTES + 1) },
    });
    const cancel = vi.spyOn(response.body!, "cancel");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));

    await expect(push.send(message, notifyContext)).rejects.toThrow(
      "Expo push response is too large.",
    );
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("does not wait past cancellation when an oversized body cancel hangs", async () => {
    await register("fixture-test");
    let cancelStarted = false;
    const abort = new AbortController();
    const hangingBody = new ReadableStream<Uint8Array>({
      cancel() {
        cancelStarted = true;
        abort.abort();
        return new Promise(() => undefined);
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(hangingBody, {
          headers: { "content-length": String(MAX_EXPO_PUSH_RESPONSE_BYTES + 1) },
        });
      }),
    );

    await expect(push.send(message, { ...notifyContext, signal: abort.signal })).rejects.toThrow(
      "Expo push response is too large.",
    );
    expect(cancelStarted).toBe(true);
  });

  it("caps a streamed response without a content length", async () => {
    await register("fixture-test");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(new Uint8Array(MAX_EXPO_PUSH_RESPONSE_BYTES + 1))),
    );

    await expect(push.send(message, notifyContext)).rejects.toThrow(
      "Expo push response is too large.",
    );
  });

  it("removes only the dead device, even when Expo rejects a sibling's credentials", async () => {
    await register("dead-phone");
    await register("live-phone", 2);
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const { to } = JSON.parse(String(init.body));
      sent.push(to);
      const error = to === "dead-phone" ? "DeviceNotRegistered" : "InvalidCredentials";
      return jsonResponse({ data: { status: "error", message: to, details: { error } } });
    });
    await expect(push.send(message, notifyContext)).rejects.toThrow(
      /^(DeviceNotRegistered|InvalidCredentials)$/,
    );
    expect(sent.sort()).toEqual(["dead-phone", "live-phone"]);
    expect(await addresses()).toEqual(["live-phone"]);
  });

  it("rejects malformed successful responses", async () => {
    await register("fixture-test");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("not json")));

    await expect(push.send(message, notifyContext)).rejects.toThrow(
      "Expo push returned an invalid response.",
    );
  });

  it("passes caller cancellation to the Expo request", async () => {
    await register("fixture-test");
    const controller = new AbortController();
    controller.abort(new Error("notification cancelled"));
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      throw init?.signal?.reason;
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      push.send(message, { ...notifyContext, signal: controller.signal }),
    ).rejects.toThrow("Expo push request failed.");
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it("throws when the Expo request never reaches the network", async () => {
    await register("fixture-test");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline fixture-test")));
    await expect(push.send(message, notifyContext)).rejects.toThrow("Expo push request failed.");
  });

  it("keeps a replacement token minted while Expo was condemning the old one", async () => {
    await register("fixture-old");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        await register("fixture-new");
        return jsonResponse({
          data: { status: "error", details: { error: "DeviceNotRegistered" } },
        });
      }),
    );
    await expect(push.send(message, notifyContext)).rejects.toThrow("DeviceNotRegistered");
    await expect(addresses()).resolves.toEqual(["fixture-new"]);
  });
});
