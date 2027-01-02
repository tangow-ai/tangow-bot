import type { LiveVoiceStreamEvent } from "@tangow/contracts";
import type { VoiceTurn } from "@tangow/core";
import { LIVE_VOICE_RELAY_MAX_BYTES } from "@tangow/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openLiveVoice } from "./live-voice";

const live = vi.hoisted(() => vi.fn());
const relay = vi.hoisted(() => vi.fn());
vi.mock("./rpc", () => ({ rpc: { voice: { live, relay } } }));

class FakeTrack extends EventTarget {
  enabled = true;
  muted = false;
  label = "Headset (Bluetooth)";
  delivers = true;
  get stats() {
    return { deliveredFrames: this.delivers ? Math.floor(performance.now() * 48) : 0 };
  }
  stop = vi.fn();
}

class FakeStream {
  constructor(private readonly tracks: FakeTrack[]) {}
  getTracks() {
    return this.tracks;
  }
}

class FakeChannel extends EventTarget {
  binaryType = "blob";
  send = vi.fn();
  constructor(readonly label = "") {
    super();
  }

  says(...messages: (string | Uint8Array)[]) {
    for (const message of messages) {
      const text = typeof message === "string";
      const data = text || this.binaryType === "arraybuffer" ? message : new Blob([]);
      this.dispatchEvent(Object.assign(new Event("message"), { data }));
    }
  }
}

class FakePeer extends EventTarget {
  channels: FakeChannel[] = [];
  connectionState = "new";
  iceGatheringState = "new";
  localDescription: { type: string; sdp: string } | null = null;
  addTrack = vi.fn();
  close = vi.fn();
  setRemoteDescription = vi.fn(async () => {});

  constructor() {
    super();
    peer = this;
  }

  createDataChannel(label: string) {
    const channel = new FakeChannel(label);
    this.channels.push(channel);
    return channel;
  }

  async setLocalDescription() {
    this.localDescription = { type: "offer", sdp: `offer${this.channels.length || ""}` };
    this.iceGatheringState = "gathering";
  }

  gathered() {
    this.localDescription = { type: "offer", sdp: "offer with candidates" };
    this.iceGatheringState = "complete";
    this.dispatchEvent(new Event("icegatheringstatechange"));
  }

  becomes(state: RTCPeerConnectionState) {
    this.connectionState = state;
    this.dispatchEvent(new Event("connectionstatechange"));
  }
}

/** One step of a 16-bit microphone: the least that a live one gives. */
const QUIET_ROOM = 1 / 32_768;

let peer: FakePeer;
let meter: { close: ReturnType<typeof vi.fn>; state: string };
/** macOS hands the app zeros in place of the microphone. */
let silenced: boolean;
/** The speakers started: until then the meter holds zeros, though its context says it runs. */
let renders: boolean;
/** Each tone the app played. */
let tones: ReturnType<typeof vi.fn>;
/** How loud each side is, from 0 to 255. */
let loud: { microphone: number; voice: number };
let speaker: { autoplay: boolean; muted: boolean; srcObject: FakeStream | null };
let track: FakeTrack;
let sound: FakeTrack;
let getUserMedia: ReturnType<typeof vi.fn>;
let server: ReadableStreamDefaultController<LiveVoiceStreamEvent>;

type Session = ReturnType<typeof openLiveVoice>;

const settle = () => vi.advanceTimersByTimeAsync(0);

function open(relays?: boolean) {
  const onReady = vi.fn();
  const onTurn = vi.fn<(turn: VoiceTurn) => void>();
  const onEnd = vi.fn();
  const told = { onReady, onTurn, onSaying: vi.fn(), onReports: vi.fn(), onEnd };
  return { ...told, session: openLiveVoice({ botId: "bot", spaceId: "space", relays, ...told }) };
}

async function openAnswered() {
  const opened = open();
  await settle();
  peer.gathered();
  await settle();
  server.enqueue({ type: "ready", sdpAnswer: "answer" });
  await settle();
  peer.dispatchEvent(Object.assign(new Event("track"), { track: sound }));
  return opened;
}

async function openReady() {
  const opened = await openAnswered();
  peer.becomes("connected");
  return opened;
}

function expectReleased() {
  expect(track.stop).toHaveBeenCalled();
  expect(peer.close).toHaveBeenCalled();
  expect(meter.close).toHaveBeenCalledOnce();
  expect(speaker.srcObject).toBeNull();
  expect(live.mock.lastCall?.[1].signal.aborted).toBe(true);
}

async function openRelayed() {
  const opened = open(true);
  await settle();
  expect(peer.localDescription?.sdp).toBe("offer1");
  peer.gathered();
  await settle();
  server.enqueue({ type: "ready", sdpAnswer: "answer", relayId: "relay" });
  await settle();
  const provider = new FakeChannel();
  peer.dispatchEvent(Object.assign(new Event("datachannel"), { channel: provider }));
  peer.becomes("connected");
  return { ...opened, app: peer.channels[0]!, provider };
}

const relayed = () => relay.mock.calls.map(([input]) => input);

beforeEach(() => {
  vi.useFakeTimers();
  relay.mockReset().mockResolvedValue({ ok: true });
  tones = vi.fn();
  loud = { microphone: 255, voice: 0 };
  silenced = false;
  renders = true;
  track = new FakeTrack();
  sound = new FakeTrack();
  getUserMedia = vi.fn(async () => new FakeStream([track]));
  live.mockReset().mockImplementation(async () =>
    new ReadableStream<LiveVoiceStreamEvent>({
      start(controller) {
        server = controller;
      },
    }).values(),
  );
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("RTCPeerConnection", FakePeer);
  vi.stubGlobal("MediaStream", FakeStream);
  vi.stubGlobal(
    "AudioContext",
    class {
      close = vi.fn();
      state = "running";
      rendered = 0;
      get currentTime() {
        if (this.state === "running" && renders) this.rendered = performance.now() / 1_000;
        return this.rendered;
      }
      createAnalyser = () => {
        const analyser = {
          fftSize: 2_048,
          frequencyBinCount: 32,
          source: "microphone" as keyof typeof loud,
          getByteFrequencyData: (bins: Uint8Array) => bins.fill(loud[analyser.source]),
          getFloatTimeDomainData: (samples: Float32Array) => {
            const heard = !silenced && track.enabled && track.delivers && meter.state === "running";
            samples.fill(heard ? QUIET_ROOM : 0);
          },
        };
        return analyser;
      };
      createMediaStreamSource = (stream: FakeStream) => ({
        connect: (analyser: { source: keyof typeof loud }) => {
          analyser.source = stream.getTracks().includes(sound) ? "voice" : "microphone";
        },
      });
      createGain = () => ({
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {},
      });
      createOscillator = () => ({
        frequency: {},
        connect: <T>(node: T) => node,
        start: tones,
        stop() {},
      });
      constructor() {
        meter = this;
      }
    },
  );
  vi.stubGlobal(
    "Audio",
    class {
      autoplay = false;
      muted = false;
      srcObject: FakeStream | null = null;
      constructor() {
        speaker = this;
      }
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("live voice session", () => {
  it("connects the microphone and the bot's sound through the server's answer", async () => {
    const { onReady, onEnd } = await openReady();

    expect(peer.addTrack).toHaveBeenCalledWith(track, expect.anything());
    expect(live).toHaveBeenCalledExactlyOnceWith(
      { botId: "bot", sdpOffer: "offer with candidates" },
      expect.objectContaining({ context: { spaceId: "space" } }),
    );
    expect(peer.setRemoteDescription).toHaveBeenCalledWith({ type: "answer", sdp: "answer" });
    expect(onReady).toHaveBeenCalledOnce();

    expect(speaker.srcObject?.getTracks()).toEqual([sound]);
    expect(speaker.autoplay).toBe(true);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("sends the offer after a second when the network never finishes listing its addresses", async () => {
    open();
    await vi.advanceTimersByTimeAsync(999);
    expect(live).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(live).toHaveBeenCalledOnce();
  });

  it.each([
    ["the server fails", () => server.enqueue({ type: "ended", reason: "failure" })],
    ["another session replaces it", () => server.enqueue({ type: "ended", reason: "replaced" })],
    ["the stream closes", () => server.close()],
    ["the stream breaks", () => server.error(new Error("network"))],
    ["the connection fails", () => peer.becomes("failed")],
    ["the microphone is unplugged", () => track.dispatchEvent(new Event("ended"))],
    [
      "the answer is refused",
      () => {
        peer.setRemoteDescription.mockRejectedValueOnce(new Error("bad answer"));
        server.enqueue({ type: "ready", sdpAnswer: "bad" });
      },
    ],
  ])("releases everything and says so once when %s", async (_cause, cause) => {
    const { onEnd } = await openReady();
    cause();
    await settle();
    expectReleased();
    peer.becomes("failed");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith("lost");
  });

  it("could not open when the request itself fails", async () => {
    live.mockRejectedValueOnce(new Error("refused"));
    const { onEnd } = open();
    await settle();
    peer.gathered();
    await settle();
    expectReleased();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith("unavailable");
  });

  it.each([
    ["the server's cause", { reason: "failure", cause: "refused" }, "refused"],
    ["a failure without a cause", { reason: "failure" }, "unavailable"],
    ["another session that replaces it", { reason: "replaced" }, "lost"],
  ] as const)("tells what ended it before it connected: %s", async (_what, ended, end) => {
    const { onEnd } = await openAnswered();
    server.enqueue({ type: "ended", ...ended });
    await settle();
    expectReleased();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(end);
  });

  it.each(["idle", "limit"] as const)("says that the server ended it (%s)", async (reason) => {
    const { onEnd } = await openReady();
    server.enqueue({ type: "ended", reason });
    await settle();
    expectReleased();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(reason);
  });

  it("survives a short network drop", async () => {
    const { onEnd } = await openReady();
    peer.becomes("disconnected");
    await settle();
    peer.becomes("connected");
    await settle();
    expect(onEnd).not.toHaveBeenCalled();
    expect(peer.close).not.toHaveBeenCalled();
  });

  it("measures the microphone only while the bot can hear it", async () => {
    const { session } = await openReady();
    const loud = [1, 1, 1, 1, 1];
    expect(session.levels()).toEqual(loud);
    peer.becomes("disconnected");
    expect(session.levels()).toEqual([]);
    peer.becomes("connected");
    expect(session.levels()).toEqual(loud);
  });

  it("goes on without a meter when the browser refuses one", async () => {
    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new DOMException("Too many audio contexts");
        }
      },
    );
    const { session, onReady, onEnd } = await openReady();
    expect(onReady).toHaveBeenCalledOnce();
    expect(session.levels()).toEqual([]);
    session.close();
    expect(track.stop).toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("closes a meter that cannot hear the microphone", async () => {
    vi.stubGlobal(
      "AudioContext",
      class extends AudioContext {
        override createMediaStreamSource = () => {
          throw new DOMException("Different sample rates");
        };
      },
    );
    await openReady();
    expect(meter.close).toHaveBeenCalledOnce();
  });

  it("closes without reporting an end", async () => {
    const { session, onEnd } = await openReady();
    session.close();
    session.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expectReleased();
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("stops a microphone granted after it was closed", async () => {
    let grant = (_stream: FakeStream) => {};
    getUserMedia.mockReturnValueOnce(
      new Promise<FakeStream>((resolve) => {
        grant = resolve;
      }),
    );
    const { session } = open();
    session.close();
    grant(new FakeStream([track]));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(track.stop).toHaveBeenCalled();
    expect(live).not.toHaveBeenCalled();
  });

  it("is ready, and says so with a sound, once the bot is connected, not when the server answers", async () => {
    const { onReady } = await openAnswered();
    peer.becomes("connecting");
    expect(onReady).not.toHaveBeenCalled();
    expect(tones).not.toHaveBeenCalled();
    peer.becomes("connected");
    expect(tones).toHaveBeenCalled();
    const played = tones.mock.calls.length;
    peer.becomes("disconnected");
    peer.becomes("connected");
    expect(onReady).toHaveBeenCalledOnce();
    expect(tones).toHaveBeenCalledTimes(played);
  });

  it.each([
    ["the microphone is closed", (on: boolean, session: Session) => session.setMicrophone(!on)],
    ["the bot is silent", (on: boolean, session: Session) => session.setSilent(on)],
  ])("is ready without a sound while %s", async (_while, set) => {
    const { session, onReady } = await openAnswered();
    set(true, session);
    peer.becomes("connected");
    set(false, session);
    expect(onReady).toHaveBeenCalledOnce();
    expect(tones).not.toHaveBeenCalled();
  });

  it.each([
    ["fails", () => peer.becomes("failed"), [["unavailable"]]],
    [
      "goes 30 seconds without a signal",
      () => vi.advanceTimersByTimeAsync(30_000),
      [["unavailable"]],
    ],
    ["is closed by the person", (close: () => void) => close(), []],
  ])("releases a connection that never forms when it %s", async (_how, finish, ends) => {
    const { session, onReady, onEnd } = await openAnswered();
    await finish(session.close);
    expectReleased();
    expect(onEnd.mock.calls).toEqual(ends);
    expect(onReady).not.toHaveBeenCalled();
    expect(tones).not.toHaveBeenCalled();
  });

  it.each([
    ["NotAllowedError", "blocked"],
    ["NotFoundError", "noMicrophone"],
    ["NotReadableError", "unavailable"],
  ])("tells a microphone that fails with %s as %s", async (name, end) => {
    getUserMedia.mockRejectedValueOnce(new DOMException("Permission denied", name));
    const { onEnd } = open();
    await settle();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(end);
    expect(peer.close).toHaveBeenCalled();
    expect(live).not.toHaveBeenCalled();
  });

  it("reports at once a browser that hides its microphone on plain HTTP", () => {
    vi.stubGlobal("navigator", {});
    const { onEnd } = open();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith("unavailable");
    expect(peer.close).toHaveBeenCalled();
  });

  it("counts the 30 seconds without a signal from the open microphone, not from the request", async () => {
    let grant = (_stream: FakeStream) => {};
    getUserMedia.mockReturnValueOnce(
      new Promise<FakeStream>((resolve) => {
        grant = resolve;
      }),
    );
    const { onEnd } = open();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onEnd).not.toHaveBeenCalled();
    grant(new FakeStream([track]));
    await vi.advanceTimersByTimeAsync(29_999);
    expect(onEnd).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expectReleased();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith("unavailable");
  });

  it("stays open on heartbeats, up to 30 minutes", async () => {
    const { onEnd } = await openReady();
    for (let beat = 1; beat < 180; beat++) {
      await vi.advanceTimersByTimeAsync(10_000);
      server.enqueue({ type: "heartbeat" });
    }
    await vi.advanceTimersByTimeAsync(9_999);
    expect(onEnd).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expectReleased();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith("limit");
  });

  it("silences the microphone, even when asked before it is granted", async () => {
    const { session } = open();
    session.setMicrophone(false);
    await settle();
    expect(track.enabled).toBe(false);
    session.setMicrophone(true);
    expect(track.enabled).toBe(true);
    session.setMicrophone(false);
    expect(track.enabled).toBe(false);
  });
});

describe("a microphone turned off in macOS while the app runs", () => {
  beforeEach(() => {
    silenced = true;
    vi.stubGlobal("window", { tangowDesktop: { openMicrophoneSettings: vi.fn() } });
  });

  it("ends as blocked after 2 seconds of zeros", async () => {
    const { onEnd } = await openReady();
    await vi.advanceTimersByTimeAsync(1_900);
    expect(onEnd).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expectReleased();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith("blocked");
  });

  type Opened = Awaited<ReturnType<typeof openReady>>;
  it.each([
    [
      "the person muted it in Tangow",
      ({ session }: Opened) => session.setMicrophone(false),
      ({ session }: Opened) => session.setMicrophone(true),
    ],
    ["its own switch mutes it", () => (track.muted = true), () => (track.muted = false)],
    [
      "it takes time to wake and gives nothing yet",
      () => (track.delivers = false),
      () => (track.delivers = true),
    ],
    [
      "the browser suspends the meter",
      () => (meter.state = "suspended"),
      () => (meter.state = "running"),
    ],
    [
      "the speakers take time to start, as Bluetooth ones do when the microphone opens",
      () => (renders = false),
      () => (renders = true),
    ],
  ])("does not count the time when %s", async (_why, start, stop) => {
    const opened = await openReady();
    start(opened);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(opened.onEnd).not.toHaveBeenCalled();
    stop(opened);
    await vi.advanceTimersByTimeAsync(2_200);
    expect(opened.onEnd).toHaveBeenCalledExactlyOnceWith("blocked");
  });

  it("keeps a voice whose microphone goes silent once heard: a headset's button does the same", async () => {
    silenced = false;
    const { onEnd } = await openReady();
    await vi.advanceTimersByTimeAsync(100);
    silenced = true;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("ends a voice under way when the Mac's own microphone goes silent", async () => {
    silenced = false;
    track.label = "MacBook Pro Microphone (Built-in)";
    const { onEnd } = await openReady();
    await vi.advanceTimersByTimeAsync(5_000);
    silenced = true;
    await vi.advanceTimersByTimeAsync(2_200);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith("blocked");
  });

  it.each(["Headset (Bluetooth LE)", "Desk microphone (046d:0825)"])(
    "ends a voice that %s gives only zeros from the start",
    async (label) => {
      silenced = true;
      track.label = label;
      const { onEnd } = await openReady();
      await vi.advanceTimersByTimeAsync(2_500);
      expect(onEnd).toHaveBeenCalledExactlyOnceWith("blocked");
    },
  );

  it.each([
    "Noise remover (Virtual)",
    "Noise remover and headset (Aggregate)",
    "iPhone Microphone",
  ])("keeps %s, which may give zeros while it works", async (label) => {
    track.label = label;
    const { onEnd } = await openReady();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("keeps the voice where the app cannot open the Mac's settings", async () => {
    vi.stubGlobal("window", { tangowDesktop: {} });
    const { onEnd } = await openReady();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onEnd).not.toHaveBeenCalled();
  });
});

describe("whose turn it is", () => {
  const THINKING = { speaking: false, thinking: true };
  const VOICE = { speaking: true, thinking: false };
  const REST = { speaking: false, thinking: false };

  async function openTurn() {
    const opened = await openReady();
    loud.microphone = 0;
    const began = performance.now();
    const shown: [at: number, turn: VoiceTurn][] = [];
    opened.onTurn.mockImplementation((turn) => shown.push([performance.now() - began, turn]));
    const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
    const turn = () => opened.onTurn.mock.lastCall?.[0] ?? REST;
    const tell = async (event: LiveVoiceStreamEvent) => {
      server.enqueue(event);
      await settle();
    };
    /** Talks from `from` to `to`, with the short silences of a sentence. */
    const talk = (from: number, to: number) => {
      for (let at = from; at < to; at += 700) {
        setTimeout(() => (loud.microphone = 200), at);
        setTimeout(() => (loud.microphone = 0), Math.min(at + 450, to));
      }
    };
    const words = (...times: number[]) => {
      for (const at of times) setTimeout(() => server.enqueue({ type: "heard" }), at);
    };
    return { ...opened, shown, pass, turn, tell, talk, words };
  }

  it("shows a thinking bot as the person stops, though their words come a second late", async () => {
    const { shown, pass, talk, words } = await openTurn();
    const end = 4_200;
    talk(0, end);
    words(1_280, 1_700, 2_500, 2_900, 3_800, end + 400, end + 1_020);
    setTimeout(() => (loud.voice = 200), end + 1_880);
    await pass(end + 3_000);
    expect(shown.map(([, turn]) => turn)).toEqual([THINKING, VOICE]);
    const [thinkingAt, voiceAt] = shown.map(([at]) => at - end);
    expect(thinkingAt).toBeGreaterThan(0);
    expect(thinkingAt).toBeLessThanOrEqual(400);
    expect(voiceAt).toBeGreaterThanOrEqual(1_880);
  });

  it("waits for the words of a sentence shorter than their delay, and for none of a noise", async () => {
    const { shown, pass, talk, words } = await openTurn();
    talk(0, 300);
    await pass(5_000);
    expect(shown).toEqual([]);
    talk(0, 300);
    words(1_280);
    await pass(1_350);
    expect(shown).toEqual([[expect.closeTo(6_300, -2), THINKING]]);
  });

  it("leaves as the person talks again, not for a click", async () => {
    const { shown, pass, turn, talk, words } = await openTurn();
    talk(0, 2_000);
    words(1_280, 2_900);
    await pass(3_000);
    loud.microphone = 200;
    await pass(100);
    loud.microphone = 0;
    await pass(1_000);
    expect(shown.map(([, turn]) => turn)).toEqual([THINKING]);
    talk(0, 3_000);
    await pass(200);
    expect(turn()).toEqual(REST);
    words(1_280);
    await pass(2_800);
    expect(turn(), "still talking").toEqual(REST);
    await pass(400);
    expect(turn()).toEqual(THINKING);
  });

  it("goes by the words alone in a room that is never quiet", async () => {
    const { shown, pass, words } = await openTurn();
    loud.microphone = 200;
    words(1_280, 2_080, 2_880, 3_680, 4_480, 5_280, 6_080, 6_880);
    setTimeout(() => (loud.voice = 200), 9_000);
    await pass(9_100);
    expect(shown.map(([, turn]) => turn)).toEqual([THINKING, VOICE]);
    expect(shown[0]?.[0]).toBeCloseTo(7_900, -2);
  });

  it("waits for the last words of a sentence begun in a room that is already noisy", async () => {
    const { shown, pass, words } = await openTurn();
    loud.microphone = 200;
    words(11_280, 12_080, 12_880, 13_680, 14_500);
    await pass(16_000);
    expect(shown).toEqual([[expect.closeTo(15_500, -2), THINKING]]);
  });

  it("holds the voice between its words, then rests", async () => {
    const { shown, pass, tell } = await openTurn();
    await tell({ type: "heard" });
    await pass(100);
    loud.voice = 200;
    await pass(100);
    loud.voice = 0;
    await pass(400);
    loud.voice = 200;
    await pass(100);
    loud.voice = 0;
    await pass(10_000);
    expect(shown.map(([, turn]) => turn)).toEqual([THINKING, VOICE, REST]);
  });

  it("stays away when words are understood after the voice has answered them", async () => {
    const { shown, pass, talk, words, turn } = await openTurn();
    talk(0, 400);
    words(1_700);
    setTimeout(() => (loud.voice = 200), 1_000);
    setTimeout(() => (loud.voice = 0), 1_600);
    await pass(9_000);
    expect(shown.map(([, turn]) => turn)).toEqual([VOICE, REST]);
    loud.voice = 200;
    talk(1_000, 1_450);
    words(2_200);
    setTimeout(() => (loud.voice = 0), 1_500);
    await pass(2_300);
    expect(turn(), "the person cut the voice short").toEqual(THINKING);
  });

  it("stops waiting for an answer that does not come", async () => {
    const { pass, turn, tell } = await openTurn();
    await tell({ type: "heard" });
    await pass(7_900);
    expect(turn()).toEqual(THINKING);
    await pass(200);
    expect(turn()).toEqual(REST);
  });

  it("comes back after the voice says that it looks, until the answer is heard", async () => {
    const { pass, turn, tell } = await openTurn();
    await tell({ type: "heard" });
    await tell({ type: "working", working: true });
    loud.voice = 200;
    await pass(1_000);
    expect(turn()).toEqual(VOICE);
    loud.voice = 0;
    await pass(20_000);
    expect(turn()).toEqual(THINKING);
    await tell({ type: "working", working: false });
    await pass(2_000);
    expect(turn(), "the answer is on its way").toEqual(THINKING);
    loud.voice = 200;
    await pass(100);
    loud.voice = 0;
    await pass(1_000);
    expect(turn()).toEqual(REST);
  });

  it("gives way to a person who talks while the bot works, then comes back", async () => {
    const { shown, pass, talk, tell } = await openTurn();
    await tell({ type: "working", working: true });
    await pass(1_000);
    talk(0, 2_000);
    setTimeout(() => server.enqueue({ type: "working", working: false }), 1_000);
    await pass(3_000);
    expect(shown.map(([, turn]) => turn)).toEqual([THINKING, REST, THINKING]);
    const [, hiddenAt, backAt] = shown.map(([at]) => at);
    expect(hiddenAt).toBeCloseTo(1_150, -2);
    expect(backAt).toBeGreaterThan(3_000);
    expect(backAt).toBeLessThanOrEqual(3_400);
  });

  it("measures the voice while it speaks, a closed microphone or not, and nothing once closed", async () => {
    const { session, pass, onTurn, tell } = await openTurn();
    loud.microphone = 51;
    expect(session.levels()).toEqual([0.2, 0.2, 0.2, 0.2, 0.2]);
    session.setMicrophone(false);
    loud.voice = 255;
    await pass(100);
    expect(onTurn).toHaveBeenLastCalledWith(VOICE);
    expect(session.levels()).toEqual([1, 1, 1, 1, 1]);
    await tell({ type: "working", working: true });
    session.close();
    loud.voice = 0;
    await pass(5_000);
    expect(onTurn).toHaveBeenCalledOnce();
  });

  it("plays and measures nothing of a bot silenced in the middle of a sentence", async () => {
    const { session, pass } = await openTurn();
    loud.microphone = 51;
    loud.voice = 255;
    await pass(100);
    expect(speaker.muted).toBe(false);
    session.setSilent(true);
    expect(speaker.muted).toBe(true);
    expect(session.levels()).toEqual([0, 0, 0, 0, 0]);
    loud.voice = 0;
    await pass(1_000);
    expect(session.levels()).toEqual([0.2, 0.2, 0.2, 0.2, 0.2]);
  });
});

describe("live voice relay", () => {
  it("offers no channel to a provider that reaches the server itself", async () => {
    await openReady();
    expect(peer.channels).toEqual([]);
  });

  it("sends the server what the provider says, on either channel, in order and unread", async () => {
    const { app, provider, onEnd } = await openRelayed();
    provider.says("not json", new TextEncoder().encode("né"));
    app.says("");
    await settle();
    expect(relayed().flatMap(({ messages }) => messages)).toEqual(["not json", "né", ""]);
    expect(relayed()[0].relayId).toBe("relay");
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("has one call in flight, and sends what arrived meanwhile in the next", async () => {
    const { provider } = await openRelayed();
    let answer = (_: { ok: true }) => {};
    relay.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    provider.says("a");
    await settle();
    provider.says("b", "c");
    await settle();
    expect(relayed()).toEqual([{ relayId: "relay", messages: ["a"] }]);
    answer({ ok: true });
    await settle();
    expect(relayed().slice(1)).toEqual([{ relayId: "relay", messages: ["b", "c"] }]);
  });

  it("keeps each call within the server's limit, unless one message is larger alone", async () => {
    const { provider } = await openRelayed();
    const said = Array.from({ length: 4_000 }, (_, i) => `${i}${'"é'.repeat(10)}`);
    const huge = "a".repeat(LIVE_VOICE_RELAY_MAX_BYTES);
    provider.says(...said, huge, "last");
    await settle();
    expect(relayed().flatMap(({ messages }) => messages)).toEqual([...said, huge, "last"]);
    const calls = relayed().filter(({ messages }) => messages[0] !== huge);
    expect(calls.length).toBeLessThan(8);
    for (const input of calls)
      expect(new TextEncoder().encode(JSON.stringify({ json: input })).byteLength).toBeLessThan(
        LIVE_VOICE_RELAY_MAX_BYTES,
      );
  });

  it("gives the provider what the server says, in order", async () => {
    const { app, provider } = await openRelayed();
    for (const message of ["one", "two"]) server.enqueue({ type: "relay", message });
    await settle();
    expect(app.send.mock.calls).toEqual([["one"], ["two"]]);
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("sends the provider's last words before it ends with the channel", async () => {
    const { provider, onEnd } = await openRelayed();
    let answer = (_: { ok: true }) => {};
    relay.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    provider.says("a");
    await settle();
    provider.says("bye");
    provider.dispatchEvent(new Event("close"));
    await settle();
    expect(onEnd).not.toHaveBeenCalled();
    answer({ ok: true });
    await settle();
    expect(relayed().at(-1)).toEqual({ relayId: "relay", messages: ["bye"] });
    expectReleased();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith("lost");
  });

  type Relayed = Awaited<ReturnType<typeof openRelayed>>;
  it.each([
    [
      "the server refuses a message",
      ({ provider }: Relayed) => {
        relay.mockRejectedValueOnce(new Error("refused"));
        provider.says("a", "b");
      },
    ],
    ["its own channel closes", ({ app }: Relayed) => app.dispatchEvent(new Event("close"))],
    [
      "the channel takes no message",
      ({ app }: Relayed) => {
        app.send.mockImplementationOnce(() => {
          throw new DOMException("Not open");
        });
        server.enqueue({ type: "relay", message: "one" });
      },
    ],
  ])("releases everything and says so once when %s", async (_cause, cause) => {
    const opened = await openRelayed();
    cause(opened);
    await settle();
    expectReleased();
    expect(relay.mock.calls.length).toBeLessThan(2);
    expect(opened.onEnd).toHaveBeenCalledExactlyOnceWith("lost");
  });

  it.each([
    ["the server relays without a channel", false, "relay"],
    ["the server does not relay", true, undefined],
  ])("ends rather than stay deaf when %s", async (_, relays, relayId) => {
    const { onEnd } = open(relays);
    await settle();
    peer.gathered();
    await settle();
    server.enqueue({ type: "ready", sdpAnswer: "answer", relayId });
    await settle();
    expectReleased();
    expect(peer.setRemoteDescription).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith("unavailable");
  });
});
