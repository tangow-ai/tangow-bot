// @vitest-environment jsdom
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));
const models = vi.hoisted(() => ({
  beginOAuth: vi.fn(),
  completeOAuth: vi.fn(),
  cancelOAuth: vi.fn(async () => undefined),
}));
vi.mock("./rpc", () => ({ rpc: { models } }));

import { useModelOAuthSignIn } from "./use-model-oauth-signin";

const onError = vi.fn();
let latest: ReturnType<typeof useModelOAuthSignIn>;
let root: Root;

function SignIn() {
  latest = useModelOAuthSignIn({ onFinished: () => undefined, onError });
  return null;
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("open", vi.fn());
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(SignIn)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const start = () => act(async () => latest.startSubscriptionSignIn({ provider: "openai-codex" }));

it("says a sign-in could not start only when it did not", async () => {
  models.beginOAuth.mockRejectedValueOnce(new Error("Failed to fetch"));
  await start();
  expect(onError).toHaveBeenLastCalledWith("Could not start sign-in");

  models.beginOAuth.mockResolvedValueOnce({
    loginId: "login-1",
    mode: "device-code",
    verificationUri: "https://provider.example/device",
    userCode: "ABCD",
  });
  models.completeOAuth.mockResolvedValueOnce({ status: "error", error: "access_denied" });
  await start();
  expect(onError).toHaveBeenLastCalledWith("Could not finish sign-in");
  expect(models.cancelOAuth).toHaveBeenCalledWith({ loginId: "login-1" });
});
