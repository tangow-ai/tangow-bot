import { createScreenLink, isScreenDocumentUrl, screenNavigationAllowed } from "@tangow/core";

export function screenAllowed(candidate: string, screen: string) {
  return JSON.stringify(screenNavigationAllowed(candidate, screen));
}

function viewer(url: string, start: number) {
  let now = start;
  let wake: (() => void) | undefined;
  let deadline: number | undefined;
  let effect: string | undefined;
  const link = createScreenLink({
    clock: {
      now: () => now,
      schedule(fn, ms) {
        deadline = now + ms;
        wake = fn;
        return () => {
          deadline = undefined;
          wake = undefined;
        };
      },
    },
    onView() {},
    onReload: () => {
      effect = "reload";
    },
    onAdjudicate: () => {
      effect = "adjudicate";
    },
  });
  link.url(url);
  return (event: string, time: number, source: string, data: string, away: number) => {
    now = time;
    effect = undefined;
    if (event === "message" && isScreenDocumentUrl(source, url)) link.message(data);
    if (event === "loaded") link.loaded();
    if (event === "hidden") link.hidden();
    if (event === "returned") link.returned(away);
    if (event === "tick" && deadline !== undefined && now >= deadline) {
      const fire = wake;
      deadline = undefined;
      wake = undefined;
      fire?.();
    }
    if (event === "dispose") link.dispose();
    return JSON.stringify({ view: link.view(), deadline, effect });
  };
}

const viewers = new Map<string, ReturnType<typeof viewer>>();
export function screenEvent(
  id: string,
  event: string,
  now: number,
  source: string,
  data: string,
  away: number,
) {
  if (event === "start") viewers.set(id, viewer(source, now));
  const result = viewers.get(id)?.(event, now, source, data, away);
  if (event === "dispose") viewers.delete(id);
  return result ?? "null";
}
