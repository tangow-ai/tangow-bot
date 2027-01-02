type MachineLeaves = "lock-screen" | "suspend" | "user-did-resign-active";

export interface PowerEvents {
  on(event: MachineLeaves, listener: () => void): unknown;
}

/** Pauses the voice: the page is told its window is hidden. */
export function tellPageWhenMachineLeaves(
  power: PowerEvents,
  currentWindow: () => { webContents: { send(channel: string): void } } | null,
) {
  const tell = () => currentWindow()?.webContents.send("desktop.window.hidden");
  for (const event of ["lock-screen", "suspend", "user-did-resign-active"] as const)
    power.on(event, tell);
}
