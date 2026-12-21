import * as SecureStore from "expo-secure-store";

/** Which space the Library shows, kept on the device: a space id, or "all". */
export const LIBRARY_FILTER_KEY = "tangow.library-filter";

export async function loadLibraryFilter(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(LIBRARY_FILTER_KEY);
  } catch {
    return null;
  }
}

export async function saveLibraryFilter(filter: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(LIBRARY_FILTER_KEY, filter);
  } catch {
    // SecureStore unavailable in some test / web hosts: the choice lasts until the app closes.
  }
}
