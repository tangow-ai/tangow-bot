import { readdirSync, readFileSync } from "node:fs";
import { HomeWidgetFrame, HomeWidgetIconName } from "@tangow/contracts";
import { expect, test } from "vitest";
import { normalizeHomeWidget } from "./normalize.js";

const dir = new URL("./corpus/", import.meta.url);
test.each(readdirSync(dir).filter((name) => name.endsWith(".json")))(
  "%s matches the shared format and replays unchanged",
  (file) => {
    const { now, input, expected } = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
    const result = normalizeHomeWidget(input, new Date(now));
    expect(result).toEqual(expected);
    if ("errors" in result) return;
    for (const { at, summary, background, tree } of result.frames) {
      const replay = normalizeHomeWidget(
        { summary, layout: { background, tree }, expires_at: result.expiresAt },
        new Date(at),
      );
      expect(replay).toEqual({
        frames: [{ at, summary, background, tree }],
        expiresAt: result.expiresAt,
      });
    }
  },
);

const now = new Date("2026-03-12T08:00:00Z");
const base = { summary: "Départ", expires_at: "2026-03-12T09:00:00Z" };
function draw(tree: unknown) {
  return normalizeHomeWidget({ ...base, layout: { tree } }, now);
}

test.each([
  { type: "vstack", children: [{ type: "text", value: "Départ" }] },
  { type: "hstack", children: [{ type: "text", value: "Départ" }] },
  { type: "text", value: "Départ" },
])("a root $type keeps its text off the edges unless the bot asks otherwise", (tree) => {
  expect(draw(tree)).toMatchObject({ frames: [{ tree: { padding: 16 } }] });
  expect(draw({ ...tree, padding: 0 })).toMatchObject({ frames: [{ tree: { padding: 0 } }] });
});

test("all listed icons produce paths accepted by the portable format", () => {
  for (const name of HomeWidgetIconName.options) {
    expect(draw({ type: "icon", name }), name).toMatchObject({
      frames: [{ tree: { type: "path", viewBox: [24, 24], d: expect.any(String) } }],
    });
  }
});

test("stored trees require resolved placement throughout and cannot contain shortcuts", () => {
  const frame = { at: now.toISOString(), summary: "Départ", background: "card" };
  const stack = { type: "hstack", frameAlign: "center" };
  for (const tree of [{ type: "spacer" }, { type: "icon", name: "bus", frameAlign: "center" }]) {
    expect(
      HomeWidgetFrame.safeParse({ ...frame, tree: { ...stack, children: [tree] } }).success,
    ).toBe(false);
  }
});

test("accepts stringified layouts and schedules through the eighth frame", () => {
  const layout = JSON.stringify({ tree: { type: "divider" } });
  const schedule = (count: number) =>
    normalizeHomeWidget(
      {
        ...base,
        layout,
        later: JSON.stringify(
          Array.from({ length: count }, (_, i) => ({
            at: new Date(now.getTime() + (i + 1) * 300_000).toISOString(),
            layout,
          })),
        ),
      },
      now,
    );
  expect(schedule(7)).toHaveProperty("frames.length", 8);
  expect(schedule(8)).toMatchObject({ errors: [expect.stringContaining("later:")] });
});

test("the first replacement must be at least five minutes from now", () => {
  const layout = { tree: { type: "spacer" } };
  const result = normalizeHomeWidget(
    { ...base, layout, later: [{ at: "2026-03-12T08:04:59.999Z", layout }] },
    now,
  );
  expect(result).toMatchObject({ errors: [expect.stringContaining("later[0].at:")] });
});

test("counts the root and every node created by expansion", () => {
  const count = (spacers: number) =>
    draw({
      type: "hstack",
      children: [
        { type: "stat", label: "Porte", value: "A" },
        ...Array(spacers).fill({ type: "spacer" }),
      ],
    });
  expect(count(196)).toHaveProperty("frames");
  expect(count(197)).toMatchObject({ errors: [expect.stringContaining("200 nodes")] });
});

test("counts the depth of expanded rows and stops before parsing unbounded nesting", () => {
  function depth(wrappers: number) {
    let tree: unknown = { type: "steps", items: [{ time: "10:00", title: "Départ" }] };
    for (let i = 0; i < wrappers; i++) tree = { type: "vstack", children: [tree] };
    return draw(tree);
  }
  expect(depth(9)).toHaveProperty("frames");
  for (const n of [10, 10000])
    expect(depth(n)).toMatchObject({ errors: [expect.stringContaining("12 levels")] });
});

test("limits the entire expanded frame to 24 KiB of UTF-8", () => {
  const paths = (extra: number) =>
    draw({
      type: "zstack",
      children: [
        { type: "path", d: "M0 0".padEnd(12000) },
        { type: "path", d: `M0 0${" ".repeat(extra)}` },
        { type: "stat", label: "Étape", value: "Arrivée" },
      ],
    });
  const sample = paths(0);
  if ("errors" in sample) throw new Error(sample.errors.join());
  const remaining = 24 * 1024 - Buffer.byteLength(JSON.stringify(sample.frames[0]));
  expect(paths(remaining)).toHaveProperty("frames");
  expect(paths(remaining + 1)).toMatchObject({ errors: [expect.stringContaining("24 KiB")] });
});

test("accepts compact relative paths and rejects malformed or unsupported drawing commands", () => {
  expect(draw({ type: "path", d: "m.2-.5 1,2 l3 4h1v2c1 2 3 4 5 6q0 1 2 3z" })).toHaveProperty(
    "frames",
  );
  for (const d of [
    "L1 2",
    "M1 2 A1 1 0 0 0 3 4",
    "M0,0,,2 2",
    "M0 0z2",
    "M0 0!",
    "M0 0 H",
    "M0 0 L2 M2 3",
  ]) {
    expect(draw({ type: "path", d }), d).toMatchObject({
      errors: [expect.stringContaining("layout.tree.d:")],
    });
  }
});

test("returns only the first eight corrections with the offending field and a remedy", () => {
  const result = draw({
    type: "vstack",
    children: Array(10).fill({ type: "text", value: "data:image/png,abc" }),
  });
  expect(result).toEqual({
    errors: Array.from(
      { length: 8 },
      (_, i) => `layout.tree.children[${i}].value: Use plain text without markup or links.`,
    ),
  });
});

test("refuses text a phone or the database cannot read, without stalling on long input", () => {
  const refused = (value: string) => {
    expect(draw({ type: "text", value })).toMatchObject({
      errors: [expect.stringContaining("layout.tree.value:")],
    });
  };
  for (const value of ["A\ud800B", "A\0B", "javascript:alert(1)", "a".repeat(1_000_000)])
    refused(value);
  for (const value of ["Data: 3 GB left", "JavaScript: lesson 4", "👩‍👩‍👧 a < b"])
    expect(draw({ type: "text", value }), value).toHaveProperty("frames");
});

test("a stringified null clears like null", () => {
  expect(normalizeHomeWidget({ layout: "null" }, now)).toEqual({ frames: [], expiresAt: null });
});

test("a missing expiry asks for a date", () => {
  expect(
    normalizeHomeWidget({ summary: "Départ", layout: { tree: { type: "spacer" } } }, now),
  ).toEqual({ errors: [expect.stringMatching(/^expires_at: Use an ISO date/)] });
});
