import type { LiveVoiceEnd, VoiceTurn } from "@tangow/core";
import { followLiveVoice, followVoiceTurn, startLiveVoiceDeadline } from "@tangow/core";
import { desktopBridge } from "./desktop";
import { relayLiveVoice } from "./live-voice-relay";
import { rpc } from "./rpc";

const ICE_GATHERING_LIMIT_MS = 1_000;
const SILENCE_SAMPLE_MS = 50;
const SILENT_SAMPLES = 40;
/** How Chromium ends the name of a real Mac microphone: with its connection, or its USB ids. */
const REAL_MICROPHONE = /\((Built-in|Bluetooth|Bluetooth LE|[0-9a-f]{4}:[0-9a-f]{4})\)$/;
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

export function openLiveVoice({
  botId,
  spaceId,
  relays,
  onReady,
  onTurn,
  onSaying,
  onReports,
  onEnd,
}: {
  botId: string;
  /** The bot's own space, whichever space the app shows. */
  spaceId: string;
  relays?: boolean;
  onReady: () => void;
  onTurn: (turn: VoiceTurn) => void;
  onSaying: (text: string, repeats: boolean) => void;
  /** The voice tells what comes of this run. */
  onReports: (runId: string) => void;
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
  let voice: ReturnType<typeof measure> | undefined;
  let stopSilenceWatch: (() => void) | undefined;
  let turn: ReturnType<typeof followVoiceTurn> | undefined;
  let deadline: ReturnType<typeof startLiveVoiceDeadline> | undefined;

  function close() {
    if (signal.aborted) return;
    abort.abort();
    deadline?.cancel();
    turn?.stop();
    stopSilenceWatch?.();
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

  function lost() {
    end(connected ? "lost" : "unavailable");
  }

  function setMicrophone(open: boolean) {
    microphoneOpen = open;
    for (const track of microphone?.getTracks() ?? []) track.enabled = open;
  }

  function setSilent(silent: boolean) {
    speaker.muted = silent;
  }

  /**
   * How loud the bot's voice is now while it speaks, else the microphone as the bot hears it, from
   * 0 to 1, in five bands of the voice, the lowest in the middle: none while the connection is down.
   * At rest while a silent bot speaks.
   */
  function levels() {
    if (!meter || peer.connectionState !== "connected") return [];
    if (!voice || !turn?.speaking()) return meter.microphone.bars();
    return speaker.muted ? BAR_BINS.map(() => 0) : voice.bars();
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
      // The voice goes on without it, its bars at rest.
    }
    setMicrophone(microphoneOpen);
    if (meter && desktopBridge()?.openMicrophoneSettings)
      stopSilenceWatch = watchSilence(stream, meter, () => end("blocked"));
    deadline = startLiveVoiceDeadline((cause) => (cause === "limit" ? end("limit") : lost()));
    for (const track of stream.getTracks()) {
      track.addEventListener("ended", lost);
      peer.addTrack(track, stream);
    }

    await peer.setLocalDescription();
    await iceGathered(peer);
    const sdpOffer = peer.localDescription?.sdp;
    if (!sdpOffer) return;
    const events = await rpc.voice.live({ botId, sdpOffer }, { signal, context: { spaceId } });
    await followLiveVoice({
      events,
      connected: () => connected,
      relay,
      heartbeat: deadline.heartbeat,
      heard: () => turn?.heard(),
      working: (working) => turn?.setWorking(working),
      saying: onSaying,
      reports: onReports,
      answer: (sdp) => peer.setRemoteDescription({ type: "answer", sdp }),
      end,
    });
  }

  peer.addEventListener("track", ({ track }) => {
    const stream = new MediaStream([track]);
    speaker.srcObject = stream;
    try {
      voice = meter && measure(meter.context, stream);
    } catch {
      // The voice is still played, but the pill no longer shows it: the bars can then look busy over it.
    }
  });
  peer.addEventListener("connectionstatechange", () => {
    if (peer.connectionState === "failed") lost();
    if (peer.connectionState !== "connected" || connected) return;
    connected = true;
    turn = followVoiceTurn({
      voice: () => voice?.loudness() ?? 0,
      microphone: () => meter?.microphone.loudness() ?? 1,
      onTurn,
    });
    if (meter && microphoneOpen && !speaker.muted) playCue(meter.context);
    onReady();
  });
  void run().then(lost, lost);

  return { setMicrophone, setSilent, levels, close };
}

function microphoneEnd(error: unknown): LiveVoiceEnd {
  const name = error instanceof DOMException ? error.name : undefined;
  if (name === "NotAllowedError") return "blocked";
  return name === "NotFoundError" ? "noMicrophone" : "unavailable";
}

function listen(stream: MediaStream) {
  const context = new AudioContext();
  try {
    return { context, microphone: measure(context, stream) };
  } catch (error) {
    void context.close();
    throw error;
  }
}

/**
 * macOS gives an app exact zeros, not an error, once its microphone is turned off while the app runs.
 * A live microphone gives noise even in a quiet room. Once heard, only the Mac's own one is still
 * watched: a headset muted by its own button looks the same. A virtual or combined one may give zeros
 * between two sentences, and an iPhone while it connects.
 */
function watchSilence(stream: MediaStream, meter: ReturnType<typeof listen>, onSilent: () => void) {
  const track: CountedTrack | undefined = stream.getTracks()[0];
  if (!track || !REAL_MICROPHONE.test(track.label)) return;
  const builtIn = track.label.endsWith("(Built-in)");
  let silentSamples = 0;
  let delivered = 0;
  let rendered = 0;
  const timer = setInterval(() => {
    if (!meter.microphone.silent()) {
      silentSamples = 0;
      if (!builtIn) clearInterval(timer);
      return;
    }
    const before = delivered;
    delivered = track.stats?.deliveredFrames ?? 0;
    const renderedBefore = rendered;
    rendered = meter.context.currentTime;
    // The meter holds zeros until both sides run, and the context says "running" before it renders.
    const fresh = delivered > before && rendered > renderedBefore;
    if (track.enabled && !track.muted && fresh) silentSamples += 1;
    if (silentSamples >= SILENT_SAMPLES) onSilent();
  }, SILENCE_SAMPLE_MS);
  return () => clearInterval(timer);
}

/** Chromium counts a microphone's frames, which TypeScript's own types do not list. */
type CountedTrack = MediaStreamTrack & { stats?: { deliveredFrames: number } };

function measure(context: AudioContext, stream: MediaStream) {
  const source = context.createMediaStreamSource(stream);
  const bands = (smoothing: number) => {
    const analyser = context.createAnalyser();
    analyser.fftSize = 64;
    analyser.minDecibels = -70;
    analyser.maxDecibels = -20;
    analyser.smoothingTimeConstant = smoothing;
    source.connect(analyser);
    return () => {
      const bins = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(bins);
      return BAR_BINS.map((bin) => (bins[bin] ?? 0) / 255);
    };
  };
  const now = bands(0);
  const waveform = context.createAnalyser();
  source.connect(waveform);
  const silent = () => {
    const samples = new Float32Array(waveform.fftSize);
    waveform.getFloatTimeDomainData(samples);
    return samples.every((sample) => sample === 0);
  };
  // The bars glide, so they stay up for up to a second after the sound: only `loudness` dates it.
  return { bars: bands(0.8), loudness: () => Math.max(...now()), silent };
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
