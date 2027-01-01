# Home widget format 1

Each JSON file is a standalone case with three keys.

- `now` is the fixed instant passed to the normalizer.
- `input` is the complete bot request.
- `expected` is either `{ "frames": [...], "expiresAt": "..." }` or `{ "errors": [...] }`.
  Clearing yields an empty array and a null expiration. All output dates are UTC with milliseconds.

Render each entry in `expected.frames` directly. Each has `at`, `summary`, `background` and
`tree`. Use the tree's explicit `frameAlign` for the whole canvas as well as each node's frame.
A root stack or text without `padding` gets 16; a root `zstack` keeps none.
A missing replacement summary inherits the initial one. The app supplies its own empty state.
Frame size counts compact UTF-8 JSON, including the summary and timestamp.

The thirty trial drawings use fictional data. Their expected frames were derived independently
from the trial drawing rules and the checked-in icon paths. Keep these fixtures as shared
reference data for the server, Swift and HTML. Review intentional format changes against the
drawing rules before updating expected frames. JSON property order and whitespace are immaterial.
