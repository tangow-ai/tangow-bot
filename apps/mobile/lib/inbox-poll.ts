import type { AppStateStatus, NativeEventSubscription } from "react-native";

type AppStateLike = {
  currentState: AppStateStatus;
  addEventListener: (
    type: "change",
    listener: (state: AppStateStatus) => void,
  ) => NativeEventSubscription;
};

/**
 * Reloads the inbox now, then every `intervalMs` until the app is in the background, and
 * at once when it comes back from the background, so a card that arrived meanwhile
 * shows without waiting for the next tick. Returns the stop function.
 */
export function startInboxPoll(
  load: () => Promise<void>,
  appState: AppStateLike,
  intervalMs: number,
) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (appState.currentState !== "background") await load();
    if (!stopped && timer === undefined) timer = setTimeout(() => void tick(), intervalMs);
  };
  const subscription = appState.addEventListener("change", (state) => {
    if (state === "active" && !stopped) void tick();
  });
  void tick();
  return () => {
    stopped = true;
    subscription.remove();
    if (timer !== undefined) clearTimeout(timer);
  };
}
