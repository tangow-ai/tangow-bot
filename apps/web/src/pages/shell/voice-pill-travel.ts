import { motion, springEasing } from "@tangow/ui-tokens";
import { Component } from "react";
import { canSpring } from "../../lib/spring-motion";

type Seen = { pill: Element; box: DOMRect };

const shownPill = () => document.querySelector(".rk-voice-pill");

/**
 * Carries the voice's pill from where it is drawn, even mid-flight, to its next place. A class, since
 * only `getSnapshotBeforeUpdate` reads the page before the change. Rendered after the
 * pills, whose effects mark the document with the room they take.
 */
export class VoicePillTravel extends Component<{ place: string | null }> {
  private flight: Animation | undefined;

  override getSnapshotBeforeUpdate(previous: { place: string | null }): Seen | null {
    const pill = previous.place === this.props.place ? null : shownPill();
    return pill && { pill, box: pill.getBoundingClientRect() };
  }

  override componentDidUpdate(_props: unknown, _state: unknown, from: Seen | null) {
    if (!from) return;
    this.flight?.cancel();
    const pill = shownPill();
    if (!pill || !canSpring()) return;
    const to = pill.getBoundingClientRect();
    // From one pill to the other, the face leads; a pill that stays is centred in both places.
    const anchor = pill === from.pill ? 0.5 : 0;
    const x = from.box.x - to.x + anchor * (from.box.width - to.width);
    const y = from.box.y - to.y;
    if (Math.hypot(x, y) < 1) return;
    this.flight = pill.animate(
      [{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }],
      { duration: motion.flight, easing: springEasing },
    );
    for (const arrival of pill.getAnimations({ subtree: true })) {
      if (arrival instanceof CSSAnimation && arrival.animationName === "rk-arrive")
        arrival.finish();
    }
  }

  override render() {
    return null;
  }
}
