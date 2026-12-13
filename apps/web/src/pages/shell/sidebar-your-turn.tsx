import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Inbox } from "lucide-react";

export type SidebarYourTurnProps = {
  yourTurnCount: number;
  yourTurnOpen: boolean;
  toggleYourTurn: () => void;
};

/** The way into Your turn, while anything waits on the person or it is open. */
export function SidebarYourTurn({
  yourTurnCount,
  yourTurnOpen,
  toggleYourTurn,
}: SidebarYourTurnProps) {
  const { t } = useLingui();
  if (yourTurnCount === 0 && !yourTurnOpen) return null;
  return (
    <button
      type="button"
      data-testid="your-turn-row"
      aria-current={yourTurnOpen ? "page" : undefined}
      aria-label={t`Your turn, ${plural(yourTurnCount, { one: "# waiting", other: "# waiting" })}`}
      onClick={toggleYourTurn}
      className={`mb-3 flex w-full items-center gap-2.75 rounded-row px-2.5 py-2.25 text-start hover:bg-sidebar-accent ${
        yourTurnOpen ? "bg-sidebar-accent" : ""
      }`}
    >
      <span
        className="flex size-7 flex-none items-center justify-center text-foreground"
        aria-hidden="true"
      >
        <Inbox size={18} strokeWidth={1.8} />
      </span>
      <span className="min-w-0 flex-1 truncate text-row-name font-medium text-foreground">
        <Trans>Your turn</Trans>
      </span>
      {yourTurnCount > 0 ? (
        <span aria-hidden="true" className="text-row-name font-medium text-foreground tabular-nums">
          {yourTurnCount}
        </span>
      ) : null}
    </button>
  );
}
