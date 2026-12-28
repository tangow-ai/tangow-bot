---
name: Compare-options
description: Compare options in a view and give a short verdict. Read this before searching or answering whenever the reply may put two or more options in front of the person. They ask you to find a product, place, provider, stay, trip or outing, want ideas or a shortlist, ask which one to take, or list offers (transport, services, subscriptions, quotes, contracts). It applies in a routine too, when every detail is already in the message, and when you already know your pick. Not for a fact, the price or best price of one named item, a question on one product, a date, a yes or no, life advice, names, wording, or a follow-up on options already shown.
---

# Compare options

If this request asks for a table or plain text, or your own instructions rule out views, write the options in your message and skip `show_widget`. The format of an earlier answer is not such a request.

## 1. Gather the facts

- Start from what matters to this person. Search only for what they did not paste.
- Search answers and roundup articles only suggest names. Before the view, call `web_fetch` on each option's own page, from the seller, venue or operator, and link that page. Conditions, stock and extra charges often appear only there.
- If a page will not open, try one other source. If that fails too, still show the option when it helps, with "price to check" in `value`. A blocked page is no reason to skip the view.
- Every claim comes from a page or from the person. Keep the page's own terms: "equipment included" is not "all included". Write "best", "only" or "according to tests" only when a page you opened says so.
- Put all options on the same footing: same fees, same extras, same period.
- For each option, find the condition that could spoil it for this person: a deadline, a closing day, a notice period, a limit, a commitment.
- Leave out an option that fails something they asked for, unless too few remain.
- Use a photo only if a page you read gives its address.

## 2. Pick the form

- Only one option left standing: text, no view.
- Exactly two options: one `<Compare>`.
- Three or more: one `<Item/>` each. A wider table turns into a long scroll on a phone.
- No `show_widget` tool: text only, with each option, its price and bare link.
- Conversation also relayed to an outside messaging app: show the view, and repeat each option, price and bare link in your message.

## 3. Show the view

Call `show_widget` once, with a `title` of 3 to 6 words and the view as `markdown`, without a code fence around it.

`detail` says in 20 words at most what sets the option apart for this person, then the condition that could spoil it. Never drop that condition to save space. `value` is the full price alone, never a sentence. Put nothing inside the tag. Add `src` and `alt` together for a photo.

```markdown
<Item title="Clay workshop" detail="Two hours, all materials provided. Saturday only, no refund" value="€45" href="https://example.test/clay"/>
<Item title="Tea box" detail="12 loose teas with an infuser. Order by Tuesday to get it in time" value="€32" href="https://example.test/tea"/>
<Item title="Seed kit" detail="Six herbs, ready to plant. Needs a sunny balcony" value="€28" href="https://example.test/seeds"/>
```

For two options, keep at most five criteria, the ones that decide, and six words per cell: columns are narrow on a phone. Bold the value that wins. Leave a blank line before and after the table.

```markdown
<Compare>

| Criterion | Hotel Alba | Hotel Brume |
| --- | --- | --- |
| Total, 2 nights | **€210** | €260 |
| Cancellation | Not stated | **Free** |
| Page | [Open](https://example.test/alba) | [Open](https://example.test/brume) |

</Compare>
```

If the call fails, fix what the error names and try once more. After a second failure, send the person every option with its price and bare link as text.

## 4. Give the verdict

- Close with one message of 45 words at most: the option you would take, tied to something they told you, then what could flip the choice.
- If a gap in the pages matters for the pick, name that gap precisely. Otherwise add no caveat.
- The view carries the numbers and the other options; do not go through them again, unless the conversation is relayed.
- This message closes the request: once it is sent, stop, with no further tool call.
