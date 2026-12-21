import * as SecureStore from "expo-secure-store";

const COLLAPSED_SECTIONS_KEY = "tangow.collapsed_sections";

/** The Home sections this device folded, by section key. */
export async function loadCollapsedSections(): Promise<Set<string>> {
  try {
    const stored = await SecureStore.getItemAsync(COLLAPSED_SECTIONS_KEY);
    const keys: unknown = stored ? JSON.parse(stored) : [];
    return new Set(
      Array.isArray(keys) ? keys.filter((key): key is string => typeof key === "string") : [],
    );
  } catch {
    return new Set();
  }
}

export async function saveCollapsedSections(keys: ReadonlySet<string>) {
  await SecureStore.setItemAsync(COLLAPSED_SECTIONS_KEY, JSON.stringify([...keys]));
}
