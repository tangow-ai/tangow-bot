import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import type { appContract, ComputerUpdate } from "@tangow/contracts";
import { parseBrowserProxy } from "@tangow/contracts";
import {
  computerScreenKey,
  computerUpdateNeedsAttention,
  computerUpdateStages,
  filterSkillList,
  SCREEN_URL_RENEW_MS,
} from "@tangow/core";
import { computerLabel, controlLabel, previewPlaceholder } from "expo-computer";
import { computerScreenControls } from "expo-thread-menu";
import { t } from "./text.js";
import { unwrap, wire } from "./wire.js";

type Input = InferContractRouterInputs<typeof appContract>;
type Out = InferContractRouterOutputs<typeof appContract>;
type Computer = Input["computer"];
type Skill = Input["agentSkills"];

export function maintenance(path: string, values: Record<string, string>, ids: string[]) {
  const { id = "", botId = "", proxy = "", content = "", availability } = values;
  const skillId = id;
  switch (path) {
    case "computer/status":
    case "computer/boot":
    case "computer/screenUrl":
    case "computer/takeover":
    case "computer/heartbeat":
      return wire(path, { botId } satisfies Computer["status"]);
    case "computer/release": {
      const { reason } = values;
      if (reason !== undefined && reason !== "done" && reason !== "skipped") throw Error();
      return wire(path, { botId, reason } satisfies Computer["release"]);
    }
    case "computer/mode": {
      const { mode } = values;
      if (mode !== "dedicated" && mode !== "team") throw Error();
      return wire("bots/setComputer", { botId, mode } satisfies Input["bots"]["setComputer"]);
    }
    case "computer/list":
    case "computer/updateAll":
    case "agentSkills/list":
      return wire(path, {});
    case "computer/updates":
      return wire(path, { ids } satisfies Computer["updates"]);
    case "computer/update":
    case "computer/recover":
    case "computer/reset":
      return wire(path, { botId } satisfies Computer["reset"]);
    case "computer/releaseInterrupted":
      return wire(path, { id, workersStopped: true } satisfies Computer["releaseInterrupted"]);
    case "computer/dismissUpdate":
      return wire(path, { id } satisfies Computer["dismissUpdate"]);
    case "computer/setBrowserProxy": {
      const browserProxy = parseBrowserProxy(proxy.trim());
      if (proxy.trim() && !browserProxy) throw Error();
      return wire(path, { botId, browserProxy } satisfies Computer["setBrowserProxy"]);
    }
    case "agentSkills/get":
    case "agentSkills/remove":
      return wire(path, { skillId } satisfies Skill["remove"]);
    case "agentSkills/import":
      return wire(path, { data: "" } satisfies Skill["import"]);
    case "agentSkills/create":
      return wire(path, { content } satisfies Skill["create"]);
    case "agentSkills/update":
      return wire(path, { skillId, content } satisfies Skill["update"]);
    case "agentSkills/setAccess": {
      if (
        availability !== undefined &&
        availability !== "all" &&
        availability !== "disabled" &&
        availability !== "selected"
      )
        throw Error();
      const bots =
        availability === "selected"
          ? ids.map((botId) => ({ botId, enabled: true }))
          : botId
            ? [{ botId, enabled: values.enabled === "true" }]
            : undefined;
      return wire(path, { skillId, availability, bots } satisfies Skill["setAccess"]);
    }
    default:
      throw Error();
  }
}

function job(u: ComputerUpdate) {
  const labels = {
    preparing: t("Getting ready"),
    saving: t("Saving your workspace"),
    recreating: t("Recreating the computer"),
    restoring: t("Restoring your workspace"),
    reconnecting: t("Reconnecting"),
  };
  const recover = u.action === "recover",
    team = u.mode === "team",
    name = u.name;
  const title =
    u.status === "completed"
      ? recover
        ? t("Computer recovered")
        : t("Computer updated")
      : computerUpdateNeedsAttention(u)
        ? recover
          ? t("Recovery failed")
          : t("Update failed")
        : recover
          ? team
            ? t("Recovering Team Computer")
            : t("Recovering {name}’s Computer", { name })
          : team
            ? t("Updating Team Computer")
            : t("Updating {name}’s Computer", { name });
  const stages = computerUpdateStages(u.action);
  return {
    ...u,
    title,
    detail: team ? t("Team Computer") : name,
    steps: stages.map((s) => labels[s]),
    index: stages.indexOf(u.stage),
  };
}

export function computerReply(path: string, raw: string) {
  type C = Out["computer"];
  if (path === "computer/screenUrl") return JSON.stringify(unwrap<C["screenUrl"]>(raw).url);
  if (path === "computer/list")
    return JSON.stringify(
      unwrap<C["list"]>(raw).map(({ botId, bots, status: s, browserProxy }) => ({
        id: botId,
        bots: bots.map((b) => b.name).join(", "),
        proxy: browserProxy ?? "",
        team: s.mode === "team",
        available: !!s.updateAvailable,
        canUpdate: s.canUpdate,
        busy: !!s.busyBotName || s.state === "booting" || s.controlHolder === "user",
        state:
          s.controlHolder === "user"
            ? t("You have control")
            : s.busyBotName
              ? t("{name} is using it", { name: s.busyBotName })
              : {
                  booting: t("Booting live desktop…"),
                  running: t("Running"),
                  suspended: t("Asleep"),
                  error: t("Computer failed to boot"),
                  stopped: t("Stopped"),
                }[s.state],
      })),
    );
  if (path === "computer/updates") return JSON.stringify(unwrap<C["updates"]>(raw).map(job));
  if (path === "computer/updateAll") {
    const result = unwrap<C["updateAll"]>(raw);
    return JSON.stringify({ ...result, queued: result.queued.map(job) });
  }
  return JSON.stringify(job(unwrap<ComputerUpdate>(raw)));
}

export function skills(raw: string, query: string, filter: string) {
  const entries = unwrap<Out["agentSkills"]["list"]>(raw);
  return JSON.stringify({
    count: entries.length,
    rows: filterSkillList(entries, { query, filter }),
  });
}
export function skillBots(raw: string) {
  return JSON.stringify(
    unwrap<Out["bots"]["list"]>(raw)
      .filter((b) => !b.archivedAt)
      .map(({ id, name }) => ({ id, name })),
  );
}

export function liveStatus(raw: string, bot: string, name: string, shared: boolean) {
  const s = unwrap<Out["computer"]["status"]>(raw);
  if (s.botId !== bot) throw Error();
  return JSON.stringify({
    state: s.state,
    mode: s.mode,
    key: computerScreenKey(s),
    renew: SCREEN_URL_RENEW_MS,
    title: computerLabel(s.mode, name),
    label: controlLabel(s, name, bot),
    placeholder: previewPlaceholder(s.state, false, name, s.mode),
    control: s.controlHolder === "user" && s.controlBotId === bot,
    requested: s.takeoverRequested,
    update: !shared && !!s.updateAvailable,
    ...computerScreenControls(shared, s),
  });
}
