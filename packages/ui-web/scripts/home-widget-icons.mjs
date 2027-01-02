// Run from the workspace with pnpm exec tsx packages/ui-web/scripts/home-widget-icons.mjs
import { copyFile, writeFile } from "node:fs/promises";
import { HomeWidgetIconName } from "@tangow/contracts";
import svgpath from "svgpath";

function path([tag, p]) {
  if (p.transform) throw new Error("Unsupported transform");
  switch (tag) {
    case "path":
      return p.d;
    case "line":
      return `M${p.x1} ${p.y1}L${p.x2} ${p.y2}`;
    case "polyline":
    case "polygon":
      return `M${p.points}${tag === "polygon" ? "Z" : ""}`;
    case "circle": {
      const r = Number(p.r);
      const arc = `a${r} ${r} 0 1 0`;
      return `M${p.cx - r} ${p.cy}${arc} ${2 * r} 0${arc} ${-2 * r} 0Z`;
    }
    case "rect": {
      const { x, y, width, height, rx } = p;
      const r = Number(rx);
      const w = width - 2 * r,
        h = height - 2 * r;
      const arc = `a${r} ${r} 0 0 1`;
      return `M${Number(x) + r} ${y}h${w}${arc} ${r} ${r}v${h}${arc} ${-r} ${r}h${-w}${arc} ${-r} ${-r}v${-h}${arc} ${r} ${-r}Z`;
    }
    default:
      throw new Error(`Unsupported element ${tag}`);
  }
}

const dest = new URL("../../core/src/home-widget/", import.meta.url);
const icons = {};
for (const name of HomeWidgetIconName.options) {
  const { __iconData } = await import(`lucide-react/dist/esm/icons/${name}.mjs`);
  if (__iconData.size !== 24) throw new Error(`Unexpected view box for ${name}`);
  icons[name] = __iconData.node
    .map((element) => {
      const d = svgpath(path(element)).abs().unshort().unarc().round(3);
      if (d.err) throw new Error(`${name} ${d.err}`);
      return d.toString();
    })
    .join(" ");
}
await writeFile(new URL("icons.generated.json", dest), `${JSON.stringify(icons, null, 2)}\n`);
await copyFile(
  new URL(import.meta.resolve("lucide-react/LICENSE")),
  new URL("LICENSE.lucide", dest),
);
