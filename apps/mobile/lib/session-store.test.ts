import { readFileSync } from "node:fs";
import * as store from "expo-secure-store";
import { beforeEach, expect, it, vi } from "vitest";
import { ACCESS_KEY, ENDPOINT_KEY, SESSION_KEY, SPACE_KEY } from "./session-keys";

vi.mock("@bacons/apple-targets", () => ({ ExtensionStorage: { reloadWidget: vi.fn() } }));
vi.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK: 1,
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));

const original = new Map([
  [SESSION_KEY, "session"],
  [SPACE_KEY, "space"],
  [ACCESS_KEY, "access"],
  [ENDPOINT_KEY, "https://custom.example"],
]);
const legacy = new Map<string, string>();
const shared = new Map<string, string>();
let fail: string | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  vi.unstubAllEnvs();
  shared.clear();
  legacy.clear();
  for (const [key, value] of original) legacy.set(key, value);
  fail = undefined;
  vi.mocked(store.getItemAsync).mockImplementation(
    async (key, options) => (options?.keychainService ? shared : legacy).get(key) ?? null,
  );
  vi.mocked(store.setItemAsync).mockImplementation(async (key, value, options) => {
    if (options?.keychainService && key === fail) throw new Error("Interrupted");
    (options?.keychainService ? shared : legacy).set(key, value);
  });
  vi.mocked(store.deleteItemAsync).mockImplementation(async (key, options) => {
    (options?.keychainService ? shared : legacy).delete(key);
  });
});

it.each([...original.keys()])(
  "keeps the original server and session if writing %s fails, then retries",
  async (key) => {
    fail = key;
    const first = await import("./session-store.ios");
    expect(await first.getItemAsync(ENDPOINT_KEY)).toBe(original.get(ENDPOINT_KEY));
    expect(await first.getItemAsync(SESSION_KEY)).toBe("session");
    expect(shared.has(ENDPOINT_KEY)).toBe(false);
    expect(legacy).toEqual(original);
    await first.deleteItemAsync(SESSION_KEY);
    fail = undefined;
    vi.resetModules();
    const next = await import("./session-store.ios");
    await next.getItemAsync(ENDPOINT_KEY);
    expect(await next.getItemAsync(SESSION_KEY)).toBeFalsy();
    expect(shared.get(ENDPOINT_KEY)).toBe(original.get(ENDPOINT_KEY));
  },
);

it("leaves the session alone in a build without a server, then follows the next build's", async () => {
  legacy.delete(ENDPOINT_KEY);
  vi.stubEnv("EXPO_PUBLIC_API_URL", "");
  const first = await import("./session-store.ios");
  await first.getItemAsync(ENDPOINT_KEY);
  expect(await first.getItemAsync(SESSION_KEY)).toBe("session");
  expect(shared.size).toBe(0);
  vi.stubEnv("EXPO_PUBLIC_API_URL", "https://build.example");
  vi.resetModules();
  const next = await import("./session-store.ios");
  expect(await next.getItemAsync(ENDPOINT_KEY)).toBe("https://build.example");
  expect(await next.getItemAsync(SESSION_KEY)).toBe("session");
});

it("moves the set once and keeps later writes readable by the extensions after first unlock", async () => {
  const swift = readFileSync(
    new URL("../targets/_shared/ExtensionSession.swift", import.meta.url),
    "utf8",
  );
  const first = await import("./session-store.ios");
  await first.getItemAsync(ENDPOINT_KEY);
  expect(legacy.size).toBe(0);
  expect(shared).toEqual(original);
  vi.resetModules();
  const next = await import("./session-store.ios");
  await next.getItemAsync(ENDPOINT_KEY);
  for (const [key, value] of original) await next.setItemAsync(key, value);
  expect(store.setItemAsync).toHaveBeenCalledTimes(2 * original.size);
  for (const [key, , options] of vi.mocked(store.setItemAsync).mock.calls) {
    expect(options?.keychainAccessible).toBe(store.AFTER_FIRST_UNLOCK);
    expect(swift).toContain(`"${options?.keychainService}"`);
    expect(swift).toContain(`"${key}"`);
  }
});

it("tells the server about the iPhone as soon as the person signs in", async () => {
  legacy.clear();
  vi.doMock("./session-store", () => import("./session-store.ios"));
  vi.doMock("./live-notifications", () => ({ resumeLiveNotifications: vi.fn() }));
  const fetched = vi.fn(async (url: string) =>
    Response.json(url.includes("/api/auth/") ? { token: "new" } : { json: {} }),
  );
  vi.stubGlobal("fetch", fetched);
  const { loadApiBase, signIn } = await import("./api");
  await loadApiBase();
  await signIn("ada@example.com", "correct horse");
  await vi.waitFor(() =>
    expect(fetched.mock.calls.map(([url]) => new URL(url).pathname)).toContain(
      "/rpc/homeWidget/get",
    ),
  );
  vi.doUnmock("./session-store");
  vi.doUnmock("./live-notifications");
  vi.unstubAllGlobals();
});
