import { liveVoiceConformance } from "./live-voice.conformance.js";
import { ScriptedVoiceProvider } from "./scripted-voice.js";

liveVoiceConformance("ScriptedVoiceProvider", async (events) => {
  const answers: [string, string][] = [];
  const provider = new ScriptedVoiceProvider(events, (id, text) => answers.push([id, text]));
  const session = await provider.openLiveSession(
    {
      credential: { kind: "subscription", token: "fixture" },
      sdpOffer: "offer",
      instructions: "Answer briefly",
    },
    {
      operationId: "voice",
      traceId: "voice",
      spaceId: "w",
      userId: "u",
      signal: new AbortController().signal,
    },
  );
  return { session, answers };
});
