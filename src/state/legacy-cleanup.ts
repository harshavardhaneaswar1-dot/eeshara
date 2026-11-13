import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * One-time removal of storage keys written by retired features. The persona
 * system was removed from the app, so its key is inert — but old installs
 * still carry it until this runs once on boot.
 */
const LEGACY_ASYNC_KEYS = ['@music:persona-v1'];

let cleaned: Promise<void> | null = null;

/** Removes retired keys; idempotent, runs at most once per launch. */
export function removeLegacyKeys(): Promise<void> {
  cleaned ??= Promise.all(
    LEGACY_ASYNC_KEYS.map((key) => AsyncStorage.removeItem(key).catch(() => undefined)),
  ).then(() => undefined);
  return cleaned;
}
