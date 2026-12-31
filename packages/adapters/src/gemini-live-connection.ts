import type { LiveVoiceRequest } from "@tangow/adapter-kit";
import { LiveVoiceError } from "@tangow/adapter-kit";
import type { LiveVoiceCause } from "@tangow/contracts";
import { getLogger } from "@tangow/logging";
import { z } from "zod";
import { readBodyCapped } from "./web-ssrf.js";

const SERVICE = "https://generativelanguage.googleapis.com/v1beta/interactions";
export const MODEL = "gemini-live-1";
const VOICE = "Fola";
export const TOOL_NAME = "ask_backend";
const TOOL = {
  type: "function",
  name: TOOL_NAME,
  description: "Delegate to the backend what the person just said, in their own words.",
  parameters: {
    type: "object",
    properties: { request: { type: "string" } },
    required: ["request"],
  },
};
const TOKEN_LIFETIME_MS = 60_000;
const DELETE_TIMEOUT_MS = 1_500;
const MAX_ANSWER_BYTES = 256 * 1024;
/** The provider answers 400 to a key that it does not know, as to a bad request (measured). */
const UNKNOWN_KEY = /"reason":\s*"API_KEY_INVALID"/;

export async function connect(
  { credential, sdpOffer, instructions }: LiveVoiceRequest,
  signal: AbortSignal,
  service = SERVICE,
) {
  if (credential.kind !== "api-key") throw new Error("Live voice needs a Gemini API key.");
  const key = { "x-goog-api-key": credential.token };
  const config = {
    model: MODEL,
    store: false,
    system_instruction: instructions,
    generation_config: { thinking_level: "low", speech_config: [{ voice: VOICE }] },
    tools: [TOOL],
  };
  const { id } = await post(service, key, config, z.object({ id: z.string().min(1) }), signal);
  const interaction = `${service}/${encodeURIComponent(id)}`;

  /** The app's sound goes on until the app leaves. After that, nobody can rejoin the session. */
  async function remove() {
    const status = await fetch(interaction, {
      method: "DELETE",
      redirect: "manual",
      headers: key,
      signal: AbortSignal.timeout(DELETE_TIMEOUT_MS),
    }).then(
      (response) => response.status,
      () => undefined,
    );
    if (status !== 200) getLogger().warn("live voice could not end at the provider", { status });
  }

  try {
    const { auth_token: token } = await post(
      `${interaction}/auth_tokens`,
      key,
      { expire_time: new Date(Date.now() + TOKEN_LIFETIME_MS).toISOString() },
      z.object({ auth_token: z.string().min(1) }),
      signal,
    );
    // Negotiated with the key, the provider does not refuse new instructions from the app.
    const { answer_sdp: sdpAnswer } = await post(
      `${interaction}:webrtc?auth_token=${encodeURIComponent(token)}`,
      {},
      { offer_sdp: sdpOffer },
      z.object({ answer_sdp: z.string().min(1) }),
      signal,
    );
    return { sdpAnswer, remove };
  } catch (error) {
    void remove();
    throw error;
  }
}

async function post<T>(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  schema: z.ZodType<T>,
  signal: AbortSignal,
) {
  let status: number | undefined;
  let kind: LiveVoiceCause | undefined;
  try {
    const response = await fetch(url, {
      method: "POST",
      redirect: "manual",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    status = response.status;
    const answer = new TextDecoder().decode(
      await readBodyCapped(response, MAX_ANSWER_BYTES, signal),
    );
    if (response.ok) return schema.parse(JSON.parse(answer));
    if (status === 400 && UNKNOWN_KEY.test(answer)) kind = "refused";
  } catch {
    signal.throwIfAborted();
  }
  throw new LiveVoiceError(status, kind);
}
