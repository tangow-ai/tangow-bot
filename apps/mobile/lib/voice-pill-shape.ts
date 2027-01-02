import { sizes } from "@tangow/ui-tokens";
import { nativeTextStyle } from "./typography";

export const AVATAR = 34;
export const NAME_GAP = 10;
export const GAP = 12;
export const START = 5;
export const END = 6;
/** From the header's row to the one below it, where the pill is once its conversation has left. */
export const DETACHED_DROP = 68;
/** The bars, the microphone and the gap between them. */
const TALK = 71;
/** The widest the header's own title gets. */
export const TITLE = 240;
/** The bot's name, in the header and in the pill alike. */
export const HEADER_NAME = nativeTextStyle("title", { size: 17, weight: 600 });
export const NAME_FONT_SCALE = 1.2;
/** Over how much of its end a name that is cut fades. */
export const NAME_FADE = 8;
const HEAD = AVATAR + NAME_GAP;
/** What the cross adds to the title: itself and the air at both ends. */
const CROSS = START + GAP + sizes.quickReply + END;
/** Under this much of it, about five letters, a name names nobody. */
const LEAST_NAME = 48;

/** One state of the pill at rest: how wide it is, and how much of the bot's name it shows. */
type Stop = { width: number; name: number };
export const mix = (from: number, to: number, share: number) => {
  "worklet";
  return from + (to - from) * share;
};

/** The pill's states, from what it holds: the name takes all the room that each of them leaves. */
export function pillStops(name: number, resume: number, widest: number, fontScale: number) {
  const stopWith = (most: number, rest: number): Stop => {
    const shown = Math.max(0, Math.min(name, most - HEAD - rest));
    return { name: shown, width: HEAD + shown + rest };
  };
  const title = stopWith(TITLE, 0);
  const cross = stopWith(widest, CROSS);
  // A short name leaves the bars as much room as "Resume" takes, so that a pause moves nothing.
  const spare = widest - HEAD - CROSS - GAP - name;
  const room = Math.min(Math.max(TALK, resume), Math.max(TALK, spare));
  const talk = stopWith(widest, CROSS + GAP + room);
  const left = talk.width - HEAD - CROSS - GAP - resume;
  const named = left >= Math.min(name, LEAST_NAME * fontScale);
  return {
    title,
    cross,
    talk,
    paused: { width: talk.width, name: named ? Math.min(name, left) : 0 },
    /** "Resume" takes the place of a name that it leaves no room for. */
    resume: named ? resume : left + resume + NAME_GAP,
  };
}

/**
 * The pill between its states, on the UI thread: `shown` opens the title into a pill with its
 * cross, `open` makes room for the bars and the microphone, `rest` turns them into "Resume".
 */
export function pillAt(
  stops: ReturnType<typeof pillStops>,
  shown: number,
  open: number,
  rest: number,
) {
  "worklet";
  const { title, cross, talk, paused } = stops;
  const width = mix(mix(title.width, cross.width, shown), talk.width, open);
  const held = mix(talk.name, paused.name, Math.min(1, rest * 2));
  const name = mix(mix(title.name, cross.name, shown), held, open);
  return { width, name, ends: shown + open - shown * open };
}
