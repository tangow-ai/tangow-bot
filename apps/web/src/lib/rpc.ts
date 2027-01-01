import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { ContractRouterClient } from "@orpc/contract";
import type { AppContract } from "@tangow/contracts";
import { WIDGET_LINES_HEADER } from "@tangow/contracts";

const SPACE_STORAGE_KEY = "tangow:space-id";

type RpcClientContext = { spaceId?: string | null };

/** This window's own space, ahead of the app's stored selection; never stored. */
let windowSpaceId: string | null = null;

/** Scopes this window's calls to a space without moving the app's selection in other windows. */
export function setWindowSpace(id: string | null): void {
  windowSpaceId = id;
}

export function selectedSpaceId(): string | null {
  if (windowSpaceId !== null) return windowSpaceId;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(SPACE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function selectSpace(id: string): boolean {
  try {
    window.localStorage.setItem(SPACE_STORAGE_KEY, id);
    return true;
  } catch {
    try {
      // Write failed but the desired selection is already durable — treat as success.
      return window.localStorage.getItem(SPACE_STORAGE_KEY) === id;
    } catch {
      return false;
    }
  }
}

export function clearSpaceSelection(): void {
  try {
    window.localStorage.removeItem(SPACE_STORAGE_KEY);
  } catch {
    // Ignore storage failures on sign-out / reset paths.
  }
}

/** Adds `x-tangow-space-id` when a space is selected. */
export function withSpaceHeaders(
  init?: HeadersInit,
  spaceId: string | null = selectedSpaceId(),
): Headers {
  const headers = new Headers(init);
  if (spaceId) headers.set("x-tangow-space-id", spaceId);
  else headers.delete("x-tangow-space-id");
  return headers;
}

const link = new RPCLink<RpcClientContext>({
  url: () =>
    typeof window === "undefined" ? "http://127.0.0.1:5173/rpc" : `${window.location.origin}/rpc`,
  fetch: async (input, init, options) => {
    const request = new Request(input, init);
    const spaceId =
      options.context.spaceId === undefined ? selectedSpaceId() : options.context.spaceId;
    const headers = withSpaceHeaders(request.headers, spaceId);
    headers.set(WIDGET_LINES_HEADER, "1");
    return fetch(request, {
      headers,
      credentials: "include",
    });
  },
});

export const rpc: ContractRouterClient<AppContract, RpcClientContext> = createORPCClient(link);

export const harnessAuth = (input: Parameters<typeof rpc.models.harnessAuth>[0]) =>
  rpc.models.harnessAuth(input);
