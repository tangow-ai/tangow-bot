/**
 * Whether a run may notify its person: a group's run does unless they silenced that group, and a
 * direct thread's run follows the bot's own preference.
 */
export function notificationsEnabled(input: {
  groupId: string | null;
  notifyOnFinish: boolean;
  muted: boolean;
}): boolean {
  return !input.muted && (input.groupId !== null || input.notifyOnFinish);
}
