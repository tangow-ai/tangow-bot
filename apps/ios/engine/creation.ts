import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import type { appContract, Group, GroupPerson } from "@tangow/contracts";
import {
  GROUP_DESCRIPTION_MAX_LENGTH,
  GROUP_MEMBER_MAX,
  GROUP_MEMBER_MIN,
  normalizeCreateBotProfile,
} from "@tangow/contracts";
import { applyPicks, groupLeadBotId } from "@tangow/core";
import { initials } from "./roster.js";
import { unwrap, wire } from "./wire.js";

type Input = InferContractRouterInputs<typeof appContract>;
type Output = InferContractRouterOutputs<typeof appContract>;
type Fields = Record<string, string>;

function person(p: GroupPerson) {
  return { id: p.userId, name: p.name, image: p.image, initials: initials(p.name) };
}

function details(g: Group) {
  const people = g.people ?? [];
  const creator = g.creatorId ?? people[0]?.userId;
  const manage = g.canManage ?? true;
  return {
    id: g.id,
    name: g.name,
    description: g.description ?? "",
    manage,
    lead: g.leadBotId,
    bots: g.members.map((m) => ({
      id: m.botId,
      name: m.name,
      avatar: m.avatarCharacter ?? "scout",
    })),
    people: people.filter((p) => !manage || p.userId !== creator).map(person),
  };
}

type Details = Pick<ReturnType<typeof details>, "name" | "description" | "lead"> & {
  bots: string[];
  people: string[];
};
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
const differs = (a: string[], b: string[]) =>
  a.length !== b.length || a.some((id) => !b.includes(id));

export function creationRequest(path: string, fields: Fields, bots: string[], people: string[]) {
  const {
    id = "",
    space = "",
    name = "",
    description = "",
    lead = "",
    original = "",
    latest = "",
  } = fields;
  const groupId = id;
  switch (path) {
    case "me":
    case "bots/list":
    case "groups/list":
    case "spaces/list":
      return wire(path, {});
    case "spaces/members":
      return wire(path, { spaceId: space } satisfies Input["spaces"]["members"]);
    case "bots/create":
      return wire(path, {
        ...normalizeCreateBotProfile({ name: "New Bot", title: "", description: "" }),
        notifyOnFinish: true,
        computerMode: "team",
      } satisfies Input["bots"]["create"]);
    case "onboarding/start":
    case "onboarding/promptFocus":
      return wire(path, { botId: id } satisfies Input["onboarding"]["start"] &
        Input["onboarding"]["promptFocus"]);
    case "spaces/create":
      return wire(path, { name: name.trim() } satisfies Input["spaces"]["create"]);
    case "groups/create":
      return wire(path, {
        name: name.trim(),
        description: description.trim(),
        botIds: bots,
        userIds: people.length ? people : undefined,
      } satisfies Input["groups"]["create"]);
    case "groups/archive":
    case "groups/leave":
    case "groups/remove":
      return wire(path, { groupId } satisfies Input["groups"]["leave"]);
    case "groups/update": {
      const was: Details = JSON.parse(original),
        now: Details = JSON.parse(latest);
      const input: Input["groups"]["update"] = { groupId };
      const current = now.bots,
        users = now.people;
      const botIds = applyPicks(current, was.bots, bots);
      const userIds = applyPicks(users, was.people, people);
      if (name.trim() !== was.name && name.trim() !== now.name) input.name = name.trim();
      if (description.trim() !== was.description && description.trim() !== now.description)
        input.description = description.trim();
      if (differs(botIds, current)) input.botIds = botIds;
      if (differs(userIds, users)) input.userIds = userIds;
      const picked = lead !== (was.lead ?? "");
      const next = groupLeadBotId(
        botIds.map((id) => ({ id })),
        picked && botIds.includes(lead) ? lead : now.lead,
      );
      if ((input.botIds || picked) && next && next !== now.lead) input.leadBotId = next;
      return Object.keys(input).length > 1 ? wire(path, input) : "null";
    }
    default:
      throw Error();
  }
}

export function creationReply(path: string, raw: string, id: string) {
  switch (path) {
    case "groups/list": {
      const g = unwrap<Output["groups"]["list"]>(raw).find((g) => g.id === id);
      if (!g) return "null";
      const item = details(g);
      const snapshot = JSON.stringify({
        name: item.name,
        description: item.description,
        lead: item.lead,
        bots: ids(item.bots),
        people: ids(item.people),
      });
      return JSON.stringify({ ...item, snapshot });
    }
    case "bots/list":
      return JSON.stringify(
        unwrap<Output["bots"]["list"]>(raw)
          .filter((b) => !b.archivedAt)
          .map((b) => ({
            id: b.id,
            name: b.name,
            avatar: b.avatarCharacter ?? "scout",
            status: b.status,
          })),
      );
    case "spaces/members":
      return JSON.stringify(
        unwrap<Output["spaces"]["members"]>(raw)
          .members.filter((p) => p.userId !== id)
          .map(person),
      );
    case "groups/archive":
    case "groups/leave":
    case "groups/remove":
      if (!unwrap<{ ok: boolean }>(raw).ok) throw Error();
      return "true";
    default:
      return JSON.stringify(unwrap(raw));
  }
}

export function groupLimits() {
  return JSON.stringify({
    min: GROUP_MEMBER_MIN,
    max: GROUP_MEMBER_MAX,
    description: GROUP_DESCRIPTION_MAX_LENGTH,
  });
}
