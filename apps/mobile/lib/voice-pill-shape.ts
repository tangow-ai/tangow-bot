import { sizes } from "@tangow/ui-tokens";
import { nativeTextStyle } from "./typography";

export const AVATAR = 34;
export const NAME_GAP = 10;
export const GAP = 12;
export const START = 5;
export const END = 6;
/** From the header's row to the one below it, where the pill is once its conversation has left. */
export const DETACHED_DROP = 68;
/** A header button, its margin and 8 pt of air, on each side of the pill. */
export const HEADER_SIDE = 69;
/** A bar and the gap after it, in points. Whole ones, so that the five stay alike on any screen. */
export const BAR = { full: 3, tight: 2 };
/** The five bars, the microphone and the gap between them. */
const talkWith = (bar: number) => 9 * bar + GAP + sizes.quickReply;
/** The widest the header's own title gets. */
export const TITLE = 240;
/** The bot's name, in the header and in the pill alike. */
const NAME_SIZE = 17;
export const HEADER_NAME = nativeTextStyle("title", { size: NAME_SIZE, weight: 600 });
/** What the name comes down to in the pill, one size at a time, before it is cut. */
const NAME_SCALES = [NAME_SIZE, 16, 15].map((size) => size / NAME_SIZE);
const SMALLEST = 15 / NAME_SIZE;
export const NAME_FONT_SCALE = 1.2;
/** Over how much of its end a name that is cut fades. */
export const NAME_FADE = 8;
const HEAD = AVATAR + NAME_GAP;
/** What the cross adds to the title: itself and the air at both ends. */
const CROSS = START + GAP + sizes.quickReply + END;
/** Under this much of it, about five letters, a name names nobody. */
const LEAST_NAME = 48;

/** One state of the pill at rest: its width, how much of the bot's name it shows, and its size. */
type Stop = { width: number; name: number; scale: number };
export const mix = (from: number, to: number, share: number) => {
  "worklet";
  return from + (to - from) * share;
};

/**
 * The pill's states, from what it holds: the name takes all the room that each of them leaves.
 * Where it does not fit, the bars tighten, then the name gets smaller, and only then is it cut.
 */
export function pillStops(name: number, resume: number, widest: number, fontScale: number) {
  const nameIn = (room: number) => {
    const scale = NAME_SCALES.find((each) => name * each <= room) ?? SMALLEST;
    return { name: Math.max(0, Math.min(name * scale, room)), scale };
  };
  const title: Stop = { name: Math.min(name, TITLE - HEAD), width: 0, scale: 1 };
  title.width = HEAD + title.name;
  const shownIn = nameIn(widest - HEAD - CROSS);
  const cross: Stop = { ...shownIn, width: HEAD + shownIn.name + CROSS };

  const shared = widest - HEAD - CROSS - GAP;
  const bar = name <= shared - talkWith(BAR.full) ? BAR.full : BAR.tight;
  const talked = nameIn(shared - talkWith(bar));
  // A short name leaves the bars as much room as "Resume" takes, so that a pause moves nothing.
  const room = Math.max(talkWith(bar), Math.min(resume, shared - talked.name));
  const talk: Stop = { ...talked, width: HEAD + talked.name + CROSS + GAP + room };

  const left = talk.width - HEAD - CROSS - GAP - resume;
  const rested = nameIn(left);
  const named = left >= Math.min(name * SMALLEST, LEAST_NAME * fontScale);
  const paused: Stop = { ...(named ? rested : { ...talked, name: 0 }), width: talk.width };
  return {
    title,
    cross,
    talk,
    paused,
    bar,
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
  const size = mix(talk.scale, paused.scale, Math.min(1, rest * 2));
  const scale = mix(mix(title.scale, cross.scale, shown), size, open);
  return { width, name, scale, ends: shown + open - shown * open };
}
