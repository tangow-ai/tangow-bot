declare module "expo-routine-copy" {
  import type { Routine } from "@tangow/contracts";
  import type {
    CronFreq,
    CronUnit,
    RoutineDraft,
    RoutineDraftError,
    TriggerRef,
  } from "@tangow/core";
  export function cadenceLine(routine: Routine): string;
  export function routinesSummary(list: Routine[]): string;
  export function triggerLabel(draft: RoutineDraft, ref: TriggerRef): string;
  export function describeSchedule(cron: string): string;
  export function draftError(error: RoutineDraftError): string;
  export function freqLabel(freq: CronFreq): string;
  export function unitLabel(n: number, unit: CronUnit): string;
}
