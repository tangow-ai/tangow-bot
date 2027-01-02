import type { LiveVoiceEvent } from "@tangow/adapter-kit";
import { liveVoiceConformance } from "./live-voice.conformance.js";
import { ScriptedVoiceProvider } from "./scripted-voice.js";

liveVoiceConformance("ScriptedVoiceProvider", async (signal) => {
  const answers: [string, string][] = [];
  let push: (event: LiveVoiceEvent) => void;
  const provider = new ScriptedVoiceProvider(
    (emit) => {
      push = emit;
    },
    (id, text) => answers.push([id, text]),
  );
  const session = await provider.openLiveSession(
    {
      credential: { kind: "subscription", token: "fixture" },
      sdpOffer: "offer",
      instructions: "Answer briefly",
      voiceId: "fixture-voice",
    },
    {
      operationId: "voice",
      traceId: "voice",
      spaceId: "w",
      userId: "u",
      signal,
    },
  );
  return { session, answers, push: (event) => push(event), disconnected: async () => {} };
});
