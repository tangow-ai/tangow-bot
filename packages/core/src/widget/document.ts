import { sizes } from "@tangow/ui-tokens";
import { renderTokensCss } from "@tangow/ui-tokens/render-css";
import { WIDGET_KIT_CSS, WIDGET_KIT_SCRIPT } from "./kit.js";
import { WIDGET_LAYOUT_WIDTH } from "./preview.js";

export { WIDGET_LAYOUT_WIDTH, WIDGET_READ_BYTES, widgetPreviewPage } from "./preview.js";

const WIDGET_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https: data: blob:; media-src https: data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'";

/** A card's picture of the page: no script, no network, only inline styles and data: assets. */
const PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'";

/**
 * A card crops its page at the foot, where the page fades out over its own background: the body,
 * as tall as the card, is masked, while the background it hands to the canvas is not; a page with
 * no background shows the card. The page is laid out wide, so the fade is scaled up to read as
 * fadeFoot once the card scales it down. With no script to draw a chart, its hidden source table
 * shows instead. No title row sits above a card, so the page keeps its full top inset.
 */
const PREVIEW_CSS = `
html { height: 100%; }
body {
  height: 100%; padding-top: 16px; mask-repeat: no-repeat;
  mask-image: linear-gradient(#000 calc(100% - var(--size-fade-foot) * ${WIDGET_LAYOUT_WIDTH / sizes.libraryCard}), transparent);
}
table[data-kit~="chart"][hidden] { display: table !important; }`;

const HOST_SCRIPT = `<script>
window.addEventListener("message", (event) => {
  if (event.source !== parent) return;
  let message = event.data;
  if (typeof message === "string") {
    try { message = JSON.parse(message); } catch { return; }
  }
  if (message && (message.tangowWidgetTheme === "light" || message.tangowWidgetTheme === "dark")) {
    document.documentElement.dataset.theme = message.tangowWidgetTheme;
  }
});
document.addEventListener("DOMContentLoaded", () => {
  const sendHeight = () => {
    const message = JSON.stringify({ tangowWidgetHeight: Math.ceil(document.body.getBoundingClientRect().height) });
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(message);
    else parent.postMessage(message, "*");
  };
  new ResizeObserver(sendHeight).observe(document.body);
  sendHeight();
});
</script>`;

export function buildWidgetDocument({
  html,
  theme,
  preview = false,
  bare = false,
}: {
  html: string;
  theme: "light" | "dark";
  preview?: boolean;
  bare?: boolean;
}): string {
  const csp = preview ? PREVIEW_CSP : WIDGET_CSP;
  const layout = preview ? PREVIEW_CSS : bare ? "body { padding: 0; }" : "";
  return `<!doctype html><html data-theme="${theme}"><head><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width, initial-scale=1"><base target="_blank"><style>${renderTokensCss()}\n${WIDGET_KIT_CSS}${layout}</style></head><body>${preview ? "" : WIDGET_KIT_SCRIPT + HOST_SCRIPT}${html}</body></html>`;
}

export function parseWidgetHeightMessage(message: unknown): number | null {
  if (typeof message !== "string") return null;
  try {
    const value: unknown = JSON.parse(message);
    if (value && typeof value === "object" && "tangowWidgetHeight" in value) {
      const height = value.tangowWidgetHeight;
      if (typeof height === "number" && Number.isFinite(height) && height > 0) return height;
    }
  } catch {
    return null;
  }
  return null;
}
