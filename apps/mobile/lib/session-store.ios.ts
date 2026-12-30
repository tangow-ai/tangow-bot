import { ExtensionStorage } from "@bacons/apple-targets";
import * as store from "expo-secure-store";
import { defaultApiBase } from "./endpoint";
import { ACCESS_KEY, ENDPOINT_KEY, SESSION_KEY, SPACE_KEY } from "./session-keys";

const shared = {
  keychainService: "tangow.shared",
  keychainAccessible: store.AFTER_FIRST_UNLOCK,
};
const keys = [SESSION_KEY, SPACE_KEY, ACCESS_KEY, ENDPOINT_KEY];

// SecureStore updates only the value of an existing item. Create fresh items in
// a separate service. Both extensions switch to it only once the address exists.
// Even the default address is explicit, so a build change can't move a bearer.
async function migrate() {
  if (!(await store.getItemAsync(ENDPOINT_KEY, shared))) {
    const originals = { keychainAccessible: store.AFTER_FIRST_UNLOCK };
    try {
      // A build without its server would make localhost explicit for every later build.
      if (!process.env.EXPO_PUBLIC_API_URL && !(await store.getItemAsync(ENDPOINT_KEY))) {
        return originals;
      }
      for (const key of keys) {
        const value = await store.getItemAsync(key);
        // Overwrite a partial copy from a previous launch, including absent items.
        await store.setItemAsync(
          key,
          value || (key === ENDPOINT_KEY ? defaultApiBase() : ""),
          shared,
        );
      }
    } catch {
      // The originals are still authoritative. Retry on the next launch.
      return originals;
    }
    for (const key of keys) await store.deleteItemAsync(key).catch(() => undefined);
    reloadHomeWidget();
  }
  return shared;
}

let migration: ReturnType<typeof migrate> | undefined;
function options(key: string) {
  if (!keys.includes(key)) return undefined;
  migration ??= migrate();
  return migration;
}

// Startup can continue when the keychain is unavailable. In that case the
// in-memory endpoint is only a fallback and must never receive a stored bearer.
let endpointReadable = false;
export async function getItemAsync(key: string) {
  if (key === ENDPOINT_KEY) endpointReadable = false;
  if (key === SESSION_KEY && !endpointReadable) throw new Error("Server unavailable");
  const value = await store.getItemAsync(key, await options(key));
  if (key === ENDPOINT_KEY) endpointReadable = true;
  return value;
}

export async function setItemAsync(key: string, value: string) {
  if (key === SESSION_KEY && value && !endpointReadable) throw new Error("Server unavailable");
  await store.setItemAsync(key, value, await options(key));
  if (key === ENDPOINT_KEY) endpointReadable = true;
}

export async function deleteItemAsync(key: string) {
  if (key === ENDPOINT_KEY) return setItemAsync(key, defaultApiBase());
  const config = await options(key);
  await store.deleteItemAsync(key, config);
  // Expo does not report SecItemDelete failures. Never change servers with
  // the old token still in the keychain.
  if (key === SESSION_KEY && (await store.getItemAsync(key, config))) {
    throw new Error("Session is still stored");
  }
}

export const HAS_HOME_WIDGET = true;

export function reloadHomeWidget() {
  ExtensionStorage.reloadWidget("TangowHome");
}
