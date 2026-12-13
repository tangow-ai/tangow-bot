// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) => String.raw(parts, ...values);
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});
vi.mock("@tangow/ui-web", async () => {
  const { useEffect } = await import("react");
  const Container = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  // Base UI moves focus to `initialFocus` once the dialog opens.
  const DialogContent = ({
    children,
    initialFocus,
  }: {
    children?: ReactNode;
    initialFocus?: { current: HTMLElement | null };
  }) => {
    useEffect(() => initialFocus?.current?.focus(), [initialFocus]);
    return <div>{children}</div>;
  };
  return {
    cn: (...classes: unknown[]) => classes.filter(Boolean).join(" "),
    Dialog: Container,
    DialogContent,
    DialogHeader: Container,
    DialogTitle: Container,
  };
});

import { ChangeBotSectionIconDialog } from "./dialogs";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const container = document.createElement("div");
document.body.append(container);
const root = createRoot(container);

afterEach(() => act(() => root.render(null)));

function radios() {
  return [...container.querySelectorAll<HTMLElement>('[role="radio"]')];
}

async function open(onConfirm: (icon: string) => Promise<void>, icon = "book", onCancel = vi.fn()) {
  await act(async () =>
    root.render(
      <ChangeBotSectionIconDialog section={{ icon }} onCancel={onCancel} onConfirm={onConfirm} />,
    ),
  );
}

it("offers the eight objects by name, the current one checked and focused", async () => {
  await open(async () => {});

  expect(container.querySelector('[role="radiogroup"]')?.getAttribute("aria-label")).toBe("Icon");
  expect(radios().map((radio) => radio.getAttribute("aria-label"))).toEqual([
    "Briefcase",
    "House",
    "Beanies",
    "Safe",
    "Suitcase",
    "Book",
    "Light bulb",
    "Clay",
  ]);
  expect(
    radios().flatMap((radio, index) =>
      radio.getAttribute("aria-checked") === "true" ? [index] : [],
    ),
  ).toEqual([5]);
  expect(document.activeElement).toBe(radios()[5]);
});

it("moves focus with the arrows without choosing", async () => {
  const onConfirm = vi.fn(async () => {});
  await open(onConfirm);
  expect(document.activeElement).toBe(radios()[5]);

  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    );
  });

  expect(document.activeElement).toBe(radios()[6]);
  expect(onConfirm).not.toHaveBeenCalled();
});

it("sends the chosen object and ignores a second pick while it is sending", async () => {
  let finish = () => {};
  const onConfirm = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  await open(onConfirm);

  await act(async () => radios()[1]?.click());
  await act(async () => radios()[2]?.click());

  expect(onConfirm.mock.calls).toEqual([["house"]]);
  expect(radios()[0]?.getAttribute("aria-disabled")).toBe("true");
  finish();
});

it("closes without saving when the current object is picked again", async () => {
  const onConfirm = vi.fn(async () => {});
  const onCancel = vi.fn();
  await open(onConfirm, "book", onCancel);

  await act(async () => radios()[5]?.click());

  expect(onConfirm).not.toHaveBeenCalled();
  expect(onCancel).toHaveBeenCalledOnce();
});

it("keeps the grid open with the error under it and the earlier object checked", async () => {
  await open(async () => {
    throw new Error("Could not reach the server");
  });

  await act(async () => radios()[1]?.click());

  expect(container.textContent).toContain("Could not reach the server");
  expect(radios()[5]?.getAttribute("aria-checked")).toBe("true");
  expect(radios()[1]?.getAttribute("aria-checked")).toBe("false");
  expect(radios()[0]?.getAttribute("aria-disabled")).toBe("false");
});
