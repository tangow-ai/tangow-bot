/** The slice of Electron's `BrowserWindow` this rule reads. */
export interface HideableWindow {
  on(event: "hide", listener: () => void): unknown;
  on(event: "minimize", listener: () => void): unknown;
  isVisible(): boolean;
  webContents: { send(channel: string): void };
}

/** Tells the page its window was hidden or minimized. The message carries nothing else. */
export function tellPageWhenHidden(win: HideableWindow) {
  const tell = () => win.webContents.send("desktop.window.hidden");
  // macOS also emits `hide` when another app fully covers the window, which is still visible then.
  win.on("hide", () => {
    if (!win.isVisible()) tell();
  });
  win.on("minimize", tell);
}

type MachineLeaves = "lock-screen" | "suspend" | "user-did-resign-active";

export interface PowerEvents {
  on(event: MachineLeaves, listener: () => void): unknown;
}

export function tellPageWhenMachineLeaves(
  power: PowerEvents,
  currentWindow: () => Pick<HideableWindow, "webContents"> | null,
) {
  const tell = () => currentWindow()?.webContents.send("desktop.window.hidden");
  for (const event of ["lock-screen", "suspend", "user-did-resign-active"] as const)
    power.on(event, tell);
}
