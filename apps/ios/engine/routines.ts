import type { Routine } from "@tangow/contracts";
import type { CronFreq, RoutineDraft, TriggerEdit } from "@tangow/core";
import {
  applyTriggerEdit,
  CRON_FREQS,
  cronFromPreset,
  draftFromRoutine,
  emptyRoutineDraft,
  formatClock,
  newScheduleEdit,
  parseClock,
  removeTriggerEffect,
  routineFailing,
  routineTriggers,
  toDatetimeLocalValue,
  triggerEditArmsOneShot,
  triggerEditFor,
  triggerEditRef,
  triggerSave,
  validateRoutineDraft,
  withoutTrigger,
} from "@tangow/core";
import {
  cadenceLine,
  describeSchedule,
  draftError,
  freqLabel,
  routinesSummary,
  triggerLabel,
  unitLabel,
} from "expo-routine-copy";
import { t } from "./text.js";
import { unwrap } from "./wire.js";

type Args = Record<string, string>;
const now = () => new Date();
function form(draft: RoutineDraft, existing: Routine | null) {
  const triggers = routineTriggers(draft).map((ref) => ({
    id: JSON.stringify(ref),
    title: triggerLabel(draft, ref),
    detail:
      ref.kind === "schedule"
        ? describeSchedule(cronFromPreset(draft.schedules[ref.index]!))
        : null,
    edit: JSON.stringify(triggerEditFor(draft, ref)),
  }));
  return {
    draft: JSON.stringify(draft),
    triggerVersion: JSON.stringify([
      draft.schedules,
      draft.webhookEnabled,
      draft.githubEnabled,
      draft.messageProvider,
      existing?.timezone,
      !!draft.runAtLocal,
    ]),
    triggers,
    zone: existing?.timezone,
    fields: {
      name: draft.name,
      prompt: draft.prompt,
      active: String(draft.active),
      notify: String(draft.notify),
      requireToolApproval: String(draft.requireToolApproval),
    },
    webhook: draft.webhookEnabled,
    github: draft.githubEnabled,
    message: draft.messageProvider,
    frequencies: CRON_FREQS.map((id) => ({ id, label: freqLabel(id) })),
  };
}

function row(r: Routine) {
  return {
    id: r.id,
    name: r.name,
    active: r.active,
    failed: routineFailing(r),
    cadence: cadenceLine(r),
    source: JSON.stringify(r),
  };
}
export function routineReply(path: string, raw: string, args: Args) {
  if (path === "routines/list") {
    const list = unwrap<Routine[]>(raw);
    return { rows: list.map(row), summary: routinesSummary(list) };
  }
  if (path === "routines/create" || path === "routines/update") return row(unwrap<Routine>(raw));
  if (path === "routines/remove" || path === "routines/testRun") return unwrap(raw);
  const existing: Routine | null = raw ? JSON.parse(raw) : null;
  if (path === "routines/applied" && existing) {
    return Object.entries(JSON.parse(args.patch!)).every(([key, value]) =>
      key === "runAt"
        ? existing.nextRunAt != null && Date.parse(existing.nextRunAt) === Date.parse(String(value))
        : JSON.stringify(existing[key as keyof Routine]) === JSON.stringify(value),
    );
  }
  const draft: RoutineDraft = args.draft
    ? JSON.parse(args.draft)
    : existing
      ? draftFromRoutine(existing, now)
      : emptyRoutineDraft();
  if (path === "routines/form") return form(draft, existing);
  if (path === "routines/validate") {
    const checked = validateRoutineDraft(
      {
        ...draft,
        name: args.name!,
        prompt: args.prompt!,
        active: args.active === "true",
        notify: args.notify === "true",
        requireToolApproval: args.requireToolApproval === "true",
      },
      null,
      now,
      { name: t("Routine"), prompt: t("Check in.") },
    );
    return checked.ok
      ? { patch: JSON.stringify(checked.payload) }
      : { error: draftError(checked.error) };
  }
  const edit: TriggerEdit = args.edit
    ? JSON.parse(args.edit)
    : args.kind
      ? ({ kind: args.kind, provider: args.provider, adding: true } as TriggerEdit)
      : newScheduleEdit(draft, args.freq as CronFreq);
  if (edit.kind === "schedule") {
    const p = edit.preset;
    if (args.n) p.n = Number(args.n);
    if (args.unit) p.unit = args.unit as typeof p.unit;
    if (args.hour) p.time = formatClock(Number(args.hour), Number(args.minute));
    if (args.cron !== undefined) p.cron = args.cron;
    if (args.freq && args.freq !== p.freq) {
      if (args.freq === "Advanced") p.cron = cronFromPreset(p);
      p.freq = args.freq as CronFreq;
    }
    if (args.runAt) edit.runAtLocal = toDatetimeLocalValue(new Date(Number(args.runAt) * 1000));
  }
  const ref = triggerEditRef(edit);
  const arm = triggerEditArmsOneShot(draft, edit, existing);
  if (path === "routines/editor") {
    const preset = edit.kind === "schedule" ? edit.preset : null;
    return {
      edit: JSON.stringify(edit),
      kind: edit.kind,
      remove: ref ? removeTriggerEffect(draft, ref) : null,
      preset,
      mode:
        preset?.freq === "Every hour"
          ? "hour"
          : preset?.freq === "Interval"
            ? "interval"
            : preset?.freq === "Advanced"
              ? "advanced"
              : "clock",
      clock: preset ? parseClock(preset.time) : null,
      arm,
      runAt:
        edit.kind === "schedule" && edit.runAtLocal
          ? new Date(edit.runAtLocal).getTime() / 1000
          : null,
      units: (["minutes", "hours", "days"] as const).map((id) => ({
        id,
        label: unitLabel(preset?.n ?? 1, id),
      })),
    };
  }
  const remove = args.remove === "true";
  if (remove && ref && removeTriggerEffect(draft, ref) === "last_trigger")
    return { error: draftError({ code: "no_trigger" }) };
  const next = remove && ref ? withoutTrigger(draft, ref) : applyTriggerEdit(draft, edit);
  if (!existing) return { form: form(next, null) };
  const result = triggerSave(existing, next, now, !remove && arm);
  return result.ok
    ? { patch: JSON.stringify(result.patch), needsKey: result.needsWebhookKey }
    : { error: draftError(result.error) };
}
