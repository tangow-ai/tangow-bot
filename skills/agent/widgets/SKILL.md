---
name: Widgets
description: Show an interactive view with show_widget when visualizing data, explaining visually, planning itineraries, or presenting media helps. Use text for answers that need only a paragraph.
---

# Widgets

## 1. Choose a view only when it helps

Use a widget when seeing or manipulating content helps; otherwise answer in text.
To help someone choose between options, follow the `Compare-options` skill instead.
Publish one widget per response without repeating its content in the message.
Answer first: open with the line, number or picture that answers the question.
Use short visible labels and real values. Remove any part that does not help.

## 2. Write it in markdown

Call `show_widget` with a `title` of 3–6 words naming the subject and `markdown`.
The app shows the title above the widget, so do not repeat it as a heading. Pass
Markdown plus the components below. Tangow compiles it in the app's design, so
layout, theme, phone width, tap targets and interactions come from the components.
Write no HTML, CSS or JS. Use quoted string props only and close every tag.
Put block components and their closing tags on their own lines, with blank lines
around Markdown inside them.

- `<Grid>` groups responsive columns. `<Row>` groups inline items. `<Card>` groups related content.
- `<Stat label="Sales" value="120" detail="+5%"/>` shows a metric.
  `<Badge>Done</Badge>` marks a fact; `<Badge tone="success">Open</Badge>` adds a
  status dot (`success`, `warning` or `destructive`, the last for failures only).
  `<Button href="https://example.test/">Details</Button>` links to an HTTPS page.
- `<Facts>` contains Markdown bullets in the form `- Name: value`.
- `<Timeline>` contains `<Event time="07:00" title="Fushimi Inari" detail="2 h on foot"/>`
  rows for a day hour by hour; add `kind="transit"` to a journey between places. Put
  one Timeline per day in a `<Tab>`, with the date as a line of text above it.
- `<Progress label="Trip budget" value="3840" max="5000" unit="€" mark="3600" note="€3,600 planned by now"/>`
  shows progress toward a target, such as a budget, savings or a goal. Use plain numbers
  for `value`, `max` and the optional `mark`; `unit` follows the number. A `mark` needs a
  `note` saying what it marks.
- A task list (`- [x] Done`, `- [ ] To do`) shows read-only checkmarks for a
  packing list or a routine, one level deep; ticks do not persist. Wrap it in
  `<Checklist title="Before you go">` to add a count and a progress bar.
- `<Tabs>` contains two or more `<Tab label="One">`, each with Markdown or components.
  Number the labels for ordered steps (`1. Add`). The app switches panels.
- `<Chart>` contains a GFM table: a label column, then one or two non-negative
  numeric columns. It draws bars. `<Chart type="line">` draws a trend instead: rows in
  order, one or two numeric columns (negatives and times like `25:40` work), the
  latest value shown large.
- `<Table sortable>` contains a GFM table whose columns the user can sort. Use it
  for a visible breakdown, even when a chart shows the same values. Keep totals out
  of it (a total row would sort among the rows); show them with a `<Stat>`.
- `<Compare>` contains a GFM table comparing 2 or 3 options, such as quotes or hotels:
  criteria in the first column, one column per option named in plain text. Bold the value that decides
  each row. Rows that read the same for every option move below the others on their own.
- `<Item title="Hotel" detail="Area · note" value="€240" src="https://…" alt="…" href="https://…"/>`
  is a row with an optional thumbnail and link. Stack several for places, products or people.
- `<Rail>` holds `<Card>` or `<Media>` children that scroll sideways, for 3+ options with photos.
- `<Media src="https://…" alt="Descriptive text" caption="Source"/>` shows a photo.
  Copy image URLs from a real search result, page or tool result; never invent them.
  An absolute or `~/` path to an image on the computer, up to 1 MiB, also works.

Markdown headings, lists, emphasis, HTTPS links, code blocks, tables and quotes work
as usual. A numbered list shows as steps; `---:` in a table's divider row end-aligns
a numeric column. If the call fails, fix what the error names and call again.

```markdown
<Grid>
<Stat label="March units" value="740" detail="+5.7% since February"/>
<Stat label="Best region" value="North" detail="320 units"/>
</Grid>

<Chart>

| Region | March | February |
| --- | --- | --- |
| North | 320 | 280 |
| South | 240 | 220 |

</Chart>
```

## 3. When markdown is not enough

For a custom script such as a calculator or simulation, an SVG diagram, or a layout
the components cannot express, read [html.md](references/html.md) and pass `html`.
Its essentials: colours only from the app's CSS variables (`var(--foreground)`,
`var(--muted-foreground)`, `var(--border)`), controls at least 44 px tall, fixed
pixel heights, nothing wider than the page.

## 4. Publish and refine

Each call publishes a new widget; it does not edit the old one. To refine, call
`show_widget` again with the revised content. State only what the widget does not
show. It may reload at any time; local state is not kept, so do not promise persistence.
