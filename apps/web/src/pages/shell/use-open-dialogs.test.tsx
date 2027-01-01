// @vitest-environment jsdom
import {
  ActionSheet,
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  Dialog,
  DialogCompanion,
  DialogContent,
  DialogTitle,
} from "@tangow/ui-web";
import type { ReactNode } from "react";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));

import { useOpenDialogs } from "./use-open-dialogs";
import type { LiveVoice } from "./use-voice";
import { DetachedVoicePill } from "./voice-pill";

const voice = {
  bot: { id: "A", name: "Ana", spaceId: "space", avatarCharacter: "fox", status: "idle" },
  detached: true,
  phase: "on",
  microphone: "open",
  levels: () => [],
  end: vi.fn(),
} as unknown as LiveVoice;
const onReturn = vi.fn();
const behind = vi.fn();
let refuses: boolean;
let closeAll: () => boolean;
let root: Root;

function Shell({ children }: { children: ReactNode }) {
  const dialogs = useOpenDialogs();
  closeAll = dialogs.closeAll;
  return (
    <DialogCompanion value={dialogs.companion}>
      <DetachedVoicePill
        voice={dialogs.top ? voice : null}
        onReturn={onReturn}
        onReconnect={vi.fn()}
        beside={null}
        dialog={dialogs.top}
        pillRef={dialogs.pillRef}
      />
      {children}
    </DialogCompanion>
  );
}

function Cover({ name, children }: { name: string; children?: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <Dialog open={open} onOpenChange={(next) => (refuses ? undefined : setOpen(next))}>
      <DialogContent data-testid={name}>
        <DialogTitle>{name}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}

const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const cover = (name: string) => find(`[data-testid="${name}"]`);
const pill = () => cover("voice-pill");
const render = (content: ReactNode) =>
  act(async () => root.render(<Shell>{content}</Shell>)) as Promise<void>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  refuses = false;
  onReturn.mockReset();
  behind.mockReset();
  document.addEventListener("keydown", behind);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.removeEventListener("keydown", behind);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it.each([
  ["a dialog", <Cover key="dialog" name="run" />],
  [
    "a confirmation",
    <AlertDialog key="alert" open>
      <AlertDialogContent>
        <AlertDialogTitle>Delete?</AlertDialogTitle>
      </AlertDialogContent>
    </AlertDialog>,
  ],
  [
    "a sheet",
    <ActionSheet key="sheet" open onOpenChange={() => undefined} title="Actions">
      <button type="button">Copy</button>
    </ActionSheet>,
  ],
])("lifts the pill above %s, in reach of the keyboard and assistive tech", async (_what, open) => {
  await render(null);
  expect(pill()).toBeNull();
  await render(open);
  expect(pill()!.closest('[aria-hidden="true"], [inert]')).toBeNull();
  const popup = find('[role="dialog"], [role="alertdialog"]')!;
  const stop = [...popup.querySelectorAll<HTMLElement>("button")].at(-1)!;
  act(() => stop.focus());
  expect(document.activeElement).toBe(pill()!.querySelector("button"));
  act(() => (pill()!.nextElementSibling as HTMLElement).focus());
  expect(document.activeElement).toBe(popup);
  await render(null);
  expect(pill()).toBeNull();
});

it("closes only the topmost dialog on Escape from the pill, unheard by the page behind", async () => {
  await render(
    <Cover name="settings">
      <Cover name="inner" />
    </Cover>,
  );
  act(() => pill()!.querySelector("button")!.focus());
  await act(async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  expect(cover("inner")).toBeNull();
  expect(cover("settings")).not.toBeNull();
  expect(behind).not.toHaveBeenCalled();
});

it("closes every dialog on the way back, unless one refuses", async () => {
  const both = (
    <Cover name="settings">
      <Cover name="inner" />
    </Cover>
  );
  await render(both);
  refuses = true;
  await act(async () => expect(closeAll()).toBe(false));
  expect(cover("inner")).not.toBeNull();
  refuses = false;
  await act(async () => expect(closeAll()).toBe(true));
  expect(cover("inner")).toBeNull();
  expect(cover("settings")).toBeNull();
});

it("gives focus back to the dialog when the voice ends from the pill", async () => {
  await render(<Cover name="run" />);
  const end = pill()!.querySelector<HTMLElement>('[aria-label="End voice"]')!;
  act(() => end.focus());
  await act(async () => end.click());
  expect(voice.end).toHaveBeenCalled();
  expect(document.activeElement).toBe(cover("run"));
});
