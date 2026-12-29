import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { DesktopShortcutState } from "@tangow/contracts";
import { readPrivateFile, writePrivateFile } from "./setup-store.js";

export const DEFAULT_SHORTCUT = "Alt+Space";
const SHORTCUT_FILE_NAME = "shortcut.json";

const MODIFIERS = ["Control", "Alt", "Shift", "Command"];
const KEY = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|20)|Space|Return|Tab|Up|Down|Left|Right)$/;

/**
 * A combination the settings row can record: modifiers in macOS order, then one key. It needs a
 * modifier besides Shift, so typing is never caught, and more than ⌘ alone, which every app
 * uses for its own commands (⌘C, ⌘V, ⌘W).
 */
export function isShortcut(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 40) return false;
  const parts = value.split("+");
  const key = parts.pop() ?? "";
  if (!KEY.test(key)) return false;
  let previous = -1;
  for (const part of parts) {
    const index = MODIFIERS.indexOf(part);
    if (index <= previous) return false;
    previous = index;
  }
  return parts.some((part) => part !== "Shift") && parts.join("+") !== "Command";
}

function shortcutFile(userDataDir: string) {
  return path.join(userDataDir, SHORTCUT_FILE_NAME);
}

/** The saved combination, null when turned off, the default when never set or unreadable. */
export async function readShortcut(userDataDir: string): Promise<string | null> {
  const raw = await readPrivateFile(shortcutFile(userDataDir), 1024);
  if (raw === null) return DEFAULT_SHORTCUT;
  try {
    const { accelerator } = JSON.parse(raw) as { accelerator?: unknown };
    if (accelerator === null) return null;
    if (isShortcut(accelerator)) return accelerator;
  } catch {
    // An unreadable file falls back to the default.
  }
  return DEFAULT_SHORTCUT;
}

export async function writeShortcut(userDataDir: string, accelerator: string | null) {
  await mkdir(userDataDir, { recursive: true });
  await writePrivateFile(shortcutFile(userDataDir), JSON.stringify({ accelerator }));
}

/** The slice of Electron's `globalShortcut` this uses. */
export interface ShortcutRegistry {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

/**
 * One global shortcut. A combination another app holds is never taken from it: at launch the
 * saved one stays chosen but inactive, and a new one is refused while the old one keeps working.
 */
export class DesktopShortcut {
  #accelerator: string | null = null;
  #active = false;

  constructor(
    private readonly registry: ShortcutRegistry,
    private readonly onPress: () => void,
    private readonly save: (accelerator: string | null) => Promise<void>,
  ) {}

  start(accelerator: string | null) {
    this.#accelerator = accelerator;
    this.#active = accelerator !== null && this.#register(accelerator);
  }

  state(): DesktopShortcutState {
    return { accelerator: this.#accelerator, active: this.#active };
  }

  async set(next: string | null): Promise<DesktopShortcutState & { taken?: boolean }> {
    const previous = this.#active ? this.#accelerator : null;
    if (next === this.#accelerator && next === previous) return this.state();
    // Registering the new one first is how a combination held elsewhere shows up.
    if (next !== null && next !== previous && !this.#register(next)) {
      return { ...this.state(), taken: true };
    }
    try {
      await this.save(next);
    } catch (error) {
      if (next !== null && next !== previous) this.registry.unregister(next);
      throw error;
    }
    if (previous !== null && previous !== next) this.registry.unregister(previous);
    this.#accelerator = next;
    this.#active = next !== null;
    return this.state();
  }

  stop() {
    if (this.#active && this.#accelerator !== null) this.registry.unregister(this.#accelerator);
    this.#active = false;
  }

  #register(accelerator: string) {
    try {
      return this.registry.register(accelerator, this.onPress);
    } catch {
      return false;
    }
  }
}
