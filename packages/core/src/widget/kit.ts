/**
 * Widget design system: plain document UI on the app's colors, type and spacing, shaped like the
 * shadcn primitives (card, badge, button, tabs) rather than chat chrome. Radii derive from
 * `--radius` as shadcn does; only generic semantic tokens are used.
 */
export const WIDGET_KIT_CSS = `
/* The widget sits on the message surface, where the app's hairline --border vanishes in dark. */
:root { --border: var(--outline); }
* { box-sizing: border-box; }
body {
  display: flow-root; margin: 0; padding: 16px; background: transparent; color: var(--foreground);
  font-family: -apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
  font-size: 15px; line-height: 1.5; letter-spacing: -0.01em;
}
h1, h2, h3, h4 { margin: 0 0 12px; font-weight: 600; line-height: 1.3; letter-spacing: -0.015em; }
h1 { font-size: 22px; }
h2 { font-size: 17px; }
h3, h4 { font-size: 15px; }
p, ul, ol { margin: 0 0 12px; }
:is(h1, h2, h3, h4, p, ul, ol, pre):last-child { margin-bottom: 0; }
ul, ol { padding-inline-start: 24px; }
a { color: var(--foreground); text-underline-offset: 3px; }
small { font-size: 13px; }
pre { margin: 0 0 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
hr { border: 0; border-top: 1px solid var(--border); margin: 16px 0; }
img, video { display: block; max-width: 100%; height: auto; border-radius: calc(var(--radius) - 4px); }
audio { max-width: 100%; }
figure { margin: 0; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; margin: 0 0 12px; }
dl:last-child { margin-bottom: 0; }
dt { color: var(--muted-foreground); }
dd { margin: 0; }
table { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
th, td { padding: 8px 12px; text-align: start; border-bottom: 1px solid var(--border); }
th { color: var(--muted-foreground); font-size: 13px; font-weight: 500; }
button { font: inherit; color: inherit; cursor: pointer; }
:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
.stack { display: flex; flex-direction: column; gap: 12px; }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
.card {
  display: flex; flex-direction: column; gap: 8px; padding: 16px; border: 1px solid var(--border);
  border-radius: var(--radius); background: var(--card); color: var(--card-foreground);
}
.muted { color: var(--muted-foreground); }
.badge {
  display: inline-flex; align-items: center; width: fit-content; height: 22px; padding: 0 8px; border: 1px solid var(--border);
  border-radius: calc(var(--radius) - 6px); color: var(--foreground); font-size: 12px; font-weight: 500;
}
.button {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px;
  padding: 0 16px; border: 1px solid transparent; border-radius: calc(var(--radius) - 4px);
  background: var(--primary); color: var(--primary-foreground); font-size: 14px; font-weight: 500;
  text-decoration: none; transition: opacity var(--duration-hover) var(--motion-ease);
}
.button:hover { opacity: 0.85; }
.button.secondary { background: transparent; color: var(--foreground); border-color: var(--border); }
.button:disabled { opacity: 0.5; cursor: default; }
.tabs {
  display: inline-flex; max-width: 100%; gap: 2px; padding: 3px; overflow-x: auto;
  border-radius: calc(var(--radius) - 4px); background: var(--muted);
}
.tabs button[role="tab"] {
  flex: 0 0 auto; min-width: 44px; min-height: 44px; padding: 0 12px; border: 0; border-radius: calc(var(--radius) - 6px);
  background: transparent; color: var(--muted-foreground); font-size: 14px; font-weight: 500;
}
.tabs button[role="tab"][aria-selected="true"] { background: var(--background); color: var(--foreground); }
.stat { display: flex; flex-direction: column; gap: 2px; }
.stat .value { font-size: 28px; line-height: 1.15; font-weight: 600; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.stat .label { color: var(--muted-foreground); font-size: 13px; }
.media img, .media video { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; background: var(--muted); }
.media figcaption { margin-top: 8px; color: var(--muted-foreground); font-size: 13px; }
figcaption a, .muted a { color: inherit; }
[data-kit~="tabs"] { display: flex; flex-direction: column; gap: 12px; }
[data-kit~="tabs"] > .tabs { align-self: flex-start; }
th > button.kit-sort {
  display: inline-flex; align-items: center; gap: 4px; min-height: 44px; margin: -8px -12px; padding: 8px 12px;
  border: 0; background: transparent; color: inherit; font: inherit; text-align: start;
}
th[aria-sort="ascending"] > button.kit-sort::after { content: "↑"; }
th[aria-sort="descending"] > button.kit-sort::after { content: "↓"; }
.kit-chart { display: flex; flex-direction: column; gap: 8px; margin: 0; font-size: 13px; font-variant-numeric: tabular-nums; }
.kit-chart-legend { display: flex; flex-wrap: wrap; gap: 4px 12px; color: var(--muted-foreground); }
.kit-chart-legend span::before, .kit-chart-bar::before {
  content: ""; display: inline-block; border-radius: calc(var(--radius) - 6px); background: var(--foreground);
}
.kit-chart-legend span::before { width: 12px; height: 12px; margin-inline-end: 8px; vertical-align: -1px; }
.kit-chart-legend span + span::before, .kit-chart-bar + .kit-chart-bar::before { opacity: 0.45; }
.kit-chart-row { display: flex; flex-direction: column; gap: 4px; }
.kit-chart-bar { display: flex; align-items: center; gap: 8px; }
.kit-chart-bar > span { min-width: 0; overflow-wrap: anywhere; }
.kit-chart-bar::before { flex: none; height: 16px; width: calc(var(--kit-chart-value) * (100% - 80px)); }
.scroll { max-width: 100%; overflow-x: auto; }
[hidden] { display: none !important; }
@media (max-width: 480px) { body { padding: 12px; } .grid { grid-template-columns: 1fr; } }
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
    const match = /^[^\\p{L}\\d.+-]*([+-]?[\\d.,\\s\\u00a0\\u202f]*\\d)(?:[^\\p{L}\\d.,][^\\d]*)?$/u
      .exec(text.trim().replace(/\\u2212/g, "-"));
    if (!match) return null;
    let value = match[1].replace(/[\\s\\u00a0\\u202f]/g, "");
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
    const head = table.tHead?.rows[0];
    const rows = [...(table.tBodies[0]?.rows ?? [])];
    const series = [];
    for (let column = 1; head && column < head.cells.length && series.length < 2; column++) {
      const texts = rows.map((row) => row.cells[column]?.textContent.trim() ?? "");
      const values = rows.map((row) => read(row.cells[column]));
      if (values.every((value) => value !== null && value >= 0)) {
        series.push({ name: head.cells[column].textContent.trim(), texts, values });
      }
    }
    const max = Math.max(...series.flatMap((serie) => serie.values));
    if (rows.length === 0 || series.length === 0 || !(max > 0)) {
      table.hidden = false;
      return;
    }
    const labels = rows.map((row) => row.cells[0]?.textContent.trim() ?? "");
    const chart = element("figure", "kit-chart");
    if (table.hidden) {
      const caption = table.caption?.textContent.trim();
      const points = labels.map((label, i) =>
        label + ": " + series.map((serie) => serie.name + " " + serie.texts[i]).join(", "));
      chart.setAttribute("role", "img");
      chart.setAttribute("aria-label", [caption, ...points].filter(Boolean).join(". "));
    } else {
      chart.setAttribute("aria-hidden", "true");
    }
    if (series.length > 1 || table.hidden) {
      const legend = element("div", "kit-chart-legend");
      legend.append(...series.map((serie) => element("span", "", serie.name)));
      chart.append(legend);
    }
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
