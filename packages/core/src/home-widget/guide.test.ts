import { HomeWidgetInput } from "@tangow/contracts";
import { expect, test } from "vitest";
import { HOME_WIDGET_GUIDE, HOME_WIDGET_ICONS } from "./guide.js";

test("the guide covers exactly the node types, properties and icon names the bot can send", () => {
  const keys = new Set<string>();
  const types = new Set<string>();
  const icons = new Set<string>();
  JSON.stringify(HomeWidgetInput.toJSONSchema(), (key, value) => {
    if (key === "properties") {
      for (const name of Object.keys(value)) keys.add(name);
      if (value.type) types.add(value.type.const);
      if (value.name) for (const name of value.name.enum) icons.add(name);
    }
    return value;
  });
  expect(new Set(Array.from(HOME_WIDGET_GUIDE.matchAll(/\*\*(\w+)\*\*/g), (m) => m[1]))).toEqual(
    types,
  );
  expect(new Set(Array.from(HOME_WIDGET_GUIDE.matchAll(/`(\w+)`/g), (m) => m[1]))).toEqual(keys);
  expect(new Set(HOME_WIDGET_ICONS.replace("Icon names: ", "").split(" "))).toEqual(icons);
});
