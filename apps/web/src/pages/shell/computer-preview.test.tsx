// @vitest-environment jsdom
import type { Bot, ComputerStatus } from "@tangow/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// vitest doesn't run the lingui macro transform: same passthrough as the other web tests.
const identityTag = vi.hoisted(
  () =>
    (strings: TemplateStringsArray, ...values: unknown[]) =>
      String.raw({ raw: strings }, ...values),
);
vi.mock("@lingui/core/macro", () => ({ t: identityTag }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: identityTag }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
const readStatus = vi.hoisted(() => vi.fn());
vi.mock("../../lib/rpc", () => ({ rpc: { computer: { status: readStatus } } }));

import { ComputerPreview } from "./computer-preview";

let container: HTMLDivElement;
let root: Root;

/** The open preview after a thread read, which says `updateAvailable` only when it knows. */
async function show(botId: string, updateAvailable?: boolean) {
  await act(async () =>
    root.render(
      <ComputerPreview
        bot={{ id: botId, name: botId } as Bot}
        computer={{ botId, state: "stopped", updateAvailable } as ComputerStatus}
        computerOpen={false}
        booting={false}
        embeddedScreenUrl={null}
        computerScreenError={null}
        screenLink={{ onAdjudicate() {}, onReload() {}, onFailed() {} }}
        openComputer={async () => undefined}
      />,
    ),
  );
}

/** A status read that answers when told to. */
function pendingRead() {
  let answer!: (status: { updateAvailable: boolean }) => void;
  readStatus.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  return (updateAvailable: boolean) => act(async () => answer({ updateAvailable }));
}

const notice = () => container.querySelector("[role=status]")?.textContent ?? null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  readStatus.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("asks for updates after a thread read and drops the notice once the computer is updated", async () => {
  readStatus.mockResolvedValueOnce({ updateAvailable: true });
  await show("A");
  expect(notice()).toBe("Update available");

  const answer = pendingRead();
  await show("A");
  expect(notice()).toBe("Update available");
  await answer(false);
  expect(notice()).toBeNull();
});

it("shows no notice when the status cannot be read", async () => {
  readStatus.mockRejectedValueOnce(new Error("offline"));
  await show("A");
  expect(notice()).toBeNull();
});

it("does not ask when the computer already says it has nothing to update", async () => {
  await show("A", false);
  expect(notice()).toBeNull();
  expect(readStatus).not.toHaveBeenCalled();
});

it("never shows one bot's update on the next bot's computer", async () => {
  const answerLate = pendingRead();
  await show("A");
  readStatus.mockResolvedValueOnce({ updateAvailable: false });
  await show("B");
  await answerLate(true);
  expect(notice()).toBeNull();
});
