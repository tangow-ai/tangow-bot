// Bundle Expo's presentation rules without loading React Native globals in the engine type check.
declare module "expo-bot-activity" {
  type Run = import("@tangow/contracts").RunActivityRow;
  export function canStopTask(row: Run): boolean;
  export function isBackgroundTask(row: Run): boolean;
  export function failureReason(kind: Run["failureKind"]): string | null;
  export function stateWord(word: "done" | "failed" | "cancelled" | "running" | "waiting"): string;
}
