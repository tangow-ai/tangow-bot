// @vitest-environment jsdom

import type { BackgroundTask, Bot, ThreadSnapshot } from "@tangow/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function identityTag(strings: TemplateStringsArray, ...values: unknown[]): string {
  return strings.reduce((acc, part, index) => `${acc}${part}${values[index] ?? ""}`, "");
}
vi.mock("@lingui/core/macro", () => ({
  t: identityTag,
  plural: (count: number, forms: { one: string; other: string }) =>
    (count === 1 ? forms.one : forms.other).replace("#", String(count)),
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: identityTag, i18n: { locale: "en" } }),
  Trans: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("../../lib/rpc", () => ({ rpc: {} }));

import type { MessageItem } from "../../lib/thread-items";
import { MessageView } from "./message-view";
import { ThreadHeader } from "./thread-header";

const task = (runId: string, label: string | null): BackgroundTask => ({
  runId,
  label,
  createdAt: "2026-12-06T10:00:00.000Z",
  parentRunId: "run-1",
});

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function renderHeader(
  backgroundTasks: BackgroundTask[] | undefined,
  options: { shared?: boolean; inGroup?: boolean } = {},
) {
  const active = {
    id: "bot-1",
    name: "Chief",
    status: "idle",
    isOwner: !options.shared,
  } as unknown as Bot;
  await act(async () => {
    root.render(
      <MemoryRouter>
        <ThreadHeader
          botsSidebarCollapsed={false}
          setBotsSidebarCollapsedPref={() => undefined}
          inGroup={options.inGroup ?? false}
          active={active}
          activeGroup={undefined}
          activeSnapshot={{ threadId: "thread-1", backgroundTasks } as ThreadSnapshot}
          botsLoaded
          panel={null}
          setPanel={() => undefined}
          onOpenBotPage={() => undefined}
          refreshThread={async () => ({}) as ThreadSnapshot}
        />
      </MemoryRouter>,
    );
  });
  return container.querySelector<HTMLButtonElement>('[data-testid="bot-settings-trigger"]');
}

describe("the header's background task ring", () => {
  it("names the running tasks on the button and shows their count as a decorative ring", async () => {
    const one = await renderHeader([task("a", "Lisbon")]);
    expect(one?.getAttribute("aria-label")).toBe("Chief, 1 task running");
    const ring = one?.querySelector('[data-slot="background-task-ring"]');
    expect(ring?.textContent).toBe("1");
    expect(ring?.getAttribute("aria-hidden")).toBe("true");

    const many = await renderHeader([task("a", null), task("b", null)]);
    expect(many?.getAttribute("aria-label")).toBe("Chief, 2 tasks running");
  });

  it("is absent with no task, from an older server, and in a group", async () => {
    for (const tasks of [[], undefined]) {
      const button = await renderHeader(tasks);
      expect(button?.querySelector('[data-slot="background-task-ring"]')).toBeNull();
      expect(button?.hasAttribute("aria-label")).toBe(false);
    }
    const group = await renderHeader([task("a", "x")], { inGroup: true });
    expect(group?.querySelector('[data-slot="background-task-ring"]')).toBeNull();
  });

  it("still shows on a shared bot, whose button is disabled", async () => {
    const button = await renderHeader([task("a", "x")], { shared: true });
    expect(button?.disabled).toBe(true);
    expect(button?.querySelector('[data-slot="background-task-ring"]')).not.toBeNull();
  });

  it("fades in only when it arrives after the thread opened without it", async () => {
    const opened = await renderHeader([task("a", "x")]);
    expect(opened?.querySelector('[data-slot="background-task-ring"]')?.className).not.toContain(
      "animate-ring-in",
    );
    await renderHeader([]);
    const arrived = await renderHeader([task("a", "x")]);
    expect(arrived?.querySelector('[data-slot="background-task-ring"]')?.className).toContain(
      "animate-ring-in",
    );
  });
});

function botMessage(): MessageItem {
  return {
    kind: "message",
    id: "m1" as MessageItem["id"],
    ts: "2026-12-06T09:00:00.000Z",
    role: "bot",
    botId: "bot-1",
    runId: "run-1",
    blocks: [{ kind: "text", text: "On it." }],
  };
}

async function renderMessage(tasks: BackgroundTask[], onOpen?: () => void) {
  await act(async () => {
    root.render(
      <MessageView
        artifactTarget={{ botId: "bot-1" }}
        chrome="row"
        message={botMessage()}
        inGroup={false}
        showAuthor={false}
        showAvatar={false}
        onOpenBot={() => undefined}
        peerBot={() => undefined}
        onRefresh={async () => undefined}
        onBotChanged={async () => undefined}
        onAddRoutine={() => undefined}
        backgroundTasks={tasks}
        onOpenBackgroundTask={onOpen}
      />,
    );
  });
  return [...container.querySelectorAll<HTMLElement>('[data-slot="message-row-meta"]')];
}

describe("a background task line under the message that started it", () => {
  it("names each task with its state, in order, and opens Activity on click", async () => {
    let opened = 0;
    const lines = await renderMessage([task("a", "Lisbon hotels"), task("b", null)], () => {
      opened += 1;
    });

    expect(lines.map((line) => line.textContent)).toEqual([
      "Lisbon hotels · Running",
      "Message · Running",
    ]);
    expect(lines.every((line) => line.querySelector("svg.animate-spin"))).toBe(true);
    act(() => lines[0]?.click());
    expect(opened).toBe(1);
  });

  it("is not clickable without a bot page, and shows a label as plain text", async () => {
    const lines = await renderMessage([task("a", "<b>**x**</b>")]);

    expect(lines[0]?.getAttribute("role")).toBeNull();
    expect(lines[0]?.textContent).toBe("<b>**x**</b> · Running");
    expect(lines[0]?.querySelector("b")).toBeNull();
  });
});
