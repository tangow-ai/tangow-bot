# Design system: Material and layout

Part of the [design system](../design-system.md).

Glass, the ambient light, the scroll edge and where each surface sits. Colour slots and elevations are in [Tokens](tokens.md).

## Material

Content stays opaque. Navigation and controls take a material instead: a
translucent fill that blurs the ambient light and the thread under it, with a
hairline and an inner highlight. A material is not an elevation and never
carries content: no bubble, card or panel is glass.

| Material | Light | Dark | Blur | Use |
| --- | --- | --- | --- | --- |
| `chrome` | `rgba(255, 255, 255, 0.58)` | `rgba(36, 36, 40, 0.45)` | 30 px, saturate 160% | the sidebar |
| `control` | `rgba(255, 255, 255, 0.5)` | `rgba(44, 44, 48, 0.5)` | 12 px, saturate 170% | the header's action capsule, the composer, the hover pill, round buttons |
| `menu` | `rgba(255, 255, 255, 0.8)` | `rgba(44, 44, 48, 0.8)` | 30 px, saturate 180% | small menus, tooltips: a step more opaque, to stay legible over thread text |
| `list` | `rgba(250, 250, 251, 0.94)` | `rgba(40, 40, 44, 0.94)` | 40 px, saturate 180% | dense lists: the ⌘K palette |

| Material | Edge, light | Edge, dark |
| --- | --- | --- |
| `chrome` | `inset 0 1px 0 rgba(255, 255, 255, 0.7), 0 0 0 1px rgba(0, 0, 0, 0.07), 0 2px 8px -2px rgba(0, 0, 0, 0.08)` | `inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 0 0 1px rgba(255, 255, 255, 0.07), 0 2px 8px -2px rgba(0, 0, 0, 0.4)` |
| `control` | `inset 0 1px 0 rgba(255, 255, 255, 0.7), 0 0 0 1px rgba(0, 0, 0, 0.08), 0 2px 8px -2px rgba(0, 0, 0, 0.1)` | `inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 1px rgba(255, 255, 255, 0.08), 0 2px 8px -2px rgba(0, 0, 0, 0.5)` |
| `menu`, `list` | `inset 0 1px 0 rgba(255, 255, 255, 0.8), 0 0 0 1px rgba(0, 0, 0, 0.08), 0 12px 32px -8px rgba(0, 0, 0, 0.22)` | `inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 1px rgba(255, 255, 255, 0.09), 0 16px 40px -10px rgba(0, 0, 0, 0.7)` |

Under Reduce Transparency every material turns opaque: `chrome` takes
`sidebar`, the others take `card`. The ambient light stays.

iPhone draws `control` natively: `GlassBackdrop`
(`apps/mobile/components/glass.tsx`) fills a control under its content. On
iOS 26 and later it uses Liquid Glass (`expo-glass-effect`), tinted with the
material's `fill`; the system draws the blur, so `blur` and `saturate` do not
apply. Before iOS 26 it uses the system chrome blur (`expo-blur`). Under Reduce
Transparency, and on Android, it uses the material's opaque fallback. The
container keeps its own radius, edge and shadow.

The values live in `packages/ui-tokens/src/materials.ts` and reach CSS as
`--material-<name>-*`, `--ambient` (phone width included),
`--scroll-edge-blur`, `--thread-fade-*`, `--thread-under-composer` and
`--overlay-blur`. Screens
spend them through `rk-glass-chrome`, `rk-glass-control`, `rk-glass-menu`,
`rk-glass-list`, `rk-scroll-edge`, `rk-thread-mask`, `rk-thread-overlap` (which sets
`--thread-overlap` for the other two), `rk-thread-jump`, `rk-veil` and
`rk-ambient` (the shell and the sign-in pages)
from `packages/ui-web/src/materials.css`.

Panels and overlay windows are content a person reads and edits, so they are
opaque planes, as are the parts inside a card:

| Plane | Light | Dark | Use |
| --- | --- | --- | --- |
| `sheet` | `#F5F5F7`; `0 0 0 1px rgba(0, 0, 0, 0.07), 0 2px 8px -2px rgba(0, 0, 0, 0.08), 0 24px 48px -24px rgba(0, 0, 0, 0.22)` | `#232326`; `0 0 0 1px rgba(255, 255, 255, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 24px 48px -20px rgba(0, 0, 0, 0.7)` | the side panel, the settings and Customize windows |
| `group` | `#FFFFFF`; `0 0 0 1px rgba(0, 0, 0, 0.05)` | `#333336`; `0 0 0 1px rgba(255, 255, 255, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.04)` | a settings group or an activity day on a sheet |
| `well` | `#EEEEF1` | `#4E4E50` [white 9% on `surface`] | reading matter and fields inside a decision card; file and computer icons |

## Ambient

A neutral grey light falls from the top start corner over the whole window,
under the floating sidebar too, so the glass has something to blur. It has no
tint.

| | Light | Dark |
| --- | --- | --- |
| Desktop | `radial-gradient(120% 90% at 0% 0%, #FFFFFF 0%, rgba(255, 255, 255, 0) 62%), linear-gradient(160deg, #F6F6F8 0%, #E8E8EC 100%)` | `radial-gradient(110% 85% at 34% 0%, #303035 0%, rgba(48, 48, 53, 0) 62%), linear-gradient(165deg, #1E1E21 0%, #0D0D0E 100%)` |
| iPhone | `radial-gradient(130% 62% at 0% 0%, #FFFFFF 0%, rgba(255, 255, 255, 0) 100%), linear-gradient(165deg, #F3F3F5 0%, #E2E2E7 100%)` | `radial-gradient(130% 62% at 0% 0%, #36363C 0%, rgba(54, 54, 60, 0) 100%), linear-gradient(165deg, #19191C 0%, #0C0C0D 100%)` |

Dark desktop puts the light at 34% of the width, so it falls on the thread
rather than under the sidebar. iPhone has its own values, higher and from the
corner. At phone width the web adds a fade into the page background over the
bottom 22%, since Safari paints its toolbar in that colour. Don't: darken the
dark gradients further (their steps are already near the edge of perception),
or reuse the desktop values on iPhone.

## The light of an opening voice

While a voice opens in its own conversation, a pale light lies on the window's
edges: a frame that stays lit at 32%, and a wider light at 69% that goes down both
sides, one starting every `sweep`. When the voice is on, the light goes back up
from where it is, closes on the pill and fills it for a moment. Anything else
puts it out in `stepOut`: an error, the cross, another page or a dialog. It never
shows for a voice that opens away from its conversation.

| Clay | Light | Dark |
| --- | --- | --- |
| `ball` | `rgba(252, 192, 165, 0.88)` | `rgba(192, 112, 83, 0.53)` |
| `capsule` | `rgba(186, 195, 255, 0.88)` | `rgba(121, 127, 214, 0.53)` |
| `block` | `rgba(186, 240, 206, 0.88)` | `rgba(40, 126, 82, 0.53)` |

The three stand out from `background` about equally where the light is strongest: a
CIEDE2000 difference of about 15 in light and 20 in dark, as the web draws it. Retune one
against the others.

It is the one colour that lies over the whole app, above the glass: `multiply` in
light, which tints what is pale and leaves ink as it is, and `screen` in dark,
which only adds light. It takes no press and assistive tech never meets it. It
fades over about 130 px from the edge, 83 at phone width. Under reduced motion it
is the frame alone, still, at 58%. Under Reduce Transparency it stays, like the
ambient light: it is light, not a surface that something shows through.

iPhone draws the same light with gradients that only slide and fade (`lightAt` in
`apps/mobile/lib/voice-light.ts`), inside a frame as round as the screen's own corners, and
around the island.

Values: `voiceLight` in `packages/ui-tokens/src/materials.ts`; classes:
`rk-voice-light*`; component: `VoiceLight`. Don't: use a red, mix two hues, or let
it reach the messages.

## Whose turn it is

The voice's pill shows who speaks and whether the bot has understood, in the header and
detached. None of it changes the pill's width or the head's size.

| The pill shows | When |
| --- | --- |
| bars in ink | the microphone is open: they follow it |
| a low wave in the bot's clay, from the microphone to its head | the bot thinks: words were understood and the microphone has been quiet for 300 ms, or the bot works, and its voice is silent. Without work or an answer it leaves after 8 s |
| bars in the bot's clay that follow its voice | the bot's voice is heard, and for 600 ms after it so that they hold between two words |

Words are understood about a second after they are said, so the microphone tells when the person
stops, not the words. Late words never stop the wave. The person talking again does, for as long as
they talk, even while the bot works. Nor do late words bring it back once the voice answers. In a
room that has not been quiet for 5 s, the wave shows a second after the last word instead.

The bars do not fall to dots between a sentence and its answer. After any sound they stay at 6 px for
700 ms, then sink over 500 ms, unless the wave takes over. After a single short word they may sink
part of the way first, because the word is understood about a second later. The wave lifts all five to 6 px of their
20, and its crest reaches 12 px as it passes, every 1.6 s. It rises in about 50 ms and falls in about
170 ms, and each bar shows the higher of the wave and the sound, so the voice lifts the bars from the
wave. The colour of the whole row fades over `arrive`. All of it shows over a closed microphone, never
while the voice opens or is paused. Under reduced motion the bars hold a low arch in the clay, 12 px
at its middle, while the bot thinks or speaks, and rest as dots in ink otherwise.

The clay of a thin mark on glass reads at 3:1 or more, so some differ from the body's:

| Clay | Light | Dark |
| --- | --- | --- |
| `ball` | `#A34B50` | `#C9757A` |
| `capsule` | `#8287AD` | `#9297BE` |
| `block` | `#67937A` | `#96BCA3` |

Values: `voiceClay` in `packages/ui-tokens/src/materials.ts`; component: `VoiceBars`;
timing: `apps/web/src/lib/live-voice-turn.ts`.

## Scroll edge

Content passing under the header fades out instead of meeting a band.

- Web: a 64 px layer at the top of the thread, blurred 20 px and masked at
  55%. Beside the sidebar it only blurs: a tint would stop at the column's
  edge against the ambient light. At phone width it also takes the page
  background at 0.96, 0.85 then 0, the colour Safari paints its status bar,
  so the two meet without a line. The thread is masked: transparent to 60 px
  and opaque from 84 px, so a dark bubble leaves no smear under the title.
- Web composer: the thread runs 80 px under it (its 12 top inset, 48 bar and
  20 bottom gap) and fades from the bar's top edge to 48 px below it, so the
  glass blurs the thread and nothing shows in the gap under a one-line bar.
  It stops above the composer instead while a notice, a reply chip or the
  mention picker sits over the bar: it would show through their tints.
- iPhone: the bar is transparent. Its back and action buttons take Liquid
  Glass natively on iOS 26. The native scroll-edge effect can dim the entire
  inverted list, so the thread disables it with `ScrollViewMarker`. The iOS
  app builds `react-native-screens` from source because Expo's precompiled
  module omits the marker. `ThreadScrollEdge`
  (`apps/mobile/components/ambient-background.tsx`) lays the ambient itself
  back over the bar's height plus a short fade (24 pt on Home and Your turn,
  40 pt in a conversation): opaque down to 65%, so nothing reads behind the
  status bar or the buttons, then an eased fade to 0 through a gradient
  mask. It repeats the ambient where it sits, so the edge only shows over
  content. Don't step the fade over strips: each step reads as a line over a
  dark bubble. Don't lay `background` there: the ambient's light corner is
  brighter, so a flat page tone reads as a band ending in a line.
  The thread sits on the narrow ambient. Its fade into the composer row ends
  on `ambientFloor`, the ambient's last stop.

Do: strengthen the edge until the title stays legible over a user bubble
passing under it.

## Layout

- Sidebar: floats 8 from the window's top, bottom and start edges, a 56 `rail`
  and a 264 `sidebar-pane` column beside it, radius 18, on `chrome`. Its rows
  are `rounded-row`.
- Header: no band. The avatar and the name sit on the ambient light; the
  actions sit in a 36 px `control` capsule. Chrome icons are full ink.
- Voice away from its bot: the header's 36 px pill, 440 wide at most (400 in a window under 768, or where the
  header's row has just room for it; 16 from each edge on a phone, and the row's width where
  that is under 448), on
  the same `rk-glass-control`, at one place on every page of the shell. It is centred in the
  header's row, and takes the row under it where that one is too narrow. The document is marked
  `data-voice-detached`, and what lies there starts lower or stops 16 before it. It stays above
  every dialog, which stands in the room under its lower row. There it is centred on the window,
  always on that row, and eases to `rk-glass-list`, since the veil would show through `control`. Over
  the image viewer, black in both themes, it takes the dark theme. A name too long for the pill
  takes `rk-voice-name`, here and in the header: no ellipsis, it runs to the end of its room and
  fades out over the last 16, so one word space follows it. A name that fits is not faded.
  The pill travels from one place to the next, and a change midway starts from where it is
  drawn (`VoicePillTravel`). Between two pages it flies on the `list` fill, as the title or the
  thread it crosses is already in place. When the voice ends, an inert copy of it, on that
  same fill, closes on the face, behind the title in the header. What it covers takes no press
  until it is gone, and no hover until the pointer moves. While a first voice opens the pill is
  closed, without bars, speaker, microphone or room for them. They come when the person can speak. A resumed
  voice keeps the open pill, so that its cross never comes under the finger that pressed "Resume".
  A pill that travels or ends while it opens starts from the width it had. Pausing moves neither its edges nor its cross: the bars, the
  speaker and the microphone share the width of "Resume". When "Resume" fails, one link stands centred in its place,
  in ink with a 35% underline, solid on hover: "Reconnect" opens the service's connection, "See why"
  leads back to the bot's conversation for a spent limit or a microphone, "Try again" resumes in
  place. It is always an action, never a state. Back in that conversation the pill closes, and its
  [line](thread.md#why-the-voice-did-not-open-or-stopped) says the rest.
- Silent bot: the speaker between the bars and the microphone mutes its voice. Grey with waves,
  the bot speaks; on ink, filled and struck, it writes, its bars at rest. In its conversation the
  words join the [thread](thread.md#a-voice-reply-in-the-conversation). Away from it the pill
  grows into a card, 440 wide on `surface` with the `menu` edge, radius 20 (`VoiceCardText`): the
  face, the name and the text share one inner edge at 16, the buttons stand 16 from the other. Six
  lines show whole; a longer text shows five and an ellipsis, then "Open the conversation with"
  the bot, a 44 px row in medium ink with a 35% underline. It grows in `pivot`, when a pointer
  presses nothing in it, and at once under reduced motion. The page makes room for it
  (`--voice-card`). It leaves once read (`readingTime`) and the keyboard is off its link, or as
  soon as the person speaks, and the conversation stays unread. A reply written in the open
  conversation does not come back in a card. A question stays until it is answered, under the name
  alone.
- Composer: `control`, at least 48 high, radius 24, the column's width,
  floating 20 above the window's bottom edge. iPhone: a 48 pill beside a
  separate 48 × 48 attach button, 34 above the bottom. The mic stays in it.
- Side panel (the bot page, bot creation, group settings): floats like the
  sidebar, inset 8, radius 18, on the opaque `sheet`; the thread runs under
  it and no line separates them. Settings stay in groups on `group` with a
  segmented control. Activity groups by day on web, as on iPhone, each day a
  `group`. Below `lg` the panel takes the whole column on the page background,
  with no inset or radius: Safari paints its bars in that colour, so a sheet
  there would read as cut at the top and bottom.
- Overlays (settings, Customize, models, memory, voice, messaging, skills,
  integrations): an opaque `sheet` window, radius 24, on the `rk-veil`
  (`overlay`, the thread blurred `--overlay-blur`, 20 px). `DialogContent` and
  `AlertDialogContent` draw every dialog this way; overlay windows pass
  `variant="window"`. Their
  navigation is an inset panel like the app's sidebar: 8 from the window's
  edges, radius 16, on `group`, the current section on `sidebarAccent`.
  Sections are cards on `group`, as in the side panel. At phone width a window
  takes the whole screen on the page background, like the side panel, and its
  navigation becomes a row of tabs, the current one on `group`.
- Menus, the account menu included, are `menu` at radius 14 with rows of 8;
  the palette is `list` at radius 20 with rows of 14 (`rounded-card`), the
  selected row on `sidebarAccent`, as in menus.
- On iPhone, a run failure sits above the composer on a 44 px `destructive` tint
  at 8%, `rounded-full`. On web it is a [line in the thread](thread.md#failed-run-line).
- Phone width on web and iPhone screens outside the thread take the same
  chrome: round buttons and capsules on `control`, lists and groups on the
  ambient light. On web the bot list is the sidebar itself, as its own page,
  as in the iPhone app: the bare route (`/app`) shows it full screen on the page
  background, which Safari paints its bars in, with no row highlighted. A chat opens as a navigation and the thread header's back
  control returns to the list, so the browser's back gesture does too.
- Quick bar (macOS, the global shortcut): a 680 `w-quick-bar` piece of the
  thread floating over other apps, `rk-quick-bar` (the opaque `background` with
  the `menu` edge and the `floating` lift) in `rounded-composer`. Its top row is
  the composer's `bar` variant: the 28 avatar, the field and the composer's own
  buttons, 11 from the edges. Below a hairline 14 in, the messages since it
  opened pad 16 and 20 and scroll past `max-h-quick-bar-thread` under the scroll
  edge; a `tertiary` **Open in Tangow** sits at the bottom end.
- Voice over other apps (macOS): while another app is in front or Tangow is hidden, the same pill
  also floats in a transparent window, 440 wide at most with 16 at each end for its shadow.
  Nothing there can be blurred, so it takes the `list` fill and keeps the `control` edge. Its name
  and its bars drag it; its head brings Tangow to the front. A silent bot's card opens there too,
  and then not in Tangow nor as a notification, with the `control` edge. Its text does not drag.
- Desktop window: the system's opaque window; the glass blurs the app's own
  ambient light, never the desktop. A window the app draws takes radius 26.
