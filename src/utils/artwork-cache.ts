import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image } from 'expo-image';

/**
 * Temp image files are what make "reload without internet" work, so they are
 * no longer deleted every time the app goes to the background. Instead one
 * check runs on launch / background: if the last wipe is older than the
 * window, clear the disk cache once and stamp the time.
 *
 * The requested window is 1 minute. That is short: coming back after a pause
 * longer than a minute will re-download artwork. Raise this to 7 days
 * (7 * 24 * 60 * 60 * 1000) if offline reloads matter more than storage.
 */
const CLEANUP_EVERY_MS = 60 * 1000;
const STORAGE_KEY = 'artwork.diskClearedAt';

/** Best-effort; cache maintenance must never block startup or playback. */
export async function maybeClearArtworkDiskCache(): Promise<void> {
  try {
    const stamp = await AsyncStorage.getItem(STORAGE_KEY);
    const last = stamp ? Number(stamp) : 0;
    if (Number.isFinite(last) && Date.now() - last < CLEANUP_EVERY_MS) return;
    await Image.clearDiskCache();
    await AsyncStorage.setItem(STORAGE_KEY, String(Date.now()));
  } catch {
    // ignore
  }
}
