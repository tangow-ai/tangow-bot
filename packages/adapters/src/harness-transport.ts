import type {
  AdapterContext,
  AgentRuntime,
  ConnectorTool,
  JobPublisher,
} from "@tangow/adapter-kit";
import { AgentRuntimeBusyError } from "@tangow/adapter-kit";
import type { ComputerMode } from "@tangow/contracts";
import { deriveRunNeeds } from "@tangow/core";
import { computerExecTool } from "./builtin-tools.js";
import { scheduleComputerSleep } from "./computer-idle.js";
import { FILE_TOOL_NAMES } from "./file-tools.js";
import { IMAGE_RETURNING_COMPUTER_TOOLS } from "./model-vision.js";
import type { RunWorkers } from "./runtime-worker/runtime.js";

export type HarnessTransport =
  | { kind: "in-process"; runtime: AgentRuntime }
  | { kind: "controller"; runtime: AgentRuntime }
  | { kind: "worker"; runtime: AgentRuntime; workers?: RunWorkers };

/** The computer's shell. In a worker run the guest's bash replaces it. */
const COMPUTER_SHELL_TOOL = "shell";

export const PAGE_BROWSER_TOOL_NAMES = new Set([
  "browser_navigate",
  "browser_snapshot",
  "browser_act",
  "sign_in",
  "fill_card",
  "browser_run",
]);

export function computerTool(name: string): boolean {
  return (
    FILE_TOOL_NAMES.has(name) || name === COMPUTER_SHELL_TOOL || REMOTE_COMPUTER_TOOLS.has(name)
  );
}

/** Tools that reach the computer even in a worker run. */
export const REMOTE_COMPUTER_TOOLS = new Set([
  ...IMAGE_RETURNING_COMPUTER_TOOLS,
  ...PAGE_BROWSER_TOOL_NAMES,
  "attach_file",
  "show_widget",
  "request_takeover",
  computerExecTool.name,
]);

/** The runtime a product run uses and the tools it exposes, or why it cannot start. */
type RunRoute = { runtime: AgentRuntime; tools: ConnectorTool[]; refusal?: string };

/** A tool the runtime runs locally replaces the computer-backed tool of the same name. */
function withLocalTools(tools: ConnectorTool[], local: readonly ConnectorTool[]): ConnectorTool[] {
  const names = new Set(local.map((tool) => tool.name));
  return [...tools.filter((tool) => !names.has(tool.name)), ...local];
}

/** The migrate service or the idle job moves the home onto volumes; the run fails until then. */
const HOME_MOVE_PENDING_MESSAGE =
  "This computer's home move is pending, so file work can't run yet";

/**
 * One worker start per attempt. A worker run keeps the computer for its explicit computer tools
 * only: file work and commands run in the guest. The scripted test runtime, and any runtime
 * composed without workers, runs in process.
 */
export async function routeRun(
  transport: HarnessTransport,
  jobs: JobPublisher,
  run: {
    attemptId: string;
    tools: ConnectorTool[];
    computerId: string | null;
    computerScope: ComputerMode | null;
  },
  context: AdapterContext,
): Promise<RunRoute> {
  if (transport.kind === "controller") return { runtime: transport.runtime, tools: run.tools };
  const inProcess = {
    runtime: transport.runtime,
    tools: withLocalTools(
      run.tools,
      run.computerScope ? (transport.runtime.describe().capabilities.localTools ?? []) : [],
    ),
  };
  if (transport.kind === "in-process" || !transport.workers) return inProcess;
  const needs = deriveRunNeeds({
    guestTools: run.tools.some(
      (tool) => FILE_TOOL_NAMES.has(tool.name) || tool.name === COMPUTER_SHELL_TOOL,
    ),
    computerTools: run.tools.some((tool) => REMOTE_COMPUTER_TOOLS.has(tool.name)),
    computerScope: run.computerScope,
  });
  let plan = await transport.workers.plan({ attemptId: run.attemptId, needs });
  // A bot attached after its computer moved has no volume until something creates it.
  if (plan.mode === "refused" && plan.refusal.code === "slot_volume_missing" && run.computerId) {
    await transport.workers.provisionHomeVolumes(run.computerId, context);
    plan = await transport.workers.plan({ attemptId: run.attemptId, needs });
  }
  if (plan.mode === "busy") throw new AgentRuntimeBusyError("Computer home is moving");
  if (plan.mode === "refused") {
    // Its sleep attempt also moves the home, as for a computer an upgrade caught mid-operation.
    if (plan.refusal.code === "home_move_pending" && run.computerId) {
      scheduleComputerSleep(jobs, run.computerId);
    }
    return {
      ...inProcess,
      refusal:
        plan.refusal.code === "home_move_pending"
          ? HOME_MOVE_PENDING_MESSAGE
          : `This bot has no ${plan.refusal.slot} volume on its computer yet, so the run cannot start`,
    };
  }
  const runtime = transport.workers.runtime(plan);
  return {
    runtime,
    tools: withLocalTools(
      run.tools
        .filter(
          (tool) =>
            !FILE_TOOL_NAMES.has(tool.name) &&
            ![
              "skill_read",
              "skill_search",
              "skill_create",
              "skill_update",
              "skill_delete",
            ].includes(tool.name),
        )
        .map((tool) => (tool.name === COMPUTER_SHELL_TOOL ? computerExecTool : tool)),
      needs.files.private ? (runtime.describe().capabilities.localTools ?? []) : [],
    ),
  };
}
