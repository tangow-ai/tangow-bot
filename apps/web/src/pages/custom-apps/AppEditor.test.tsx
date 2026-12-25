// @vitest-environment jsdom
import type { McpServer } from "@tangow/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AppEditor } from "./AppEditor";

const update = vi.hoisted(() => vi.fn());
vi.mock("../../lib/rpc", () => ({ rpc: { mcp: { servers: { update } } } }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: String.raw }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

it.each([
  ["streamable_http", "headers"],
  ["stdio", "env"],
] as const)(
  "omits unchanged %s credentials when saving a blank token",
  async (transport, field) => {
    const server: McpServer = {
      id: "server",
      spaceId: "space",
      slug: "app",
      name: "App",
      description: "",
      enabled: true,
      revision: 1,
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
      hasSecret: true,
      oauthStatus: "none",
      transport,
      args: [],
      endpoint: transport === "stdio" ? null : "https://mcp.example.test",
      command: transport === "stdio" ? "mcp" : null,
      headerKeys: transport === "stdio" ? [] : ["X-Api-Key"],
      envKeys: transport === "stdio" ? ["API_KEY"] : [],
    };
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      update.mockClear();
      await act(() =>
        root.render(
          <AppEditor
            server={server}
            stdioEnabled
            botIds={[]}
            onCancel={vi.fn()}
            onSaved={vi.fn()}
          />,
        ),
      );
      await act(() => container.querySelector("form")!.requestSubmit());
      expect(update.mock.calls[0]![0].config).not.toHaveProperty(field);
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);
