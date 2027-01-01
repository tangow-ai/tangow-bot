// @vitest-environment jsdom
import type { YourTurnItem } from "@tangow/core";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const threads = vi.hoisted(() => ({ send: vi.fn(), dismissQuestion: vi.fn() }));
vi.mock("../../lib/rpc", () => ({ rpc: { threads } }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      String.raw({ raw: strings }, ...values),
    i18n: { locale: "en" },
  }),
  Trans: ({ children }: { children?: unknown }) => children,
}));
vi.mock("@lingui/core/macro", () => ({
  t: (strings: TemplateStringsArray, ...values: unknown[]) =>
    String.raw({ raw: strings }, ...values),
}));

import { YourTurnFeed } from "./your-turn";

const question: YourTurnItem = {
  botId: "lou",
  botName: "Lou",
  avatarCharacter: null,
  groupId: "expo",
  groupName: "expo",
  runId: "run",
  entryId: "question",
  createdAt: "2027-01-01T09:00:00.000Z",
  spaceId: "away",
  spaceName: "Away",
  request: { question: "When do you want to visit?", options: ["Tuesday at 10", "Thursday at 2"] },
};
const inItsSpace = { context: { spaceId: "away" } };

let root: Root;
let refresh: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  threads.send.mockReset();
  threads.dismissQuestion.mockReset();
  refresh = vi.fn<() => void>();
  root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() =>
    root.render(
      <YourTurnFeed
        items={[question]}
        showSpace={false}
        openEntryId={null}
        onOpen={() => {}}
        onAnswered={refresh}
        onReconnect={() => {}}
      />,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
});

const field = () => document.querySelector("input")!;
const button = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find(
    (element) => (element.getAttribute("aria-label") ?? element.textContent) === name,
  )!;
const click = (name: string) => act(async () => button(name).click());
const type = (text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });

it("fills the field with a suggestion, sends it as edited, and folds after the receipt", async () => {
  await click("Thursday at 2");
  expect(field().value).toBe("Thursday at 2");
  expect(threads.send).not.toHaveBeenCalled();

  type("Thursday at 2, with Ana");
  let sent!: () => void;
  threads.send.mockReturnValueOnce(new Promise<void>((resolve) => (sent = resolve)));
  await click("Send");
  await act(async () => field().form!.requestSubmit());
  expect(threads.send.mock.calls).toEqual([
    [{ groupId: "expo", replyRequestId: "question", text: "Thursday at 2, with Ana" }, inItsSpace],
  ]);

  await act(async () => sent());
  expect(document.querySelector("input")).toBeNull();
  expect(document.body.textContent).toContain("Thursday at 2, with Ana");
  expect(refresh).toHaveBeenCalledOnce();
  act(() => void vi.runAllTimers());
  expect(document.body.textContent).toContain("Nothing on your plate.");
});

it("keeps the draft when a reply fails, and retries what the field then says", async () => {
  type("Tuesday");
  threads.send.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({});
  await click("Send");
  expect(document.querySelector("[role=alert]")?.textContent).toBe(
    "Argh, your message didn't send",
  );
  expect(field().value).toBe("Tuesday");
  type("Tuesday morning");
  await click("Retry");
  expect(threads.send.mock.lastCall?.[0]).toMatchObject({ text: "Tuesday morning" });
  expect(document.querySelector("input")).toBeNull();
});

it("removes a question from its menu without sending anything, and leaves the field its own", async () => {
  const rightClick = (target: Element) =>
    act(async () => {
      target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
  await rightClick(field());
  expect(button("Remove")).toBeUndefined();

  await rightClick(document.querySelector("[data-testid=your-turn-reply]")!);
  threads.dismissQuestion.mockResolvedValueOnce({ ok: true });
  await click("Remove");
  expect(threads.dismissQuestion.mock.calls).toEqual([
    [{ groupId: "expo", entryId: "question" }, inItsSpace],
  ]);
  act(() => void vi.runAllTimers());
  expect(document.body.textContent).toContain("Nothing on your plate.");
  expect(threads.send).not.toHaveBeenCalled();
});
