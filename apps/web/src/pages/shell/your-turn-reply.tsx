import { Trans, useLingui } from "@lingui/react/macro";
import type { ReplyRequest } from "@tangow/contracts";
import { ASK_ANSWER_MAX_LENGTH } from "@tangow/contracts";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  MessageBubble,
  OptionField,
  Spinner,
} from "@tangow/ui-web";
import { useId, useState } from "react";
import { failureText } from "../../lib/failure-text";
import type { ContextMenuPosition } from "../BotContextMenu";
import { useLongPress } from "./use-long-press";

type Action = "send" | "remove";

/**
 * A question from a conversation, on the bot's paper: unlike a decision card it holds up no run.
 * A suggestion only fills the field; the arrow sends. Its menu takes it off the list unanswered.
 */
export function ReplyCard({
  request,
  disabled,
  onSend,
  onRemove,
}: {
  request: ReplyRequest["request"];
  disabled: boolean;
  onSend: (text: string) => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const { t } = useLingui();
  const questionId = useId();
  const longPress = useLongPress();
  const [text, setText] = useState("");
  const [running, setRunning] = useState<Action | null>(null);
  const [failure, setFailure] = useState<{ action: Action; message: string } | null>(null);
  const [menu, setMenu] = useState<ContextMenuPosition | null>(null);
  const busy = disabled || running !== null;
  const reply = text.trim();

  async function run(action: Action) {
    if (busy || (action === "send" && !reply)) return;
    setRunning(action);
    setFailure(null);
    try {
      await (action === "send" ? onSend(reply) : onRemove());
    } catch (error) {
      const sentence = action === "send" ? t`Argh, your message didn't send` : t`Could not remove`;
      setFailure({ action, message: failureText(error, sentence) });
      setRunning(null);
    }
  }

  return (
    <>
      <MessageBubble
        data-testid="your-turn-reply"
        className="flex w-full max-w-none flex-col gap-2"
        onKeyDown={(event) => {
          if (busy || !(event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")))
            return;
          event.preventDefault();
          const { left, bottom } =
            event.target instanceof HTMLElement
              ? event.target.getBoundingClientRect()
              : event.currentTarget.getBoundingClientRect();
          setMenu({ x: left, y: bottom });
        }}
        {...longPress((_target, point) => {
          if (busy) return false;
          setMenu(point);
          return true;
        })}
      >
        <div className="flex flex-col gap-1 break-words whitespace-pre-wrap">
          {request.context ? (
            <p dir="auto" className="text-meta text-muted-foreground">
              {request.context}
            </p>
          ) : null}
          <p id={questionId} dir="auto" className="text-body">
            {request.question}
          </p>
        </div>
        {request.options ? (
          <div className="flex flex-wrap gap-2">
            {request.options.map((option, index) => (
              <Button
                key={`${index}:${option}`}
                variant="quickReply"
                size="quickReply"
                disabled={busy}
                // A long suggestion wraps instead of leaving the card.
                className="h-auto min-h-quick-reply max-w-full shrink py-1.25 text-start leading-5 whitespace-normal"
                onClick={() => setText(option)}
              >
                <span dir="auto" className="min-w-0 break-words">
                  {option}
                </span>
              </Button>
            ))}
          </div>
        ) : null}
        <div className="relative">
          <OptionField
            sendLabel={t`Send`}
            canSend={reply !== "" && !busy}
            onSend={() => void run("send")}
            aria-label={t`Reply`}
            aria-describedby={questionId}
            placeholder={t`Reply`}
            maxLength={ASK_ANSWER_MAX_LENGTH}
            readOnly={busy}
            value={text}
            onChange={(event) => setText(event.target.value)}
            // The field keeps the browser's own menu, and a touch hold there selects text.
            onContextMenu={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
          />
          {running === "send" ? (
            <span className="absolute inset-y-0 end-2 my-auto flex size-hover-icon items-center justify-center rounded-full bg-primary text-primary-foreground">
              <Spinner aria-label={t`Sending…`} />
            </span>
          ) : null}
        </div>
        {failure ? (
          <div className="flex items-center justify-between gap-3 text-meta">
            <p role="alert" className="min-w-0 break-words text-destructive">
              {failure.message}
            </p>
            <button
              type="button"
              onClick={() => void run(failure.action)}
              className="shrink-0 font-medium duration-(--duration-hover) ease-quiet hover:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Trans>Retry</Trans>
            </button>
          </div>
        ) : null}
      </MessageBubble>
      {menu ? (
        <DropdownMenu open onOpenChange={(open) => (open ? undefined : setMenu(null))}>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                tabIndex={-1}
                aria-hidden
                className="fixed size-0 p-0 opacity-0"
                style={{ left: menu.x, top: menu.y }}
              />
            }
          />
          <DropdownMenuContent
            aria-label={request.question}
            align="start"
            sideOffset={0}
            className="w-auto"
          >
            <DropdownMenuItem onClick={() => void run("remove")}>
              <Trans>Remove</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </>
  );
}
