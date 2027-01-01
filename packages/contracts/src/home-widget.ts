import * as z from "zod";
import { IsoDate } from "./ids.js";

export const HOME_WIDGET_FORMAT = 1;

export const HomeWidgetIconName = z.enum([
  "plane",
  "plane-takeoff",
  "train-front",
  "tram-front",
  "bus",
  "car",
  "bike",
  "ship",
  "sailboat",
  "truck",
  "fuel",
  "square-parking",
  "footprints",
  "map",
  "map-pin",
  "navigation",
  "compass",
  "globe",
  "luggage",
  "ticket",
  "hotel",
  "bed",
  "mountain",
  "tent",
  "trees",
  "building",
  "landmark",
  "store",
  "utensils",
  "coffee",
  "wine",
  "pizza",
  "soup",
  "apple",
  "cake",
  "croissant",
  "cooking-pot",
  "sun",
  "sunrise",
  "sunset",
  "moon",
  "moon-star",
  "cloud",
  "cloud-sun",
  "cloud-rain",
  "cloud-lightning",
  "snowflake",
  "thermometer",
  "umbrella",
  "wind",
  "droplets",
  "waves-horizontal",
  "clock",
  "alarm-clock",
  "timer",
  "hourglass",
  "calendar",
  "calendar-days",
  "calendar-check",
  "bell",
  "heart",
  "heart-pulse",
  "activity",
  "pill",
  "stethoscope",
  "hospital",
  "cross",
  "baby",
  "users",
  "house",
  "key",
  "lock",
  "lamp-desk",
  "leaf",
  "sprout",
  "flower",
  "flame",
  "zap",
  "battery",
  "wifi",
  "dog",
  "cat",
  "wallet",
  "banknote",
  "credit-card",
  "coins",
  "piggy-bank",
  "trending-up",
  "trending-down",
  "chart-line",
  "receipt",
  "percent",
  "shopping-cart",
  "shopping-bag",
  "package",
  "gift",
  "tag",
  "barcode",
  "briefcase",
  "mail",
  "message-circle",
  "phone",
  "laptop",
  "file-plus",
  "clipboard-list",
  "book",
  "graduation-cap",
  "pencil",
  "dumbbell",
  "trophy",
  "medal",
  "target",
  "flag",
  "volleyball",
  "music",
  "headphones",
  "mic",
  "play",
  "camera",
  "check",
  "circle-check",
  "circle",
  "x",
  "triangle-alert",
  "info",
  "star",
  "arrow-right",
  "arrow-up",
  "arrow-down",
]);

const plain = z
  .string()
  .min(1)
  // Stop here when too long: the markup check below is quadratic.
  .max(512, { abort: true })
  .refine((s) => !/[\0\p{Cs}]/u.test(s), "Remove broken or null characters.")
  .refine(
    (s) => !/(?:<\/?[a-z!][^>]*>|\]\(|[a-z][\w+.-]*:\/\/|\bdata:[a-z]+\/|\bjavascript:\S)/i.test(s),
    "Use plain text without markup or links.",
  );
export const HomeWidgetTitle = plain.trim().min(1);
const summary = plain.refine((s) => s.trim().length > 0, "Write a short summary.");
const instant = IsoDate.max(40);
const unit = z.number().min(0).max(1);
const point = z.tuple([unit, unit]);
const length = z.number().min(0).max(1024);
const positive = length.positive();
const signed = z.number().min(-1024).max(1024);
const dimension = z.union([length, z.literal("fill")], 'Use points from 0 to 1024 or "fill".');
const solid = z.union([
  z.string().regex(/^#[\da-f]{6}([\da-f]{2})?$/i, "Use #RRGGBB, #RRGGBBAA or a theme token."),
  z.enum(["foreground", "muted", "card", "fill", "border", "success", "warning", "destructive"]),
]);
const pair = <T extends z.ZodType>(color: T) => z.strictObject({ light: color, dark: color });
const stops = z
  .array(z.union([solid, pair(solid)]))
  .min(2)
  .max(12);
const paint = z.union([
  solid,
  z.strictObject({ linear: stops, from: point.default([0.5, 0]), to: point.default([0.5, 1]) }),
  z.strictObject({
    radial: stops,
    center: point.default([0.5, 0.5]),
    radius: positive.default(120),
  }),
]);
export const HomeWidgetPaint = z.union(
  [paint, pair(paint)],
  "Use #RRGGBB, #RRGGBBAA, a theme token, a light/dark pair or a linear or radial gradient with 2–12 colors.",
);
export type HomeWidgetPaint = z.infer<typeof HomeWidgetPaint>;

const placement = z.enum([
  "center",
  "topLeading",
  "top",
  "topTrailing",
  "leading",
  "trailing",
  "bottomLeading",
  "bottom",
  "bottomTrailing",
]);
const horizontal = z.enum(["leading", "center", "trailing"]);
const edge = length.default(0);
const box = {
  width: dimension.optional(),
  height: dimension.optional(),
  padding: z
    .union(
      [length, z.strictObject({ top: edge, bottom: edge, leading: edge, trailing: edge })],
      "Use 0–1024 points or an object with top, bottom, leading and trailing.",
    )
    .optional(),
  radius: length.optional(),
  background: HomeWidgetPaint.optional(),
  opacity: unit.optional(),
  rotate: z.number().min(-360).max(360).optional(),
  offset: z.tuple([signed, signed]).optional(),
  accent: z.boolean().optional(),
  private: z.boolean().optional(),
};
const font = {
  weight: z
    .enum(["light", "regular", "medium", "semibold", "bold", "heavy", "black"])
    .default("regular"),
  color: HomeWidgetPaint.default("foreground"),
};
const size = z.number().min(1).max(512);
const drawing = {
  fill: HomeWidgetPaint.optional(),
  stroke: HomeWidgetPaint.optional(),
  strokeWidth: length.optional(),
};

function validPath(d: string) {
  const arity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, Q: 4, Z: 0 };
  const token = /([MLHVCQZ])|([+-]?(?:\d+\.?\d*|\.\d+))|(,)|[ \t\r\n]+/iy;
  let count = 0,
    need = 0,
    comma = false;
  if (d.length > 16384 || !/^\s*[Mm]/.test(d)) return false;
  while (token.lastIndex < d.length) {
    const match = token.exec(d);
    if (!match) return false;
    const [, command, number, separator] = match;
    if (command) {
      if (comma || (need && (!count || count % need))) return false;
      need = arity[command.toUpperCase()]!;
      count = 0;
    } else if (number) {
      if (!need || Math.abs(Number(number)) > 10000) return false;
      count++;
      comma = false;
    } else if (separator) {
      if (!count || comma) return false;
      comma = true;
    }
  }
  return !comma && (!need || (count > 0 && count % need === 0));
}

function primitives<A extends z.ZodType, C extends z.ZodType>(frameAlign: A, child: C) {
  const common = { ...box, frameAlign };
  const stack = { ...common, children: z.array(child) };
  return [
    z.strictObject({ ...stack, ...vertical }),
    z.strictObject({ ...stack, ...row }),
    z.strictObject({ ...stack, ...overlay }),
    z.strictObject({
      ...common,
      type: z.literal("text"),
      value: plain,
      ...font,
      size: size.default(15),
      design: z.enum(["default", "rounded", "serif", "mono"]).default("default"),
      tracking: z.number().min(-32).max(32).default(0),
      lines: z.int().min(1).max(16).default(1),
      align: horizontal.default("leading"),
    }),
    z.strictObject({ ...common, type: z.literal("rect"), ...drawing }),
    z.strictObject({ ...common, type: z.literal("capsule"), ...drawing }),
    z.strictObject({
      ...common,
      type: z.literal("circle"),
      ...drawing,
      trim: z
        .tuple([unit, unit])
        .refine(([a, b]) => a <= b, "Use [start, end] in increasing order from 0 to 1.")
        .default([0, 1]),
    }),
    z.strictObject({
      ...common,
      type: z.literal("path"),
      ...drawing,
      d: z
        .string()
        .refine(
          validPath,
          "Start with M x y. Use M/L (2 numbers), H/V (1), C (6), Q (4) or Z (0), coordinates within ±10000.",
        ),
      viewBox: z.tuple([positive, positive]).default([100, 100]),
      dash: z.array(positive).min(1).max(16).optional(),
    }),
    z.strictObject({ ...common, type: z.literal("spacer") }),
    z.strictObject({ ...common, type: z.literal("divider") }),
    z.strictObject({ ...common, type: z.literal("progress"), value: unit }),
  ] as const;
}

const spacing = signed.default(0);
const vertical = { type: z.literal("vstack"), align: horizontal.default("center"), spacing };
const row = {
  type: z.literal("hstack"),
  align: z.enum(["top", "center", "bottom", "baseline"]).default("center"),
  spacing,
};
const overlay = { type: z.literal("zstack"), align: placement.default("center") };
const common = { ...box, frameAlign: placement.optional() };
const shortcuts = [
  z.strictObject({
    ...common,
    type: z.literal("stat"),
    label: plain,
    value: plain,
    detail: plain.optional(),
  }),
  z
    .strictObject({
      ...common,
      type: z.literal("steps"),
      items: z
        .array(z.strictObject({ time: plain, title: plain }))
        .min(1)
        .max(4),
      current: z.int().min(0).default(0),
    })
    .refine((n) => n.current < n.items.length, {
      path: ["current"],
      message: "Use a zero-based index into items.",
    }),
  z.strictObject({
    ...common,
    type: z.literal("facts"),
    items: z
      .array(z.strictObject({ label: plain, value: plain, private: z.boolean().optional() }))
      .min(1)
      .max(8),
  }),
  z.strictObject({
    ...common,
    type: z.literal("icon"),
    name: HomeWidgetIconName,
    ...font,
    size: size.default(17),
  }),
] as const;

// Tie the recursive children back to the same vocabulary, retaining the inferred defaults.
type Tree<T, All = T> = T extends { children: unknown[] }
  ? Omit<T, "children"> & { children: Tree<All>[] }
  : T;
type TreeSchema<
  A extends z.ZodType,
  Extra extends z.ZodType = never,
  T extends z.ZodType = ReturnType<typeof primitives<A, z.ZodNever>>[number] | Extra,
> = z.ZodType<Tree<z.output<T>>, Tree<z.input<T>>>;

const inputNode: TreeSchema<typeof common.frameAlign, (typeof shortcuts)[number]> =
  z.discriminatedUnion("type", [
    ...primitives(
      common.frameAlign,
      z.lazy(() => inputNode),
    ),
    ...shortcuts,
  ]);
const node: TreeSchema<typeof placement> = z.discriminatedUnion(
  "type",
  primitives(
    placement,
    z.lazy(() => node),
  ),
);

// Stop before recursive schema parsing, including on deeply nested invalid input.
function boundedTree<T extends z.ZodType>(schema: T) {
  return z.preprocess((tree: z.input<T>, ctx) => {
    let count = 0;
    function visit(value: unknown, level: number): boolean {
      if (++count > 200 || level > 12) return false;
      return (
        !value ||
        typeof value !== "object" ||
        !("children" in value) ||
        !Array.isArray(value.children) ||
        value.children.every((child) => visit(child, level + 1))
      );
    }
    if (!visit(tree, 1))
      ctx.addIssue({
        code: "custom",
        message: "Reduce the expanded tree to at most 200 nodes and 12 levels.",
      });
    return tree;
  }, schema);
}

function json<T extends z.ZodType>(schema: T) {
  return z.preprocess((value: z.input<T> | string, ctx) => {
    if (typeof value !== "string") return value;
    try {
      return JSON.parse(value) as unknown;
    } catch {
      ctx.addIssue({ code: "custom", message: "Send valid JSON without code fences." });
      return z.NEVER;
    }
  }, schema);
}

const layout = json(
  z.strictObject({ background: HomeWidgetPaint.default("card"), tree: boundedTree(inputNode) }),
);
export const HomeWidgetInput = z.union([
  z.strictObject({ layout: z.null(), summary: summary.optional(), expires_at: instant.optional() }),
  z.strictObject({
    summary,
    layout,
    expires_at: instant,
    later: json(
      z.array(z.strictObject({ at: instant, layout, summary: summary.optional() })).max(7),
    ).optional(),
  }),
]);
export type HomeWidgetInput = z.input<typeof HomeWidgetInput>;

export const HomeWidgetFrame = z
  .strictObject({
    at: instant,
    summary,
    background: HomeWidgetPaint,
    tree: boundedTree(node),
  })
  .refine(
    (frame) => new TextEncoder().encode(JSON.stringify(frame)).byteLength <= 24 * 1024,
    "Shorten the text or drawing to fit 24 KiB per expanded frame.",
  );
export type HomeWidgetFrame = z.infer<typeof HomeWidgetFrame>;
