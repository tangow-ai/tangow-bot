import { LIVE_VOICE_SIGNAL_TIMEOUT_MS } from "@tangow/core";
import { expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({
  stop: (_event: { id: number; reason: string }): void => undefined,
  live: true,
  microphone: async (): Promise<unknown> => ({ getTracks: () => [], release: () => undefined }),
}));

vi.mock("expo", () => ({
  requireNativeModule: () => ({
    start: () => 1,
    signal: () => undefined,
    stop: () => undefined,
    addListener: (_name: string, listener: typeof phone.stop) => {
      phone.stop = listener;
      return { remove: () => undefined };
    },
  }),
}));
vi.mock("react-native-webrtc", () => ({
  mediaDevices: { getUserMedia: () => phone.microphone() },
  RTCPeerConnection: class {
    addEventListener() {}
    createOffer() {
      return new Promise(() => undefined);
    }
    close() {}
  },
}));
vi.mock("./api", () => ({
  captureApiRequestContext: async () => ({}),
  rpc: async () => ({ live: phone.live }),
  streamLiveVoice: () => undefined,
}));

import { connectVoice } from "./voice-connection";

async function open() {
  const onEnd = vi.fn();
  const ignore = () => undefined;
  connectVoice("bot", "home", {
    onService: ignore,
    onReady: ignore,
    onTurn: ignore,
    onLevel: ignore,
    onEnd,
  });
  await new Promise((resolve) => setTimeout(resolve));
  return onEnd;
}

it.each([
  ["interruption", "lost"],
  ["headphones", "lost"],
  ["background", "lost"],
  ["speaker", "speaker"],
  ["audio", "unavailable"],
])("ends an opening voice that iOS stopped for %s as %s", async (reason, end) => {
  const onEnd = await open();
  phone.stop({ id: 2, reason });
  expect(onEnd).not.toHaveBeenCalled();
  phone.stop({ id: 1, reason });
  expect(onEnd).toHaveBeenCalledExactlyOnceWith(end);
});

it("says that an opening voice without any sign from the server could not start", async () => {
  vi.useFakeTimers();
  const opening = open();
  await vi.advanceTimersByTimeAsync(0);
  const onEnd = await opening;
  await vi.advanceTimersByTimeAsync(LIVE_VOICE_SIGNAL_TIMEOUT_MS);
  vi.useRealTimers();
  expect(onEnd).toHaveBeenCalledExactlyOnceWith("unavailable");
});

it("tells a microphone the person refused from one that is missing", async () => {
  phone.microphone = () => Promise.reject({ name: "SecurityError" });
  expect(await open()).toHaveBeenCalledExactlyOnceWith("blocked");
  phone.microphone = () => Promise.reject(new Error("none"));
  expect(await open()).toHaveBeenCalledExactlyOnceWith("noMicrophone");
});

it("opens no microphone without a connected service", async () => {
  phone.live = false;
  phone.microphone = vi.fn();
  expect(await open()).toHaveBeenCalledExactlyOnceWith("refused");
  expect(phone.microphone).not.toHaveBeenCalled();
});
