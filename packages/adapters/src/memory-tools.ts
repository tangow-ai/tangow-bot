export function memoryToolUnavailable(
  name: string,
  run: { memoryDisabled: boolean; trigger: string; originTrigger?: string; userReplied?: boolean },
): boolean {
  if (run.memoryDisabled) return name === "remember" || name.startsWith("scratchpad_");
  return (
    (run.originTrigger ?? run.trigger) === "bot_message" && !run.userReplied && name === "remember"
  );
}
