import { ReadableStream } from "node:stream/web";
import type {
  AdapterContext,
  AdapterDescriptor,
  LiveVoiceEvent,
  LiveVoiceRequest,
  LiveVoiceSession,
  SpeechClip,
  VoiceCapabilities,
  VoiceInfo,
  VoiceProvider,
  VoiceSynthesizeRequest,
  VoiceTranscribeRequest,
  VoiceVerifyResult,
} from "@tangow/adapter-kit";

export const SCRIPTED_VOICE_ID = "alloy-test";
export const SCRIPTED_TRANSCRIPT = "hello from the test microphone";

/** A tiny MPEG frame so `/api/voice/speak` can return `audio/mpeg` without a live vendor. */
export const SCRIPTED_MPEG = Uint8Array.from([
  0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

const ADA: VoiceInfo = { id: "ada", label: "Ada" };
const LIVE_VOICES: [VoiceInfo, VoiceInfo] = [ADA, { id: "ben", label: "Ben" }];
const RELAY_VOICES: [VoiceInfo] = [ADA];

export const SCRIPTED_VOICE_CATALOG_ENTRY = {
  id: "scripted",
  name: "Scripted",
  description: "Deterministic fixture for tests. No billed speech.",
  transcribe: true,
  live: { name: "Scripted", voices: LIVE_VOICES },
} as const;

export const SCRIPTED_RELAY_VOICE_CATALOG_ENTRY = {
  id: "scripted-relay",
  name: "Relay fixture",
  description: "Deterministic live voice whose messages the app carries.",
  transcribe: false,
  synthesize: false,
  live: { name: "Relay fixture", company: "Relay Labs", relay: true, voices: RELAY_VOICES },
} as const;

export class ScriptedVoiceProvider implements VoiceProvider {
  constructor(
    private readonly onOpen?: (push: (event: LiveVoiceEvent) => void) => void,
    private readonly onAnswer?: (id: string, text: string) => void,
  ) {}

  async openLiveSession(
    _request: LiveVoiceRequest,
    { signal }: AdapterContext,
  ): Promise<LiveVoiceSession> {
    const { onAnswer } = this;
    let closed = false;
    const queue: LiveVoiceEvent[] = [];
    let wake: (() => void) | undefined;

    function close() {
      closed = true;
      signal.removeEventListener("abort", close);
      wake?.();
    }

    function push(event: LiveVoiceEvent) {
      if (closed) return;
      queue.push(event);
      wake?.();
    }

    async function* play() {
      while (!closed) {
        const event = queue.shift();
        if (!event) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          wake = undefined;
          continue;
        }
        if (event.type === "ended") close();
        yield event;
      }
    }

    if (signal.aborted) close();
    else {
      signal.addEventListener("abort", close);
      this.onOpen?.(push);
    }

    return {
      sdpAnswer: "scripted-answer",
      events: play(),
      async answer(id, text) {
        if (!closed) onAnswer?.(id, text);
      },
      async close() {
        close();
      },
    };
  }

  describe(): AdapterDescriptor<VoiceCapabilities> {
    return {
      id: "scripted",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { catalog: true, synthesize: true, transcribe: true },
    };
  }

  async verify(apiKey: string, _context: AdapterContext): Promise<VoiceVerifyResult> {
    if (apiKey.trim().length < 8) {
      return { ok: false, message: "That key is too short." };
    }
    return { ok: true };
  }

  async listVoices(_apiKey: string, _context: AdapterContext): Promise<VoiceInfo[]> {
    return [{ id: SCRIPTED_VOICE_ID, label: "Scripted", description: "Test voice" }];
  }

  async synthesize(
    _request: VoiceSynthesizeRequest,
    _context: AdapterContext,
  ): Promise<SpeechClip> {
    return { bytes: new Uint8Array(SCRIPTED_MPEG), mimeType: "audio/mpeg" };
  }

  async transcribe(
    _request: VoiceTranscribeRequest,
    _context: AdapterContext,
  ): Promise<{ text: string }> {
    return { text: SCRIPTED_TRANSCRIPT };
  }
}

/** The app carries this one's messages: up, live voice events as JSON; down, `{ id, text }`. */
export class ScriptedRelayVoiceProvider extends ScriptedVoiceProvider {
  override async openLiveSession(
    request: LiveVoiceRequest,
    context: AdapterContext,
  ): Promise<LiveVoiceSession> {
    let push!: (event: LiveVoiceEvent) => void;
    let answer!: (id: string, text: string) => void;
    const toApp = new ReadableStream<string>({
      start(output) {
        answer = (id, text) => output.enqueue(JSON.stringify({ id, text }));
        context.signal.addEventListener("abort", () => output.close(), { once: true });
      },
    });
    const provider = new ScriptedVoiceProvider((emit) => {
      push = emit;
    }, answer);
    return {
      ...(await provider.openLiveSession(request, context)),
      relay: { toApp: toApp.values(), receive: (message) => push(JSON.parse(message)) },
    };
  }
}
