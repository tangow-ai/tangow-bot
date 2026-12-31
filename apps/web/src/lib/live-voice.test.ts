import type { LiveVoiceStreamEvent } from "@tangow/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openLiveVoice } from "./live-voice";

const live = vi.hoisted(() => vi.fn());
vi.mock("./rpc", () => ({ rpc: { voice: { live } } }));

class FakeTrack extends EventTarget {
  enabled = true;
  stop = vi.fn();
}

class FakeStream {
  constructor(private readonly tracks: FakeTrack[]) {}
  getTracks() {
    return this.tracks;
  }
}

class FakePeer extends EventTarget {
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

  async setLocalDescription() {
    this.localDescription = { type: "offer", sdp: "offer" };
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

let peer: FakePeer;
let meter: { close: ReturnType<typeof vi.fn> };
let speaker: { autoplay: boolean; srcObject: FakeStream | null };
let track: FakeTrack;
let sound: FakeTrack;
let getUserMedia: ReturnType<typeof vi.fn>;
let server: ReadableStreamDefaultController<LiveVoiceStreamEvent>;

const settle = () => vi.advanceTimersByTimeAsync(0);

function open() {
  const onReady = vi.fn();
  const onEnd = vi.fn();
  return {
    onReady,
    onEnd,
    session: openLiveVoice({ botId: "bot", spaceId: "space", onReady, onEnd }),
  };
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

beforeEach(() => {
  vi.useFakeTimers();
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
      createAnalyser = () => ({
        frequencyBinCount: 32,
        getByteFrequencyData: (bins: Uint8Array) => bins.fill(255),
      });
      createMediaStreamSource = () => ({ connect: () => {} });
      constructor() {
        meter = this;
      }
    },
  );
  vi.stubGlobal(
    "Audio",
    class {
      autoplay = false;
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
    expect(live.mock.calls[0]?.[0]).toEqual({ botId: "bot", sdpOffer: "offer with candidates" });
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
    ["the server ends it", () => server.enqueue({ type: "ended", reason: "idle" })],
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
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ reason: "lost" });
  });

  it("releases everything when the server refuses to open", async () => {
    live.mockRejectedValueOnce(new Error("refused"));
    const { onEnd } = open();
    await settle();
    peer.gathered();
    await settle();
    expectReleased();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ reason: "lost" });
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

  it("is ready once the bot is connected, not when the server answers", async () => {
    const { onReady } = await openAnswered();
    expect(onReady).not.toHaveBeenCalled();
    for (const state of ["connecting", "connected", "disconnected", "connected"] as const) {
      peer.becomes(state);
    }
    expect(onReady).toHaveBeenCalledOnce();
  });

  it.each([
    ["fails", () => peer.becomes("failed"), 1],
    ["goes 30 seconds without a signal", () => vi.advanceTimersByTimeAsync(30_000), 1],
    ["is closed by the person", (close: () => void) => close(), 0],
  ])("releases a connection that never forms when it %s", async (_how, finish, ends) => {
    const { session, onReady, onEnd } = await openAnswered();
    await finish(session.close);
    expectReleased();
    expect(onEnd).toHaveBeenCalledTimes(ends);
    expect(onReady).not.toHaveBeenCalled();
  });

  it("reports a refused microphone apart from a lost session", async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException("Permission denied"));
    const { onEnd } = open();
    await settle();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({
      reason: "microphone",
      message: "Permission denied",
    });
    expect(peer.close).toHaveBeenCalled();
    expect(live).not.toHaveBeenCalled();
  });

  it("reports at once, in plain words, a browser that hides its microphone on plain HTTP", () => {
    vi.stubGlobal("navigator", {});
    const { onEnd } = open();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({
      reason: "microphone",
      message: "Microphone failed",
    });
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
    expect(onEnd).toHaveBeenCalledOnce();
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
    expect(onEnd).toHaveBeenCalledOnce();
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
