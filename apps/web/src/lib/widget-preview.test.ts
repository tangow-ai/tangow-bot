// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { widgetPreviewHtml } from "./widget-preview";

describe("widgetPreviewHtml", () => {
  it("keeps the head style and the text of a static page", () => {
    const out = widgetPreviewHtml(
      "<html><head><style>h1{color:red}</style></head><body><h1>Budget</h1></body></html>",
    );
    expect(out).toContain("h1{color:red}");
    expect(out).toContain("<h1>Budget</h1>");
  });

  it("gives null for a page that only a script draws", () => {
    expect(widgetPreviewHtml('<div id="root"></div><script>x()</script>')).toBeNull();
  });

  it("gives null for a canvas-only page, and keeps a page with an image", () => {
    expect(widgetPreviewHtml('<canvas id="c"></canvas><style>p{}</style>')).toBeNull();
    expect(widgetPreviewHtml('<img src="data:image/gif;base64,R0lG">')).not.toBeNull();
  });

  it("gives null when only blocked or fallback content would show", () => {
    expect(widgetPreviewHtml('<img src="https://a.test/map.png">')).toBeNull();
    expect(
      widgetPreviewHtml("<div id=root></div><noscript>Enable JavaScript</noscript>"),
    ).toBeNull();
  });

  it("drops everything that could open a connection or navigate", () => {
    const out =
      widgetPreviewHtml(
        '<head><link rel="preconnect" href="https://a.test"><link rel="dns-prefetch" href="//b.test"><meta http-equiv="refresh" content="0;url=https://c.test"><base href="https://d.test/"><script>x()</script></head><body><p>Hi</p><script>y()</script></body>',
      ) ?? "";
    expect(out).toContain("<p>Hi</p>");
    for (const gone of ["<link", "<meta", "<base", "<script", "preconnect", "dns-prefetch"]) {
      expect(out).not.toContain(gone);
    }
  });
});
