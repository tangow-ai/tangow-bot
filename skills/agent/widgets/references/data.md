# Data

## Structure

Use **numbers, chart, detail**. Put one or two KPIs first, then a bar chart
and its compact sortable table. Label the period and units in visible text.
Use real input values; the template below contains fictional demonstration data.
For choosing between options, use the [Comparison](#comparison) structure instead.

## Phone interactions

The kit turns each column heading into a sort button and sets `aria-sort`.
Keep at most three short columns. Use cards for long descriptions or extra fields.
Show values beside marks. Never make a tooltip, hover, pan, or zoom necessary.
For two series, the kit draws the second in muted grey and uses both headings in the legend.

## Template: KPIs, bars, sortable table

Copy this entire body-only file. Suggested tool title: `Regional sales in March`.
The kit draws bars from the first column's labels and one or two non-negative
numeric columns. For abbreviated values, write `<td data-value="2500000">2.5M</td>`.
Sorting changes the table order only.

```html
<main class="stack">
  <p class="muted">March 2026 · Units sold · Example data</p>
  <div class="grid">
    <div class="stat"><div class="label">March units</div><div class="value">740</div></div>
    <div class="stat"><div class="label">Since February</div><div class="value">+5.7%</div></div>
  </div>
  <table data-kit="chart sort">
    <caption>Units sold by region</caption>
    <thead><tr>
      <th scope="col">Region</th>
      <th scope="col">March</th>
      <th scope="col">February</th>
    </tr></thead>
    <tbody>
      <tr><th scope="row">South</th><td>240</td><td>220</td></tr>
      <tr><th scope="row">North</th><td>320</td><td>280</td></tr>
      <tr><th scope="row">West</th><td>180</td><td>200</td></tr>
    </tbody>
  </table>
</main>
```

## Comparison

### Structure

Use **parallel option cards**. Put two to four `.card`s in a `.grid`.
Use the same headings and field order for every option. Put the decisive tradeoff
first, then the facts that support it. Show a recommendation only with a reason.
No interaction is needed when reading the options side by side is enough.

### Phone interactions

Two cards stay side by side on a phone, where their facts stack term above value;
three or four cards stack. Keep each option self-contained so the user need not
remember a column heading. Use external `.button` links only for sourced actions.
Avoid a wide comparison table, a carousel, and a badge that declares a winner
without explaining the criterion. Do not rely on color to mark a preferred option.

### Template: option cards

Copy this entire file. Suggested tool title: `Choose a backup schedule`.

```html
<main class="stack">
  <p>Choose hourly when losing a day's edits would be costly.</p>
  <div class="grid">
    <section class="card stack" aria-labelledby="daily">
      <h1 id="daily">Daily</h1>
      <p class="muted">For files that change infrequently.</p>
      <dl>
        <dt>Possible lost work</dt><dd>Up to 24 hours</dd>
        <dt>Runs per day</dt><dd>1</dd>
        <dt>Tradeoff</dt><dd>Fewer runs, longer recovery gap</dd>
      </dl>
    </section>
    <section class="card stack" aria-labelledby="hourly">
      <h1 id="hourly">Hourly</h1>
      <p class="muted">For files edited throughout the day.</p>
      <dl>
        <dt>Possible lost work</dt><dd>Up to 1 hour</dd>
        <dt>Runs per day</dt><dd>24</dd>
        <dt>Tradeoff</dt><dd>More runs, shorter recovery gap</dd>
      </dl>
    </section>
  </div>
</main>
```

## Pitfalls

- Cap charts at two series. Extra series make opacity differences hard to read.
- Start bar lengths at zero and share the same scale for every series and region.
- Reserve room for the largest value label. Do not put text inside narrow bars.
- Remove fields before shrinking a table. Wrap a table that must stay wide in `.scroll`.
- Give missing data a visible label; never convert it to a zero or invent a KPI.
- Keep the chart's labels and accessible description consistent with the table.
