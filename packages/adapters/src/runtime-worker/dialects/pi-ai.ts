import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  AssistantMessageEventStream,
  Message,
  Model,
  SimpleStreamOptions,
  TextContent,
  ThinkingContent,
  TranscriptContext,
} from "@earendil-works/pi-ai";
import {
  createAssistantMessageEventStream,
  getCurrentTools,
  normalizeContext,
} from "@earendil-works/pi-ai";
import type {
  AgentRunModel,
  GuestModel,
  PiAiModelCall,
  PiAiModelEvent,
  ReplyFinal,
  ReplyPart,
} from "@tangow/adapter-kit";
import { TANGOW_TOOL_PREFIX } from "@tangow/adapter-kit";
import { conversationSessionId, streamRunModel } from "../../pi-run-model.js";
import { billedPromptTokens, providerCacheTokens } from "../../pi-runtime-limits.js";
import { WORKER_LIMITS } from "../limits.js";
import type { ModelRelay, RelayUsage } from "../model-relay.js";
import { prunePiAiImages } from "./pi-ai-images.js";

/**
 * The `pi-ai` model-access dialect: pi-ai's transcript out, pi-ai's stream events back. The only
 * module of the run channel that knows pi-ai, on both sides.
 */

/**
 * Where a guest's Pi would send its model calls. Never contacted: the guest relays every call,
 * and an OpenAI-compatible model only resolves with an endpoint set.
 */
const RELAYED_BASE_URL = "http://relay.invalid/v1";

/** The model a guest hands its own Pi runtime, whose calls are relayed. */
export function relayedModel(model: GuestModel): AgentRunModel {
  return { ...model, baseUrl: RELAYED_BASE_URL };
}

const NO_USAGE: AssistantMessage["usage"] = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function failedMessage(
  model: Pick<Model<Api>, "api" | "provider" | "id">,
  reason: "aborted" | "error",
  message: string,
): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: NO_USAGE,
    stopReason: reason,
    errorMessage: message,
    timestamp: Date.now(),
  };
}

// Snapshots: pi-ai keeps mutating `partial`, and a cached reply may be replayed later.
const snapshot = (value: object) => structuredClone(value) as Record<string, unknown>;

function encodeModelEvent(event: AssistantMessageEvent): PiAiModelEvent {
  switch (event.type) {
    case "start":
      return { type: "start", partial: snapshot(event.partial) };
    case "text_start":
    case "thinking_start":
    case "toolcall_start":
      return {
        type: event.type,
        contentIndex: event.contentIndex,
        block: snapshot(event.partial.content[event.contentIndex] ?? {}),
      };
    case "text_delta":
    case "thinking_delta":
    case "toolcall_delta":
      return { type: event.type, contentIndex: event.contentIndex, delta: event.delta };
    case "text_end":
    case "thinking_end":
      return { type: event.type, contentIndex: event.contentIndex, content: event.content };
    case "toolcall_end":
      return {
        type: "toolcall_end",
        contentIndex: event.contentIndex,
        toolCall: snapshot(event.toolCall),
      };
    case "done":
      return { type: "done", reason: event.reason, message: snapshot(event.message) };
    case "error":
      return { type: "error", reason: event.reason, error: snapshot(event.error) };
  }
}

const MESSAGE_USER = `${TANGOW_TOOL_PREFIX}message_user`;
// Show the first prefix immediately, then write at most ten progress snapshots per second.
const PREVIEW_INTERVAL_MS = 100;

/** Only the first tool can speak before the loop has executed the calls ahead of it. */
function replyPreview(show: (text: string) => void) {
  let index: number | undefined;
  let json = "";
  let shown = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let bytes = 0;
  const flush = () => {
    timer = undefined;
    // Complete just the open string. A split escape, closing quote, second field or
    // complete one-chunk call cannot parse as a string here and waits for normal delivery.
    const start = /^[ \t\r\n]*\{[ \t\r\n]*"message"[ \t\r\n]*:[ \t\r\n]*"/.exec(json);
    if (!start) return;
    let text: string;
    try {
      text = JSON.parse(`"${json.slice(start[0].length)}"`);
    } catch {
      return;
    }
    if (!text || text === shown || /[\uD800-\uDFFF]/u.test(text)) return;
    shown = text;
    show(text);
  };
  const retract = () => {
    clearTimeout(timer);
    if (shown) show("");
    shown = "";
    index = -1;
  };
  return (event: AssistantMessageEvent) => {
    if (event.type === "error") return retract();
    if (event.type === "toolcall_start" && index === undefined) {
      const block = event.partial.content[event.contentIndex];
      index =
        block?.type === "toolCall" && block.name === MESSAGE_USER && !block.namespace
          ? event.contentIndex
          : -1;
    }
    if (index === undefined || index < 0) return;
    if (event.type === "toolcall_end" && event.contentIndex === index) clearTimeout(timer);
    if (event.type === "done") {
      clearTimeout(timer);
      const call = event.message.content[index];
      if (
        event.reason !== "toolUse" ||
        call?.type !== "toolCall" ||
        call.name !== MESSAGE_USER ||
        call.namespace ||
        call.argumentsError ||
        typeof call.arguments.message !== "string" ||
        !call.arguments.message.startsWith(shown)
      )
        retract();
      return;
    }
    if (event.type !== "toolcall_delta" || event.contentIndex !== index) return;
    const block = event.partial.content[index];
    if (block?.type !== "toolCall" || block.name !== MESSAGE_USER || block.namespace)
      return retract();
    bytes += Buffer.byteLength(event.delta);
    if (bytes > WORKER_LIMITS.toolArgsBytes) return retract();
    json += event.delta;
    if (!shown) flush();
    else timer ??= setTimeout(flush, PREVIEW_INTERVAL_MS);
  };
}

/**
 * Controller half: run a guest's model call with the model and key the controller holds, and
 * stream its events back. Usage comes from the provider's own response.
 */
export const relayPiAiCall: ModelRelay<PiAiModelCall, PiAiModelEvent> = async (
  config,
  call,
  send,
  { signal, conversation, trace, previewReply },
) => {
  let preview: ReturnType<typeof replyPreview> | undefined;
  let model: Model<Api> | undefined;
  let usage: RelayUsage | undefined;
  const observe = (reported: AssistantMessage["usage"], terminal = false) => {
    const tokens = billedPromptTokens(reported);
    if (!terminal && tokens.inputTokens === 0 && tokens.outputTokens === 0) return;
    const cache = providerCacheTokens(reported);
    usage = {
      ...usage,
      type: "usage",
      inputTokens: Math.max(usage?.inputTokens ?? 0, tokens.inputTokens),
      outputTokens: Math.max(usage?.outputTokens ?? 0, tokens.outputTokens),
      ...(cache.cacheReadTokens === undefined
        ? {}
        : { cacheReadTokens: Math.max(usage?.cacheReadTokens ?? 0, cache.cacheReadTokens) }),
      ...(cache.cacheWriteTokens === undefined
        ? {}
        : { cacheWriteTokens: Math.max(usage?.cacheWriteTokens ?? 0, cache.cacheWriteTokens) }),
      provider: model?.provider ?? config.provider,
      model: model?.id ?? config.id,
    };
  };
  try {
    // The transcript is the guest's to shape; a malformed one fails this call, nothing else.
    const context = normalizeContext({
      messages: prunePiAiImages(
        call.context.messages,
        config.maxImagesPerPrompt,
      ) as unknown as Message[],
    });
    if (
      previewReply &&
      getCurrentTools(context.messages).some((tool) => tool.name === MESSAGE_USER)
    ) {
      preview = replyPreview(previewReply);
    }
    trace?.input(context.messages);
    const relayed = streamRunModel(config, context, {
      sessionId: conversationSessionId(
        conversation.threadId,
        conversation.botId,
        conversation.helper,
      ),
      signal,
    });
    model = relayed.model;
    for await (const event of relayed.stream) {
      if ("partial" in event) observe(event.partial.usage);
      if (event.type === "done") {
        observe(event.message.usage, true);
        trace?.output(event.message);
      }
      if (event.type === "error") {
        observe(event.error.usage, true);
        trace?.output(event.error);
      }
      preview?.(event);
      send(encodeModelEvent(event));
      if (event.type === "done" || event.type === "error") return usage;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const target = model ?? { api: "unknown", provider: config.provider, id: config.id };
    const failed = failedMessage(target, "error", message);
    preview?.({ type: "error", reason: "error", error: failed });
    trace?.output(failed);
    try {
      send({
        type: "error",
        reason: "error",
        error: snapshot(failed),
      });
    } catch {
      // A closed guest channel cannot receive the failure, but its spend still counts.
    }
  }
  return usage;
};

/** Guest half of `encodeModelEvent`: rebuilds the growing `partial` from blocks and deltas. */
function modelEventDecoder() {
  let partial: AssistantMessage | undefined;
  const current = () => {
    if (!partial) throw new Error("Relayed model event before its start");
    return partial;
  };
  // The controller is the trusted side of this channel: its events are pi-ai's own, re-sent.
  return (event: PiAiModelEvent): AssistantMessageEvent => {
    switch (event.type) {
      case "start":
        partial = event.partial as unknown as AssistantMessage;
        return { type: "start", partial };
      case "text_start":
      case "thinking_start":
      case "toolcall_start": {
        const message = current();
        message.content[event.contentIndex] =
          event.block as unknown as AssistantMessage["content"][number];
        return { type: event.type, contentIndex: event.contentIndex, partial: message };
      }
      case "text_delta":
      case "thinking_delta":
      case "toolcall_delta": {
        const message = current();
        const block = message.content[event.contentIndex];
        if (event.type === "text_delta" && block?.type === "text") block.text += event.delta;
        if (event.type === "thinking_delta" && block?.type === "thinking") {
          block.thinking += event.delta;
        }
        return {
          type: event.type,
          contentIndex: event.contentIndex,
          delta: event.delta,
          partial: message,
        };
      }
      case "text_end": {
        const message = current();
        (message.content[event.contentIndex] as TextContent).text = event.content;
        return {
          type: "text_end",
          contentIndex: event.contentIndex,
          content: event.content,
          partial: message,
        };
      }
      case "thinking_end": {
        const message = current();
        (message.content[event.contentIndex] as ThinkingContent).thinking = event.content;
        return {
          type: "thinking_end",
          contentIndex: event.contentIndex,
          content: event.content,
          partial: message,
        };
      }
      case "toolcall_end": {
        const message = current();
        const toolCall = event.toolCall as unknown as Extract<
          AssistantMessage["content"][number],
          { type: "toolCall" }
        >;
        message.content[event.contentIndex] = toolCall;
        return {
          type: "toolcall_end",
          contentIndex: event.contentIndex,
          toolCall,
          partial: message,
        };
      }
      case "done":
        return {
          type: "done",
          reason: event.reason,
          message: event.message as unknown as AssistantMessage,
        };
      case "error":
        return {
          type: "error",
          reason: event.reason,
          error: event.error as unknown as AssistantMessage,
        };
    }
  };
}

/** Sends one model request and settles with its final reply; parts arrive through `onPart`. */
export type RelayRequest = (
  body: { type: "model.request"; dialect: "pi-ai"; call: PiAiModelCall },
  onPart: (part: ReplyPart) => void,
  /** Aborting stops the controller's upstream call too. */
  signal?: AbortSignal,
) => Promise<ReplyFinal>;

/**
 * Guest half: the relay as a Pi provider's stream. Every call of a native Pi session, compaction
 * included, goes to the controller through `request`, which adds the agent.
 */
export function piAiProviderStream(request: RelayRequest, maxImagesPerPrompt?: number) {
  return (
    model: Model<Api>,
    context: TranscriptContext,
    options?: SimpleStreamOptions,
  ): AssistantMessageEventStream => {
    const stream = createAssistantMessageEventStream();
    const decode = modelEventDecoder();
    let ended = false;
    const push = (event: AssistantMessageEvent) => {
      if (ended) return;
      ended = event.type === "done" || event.type === "error";
      stream.push(event);
    };
    const fail = (reason: "aborted" | "error", message: string) =>
      push({ type: "error", reason, error: failedMessage(model, reason, message) });
    const onAbort = () => fail("aborted", "Request was aborted");
    if (options?.signal?.aborted) {
      onAbort();
      return stream;
    }
    options?.signal?.addEventListener("abort", onAbort, { once: true });
    request(
      {
        type: "model.request",
        dialect: "pi-ai",
        call: {
          context: {
            messages: prunePiAiImages(
              context.messages,
              maxImagesPerPrompt,
              "forward",
            ) as unknown as PiAiModelCall["context"]["messages"],
          },
          options: options?.sessionId ? { sessionId: options.sessionId } : {},
        },
      },
      (part) => {
        if (part.type === "model.event") push(decode(part.event));
      },
      options?.signal,
    )
      .then((final) =>
        fail(
          "error",
          final.type === "error" ? final.message : "The model relay ended without a response",
        ),
      )
      .catch((error: unknown) =>
        fail("error", error instanceof Error ? error.message : String(error)),
      )
      .finally(() => options?.signal?.removeEventListener("abort", onAbort));
    return stream;
  };
}

export * from "./pi-ai-history.js";
