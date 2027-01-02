import { motion, springEasing } from "@tangow/ui-tokens";
import { Component, createRef } from "react";
import { canSpring } from "../../lib/spring-motion";

/** Null without a voice, "hidden" while it is on and no pill shows. */
type PillPlace = null | "hidden" | "header" | "dialog" | `page ${string}`;
type Props = { place: PillPlace };
type Seen = {
  pill: HTMLElement;
  box: DOMRect;
  copy: HTMLElement | null;
  /** How far the pill's opening had got, null once it is open. */
  opening: CSSNumberish | null;
};

export const shownPill = () => document.querySelector<HTMLElement>(".rk-voice-pill:not([inert])");
const [FACE, CENTRE] = [0, 0.5];
const OPENING = "rk-room-in";
const ENTRANCES = ["rk-arrive", "rk-ring-in", OPENING];
const DENSE_FILL = "var(--material-list-fill)";
const AT_REST_EDGE = "var(--material-control-edge)";
const FACE_LEAVES = motion.stepOut + motion.flight - motion.arrive;

const isDetached = (place: PillPlace) => place === "dialog" || Boolean(place?.startsWith("page"));
/** On the document, so that dialogs, drawn outside the shell, make room too. */
function keepRoom(kept: boolean) {
  document.documentElement.toggleAttribute("data-voice-detached", kept);
}

/**
 * Carries the voice's pill from where it is drawn, even mid-flight, to its next place, closes it on
 * the bot's face when the voice ends, and keeps the page's room for it until that face leaves.
 * A class, since only `getSnapshotBeforeUpdate` reads the page before the change.
 */
export class VoicePillTravel extends Component<Props> {
  private flight: Animation | undefined;
  private stopClosing: (() => void) | undefined;
  private layer = createRef<HTMLDivElement>();

  override componentDidMount() {
    keepRoom(isDetached(this.props.place));
  }

  override componentWillUnmount() {
    this.stopClosing?.();
    keepRoom(false);
  }

  override getSnapshotBeforeUpdate({ place }: Props): Seen | null {
    const pill = place === this.props.place || place === "hidden" ? null : shownPill();
    if (!pill) return null;
    const copy = this.props.place === null ? (pill.cloneNode(true) as HTMLElement) : null;
    const box = pill.getBoundingClientRect();
    return {
      pill,
      box: copy && pill.dataset.card ? foldCard(copy, pill, box) : box,
      copy,
      opening: openingOf(pill)?.currentTime ?? null,
    };
  }

  override componentDidUpdate({ place }: Props, _state: unknown, from: Seen | null) {
    if (place === this.props.place) return;
    this.stopClosing?.();
    this.stopClosing = undefined;
    const layer = this.layer.current;
    if (from?.copy && layer && canSpring()) {
      this.flight?.cancel();
      const title = from.pill.isConnected ? from.pill : null;
      this.stopClosing = close(from.copy, from, layer, title);
      return;
    }
    keepRoom(isDetached(this.props.place));
    const pill = shownPill();
    if (place !== null && pill && pill !== from?.pill) {
      settleArrivals(pill, from?.opening ?? null);
    }
    if (!from) return;
    this.flight?.cancel();
    if (!pill || !canSpring()) return;
    const to = pill.getBoundingClientRect();
    const anchor = pill === from.pill ? CENTRE : FACE;
    const x = from.box.x - to.x + anchor * (from.box.width - to.width);
    const y = from.box.y - to.y;
    if (Math.hypot(x, y) < 1) return;
    this.flight = pill.animate(
      [{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }],
      { duration: motion.flight, easing: springEasing },
    );
    unclipPane(pill);
    if (place !== "dialog" && this.props.place !== "dialog") hideWhatItCrosses(pill);
  }

  override render() {
    return <div ref={this.layer} className="pointer-events-none fixed inset-0 z-60" />;
  }
}

/** A card whose voice ends closes as the pill around its first line, which stays where it is. */
function foldCard(copy: HTMLElement, card: HTMLElement, box: DOMRect) {
  delete copy.dataset.card;
  copy.querySelector("[data-voice-text]")?.remove();
  const face = card.querySelector("[data-voice-line] > button")!.getBoundingClientRect();
  const inset = face.x - box.x - 2;
  return new DOMRect(box.x + inset, face.y - 2, box.width - 2 * inset, face.height + 4);
}

function arrivals(pill: HTMLElement) {
  return pill
    .getAnimations({ subtree: true })
    .filter((animation) => animation instanceof CSSAnimation)
    .filter(({ animationName }) => ENTRANCES.includes(animationName));
}

const openingOf = (pill: HTMLElement) =>
  arrivals(pill).find(({ animationName }) => animationName === OPENING);

/** Where the pill stands once open, read while it still opens, without moving it on screen. */
export function openPillBox(pill: HTMLElement) {
  const opening = openingOf(pill);
  const at = opening?.currentTime ?? null;
  if (opening) opening.currentTime = opening.effect!.getComputedTiming().endTime!;
  const box = pill.getBoundingClientRect();
  if (opening) opening.currentTime = at;
  return box;
}

/** A pill drawn anew plays its entrances again: an opening goes on from where it was, the rest end. */
function settleArrivals(pill: HTMLElement, opening: Seen["opening"]) {
  for (const arrival of arrivals(pill)) {
    if (opening !== null && arrival.animationName === OPENING) arrival.currentTime = opening;
    else arrival.finish();
  }
}

function unclipPane(pill: HTMLElement) {
  const overflow = { overflow: "visible" };
  pill.closest(".rk-voice-beside")?.animate([overflow, overflow], motion.flight);
}

function hideWhatItCrosses(pill: HTMLElement) {
  const duration = motion.flight + motion.arrive;
  const dense = { backgroundColor: DENSE_FILL };
  pill.animate([dense, { ...dense, offset: motion.flight / duration, easing: motion.ease }, {}], {
    duration,
  });
}

/** In the header the copy closes behind the title. Returns what stops it. */
function close(
  copy: HTMLElement,
  { box, opening }: Seen,
  layer: HTMLElement,
  title: HTMLElement | null,
) {
  copy.inert = true;
  for (const element of [copy, ...copy.querySelectorAll("[data-testid]")]) {
    element.removeAttribute("data-testid");
  }
  copy.dataset.voiceClosing = "";
  Object.assign(copy.style, {
    position: "absolute",
    zIndex: "-1",
    margin: "0",
    left: "0",
    top: "0",
    width: `${box.width}px`,
    maxWidth: "none",
    transition: "none",
  });
  (title ?? layer).append(copy);
  settleArrivals(copy, opening);
  for (const arrival of arrivals(copy)) arrival.pause();
  const origin = copy.getBoundingClientRect();
  copy.style.left = `${box.x - origin.x}px`;
  copy.style.top = `${box.y - origin.y}px`;
  const shield = blockPresses(box, layer);

  const gone = { duration: motion.stepOut, easing: motion.ease, fill: "forwards" } as const;
  const swapped = { ...gone, delay: motion.stepOut, duration: 0 };
  const [trigger, ...controls] = (copy.querySelector("[data-voice-line]") ?? copy).children;
  const [face = copy, ...words] = trigger?.children ?? [];
  for (const control of controls) control.animate({ opacity: 0 }, gone);
  for (const word of words) word.animate({ opacity: 0 }, title ? swapped : gone);
  const [, ...titleWords] = title?.firstElementChild?.children ?? [];
  for (const word of titleWords) word.animate({ opacity: [0, 0] }, motion.stepOut);
  copy.animate({ backgroundColor: DENSE_FILL }, gone);

  const disc = face.getBoundingClientRect();
  const edge = disc.y - box.y - 1;
  const [left, right] = [disc.x - box.x - edge, box.right - disc.right - edge];
  const shut = {
    delay: motion.stepOut,
    duration: motion.flight,
    easing: springEasing,
    fill: "forwards",
  } as const;
  const round = `round ${box.height / 2 + 1}px`;
  copy.animate(
    { clipPath: [`inset(-1px ${round})`, `inset(-1px ${right}px -1px ${left}px ${round})`] },
    shut,
  );
  drawEnds(copy, box.height / 2, left, right, shut);

  copy.style.transformOrigin = `${disc.x - box.x + disc.width / 2}px 50%`;
  copy.animate(title ? { opacity: 0 } : { opacity: 0, transform: "scale(0.6)" }, {
    delay: FACE_LEAVES,
    duration: motion.arrive,
    easing: motion.ease,
    fill: "forwards",
  }).onfinish = () => {
    copy.remove();
    shield.remove();
  };
  const room = copy.animate([], FACE_LEAVES);
  room.onfinish = () => keepRoom(false);
  return () => {
    room.cancel();
    copy.remove();
    shield.remove();
  };
}

/** A clip cuts the pill's hairline, so each round end draws its own and follows the clip. */
function drawEnds(
  copy: HTMLElement,
  cap: number,
  left: number,
  right: number,
  shut: KeyframeAnimationOptions,
) {
  const { boxShadow } = getComputedStyle(copy);
  copy.style.boxShadow = "none";
  const ends = [
    [left, `inset(-5rem calc(100% - ${cap}px) -5rem -5rem)`, ""],
    [
      -right,
      `inset(-5rem -5rem -5rem ${cap}px)`,
      `inset(-5rem -5rem -5rem ${cap + left + right}px)`,
    ],
  ] as const;
  for (const [shift, clip, shutClip] of ends) {
    const end = document.createElement("span");
    end.className = "absolute inset-0 rounded-full";
    end.style.boxShadow = boxShadow;
    copy.append(end);
    end.animate({ boxShadow: AT_REST_EDGE }, { ...shut, delay: 0, duration: motion.stepOut });
    end.animate(
      { transform: ["none", `translateX(${shift}px)`], clipPath: [clip, shutClip || clip] },
      { ...shut, fill: "both" },
    );
  }
}

function blockPresses(box: DOMRect, layer: HTMLElement) {
  const element = document.createElement("div");
  element.className = "app-no-drag pointer-events-auto absolute";
  Object.assign(element.style, {
    left: `${box.x}px`,
    top: `${box.y}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  });
  layer.append(element);
  return element;
}
