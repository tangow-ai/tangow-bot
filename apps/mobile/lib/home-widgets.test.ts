import type { HomeWidgetList } from "@tangow/contracts";
import { afterEach, expect, it, vi } from "vitest";
import {
  homeWidgetLine,
  homeWidgets,
  readHomeWidgets,
  resetHomeWidgets,
  widgetConversation,
} from "./home-widgets";
import { t } from "./i18n";

const list: HomeWidgetList = {
  primaryBotName: "Planner",
  default: { id: "main", shown: false },
  widgets: [{ id: "trip", title: "Next train", botName: null, shown: false }],
};

afterEach(resetHomeWidgets);

it("offers setup only for the viewer's widgets and replaces it with a status once shown", () => {
  expect(homeWidgetLine(null, "main", t)).toBeNull();
  expect(homeWidgetLine(list, "someone-elses", t)).toBeNull();
  expect(homeWidgetLine({ ...list, widgets: [] }, "trip", t)).toBeNull();
  expect(homeWidgetLine(list, "main", t)).toEqual({
    title: "Show on Home Screen",
    steps: ["Touch and hold an empty area.", "Tap Edit, then Add Widget.", "Choose Tangow."],
  });
  const placed = { ...list, default: { id: "main", shown: true } };
  expect(homeWidgetLine(placed, "main", t)).toBe("shown");
  expect(homeWidgetLine(placed, "trip", t)).toEqual({
    title: "Show Next train",
    steps: ["Touch and hold the Tangow widget.", "Tap Edit Widget.", "Choose Next train."],
    note: "To also keep the content chosen by Planner, add a second Tangow widget first.",
  });
});

it("adds a widget before editing only when no Tangow widget is on the Home Screen", () => {
  expect(homeWidgetLine(list, "trip", t)).toEqual({
    title: "Show Next train",
    steps: [
      "Touch and hold an empty area.",
      "Tap Edit, then Add Widget, and choose Tangow.",
      "Touch and hold this widget, then tap Edit Widget.",
      "Choose Next train.",
    ],
  });
  const other = { id: "other", title: "Weather", botName: null, shown: true };
  // The note is about the default widget's content, which is not the one on screen here.
  const placed = { ...list, widgets: [...list.widgets, other] };
  expect(homeWidgetLine(placed, "other", t)).toBe("shown");
  expect(homeWidgetLine(placed, "trip", t)).toEqual({
    title: "Show Next train",
    steps: ["Touch and hold the Tangow widget.", "Tap Edit Widget.", "Choose Next train."],
  });
});

it("shares the first read and one catch-up read, even when a missing card mounts again", async () => {
  const load = vi.fn(async () => list).mockResolvedValueOnce({ ...list, widgets: [] });
  await readHomeWidgets(load);
  expect(load).not.toHaveBeenCalled();
  await Promise.all(["main", "trip", "deleted", "trip"].map((id) => readHomeWidgets(load, id)));
  expect(homeWidgets.state()).toMatchObject({ value: list });
  await readHomeWidgets(load, "deleted");
  expect(load).toHaveBeenCalledTimes(2);

  load.mockRejectedValueOnce(new Error("offline"));
  await readHomeWidgets(load);
  expect(homeWidgets.state()).toMatchObject({ value: list });
});

it("reads again after a failed first read, when a card mounts or the app comes back", async () => {
  const load = vi.fn(async () => list).mockRejectedValue(new Error("offline"));
  await readHomeWidgets(load, "trip");
  expect(homeWidgets.state()).toEqual({ kind: "failed" });
  await readHomeWidgets(load, "trip");
  load.mockResolvedValue(list);
  await readHomeWidgets(load);
  expect(homeWidgets.state()).toMatchObject({ value: list });
  expect(load).toHaveBeenCalledTimes(3);
});

it("edits the selected drawing in its own chat, or starts a draft where the widget is still editable", () => {
  const open = { botId: "maker", spaceId: "home" };
  const old = {
    groupId: "travel",
    spaceId: "team",
    artifactId: "first",
    messageId: "old",
    createdAt: "2026-12-01T10:00:00Z",
    editable: true,
  };
  const card = {
    ...list.widgets[0]!,
    isDefault: false,
    open,
    spaceId: open.spaceId,
    html: null,
    versions: [{ ...old, messageId: "new", artifactId: "second" }, old],
  };
  expect(widgetConversation(card, old, true)).toMatchObject({
    target: { groupId: "travel", spaceId: "team" },
    messageId: "old",
    editWidget: "first",
  });
  const locked = { ...old, editable: false };
  expect(widgetConversation(card, locked, true)).toEqual({
    target: open,
    editWidget: "In the widget “Next train”: ",
  });
  expect(widgetConversation(card, locked, false)).toMatchObject({
    target: { groupId: "travel" },
    messageId: "old",
  });
});
