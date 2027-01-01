import { motion, springEasing } from "@tangow/ui-tokens";
import { Component, createRef } from "react";
import { canSpring } from "../../lib/spring-motion";

/** Null without a voice, "hidden" while it is on and no pill shows. */
type PillPlace = null | "hidden" | "header" | "dialog" | `page ${string}`;
type Props = { place: PillPlace };
type Seen = { pill: HTMLElement; box: DOMRect; copy: HTMLElement | null };

const shownPill = () => document.querySelector<HTMLElement>(".rk-voice-pill:not([inert])");
const [FACE, CENTRE] = [0, 0.5];
const DENSE_FILL = "var(--material-list-fill)";
const AT_REST_EDGE = "var(--material-control-edge)";

/**
 * Carries the voice's pill from where it is drawn, even mid-flight, to its next place, and closes it
 * on the bot's face when the voice ends. A class, since only `getSnapshotBeforeUpdate` reads the
 * page before the change.
 */
export class VoicePillTravel extends Component<Props> {
  private flight: Animation | undefined;
  private closing: HTMLElement | undefined;
  private layer = createRef<HTMLDivElement>();

  override getSnapshotBeforeUpdate({ place }: Props): Seen | null {
    const pill = place === this.props.place || place === "hidden" ? null : shownPill();
    if (!pill) return null;
    const copy = this.props.place === null ? (pill.cloneNode(true) as HTMLElement) : null;
    return { pill, box: pill.getBoundingClientRect(), copy };
  }

  override componentDidUpdate({ place }: Props, _state: unknown, from: Seen | null) {
    if (place !== this.props.place) this.closing?.remove();
    if (!from) return;
    this.flight?.cancel();
    if (!canSpring()) return;
    if (from.copy) {
      const becameTitle = from.pill.isConnected;
      const host = becameTitle ? from.pill.parentElement : this.layer.current;
      const title = becameTitle ? from.pill.firstElementChild : null;
      if (host) close(from.copy, from.box, host, title?.getBoundingClientRect());
      this.closing = from.copy;
      return;
    }
    const pill = shownPill();
    if (!pill) return;
    const to = pill.getBoundingClientRect();
    const anchor = pill === from.pill ? CENTRE : FACE;
    const x = from.box.x - to.x + anchor * (from.box.width - to.width);
    const y = from.box.y - to.y;
    if (Math.hypot(x, y) < 1) return;
    this.flight = pill.animate(
      [{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }],
      { duration: motion.flight, easing: springEasing },
    );
    settleArrivals(pill);
    unclipPane(pill);
    if (place !== "dialog" && this.props.place !== "dialog") hideWhatItCrosses(pill);
  }

  override render() {
    return <div ref={this.layer} className="pointer-events-none fixed inset-0 z-60" />;
  }
}

function settleArrivals(pill: HTMLElement) {
  for (const arrival of pill.getAnimations({ subtree: true })) {
    if (arrival instanceof CSSAnimation && arrival.animationName === "rk-arrive") arrival.finish();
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

/** The pill's words and controls fade, its edges close on the face, then the face leaves. */
function close(copy: HTMLElement, box: DOMRect, host: HTMLElement, title?: DOMRect) {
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
    backgroundColor: title ? "" : DENSE_FILL,
  });
  host.append(copy);
  settleArrivals(copy);
  const origin = copy.getBoundingClientRect();
  copy.style.left = `${box.x - origin.x}px`;
  copy.style.top = `${box.y - origin.y}px`;

  const [trigger, ...controls] = copy.children;
  const [face, ...words] = trigger?.children ?? [];
  if (!face) return copy.remove();
  const gone = { duration: motion.stepOut, easing: motion.ease, fill: "forwards" } as const;
  copy.animate({ boxShadow: AT_REST_EDGE }, gone);
  for (const part of [...words, ...controls]) {
    const { left, right } = part.getBoundingClientRect();
    const underTitle = title && left < title.right && right > title.left;
    part.animate({ opacity: 0 }, underTitle ? { ...gone, duration: 0 } : gone);
  }

  const disc = face.getBoundingClientRect();
  const edge = disc.y - box.y - 1;
  const [left, right] = [disc.x - box.x - edge, box.right - disc.right - edge];
  const round = `round ${box.height / 2 + 1}px`;
  copy.animate(
    { clipPath: [`inset(-1px ${round})`, `inset(-1px ${right}px -1px ${left}px ${round})`] },
    { delay: motion.stepOut, duration: motion.flight, easing: springEasing, fill: "forwards" },
  );
  copy.style.transformOrigin = `${disc.x - box.x + disc.width / 2}px 50%`;
  copy.animate(title ? { opacity: 0 } : { opacity: 0, transform: "scale(0.6)" }, {
    delay: motion.stepOut + motion.flight - motion.arrive,
    duration: motion.arrive,
    easing: motion.ease,
    fill: "forwards",
  }).onfinish = () => copy.remove();
}
