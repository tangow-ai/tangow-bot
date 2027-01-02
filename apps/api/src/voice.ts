import { ORPCError } from "@orpc/server";
import type { AdapterContext } from "@tangow/adapter-kit";
import { LiveVoiceError } from "@tangow/adapter-kit";
import type { EncryptedSecretStore } from "@tangow/adapters";
import {
  createVoiceProvider,
  isVoiceProviderId,
  languageName,
  listVoiceCatalog,
  MAX_SPEAK_CHARS,
  MAX_TRANSCRIBE_BYTES,
  NoVoiceConfigured,
  subscriptionToken,
  voiceCatalogEntry,
} from "@tangow/adapters";
import type { Actor, VoiceCatalogEntry, VoiceCredential, VoiceStatus } from "@tangow/contracts";
import { liveVoiceInstructions, toUtterances } from "@tangow/core";
import type { PrismaClient } from "@tangow/db";
import {
  deleteUnreferencedCredentialSecret,
  findDefaultVoiceCredential,
  findModelCredential,
  findVoiceCredential,
  IsolationError,
  newestVoiceCredentialOrder,
  Prisma,
  selectSpaceVoicePreference,
  sharedWithFilter,
} from "@tangow/db";
import type { Context, Hono } from "hono";
import { readBoundedBody } from "./http-body.js";
import { withSerializableRetry } from "./serializable-retry.js";

export interface VoiceDeps {
  prisma: PrismaClient;
  secrets: EncryptedSecretStore;
}

export { listVoiceCatalog };

const SPEAK_TIMEOUT_MS = 60_000;
export const MAX_SPEAK_REQUEST_BYTES = 16 * 1024;
export const MAX_TRANSCRIBE_REQUEST_BYTES = 4 * Math.ceil(MAX_TRANSCRIBE_BYTES / 3) + 1024;

export function voiceContext(actor: Actor, signal?: AbortSignal): AdapterContext {
  return {
    operationId: "voice",
    traceId: "voice",
    spaceId: actor.spaceId,
    userId: actor.userId,
    signal: signal ?? new AbortController().signal,
  };
}

export function catalogEntry(provider: string): VoiceCatalogEntry | undefined {
  return voiceCatalogEntry(provider);
}

export function canSpeak(provider: string) {
  return catalogEntry(provider)?.synthesize !== false;
}

export function relaysLiveVoice(provider: string) {
  return voiceCatalogEntry(provider)?.live?.relay;
}

type VoiceScope = Pick<Actor, "userId" | "spaceId">;

export type LiveVoiceConnection = {
  provider: string;
  subscription?: string;
  needsReconnect?: boolean;
};

export type LiveVoice = LiveVoiceConnection & { voiceId: string };

const liveVoicesOf = (provider: string) => catalogEntry(provider)?.live?.voices ?? [];

/** The live voices a person can open with their own sign-ins, then their own keys, newest first. */
async function connectedLiveVoices(
  prisma: PrismaClient,
  scope: VoiceScope,
): Promise<LiveVoiceConnection[]> {
  const signIns: LiveVoiceConnection[] = [];
  const keyed: string[] = [];
  for (const { id, live } of listVoiceCatalog()) {
    if (!live) continue;
    const { subscription } = live;
    if (!subscription) keyed.push(id);
    else {
      const signIn = await findModelCredential(prisma, scope, subscription);
      if (signIn)
        signIns.push({
          provider: id,
          subscription,
          ...(signIn.authFailedAt ? { needsReconnect: true } : {}),
        });
    }
  }
  const keys = await prisma.userVoiceCredential.findMany({
    where: { userId: scope.userId, provider: { in: keyed } },
    orderBy: newestVoiceCredentialOrder,
    select: { provider: true },
  });
  return [...signIns, ...keys];
}

async function loadLiveVoices({ prisma }: Pick<VoiceDeps, "prisma">, scope: VoiceScope) {
  const [connected, person] = await Promise.all([
    connectedLiveVoices(prisma, scope),
    prisma.user.findUnique({
      where: { id: scope.userId },
      select: { liveVoiceProvider: true, liveVoiceId: true },
    }),
  ]);
  const live =
    connected.find(({ provider }) => provider === person?.liveVoiceProvider) ?? connected[0];
  const voices = live ? liveVoicesOf(live.provider) : [];
  const voice = voices.find(({ id }) => id === person?.liveVoiceId) ?? voices[0];
  return { connected, inEffect: live && voice ? { ...live, voiceId: voice.id } : null };
}

/** The person's chosen service and voice, else the first of each. It may need reconnecting. */
export async function findLiveVoice(
  deps: Pick<VoiceDeps, "prisma">,
  scope: VoiceScope,
): Promise<LiveVoice | null> {
  return (await loadLiveVoices(deps, scope)).inEffect;
}

export async function chooseLiveVoice(
  { prisma }: Pick<VoiceDeps, "prisma">,
  scope: VoiceScope,
  { provider, voiceId }: { provider: string; voiceId?: string },
) {
  if (voiceId !== undefined && !liveVoicesOf(provider).some(({ id }) => id === voiceId))
    throw new ORPCError("BAD_REQUEST");
  const connected = await connectedLiveVoices(prisma, scope);
  if (!connected.some((voice) => voice.provider === provider && !voice.needsReconnect))
    throw new ORPCError("BAD_REQUEST", { message: "Connect a voice provider first." });
  await prisma.user.update({
    where: { id: scope.userId },
    data: { liveVoiceProvider: provider, liveVoiceId: voiceId },
  });
}

export async function openLiveVoice(
  deps: VoiceDeps,
  { voice, name, sdpOffer }: { voice: LiveVoice; name: string; sdpOffer: string },
  context: AdapterContext,
) {
  const { provider, subscription, voiceId } = voice;
  const kind = subscription ? "subscription" : "api-key";
  const [token, user] = await Promise.all([
    subscription
      ? subscriptionToken({ prisma: deps.prisma, secretStore: deps.secrets }, context, subscription)
      : loadVoiceCredential(deps, context, provider).then((loaded) => loaded?.apiKey),
    deps.prisma.user.findUnique({ where: { id: context.userId }, select: { locale: true } }),
  ]);
  const adapter = createVoiceProvider(provider);
  if (!token) throw new LiveVoiceError(undefined, "refused");
  if (!adapter.openLiveSession) throw new LiveVoiceError();
  const language = user?.locale ? languageName(user.locale) : undefined;
  const instructions = liveVoiceInstructions({ name, language });
  return adapter.openLiveSession(
    { credential: { kind, token }, sdpOffer, instructions, voiceId },
    context,
  );
}

export async function loadVoiceStatus(deps: Pick<VoiceDeps, "prisma">, scope: VoiceScope) {
  const [cred, { connected, inEffect: live }] = await Promise.all([
    findDefaultVoiceCredential(deps.prisma, scope),
    loadLiveVoices(deps, scope),
  ]);
  return {
    ...toVoiceStatus(cred, live !== null),
    liveProvider: live?.provider,
    liveVoiceId: live?.voiceId,
    liveConnections: Object.fromEntries(
      connected.map(({ provider, needsReconnect }) => [
        provider,
        needsReconnect ? ("reconnect" as const) : ("connected" as const),
      ]),
    ),
    relay: live ? relaysLiveVoice(live.provider) : undefined,
  };
}

export function toVoiceStatus(
  cred: { provider: string; voiceId: string } | null,
  live: boolean,
): VoiceStatus {
  const entry = cred ? catalogEntry(cred.provider) : undefined;
  return {
    configured: Boolean(cred),
    ready: Boolean(cred?.voiceId),
    transcribe: Boolean(entry?.transcribe && cred),
    live,
    provider: cred?.provider ?? null,
    voiceId: cred?.voiceId ?? "",
  };
}

export function toVoiceCredential(row: {
  id: string;
  provider: string;
  isDefault: boolean;
  voiceId: string;
}): VoiceCredential {
  return {
    id: row.id,
    provider: row.provider,
    hasKey: true,
    isDefault: row.isDefault,
    voiceId: row.voiceId,
    transcribe: Boolean(catalogEntry(row.provider)?.transcribe),
  };
}

async function loadDefaultVoiceCredential(deps: VoiceDeps, actor: Actor) {
  return loadVoiceCredential(deps, actor);
}

export async function loadVoiceCredential(deps: VoiceDeps, actor: VoiceScope, provider?: string) {
  const cred = provider
    ? await findVoiceCredential(deps.prisma, actor, provider)
    : await findDefaultVoiceCredential(deps.prisma, actor);
  if (!cred) return null;
  const secret = await deps.prisma.secret.findFirst({
    where: { id: cred.secretId, userId: actor.userId, spaceId: null },
  });
  if (!secret) return null;
  return { cred, apiKey: deps.secrets.load(secret.ciphertext, secret.id) };
}

export async function resolveVoiceTarget(
  deps: VoiceDeps,
  actor: Actor,
  input: { botId?: string; voiceId?: string },
) {
  let botVoiceId: string | null = null;
  if (input.botId) {
    // Its owner, or someone it is shared with: the bot speaks in its own voice to everyone.
    const bot = await deps.prisma.bot.findFirst({
      where: {
        id: input.botId,
        spaceId: actor.spaceId,
        OR: [{ userId: actor.userId }, sharedWithFilter(actor.userId)],
      },
      select: { voiceId: true },
    });
    if (!bot) throw new IsolationError();
    botVoiceId = bot.voiceId;
  }
  const loaded = await loadDefaultVoiceCredential(deps, actor);
  if (!loaded) throw new NoVoiceConfigured("key");
  const voiceId = input.voiceId || botVoiceId || loaded.cred.voiceId;
  if (!voiceId) throw new NoVoiceConfigured("voice");
  return { ...loaded, voiceId };
}

export async function persistVoiceCredential(
  deps: VoiceDeps,
  actor: Actor,
  input: {
    provider: string;
    plaintext: string;
    voiceId?: string;
    signal?: AbortSignal;
  },
): Promise<VoiceCredential> {
  if (!isVoiceProviderId(input.provider)) {
    throw new ORPCError("BAD_REQUEST", { message: "Unknown voice provider." });
  }
  const provider = createVoiceProvider(input.provider);
  const verified = await provider.verify(input.plaintext, voiceContext(actor, input.signal));
  if (!verified.ok) {
    throw new ORPCError("BAD_REQUEST", { message: verified.message ?? "That key was rejected." });
  }
  const speaks = canSpeak(input.provider);
  let voiceId = input.voiceId?.trim() ?? "";
  if (!voiceId) {
    const voices = await provider.listVoices?.(input.plaintext, voiceContext(actor, input.signal));
    voiceId = voices?.[0]?.id ?? "";
  }
  const stored = await deps.secrets.put(input.plaintext, voiceContext(actor, input.signal));
  const cred = await withSerializableRetry(() =>
    deps.prisma.$transaction(
      async (tx) => {
        const existing = await tx.userVoiceCredential.findFirst({
          where: { userId: actor.userId, provider: input.provider },
          orderBy: newestVoiceCredentialOrder,
        });
        const secret = await tx.secret.create({
          data: {
            id: stored.id,
            userId: actor.userId,
            spaceId: null,
            kind: "voice",
            ciphertext: stored.ciphertext,
          },
        });
        const credential = !existing
          ? await tx.userVoiceCredential.create({
              data: {
                userId: actor.userId,
                provider: input.provider,
                secretId: secret.id,
              },
            })
          : await tx.userVoiceCredential.update({
              where: { id: existing.id },
              data: { secretId: secret.id },
            });
        const previousPreference = existing
          ? await tx.spaceVoicePreference.findUnique({
              where: {
                spaceId_userId_credentialId: {
                  spaceId: actor.spaceId,
                  userId: actor.userId,
                  credentialId: existing.id,
                },
              },
            })
          : null;
        const selectedVoiceId = speaks ? voiceId || previousPreference?.voiceId || "" : "";
        if (speaks) await selectSpaceVoicePreference(tx, actor, credential.id, selectedVoiceId);
        if (existing) {
          await deleteUnreferencedCredentialSecret(tx, {
            credentialKind: "voice",
            credentialId: existing.id,
            secretId: existing.secretId,
          });
        }
        return { ...credential, isDefault: speaks, voiceId: selectedVoiceId };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    ),
  );
  return toVoiceCredential(cred);
}

export async function disconnectVoiceCredential(
  deps: VoiceDeps,
  actor: Actor,
  input: { provider: string },
): Promise<{ ok: true }> {
  const provider = input.provider.trim();
  if (!provider) {
    throw new ORPCError("BAD_REQUEST", { message: "Unknown voice provider." });
  }
  await withSerializableRetry(() =>
    deps.prisma.$transaction(
      async (tx) => {
        const existing = await tx.userVoiceCredential.findMany({
          where: { userId: actor.userId, provider },
        });
        if (existing.length === 0) return;
        const ids = existing.map((row) => row.id);
        await tx.spaceVoicePreference.deleteMany({
          where: { userId: actor.userId, credentialId: { in: ids } },
        });
        await tx.userVoiceCredential.deleteMany({
          where: { userId: actor.userId, id: { in: ids } },
        });
        for (const row of existing) {
          await deleteUnreferencedCredentialSecret(tx, {
            credentialKind: "voice",
            credentialId: row.id,
            secretId: row.secretId,
          });
        }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    ),
  );
  return { ok: true as const };
}

export async function prepareVoice(
  deps: VoiceDeps,
  actor: Actor,
  input: { text: string; voiceId?: string; botId?: string },
) {
  try {
    await resolveVoiceTarget(deps, actor, input);
  } catch (error) {
    if (error instanceof NoVoiceConfigured) {
      return { ready: false, utterances: [] as string[] };
    }
    throw error;
  }
  return { ready: true, utterances: toUtterances(input.text) };
}

export async function synthesizeVoice(
  deps: VoiceDeps,
  actor: Actor,
  input: { text: string; voiceId?: string; botId?: string; signal?: AbortSignal },
) {
  const target = await resolveVoiceTarget(deps, actor, input);
  const text = input.text.trim();
  if (!text) throw new ORPCError("BAD_REQUEST", { message: "Nothing to speak." });
  if (text.length > MAX_SPEAK_CHARS) {
    throw new ORPCError("BAD_REQUEST", { message: "That utterance is too long to speak." });
  }
  const provider = createVoiceProvider(target.cred.provider);
  if (!provider.synthesize) throw new NoVoiceConfigured("key");
  return provider.synthesize(
    {
      text,
      voiceId: target.voiceId,
      apiKey: target.apiKey,
      signal: input.signal,
    },
    voiceContext(actor, input.signal),
  );
}

export async function transcribeVoice(
  deps: VoiceDeps,
  actor: Actor,
  input: { audio: Uint8Array; mimeType: string; signal?: AbortSignal },
) {
  const loaded = await loadDefaultVoiceCredential(deps, actor);
  if (!loaded) throw new NoVoiceConfigured("key");
  const provider = createVoiceProvider(loaded.cred.provider);
  if (!provider.transcribe) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This voice provider does not transcribe audio. Use on-device dictation instead.",
    });
  }
  if (input.audio.byteLength === 0 || input.audio.byteLength > MAX_TRANSCRIBE_BYTES) {
    throw new ORPCError("BAD_REQUEST", { message: "That recording is empty or too large." });
  }
  return provider.transcribe(
    {
      audio: input.audio,
      mimeType: input.mimeType || "audio/webm",
      apiKey: loaded.apiKey,
      signal: input.signal,
    },
    voiceContext(actor, input.signal),
  );
}

export function mountVoiceHttpRoutes(
  app: Hono,
  deps: VoiceDeps,
  authenticate: (c: Context) => Promise<Actor | null>,
) {
  app.post("/api/voice/speak", async (c) => {
    const actor = await authenticate(c);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    const raw = await readBoundedBody(c.req.raw, MAX_SPEAK_REQUEST_BYTES);
    if (raw === null) return c.json({ error: "Request body is too large." }, 413);
    const body = parseVoiceRequestBody(raw);
    try {
      const clip = await synthesizeVoice(deps, actor, {
        text: String((body as { text?: unknown }).text ?? ""),
        voiceId: optionalString((body as { voiceId?: unknown }).voiceId),
        botId: optionalString((body as { botId?: unknown }).botId),
        signal: AbortSignal.any(
          [c.req.raw.signal, AbortSignal.timeout(SPEAK_TIMEOUT_MS)].filter(
            Boolean,
          ) as AbortSignal[],
        ),
      });
      // Copy into a fresh ArrayBuffer-backed view: DOM-lib BodyInit rejects
      // Uint8Array<ArrayBufferLike> since TS 5.7.
      return new Response(new Uint8Array(clip.bytes), {
        headers: {
          "content-type": clip.mimeType,
          "cache-control": "no-store",
        },
      });
    } catch (error) {
      return voiceHttpError(c, error);
    }
  });

  app.post("/api/voice/transcribe", async (c) => {
    const actor = await authenticate(c);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    const raw = await readBoundedBody(c.req.raw, MAX_TRANSCRIBE_REQUEST_BYTES);
    if (raw === null) return c.json({ error: "Request body is too large." }, 413);
    const body = parseVoiceRequestBody(raw);
    const audioBase64 = String((body as { audioBase64?: unknown }).audioBase64 ?? "");
    try {
      const audio = decodeAudioBase64(audioBase64);
      const result = await transcribeVoice(deps, actor, {
        audio,
        mimeType: String((body as { mimeType?: unknown }).mimeType ?? "audio/webm"),
        signal: c.req.raw.signal,
      });
      return c.json({ text: result.text });
    } catch (error) {
      return voiceHttpError(c, error);
    }
  });
}

function parseVoiceRequestBody(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function decodeAudioBase64(value: string): Uint8Array {
  if (!value.trim()) throw new ORPCError("BAD_REQUEST", { message: "Recording is empty." });
  try {
    return new Uint8Array(Buffer.from(value, "base64"));
  } catch {
    throw new ORPCError("BAD_REQUEST", { message: "Recording is not valid audio." });
  }
}

function voiceHttpError(c: Context, error: unknown) {
  if (error instanceof IsolationError) {
    return c.json({ error: "Resource not found" }, 404);
  }
  if (error instanceof NoVoiceConfigured) {
    return c.json({ error: error.message }, 409);
  }
  if (error instanceof ORPCError) {
    const code = String(error.code ?? "BAD_REQUEST");
    const status =
      code === "UNAUTHORIZED" ? 401 : code === "NOT_FOUND" ? 404 : code === "CONFLICT" ? 409 : 400;
    return c.json({ error: error.message }, status);
  }
  const message = error instanceof Error ? error.message : "Voice request failed.";
  return c.json({ error: message }, 502);
}
