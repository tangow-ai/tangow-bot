import { useLingui } from "@lingui/react/macro";
import type { HomeWidgetLibrary } from "@tangow/contracts";
import { homeWidgetIdeas } from "@tangow/core/home-widget";
import { SuggestionCard } from "@tangow/ui-web";
import { useMemo } from "react";
import { normalizeUiLocale } from "../../lib/ui-locale";
import type { HomeWidgets } from "./home-widgets";
import { HomeWidgetPreview } from "./widget-block";

export default function WidgetIdeas({
  primary,
  className,
  openChat,
}: {
  primary: NonNullable<HomeWidgetLibrary["primaryBot"]>;
  className: string;
  openChat: HomeWidgets["openChat"];
}) {
  const { i18n } = useLingui();
  const { intro, action, cards } = useMemo(
    () => homeWidgetIdeas(normalizeUiLocale(i18n.locale), primary.name),
    [i18n.locale, primary.name],
  );
  return (
    <>
      <p className="pt-1.5 pb-2 text-working text-muted-foreground">{intro}</p>
      <ul className={className}>
        {cards.map(({ id, html, quote, request }) => (
          <SuggestionCard
            key={id}
            preview={<HomeWidgetPreview title={request} html={html} />}
            quote={quote.replace(" :", "\u00a0:")}
            action={action}
            onTry={() => openChat({ target: primary, editWidget: request })}
          />
        ))}
      </ul>
    </>
  );
}
