import type { HomeWidgetLibrary, HomeWidgetList } from "@tangow/contracts";
import { t as translate } from "./i18n";
import { createSharedRead } from "./shared-read";

export type HomeCard = HomeWidgetLibrary["widgets"][number];
type Drawing = HomeCard["versions"][number];
export const homeWidgetLibrary = createSharedRead<HomeWidgetLibrary | null>();
export const homeWidgets = createSharedRead<HomeWidgetList>();
const checked = new Set<string>();

export function resetHomeWidgets() {
  checked.clear();
  homeWidgets.reset();
  homeWidgetLibrary.reset();
}

function findWidget(list: HomeWidgetList, id: string) {
  return list.default?.id === id
    ? { ...list.default, title: null }
    : list.widgets.find((widget) => widget.id === id);
}

/** A new card can arrive before the list includes it. Other people's cards never will. */
export async function readHomeWidgets(load: () => Promise<HomeWidgetList>, id?: string) {
  const refresh = () => homeWidgets.refresh(load, { force: true });
  if (id === undefined) {
    // Only once a card has asked for the list.
    if (homeWidgets.state().kind !== "loading") await refresh();
    return;
  }
  if (homeWidgets.state().kind !== "ready") await refresh();
  const state = homeWidgets.state();
  if (state.kind !== "ready" || findWidget(state.value, id) || checked.has(id)) return;
  checked.add(id);
  await refresh();
}

export type WidgetInstructions = { title: string; steps: string[]; note?: string };

export function homeWidgetLine(
  list: HomeWidgetList | null,
  id: string,
  t: typeof translate,
): "shown" | WidgetInstructions | null {
  if (!list) return null;
  const widget = findWidget(list, id);
  if (!widget) return null;
  if (widget.shown) return "shown";
  if (widget.title === null) {
    return {
      title: t("Show on Home Screen"),
      steps: [
        t("Touch and hold an empty area."),
        t("Tap Edit, then Add Widget."),
        t("Choose Tangow."),
      ],
    };
  }
  const title = t("Show {title}", { title: widget.title });
  const choose = t("Choose {title}.", { title: widget.title });
  if (list.default?.shown || list.widgets.some((other) => other.shown)) {
    return {
      title,
      steps: [t("Touch and hold the Tangow widget."), t("Tap Edit Widget."), choose],
      note:
        list.default?.shown && list.primaryBotName
          ? t("To also keep the content chosen by {bot}, add a second Tangow widget first.", {
              bot: list.primaryBotName,
            })
          : undefined,
    };
  }
  return {
    title,
    steps: [
      t("Touch and hold an empty area."),
      t("Tap Edit, then Add Widget, and choose Tangow."),
      t("Touch and hold this widget, then tap Edit Widget."),
      choose,
    ],
  };
}

export function homeCardTitle(card: HomeCard) {
  return card.isDefault
    ? translate("Chosen by {bot}", { bot: card.botName ?? translate("Bot") })
    : (card.title ?? translate("iOS widgets"));
}

export function widgetConversation(card: HomeCard, drawing: Drawing | undefined, edit: boolean) {
  if (drawing && (!edit || drawing.editable)) {
    return {
      target: drawing,
      messageId: drawing.messageId,
      editWidget: edit ? drawing.artifactId : undefined,
    };
  }
  return (
    card.open && {
      target: card.open,
      messageId: undefined,
      editWidget: edit
        ? translate("In the widget “{title}”: ", { title: homeCardTitle(card) })
        : undefined,
    }
  );
}
