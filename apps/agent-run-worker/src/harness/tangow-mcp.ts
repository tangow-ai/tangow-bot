import type { McpTransportFactory } from "@earendil-works/pi-coding-agent";
import type { GuestTool } from "@tangow/adapter-kit";
import { tangowMcpServer } from "@tangow/adapters/tangow-mcp";
import type { HarnessHost } from "../harness.js";

type Transport = ReturnType<McpTransportFactory>;

/** The Tangow MCP server for Pi's MCP client, whose `tool_search` loads the deferred tools. */
export function tangowMcpTransport(
  tools: readonly GuestTool[],
  host: HarnessHost,
  screensDir: string,
  nativeCallId?: () => string | undefined,
): Transport {
  return tangowMcpServer(tools, host, screensDir, { nativeToolSearch: true, nativeCallId });
}
