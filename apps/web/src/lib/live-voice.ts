import type { LiveVoiceCause } from "@tangow/contracts";
import { startLiveVoiceDeadline } from "@tangow/core";
import { relayLiveVoice } from "./live-voice-relay";
import { rpc } from "./rpc";

const ICE_GATHERING_LIMIT_MS = 1_000;
const BAR_BINS = [4, 2, 1, 3, 5];
/** Two soft rising notes, 0.3 s in all. */
const CUE_NOTES = [
  { hertz: 587.3, start: 0, gain: 0.1 },
  { hertz: 784, start: 0.085, gain: 0.13 },
];
const CUE_PARTIALS = [
  { ratio: 1, gain: 1 },
  { ratio: 2, gain: 0.18 },
  { ratio: 3.01, gain: 0.05 },
];

/**
 * Why the voice ended. A cause, `blocked` and `noMicrophone` mean that it never opened; `lost` covers
 * a cut once it was open, and another session taking its place at any time.
 */
export type LiveVoiceEnd = LiveVoiceCause | "blocked" | "noMicrophone" | "idle" | "limit" | "lost";

export function openLiveVoice({
  botId,
  spaceId,
  relays,
  onReady,
  onEnd,
}: {
  botId: string;
  /** The bot's own space, whichever space the app shows. */
  spaceId: string;
  relays?: boolean;
  onReady: () => void;
  onEnd: (end: LiveVoiceEnd) => void;
}) {
  const abort = new AbortController();
  const { signal } = abort;
  const peer = new RTCPeerConnection();
  const relay = relays ? relayLiveVoice(peer, lost) : undefined;
  const speaker = new Audio();
  speaker.autoplay = true;
  let microphone: MediaStream | undefined;
  let microphoneOpen = true;
  let connected = false;
  let meter: ReturnType<typeof listen> | undefined;
  let deadline: ReturnType<typeof startLiveVoiceDeadline> | undefined;

  function close() {
    if (signal.aborted) return;
    abort.abort();
    deadline?.cancel();
    if (microphone) stopTracks(microphone);
    void meter?.context.close();
    peer.close();
    speaker.srcObject = null;
  }

  function end(why: LiveVoiceEnd) {
    if (signal.aborted) return;
    close();
    onEnd(why);
  }

  function fail(cause: LiveVoiceCause = "unavailable") {
    end(connected ? "lost" : cause);
  }

  function lost() {
    fail();
  }

  function setMicrophone(open: boolean) {
    microphoneOpen = open;
    for (const track of microphone?.getTracks() ?? []) track.enabled = open;
  }

  /**
   * How loud the bot hears the microphone now, from 0 to 1, in five bands of the voice, the lowest
   * in the middle: none while the connection is down.
   */
  function levels() {
    if (!meter || peer.connectionState !== "connected") return [];
    const bins = new Uint8Array(meter.analyser.frequencyBinCount);
    meter.analyser.getByteFrequencyData(bins);
    return BAR_BINS.map((bin) => (bins[bin] ?? 0) / 255);
  }

  async function run() {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } });
    } catch (error) {
      return end(microphoneEnd(error));
    }
    if (signal.aborted) return stopTracks(stream);

    microphone = stream;
    try {
      meter = listen(stream);
    } catch {
      // Only the bars need it: the voice goes on with them at rest.
    }
    setMicrophone(microphoneOpen);
    deadline = startLiveVoiceDeadline((cause) => (cause === "limit" ? end("limit") : lost()));
    for (const track of stream.getTracks()) {
      track.addEventListener("ended", lost);
      peer.addTrack(track, stream);
    }

    await peer.setLocalDescription();
    await iceGathered(peer);
    const sdpOffer = peer.localDescription?.sdp;
    if (!sdpOffer) return;
    for await (const event of await rpc.voice.live(
      { botId, sdpOffer },
      { signal, context: { spaceId } },
    )) {
      if (event.type === "ended") {
        const { reason, cause } = event;
        if (reason === "replaced") return end("lost");
        return reason === "failure" ? fail(cause) : end(reason);
      }
      deadline.heartbeat();
      if (event.type === "relay") relay?.send(event.message);
      if (event.type !== "ready") continue;
      if (Boolean(event.relayId) !== Boolean(relay)) return;
      if (event.relayId) relay?.start(event.relayId);
      await peer.setRemoteDescription({ type: "answer", sdp: event.sdpAnswer });
    }
  }

  peer.addEventListener("track", ({ track }) => {
    speaker.srcObject = new MediaStream([track]);
  });
  peer.addEventListener("connectionstatechange", () => {
    if (peer.connectionState === "failed") lost();
    if (peer.connectionState !== "connected" || connected) return;
    connected = true;
    if (meter && microphoneOpen) playCue(meter.context);
    onReady();
  });
  void run().then(lost, lost);

  return { setMicrophone, levels, close };
}

function microphoneEnd(error: unknown): LiveVoiceEnd {
  const name = error instanceof DOMException ? error.name : undefined;
  if (name === "NotAllowedError") return "blocked";
  return name === "NotFoundError" ? "noMicrophone" : "unavailable";
}

function listen(stream: MediaStream) {
  const context = new AudioContext();
  try {
    const analyser = context.createAnalyser();
    analyser.fftSize = 64;
    analyser.minDecibels = -70;
    analyser.maxDecibels = -20;
    context.createMediaStreamSource(stream).connect(analyser);
    return { context, analyser };
  } catch (error) {
    void context.close();
    throw error;
  }
}

function playCue(context: AudioContext) {
  for (const note of CUE_NOTES) {
    for (const partial of CUE_PARTIALS) {
      const start = context.currentTime + note.start;
      const volume = context.createGain();
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(note.gain * partial.gain, start + 0.008);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.22 / Math.sqrt(partial.ratio));
      const tone = context.createOscillator();
      tone.frequency.value = note.hertz * partial.ratio;
      tone.connect(volume).connect(context.destination);
      tone.start(start);
      tone.stop(start + 0.25);
    }
  }
}

function stopTracks(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

function iceGathered(peer: RTCPeerConnection) {
  return new Promise<void>((resolve) => {
    const limit = setTimeout(resolve, ICE_GATHERING_LIMIT_MS);
    peer.addEventListener("icegatheringstatechange", () => {
      if (peer.iceGatheringState !== "complete") return;
      clearTimeout(limit);
      resolve();
    });
  });
}
