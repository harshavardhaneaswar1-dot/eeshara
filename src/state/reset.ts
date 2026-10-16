import AsyncStorage from '@react-native-async-storage/async-storage';

import { downloadsDir } from '@/state/download-index';
import { resetPreferencesSnapshots } from '@/state/preferences';

const PREFIX = '@music/';

/**
 * Wipes every key this app stores (preferences, search history, play
 * history, download index) so the app behaves like a fresh install: the
 * welcome screen routes back through setup instead of straight to home.
 * Downloaded audio files are deleted too, otherwise they would orphan on
 * disk once their index rows are gone.
 */
export async function resetAppData(): Promise<void> {
  resetPreferencesSnapshots();
  try {
    const keys = await AsyncStorage.getAllKeys();
    const ours = keys.filter((key) => key.startsWith(PREFIX));
    if (ours.length > 0) {
      await AsyncStorage.multiRemove(ours);
    }
  } catch {
    // reset is best-effort — caller still navigates away
  }
  try {
    const dir = downloadsDir();
    if (dir.exists) dir.delete();
  } catch {
    // file cleanup is best-effort
  }
}
