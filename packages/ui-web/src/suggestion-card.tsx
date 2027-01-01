import { suggestionCard as card } from "@tangow/ui-tokens";
import type { ReactNode } from "react";
import { Button } from "./components/ui/button";

export function SuggestionCard({
  preview,
  quote,
  action,
  onTry,
}: {
  preview: ReactNode;
  quote: string;
  action: string;
  onTry: () => void;
}) {
  return (
    <li
      className="flex max-w-full shrink-0 snap-start flex-col"
      style={{
        width: card.width,
        padding: card.padding,
        gap: card.gap,
        borderRadius: card.radius,
        borderWidth: card.borderWidth,
        borderStyle: card.borderStyle,
        borderColor: `color-mix(in srgb, currentColor ${card.borderOpacity * 100}%, transparent)`,
      }}
    >
      <div
        aria-hidden
        className="grayscale opacity-(--suggestion-light) dark:opacity-(--suggestion-dark)"
        style={
          {
            "--suggestion-light": card.previewOpacity.light,
            "--suggestion-dark": card.previewOpacity.dark,
          } as React.CSSProperties
        }
      >
        {preview}
      </div>
      <p className="grow text-body font-medium" style={{ paddingInline: card.textInset }}>
        {quote}
      </p>
      <Button variant="capsule" size="stack" onClick={onTry}>
        {action}
      </Button>
    </li>
  );
}
