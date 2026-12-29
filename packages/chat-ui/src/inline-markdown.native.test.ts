import { lightTokens } from "@tangow/ui-tokens";
import type { ReactElement, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

const openURL = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("react", async (actual) => ({
  ...(await actual<object>()),
  useMemo: <T>(make: () => T) => make(),
}));
vi.mock("react-native", () => ({
  Text: "Text",
  View: "View",
  Linking: { openURL },
  Platform: { select: (choices: { ios?: unknown }) => choices.ios },
  StyleSheet: { create: <T>(styles: T) => styles, hairlineWidth: 0.5 },
}));
// The package entry ships JSX in `.js`; its parser factory is plain JS, so the card parses with
// the same markdown-it the app uses.
vi.mock("@ronradtke/react-native-markdown-display", async () => ({
  default: () => null,
  MarkdownStream: () => null,
  createMarkdownIt: (
    await import("@ronradtke/react-native-markdown-display/dist/lib/view/createMarkdownIt.js")
  ).createMarkdownIt,
}));
vi.mock("./table-grid.native", () => ({}));

import { InlineMarkdown } from "./markdown.native";

type Span = ReactElement<{ style: unknown; children: string; onPress?: () => void }>;

function flatten(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatten));
  return style && typeof style === "object" ? (style as Record<string, unknown>) : {};
}

/** Each run as a reader sees it: its text, after the looks it is drawn with. */
function drawn(markdown: string): string[] {
  const nodes = InlineMarkdown({ children: markdown, palette: lightTokens }) as ReactNode[];
  return nodes.map((node) => {
    if (typeof node === "string") return node;
    const { style, children } = (node as Span).props;
    const s = flatten(style);
    const looks = [
      s.fontWeight === "700" && "bold",
      s.fontStyle === "italic" && "italic",
      s.fontFamily && "code",
      s.textDecorationLine === "underline" && "link",
    ].filter(Boolean);
    return `${looks.join("+")}:${children}`;
  });
}

describe("a question card's question on a phone", () => {
  it("draws bold, italic and code instead of their markers", () => {
    expect(drawn("Book **Lisbon** or *Porto*, see `dates.md`?")).toEqual([
      "Book ",
      "bold:Lisbon",
      " or ",
      "italic:Porto",
      ", see ",
      "code:dates.md",
      "?",
    ]);
  });

  it("keeps line breaks and leaves list markers as written", () => {
    expect(drawn("Which one?\n- **A**")).toEqual(["Which one?\n- ", "bold:A"]);
  });

  it("opens a safe link, leaves an unsafe one as text and drops images", () => {
    const markdown =
      "[docs](https://example.test/a) [x](javascript:alert(1)) ![i](https://example.test/i.png)";
    expect(drawn(markdown)).toEqual(["link:docs", " [x](javascript:alert(1)) "]);
    const nodes = InlineMarkdown({ children: markdown, palette: lightTokens }) as ReactNode[];
    (nodes[0] as Span).props.onPress?.();
    expect(openURL).toHaveBeenCalledWith("https://example.test/a");
  });
});
