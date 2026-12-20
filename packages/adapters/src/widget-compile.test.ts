import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { compileWidget } from "./widget-compile.js";

function widget(source: string) {
  const result = compileWidget(source);
  if ("errors" in result) throw new Error(result.errors.join("\n"));
  return JSDOM.fragment(result.html);
}

describe("compileWidget", () => {
  it("renders a dashboard with separate chart data and a visible sortable breakdown", () => {
    const page = widget(`<Grid>
<Stat label="March total" value="1,220" detail="units"/>
<Stat label="February total" value="1,160" detail="units"/>
<Stat label="Change" value="+60" detail="+5.2%"/>
</Grid>

<Chart>

| Region | March | February |
|---|---|---|
| North | 412 | 380 |
| South | 268 | 295 |
| East | 350 | 280 |
| West | 190 | 205 |

</Chart>

<Table sortable="true">

| Region | March | February | Change |
|---|---|---|---|
| North | 412 | 380 | +32 |
| East | 350 | 280 | +70 |
| South | 268 | 295 | -27 |
| West | 190 | 205 | -15 |

</Table>`);
    const change = page.querySelector(".grid > .stat:last-child");
    expect(Array.from(change?.children ?? [], (part) => part.textContent)).toEqual([
      "Change",
      "+60",
      "+5.2%",
    ]);
    const chart = 'table[data-kit="chart"][hidden]';
    const headings = page.querySelectorAll(`${chart} thead th[scope="col"]`);
    expect(Array.from(headings, (cell) => cell.textContent)).toEqual([
      "Region",
      "March",
      "February",
    ]);
    expect(page.querySelectorAll(`${chart} tbody tr`)).toHaveLength(4);
    const table = page.querySelector('table[data-kit="sort"]:not([hidden])');
    expect(table?.querySelector("tbody tr:nth-child(2) td:last-child")?.textContent).toBe("+70");
  });

  it("end-aligns the columns a table's divider row marks ---:", () => {
    const page = widget("| Region | March |\n| --- | ---: |\n| North | 412 |");
    expect(Array.from(page.querySelectorAll("th, td"), (cell) => cell.className)).toEqual([
      "",
      "end",
      "",
      "end",
    ]);
  });

  it("only enables sorting on the table wrapped in the bare sortable flag", () => {
    const data = "| Month | Total |\n|---|---|\n| May | 12 |";
    const page = widget(`${data}\n\n<Table sortable>\n\n${data}\n\n</Table>`);
    expect(
      Array.from(page.querySelectorAll("table"), (table) => table.getAttribute("data-kit")),
    ).toEqual([null, "sort"]);
    expect(page.querySelectorAll(".scroll > table")).toHaveLength(2);
  });

  it("keeps recipe facts in the right tab and panels readable before enhancement", () => {
    const page = widget(`<Row>

<Badge>Serves 2</Badge>

<Badge>4 steps</Badge>

</Row>

<Tabs>

<Tab label="1. Toast">

**Toast the bread.**

<Facts>

- Bread: 4 slices
- Time: 3 minutes

</Facts>

</Tab>

<Tab label="2. Garlic">

**Rub the hot toast with garlic.**

<Facts>

- Garlic: 1 clove, cut in half
- Bread: 4 toasted slices

</Facts>

</Tab>

<Tab label="3. Tomato">

**Grate and season the tomatoes.**

<Facts>

- Tomatoes: 2, grated
- Salt: 1 pinch

</Facts>

</Tab>

<Tab label="4. Finish">

**Spread and finish.**

<Facts>

- Grated tomato: spread over 4 slices
- Olive oil: 2 teaspoons, drizzled

</Facts>

</Tab>

</Tabs>`);
    expect(
      Array.from(page.querySelectorAll(".row > .badge"), (badge) => badge.textContent),
    ).toEqual(["Serves 2", "4 steps"]);
    const panels = page.querySelectorAll('[data-kit="tabs"] > section[data-tab]:not([hidden])');
    expect(Array.from(panels, (panel) => panel.getAttribute("data-tab"))).toEqual([
      "1. Toast",
      "2. Garlic",
      "3. Tomato",
      "4. Finish",
    ]);
    expect(panels[1]?.querySelector("dl > dt")?.textContent).toBe("Garlic");
    expect(panels[1]?.querySelector("dl > dd")?.textContent).toBe("1 clove, cut in half");
  });

  it("unwraps adjacent components and keeps quoted text inside the image alt", () => {
    const page = widget(
      `<Card><Media src="~/photo.png" alt="A &quot; onerror=&quot; B" caption="A &amp; B"/><Button href="https://example.test/?a=1&amp;b=2">Details</Button></Card>`,
    );
    const image = page.querySelector('.card.stack > figure.media > img[src="~/photo.png"]');
    expect(image?.getAttribute("alt")).toBe('A " onerror=" B');
    expect(image?.hasAttribute("onerror")).toBe(false);
    expect(image?.nextElementSibling?.textContent).toBe("A & B");
    expect(page.querySelector(".card > a.button")?.getAttribute("href")).toBe(
      "https://example.test/?a=1&b=2",
    );
  });

  it("clamps headings and leaves code and braces literal alongside inline components", () => {
    const page = widget("# Start\n\n###### End\n\nUse `<script>` with <Badge>{value}</Badge>.");
    expect(page.querySelector("h2")?.textContent).toBe("Start");
    expect(page.querySelector("h4")?.textContent).toBe("End");
    expect(page.querySelector("p > code")?.textContent).toBe("<script>");
    expect(page.querySelector("p > .badge")?.textContent).toBe("{value}");
  });

  it("preserves plain bullets between formatted facts in source order", () => {
    const page = widget("<Facts>\n\n- Name: **Test**\n- Note\n- Time: 09:30\n\n</Facts>");
    expect(page.querySelector("dd strong")?.textContent).toBe("Test");
    expect(page.querySelector("dl + ul > li")?.textContent).toBe("Note");
    expect(page.querySelector("ul + dl dd")?.textContent).toBe("09:30");
  });

  it("renders hotel rows as linked items and photo cards in a scrolling rail", () => {
    const page =
      widget(`<Item src="https://example.test/a.jpg" alt="Courtyard" title="Inn &amp; Spa" detail="Gion" value="€240" href="https://example.test/inn"/>
<Item title="Ace Hotel" value="€310"/>

<Rail>
<Card>

<Media src="https://example.test/b.jpg" alt="Watch"/>

**36 mm**

</Card>
<Media src="https://example.test/c.jpg" alt="Diver"/>
</Rail>`);
    const [linked, plain] = page.querySelectorAll(".item");
    expect(linked?.tagName).toBe("A");
    expect(linked?.getAttribute("href")).toBe("https://example.test/inn");
    expect(linked?.querySelector("img")?.getAttribute("alt")).toBe("Courtyard");
    expect(Array.from(linked?.children ?? [], (part) => part.textContent)).toEqual([
      "",
      "Inn & SpaGion",
      "€240",
    ]);
    expect(plain?.tagName).toBe("DIV");
    expect(plain?.querySelector("img, small")).toBeNull();
    const rail = page.querySelector(".rail");
    expect(rail?.getAttribute("tabindex")).toBe("0");
    expect(Array.from(rail?.children ?? [], (child) => child.className)).toEqual([
      "card stack",
      "media",
    ]);
  });

  it("hands a line chart its data as a hidden table", () => {
    const page = widget(
      '<Chart type="line">\n\n| Run | Time |\n| --- | ---: |\n| 1 | 28:10 |\n| 2 | 25:40 |\n\n</Chart>',
    );
    const chart = page.querySelector("table");
    expect(chart?.getAttribute("data-kit")).toBe("chart");
    expect(chart?.getAttribute("data-type")).toBe("line");
    expect(chart?.hidden).toBe(true);
  });

  it("renders a task list as labelled read-only checkboxes and counts a checklist", () => {
    const page = widget(
      '<Checklist title="Before you go">\n\n- [x] Passport\n- [ ] eSIM [setup](https://example.test/)\n- [ ] Adapter\n\n</Checklist>',
    );
    const boxes = Array.from(page.querySelectorAll<HTMLInputElement>(".tasks input"));
    expect(boxes.map((box) => [box.disabled, box.checked])).toEqual([
      [true, true],
      [true, false],
      [true, false],
    ]);
    expect(
      boxes.map((box) => page.getElementById(box.getAttribute("aria-labelledby")!)?.textContent),
    ).toEqual(["Passport", "eSIM setup", "Adapter"]);
    expect(page.querySelector(".checklist-head")?.textContent).toBe("Before you go1/3");
    expect(page.querySelector(".track")?.getAttribute("style")).toBe(`--kit-value:${1 / 3}`);
  });

  it("renders a day's events in order, transit marked, inside a stacked tab panel", () => {
    const page = widget(`<Tabs>
<Tab label="Day 3">

Tuesday

<Timeline>
<Event time="07:00" title="Fushimi Inari" detail="2 h on foot"/>
<Event time="10:30" title="Train to Nara" kind="transit"/>
</Timeline>

</Tab>
</Tabs>`);
    expect(page.querySelector("section")?.className).toBe("stack");
    const events = Array.from(page.querySelectorAll(".timeline > li"));
    expect(events.map((event) => [event.getAttribute("data-kind"), event.textContent])).toEqual([
      [null, "07:00Fushimi Inari2 h on foot"],
      ["transit", "10:30Train to Nara"],
    ]);
  });

  it("compares options row by row and sets apart the rows that read the same", () => {
    const page = widget(`<Compare>

| Quote | Sakura | Kyoto Trails |
| --- | --- | --- |
| Price | €3,890 | **€4,190** |
| Guide | French | French |

</Compare>`);
    expect(page.querySelector(".compare")?.getAttribute("data-options")).toBe("2");
    const [differ, same] = Array.from(page.querySelectorAll("tbody"));
    expect(Array.from(differ!.querySelectorAll("td"), (cell) => cell.innerHTML)).toEqual([
      '<span class="compare-option" aria-hidden="true">Sakura</span><span>€3,890</span>',
      '<span class="compare-option" aria-hidden="true">Kyoto Trails</span><span><strong>€4,190</strong></span>',
    ]);
    expect(same?.className).toBe("compare-same");
    expect(same?.querySelector("th")?.getAttribute("role")).toBe("rowheader");
    expect(same?.querySelector("td")?.outerHTML).toBe(
      '<td role="cell" colspan="2"><span>French</span></td>',
    );
  });

  it("keeps a comparison with no differing row as a table, its option names in view", () => {
    const page = widget(
      "<Compare>\n\n| Quote | A | B | C |\n| --- | --- | --- | --- |\n| Guide | French | French | French |\n\n</Compare>",
    );
    expect(page.querySelector(".compare")?.hasAttribute("data-options")).toBe(false);
  });

  it("renders a progress meter with grouped amounts, a clamped value and an optional mark", () => {
    const page = widget(
      '<Progress label="Budget" value="5400" max="5000" unit="€" mark="3600" note="Planned"/>\n<Progress label="Steps" value="12.5" max="20"/>',
    );
    const [budget, steps] = Array.from(page.querySelectorAll('[role="meter"]'));
    expect(page.getElementById(budget!.getAttribute("aria-labelledby")!)?.textContent).toBe(
      "Budget",
    );
    expect(page.getElementById(budget!.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Planned",
    );
    expect(budget?.getAttribute("aria-valuenow")).toBe("5000");
    expect(budget?.getAttribute("aria-valuetext")).toBe("5\u202f400\u00a0€ / 5\u202f000\u00a0€");
    expect(budget?.hasAttribute("data-mark")).toBe(true);
    expect(page.querySelector(".meter-head")?.textContent).toBe(
      "5\u202f400\u00a0€/ 5\u202f000\u00a0€108%",
    );
    expect(steps?.getAttribute("aria-valuetext")).toBe("12.5 / 20");
    expect(steps?.hasAttribute("data-mark")).toBe(false);
  });

  it("marks a badge's status with its tone", () => {
    const page = widget('<Badge tone="success">Open</Badge> <Badge>Mild</Badge>');
    expect(
      Array.from(page.querySelectorAll(".badge"), (badge) => badge.getAttribute("data-tone")),
    ).toEqual(["success", null]);
  });

  it.each([
    ['<Badge tone="blue">Open</Badge>', /tone at .*success/],
    [
      '<Chart type="pie">\n\n| A | B |\n| --- | --- |\n| x | 1 |\n\n</Chart>',
      /Chart type at .*line/,
    ],
    ['<Item title="Inn" href="http://example.test"/>', /Item href at .*HTTPS/],
    ['<Item title="Inn" src="https://example.test/a.jpg"/>', /Missing Item alt at/],
    ['<Item detail="Gion"/>', /Missing Item title at/],
    ["<Rail>\n\nText\n\n</Rail>", /Rail at .*Card or Media/],
    ["<script>alert(1)</script>", /<script> at/],
    ['<Card onclick="go"/>', /onclick at/],
    ['<Stat label="A" label="B" value="1"/>', /Duplicate label at/],
    ['<Stat label="A" value={n}/>', /expression at/],
    ["<Card {...props}/>", /expression at/],
    ['<Button href="javascript&#58;alert(1)">Go</Button>', /href at .*HTTPS/],
    ["[go](http://example.test)", /link at .*HTTPS/],
    ['<Media src="//example.test/a.jpg" alt="A"/>', /src at .*HTTPS/],
    ["![A](https://example.test/a.jpg)", /image at .*Media/],
    ["Text <Card>more</Card>", /Card.*in prose at/],
    ["- [x] Passport\n- Adapter", /Mixed task list at/],
    ["- [x] Documents\n  - [ ] Visa", /Nested task list at/],
    ["<Facts>\n\n- [x] Passport\n- Check-in: 3 pm\n\n</Facts>", /Task item in Facts at/],
    ['<Checklist title="Trip">\n\n- Passport\n\n</Checklist>', /Invalid Checklist at/],
    ["<Chart>missing</Chart>", /Chart at .*table/],
    ['<Timeline>\n<Item title="Inn"/>\n</Timeline>', /Timeline child at .*Event/],
    ['<Event time="07:00" title="Walk"/>', /Misplaced Event at/],
    [
      "<Compare>\n\n| Hotel | A | B | C | D |\n| --- | --- | --- | --- | --- |\n| Price | 1 | 2 | 3 | 4 |\n\n</Compare>",
      /Compare at .*2 or 3 option/,
    ],
    [
      "<Compare>\n\n| Hotel | [A](https://example.test/) | B |\n| --- | --- | --- |\n| Price | 1 | 2 |\n\n</Compare>",
      /Compare option at .*without links/,
    ],
    ['<Progress label="Budget" value="3,840" max="5000"/>', /Progress value at .*plain number/],
    [`<Progress label="Budget" value="${"9".repeat(400)}" max="5000"/>`, /Progress value at/],
    ['<Progress label="Budget" value="3840" max="5000" mark="3600"/>', /mark without note at/],
  ])("returns an actionable error for %s", (source, message) => {
    expect(compileWidget(source)).toEqual({ errors: [expect.stringMatching(message)] });
  });

  it("limits diagnostics to the first five and locates them in the source", () => {
    const result = compileWidget("<Unknown/>\n".repeat(7));
    if ("html" in result) throw new Error("Expected errors");
    expect(result.errors).toHaveLength(5);
    expect(result.errors[4]).toMatch(/Unknown.* at 5:1/);
  });

  it("reports malformed tags and oversized UTF-8 input without throwing", () => {
    expect(compileWidget("<Card>")).toMatchObject({ errors: [expect.stringMatching(/Card/)] });
    expect(compileWidget("é".repeat(128 * 1024 + 1))).toEqual({
      errors: [expect.stringMatching(/256 KiB/)],
    });
  });
});
