import type { Bot, Me } from "@tangow/contracts";
import type { ReactNode, RefObject } from "react";
import { Component, useLayoutEffect, useRef } from "react";
import { selectedSpaceId } from "../../lib/rpc";

/** The end of a thread as it was on screen: a copy of its elements, which hold no handler and read nothing. */
type Preview = { botId: string; thread: string; scroller: HTMLElement; frameClass: string };

/**
 * Names `bot`'s thread when it is certainly the signed-in person's own, in the space both the screen
 * and the requests are in. Null on any doubt, and for a bot someone else shared.
 */
export function ownThread(
  bot: Bot | undefined,
  me: Me | null | undefined,
  userId: string | undefined,
): string | null {
  if (!bot?.threadId || bot.isOwner !== true || !me || me.userId !== userId) return null;
  if (bot.spaceId !== me.spaceId || (selectedSpaceId() ?? me.spaceId) !== me.spaceId) return null;
  return [me.userId, me.spaceId, bot.id, bot.threadId].join("/");
}

/** Copies the rows the end of the thread shows, or nothing when what is on screen is about to be cut. */
function copyEnd(scroller: HTMLElement | null) {
  const height = scroller?.clientHeight;
  let last = scroller?.lastElementChild;
  // The voice may have moved on by the time the copy shows.
  while (last?.hasAttribute("data-voice-state")) last = last.previousElementSibling;
  if (!scroller || !height || !last) return null;
  if (!scroller.querySelector("[data-message-id]") || scroller.querySelector("[data-rewound]"))
    return null;
  const copy = scroller.cloneNode(false) as HTMLElement;
  const end = last.getBoundingClientRect().bottom;
  for (let child: Element | null = last; child; child = child.previousElementSibling) {
    copy.prepend(child.cloneNode(true));
    if (end - child.getBoundingClientRect().top < height) continue;
    // Earlier rows are left out: in a taller window the copy still rests on the end.
    (copy.firstElementChild as HTMLElement).style.marginTop = "auto";
    break;
  }
  // A copied frame would load and run its page: an empty box keeps its place.
  for (const frame of copy.querySelectorAll("iframe")) {
    const box = document.createElement("div");
    box.className = frame.className;
    box.style.cssText = frame.style.cssText;
    frame.replaceWith(box);
  }
  return { scroller: copy, frameClass: scroller.parentElement?.className ?? "" };
}

function PreviewRows({ preview }: { preview: Preview }) {
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const { scroller } = preview;
    frame.current?.replaceChildren(scroller);
    scroller.scrollTop = scroller.scrollHeight;
  }, [preview]);
  // Its rows are not arriving: a copied entrance must not play again.
  return <div ref={frame} inert className={`${preview.frameClass} **:animate-none!`} />;
}

type Props = {
  /** The open thread and its bot, when it may be kept (`ownThread`). */
  thread: string | null;
  botId: string | undefined;
  /** The server has answered for the open thread: `children` shows it. */
  confirmed: boolean;
  /** The route names this thread and no message in it. */
  openedPlainly: boolean;
  /** Whether a thread kept earlier is still this person's, here. */
  stillOwn: (botId: string, thread: string) => boolean;
  /** Whether the transcript runs to the thread's own end, not to that of a page around a message. */
  showsEnd: () => boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
};
/** `kept` is the one private thread left last; `shown` stands in for the open one until it is read. */
type State = { thread: string | null; shown: Preview | null; kept: Preview | null };

/**
 * Shows the end of the private thread left last as soon as it opens again, until the server answers
 * for it. The copy never reaches the thread's state, so every command waits for that answer as on a
 * thread opened for the first time. A class, because only it sees the rows just before they unmount.
 */
export class RecentThread extends Component<Props, State> {
  override state: State = { thread: null, shown: null, kept: null };
  /** The open thread's history was cut, which its rows may not show yet: leaving keeps nothing. */
  private cut = false;

  static getDerivedStateFromProps(props: Props, state: State): State {
    let [shown, kept] = [state.shown, state.kept].map((preview) =>
      preview && props.stillOwn(preview.botId, preview.thread) ? preview : null,
    ) as [Preview | null, Preview | null];
    if (props.thread !== state.thread) {
      // Left before the server answered, a preview is still the thread left last.
      const previews = [shown, kept].filter((preview) => preview !== null);
      shown = previews.find((preview) => preview.thread === props.thread) ?? null;
      kept = previews.find((preview) => preview !== shown) ?? null;
    }
    if (props.confirmed || !props.openedPlainly) shown = null;
    return { thread: props.thread, shown, kept };
  }

  override getSnapshotBeforeUpdate(previous: Props): Preview | null {
    const { thread, botId, confirmed } = previous;
    if (thread === this.props.thread || !thread || !botId || !confirmed) return null;
    if (this.cut || !previous.showsEnd()) return null;
    const copy = copyEnd(previous.scrollRef.current);
    return copy && { botId, thread, ...copy };
  }

  override componentDidUpdate(previous: Props, _state: State, left: Preview | null) {
    if (previous.thread !== this.props.thread) this.cut = false;
    if (left) this.setState({ kept: left });
  }

  /** Drops what is held of a bot's thread: it was cleared, deleted or refused. */
  forget(botId: string) {
    if (this.props.botId === botId) this.cut = true;
    const without = (preview: Preview | null) => (preview?.botId === botId ? null : preview);
    this.setState(({ shown, kept }) => ({ shown: without(shown), kept: without(kept) }));
  }

  override render() {
    const { shown } = this.state;
    return shown ? <PreviewRows key={shown.thread} preview={shown} /> : this.props.children;
  }
}
