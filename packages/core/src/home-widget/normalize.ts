import { HomeWidgetFrame, HomeWidgetIconName, HomeWidgetInput } from "@tangow/contracts";
import icons from "./icons.generated.json" with { type: "json" };

type Node = NonNullable<ReturnType<typeof HomeWidgetInput.parse>["layout"]>["tree"];
type Primitive = typeof HomeWidgetFrame._input.tree;
type Issue = NonNullable<ReturnType<typeof HomeWidgetInput.safeParse>["error"]>["issues"][number];

function text(
  value: string,
  size: number,
  weight: "regular" | "medium" | "semibold" = "regular",
  color: "foreground" | "muted" = "foreground",
) {
  return { type: "text", frameAlign: "leading", value, size, weight, color } as const;
}

function reduce(node: Node): Primitive {
  const frameAlign =
    node.frameAlign ??
    (node.type === "text" || node.type === "vstack" || node.type === "zstack"
      ? node.align
      : "center");
  switch (node.type) {
    case "stat": {
      const { type, label, value, detail, ...box } = node;
      return {
        ...box,
        type: "vstack",
        frameAlign: box.frameAlign ?? "leading",
        align: "leading",
        spacing: 2,
        children: [
          text(label, 13, "regular", "muted"),
          { ...text(value, 34, "semibold"), tracking: -0.8 },
          ...(detail ? [text(detail, 13, "medium")] : []),
        ],
      };
    }
    case "facts": {
      const { type, items, ...box } = node;
      return {
        ...box,
        type: "hstack",
        frameAlign,
        align: "top",
        spacing: 24,
        children: items.map((item) => ({
          type: "vstack",
          frameAlign: "leading",
          align: "leading",
          spacing: 2,
          children: [
            text(item.label, 12, "regular", "muted"),
            { ...text(item.value, 17, "semibold"), private: item.private ?? false },
          ],
        })),
      };
    }
    case "steps": {
      const { type, items, current, ...box } = node;
      return {
        ...box,
        type: "vstack",
        frameAlign: box.frameAlign ?? "leading",
        align: "leading",
        spacing: 9,
        children: items.map((item, i) => {
          const active = i === current;
          const weight = active ? "semibold" : "regular";
          const tone = active ? "foreground" : "muted";
          return {
            type: "hstack",
            frameAlign: "center",
            spacing: 8,
            children: [
              active
                ? {
                    type: "circle",
                    frameAlign: "center",
                    fill: "foreground",
                    width: 8,
                    height: 8,
                    accent: true,
                  }
                : {
                    type: "circle",
                    frameAlign: "center",
                    stroke: "muted",
                    strokeWidth: 1.5,
                    width: 7,
                    height: 7,
                  },
              text(item.time, 13, weight, tone),
              text(item.title, 13, weight, tone),
            ],
          };
        }),
      };
    }
    case "icon": {
      const { type, name, size, color, weight, ...box } = node;
      const stroke = {
        light: 1.5,
        regular: 2,
        medium: 2.25,
        semibold: 2.5,
        bold: 3,
        heavy: 3.5,
        black: 4,
      }[weight];
      const path: Primitive = {
        type: "path",
        frameAlign: "center",
        d: icons[name],
        viewBox: [24, 24],
        width: size,
        height: size,
        stroke: color,
        strokeWidth: (stroke * size) / 24,
      };
      if (box.width !== undefined || box.height !== undefined || box.padding !== undefined)
        return { ...box, type: "zstack", frameAlign, children: [path] };
      return { ...path, ...box, frameAlign };
    }
    case "vstack":
    case "hstack":
    case "zstack":
      return { ...node, frameAlign, children: node.children.map(reduce) };
    case "rect":
    case "capsule":
    case "circle":
    case "path":
      return node.stroke
        ? { ...node, frameAlign, strokeWidth: node.strokeWidth ?? 2 }
        : { ...node, frameAlign, fill: node.fill ?? "foreground" };
    default:
      return { ...node, frameAlign };
  }
}

function distance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = i - 1;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j]!;
      row[j] = Math.min(above + 1, row[j - 1]! + 1, diagonal + Number(a[i - 1] !== b[j - 1]));
      diagonal = above;
    }
  }
  return row[b.length]!;
}

const DATE_ADVICE =
  "Use an ISO date and time with seconds and Z or an explicit offset such as +02:00.";

function advice(issue: Issue) {
  switch (issue.code) {
    case "unrecognized_keys":
      return `Remove unknown properties ${issue.keys.slice(0, 8).join(", ").slice(0, 128)}.`;
    case "invalid_value": {
      if (issue.path.at(-1) === "name") {
        const input = typeof issue.input === "string" ? issue.input.slice(0, 64).toLowerCase() : "";
        const names = HomeWidgetIconName.options
          .map((name) => ({ name, score: distance(input, name) }))
          .sort((a, b) => a.score - b.score)
          .slice(0, 3)
          .map((x) => x.name);
        return `Use a listed icon such as ${names.join(", ")}.`;
      }
      return `Use one of ${issue.values.join(", ")}.`;
    }
    case "invalid_type":
      if (issue.path.at(-1) === "at" || issue.path.at(-1) === "expires_at") return DATE_ADVICE;
      if (issue.expected === "tuple") return "Use an array of two numbers.";
      return issue.expected === "int"
        ? "Use a whole number."
        : `Provide a value of type ${issue.expected}.`;
    case "invalid_format":
      return issue.format === "datetime" ? DATE_ADVICE : issue.message;
    case "too_small":
    case "too_big": {
      const bound = issue.exact
        ? `exactly ${issue.code === "too_small" ? issue.minimum : issue.maximum}`
        : issue.code === "too_small"
          ? `${issue.inclusive ? "at least" : "more than"} ${issue.minimum}`
          : `at most ${issue.maximum}`;
      const unit =
        issue.origin === "string" ? " characters" : issue.origin === "array" ? " items" : "";
      return `Use ${bound}${unit}.`;
    }
    case "invalid_union":
      if ("options" in issue && issue.options) return `Use one of ${issue.options.join(", ")}.`;
      return issue.message;
    default:
      return issue.message;
  }
}

function describe(issue: Issue, prefix = "") {
  let path = prefix;
  for (const part of issue.path) {
    path += typeof part === "number" ? `[${part}]` : `${path ? "." : ""}${String(part)}`;
  }
  return `${path || "input"}: ${advice(issue)}`;
}

type Result = { frames: HomeWidgetFrame[]; expiresAt: string | null } | { errors: string[] };

export function normalizeHomeWidget(input: unknown, now: Date): Result {
  if (!input || typeof input !== "object" || !("layout" in input) || input.layout === undefined)
    return { errors: ["layout: Provide a layout with a tree or null to clear the widget."] };
  if (input.layout === "null") return normalizeHomeWidget({ ...input, layout: null }, now);
  if (input.layout === null && "later" in input)
    return {
      errors: ["later: Omit later when clearing. Send content when it becomes useful instead."],
    };
  const parsed = HomeWidgetInput.safeParse(input, { reportInput: true });
  if (!parsed.success) {
    const issues = parsed.error.issues.flatMap((issue) =>
      issue.code === "invalid_union" && !issue.path.length
        ? (issue.errors[input.layout === null ? 0 : 1] ?? [issue])
        : [issue],
    );
    return { errors: issues.slice(0, 8).map((issue) => describe(issue)) };
  }
  const data = parsed.data;
  if (data.layout === null) return { frames: [], expiresAt: null };
  const expires = new Date(data.expires_at);
  const errors: string[] = [];
  if (expires <= now) errors.push("expires_at: Choose a time in the future.");
  const frames: HomeWidgetFrame[] = [];
  let previous = now;
  for (const [index, entry] of [
    { at: now.toISOString(), layout: data.layout, summary: data.summary },
    ...(data.later ?? []),
  ].entries()) {
    const prefix = index ? `later[${index - 1}].` : "";
    const at = new Date(entry.at);
    if (index && at >= expires) errors.push(`${prefix}at: Choose a time before expires_at.`);
    else if (index && at.getTime() - previous.getTime() < 5 * 60_000)
      errors.push(
        `${prefix}at: Schedule frames in order at least 5 minutes apart, starting from now.`,
      );
    previous = at;
    const tree = reduce(entry.layout.tree);
    // Text never touches the edge by omission. A zstack may draw up to it.
    if (tree.type === "vstack" || tree.type === "hstack" || tree.type === "text")
      tree.padding ??= 16;
    const frame = HomeWidgetFrame.safeParse({
      at: at.toISOString(),
      summary: entry.summary ?? data.summary,
      background: entry.layout.background,
      tree,
    });
    if (frame.success) frames.push(frame.data);
    else for (const issue of frame.error.issues) errors.push(describe(issue, `${prefix}layout`));
  }
  return errors.length
    ? { errors: errors.slice(0, 8) }
    : { frames, expiresAt: expires.toISOString() };
}
