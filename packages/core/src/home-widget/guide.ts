import { HomeWidgetIconName } from "@tangow/contracts";

/** Goes on the `layout` parameter: Claude Code cuts a tool's description at 4,096 characters. */
export const HOME_WIDGET_ICONS = `Icon names: ${HomeWidgetIconName.options.join(" ")}`;

export const HOME_WIDGET_GUIDE = `Give the widget a look drawn from its subject. Fall back to text on a plain card.
Make the main fact readable in one second in light and dark mode.
Keep drawings clear of text.

Composition, colour and drawing are yours. Be bold, within these limits:
* Margins: text stays 16 pt from every edge. The root's \`padding\` defaults to 16. For a drawing or colored band that reaches the edges, use a zstack (no default) or \`padding\` 0, and pad the text inside.
* Amount: one main fact, then at most 4 short lines. With more, keep those that matter now and count the rest ("+3").
* Sizes: three at most. Main fact 28 or more, lines 13–17, details 11–12. Never under 11.
* Spacing: closer means related. 4 inside a pair, 8 between lines, 12–16 between groups.
* Alignment: one left edge. Put amounts in a column, aligned right with the same \`width\`.
* Balance: fill the height, with \`height\` "fill" and spacers between groups. With little to say, enlarge it rather than leave a small block in an empty card.

338–364 × 158–170 pt, rounded corners. Overflow clips. No scrolling or interaction. Plain text only, no links or markup.
Send \`layout\`: null if nothing merits showing or what’s shown no longer matters and nothing replaces it. Never draw the empty state.
Otherwise send a short \`summary\` without secrets, \`layout\` {\`background\` (default card), \`tree\`: node} for now and future \`expires_at\`.
Optional \`later\`: up to 7 replacements {\`at\`, \`layout\`, optional \`summary\` (defaults to original)} in order before expiry, ≥5 min apart including now. Use ISO times with seconds and Z or offset.
After expansion: 200 nodes, 12 levels, 24 KiB per frame.

Paint: #RRGGBB or #RRGGBBAA, foreground|muted|card|fill|border|success|warning|destructive, {\`light\`,\`dark\`}, {\`linear\`:[colors],\`from\`:[0,0],\`to\`:[0,1]} or {\`radial\`:[colors],\`center\`:[0.5,0.5],\`radius\`:120}. 2–12 colors, unit points, radius in pt.

Node \`type\`:
* **vstack** (\`align\` leading|center|trailing), **hstack** (top|center|bottom|baseline), both with \`spacing\` 0. **zstack** (center|topLeading|top|topTrailing|leading|trailing|bottomLeading|bottom|bottomTrailing). All take \`children\`, default center.
* **text**: \`value\`, \`size\` 15, \`weight\` regular|light|medium|semibold|bold|heavy|black, \`color\` foreground, \`design\` default|rounded|serif|mono, \`tracking\` 0, \`lines\` 1, \`align\` like vstack (default leading). Shrinks to 80%.
* **icon**: \`name\` listed on the \`layout\` parameter, \`size\` 17, \`weight\`, \`color\`.
* **rect**, **capsule**, **circle** (\`trim\` [0,0.7]), **path**: \`fill\`, \`stroke\`, \`strokeWidth\` 2. Set width and height. Path \`d\` uses M L H V C Q Z either case, \`viewBox\` [100,100] stretches to fit, \`dash\` [4,4].
* **spacer**, **divider**, **progress** (\`value\` 0–1)
* **stat**: \`label\`, \`value\`, optional \`detail\`
* **steps**: \`items\` [{\`time\`,\`title\`}] up to 4, \`current\` index (default 0)
* **facts**: \`items\` [{\`label\`,\`value\`,\`private\`}] side by side

Any node: \`width\`, \`height\` (pt or "fill"), \`padding\` (pt or {\`top\`,\`bottom\`,\`leading\`,\`trailing\`}, omitted sides are 0), \`background\`, \`radius\` clips, \`opacity\`, \`rotate\` degrees, \`offset\` [x,y], \`private\` true hides when locked, \`accent\` true takes the tint (not a color). Never rely on color alone.
\`frameAlign\` (zstack options) places even the root. Defaults to own \`align\` for zstack, vstack and text, leading for stat and steps, otherwise center.`;
