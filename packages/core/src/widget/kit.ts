/**
 * Widget design system: the Quiet skin on the bot's paper. Content is fills and hairlines, never
 * boxes or lift; type, radii and colours come only from the app's tokens.
 */
export const WIDGET_KIT_CSS = `
/* The widget sits on the bot's paper, where the app's hairline --border vanishes in dark. Its body
   starts 8px under the title row the app draws above it. */
:root { --border: var(--outline); --kit-font: -apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", Roboto, "Helvetica Neue", sans-serif; }
* { box-sizing: border-box; }
body {
  display: flow-root; margin: 0; padding: 8px 16px 16px; background: transparent; color: var(--foreground);
  font: var(--type-body-weight) var(--type-body-size) / var(--type-body-leading) var(--kit-font);
  letter-spacing: var(--type-body-tracking); -webkit-font-smoothing: antialiased;
}
h1, h2, h3, h4 { margin: 0 0 8px; overflow-wrap: anywhere; }
h1 { font: var(--type-shelf-title-weight) var(--type-shelf-title-size) / var(--type-shelf-title-leading) var(--kit-font); letter-spacing: var(--type-shelf-title-tracking); }
h2 { font: var(--type-question-weight) var(--type-question-size) / var(--type-question-leading) var(--kit-font); letter-spacing: var(--type-question-tracking); }
h3, h4 { font: var(--type-title-weight) var(--type-title-size) / var(--type-title-leading) var(--kit-font); letter-spacing: var(--type-title-tracking); }
p, ul, ol, blockquote, pre, dl, figure, table { margin: 0 0 16px; }
:is(h1, h2, h3, h4, p, ul, ol, blockquote, pre, dl, figure, table, .scroll):last-child { margin-bottom: 0; }
.stack > *, .card > *, .row > *, .grid > *, .rail > *, section[data-tab] > * { margin-bottom: 0; }
ul { padding-inline-start: 20px; }
li + li { margin-top: 4px; }
a { color: var(--foreground); text-underline-offset: 3px; }
strong { font-weight: 600; }
small, .muted { color: var(--muted-foreground); }
small { font: var(--type-meta-weight) var(--type-meta-size) / var(--type-meta-leading) var(--kit-font); }
code, pre { font: var(--type-mono-weight) var(--type-mono-size) / var(--type-mono-leading) ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
:not(pre) > code { padding: 1px 4px; border-radius: var(--corner-chip); background: var(--chat-bot-fill); }
pre { padding: 12px; border-radius: var(--corner-row); background: var(--chat-bot-fill); white-space: pre-wrap; overflow-wrap: anywhere; }
blockquote { padding-inline-start: 12px; border-inline-start: 2px solid var(--outline); color: var(--muted-foreground); }
hr { border: 0; border-top: 1px solid var(--border); margin: 16px 0; }
img, video { display: block; max-width: 100%; height: auto; border-radius: var(--corner-card); }
audio { max-width: 100%; }
button { font: inherit; color: inherit; cursor: pointer; }
:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
/* A scrolling box clips anything drawn outside it, so focus rings inside one sit inside. */
:is(.scroll, .tabs) :focus-visible { outline-offset: -2px; }

/* Layout */
.stack { display: flex; flex-direction: column; gap: 16px; }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: 12px; }
.grid:has(> .stat) { grid-template-columns: repeat(auto-fit, minmax(min(100%, 136px), 1fr)); gap: 16px 12px; }
.grid:has(> :nth-child(2):last-child) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.scroll { max-width: 100%; overflow-x: auto; }
.rail {
  display: grid; grid-auto-flow: column; grid-auto-columns: min(240px, 72%); gap: 12px; overflow-x: auto;
  margin-inline: -16px; padding-inline: 16px; scroll-padding-inline: 16px; scroll-snap-type: x mandatory;
  overscroll-behavior-x: contain; scrollbar-width: none;
}
.rail > * { scroll-snap-align: start; min-width: 0; }
.rail .media img, .rail .media video { aspect-ratio: 4 / 3; }

/* Surfaces */
.card {
  display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 16px;
  border-radius: var(--corner-card); background: var(--chat-bot-fill); color: var(--foreground);
}
.card .card { padding: 0; background: none; }
.card > .media:first-child { margin: -16px -16px 0; }
.card > .media:first-child img, .card > .media:first-child video { border-end-start-radius: 0; border-end-end-radius: 0; }
.badge {
  display: inline-flex; align-items: center; gap: 6px; width: fit-content; min-height: 24px; padding: 0 8px;
  border-radius: var(--corner-chip); background: var(--chat-bot-fill); color: var(--foreground);
  font: var(--type-author-weight) var(--type-author-size) / var(--type-author-leading) var(--kit-font);
}
.card .badge { background: var(--chat-bot); }
.badge[data-tone]::before { content: ""; flex: none; width: 6px; height: 6px; border-radius: var(--corner-pill); background: var(--foreground); }
.badge[data-tone="success"]::before { background: var(--success); }
.badge[data-tone="warning"]::before { background: var(--warning); }
.badge[data-tone="destructive"]::before { background: var(--destructive); }

/* Controls */
.button {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 16px;
  border: 0; border-radius: var(--corner-pill); background: var(--primary); color: var(--primary-foreground);
  font: var(--type-capsule-weight) var(--type-capsule-size) / var(--type-capsule-leading) var(--kit-font);
  text-decoration: none; transition: opacity var(--duration-hover) var(--motion-ease);
}
.button:hover { opacity: 0.85; }
.button.secondary { background: var(--chat-bot-fill); color: var(--foreground); }
.card .button.secondary { background: var(--chat-bot); }
.button:disabled { opacity: 0.5; cursor: default; }
/* The app's segmented control: a 36px track painted on the content box only, so each 44px
   tab reaches into the padding (which a scrolling box does not clip) while its 32px segment sits
   2px inside the track. */
.tabs {
  display: flex; width: fit-content; max-width: 100%; gap: 2px; padding: 4px 2px; overflow-x: auto; scrollbar-width: none;
  border-radius: var(--corner-pill); background: var(--chat-bot-fill); background-clip: content-box;
}
.tabs button[role="tab"] {
  position: relative; isolation: isolate; flex: 0 0 auto; min-width: 44px; min-height: 44px; margin-block: -4px; padding: 0 14px;
  border: 0; background: none;
  color: var(--muted-foreground); font: var(--type-capsule-weight) var(--type-capsule-size) / var(--type-capsule-leading) var(--kit-font);
}
.tabs button[role="tab"]::before { content: ""; position: absolute; inset: 6px 0; z-index: -1; border-radius: var(--corner-pill); }
.tabs button[role="tab"][aria-selected="true"] { color: var(--foreground); }
/* The track is the bot's fill, where muted text keeps 4.5:1; the chosen segment rises as the app's does. */
.tabs button[role="tab"][aria-selected="true"]::before { background: var(--surface); box-shadow: var(--elevation-bubble); }
[data-theme="dark"] .tabs button[role="tab"][aria-selected="true"]::before { background: var(--option-ring); }
.tabs button[role="tab"]:focus-visible { outline: none; }
.tabs button[role="tab"]:focus-visible::before { outline: 2px solid var(--ring); }
[data-kit~="tabs"] { display: flex; flex-direction: column; gap: 12px; }

/* Data */
.stat { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.card.stat { padding: 0; background: none; }
.stat .label { order: -1; overflow-wrap: anywhere; color: var(--muted-foreground); font: var(--type-meta-weight) var(--type-meta-size) / var(--type-meta-leading) var(--kit-font); }
.stat .value {
  font: var(--type-shelf-title-weight) var(--type-shelf-title-size) / var(--type-shelf-title-leading) var(--kit-font);
  letter-spacing: var(--type-shelf-title-tracking); font-variant-numeric: tabular-nums; overflow-wrap: anywhere;
}
.stat small { overflow-wrap: anywhere; }
dl {
  display: grid; grid-template-columns: fit-content(40%) minmax(0, 1fr); width: 100%; container: kit-facts / inline-size;
  font: var(--type-row-name-weight) var(--type-row-name-size) / var(--type-row-name-leading) var(--kit-font);
}
dt, dd { margin: 0; padding-block: 8px; border-top: 1px solid var(--border); overflow-wrap: anywhere; }
dt:first-of-type, dt:first-of-type + dd { padding-top: 0; border-top: 0; }
dl:last-child > dt:last-of-type, dl:last-child > dt:last-of-type + dd { padding-bottom: 0; }
dt { padding-inline-end: 16px; color: var(--muted-foreground); }
/* In a narrow card a term sits above its value instead of splitting words across two columns. */
@container kit-facts (max-width: 260px) {
  dt, dd { grid-column: 1 / -1; }
  dt { padding-bottom: 0; padding-inline-end: 0; }
  dd { padding-top: 0; border-top: 0; }
}
ol:not([start], .timeline) { padding: 0; list-style: none; counter-reset: kit-step; }
ol:not([start], .timeline) > li { position: relative; min-height: 24px; padding-inline-start: 36px; counter-increment: kit-step; }
ol:not([start], .timeline) > li + li { margin-top: 16px; }
ol:not([start], .timeline) > li::before {
  content: counter(kit-step); position: absolute; inset-inline-start: 0; top: 0; display: grid; place-items: center;
  width: 24px; height: 24px; border-radius: var(--corner-pill); background: var(--chat-bot-fill);
  font: var(--type-label-weight) var(--type-label-size) / 1 var(--kit-font); font-variant-numeric: tabular-nums;
}
ol:not([start], .timeline) > li:not(:last-child)::after {
  content: ""; position: absolute; inset-inline-start: 12px; top: 28px; bottom: -12px; width: 1px; background: var(--border);
}
/* A day hour by hour: times in one column, a dot per event joined by a line, transit hollow. */
.timeline { display: grid; grid-template-columns: auto 10px minmax(0, 1fr); gap: 16px 12px; padding: 0; list-style: none; }
.timeline > li { position: relative; display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; margin: 0; }
.timeline > li > *, .timeline > li::before, .timeline > li::after { grid-row: 1; }
.timeline .time {
  grid-column: 1; white-space: nowrap;
  font: var(--type-row-name-weight) var(--type-row-name-size) / var(--type-row-name-leading) var(--kit-font); letter-spacing: var(--type-row-name-tracking); font-variant-numeric: tabular-nums;
}
.timeline > li::before {
  content: ""; box-sizing: border-box; grid-column: 2; width: 10px; height: 10px; margin-top: 5px;
  border: 2px solid var(--foreground); border-radius: var(--corner-pill); background: var(--foreground);
}
.timeline > li[data-kind="transit"]::before { background: none; }
.timeline > li:not(:last-child)::after {
  content: ""; grid-column: 2; justify-self: center; width: 2px; margin: 19px 0 -17px; border-radius: var(--corner-pill); background: var(--border);
}
.timeline > li > span:last-child { grid-column: 3; display: flex; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
.timeline strong { font: var(--type-title-weight) var(--type-title-size) / var(--type-title-leading) var(--kit-font); letter-spacing: var(--type-title-tracking); }
/* A filled share of a full-width track, as a chart bar draws it. */
.track { position: relative; height: var(--size-share-bar); border-radius: var(--corner-pill); background: var(--chat-bot-fill); }
.card .track { background: var(--chat-bot); }
.track::before {
  content: ""; position: absolute; inset-block: 0; inset-inline-start: 0; width: calc(min(var(--kit-value, 0), 1) * 100%);
  border-radius: inherit; background: var(--foreground);
}
/* An optional marker on the track, such as the spend planned to date. */
.track[data-mark]::after {
  content: ""; position: absolute; top: -4px; inset-inline-start: calc(min(var(--kit-mark, 0), 1) * 100%);
  width: 6px; height: 16px; margin-inline-start: -3px; border: 2px solid var(--chat-bot); border-radius: var(--corner-pill); background: var(--muted-foreground);
}
.card .track[data-mark]::after { border-color: var(--chat-bot-fill); }
.meter { display: flex; flex-direction: column; gap: 8px; }
.meter + .meter { margin-top: 8px; }
.meter > strong { overflow-wrap: anywhere; font: var(--type-title-weight) var(--type-title-size) / var(--type-title-leading) var(--kit-font); letter-spacing: var(--type-title-tracking); }
.meter-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; margin-top: -4px; font-variant-numeric: tabular-nums; }
.meter-head .value { font: var(--type-shelf-title-weight) var(--type-shelf-title-size) / var(--type-shelf-title-leading) var(--kit-font); letter-spacing: var(--type-shelf-title-tracking); }
.meter-head small:last-child { margin-inline-start: auto; }
/* Read-only task lists: a native disabled checkbox drawn as an ink circle, done items muted. */
.tasks { padding: 0; list-style: none; }
.tasks > li + li { margin-top: 12px; }
.task { display: flex; align-items: flex-start; gap: 12px; }
.task > div { min-width: 0; overflow-wrap: anywhere; }
.task > input {
  appearance: none; flex: none; width: var(--size-section-icon); height: var(--size-section-icon); margin: 2px 0 0;
  border: var(--size-selected-ring) solid var(--muted-foreground); border-radius: var(--corner-pill); background: none; opacity: 1;
}
.task > input:checked {
  border: 0; background: var(--foreground);
  -webkit-mask: var(--kit-check) center / 100% no-repeat; mask: var(--kit-check) center / 100% no-repeat;
}
.task:has(> input:checked) > div { color: var(--muted-foreground); }
:root { --kit-check: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3E%3Cmask id='m'%3E%3Crect width='20' height='20' fill='white'/%3E%3Cpath d='M6 10.5l2.5 2.5L14 7.5' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/mask%3E%3Crect width='20' height='20' mask='url(%23m)'/%3E%3C/svg%3E"); }
.checklist { display: flex; flex-direction: column; gap: 8px; }
.checklist > .tasks { margin-top: 8px; }
.checklist-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.checklist-head strong { min-width: 0; overflow-wrap: anywhere; font: var(--type-title-weight) var(--type-title-size) / var(--type-title-leading) var(--kit-font); letter-spacing: var(--type-title-tracking); }
.checklist-head small { flex: none; font-variant-numeric: tabular-nums; }
table {
  width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums;
  font: var(--type-row-name-weight) var(--type-row-name-size) / var(--type-row-name-leading) var(--kit-font);
}
th, td { padding: 8px 12px; text-align: start; vertical-align: top; border-bottom: 1px solid var(--border); }
:is(th, td):first-child { padding-inline-start: 0; }
:is(th, td):last-child { padding-inline-end: 0; }
tbody tr:last-child > * { border-bottom: 0; }
th { color: var(--muted-foreground); font: var(--type-author-weight) var(--type-author-size) / var(--type-author-leading) var(--kit-font); }
tbody th { color: var(--foreground); font: inherit; }
.scroll thead th { white-space: nowrap; }
caption { padding-bottom: 8px; text-align: start; color: var(--muted-foreground); font: var(--type-meta-weight) var(--type-meta-size) / var(--type-meta-leading) var(--kit-font); }
:is(th, td).end { text-align: end; }
th:has(> button.kit-sort) { padding-block: 0; }
th > button.kit-sort {
  display: inline-flex; align-items: center; gap: 4px; min-width: 24px; min-height: 44px; padding: 0;
  border: 0; background: transparent; color: inherit; font: inherit; text-align: inherit;
}
/* A table that scrolls has room for full-size targets; one that does not keeps its old width. */
.scroll th > button.kit-sort { min-width: 44px; }
th[aria-sort="ascending"] > button.kit-sort::after { content: "↑"; }
th[aria-sort="descending"] > button.kit-sort::after { content: "↓"; }
th[aria-sort="ascending"], th[aria-sort="descending"] { color: var(--foreground); }

/* Options aligned criterion by criterion; rows that read the same for all sit apart, muted. */
.compare { container: kit-compare / inline-size; }
.compare table { table-layout: fixed; }
.compare thead th:first-child { width: 30%; }
.compare thead th + th { color: var(--foreground); font: var(--type-title-weight) var(--type-title-size) / var(--type-title-leading) var(--kit-font); letter-spacing: var(--type-title-tracking); }
.compare :is(th, td) { overflow-wrap: anywhere; }
.compare tbody th { color: var(--muted-foreground); }
.compare-same tr:first-child > * { padding-top: 16px; border-top: 1px solid var(--border); }
.compare-same td { color: var(--muted-foreground); }
.compare-option { display: none; }
/* With three options on a phone, each criterion becomes a heading over one line per option. */
@container kit-compare (max-width: 440px) {
  .compare[data-options="3"] :is(table, tbody, tr, th, td) { display: block; }
  .compare[data-options="3"] thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .compare[data-options="3"] tr { padding-block: 8px; border-bottom: 1px solid var(--border); }
  .compare[data-options="3"] tbody:last-child tr:last-child { padding-bottom: 0; border-bottom: 0; }
  .compare[data-options="3"] tbody:first-child tr:first-child { padding-top: 0; }
  .compare[data-options="3"] :is(th, td) { padding: 4px 0; border: 0; }
  .compare[data-options="3"] tbody th { color: var(--foreground); font: var(--type-title-weight) var(--type-title-size) / var(--type-title-leading) var(--kit-font); letter-spacing: var(--type-title-tracking); }
  .compare[data-options="3"] td { display: flex; justify-content: space-between; gap: 12px; }
  .compare[data-options="3"] .compare-option { display: block; min-width: 0; color: var(--muted-foreground); }
  .compare[data-options="3"] .compare-option + span { text-align: end; }
}

/* Charts */
.kit-chart {
  display: grid; grid-template-columns: fit-content(30%) minmax(0, 1fr) fit-content(30%); gap: 8px 12px; align-items: center; width: 100%; margin: 0;
  container: kit-chart / inline-size;
  font: var(--type-meta-weight) var(--type-meta-size) / var(--type-meta-leading) var(--kit-font); font-variant-numeric: tabular-nums;
}
.kit-chart-legend { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 4px 16px; color: var(--muted-foreground); }
.kit-chart-legend span::before { content: ""; display: inline-block; border-radius: var(--corner-pill); background: var(--foreground); }
.kit-chart-legend span { min-width: 0; overflow-wrap: anywhere; }
.kit-chart-legend span::before { width: 8px; height: 8px; margin-inline-end: 6px; vertical-align: 1px; }
.kit-chart-legend span + span::before { background: var(--muted-foreground); }
.kit-chart-row { display: contents; }
.kit-chart-row > :first-child { grid-column: 1; overflow-wrap: anywhere; }
.kit-chart-row:has(> .kit-chart-bar + .kit-chart-bar) > :first-child { grid-row: span 2; }
/* Each bar fills a full-width track, so lengths compare across rows, and its value ends the row. */
.kit-chart-bar { grid-column: 2 / -1; display: grid; grid-template-columns: subgrid; align-items: center; min-width: 0; }
.kit-chart-bar + .kit-chart-bar { margin-top: -6px; }
.kit-chart-bar::before, .kit-chart-bar::after { content: ""; grid-area: 1 / 1 / 2 / -2; height: var(--size-share-bar); border-radius: var(--corner-pill); }
.kit-chart-bar::before { background: var(--chat-bot-fill); }
.card .kit-chart-bar::before { background: var(--chat-bot); }
.kit-chart-bar::after { justify-self: start; width: calc(var(--kit-chart-value) * 100%); background: var(--foreground); }
.kit-chart-bar > span { grid-area: 1 / -2 / 2 / -1; min-width: 0; overflow-wrap: anywhere; text-align: end; }
.kit-chart-bar + .kit-chart-bar::after { background: var(--muted-foreground); }
.kit-chart-bar + .kit-chart-bar > span { color: var(--muted-foreground); }
/* In a narrow card each label sits above its bars, so the tracks keep the full width. */
@container kit-chart (max-width: 320px) {
  .kit-chart-row > :first-child, .kit-chart-bar { grid-column: 1 / -1; grid-row: auto; }
  .kit-chart-bar + .kit-chart-bar, .kit-chart-row > :first-child + .kit-chart-bar { margin-top: -6px; }
}
.kit-line { display: flex; flex-direction: column; gap: 8px; margin: 0; font: var(--type-meta-weight) var(--type-meta-size) / var(--type-meta-leading) var(--kit-font); font-variant-numeric: tabular-nums; }
.kit-line-head { overflow-wrap: anywhere; font: var(--type-shelf-title-weight) var(--type-shelf-title-size) / var(--type-shelf-title-leading) var(--kit-font); letter-spacing: var(--type-shelf-title-tracking); }
.kit-line-plot { position: relative; height: 120px; margin: 6px 0; border-bottom: 1px solid var(--border); }
.kit-line-plot svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; color: var(--foreground); }
.kit-line-area { fill: currentColor; fill-opacity: 0.06; }
.kit-line-plot polyline { fill: none; stroke: var(--foreground); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.kit-line-plot polyline + polyline { stroke: var(--muted-foreground); stroke-dasharray: 4 4; }
.kit-line-dot { position: absolute; width: 10px; height: 10px; margin: -5px; border: 2px solid var(--chat-bot); border-radius: var(--corner-pill); background: var(--foreground); }
.kit-line-axis { display: flex; justify-content: space-between; gap: 12px; color: var(--muted-foreground); }
.kit-line-axis span { min-width: 0; overflow-wrap: anywhere; }
.kit-line-axis span:last-child { text-align: end; }

/* Media and rows */
figure { margin: 0 0 16px; }
.media img, .media video { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; background: var(--chat-bot-fill); }
.media figcaption { margin-top: 8px; color: var(--muted-foreground); font: var(--type-meta-weight) var(--type-meta-size) / var(--type-meta-leading) var(--kit-font); }
figcaption a, .muted a { color: inherit; }

.item {
  display: grid; grid-template-columns: auto minmax(0, 1fr) fit-content(40%); align-items: center; gap: 12px; width: 100%;
  min-height: 56px; padding-block: 8px; color: inherit; text-decoration: none; container: kit-item / inline-size;
}
.item + .item { border-top: 1px solid var(--border); }
.item > img { width: var(--size-link-thumb); height: var(--size-link-thumb); object-fit: cover; border-radius: var(--corner-row); background: var(--chat-bot-fill); }
.item > :not(img):first-child { grid-column: 1 / 3; }
.item > span { display: flex; flex-direction: column; min-width: 0; }
.item strong { font: var(--type-title-weight) var(--type-title-size) / var(--type-title-leading) var(--kit-font); letter-spacing: var(--type-title-tracking); overflow-wrap: anywhere; }
.item small { overflow-wrap: anywhere; }
.item > .value { overflow-wrap: anywhere; font: var(--type-row-name-weight) var(--type-row-name-size) / var(--type-row-name-leading) var(--kit-font); font-variant-numeric: tabular-nums; text-align: end; }
/* In a narrow card the value moves under the title, so the title keeps its width. */
@container kit-item (max-width: 280px) {
  .item > img { grid-row: span 2; align-self: start; }
  .item > span { grid-column: 2 / -1; }
  .item > .value { text-align: start; }
}
a.item:hover strong { text-decoration: underline; text-decoration-color: var(--outline); text-underline-offset: 3px; }

[hidden] { display: none !important; }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } .rail { scroll-snap-type: none; } }
`;

/**
 * Tangow-owned behaviours for kit markup, so a widget declares tabs, sorting and charts instead of
 * shipping its own script. Each enhancement starts from readable static HTML and leaves it as is
 * when the markup does not fit, so previews (which run no script) and older pages still read.
 * Text comes only from the page, through textContent, and no copy of ours is added.
 */
export const WIDGET_KIT_SCRIPT = `<script>
document.addEventListener("DOMContentLoaded", () => {
  let count = 0;
  const uid = (prefix) => "kit-" + prefix + "-" + ++count;
  const number = (text) => {
    // A clock reading (25:40, 1:02:03) counts in its smallest unit, so times compare and sort.
    const time = /^(\\d+):([0-5]\\d)(?::([0-5]\\d))?$/.exec(text.trim());
    if (time) return time.slice(1).filter(Boolean).reduce((total, part) => total * 60 + Number(part), 0);
    // A sign may come before a currency symbol (-$50) or after it ($-50), not both.
    const match = /^([+-]?)[^\\p{L}\\d.+-]*([+-]?[\\d.,\\s\\u00a0\\u202f]*\\d)(?:[^\\p{L}\\d.,][^\\d]*)?$/u
      .exec(text.trim().replace(/\\u2212/g, "-"));
    if (!match || (match[1] && /^[+-]/.test(match[2]))) return null;
    let value = (match[1] + match[2]).replace(/[\\s\\u00a0\\u202f]/g, "");
    if (/^[+-]?\\d{1,3}(,\\d{3})+(\\.\\d+)?$/.test(value)) value = value.replace(/,/g, "");
    else if (/^[+-]?\\d+,\\d+$/.test(value)) value = value.replace(",", ".");
    return /^[+-]?(\\d+(\\.\\d+)?|\\.\\d+)$/.test(value) ? Number(value) : null;
  };
  /** A cell's number: its data-value when the text is formatted or abbreviated, else its text. */
  const read = (cell) => {
    const raw = cell?.getAttribute("data-value")?.trim();
    if (raw) return Number.isFinite(Number(raw)) ? Number(raw) : null;
    return number(cell?.textContent ?? "");
  };
  const enhance = (token, apply) => {
    for (const element of document.querySelectorAll('[data-kit~="' + token + '"]')) {
      try { apply(element); } catch {}
    }
  };
  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  // A table that is itself a tab panel moves into a wrapper, so it keeps its table role and its
  // chart stays in the panel with it.
  for (const table of document.querySelectorAll('[data-kit~="tabs"] > table[data-tab]')) {
    const panel = element("div", "stack");
    panel.setAttribute("data-tab", table.getAttribute("data-tab"));
    table.removeAttribute("data-tab");
    table.before(panel);
    panel.append(table);
  }

  enhance("chart", (table) => {
    const line = table.getAttribute("data-type") === "line";
    const head = table.tHead?.rows[0];
    const rows = [...(table.tBodies[0]?.rows ?? [])];
    const series = [];
    for (let column = 1; head && column < head.cells.length && series.length < 2; column++) {
      const texts = rows.map((row) => row.cells[column]?.textContent.trim() ?? "");
      const values = rows.map((row) => read(row.cells[column]));
      if (values.every((value) => value !== null && (line || value >= 0))) {
        series.push({ name: head.cells[column].textContent.trim(), texts, values });
      } else if (line && series.length === 0) {
        // A line leads with its first column; charting a later one instead would misname the data.
        break;
      }
    }
    const all = series.flatMap((serie) => serie.values);
    const max = Math.max(...all);
    const min = Math.min(...all);
    const flat = series.every((serie) => Math.max(...serie.values) === Math.min(...serie.values));
    if (rows.length < (line ? 2 : 1) || series.length === 0 || (line ? flat : !(max > 0))) {
      // A table meant to stay hidden scrolls inside its own box when it shows instead.
      if (table.hidden && !table.parentElement?.classList.contains("scroll")) {
        const box = element("div", "scroll");
        table.before(box);
        box.append(table);
      }
      table.hidden = false;
      return;
    }
    const labels = rows.map((row) => row.cells[0]?.textContent.trim() ?? "");
    const chart = element("figure", line ? "kit-line" : "kit-chart");
    if (table.hidden) {
      const caption = table.caption?.textContent.trim();
      const points = labels.map((label, i) =>
        label + ": " + series.map((serie) => serie.name + " " + serie.texts[i]).join(", "));
      chart.setAttribute("role", "img");
      chart.setAttribute("aria-label", [caption, ...points].filter(Boolean).join(". "));
    } else {
      chart.setAttribute("aria-hidden", "true");
    }
    const last = labels.length - 1;
    if (line) {
      // The latest point leads, in the author's own words; the axis below names its row.
      chart.append(element("div", "kit-line-head", series[0].texts[last]));
    }
    // With its table hidden, the chart names its series itself.
    if (series.length > 1 || table.hidden) {
      const legend = element("div", "kit-chart-legend");
      legend.append(...series.map((serie) => element("span", "", serie.name)));
      chart.append(legend);
    }
    if (line) {
      const rtl = getComputedStyle(table.parentElement ?? document.body).direction === "rtl";
      const x = (i) => (rtl ? 100 - (i / last) * 100 : (i / last) * 100);
      const y = (value) => 100 - ((value - min) / (max - min)) * 100;
      const plot = element("div", "kit-line-plot");
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 100 100");
      svg.setAttribute("preserveAspectRatio", "none");
      // A faint area under the first series, from the line down to the baseline.
      const area = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
      area.setAttribute("class", "kit-line-area");
      const ends = x(last) + ",100 " + x(0) + ",100";
      area.setAttribute("points", series[0].values.map((value, i) => x(i) + "," + y(value)).join(" ") + " " + ends);
      svg.append(area);
      for (const serie of series) {
        const polyline = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
        polyline.setAttribute("points", serie.values.map((value, i) => x(i) + "," + y(value)).join(" "));
        svg.append(polyline);
      }
      const dot = element("span", "kit-line-dot");
      dot.style.left = x(last) + "%";
      dot.style.top = y(series[0].values[last]) + "%";
      plot.append(svg, dot);
      const axis = element("div", "kit-line-axis");
      axis.append(element("span", "", labels[0]), element("span", "", labels[last]));
      chart.append(plot, axis);
    } else {
      labels.forEach((label, i) => {
        const group = element("div", "kit-chart-row");
        group.append(element("div", "", label));
        for (const serie of series) {
          const bar = element("div", "kit-chart-bar");
          bar.append(element("span", "", serie.texts[i]));
          bar.style.setProperty("--kit-chart-value", String(serie.values[i] / max));
          group.append(bar);
        }
        chart.append(group);
      });
    }
    table.before(chart);
  });

  enhance("tabs", (root) => {
    const panels = [...root.children].filter((child) => child.getAttribute("data-tab")?.trim());
    if (panels.length < 2) return;
    const list = element("div", "tabs");
    list.setAttribute("role", "tablist");
    if (root.hasAttribute("aria-label")) list.setAttribute("aria-label", root.getAttribute("aria-label"));
    const tabs = panels.map((panel) => {
      const tab = element("button", "", panel.getAttribute("data-tab").trim());
      tab.type = "button";
      tab.id = uid("tab");
      if (!panel.id) panel.id = uid("panel");
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", panel.id);
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      panel.tabIndex = 0;
      return tab;
    });
    const select = (index, focus) => {
      tabs.forEach((tab, i) => {
        tab.setAttribute("aria-selected", String(i === index));
        tab.tabIndex = i === index ? 0 : -1;
        panels[i].hidden = i !== index;
      });
      if (focus) tabs[index].focus();
    };
    tabs.forEach((tab, i) => {
      tab.addEventListener("click", () => select(i));
      tab.addEventListener("keydown", (event) => {
        const last = tabs.length - 1;
        const next = i === last ? 0 : i + 1;
        const previous = i === 0 ? last : i - 1;
        const rtl = getComputedStyle(list).direction === "rtl";
        const target = { ArrowRight: rtl ? previous : next, ArrowLeft: rtl ? next : previous, Home: 0, End: last }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        select(target, true);
      });
    });
    list.append(...tabs);
    root.prepend(list);
    select(0);
  });

  enhance("sort", (table) => {
    const head = table.tHead?.rows[0];
    const body = table.tBodies[0];
    if (!head || !body) return;
    const cells = [...head.cells];
    cells.forEach((cell, column) => {
      const button = element("button", "kit-sort");
      button.type = "button";
      button.append(...cell.childNodes);
      cell.append(button);
      cell.setAttribute("aria-sort", "none");
      button.addEventListener("click", () => {
        const rows = [...body.rows].map((row) => {
          const value = read(row.cells[column]);
          const text = row.cells[column]?.textContent.trim() ?? "";
          return { row, text, value, empty: text === "" && value === null };
        });
        const numeric = rows.every((item) => item.empty || item.value !== null);
        const current = cell.getAttribute("aria-sort");
        const order = current === "none" ? (numeric ? "descending" : "ascending")
          : current === "ascending" ? "descending" : "ascending";
        const sign = order === "ascending" ? 1 : -1;
        rows.sort((a, b) => {
          if (a.empty || b.empty) return a.empty - b.empty;
          return sign * (numeric ? a.value - b.value : a.text.localeCompare(b.text, undefined, { numeric: true }));
        });
        for (const other of cells) other.setAttribute("aria-sort", "none");
        cell.setAttribute("aria-sort", order);
        body.append(...rows.map((item) => item.row));
      });
    });
  });
});
</script>`;
