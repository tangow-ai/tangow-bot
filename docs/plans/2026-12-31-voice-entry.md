# Voice mode: the entry and the header pill (web and desktop)

Built on the server side (`voice.live`, `voice.status.live`, `startLiveVoiceDeadline`). Out of scope: a real provider, the detached pill, the large view, iPhone.

## The session

`apps/web/src/lib/live-voice.ts`, no React. One object per session, never reused:

    openLiveVoice({ botId, onReady, onEnd(end) }) -> { setMicrophone(open), levels(), close() }

- It alone owns the microphone track, the peer connection, the `<audio>` element, the sound meter, the server stream and the deadline. `close()` releases them all, once; `onEnd` fires at most once.
- Order: microphone, deadline, offer, ICE gathering (one second at most), `voice.live`, answer. A microphone granted after `close()` is stopped at once.
- It ends on `ended`, a closed or failed stream, the deadline, a failed peer or an ended microphone track. It never reconnects. A refused microphone is reported apart from a lost session.
- `levels()` gives five bands of the voice, from 0 to 1.

## The state

`use-voice.ts` holds one mode, so a call and a voice cannot both be open:

    { kind: "off" } | { kind: "call" } | { kind: "live", phase: "opening" | "on" | "paused" }

- **Offered** with a live provider, in a one-to-one thread, on a private bot of your own, with an empty composer and no active or waiting run: the composer's trailing slot shows `stopButton ?? disc`.
- **Off** with the cross or another bot. A refused microphone also goes off, with the browser's message in the composer's error banner.
- **Paused** on every other end, and when the conversation is out of sight: a panel or computer screen over the column, Your turn in its place, Library, the phone's chat list, phone-width Settings, the desktop window hidden or minimized, the computer locked, asleep or switched to another user. Your turn beside a visible conversation and another browser tab do not pause.
- `paused` means no session exists. "Resume" opens a new one, with the microphone open whatever it was before.
- **The microphone** is closed when the person mutes it, and while a run waits on a secret or on a card that is not shown. When that wait ends, it returns to how the person left it. This also holds for a voice resumed during the wait.
- Opening voice cancels dictation and read-aloud. While it is on or paused, the disc, dictation, read-aloud and the call button are hidden.

Rejected: the session inside a React effect (its resources would follow renders, and Strict Mode opens it twice); a second hook beside `useVoice` (two owners for "one voice at a time"); page visibility (macOS may report a covered window as hidden).

## The pill

`thread-header.tsx` turns the title into it, and `voice-pill.tsx` holds its controls. The avatar keeps its place and size.

- On: avatar, name, five bars, microphone, cross. The bars are hidden until the bot is connected, and rest as dots in silence, when muted, when the connection drops, without a sound meter and with reduced motion. While a card holds the microphone, its button is disabled but stays in reach.
- Paused: avatar, name, "Resume", cross.
- 12 px between elements, 32 px discs with a 44 px target, 36 px high, 8 px at least from the header's other controls. The name keeps its size and is cut when room lacks.
- It uses the glass of the header's other controls. On a wide dark window the ambient light behind it is brighter, so its edge shows less there.

## The desktop window

The main process sends one message on the window's `hide` and `minimize`, and when the computer is locked, goes to sleep or switches to another user (`lock-screen`, `suspend`, `user-did-resign-active`); the preload exposes it as the optional `window.onHidden`. Older desktops lack it, and voice works there without this pause. There is no message for the return.

macOS also reports a window covered by another app as hidden. So on `hide`, the main process first checks that the window is really no longer visible.

## Tests

- Unit: the session, the state, the preload's bridge, and that the pill's buttons stay out of the title bar's drag area.
- `apps/web/e2e/live-voice.spec.ts` runs over a real connection. The scripted provider answers with a placeholder no browser accepts, so `live-voice-peer.ts` answers the app's real offer from a second peer in the page. Chromium needs its test microphone, the `microphone` permission, and WebRTC allowed over loopback: over the machine's own addresses the two peers often fail to connect.
- CI does not run the browser suite.
- A person running the scripted provider by hand cannot open the voice. The first hand test needs a real provider.

## Copy

Accessible names "Voice" (existing), "Mute microphone" and "End voice", since icon buttons have no text, and one visible word, "Resume". Without it, a person would think the voice still listens.

## Still open

- **On a real Mac**: whether the voice pauses on Hide Tangow, on closing the window and on minimizing it, and stays on when another app covers it or when it is on another Space. Also whether it pauses on a locked screen, on sleep and on a switch to another user. No automated test covers the window's own events.
- **Echo**: only a real computer with speakers can judge it.
- **ICE without trickle**: the API takes one offer, so a VPN or many network interfaces can delay opening, by one second at most.
- **After the first hand test**: the bot's colour on the bars, tuning on real speech, the working arc around the avatar.
- The changelog entry lands with the feature.
