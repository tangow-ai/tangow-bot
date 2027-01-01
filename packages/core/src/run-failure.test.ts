import type { RunFailureKind, RunStatus } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import { classifyRunFailure, delegatedFailureText, runFailureSentence } from "./run-failure.js";

describe("classifyRunFailure", () => {
  const failed: Array<[string, string | null, RunFailureKind]> = [
    ["no model connected", "Connect a model in Settings before running bots.", "missing_model"],
    ["model provider not connected", "Connect that model provider first", "missing_model"],
    ["Claude not connected", "Connect Claude in Connections.", "missing_model"],
    [
      "ChatGPT not connected, found at setup",
      "Run setup failed after 3 attempts: Connect ChatGPT in Connections.",
      "missing_model",
    ],
    ["subscription signed out", "Subscription refresh failed. Sign in again.", "model_sign_in"],
    [
      "refused token refresh, found at setup",
      'Run setup failed after 3 attempts: Anthropic token refresh request failed. url=https://platform.example/v1/oauth/token; details=Error: HTTP request failed. status=400; body={"error": "invalid_grant"}',
      "model_sign_in",
    ],
    [
      "refused OAuth refresh",
      "OAuth refresh failed for anthropic: Anthropic token refresh request failed.",
      "model_sign_in",
    ],
    ["refused key", "401 Unauthorized: invalid api key", "model_sign_in"],
    ["key refused by the provider's API", "xai API error (401): Unauthorized", "model_sign_in"],
    ["mistyped key", "Incorrect API key provided: fake-key.", "model_sign_in"],
    ["key Google refuses", "400 API key not valid. Please pass a valid API key.", "model_sign_in"],
    [
      "plan limit",
      "You have hit your ChatGPT usage limit (go plan). Try again in ~43000 min.",
      "model_limit",
    ],
    [
      "spend limit",
      '429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your account\'s monthly spend limit. Please try again later."}}',
      "model_limit",
    ],
    [
      "limit that lasts for hours",
      'Server requested 1800000s retry delay (max: 60s). 429 {"type":"error","error":{"type":"rate_limit_error"}}',
      "model_limit",
    ],
    [
      "extra usage spent",
      '400 {"type":"error","error":{"type":"invalid_request_error","message":"You\'re out of extra usage. Ask your workspace admin to add more so you can keep going."}}',
      "model_limit",
    ],
    [
      "credits spent",
      'xai API error (402): 402 "You have run out of credits or need a Grok subscription."',
      "model_limit",
    ],
    ["balance spent", "400 Your credit balance is too low", "model_limit"],
    [
      "quota spent",
      "429 You exceeded your current quota, please check your plan and billing details.",
      "model_limit",
    ],
    ["unknown model", "Unknown model for that provider", "model_unavailable"],
    ["model gone from the catalog", "Unknown model openai/gpt-example", "model_unavailable"],
    [
      "model the provider does not have",
      '404 {"error":{"message":"No such model","code":"model_not_found"}}',
      "model_unavailable",
    ],
    [
      "model Anthropic does not have",
      '404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-example"}}',
      "model_unavailable",
    ],
    [
      "model outside the plan",
      "The 'gpt-6-sol' model is not supported when using Codex with a ChatGPT account.",
      "model_unavailable",
    ],
    [
      "no model chosen",
      "The Decision Model could not choose a Claude model. Try again or choose a model manually.",
      "model_unavailable",
    ],
    ["Auto without its model", "Claude Code Auto requires a Decision Model.", "model_unavailable"],
    ["bot without a computer", "Bot has no computer", "computer"],
    [
      "missing computer, found at setup",
      "Run setup failed: This run needs a computer, but the bot has none",
      "computer",
    ],
    ["too many computers", "Computer limit reached for space (max: 5)", "computer"],
    ["lease expired", "Computer lease expired before takeover", "computer"],
    [
      "box api failure",
      "Box API request failed (HTTP 502, upstream_unavailable): bad gateway (request req_1)",
      "computer",
    ],
    ["provider rate limit", "429 Too Many Requests: rate limit reached", "provider"],
    [
      "provider rate limit for a minute",
      "Server requested 75s retry delay (max: 60s). 429 Too Many Requests",
      "provider",
    ],
    [
      "quota for a minute",
      "You exceeded your current quota, please check your plan and billing details.\nPlease retry in 30s.",
      "provider",
    ],
    ["provider overloaded", "Overloaded", "provider"],
    [
      "opencode session",
      "OpenCode rejected this chat session. Send the message again.",
      "provider",
    ],
    ["provider server error", "529 Overloaded", "provider"],
    ["tool not found", "web_fetch failed: 404 Not Found", "other"],
    ["tool naming a model", "Tool error: model file missing", "other"],
    ["network failure", "fetch failed", "other"],
    ["pause for approval", "Could not pause this run for approval; try sending again.", "other"],
    [
      "pause for protected input",
      "Could not pause this run for protected input; try sending again.",
      "other",
    ],
    [
      "worker lost at setup",
      "Run setup failed after 3 attempts: An earlier worker could not be released before its setup deadline",
      "other",
    ],
    ["secret guard", "refusing to persist a secret in the thread", "other"],
    ["empty text", "", "other"],
    ["blank text", "   ", "other"],
    ["missing text", null, "other"],
  ];

  it.each(failed)("classifies a failed run: %s", (_name, error, kind) => {
    expect(classifyRunFailure("failed", error)).toBe(kind);
  });

  it.each<RunStatus>([
    "queued",
    "leased",
    "running",
    "waiting_input",
    "waiting_takeover",
    "completed",
    "cancelled",
  ])("returns null for a %s run even with error text", (status) => {
    expect(classifyRunFailure(status, "Bot has no computer")).toBeNull();
  });
});

describe("what a failed run says outside its conversation", () => {
  const raw = "Run setup failed after 3 attempts: 402 insufficient_quota (request req_123)";

  it("tells the person the sentence of its conversation, never the error", () => {
    expect(runFailureSentence(raw)).toBe("Argh, this model has no usage left");
    expect(runFailureSentence(null)).toBe("Huh, your bot stopped partway through");
  });

  it("tells the ordering bot the cause, never the error", () => {
    expect(delegatedFailureText(raw)).toBe(
      "Could not complete the delegated request: its model has no usage left.",
    );
    expect(delegatedFailureText("fetch failed")).toBe(
      "Could not complete the delegated request: it stopped partway through.",
    );
  });
});
