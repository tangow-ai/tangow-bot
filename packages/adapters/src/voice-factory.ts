import type { VoiceProvider } from "@tangow/adapter-kit";
import type { VoiceCatalogEntry } from "@tangow/contracts";
import { CODEX_CONNECTION_PROVIDER } from "@tangow/contracts";
import { CartesiaVoiceProvider } from "./cartesia-voice.js";
import { ElevenLabsVoiceProvider } from "./elevenlabs-voice.js";
import { FishAudioVoiceProvider } from "./fish-audio-voice.js";
import { GeminiVoiceProvider } from "./gemini-voice.js";
import { OpenAIVoiceProvider } from "./openai-voice.js";
import {
  SCRIPTED_RELAY_VOICE_CATALOG_ENTRY,
  SCRIPTED_VOICE_CATALOG_ENTRY,
  ScriptedRelayVoiceProvider,
  ScriptedVoiceProvider,
} from "./scripted-voice.js";

type LiveVoices = NonNullable<VoiceCatalogEntry["live"]>["voices"];

const CHATGPT_VOICES: LiveVoices = [
  { id: "cove", label: "Cove" },
  { id: "arbor", label: "Arbor" },
  { id: "breeze", label: "Breeze" },
  { id: "ember", label: "Ember" },
  { id: "juniper", label: "Juniper" },
  { id: "maple", label: "Maple" },
  { id: "sol", label: "Sol" },
  { id: "spruce", label: "Spruce" },
  { id: "vale", label: "Vale" },
];
const GEMINI_VOICES: LiveVoices = [{ id: "Fola", label: "Fola" }];

export const VOICE_CATALOG = [
  {
    id: "elevenlabs",
    name: "ElevenLabs",
    description: "Highest quality and cloning. Flash v2.5 for conversational calls.",
    transcribe: true,
  },
  {
    id: "openai",
    name: "OpenAI",
    description: "Simple TTS plus Whisper-class transcription. Reuse an OpenAI key.",
    transcribe: true,
    live: {
      name: "ChatGPT",
      company: "OpenAI",
      recommended: true,
      subscription: CODEX_CONNECTION_PROVIDER,
      voices: CHATGPT_VOICES,
    },
  },
  {
    id: "cartesia",
    name: "Cartesia",
    description: "Lowest-latency Sonic voices for interruptible calls.",
    transcribe: false,
  },
  {
    id: "fish-audio",
    name: "Fish Audio",
    description: "Voice models, cloning, and expressive speech with optional transcription.",
    transcribe: true,
  },
  {
    id: "gemini",
    name: "Google Gemini",
    description: "Live voice only.",
    transcribe: false,
    synthesize: false,
    live: { name: "Google Gemini", company: "Google", relay: true, voices: GEMINI_VOICES },
  },
] as const;

export { SCRIPTED_VOICE_CATALOG_ENTRY };

export type HostedVoiceProviderId = (typeof VOICE_CATALOG)[number]["id"];
export type VoiceProviderId = HostedVoiceProviderId | "scripted" | "scripted-relay";

export function scriptedVoiceEnabled() {
  return process.env.AGENT_RUNTIME === "scripted";
}

type ServerVoiceCatalogEntry = VoiceCatalogEntry & {
  id: VoiceProviderId;
  live?: {
    /** The app carries the provider's messages, on a data channel. */
    relay?: true;
  };
};

export function listVoiceCatalog(): ServerVoiceCatalogEntry[] {
  return scriptedVoiceEnabled()
    ? [...VOICE_CATALOG, SCRIPTED_VOICE_CATALOG_ENTRY, SCRIPTED_RELAY_VOICE_CATALOG_ENTRY]
    : [...VOICE_CATALOG];
}

export function voiceCatalogEntry(id: string): ServerVoiceCatalogEntry | undefined {
  return listVoiceCatalog().find((entry) => entry.id === id);
}

export function isVoiceProviderId(value: string): value is VoiceProviderId {
  return voiceCatalogEntry(value) !== undefined;
}

/** Construct the provider adapter selected by a persisted voice credential. */
export function createVoiceProvider(kind: string): VoiceProvider {
  switch (kind) {
    case "elevenlabs":
      return new ElevenLabsVoiceProvider();
    case "openai":
      return new OpenAIVoiceProvider();
    case "cartesia":
      return new CartesiaVoiceProvider();
    case "fish-audio":
      return new FishAudioVoiceProvider();
    case "gemini":
      return new GeminiVoiceProvider();
    case "scripted":
      if (!scriptedVoiceEnabled()) break;
      return new ScriptedVoiceProvider();
    case "scripted-relay":
      if (!scriptedVoiceEnabled()) break;
      return new ScriptedRelayVoiceProvider();
    default:
      break;
  }
  throw new Error(
    `Unknown voice provider "${kind}". Use elevenlabs | openai | cartesia | fish-audio | gemini.`,
  );
}

export class NoVoiceConfigured extends Error {
  readonly reason: "key" | "voice";

  constructor(reason: "key" | "voice") {
    super(
      reason === "key"
        ? "Add a voice provider key in Voice settings to turn on speaking."
        : "Pick a voice in Voice settings.",
    );
    this.reason = reason;
    this.name = "NoVoiceConfigured";
  }
}

export const MAX_SPEAK_CHARS = 2000;
export const MAX_TRANSCRIBE_BYTES = 8 * 1024 * 1024;
