import type {
  AdapterContext,
  AdapterDescriptor,
  LiveVoiceRequest,
  LiveVoiceSession,
  VoiceCapabilities,
  VoiceProvider,
  VoiceVerifyResult,
} from "@tangow/adapter-kit";
import { openLiveSession } from "./gemini-live.js";
import { MODEL } from "./gemini-live-connection.js";
import { readVoiceJson, voiceDeadline, voiceHttpError, voiceUnreachable } from "./voice-http.js";

const MODELS = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000";

export class GeminiVoiceProvider implements VoiceProvider {
  openLiveSession(request: LiveVoiceRequest, context: AdapterContext): Promise<LiveVoiceSession> {
    return openLiveSession(request, context.signal);
  }

  describe(): AdapterDescriptor<VoiceCapabilities> {
    return {
      id: "gemini",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { catalog: false, synthesize: false, transcribe: false },
    };
  }

  async verify(apiKey: string, context: AdapterContext): Promise<VoiceVerifyResult> {
    try {
      const res = await fetch(MODELS, {
        redirect: "manual",
        headers: { "x-goog-api-key": apiKey },
        signal: voiceDeadline(context.signal, 20_000),
      });
      const body = await readVoiceJson(res, { requireValid: res.ok });
      if (res.ok) return { ok: hasLiveModel(body) };
      // The provider answers 400 to a key that it does not know (measured).
      if ([400, 401, 403].includes(res.status)) return { ok: false };
      return {
        ok: false,
        message: voiceHttpError(res.status, "Gemini", "checking that key", body),
      };
    } catch {
      return { ok: false, message: voiceUnreachable("Gemini") };
    }
  }
}

function hasLiveModel(body: unknown) {
  const { models } = body as { models?: { name?: string }[] };
  return models?.some(({ name }) => name === `models/${MODEL}`) ?? false;
}
