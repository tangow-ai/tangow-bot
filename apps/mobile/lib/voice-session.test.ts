import type { AppStateStatus } from "react-native";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({
  state: "active" as AppStateStatus,
  listeners: new Set<(state: AppStateStatus) => void>(),
  microphone: undefined as boolean | undefined,
  opened: 0,
  asksSecret: false,
  offline: false,
  end: (_reason: PhoneVoiceEnd): void => undefined,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: {
    get currentState() {
      return phone.state;
    },
    addEventListener: (_type: string, listener: (state: AppStateStatus) => void) => {
      phone.listeners.add(listener);
      return { remove: () => phone.listeners.delete(listener) };
    },
  },
}));
vi.mock("react-native-reanimated", () => ({ makeMutable: () => ({ set: () => undefined }) }));
vi.mock("./voice", () => ({ stopReading: () => undefined }));
vi.mock("./voice-connection", () => ({
  connectVoice: (
    _botId: string,
    _spaceId: string,
    { onService, onEnd }: { onService: (id: string) => void; onEnd: typeof phone.end },
  ) => {
    phone.opened++;
    phone.end = onEnd;
    onService("fake");
    return {
      setMicrophone: (open: boolean) => {
        phone.microphone = open;
      },
      close: () => {
        phone.microphone = undefined;
      },
    };
  },
}));
vi.mock("./api", () => ({
  rpc: async (path: string) => {
    if (phone.offline) throw new Error("offline");
    if (path === "voice/catalog") return [{ id: "fake", live: { name: "Fake", company: "Acme" } }];
    const status = phone.asksSecret ? "waiting_input" : "idle";
    return { spaces: [{ bots: [{ id: "bot", status }], pending: [] }] };
  },
}));

import type { PhoneVoiceEnd } from "./voice-live";
import { dropVoiceLine, getPhoneVoice, getVoiceLine, resetPhoneVoice } from "./voice-live";
import { startPhoneVoice } from "./voice-session";

function become(state: AppStateStatus) {
  phone.state = state;
  for (const listener of phone.listeners) listener(state);
}

beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(phone, { state: "active", opened: 0, asksSecret: false, offline: false });
  startPhoneVoice({ id: "bot", name: "Bot", spaceId: "home" }, false);
  await vi.dynamicImportSettled();
  await vi.advanceTimersByTimeAsync(0);
});

afterEach(() => {
  resetPhoneVoice();
  vi.useRealTimers();
});

it("keeps the voice open under Control Center, and still holds the microphone for a secret", async () => {
  getPhoneVoice()?.showThread(undefined);
  become("inactive");
  expect(phone.microphone).toBe(true);

  phone.asksSecret = true;
  await vi.advanceTimersByTimeAsync(3_000);
  expect(phone.microphone).toBe(false);
  expect(getPhoneVoice()?.view?.microphone).toBe("held");
});

it("closes the voice in the background, and opens it again only when asked", async () => {
  become("background");
  expect(phone.microphone).toBeUndefined();
  getPhoneVoice()?.resume();
  become("active");
  await vi.advanceTimersByTimeAsync(3_000);
  expect(phone.opened).toBe(1);

  getPhoneVoice()?.resume();
  await vi.dynamicImportSettled();
  expect(phone.opened).toBe(2);
});

it("keeps the microphone closed after the background until the server says no secret is asked", async () => {
  getPhoneVoice()?.showThread(false);
  become("background");
  phone.offline = true;
  become("active");
  await vi.advanceTimersByTimeAsync(0);
  getPhoneVoice()?.resume();
  await vi.dynamicImportSettled();
  expect(phone.microphone).toBe(false);

  phone.offline = false;
  await vi.advanceTimersByTimeAsync(3_000);
  expect(phone.microphone).toBe(true);

  become("background");
  phone.asksSecret = true;
  become("active");
  await vi.advanceTimersByTimeAsync(0);
  getPhoneVoice()?.resume();
  await vi.dynamicImportSettled();
  expect(phone.microphone).toBe(false);
  expect(getPhoneVoice()?.view?.microphone).toBe("held");

  phone.asksSecret = false;
  await vi.advanceTimersByTimeAsync(3_000);
  expect(phone.microphone).toBe(true);
});

it("opens with the microphone closed until the server says no secret is asked", async () => {
  resetPhoneVoice();
  phone.asksSecret = true;
  // The conversation still shows what it knew before the background.
  startPhoneVoice({ id: "bot", name: "Bot", spaceId: "home" }, false);
  getPhoneVoice()?.showThread(false);
  await vi.dynamicImportSettled();
  await vi.advanceTimersByTimeAsync(3_000);
  expect(phone.microphone).toBe(false);
  expect(getPhoneVoice()?.view?.microphone).toBe("held");

  phone.asksSecret = false;
  await vi.advanceTimersByTimeAsync(3_000);
  expect(phone.microphone).toBe(true);
});

it.each(["blocked", "noMicrophone", "speaker", "refused", "quota", "unavailable"] as const)(
  "leaves only its reason in its conversation when it ends with %s",
  async (reason) => {
    phone.end(reason);
    await vi.advanceTimersByTimeAsync(0);
    expect(getPhoneVoice()?.view).toBeNull();
    expect(getVoiceLine()).toMatchObject({ botId: "bot", end: reason, service: { name: "Fake" } });
  },
);

it("waits paused away from its conversation after a failure, and ends once back in it", async () => {
  getPhoneVoice()?.showThread(undefined);
  phone.end("quota");
  expect(getPhoneVoice()?.view?.phase).toBe("paused");
  getPhoneVoice()?.showThread(false);
  expect(getPhoneVoice()?.view).toBeNull();
  expect(getVoiceLine()?.end).toBe("quota");
});

it("offers to resume back in its conversation once its failure was dismissed", async () => {
  getPhoneVoice()?.showThread(undefined);
  phone.end("refused");
  dropVoiceLine();
  getPhoneVoice()?.showThread(false);
  expect(getPhoneVoice()?.view?.phase).toBe("paused");
});

it.each(["idle", "limit"] as const)(
  "stays paused when it stops with %s, and says why",
  (reason) => {
    phone.end(reason);
    expect(getPhoneVoice()?.view?.phase).toBe("paused");
    expect(getVoiceLine()?.end).toBe(reason);
    getPhoneVoice()?.resume();
    expect(getVoiceLine()).toBeNull();
  },
);

it("accuses nothing after a cut, and forgets its reason with the session", () => {
  phone.end("lost");
  expect(getPhoneVoice()?.view?.phase).toBe("paused");
  expect(getVoiceLine()).toBeNull();
  phone.end("idle");
  resetPhoneVoice();
  expect(getVoiceLine()).toBeNull();
});

it("opens one voice for two quick taps, and none once it ended while opening", async () => {
  startPhoneVoice({ id: "bot", name: "Bot", spaceId: "home" }, false);
  await vi.dynamicImportSettled();
  expect(phone.opened).toBe(1);

  resetPhoneVoice();
  startPhoneVoice({ id: "bot", name: "Bot", spaceId: "home" }, false);
  resetPhoneVoice();
  await vi.dynamicImportSettled();
  expect(phone.opened).toBe(1);
  expect(getPhoneVoice()).toBeNull();
  expect(phone.listeners.size).toBe(0);
});
