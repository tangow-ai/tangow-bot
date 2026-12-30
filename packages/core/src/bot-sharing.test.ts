import type {
  AgentSkillCatalogEntry,
  BotSharing,
  Connection,
  ConnectionCatalogItem,
  McpServer,
} from "@tangow/contracts";
import { PRIMARY_BOT_SHARING_CONFLICT } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import {
  choosePrimaryBot,
  declareApp,
  givableSkills,
  keyAudienceLabel,
  keyLockedBySpace,
  keyName,
  keySharedWithAudience,
  shareableApps,
  shareKeyWithAudience,
  shareWithPerson,
  shareWithSpace,
  showsTeamMemory,
  siteOrigin,
} from "./bot-sharing.js";

const gmail = { kind: "app", connectorId: "composio", provider: "GMAIL" } as const;
const linear = { kind: "mcp", serverId: "server-linear" } as const;
const connection = (partial: Partial<Connection>) =>
  ({
    connectorId: "composio",
    provider: "GMAIL",
    displayName: "me@gmail",
    ...partial,
  }) as Connection;

describe("shareableApps", () => {
  it("lists each connected app once by its catalog name, then the servers given to the bot", () => {
    const apps = shareableApps(
      [
        connection({ status: "connected" }),
        connection({ status: "connected", displayName: "work@gmail" }),
        connection({ provider: "SLACK", status: "revoked" }),
      ],
      [{ connectorId: "composio", slug: "GMAIL", name: "Gmail" } as ConnectionCatalogItem],
      {
        all: [
          { id: "server-linear", name: "Linear" },
          { id: "server-other", name: "Other" },
        ] as McpServer[],
        given: new Set(["server-linear"]),
      },
      [],
      "Deleted",
    );
    expect(apps.map((app) => [app.name, app.need])).toEqual([
      ["Gmail", gmail],
      ["Linear", linear],
    ]);
  });

  it("keeps a declared app the owner disconnected, and a deleted server, so they can be unticked", () => {
    const apps = shareableApps([], [], { all: [], given: new Set() }, [gmail, linear], "Deleted");
    expect(apps.map((app) => app.name)).toEqual(["GMAIL", "Deleted"]);
  });
});

describe("who a bot is shared with", () => {
  it("ticks people one by one, and nobody ticked makes it private again", () => {
    const one = shareWithPerson(shareWithSpace(false), "grace", true);
    expect(one).toEqual({ visibility: "people", userIds: ["grace"] });
    expect(shareWithPerson(one, "alan", true).userIds).toEqual(["grace", "alan"]);
    expect(shareWithPerson(one, "grace", false)).toEqual({ visibility: "private", userIds: [] });
  });

  it("starts from nobody when ticking a person on a bot shared with the whole Space", () => {
    expect(shareWithPerson(shareWithSpace(true), "grace", true)).toEqual({
      visibility: "people",
      userIds: ["grace"],
    });
  });

  it("declares and drops an app without changing who it is shared with", () => {
    const sharing: BotSharing = { visibility: "people", userIds: ["grace"], connectors: [] };
    const app = { key: "mcp:server-linear", name: "Linear", need: linear };
    const declared = declareApp(sharing, app, true);
    expect(declared).toEqual({ ...sharing, connectors: [linear] });
    expect(declareApp(declared, app, false)).toEqual(sharing);
  });
});

describe("givableSkills", () => {
  it("offers only the owner's own skills that are not turned off", () => {
    const skill = (partial: Partial<AgentSkillCatalogEntry>) =>
      ({
        id: partial.name,
        source: "user",
        availability: "all",
        ...partial,
      }) as AgentSkillCatalogEntry;
    const skills = [
      skill({ name: "changelog" }),
      skill({ name: "off", availability: "disabled" }),
      skill({ name: "builtin", source: "builtin" }),
    ];
    expect(givableSkills(skills).map((entry) => entry.name)).toEqual(["changelog"]);
  });
});

describe("showsTeamMemory", () => {
  it("shows on a shared bot, and on a private one only while it still has team documents", () => {
    expect(showsTeamMemory({ visibility: "space" }, [])).toBe(true);
    expect(showsTeamMemory({ visibility: "private" }, [{}])).toBe(true);
    expect(showsTeamMemory({ visibility: "private" }, [])).toBe(false);
  });
});

describe("a key in a bot's share sheet", () => {
  const key = { userIds: ["grace"], space: false };
  const people: Pick<BotSharing, "visibility" | "userIds"> = {
    visibility: "people",
    userIds: ["grace", "linus"],
  };
  const space: Pick<BotSharing, "visibility" | "userIds"> = { visibility: "space", userIds: [] };

  it("is ticked only when everyone the bot is shared with already has it", () => {
    expect(keySharedWithAudience(key, people)).toBe(false);
    expect(
      keySharedWithAudience({ userIds: ["grace", "linus", "ada"], space: false }, people),
    ).toBe(true);
    expect(keySharedWithAudience(key, { visibility: "private", userIds: [] })).toBe(false);
  });

  it("adds or takes away exactly the bot's people, never the whole Space", () => {
    expect(shareKeyWithAudience(key, people, true)).toEqual({
      userIds: ["grace", "linus"],
      space: false,
    });
    expect(
      shareKeyWithAudience({ userIds: ["grace", "ada"], space: false }, people, false),
    ).toEqual({
      userIds: ["ada"],
      space: false,
    });
  });

  it("shows a key shared with the whole Space as ticked and locked for chosen people", () => {
    const everyone = { userIds: [], space: true };
    expect(keySharedWithAudience(everyone, people)).toBe(true);
    expect(keyLockedBySpace(everyone, people)).toBe(true);
    expect(shareKeyWithAudience(everyone, people, false)).toEqual(everyone);
  });

  it("follows the whole Space only from the owner's own tick", () => {
    expect(keySharedWithAudience(key, space)).toBe(false);
    expect(shareKeyWithAudience(key, space, true)).toEqual({ userIds: ["grace"], space: true });
    expect(shareKeyWithAudience({ userIds: ["grace"], space: true }, space, false)).toEqual(key);
  });
});

describe("vault keys", () => {
  it("binds what the person typed to an HTTPS origin", () => {
    expect(siteOrigin(" api.example.com/v1 ")).toBe("https://api.example.com");
    expect(siteOrigin("http://localhost:8080/x")).toBe("http://localhost:8080");
    expect(siteOrigin("not a site")).toBe("not a site");
  });

  it("names a key with lowercase letters, digits and underscores", () => {
    expect(keyName("My-API Key2")).toBe("my_api_key2");
  });

  it("labels a key with everyone or the people it is shared with", () => {
    const people = [
      { userId: "ada", name: "Ada" },
      { userId: "grace", name: "Grace" },
      { userId: "linus", name: "Linus" },
    ];
    expect(keyAudienceLabel({ userIds: ["grace", "ada"], space: false }, people, "Everyone")).toBe(
      "Ada, Grace",
    );
    expect(keyAudienceLabel({ userIds: ["ada"], space: true }, people, "Everyone")).toBe(
      "Everyone",
    );
  });
});

it("asks again on a stale private listing without retrying or treating other refusals as consent", async () => {
  const bot = { isShared: false };
  let requests = 0;
  const result = await choosePrimaryBot(bot, async () => {
    requests++;
    throw new Error(PRIMARY_BOT_SHARING_CONFLICT);
  });
  expect(result).toBe("confirm");
  expect(requests).toBe(1);
  await expect(
    choosePrimaryBot(bot, async () => {
      throw new Error("Missing bot");
    }),
  ).rejects.toThrow("Missing bot");
});
