import { useLingui } from "@lingui/react/macro";
import type { AvatarCharacterId, Bot } from "@tangow/contracts";
import { AVATAR_CHARACTERS } from "@tangow/contracts";
import { BotAvatar } from "@tangow/ui-web";
import { Check, Pencil } from "lucide-react";
import type { KeyboardEvent } from "react";
import { useId, useRef, useState } from "react";

/** The catalogue grouped by shape, so the family reads in rhythm: balls, capsules, blocks. */
const PICKER_CHARACTERS = (["ball", "capsule", "block"] as const).flatMap((shape) =>
  AVATAR_CHARACTERS.filter((entry) => entry.shape === shape),
);

/** The avatar unfolds the catalogue of clay characters under it; one tap chooses. */
export function CharacterPicker({
  status,
  character,
  disabled,
  onCharacter,
}: {
  status?: Bot["status"];
  character: AvatarCharacterId;
  disabled: boolean;
  onCharacter: (character: AvatarCharacterId) => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [swaps, setSwaps] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !open) return;
    // Only the grid closes; the panel around it stays open.
    event.preventDefault();
    setOpen(false);
    triggerRef.current?.focus();
  };
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid="bot-appearance-trigger"
        aria-label={t`Appearance`}
        aria-expanded={open}
        aria-controls={panelId}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={closeOnEscape}
        className="group relative rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span key={swaps} className={swaps > 0 ? "block animate-swap" : "block"}>
          <BotAvatar character={character} size={80} status={status} live />
        </span>
        {disabled ? null : (
          <span
            aria-hidden
            className="absolute end-0 bottom-0 grid size-6 place-items-center rounded-full bg-surface text-muted-foreground opacity-0 shadow-row duration-(--duration-hover) ease-quiet group-hover:opacity-100 group-focus-visible:opacity-100"
          >
            <Pencil className="size-3" strokeWidth={2} />
          </span>
        )}
      </button>
      {open && !disabled ? (
        <fieldset
          id={panelId}
          data-testid="bot-appearance-picker"
          aria-label={t`Appearance`}
          onKeyDown={closeOnEscape}
          className="mt-3 grid animate-arrive grid-cols-4 justify-items-center gap-y-3.5 self-stretch -mx-1 rounded-card bg-group p-4 shadow-group"
        >
          {PICKER_CHARACTERS.map(({ id, name }) => (
            <button
              key={id}
              type="button"
              aria-pressed={character === id}
              aria-label={name}
              onClick={() => {
                if (id === character) return;
                setSwaps((value) => value + 1);
                onCharacter(id);
              }}
              className="relative rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <BotAvatar character={id} size={64} />
              {character === id ? (
                <span
                  aria-hidden
                  className="absolute end-0 bottom-0 grid size-5 place-items-center rounded-full bg-foreground text-background shadow-row ring-2 ring-group"
                >
                  <Check className="size-3" strokeWidth={3} />
                </span>
              ) : null}
            </button>
          ))}
        </fieldset>
      ) : null}
    </>
  );
}
