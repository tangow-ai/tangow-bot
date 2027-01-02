# Voice mode: the entry and the header pill (web and desktop)

Built on the server side (`voice.live`, `voice.status.live`, `startLiveVoiceDeadline`). Out of scope: a real provider, the large view, iPhone.

## The session

`apps/web/src/lib/live-voice.ts`, no React. One object per session, never reused:

    openLiveVoice({ botId, spaceId, onReady, onEnd(end) }) -> { setMicrophone(open), levels(), close() }

- It alone owns the microphone track, the peer connection, the `<audio>` element, the sound meter, the server stream and the deadline. `close()` releases them all, once; `onEnd` fires at most once.
- Order: microphone, deadline, offer, ICE gathering (one second at most), `voice.live`, answer. A microphone granted after `close()` is stopped at once.
- It ends on `ended`, a closed or failed stream, the deadline, a failed peer or an ended microphone track. It never reconnects. A refused microphone is reported apart from a lost session.
- `levels()` gives five bands of the voice, from 0 to 1.

## The state

`use-voice.ts` holds one mode, with the bot the voice belongs to:

    { kind: "off" } | { kind: "live", phase: "opening" | "on" | "paused", bot: { id, spaceId } }

- **Offered** with a live provider, in a one-to-one thread, on a private bot of your own, with an empty composer and no active or waiting run: the composer's trailing slot shows `stopButton ?? disc`.
- **Off** with the cross, or when the bot is deleted. A refused microphone also goes off, with the browser's message in the composer's error banner. When a voice is resumed, a refusal leaves it paused.
- **Detached** when its bot's conversation is not the one shown: another bot, a group, another space, Library, Your turn in the conversation's place, the phone's chat list. Also when a dialog or a panel lies over that conversation. The voice goes on.
- **Paused** on every other end, and when something the pill cannot sit above covers the page: the computer's screen or its boot (its header is full of controls, and all that lies under it is a screen to act on), a widget the browser shows in full screen (nothing can be drawn over it), the desktop window hidden or minimized, the computer locked, asleep or switched to another user. Another browser tab does not pause.
- `paused` means no session exists. "Resume" opens a new one, with the microphone open whatever it was before.
- **The microphone** is closed when the person mutes it, and while a run waits on a secret or on a card that is not shown. When that wait ends, it returns to how the person left it. This also holds for a voice resumed during the wait.
- **Away from the thread**, the same rule reads `spaces.list` every three seconds, in a hidden tab too. A bot that waits without a listed card counts as asking for a secret, and a failed read changes nothing. A secret asked while the person is away can therefore be spoken over for up to about three seconds. The server still refuses to write that speech.
- Opening voice cancels dictation and read-aloud. While it is on or paused, the disc, dictation and read-aloud are hidden in every conversation.

Rejected: the session inside a React effect (its resources would follow renders, and Strict Mode opens it twice); a second hook beside `useVoice` (two owners for "one voice at a time"); page visibility (macOS may report a covered window as hidden).

## The pill

`thread-header.tsx` turns the title into it, and `voice-pill.tsx` holds its controls. The avatar keeps its place and size.

- On: avatar, name, five bars, microphone, cross. The bars are hidden until the bot is connected, and rest as dots in silence, when muted, when the connection drops, without a sound meter and with reduced motion. While a card holds the microphone, its button is disabled but stays in reach.
- Paused: avatar, name, "Resume", cross.
- 12 px between elements, 32 px discs with a 44 px target, 36 px high, 8 px at least from the header's other controls. The name keeps its size and is cut when room lacks.
- It uses the glass of the header's other controls. On a wide dark window the ambient light behind it is brighter, so its edge shows less there.

### Away from its bot

`DetachedVoicePill` is drawn once by the shell, over every page: the same avatar, name, bars, microphone and cross. The avatar and name lead back to the conversation, in its own space.

- Where the column leaves the conversation's title about 250 px beside it: centred in the header's row. A long title stops before it.
- Everywhere else, and always at phone width: the row under it, and the page starts lower.
- It is centred on the column, so its horizontal place follows the list and the panel. It travels from one place to the next, and back to the header, on the house spring.
- It stays above every dialog, sheet and panel, the same element, even over its own conversation. While a dialog is open it is centred on the window, as the dialog is, on the row under the header at every width, and its fill is nearly opaque: with the usual glass, the veil made it look disabled. Over the image viewer, black in both themes, it takes the dark theme. Dialogs report themselves through `DialogCompanion` in `packages/ui-web`.
- A dialog stands in the room left under the pill's lower row. What takes the whole screen (image viewer, exchange between bots, phone-width Settings, Customize and bot page) keeps its header at the top and starts its content under the pill; at phone width the viewer's actions go there too.
- Tab goes from the dialog's last control to the pill and back. Escape on the pill closes the topmost dialog only. The avatar and name close every dialog, unless one refuses, as Settings does while it saves.
- While a card waits in the bot's own conversation, the name becomes "{name} is waiting for you", paused or not. It reads the cards of Your turn, so a new one shows within about three seconds. Only the name is cut, never the rest, and it fades out at its end instead of taking an ellipsis, whose leftover room looked like a missing word. Touching it leads to the conversation. In that conversation the card is enough, and the pill keeps the name alone.
- While the voice is on, its bot's conversation is marked read as replies arrive, with the same call as opening it. Its cards stay in Your turn. Nothing is marked while the voice opens or is paused, and what came then stays unread after Resume, which never says it. A conversation the person marked unread by hand in this window stays so.
- 400 px wide at most, so that a ten-letter name stays whole beside "is waiting for you", then the name fades out. 356 px in a window under 768 px, and where the header's row has just room for the pill, whose title would be cut. In a window narrower than 480 px it stops 16 px from the window's edges, like the dialogs under it, and what a cover shows starts about 24 px under it. The cross of Settings, Messaging settings and Customize stands on the axis of the pill's cross when the name is long enough for the pill to fill that width. At least 16 px from other controls.

## The desktop window

No pill, no voice. On macOS, the voice goes on while the window is hidden, minimized or closed by its red button, as long as the pill floats over the other apps. The main process is the judge, never the page: it shows the pill, and counts it as shown only once macOS says it is on the screen. It pauses the voice, by one message that the preload exposes as the optional `window.onHidden`:

- at once, when the window is hidden and no pill is open. That is every case on Windows and Linux;
- after two seconds without the pill on the screen, which it then closes;
- after 31 minutes hidden. A voice ends by itself at 30, so this only stops a page that would claim a voice to keep its window. A hidden page cannot open another pill;
- when the computer is locked, goes to sleep or switches to another user (`lock-screen`, `suspend`, `user-did-resign-active`).

Older desktops lack the message, and voice works there without this pause. There is no message for the return. Changing server closes the pill, so it pauses too.

While the pill is open, and only then, the page is exempt from Chromium's slowing of hidden pages. A window closed by its red button is not destroyed meanwhile: its usual 15 minutes start when the pill closes.

While the voice is on, the desktop holds back the notifications of what the voice reports, and no others. The server names those runs to the app with `reports`: a run that a spoken request started, one that continues a spoken request left unread, and one whose card took a spoken answer. A routine, another bot's message and a typed request notify as usual. A spoken request that joins a typed run is both said and notified. A silent voice counts only while its card floats over the other apps, and never for a secret.

The message asks. A page that ignores it keeps a microphone it already had, hidden or not, as it could before.

macOS also reports a window covered by another app as hidden, so the main process first checks that the window is really no longer visible.

## Tests

- Unit: the session, the state, the preload's bridge, and that the pill's buttons stay out of the title bar's drag area.
- `apps/web/e2e/live-voice.spec.ts` runs over a real connection. The scripted provider answers with a placeholder no browser accepts, so `live-voice-peer.ts` answers the app's real offer from a second peer in the page. Chromium needs its test microphone, the `microphone` permission, and WebRTC allowed over loopback: over the machine's own addresses the two peers often fail to connect.
- CI does not run the browser suite.
- A person running the scripted provider by hand cannot open the voice. The first hand test needs a real provider.

## Copy

Accessible names "Voice" (existing), "Mute microphone" and "End voice", since icon buttons have no text, and two visible texts. Without "Resume", a person would think the voice still listens. Without "{name} is waiting for you", nothing near the pill says why the bot stopped: its card is on another screen.

## Known limits

- A secret asked while the person is away: the three seconds above. The bot has already told the person to type it on the screen.
- The macOS quick bar is another window: it still offers dictation during a voice.

## Still open

- **On a real Mac**: whether the pill comes up, and the voice goes on, after Hide Tangow, minimizing and the red button, and whether its head brings the window back from each. Also whether the voice pauses on a locked screen, on sleep and on a switch to another user. No automated test covers the system's own events.
- **Echo**: only a real computer with speakers can judge it.
- **ICE without trickle**: the API takes one offer, so a VPN or many network interfaces can delay opening, by one second at most.
- **After the first hand test**: the bot's colour on the bars, tuning on real speech, the working arc around the avatar.
- The changelog entry lands with the feature.
