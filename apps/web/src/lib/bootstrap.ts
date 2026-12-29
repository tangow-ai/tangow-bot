import type { AppBootstrap } from "@tangow/contracts";
import type { ChatTarget } from "./bootstrap-target";
import { initialBootstrapTarget } from "./bootstrap-target";
import { markOnce } from "./performance";
import { rpc } from "./rpc";

let primedBootstrap: { target: ChatTarget; promise: Promise<AppBootstrap> } | null = null;

const initialTarget = initialBootstrapTarget(
  window.location.pathname,
  Boolean(window.tangowDesktop),
);
if (initialTarget) {
  const promise = requestBootstrap(initialTarget);
  // Authentication can redirect before Shell consumes this speculative request.
  // Register a rejection handler immediately while preserving rejection for a consumer.
  void promise.catch(() => undefined);
  primedBootstrap = { target: initialTarget, promise };
}

export function takeInitialBootstrap(target: ChatTarget) {
  const primed = primedBootstrap;
  primedBootstrap = null;
  if (primed && primed.target.botId === target.botId && primed.target.groupId === target.groupId) {
    return primed.promise;
  }
  return requestBootstrap(target);
}

function requestBootstrap(target: ChatTarget) {
  markOnce("rk:renderer:bootstrap-request-start");
  return rpc.bootstrap(target).then((bootstrap) => {
    markOnce("rk:renderer:bootstrap-response");
    return bootstrap;
  });
}
