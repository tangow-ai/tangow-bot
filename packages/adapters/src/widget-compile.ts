import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { mdxJsxFromMarkdown } from "mdast-util-mdx-jsx";
import { gfm } from "micromark-extension-gfm";
import { mdxJsx } from "micromark-extension-mdx-jsx";
import { isComputerPath } from "./widget-images.js";

type Node = ReturnType<typeof fromMarkdown>["children"][number];
type Component = Extract<Node, { type: "mdxJsxFlowElement" | "mdxJsxTextElement" }>;
type Context = "block" | "inline" | "link" | "tabs" | "timeline";

const allowedProps = new Map([
  ["Stat", ["label", "value", "detail"]],
  ["Badge", ["tone"]],
  ["Chart", ["type"]],
  ["Item", ["title", "detail", "value", "src", "alt", "href"]],
  ["Media", ["src", "alt", "caption"]],
  ["Button", ["href"]],
  ["Tab", ["label"]],
  ["Table", ["sortable"]],
  ["Checklist", ["title"]],
  ["Event", ["time", "title", "detail", "kind"]],
  ["Progress", ["label", "value", "max", "unit", "mark", "note"]],
]);

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function isHttps(value: string) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/** Groups an integer part by thousands with narrow no-break spaces, which read in any locale. */
function groupDigits(value: string) {
  return value.replace(/^\d+/, (whole) => whole.replace(/\B(?=(\d{3})+$)/g, "\u202f"));
}

/** A node's plain text, for an attribute. */
function plainText(node: { value?: unknown; children?: unknown[] }): string {
  if (typeof node.value === "string") return node.value;
  return (node.children ?? []).map((child) => plainText(child as typeof node)).join("");
}

function isComponent(node: Node): node is Component {
  return node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement";
}

function whitespace(node: Node) {
  return node.type === "text" && !node.value.trim();
}

export function compileWidget(source: string): { html: string } | { errors: string[] } {
  if (Buffer.byteLength(source) > 256 * 1024)
    return { errors: ["Widget markdown exceeds 256 KiB"] };
  const errors: string[] = [];
  let ids = 0;

  function fail(node: Pick<Node, "position">, what: string, fix: string) {
    const start = node.position?.start;
    if (errors.length < 5) errors.push(`${what} at ${start?.line}:${start?.column}. ${fix}`);
    return "";
  }

  function render(nodes: Node[], context: Context = "block"): string {
    return nodes.map((node) => renderNode(node, context)).join("");
  }

  function renderNode(node: Node, context: Context): string {
    if (errors.length >= 5) return "";
    // Adjacent JSX tags on a single line can share a Markdown paragraph.
    if (
      node.type === "paragraph" &&
      node.children.every((child) => isComponent(child) || whitespace(child))
    ) {
      return render(node.children, context);
    }
    const only =
      context === "tabs" ? ["Tabs", "Tab"] : context === "timeline" ? ["Timeline", "Event"] : null;
    if (only && !whitespace(node) && !(isComponent(node) && node.name === only[1])) {
      return fail(
        node,
        `Invalid ${only[0]} child`,
        `Use only ${only[1]} components inside ${only[0]}.`,
      );
    }
    if (isComponent(node)) return component(node, context);
    const inline = context === "link" ? "link" : "inline";
    switch (node.type) {
      case "text":
        return escapeHtml(node.value);
      case "inlineCode":
        return `<code>${escapeHtml(node.value)}</code>`;
      case "code":
        return `<pre><code>${escapeHtml(node.value)}</code></pre>`;
      case "break":
        return "<br>";
      case "thematicBreak":
        return "<hr>";
      case "paragraph":
        return `<p>${render(node.children, inline)}</p>`;
      case "heading": {
        const tag = `h${Math.max(2, Math.min(4, node.depth))}`;
        return `<${tag}>${render(node.children, inline)}</${tag}>`;
      }
      case "emphasis":
        return `<em>${render(node.children, inline)}</em>`;
      case "strong":
        return `<strong>${render(node.children, inline)}</strong>`;
      case "delete":
        return `<del>${render(node.children, inline)}</del>`;
      case "blockquote":
        return `<blockquote>${render(node.children)}</blockquote>`;
      case "list": {
        const tasks = node.children.filter((item) => item.checked != null).length;
        if (tasks && tasks !== node.children.length)
          return fail(node, "Mixed task list", "Start every item with [ ] or [x], or none.");
        // list-style: none drops list semantics in Safari, so the role restores them.
        if (tasks) return `<ul class="tasks" role="list">${render(node.children)}</ul>`;
        const start = node.start != null && node.start !== 1 ? ` start="${node.start}"` : "";
        return node.ordered
          ? `<ol${start}>${render(node.children)}</ol>`
          : `<ul>${render(node.children)}</ul>`;
      }
      case "listItem": {
        if (node.checked == null) return `<li>${render(node.children)}</li>`;
        if (node.children.some((child) => child.type === "list"))
          return fail(node, "Nested task list", "Keep every task on one level.");
        // A read-only native checkbox: assistive tech announces its state in the reader's language.
        const id = `kit-task-${++ids}`;
        return `<li class="task"><input type="checkbox" disabled${node.checked ? " checked" : ""} aria-labelledby="${id}"><div id="${id}">${render(node.children)}</div></li>`;
      }
      case "link":
        if (!isHttps(node.url)) return fail(node, "Invalid link", "Use an HTTPS URL.");
        if (context === "link") return fail(node, "Nested link", "Use a plain label.");
        return `<a href="${escapeHtml(node.url)}">${render(node.children, "link")}</a>`;
      case "image":
      case "imageReference":
        return fail(node, "Markdown image", "Use Media with src and alt.");
      case "table":
        return table(node);
      default:
        return fail(node, `Unsupported ${node.type}`, "Use html for custom markup.");
    }
  }

  function table(node: Extract<Node, { type: "table" }>, kit?: "Chart" | "Line" | "Table") {
    const attrs =
      kit === "Chart"
        ? ' data-kit="chart" hidden'
        : kit === "Line"
          ? ' data-kit="chart" data-type="line" hidden'
          : kit === "Table"
            ? ' data-kit="sort"'
            : "";
    const [head, ...rows] = node.children.map((row, i) => {
      const cells = row.children.map((cell, column) => {
        const content = render(cell.children, "inline");
        const end = node.align?.[column] === "right" ? ' class="end"' : "";
        return i === 0 ? `<th scope="col"${end}>${content}</th>` : `<td${end}>${content}</td>`;
      });
      return `<tr>${cells.join("")}</tr>`;
    });
    const markup = `<table${attrs}><thead>${head}</thead><tbody>${rows.join("")}</tbody></table>`;
    // A visible table scrolls inside its own box, so wide columns never widen the page.
    return kit === "Table" || !kit ? `<div class="scroll">${markup}</div>` : markup;
  }

  function facts(list: Extract<Node, { type: "list" }>) {
    let html = "";
    let group = "";
    for (const item of list.children) {
      if (item.checked != null)
        return fail(item, "Task item in Facts", "Use a task list outside Facts.");
      const [first, ...rest] = item.children;
      const parts = first?.type === "paragraph" ? first.children : [];
      const index = parts.findIndex((part) => part.type === "text" && part.value.includes(": "));
      const part = parts[index];
      const fact = part?.type === "text";
      const tag = fact ? "dl" : "ul";
      if (tag !== group) {
        if (group) html += `</${group}>`;
        html += `<${tag}>`;
        group = tag;
      }
      if (fact) {
        const split = part.value.indexOf(": ");
        const term =
          render(parts.slice(0, index), "inline") + escapeHtml(part.value.slice(0, split));
        const value =
          escapeHtml(part.value.slice(split + 2)) + render(parts.slice(index + 1), "inline");
        html += `<dt>${term}</dt><dd>${value}${render(rest)}</dd>`;
      } else {
        html += render([item]);
      }
    }
    return `${html}</${group}>`;
  }

  function component(node: Component, context: Context): string {
    const { name, children } = node;
    if (!name) return fail(node, "JSX fragment", "Use Grid, Card or Row.");
    const props = new Map<string, string>();
    for (const attr of node.attributes) {
      if (
        attr.type === "mdxJsxExpressionAttribute" ||
        (attr.value != null && typeof attr.value !== "string")
      ) {
        return fail(attr, "JSX expression", "Use quoted string props.");
      }
      if (!allowedProps.get(name)?.includes(attr.name))
        return fail(attr, `Unknown ${name} prop ${attr.name}`, "Remove this prop.");
      if (props.has(attr.name))
        return fail(attr, `Duplicate ${attr.name}`, "Provide each prop once.");
      if (attr.value == null && !(name === "Table" && attr.name === "sortable")) {
        return fail(attr, `Missing ${attr.name} value`, "Use a quoted string.");
      }
      props.set(attr.name, attr.value ?? "true");
    }

    function required(key: string) {
      const value = props.get(key);
      if (!value?.trim()) fail(node, `Missing ${name} ${key}`, `Provide a nonempty ${key}.`);
      return value ?? "";
    }

    const inline = context === "inline" || context === "link";
    if (inline && name !== "Badge" && name !== "Button" && name !== "Row") {
      return fail(node, `<${name}> in prose`, "Put block components on separate lines.");
    }
    switch (name) {
      case "Grid":
        return `<div class="grid">${render(children)}</div>`;
      case "Card":
        return `<div class="card stack">${render(children)}</div>`;
      case "Row":
        return inline
          ? `<span class="row">${render(children, context)}</span>`
          : `<div class="row">${render(children)}</div>`;
      case "Stat": {
        if (children.length)
          return fail(node, "Stat content", "Use label, value and optional detail props.");
        const label = required("label");
        const value = required("value");
        const detail = props.get("detail");
        return `<div class="stat"><div class="label">${escapeHtml(label)}</div><div class="value">${escapeHtml(value)}</div>${detail ? `<small>${escapeHtml(detail)}</small>` : ""}</div>`;
      }
      case "Badge":
      case "Button": {
        const [first] = children;
        if (
          !children.length ||
          (node.type === "mdxJsxFlowElement" &&
            (children.length !== 1 || first?.type !== "paragraph"))
        ) {
          return fail(node, `Invalid ${name} content`, "Provide an inline label.");
        }
        if (context === "link" && name === "Button")
          return fail(node, "Nested Button", "Use a plain label.");
        const label = render(
          first?.type === "paragraph" ? first.children : children,
          name === "Button" || context === "link" ? "link" : "inline",
        );
        if (name === "Badge") {
          const tone = props.get("tone");
          if (tone !== undefined && !["success", "warning", "destructive"].includes(tone))
            return fail(node, "Invalid Badge tone", "Use success, warning or destructive.");
          return `<span class="badge"${tone ? ` data-tone="${tone}"` : ""}>${label}</span>`;
        }
        const href = required("href");
        if (href && !isHttps(href)) return fail(node, "Invalid Button href", "Use an HTTPS URL.");
        return `<a class="button" href="${escapeHtml(href)}">${label}</a>`;
      }
      case "Facts": {
        const [list] = children;
        if (children.length !== 1 || list?.type !== "list" || list.ordered)
          return fail(node, "Invalid Facts", "Use a bullet list of Name: value pairs.");
        return facts(list);
      }
      case "Checklist": {
        const [list] = children;
        if (
          children.length !== 1 ||
          list?.type !== "list" ||
          !list.children.every((item) => item.checked != null)
        )
          return fail(node, "Invalid Checklist", "Provide one list of - [ ] and - [x] items.");
        const done = list.children.filter((item) => item.checked).length;
        const total = list.children.length;
        return `<div class="checklist"><div class="checklist-head"><strong>${escapeHtml(required("title"))}</strong><small>${done}/${total}</small></div><div class="track" aria-hidden="true" style="--kit-value:${done / total}"></div>${render(children)}</div>`;
      }
      case "Timeline":
        if (!children.some(isComponent))
          return fail(node, "Empty Timeline", "Put Event components inside Timeline.");
        // list-style: none drops list semantics in Safari, so the role restores them.
        return `<ol class="timeline" role="list">${render(children, "timeline")}</ol>`;
      case "Event": {
        if (context !== "timeline")
          return fail(node, "Misplaced Event", "Put Event directly inside Timeline.");
        if (children.length)
          return fail(node, "Event content", "Use time, title and detail props.");
        const kind = props.get("kind");
        if (kind !== undefined && kind !== "transit")
          return fail(node, "Invalid Event kind", 'Use kind="transit" or no kind.');
        const detail = props.get("detail");
        return `<li${kind ? ' data-kind="transit"' : ""}><span class="time">${escapeHtml(required("time"))}</span><span><strong>${escapeHtml(required("title"))}</strong>${detail ? `<small>${escapeHtml(detail)}</small>` : ""}</span></li>`;
      }
      case "Progress": {
        if (children.length)
          return fail(node, "Progress content", "Use label, value, max and optional props.");
        const amount = (key: string) => {
          const raw = props.get(key);
          if (raw !== undefined && !(/^\d+(\.\d+)?$/.test(raw) && Number.isFinite(Number(raw))))
            fail(node, `Invalid Progress ${key}`, "Use a plain number like 3840 or 12.5.");
          return raw;
        };
        const label = required("label");
        const value = required("value") && amount("value");
        const max = required("max") && amount("max");
        const mark = amount("mark");
        if (!value || !max) return "";
        if (!(Number(max) > 0)) return fail(node, "Invalid Progress max", "Use a number above 0.");
        const note = props.get("note");
        // The marker is drawn only, so the note has to say what it marks.
        if (mark && !note?.trim())
          return fail(node, "Progress mark without note", "Add a note saying what the mark shows.");
        const unit = props.get("unit");
        const show = (raw: string) => groupDigits(raw) + (unit ? `\u00a0${escapeHtml(unit)}` : "");
        const share = Number(value) / Number(max);
        const id = `kit-meter-${++ids}`;
        // The meter role makes its children presentational, so it sits on the bar alone and takes
        // its name and description from the visible label and note.
        const meter = [
          'class="track" role="meter"',
          `aria-labelledby="${id}"`,
          note ? `aria-describedby="${id}-note"` : "",
          `aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${Math.min(Number(value), Number(max))}"`,
          `aria-valuetext="${show(value)} / ${show(max)}"`,
          mark ? "data-mark" : "",
          `style="--kit-value:${share}${mark ? `;--kit-mark:${Number(mark) / Number(max)}` : ""}"`,
        ];
        return `<div class="meter"><strong id="${id}">${escapeHtml(label)}</strong><div class="meter-head"><span class="value">${show(value)}</span><small>/ ${show(max)}</small><small>${Math.round(share * 100)}%</small></div><div ${meter.filter(Boolean).join(" ")}></div>${note ? `<small id="${id}-note">${escapeHtml(note)}</small>` : ""}</div>`;
      }
      case "Tabs":
        return `<div data-kit="tabs">${render(children, "tabs")}</div>`;
      case "Tab":
        if (context !== "tabs") return fail(node, "Misplaced Tab", "Put Tab directly inside Tabs.");
        return `<section class="stack" data-tab="${escapeHtml(required("label"))}">${render(children)}</section>`;
      case "Chart":
      case "Table": {
        if (name === "Table" && props.get("sortable") !== "true")
          return fail(node, "Invalid Table", "Use <Table sortable> or a plain Markdown table.");
        const [data] = children;
        if (children.length !== 1 || data?.type !== "table")
          return fail(
            node,
            `Invalid ${name}`,
            "Provide one Markdown table with blank lines around it.",
          );
        const type = props.get("type");
        if (type !== undefined && type !== "line")
          return fail(node, "Invalid Chart type", 'Use type="line" or no type for bars.');
        return table(data, type === "line" ? "Line" : name);
      }
      case "Compare": {
        const [data] = children;
        if (children.length !== 1 || data?.type !== "table")
          return fail(
            node,
            "Invalid Compare",
            "Provide one Markdown table with blank lines around it.",
          );
        const [head, ...rows] = data.children;
        const options = (head?.children.length ?? 0) - 1;
        if (!head || options < 2 || options > 3)
          return fail(
            node,
            "Invalid Compare",
            "Use a criteria column, then 2 or 3 option columns.",
          );
        const optionCells = head.children.slice(1);
        // On a phone the heading row is hidden and each value repeats its option's name as text,
        // so a name must be plain words: a link in it would take focus out of sight.
        if (
          optionCells.some(
            (cell) => !plainText(cell).trim() || cell.children.some((part) => part.type === "link"),
          )
        )
          return fail(
            node,
            "Invalid Compare option",
            "Name each option in plain text, without links.",
          );
        const names = optionCells.map((cell) => escapeHtml(plainText(cell).trim()));
        const differ: string[] = [];
        const same: string[] = [];
        for (const row of rows) {
          const [criterion, ...cells] = row.children;
          const values = names.map((_, i) => {
            const cell = cells[i];
            return cell ? render(cell.children, "inline") : "";
          });
          const th = `<th scope="row" role="rowheader">${criterion ? render(criterion.children, "inline") : ""}</th>`;
          // A row that reads the same for every option leaves the comparison, with one value.
          if (values.every((value) => value === values[0])) {
            same.push(
              `<tr role="row">${th}<td role="cell" colspan="${options}"><span>${values[0]}</span></td></tr>`,
            );
          } else {
            const tds = values.map(
              (value, i) =>
                `<td role="cell"><span class="compare-option" aria-hidden="true">${names[i]}</span><span>${value}</span></td>`,
            );
            differ.push(`<tr role="row">${th}${tds.join("")}</tr>`);
          }
        }
        const heading = head.children
          .map(
            (cell) => `<th scope="col" role="columnheader">${render(cell.children, "inline")}</th>`,
          )
          .join("");
        // Explicit roles keep the table's semantics when the phone layout stacks its rows. With no
        // differing row there is nothing to stack, so the option names stay in the heading row.
        const stack = differ.length ? ` data-options="${options}"` : "";
        return `<div class="compare"${stack}><table role="table"><thead role="rowgroup"><tr role="row">${heading}</tr></thead><tbody role="rowgroup">${differ.join("")}</tbody>${same.length ? `<tbody class="compare-same" role="rowgroup">${same.join("")}</tbody>` : ""}</table></div>`;
      }
      case "Rail": {
        const cards = children.filter(isComponent);
        if (
          !cards.length ||
          cards.length !== children.length ||
          cards.some((child) => child.name !== "Card" && child.name !== "Media")
        )
          return fail(node, "Invalid Rail", "Put only Card or Media components in Rail.");
        return `<div class="rail" tabindex="0">${render(children)}</div>`;
      }
      case "Item": {
        if (children.length)
          return fail(node, "Item content", "Use title, detail and value props.");
        const title = required("title");
        const detail = props.get("detail");
        const value = props.get("value");
        const href = props.get("href");
        if (href !== undefined && !isHttps(href))
          return fail(node, "Invalid Item href", "Use an HTTPS URL.");
        const src = props.get("src");
        if (src !== undefined && !isComputerPath(src) && !isHttps(src))
          return fail(node, "Invalid Item src", "Use an HTTPS URL or computer path.");
        const picture =
          src === undefined
            ? ""
            : `<img src="${escapeHtml(src)}" alt="${escapeHtml(required("alt"))}">`;
        const body = `${picture}<span><strong>${escapeHtml(title)}</strong>${detail ? `<small>${escapeHtml(detail)}</small>` : ""}</span>${value ? `<span class="value">${escapeHtml(value)}</span>` : ""}`;
        return href === undefined
          ? `<div class="item">${body}</div>`
          : `<a class="item" href="${escapeHtml(href)}">${body}</a>`;
      }
      case "Media": {
        if (children.length) return fail(node, "Media content", "Use the caption prop.");
        const src = required("src");
        if (src && !isComputerPath(src) && !isHttps(src))
          return fail(node, "Invalid Media src", "Use an HTTPS URL or computer path.");
        const alt = required("alt");
        const caption = props.get("caption");
        return `<figure class="media"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}">${caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ""}</figure>`;
      }
      default:
        return fail(node, `Unsupported <${name}>`, "Use html for custom markup.");
    }
  }

  try {
    const root = fromMarkdown(source, {
      extensions: [
        gfm(),
        mdxJsx(),
        { disable: { null: ["htmlFlow", "htmlText", "codeIndented", "autolink"] } },
      ],
      mdastExtensions: [gfmFromMarkdown(), mdxJsxFromMarkdown()],
    });
    const html = `<div class="stack">${render(root.children)}</div>`;
    return errors.length ? { errors } : { html };
  } catch (error) {
    return { errors: [error instanceof Error ? error.message : "Invalid widget markdown"] };
  }
}
