import type { LiveVoiceCause } from "@tangow/contracts";
import { startLiveVoiceDeadline } from "@tangow/core";
import { relayLiveVoice } from "./live-voice-relay";
import { rpc } from "./rpc";

const ICE_GATHERING_LIMIT_MS = 1_000;
const BAR_BINS = [4, 2, 1, 3, 5];

export type LiveVoiceStop = "idle" | "limit";

type LiveVoiceEnd =
  | { reason: LiveVoiceStop }
  | {
      reason: "lost";
      /** Why the server could not open the voice. Missing when it opened, or when nobody knows. */
      cause?: LiveVoiceCause;
    }
  | { reason: "microphone"; message: string };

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

  function end(reason: LiveVoiceEnd) {
    if (signal.aborted) return;
    close();
    onEnd(reason);
  }

  function lost() {
    end({ reason: "lost" });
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
      const message = error instanceof DOMException ? error.message : "Microphone failed";
      return end({ reason: "microphone", message });
    }
    if (signal.aborted) return stopTracks(stream);

    microphone = stream;
    try {
      meter = listen(stream);
    } catch {
      // Only the bars need it: the voice goes on with them at rest.
    }
    setMicrophone(microphoneOpen);
    deadline = startLiveVoiceDeadline((cause) =>
      end({ reason: cause === "limit" ? "limit" : "lost" }),
    );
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
        return end(
          reason === "idle" || reason === "limit" ? { reason } : { reason: "lost", cause },
        );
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
    onReady();
  });
  void run().then(lost, lost);

  return { setMicrophone, levels, close };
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
