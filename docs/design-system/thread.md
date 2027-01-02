# Design system: The thread

Part of the [design system](../design-system.md).

The thread's own elements: work cards, routine and skill lines, messages and their grouping. The shared rules are in [Primitives](primitives.md).

## Task card

A delegated task's result on `Surface variant="outlined"`, full column width: a
`doc.text` glyph in ink, the title (announced as a header), the brief in `meta`
on two lines, a `border` hairline, then the result. The whole card is one
target and opens the brief and result whole in a sheet. A finished task shows no status word; running,
failed and cancelled show a status symbol (`circle.dotted`, `xmark.circle.fill`
in `destructive`, `stop.circle`) and word under the title.

Web and desktop share this exactly: `apps/web/src/components/TaskCard.tsx`
exports `TaskCardSurface` (the visual card alone, `lucide-react`'s `FileText`
glyph) and `TaskCard` (the whole card as a button that opens a `ui-web`
`Dialog` with the brief and result).

## Routine run line

A routine run shows only when it has something to say or failed. A run that
ended with words is the bot's message: a bot bubble whose markdown never loads
remote images, with the routine's name above it as the `OriginLabel` that
opens the run. A silent, queued, running or cancelled run draws nothing.

A failed run is a log line, not a card: no box, a 44 pt row with
`xmark.circle.fill` in `destructive`, the routine's name (`rowName` 500, never
truncated) and, muted, the reason in plain words ("No model connected",
"Sign-in expired", "No usage left", "Model unavailable", "Computer
unavailable", "Model error"). Consecutive failures of one routine
fold onto the newest, which adds "# failures since <time>" (`time`, tabular,
with the weekday when the first failed on another day) and opens the newest
failed run. Hidden runs do not break a fold; anything shown between two
failures does. Between two failure lines a time marker only says the day, when
it changes, and they stack with no gap; a message keeps the thread's spacing.

`packages/core/src/routine-roles.ts` is the one `routineRoles` both mobile and
web read from: a `message` or `failures` role per shown run and the runs it
hides, with the failure kind
classified by the core, never the raw error. Web renders the message in
`thread-row.tsx` and the line as `RoutineFailureLine` in
`apps/web/src/pages/shell/routine-run-line.tsx`, with `lucide-react`'s
`CircleX`.

The failure's repair, when it has one, is the same button as on a failed run's
line, under the routine's name.

## Failed run line

A run that failed leaves a line where its reply would have ended, and it stays
there: `CircleX` (`xmark.circle.fill` on mobile) in `destructive`, one sentence in `rowName`
500, then under it, aligned on the sentence, the `quickReply` button that repairs
it. A spent or unavailable model opens that bot's model choice, an expired
sign-in and a missing model open Connections, and nothing else has a button. A
missing model is a step to take, not a breakdown: no cross, no exclamation. Only
the bot's owner sees the button.

Only the newest run a bot ended keeps its red cross and button. Once the bot ends
another run, completed or failed, the earlier line turns `mutedForeground` at 400
and loses its button; a stopped run changes nothing. This holds for a routine's
line too. A line that cut a reply sits 3 px under its bubble. In a group the line
carries the bot's avatar and name, unless the reply it cut already does.

Debug mode adds "Details" under the line: the original error, whole, in a `mono`
block that scrolls past about ten lines, with Copy on the same row. A screen
reader hears the sentence when the failure arrives, never when a conversation
opens. `packages/core` decides `settled` and `cutsReply` on the row;
`apps/web/src/pages/shell/run-failure-line.tsx` and
`apps/mobile/components/run-failure-line.tsx` draw it, and `failureRepair` in
`packages/core` picks the button.

## A skill in the conversation

A skill a bot learns, improves or deletes draws one line per skill under the
bot's message: `BookOpen` and "Skill learned · <name>", "Skill updated · <name>"
or "Skill deleted · <name>", the `meta` of `MessageBubble`. It opens the skill
in the bot page's Knowledge tab, or the list when the skill is gone or not the
reader's. A "Skill deleted" line names the skill without a link, on web and
iPhone, as does any line in a group on web, since a group has no bot page. A message with no text draws the line alone through `MessageMeta`.
A line that arrives live rises (`rk-arrive`) and its icon pops (`bui-pop-in`),
both over `--duration-arrive`, half of it late, as on iPhone; a line in loaded
history is still, and reduced motion stills both. The `skill_source` block
carries the skill; `skillSourcesOf` in `packages/core/src/skill-source.ts` reads
it.

## A voice reply in the conversation

What the live voice answers alone sits in an ordinary bot bubble with one glyph
under it, on the page: the bars of the button that opens voice mode, 14 px wide,
in `mutedForeground`. `voiceGlyph` in `packages/ui-tokens` holds the shape for
web and iPhone, without side bearing, so the first bar starts on the text's left
edge. It sits 6 px below the bubble, which stays as tall as an unmarked one. The
reply closes its group, so the normal gap between groups follows the glyph. Its
accessible name is "Voice" and no word is visible. The person's spoken messages
have no mark. The reply loads no remote image, and automatic read-aloud skips it.

A silent bot's voice is written at the end of its conversation as it speaks, as any answer being
written, with the same glyph (`voiceWordsRow`). The saved reply takes its place without moving, and
the person's sentence comes above it at that moment. Words that only announce an answer the thread
will get in the bot's own words are not written there. Assistive tech hears the saved reply, once.
The pill's bars stay in ink and follow the person alone. The cursor of any answer being written
stands right after its last character.

## Why the voice did not open, or stopped

When the voice does not open, a failed run's row (`FailureRow` in
`run-failure-line.tsx`) ends that bot's conversation: the cross, one balanced
sentence, and a `quickReply` button only when it repairs. A refused sign-in or
key names the service and offers "Reconnect", which opens its connection in
Settings. A spent limit offers "Change service", which opens Settings > Voice >
Voice mode and starts no voice. A blocked microphone names Tangow in the desktop
app, and on a Mac offers "Open Mac settings", which opens the microphone page of
System Settings; in a browser its sentence says what to allow. The Mac app shows
the same line when the microphone only gives zeros for 2 seconds, as macOS does
once the setting is turned off while Tangow runs: as the voice opens, or at any
time with the Mac's own microphone. A missing
microphone and any other failure have no button: the voice button is back in the
field just below.

When the voice stops by itself, after 2 minutes without speech or at its
30-minute limit, that is no failure: a `SystemLine` in `text-meta`,
`mutedForeground`, centred, no icon and no button, since the pill already offers
"Resume". Any other cut stays a silent pause.

The line never shows in a group or another bot's conversation. A newer end
replaces it, and it leaves when the voice opens again, when a message is sent to
that bot, when its button is pressed or on a reload. `useVoice` owns it as
`line`, `use-voice-line.ts` chooses the words and `voice-line.tsx` draws it. One
visually hidden `role="status"` in `Shell` announces it, including from another
page or under a dialog, so the line itself has no role.

## A background task in the conversation

While a background task the bot started runs, the conversation header shows
`BackgroundTaskRing` right of the bot's name, inside the same button: an ink arc
turning on the avatar disc, the count in its centre (`9+` past nine). The button's
name adds "{n} tasks running". The ring fades in (`animate-ring-in`) only when it
arrives in an open conversation, never on load. Under the last shown message of
the run that started it, each task draws a line through the same `meta` as a skill
line: a spinning `Loader2` and "<name> · Running", where the name is the bot's,
else the start of its brief. It opens the bot page's Activity, where the task can
be stopped, and leaves no line once the task ends. Groups show neither. The list
is the thread's `backgroundTasks`; `backgroundTasksByMessage` in
`packages/core/src/background-tasks.ts` places the lines.

On iPhone the ring (`apps/mobile/components/background-task-ring.tsx`) joins the
title once the thread has loaded: tasks already running stand open from the first
frame, a task that starts later widens the title with a spring (damping 0.5,
response 0.5 s). The digit rolls up on a change with a small pulse, and the ring
closes over `motion.morph` without a bounce. Its arc, and the line's spinner,
turn on the native driver. The title's `accessibilityLabel` adds the count.
Reduced motion: no spring, no roll, a still arc. The line goes through
`BubbleMeta` with a `"spinner"` icon, rises in like a live proof line without the
tap, and opens the bot page (Activity by default); on a shared bot it is plain
text.

## A skill on iPhone

On iPhone a skill line opens the skill's own screen: its SKILL.md, edited like a
memory document, and Delete under the header's `⋯`. The field holds a draft only
while it is edited, so it never shows a text the server no longer has. A refusal
reads as the server's sentence only for a conflict or a bad request, else as
what failed ("Could not delete skill").

## MessageRow

The scaffold around a bot message: who is speaking, never a fill of its own.

Props: `avatar`, `author`, `children`, `trailing?`, `showAuthor?`,
`showAvatar?`, `hasAvatarColumn?`. Messages are grouped by `computeMessageGroups`
(`packages/core/src/message-grouping.ts`, see Grouping). In a group thread the
author (`text-author`, inset 16 so it lines up with the bubble text) heads the
first message of a group and the avatar (`w-message`, bottom-aligned) sits at
the foot of the last one; the other rows keep the avatar column empty so every
bubble shares one edge, 8 from the avatar. A single-bot thread passes
`hasAvatarColumn={false}`: no name, no avatar, no gutter — the header already
says who this is. No row carries a permanent time; web reveals it on hover or
focus. The root is `group relative`, which reveals a `HoverPill` passed as
`trailing`.

The native mirror (`apps/mobile/components/message-row.tsx`) has the same
props with a `mono` flag.

Used by: every bot message in the thread, cards included.

## MessageBubble

What a bot said: `bg-chat-bot rounded-bubble shadow-bubble`, 12 × 16 padding
(11 × 16 on iPhone), fitting its content up to 82% of the thread (single bot)
or 88% of the column (`inGroup`).
`meta?: Line | Line[]`, with `Line = { label, icon?, onClick?, className? }`,
draws the proof lines inside the bubble, under the text, stacked left, one per
line in `text-meta` `mutedForeground` with a 14 px leading `icon` and a chevron
when it opens something. A label truncates to one line. A line with an
`onClick` is a link (`role="link"`, as on iPhone) named by its label; the icon is
decorative. `MessageMeta` draws the same lines on their own, at the bubble's
16 px inset with no bubble, for a message that is only lines and for the glyph
under a voice reply. A bot's own markdown never reaches this slot, so text that
looks like a line is not one. Its `data-slot="message-row-bubble"`
scopes the markdown rules for a bubble: code on `background`, tables without a
surface, their hairlines running edge to edge.

One message is one bubble: never split a message by paragraph. Agent steps sit
above the bubble, unfilled.

A link in a bubble, bot's or person's, is ink: the bubble's text colour, underlined 1 px at
0.2em, as a 35% veil of that ink in a bot bubble and 45% in the person's, solid on hover
(web). There is no link colour token.

The native mirror is `apps/mobile/components/bot-bubble.tsx`. It caps its width
with a number computed from the window: a bubble that fits its content has no
definite width, so a percentage (its own, or the markdown's `100%`) measures the
text wider than it draws and clips the last line.

Used by: bot narration (text and progress).

## UserBubble

What the person said: `bg-chat-user` (ink in light, tone on tone in dark),
`text-chat-user-foreground`, `rounded-bubble`, 12 × 16 padding (11 × 16 on
iPhone), `whitespace-pre-wrap`, at most 78% of the column, aligned to the end edge. The
dark fill belongs to the person or an agent they connected. A bot never gets it.

An agent’s messages carry one “via {name}” under the last bubble in a group,
aligned to the end with a 12 px inset, in muted `meta`. There’s no avatar.
On web, desktop and mobile, agent text folds after five displayed lines with a
fade and “Show more” inside the bubble. “Show less” folds it again. The person’s
own messages fold after 20 line breaks on web and desktop.

Used by: user messages.

## UserAvatar

The person, wherever they appear without a photo: their initials on
`bg-chat-user` with `text-chat-user-foreground`, the colour of their own
bubbles, in a round disc. A photo, when set, fills the disc instead, and the
initials come back if it fails to load. Props: `initials`, `image?`; size it
through `className` (`size-6 text-label` in the sidebar, `size-14 text-title`
in account settings) or `style`. Mobile mirrors it in
`apps/mobile/components/user-avatar.tsx` with `size` and `fontSize?` props.

Don't: draw initials on `accent` or `muted` — in dark mode those sit a shade
from the sidebar and the disc disappears.

Used by: the sidebar account menu, account settings, the user half of a
one-bot `GroupAvatar`, the mobile home header and account screen.

## Grouping

Consecutive messages from one author form a group: 3 between their bubbles, 14
between groups, 0 between two consecutive asides. A group breaks on a new
author, a time marker, more than five minutes, a reply, an aside (handoff, bot
message markers) and any card, which is always a group of its own.
`computeMessageGroups` is the one source of truth for web and mobile; call it
once per list, on the chronological messages, and read its result by id.

## Interstitial

A handoff between two bots, centred between messages and quiet enough to skip.

Props: `avatars` (usually a `StackedAvatars` at 17), `children`, `onClick?`. It
is a `div` until `onClick` makes it a `button` that fades on hover.

A marker cuts the bubble group around it; consecutive markers stack with no
gap. A handoff reads as a centred line between two 28 × 1 hairlines.

Used by: `bot.message.sent`, `bot.message.received` and `handoff` entries.

## StackedAvatars

The bots behind a group, a delegation or a receipt, in one glance.

Props: `items: { identity?, working?, character? }[]`, `size: 14 | 16 |
17 | 20` (native adds 28 for a header, with a round `+n` pill), `max?` (default 3), `label?`. Composes `BotAvatar`; each avatar after
the first slides under the previous one by 5, 4 or 3 px depending on the size,
and the rest collapse into `+N` in `text-label`. With a `label` the stack is a
`role="img"` carrying that name; without one it is `aria-hidden`, which is right
whenever the sentence beside it already names the bots.

Do: keep `max` at 3 in a header. Don't: reach for it at 26 or above — that is a
single `BotAvatar`.

Used by: the thread header, interstitials, mobile headers.

## WorkingLine

The only thing that moves while a bot works: a working avatar, what it is doing
in `text-working`, and the elapsed time in `font-mono text-mono tabular-nums`.

Props: `avatar?`, `label`, `startedAt?`. The root is a `role="status"` region;
the duration is `aria-hidden` so a screen reader hears the sentence once
instead of every tenth of a second. The tick comes from `useElapsed`, exported
from the same package and shared with the loading states in
`apps/web/src/components/ai/`: under reduced motion it freezes at its first
reading, so nothing animates a number at someone who asked for stillness.
`avatar` is optional: omit it (as the reconnect and update-progress loading
states do — there is no bot) and the reserved avatar column disappears too,
instead of leaving a blank 26 px gap.

Used by: the bottom of the web thread during a run. Mobile shows a typing
bubble instead (`apps/mobile/components/typing-bubble.tsx`): three pulsing dots
in a `chatBot` bubble, or the live activity line in `Shimmer` when one bot is
working and its activity is known.
