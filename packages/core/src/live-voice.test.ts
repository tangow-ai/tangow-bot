import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isSpokenAgreement,
  isSpokenChoice,
  isSpokenRefusal,
  LIVE_VOICE_HEARTBEAT_MS,
  liveVoiceInstructions,
  startLiveVoiceDeadline,
} from "./live-voice.js";

describe("liveVoiceInstructions", () => {
  it("speaks as the bot, in the language of the app until the person speaks", () => {
    const text = liveVoiceInstructions({ name: "Juniper", language: "French" });
    expect(text).toContain("You are the live voice of Juniper,");
    expect(text).toContain("Until they speak, assume French.");
  });

  it("answers as the bot when asked who it is, and leaves tu or vous to the conversation", () => {
    const text = liveVoiceInstructions({ name: "Juniper", language: "French" });
    expect(text).toContain('answer only "I\'m Juniper, your assistant"');
    expect(text).not.toMatch(/\b(tu|vous)\b/i);
  });

  it("assumes no language when the app has none", () => {
    expect(liveVoiceInstructions({ name: "Juniper" })).not.toContain("Until they speak");
  });
});

describe("isSpokenRefusal", () => {
  it.each(["Non.", "NON MERCI", "refuse", "Annule !", "N o", "No, thanks.", "cancel"])(
    "takes %j as a no",
    (text) => expect(isSpokenRefusal(text)).toBe(true),
  );

  it.each([
    "",
    "Stop",
    "Non, change la date",
    "Cancel the meeting",
    "No 2",
    "Oui",
    "Nein",
    "Annulé",
  ])("does not take %j as a no", (text) => expect(isSpokenRefusal(text)).toBe(false));
});

describe("isSpokenAgreement", () => {
  it.each([
    "Oui.",
    "Oui, merci",
    "D’accord, envoie",
    "Ok, envoie-le maintenant",
    "Envoie le mail, merci",
    "Vas-y !",
    "C'est bon pour moi",
    "Go ahead, send it",
    "Yes please",
    "Alright, send the e-mail now",
    "Yes, that's fine",
    "Oui, tu peux y aller",
  ])("takes %j as a yes", (text) => expect(isSpokenAgreement(text)).toBe(true));

  it.each([
    "",
    "Ok, mets dix minutes",
    "Oui mais demain",
    "Envoie un autre mail à Paul",
    "Envoyer un autre mail à Paul",
    "Mets plutôt dix minutes, oui",
    "Non",
    "Yesterday I wrote to Paul",
    "Send another one to Paul",
    "Ok, envoie-le à Paul",
    "Envoie-le plutôt à Marie",
    "Ok, envoie-le mais mets dix minutes",
    "Envoie-moi mon agenda de demain",
    "Fais-le plus court",
    "Send it, but make it ten minutes",
    "Send it to Marie instead",
    "Send me my calendar for tomorrow",
  ])("does not take %j as a yes", (text) => expect(isSpokenAgreement(text)).toBe(false));
});

describe("isSpokenChoice", () => {
  const card = (
    labels: string[],
    multiSelect?: true,
    more: { id: string; question: string }[] = [],
  ) => {
    const options = labels.map((label, index) => ({ id: `o${index}`, label }));
    const questions = [{ id: "q1", question: "Which?", options, multiSelect }, ...more];
    return { kind: "ask", text: "Which?", questions } as const;
  };

  it.each([
    ["lisbonne !", ["Lisbonne", "Porto"], true],
    ["Évora", ["**Evora**", "Porto"], true],
    ["Monday", ["1. Monday", "2. Tuesday"], true],
    ["Lisbonne please", ["Lisbonne", "Porto"], false],
    ["The second one", ["Lisbonne", "Porto"], false],
    ["C", ["C", "C++"], false],
    ["か", ["が", "き"], false],
    ["👍", ["👍", "👎"], false],
    ["Porto", ["Porto", "👎"], false],
    ["Porto", ["Porto", "Lisbonne ".repeat(60)], false],
  ])("compares %j with the options %j", (sentence, labels, matches) =>
    expect(isSpokenChoice(card(labels), sentence)).toBe(matches),
  );

  it("matches nothing when several options or several questions can be answered", () => {
    expect(isSpokenChoice(card(["Porto"], true), "Porto")).toBe(false);
    const hour = { id: "q2", question: "Which hour?" };
    expect(isSpokenChoice(card(["Porto"], undefined, [hour]), "Porto")).toBe(false);
  });
});

describe("live voice microphone deadline", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("disconnects after 30 seconds without a signal and stays disconnected", () => {
    const disconnect = vi.fn();
    const deadline = startLiveVoiceDeadline(disconnect);
    vi.advanceTimersByTime(29_999);
    expect(disconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(disconnect).toHaveBeenCalledExactlyOnceWith("noSignal");
    deadline.heartbeat();
    vi.advanceTimersByTime(30_000);
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("tolerates two missed signals and counts from the last received heartbeat", () => {
    const disconnect = vi.fn();
    const deadline = startLiveVoiceDeadline(disconnect);
    vi.advanceTimersByTime(10_000);
    deadline.heartbeat();
    vi.advanceTimersByTime(29_999);
    expect(disconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("cannot extend the local 30 minute limit with steady heartbeats", () => {
    const disconnect = vi.fn();
    const deadline = startLiveVoiceDeadline(disconnect);
    for (let i = 1; i < 180; i++) {
      vi.advanceTimersByTime(LIVE_VOICE_HEARTBEAT_MS);
      deadline.heartbeat();
    }
    vi.advanceTimersByTime(9_999);
    expect(disconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(disconnect).toHaveBeenCalledExactlyOnceWith("limit");
  });

  it("rejects a heartbeat delivered after expiry before the timer can run", () => {
    const disconnect = vi.fn();
    const deadline = startLiveVoiceDeadline(disconnect);
    vi.spyOn(performance, "now").mockReturnValueOnce(31 * 60_000);
    deadline.heartbeat();
    expect(disconnect).toHaveBeenCalledExactlyOnceWith("noSignal");
  });

  it("cancels the timer on local teardown even if another heartbeat arrives", () => {
    const disconnect = vi.fn();
    const deadline = startLiveVoiceDeadline(disconnect);
    deadline.cancel();
    deadline.heartbeat();
    vi.advanceTimersByTime(30 * 60_000);
    expect(disconnect).not.toHaveBeenCalled();
  });
});
