import { describe, expect, it } from "vitest";
import { buildWidgetDocument, parseWidgetHeightMessage } from "./document.js";

describe("widget document", () => {
  it("puts the restrictive CSP before any supplied markup, scripts or styles", () => {
    const html = '<meta name="attacker"><script>fetch("https://example.test")</script>';
    const document = buildWidgetDocument({ html, theme: "light" });
    const head = document.slice(document.indexOf("<head>") + 6);
    expect(head).toMatch(/^<meta http-equiv="Content-Security-Policy"/);
    expect(head.slice(0, head.indexOf("><meta name="))).toContain(
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https: data: blob:; media-src https: data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'",
    );
    expect(document.indexOf("Content-Security-Policy")).toBeLessThan(document.indexOf(html));
    expect(document).toContain('<html data-theme="light">');
    expect(document).toContain('<base target="_blank">');
  });

  it("builds a preview with a stricter CSP first in head and no script of ours", () => {
    const document = buildWidgetDocument({ html: "<p>Hi</p>", theme: "dark", preview: true });
    const head = document.slice(document.indexOf("<head>") + 6);
    expect(head).toMatch(/^<meta http-equiv="Content-Security-Policy" content="([^"]*)">/);
    expect(/^<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(head)?.[1]).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'",
    );
    expect(document).not.toContain("<script");
    expect(document).toContain("<p>Hi</p>");
  });

  it("fades only a preview's foot, into the page's own background", () => {
    const preview = buildWidgetDocument({ html: "<p>Hi</p>", theme: "light", preview: true });
    expect(preview).toContain("mask-image: linear-gradient(#000 calc(100% - var(--size-fade-foot)");
    expect(buildWidgetDocument({ html: "<p>Hi</p>", theme: "light" })).not.toContain("mask-image");
  });

  it("accepts only finite positive height messages encoded as JSON strings", () => {
    expect(parseWidgetHeightMessage('{"tangowWidgetHeight":215}')).toBe(215);
    for (const message of [
      null,
      {},
      "invalid",
      "null",
      '{"tangowWidgetHeight":0}',
      '{"tangowWidgetHeight":-2}',
      '{"tangowWidgetHeight":"20"}',
      '{"tangowWidgetHeight":1e999}',
    ]) {
      expect(parseWidgetHeightMessage(message)).toBeNull();
    }
  });
});
