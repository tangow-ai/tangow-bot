import type { HomeWidgetFrame, HomeWidgetPaint } from "@tangow/contracts";
import { darkTokens, homeWidgetSize, lightTokens, radii } from "@tangow/ui-tokens";

type Node = HomeWidgetFrame["tree"];
type NodeOf<T extends Node["type"]> = Extract<Node, { type: T }>;
type Axis = "width" | "height";
type Theme = "light" | "dark";
type Box = readonly [width: number, height: number];
/** What a paint is once the theme is known, its colours in CSS. */
type Paint = string | { linear: string[]; from: Box; to: Box } | { radial: string[]; css: string };

const WIDGET: Box = [homeWidgetSize.width, homeWidgetSize.height];

const WEIGHTS = {
  light: 300,
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  heavy: 800,
  black: 900,
};
const FAMILIES = {
  default: "",
  rounded: "ui-rounded,",
  serif: "ui-serif,Georgia,",
  mono: "ui-monospace,Menlo,",
};
const FLEX = {
  leading: "start",
  trailing: "end",
  top: "start",
  bottom: "end",
  center: "center",
  baseline: "first baseline",
};
/** Its drawing fills it without asking for a size of its own. */
const SHAPE = "position:relative";
const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (character) => ESCAPES[character]!);
const percent = (share: number) => `${+(share * 100).toFixed(2)}%`;
const css = (...rules: (string | false | undefined)[]) => rules.filter(Boolean).join(";");

function themeColors(theme: Theme): Record<string, string> {
  const tokens = theme === "dark" ? darkTokens : lightTokens;
  return {
    foreground: tokens.foreground,
    muted: tokens.mutedForeground,
    card: tokens.card,
    fill: tokens.well,
    border: theme === "dark" ? tokens.well : tokens.border,
    success: tokens.success,
    warning: tokens.warning,
    destructive: tokens.destructive,
  };
}

function resolvePaint(paint: HomeWidgetPaint, theme: Theme): Paint {
  const colors = themeColors(theme);
  const themed = <T>(value: T | { light: T; dark: T }) =>
    typeof value === "object" && value && "light" in value ? value[theme] : value;
  const selected = themed(paint);
  const color = (value: Parameters<typeof themed<string>>[0]) => {
    const name = themed(value);
    return colors[name] ?? name;
  };
  if (typeof selected === "string") return color(selected);
  if ("linear" in selected) return { ...selected, linear: selected.linear.map(color) };
  const stops = selected.radial.map(color);
  const [x, y] = selected.center;
  const at = stops.map((stop, i) => `${stop} ${percent(i / (stops.length - 1))}`);
  return {
    radial: stops,
    css: `radial-gradient(circle ${selected.radius}px at ${percent(x)} ${percent(y)} in oklab,${at})`,
  };
}

/** One colour, for a stroke or a shape that cannot hold the gradient. */
function flat(paint: Paint) {
  if (typeof paint === "string") return paint;
  return "linear" in paint ? paint.linear[0]! : paint.radial[0]!;
}

/** SwiftUI blends in OKLab. A diagonal is exact when the box is known; otherwise it is drawn as in a square. */
function backgroundImage(paint: Paint, [width, height]: Box = [1, 1]) {
  if (typeof paint === "string") return `linear-gradient(${paint} 0 0)`;
  if ("radial" in paint) return paint.css;
  const { linear, from, to } = paint;
  const dx = (to[0] - from[0]) * width;
  const dy = (to[1] - from[1]) * height;
  const distance = Math.hypot(dx, dy);
  if (!distance) return `linear-gradient(${linear.at(-1)} 0 0)`;
  // CSS places its stops along a line through the centre, long enough to reach the corners.
  const line = (Math.abs(dx) * width + Math.abs(dy) * height) / distance;
  const start =
    ((from[0] - 0.5) * width * dx + (from[1] - 0.5) * height * dy) / distance / line + 0.5;
  const stops = linear.map(
    (stop, i) => `${stop} ${percent(start + ((distance / line) * i) / (linear.length - 1))}`,
  );
  return `linear-gradient(${+Math.atan2(dx, -dy).toFixed(4)}rad in oklab,${stops})`;
}

/** How SwiftUI proposes space: a shape, a spacer or "fill" takes what is left, the rest its size. */
function contentGrows(node: Node, axis: Axis): boolean {
  switch (node.type) {
    case "rect":
    case "circle":
    case "capsule":
    case "path":
      return true;
    case "progress":
    case "divider":
      return axis === "width";
    case "vstack":
    case "hstack":
    case "zstack": {
      const spreads = node.type !== (axis === "width" ? "vstack" : "hstack");
      return node.children.some((child) => (flexible(child, axis) ? spreads : grows(child, axis)));
    }
    default:
      return false;
  }
}

function grows(node: Node, axis: Axis): boolean {
  const size = node[axis];
  return size === "fill" || (size === undefined && contentGrows(node, axis));
}

const flexible = (node: Node, axis: Axis) => node.type === "spacer" && node[axis] === undefined;

/** What keeps a long text inside its parent. A width set by the bot may stick out. */
const narrows = (node: Node) => typeof node.width !== "number" && "min-width:0;max-width:100%";

/** A zstack is at least as large as each child with a set size, even past the widget's edge. */
function overlaid(node: Node, axis: Axis) {
  const sizes = node.type === "zstack" ? node.children.map((child) => child[axis]) : [];
  return Math.max(0, ...sizes.filter((size) => typeof size === "number"));
}

/** Roughly, to tell which text gives way when a row is too long. */
function textWidth(node: Node): number {
  if (node.type === "text") return (node.value.length * node.size) / node.lines;
  if (!("children" in node)) return 0;
  const widths = node.children.map(textWidth);
  return node.type === "hstack" ? widths.reduce((a, b) => a + b, 0) : Math.max(0, ...widths);
}

function place(align: Node["frameAlign"] = "center") {
  const x = /leading/i.test(align) ? "start" : /trailing/i.test(align) ? "end" : "center";
  const y = /^top/.test(align) ? "start" : /^bottom/.test(align) ? "end" : "center";
  return { x, y };
}

function drawTheme(frame: HomeWidgetFrame, theme: Theme): string {
  let gradients = 0;
  const paint = (value: HomeWidgetPaint) => resolvePaint(value, theme);

  function shape(
    node: NodeOf<"circle" | "path">,
    box: Box,
    ratio: string,
    element: string,
    dash?: string,
  ) {
    const layer = (value: HomeWidgetPaint | undefined) => {
      if (!value) return ["", "none"] as const;
      const resolved = paint(value);
      if (typeof resolved === "string" || "radial" in resolved)
        return ["", flat(resolved)] as const;
      const { from, to, linear } = resolved;
      const id = `${theme}-${gradients++}`;
      const stops = linear.map(
        (color, i) => `<stop offset="${i / (linear.length - 1)}" stop-color="${color}"/>`,
      );
      return [
        `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${from[0] * box[0]}" y1="${from[1] * box[1]}" x2="${to[0] * box[0]}" y2="${to[1] * box[1]}">${stops.join("")}</linearGradient>`,
        `url(#${id})`,
      ] as const;
    };
    const [fillGradient, fill] = layer(node.fill);
    const [strokeGradient, stroke] = layer(node.stroke);
    const style = css(
      `fill:${fill}`,
      `stroke:${stroke}`,
      `stroke-width:${node.strokeWidth ?? 2}px`,
      dash,
    );
    return `<svg viewBox="0 0 ${box.join(" ")}" preserveAspectRatio="${ratio}">${fillGradient}${strokeGradient}<${element} vector-effect="non-scaling-stroke" style="${style}"/></svg>`;
  }

  function stack(node: NodeOf<"vstack" | "hstack">) {
    const vertical = node.type === "vstack";
    const main = vertical ? "height" : "width";
    const cross = vertical ? "width" : "height";
    // A spacer only takes what the children that grow leave.
    const contested = node.children.some((child) => child.type !== "spacer" && grows(child, main));
    const longest = Math.max(...node.children.map(textWidth));
    const children = node.children.map((child, i) => {
      const gap = i > 0 && node.spacing && `margin-${vertical ? "top" : "left"}:${node.spacing}px`;
      if (flexible(child, main))
        return `<i style="${css(gap || "", `flex:${contested ? 0 : 1} 1 0`)}"></i>`;
      // A short text beside a long one stays whole.
      const yields = !vertical && typeof child.width !== "number" && textWidth(child) * 2 > longest;
      return draw(
        child,
        css(
          gap || "",
          grows(child, main) ? `flex:1 1 0;min-${main}:0` : `flex:0 ${yields ? 1 : 0} auto`,
          grows(child, cross) && "align-self:stretch",
          narrows(child),
        ),
      );
    });
    const style = `display:flex;flex-direction:${vertical ? "column" : "row"};align-items:${FLEX[node.align]}`;
    return { style, content: children.join("") };
  }

  function text(node: NodeOf<"text">) {
    const color = paint(node.color);
    return {
      style: css(
        `font-family:${FAMILIES[node.design]}var(--kit-font)`,
        `font-size:${node.size}px`,
        `font-weight:${WEIGHTS[node.weight]}`,
        "line-height:normal",
        `letter-spacing:${node.tracking}px`,
        `text-align:${FLEX[node.align]}`,
        typeof color === "string"
          ? `color:${color}`
          : `background:${backgroundImage(color)};-webkit-background-clip:text;color:transparent`,
        node.lines > 1
          ? `display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${node.lines};white-space:pre-wrap`
          : "white-space:pre",
      ),
      content: escapeHtml(node.lines > 1 ? node.value : node.value.replace(/\n.*/s, "…")),
      className: "text",
    };
  }

  function primitive(node: Node): { style: string; content?: string; className?: string } {
    switch (node.type) {
      case "vstack":
      case "hstack":
        return stack(node);
      case "zstack": {
        const { x, y } = place(node.align);
        const children = node.children.map((child) =>
          draw(
            child,
            css(
              "grid-area:1/1",
              grows(child, "width") && "justify-self:stretch",
              grows(child, "height") && "align-self:stretch",
              narrows(child),
            ),
          ),
        );
        return {
          style: `display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);justify-items:${x};align-items:${y}`,
          content: children.join(""),
        };
      }
      case "text":
        return text(node);
      case "rect":
      case "capsule": {
        const width = node.strokeWidth ?? 2;
        return {
          style: css(
            node.fill && `background:${backgroundImage(paint(node.fill))}`,
            `border-radius:${node.type === "capsule" ? 9999 : (node.radius ?? 0)}px`,
            node.stroke &&
              `outline:${width}px solid ${flat(paint(node.stroke))};outline-offset:${-width / 2}px`,
          ),
        };
      }
      case "circle": {
        const [start, end] = node.trim;
        const whole = end - start >= 1;
        const fill = node.fill && paint(node.fill);
        if (whole && fill && typeof fill !== "string" && "radial" in fill && !node.stroke)
          return { style: `border-radius:50%;background:${fill.css}` };
        if (end <= start) return { style: SHAPE };
        const at = (turn: number) =>
          [Math.cos, Math.sin].map((f) => +(50 + 50 * f(2 * Math.PI * turn)).toFixed(3)).join(" ");
        const outline = whole
          ? `circle cx="50" cy="50" r="50"`
          : `path d="M${at(start)}A50 50 0 ${end - start > 0.5 ? 1 : 0} 1 ${at(end)}"`;
        return { style: SHAPE, content: shape(node, [100, 100], "xMidYMid", outline) };
      }
      case "path": {
        const dash = node.dash && `stroke-dasharray:${node.dash.join(" ")}`;
        return {
          style: SHAPE,
          content: shape(node, node.viewBox, "none", `path d="${escapeHtml(node.d)}"`, dash),
        };
      }
      case "progress": {
        const { foreground, border } = themeColors(theme);
        return {
          style: `height:6px;border-radius:3px;background:${border}`,
          content: `<b style="width:${percent(node.value)};background:${foreground}"></b>`,
        };
      }
      case "divider":
        return { style: `height:1px;background:${themeColors(theme).border}` };
      case "spacer":
        return { style: "" };
    }
  }

  /** The primitive in the frame that sizes, pads, paints and moves it. */
  function draw(node: Node, slot: string): string {
    const { style, content = "", className } = primitive(node);
    const { x, y } = place(node.frameAlign);
    const { width, height, padding, radius, offset } = node;
    const box: Box | undefined =
      typeof width === "number" && typeof height === "number" ? [width, height] : undefined;
    const inset =
      typeof padding === "object"
        ? [padding.top, padding.trailing, padding.bottom, padding.leading]
        : [padding ?? 0];
    const [minWidth, minHeight] = [overlaid(node, "width"), overlaid(node, "height")];
    const outer = css(
      slot,
      minWidth > 0 && `min-width:${minWidth}px;max-width:none`,
      minHeight > 0 && `min-height:${minHeight}px`,
      typeof width === "number" && `width:${width}px`,
      typeof height === "number" && `height:${height}px`,
      `padding:${inset.map((side) => `${side}px`).join(" ")}`,
      node.background && `background:${backgroundImage(paint(node.background), box)}`,
      radius !== undefined && `border-radius:${radius}px;overflow:hidden`,
      node.opacity !== undefined && `opacity:${node.opacity}`,
      offset && `translate:${offset[0]}px ${offset[1]}px`,
      node.rotate !== undefined && `rotate:${node.rotate}deg`,
      `justify-content:${x};align-items:${y}`,
    );
    const inner = css(
      style,
      "min-width:0",
      contentGrows(node, "width") && "flex:1 1 0",
      contentGrows(node, "height") && "align-self:stretch",
    );
    return `<div class="node" style="${outer}"><div${className ? ` class="${className}"` : ""} style="${inner}">${content}</div></div>`;
  }

  const { tree } = frame;
  const { x, y } = place(tree.frameAlign);
  const root = css(
    narrows(tree),
    grows(tree, "width") && "flex:1 1 0;min-width:0",
    grows(tree, "height") && "align-self:stretch",
  );
  const background = backgroundImage(paint(frame.background), WIDGET);
  return `<div class="${theme}" style="background:${background};color:${themeColors(theme).foreground}"><div class="canvas" style="justify-content:${x};align-items:${y}">${draw(tree, root)}</div></div>`;
}

const STYLE = `
#home-widget { position: relative; width: 100%; max-width: ${WIDGET[0]}px; aspect-ratio: ${WIDGET.join(" / ")}; border-radius: ${radii.block}px; overflow: hidden; }
#home-widget > div { position: absolute; top: 0; left: 0; width: ${WIDGET[0]}px; height: ${WIDGET[1]}px; transform-origin: 0 0; }
:root[data-theme="light"] #home-widget > .dark, :root[data-theme="dark"] #home-widget > .light { visibility: hidden; }
#home-widget .canvas { display: flex; width: 100%; height: 100%; transform-origin: 0 0; }
#home-widget .node { display: flex; position: relative; }
#home-widget .text { overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
#home-widget svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; stroke-linecap: round; stroke-linejoin: round; }
#home-widget b { display: block; height: 100%; border-radius: 3px; }
`;

/**
 * As on the phone: a text shrinks to 80 % before it is cut, then the whole drawing to 75 % until
 * its height fits. The widget itself follows the width it is given.
 */
const SCRIPT = `(() => {
  const widget = document.getElementById("home-widget");
  const [width, height] = [${WIDGET.join(", ")}];
  for (const canvas of widget.querySelectorAll(".canvas")) {
    const texts = Array.from(canvas.querySelectorAll(".text"), (text) => [text, parseFloat(text.style.fontSize)]);
    const root = canvas.firstElementChild;
    const align = root.style.alignSelf;
    for (let scale = 100; scale >= 75; scale -= 5) {
      canvas.style.width = width * 100 / scale + "px";
      canvas.style.height = height * 100 / scale + "px";
      canvas.style.transform = "scale(" + scale / 100 + ")";
      for (const [text, size] of texts)
        for (let shrink = 100; shrink >= 80; shrink -= 5) {
          text.style.fontSize = size * shrink / 100 + "px";
          if (text.scrollWidth <= text.clientWidth && text.scrollHeight <= text.clientHeight + 1) break;
        }
      root.style.alignSelf = "start";
      const natural = root.offsetHeight;
      if (natural <= height * 100 / scale + 0.5) {
        root.style.alignSelf = align;
        break;
      }
      root.style.alignSelf = "center";
    }
  }
  new ResizeObserver(() => {
    for (const theme of widget.children) theme.style.transform = "scale(" + widget.clientWidth / width + ")";
  }).observe(widget);
})();`;

/** A widget page that pictures one frame as the iPhone draws it, for a conversation. */
export function homeWidgetHtml(frame: HomeWidgetFrame): string {
  return `<style>${STYLE}</style><div id="home-widget" role="img" aria-label="${escapeHtml(frame.summary)}">${drawTheme(frame, "light")}${drawTheme(frame, "dark")}</div><script>${SCRIPT}</script>`;
}
