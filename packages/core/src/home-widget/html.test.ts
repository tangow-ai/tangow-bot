import { UI_LOCALES } from "@tangow/contracts";
import { expect, test } from "vitest";
import { homeWidgetHtml } from "./html.js";
import { homeWidgetIdeas } from "./ideas.js";
import { normalizeHomeWidget } from "./normalize.js";

function picture(tree: unknown, summary = "Départ") {
  const widget = normalizeHomeWidget(
    { summary, expires_at: "2026-03-12T09:00:00Z", layout: { tree } },
    new Date("2026-03-12T08:00:00Z"),
  );
  if ("errors" in widget) throw new Error(widget.errors.join());
  return homeWidgetHtml(widget.frames[0]!);
}

test("what the bot writes stays text", () => {
  const html = picture({ type: "text", value: '5 < 6 & "7"' }, 'Le "7" <');
  expect(html).toContain(">5 &lt; 6 &amp; &quot;7&quot;</div>");
  expect(html).toContain('aria-label="Le &quot;7&quot; &lt;"');
});

test("each appearance gets its own colour", () => {
  const color = { light: "#112233", dark: "#AABBCC" };
  const [light, dark] = picture({ type: "text", value: "8 h", color }).split('<div class="dark"');
  expect(light).toContain("color:#112233");
  expect(light).not.toContain("#AABBCC");
  expect(dark).toContain("color:#AABBCC");
  expect(dark).not.toContain("#112233");
});

test("the three widget suggestions render in every UI locale", () => {
  for (const locale of UI_LOCALES) {
    const { cards } = homeWidgetIdeas(locale, "Scout");
    expect(cards, locale).toHaveLength(3);
    for (const card of cards) expect(card.html, locale).toContain('role="img"');
  }
});
