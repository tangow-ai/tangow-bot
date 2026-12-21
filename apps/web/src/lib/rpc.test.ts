import { afterEach, describe, expect, it, vi } from "vitest";
import { clearSpaceSelection, rpc, selectedSpaceId, selectSpace, setWindowSpace } from "./rpc.js";

afterEach(() => {
  setWindowSpace(null);
  vi.unstubAllGlobals();
});

describe("space selection storage", () => {
  it("reports localStorage write failures without throwing", () => {
    const localStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota exceeded");
      },
      removeItem: () => {
        throw new Error("quota exceeded");
      },
    };
    vi.stubGlobal("window", { localStorage });
    vi.stubGlobal("localStorage", localStorage);

    expect(selectSpace("space-support")).toBe(false);
    expect(() => clearSpaceSelection()).not.toThrow();
    expect(selectedSpaceId()).toBeNull();
  });

  it("treats an already-persisted selection as success when writes fail", () => {
    const localStorage = {
      getItem: (key: string) => (key === "tangow:space-id" ? "space-support" : null),
      setItem: () => {
        throw new Error("quota exceeded");
      },
      removeItem: vi.fn(),
    };
    vi.stubGlobal("window", { localStorage });
    vi.stubGlobal("localStorage", localStorage);

    expect(selectSpace("space-support")).toBe(true);
    expect(selectSpace("space-other")).toBe(false);
  });

  it("reports when a space selection was persisted", () => {
    const setItem = vi.fn();
    const localStorage = { getItem: () => null, setItem, removeItem: vi.fn() };
    vi.stubGlobal("window", { localStorage });
    vi.stubGlobal("localStorage", localStorage);

    expect(selectSpace("space-support")).toBe(true);
    expect(setItem).toHaveBeenCalledWith("tangow:space-id", "space-support");
  });
});

describe("window space", () => {
  async function spaceOfNextCall() {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response());
    vi.stubGlobal("fetch", fetch);
    await rpc.me().catch(() => undefined);
    return new Headers(fetch.mock.calls[0]?.[1]?.headers).get("x-tangow-space-id");
  }

  it("scopes calls to the window's space without touching the stored selection", async () => {
    const setItem = vi.fn();
    const localStorage = { getItem: () => "space-app", setItem, removeItem: vi.fn() };
    vi.stubGlobal("window", { localStorage, location: { origin: "http://localhost" } });

    expect(await spaceOfNextCall()).toBe("space-app");

    setWindowSpace("space-primary");
    expect(await spaceOfNextCall()).toBe("space-primary");
    expect(setItem).not.toHaveBeenCalled();
  });
});
