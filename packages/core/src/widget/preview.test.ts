import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { widgetPreviewPage } from "./preview.js";

const DROPPED =
  /<\s*\/?\s*(?:script|noscript|link|meta|base|iframe|frame|frameset|object|embed|portal)(?![\w-])/i;
const HANDLER = /[\s/"']on[a-z]*\s*=/i;

/** What a preview may hand the card: nothing, or a page with no dropped tag and no handler. */
function expectInert(html: string) {
  const page = widgetPreviewPage(html);
  if (page !== null) {
    expect(page).not.toMatch(DROPPED);
    expect(page).not.toMatch(HANDLER);
  }
  return page;
}

describe("widgetPreviewPage", () => {
  it("keeps a page with text, without its code or what reaches out", () => {
    const page = widgetPreviewPage(
      '<head><meta http-equiv="refresh" content="0;url=https://example.test"><link rel="dns-prefetch" href="https://example.test"><base href="https://example.test/"><style>h1{color:red}</style></head>' +
        '<body onload="go()"><h1 onclick="go()">Budget</h1><script>go()</script><noscript>Enable JS</noscript>' +
        '<iframe src="https://example.test"></iframe><object data="x"></object><embed src="x"></body>',
    );
    expect(page).toContain("Budget</h1>");
    expect(page).toContain("<style>h1{color:red}</style>");
    expect(page).not.toMatch(DROPPED);
    expect(page).not.toMatch(HANDLER);
    expect(page).not.toContain("Enable JS");
  });

  it("keeps a page whose only content is an inline picture", () => {
    expect(widgetPreviewPage('<svg viewBox="0 0 10 10"><circle r="4"/></svg>')).not.toBeNull();
    expect(widgetPreviewPage('<img alt="" src="data:image/png;base64,AAAA">')).not.toBeNull();
  });

  it("keeps the icon for a canvas-only page", () => {
    expect(widgetPreviewPage('<canvas id="c"></canvas><style>p{}</style>')).toBeNull();
  });

  it("keeps the icon for a page that code draws or that shows nothing inline", () => {
    expect(widgetPreviewPage('<div id="app"></div><script>render()</script>')).toBeNull();
    expect(widgetPreviewPage('<img src="https://example.test/chart.png">')).toBeNull();
    expect(
      widgetPreviewPage(
        "<style>p{}</style><template><p>Later</p></template><title>Name</title>&nbsp;<!-- note -->",
      ),
    ).toBeNull();
    expect(widgetPreviewPage("<noscript><p>Turn on JavaScript</p></noscript>")).toBeNull();
  });

  it.each([
    ["mixed case", "<p>Hi</p><ScRiPt>x()</sCrIpT><IFRAME src=x></IFRAME>"],
    ["a spaced tag", "<p>Hi</p>< script>x()</script>"],
    ["a self-closing tag", "<p>Hi</p><script/src=x></script><meta/http-equiv=refresh>"],
    ["a tag split around a dropped one", "<p>Hi</p><scr<script></script>ipt>x()</script>"],
    ["a tag split around a comment", "<p>Hi</p><scr<!-- -->ipt>x()</script>"],
    ["a comment that ends early", "<p>Hi</p><!--><script>x()</script>-->"],
    ["an unclosed comment", "<p>Hi</p><!-- <script>x()</script>"],
    ["an unclosed script", "<p>Hi</p><script>x()"],
    ["a CDATA section", "<p>Hi</p><svg><![CDATA[</svg><script>x()</script>]]></svg>"],
    ["an attribute holding >", '<p title="a>b<script>x()</script>">Hi</p>'],
    ["an attribute holding a tag", "<p title='<iframe src=x>'>Hi</p>"],
    ["a handler after a quoted value", '<img src="data:x"onerror=x()><p>Hi</p>'],
    ["a handler after a slash", "<svg/onload=x()><p>Hi</p>"],
    ["a handler in caps", "<p ONCLICK='x()'>Hi</p>"],
    ["a script inside svg", "<svg><script href=x /></svg><p>Hi</p>"],
    ["a nested object", "<object><embed src=x><param name=a></object><p>Hi</p>"],
    ["an end tag with attributes", "<p>Hi</p><script>x()</script foo='>'><script>y()</script>"],
    ["a portal and frames", "<portal src=x></portal><frameset><frame src=x></frameset><p>Hi</p>"],
  ])("never passes on code from %s", (_name, html) => {
    expectInert(html);
  });

  it("never passes on a dropped tag or handler, however the pieces are mixed", () => {
    const piece = fc.constantFrom(
      "<",
      ">",
      "/",
      " ",
      '"',
      "'",
      "=",
      "<!--",
      "-->",
      "<![CDATA[",
      "]]>",
      "script",
      "SCRIPT",
      "iframe",
      "meta",
      "onload",
      "onerror=x()",
      "</script>",
      "<script>",
      "<svg>",
      "<p>",
      "Hi",
    );
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 40 }), (pieces) => {
        expectInert(pieces.join(""));
      }),
      { numRuns: 2000 },
    );
  });
});
