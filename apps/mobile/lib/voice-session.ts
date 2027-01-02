import type { LiveVoiceEnd } from "@tangow/core";
import { botOf, QUIET_TURN, rosterWaitsOnSecret } from "@tangow/core";
import { AppState, Platform } from "react-native";
import { makeMutable } from "react-native-reanimated";
import type { VoiceView } from "../components/voice-pill";
import type { MobileSpaceNavigation } from "./api";
import { rpc } from "./api";
import { startInboxPoll } from "./inbox-poll";
import type { PhoneVoice } from "./phone-voice";
import { stopReading } from "./voice";
import { getPhoneVoice, setPhoneVoice, VOICE_MODE_ON_PHONE } from "./voice-live";

export function startPhoneVoice(bot: PhoneVoice["bot"], held: boolean) {
  if (!VOICE_MODE_ON_PHONE || Platform.OS !== "ios" || getPhoneVoice()) return;
  if (!bot.spaceId) return;
  const spaceId = bot.spaceId;
  stopReading();
  let muted = false;
  let threadVisible = true;
  let view: VoiceView = {
    phase: "opening",
    microphone: "open",
    ...QUIET_TURN,
    level: makeMutable(0),
  };
  let connection: ReturnType<typeof import("./voice-connection").connectVoice> | undefined;
  let closed = false;
  let attempt = 0;
  let latestRead = 0;
  let secretUnknown = false;

  function publish(change: Partial<VoiceView> = {}) {
    if (closed) return;
    const microphone = held ? "held" : muted ? "muted" : "open";
    view = { ...view, ...change, microphone };
    connection?.setMicrophone(microphone === "open" && !secretUnknown);
    setPhoneVoice({ bot, view, resume, toggleMicrophone, end, showThread });
  }

  function showThread(secret: boolean | undefined) {
    threadVisible = secret !== undefined;
    if (secret === undefined || secretUnknown) void readSecret();
    if (secret === undefined) return;
    if (held !== secret) {
      held = secret;
      publish();
    }
  }

  async function readSecret() {
    if (AppState.currentState === "background") return;
    const id = ++latestRead;
    const navigation = await rpc<MobileSpaceNavigation>("spaces/list").catch(() => null);
    if (!navigation || closed || latestRead !== id) return;
    if (!botOf(navigation.spaces, bot.id)) return end();
    const secret = rosterWaitsOnSecret(navigation.spaces, bot.id);
    if (secretUnknown || (!threadVisible && secret !== held)) {
      secretUnknown = threadVisible && secret;
      held = secret;
      publish();
    }
  }

  function toggleMicrophone() {
    if (held) return;
    muted = !muted;
    publish();
  }

  function disconnect() {
    attempt++;
    connection?.close();
    connection = undefined;
    view.level.set(0);
  }

  function pause(reason?: LiveVoiceEnd) {
    disconnect();
    publish({ phase: "paused", ...QUIET_TURN, reason });
  }

  function end() {
    if (closed) return;
    closed = true;
    disconnect();
    stopPolling();
    background.remove();
    setPhoneVoice(null);
  }

  function open(resumed: boolean) {
    const id = ++attempt;
    publish({ phase: "opening", resumed, reason: undefined });
    void import("./voice-connection")
      .then(({ connectVoice }) => {
        if (attempt !== id) return;
        connection = connectVoice(bot.id, spaceId, {
          onReady: () => publish({ phase: "on" }),
          onTurn: publish,
          onLevel: (level) => view.level.set(level),
          onEnd: pause,
        });
        publish();
      })
      .catch(() => {
        if (attempt === id) pause();
      });
  }

  function resume() {
    if (!closed && view.phase === "paused" && AppState.currentState !== "background") open(true);
  }

  const background = AppState.addEventListener("change", (state) => {
    if (state !== "background") return;
    latestRead++;
    secretUnknown = true;
    if (view.phase !== "paused") pause();
  });
  const stopPolling = startInboxPoll(readSecret, AppState, 3_000);
  open(false);
}
