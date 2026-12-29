import AsyncStorage from '@react-native-async-storage/async-storage';

import { clearApiKeys } from '@/state/api-keys';
import { downloadsDir } from '@/state/download-index';
import { resetMemorySnapshot } from '@/state/memory';
import { clearEmbeddingCache } from '@/intelligence/embeddings/embedding-cache';
import { clearIndexedDocuments } from '@/intelligence/rag/document-store';
import { resetChatSessionsSnapshot } from '@/state/chat-sessions';
import { resetPreferencesSnapshots } from '@/state/preferences';

const PREFIX = '@music';

/**
 * Reset callbacks registered by the mounted providers.
 *
 * The providers live in the root layout, so they outlive the `router.replace`
 * that follows a reset. Wiping storage alone is not enough: each provider still
 * holds the old data in memory, its `loaded` gate is already passed, so the
 * next edit would serialize that stale state straight back to storage and
 * resurrect everything the user just wiped. Clearing memory here keeps storage
 * and the UI in agreement.
 */
const resetters = new Set<() => void>();

/** Registers an in-memory reset. Returns the unsubscribe for the cleanup. */
export function registerReset(reset: () => void): () => void {
  resetters.add(reset);
  return () => {
    resetters.delete(reset);
  };
}

/**
 * Wipes every key this app stores (preferences, search history, play
 * history, favorites, playlists, download index) so the app behaves like a
 * fresh install: the welcome screen routes back through setup instead of
 * straight to home.
 *
 * In-memory provider state is cleared first so nothing re-persists the data
 * being deleted. Downloaded audio files are removed too, otherwise they would
 * orphan on disk once their index rows are gone.
 */
export async function resetAppData(): Promise<void> {
  for (const reset of resetters) {
    try {
      reset();
    } catch {
      // one provider failing to clear must not stop the rest
    }
  }
  resetPreferencesSnapshots();
  resetMemorySnapshot();
  resetChatSessionsSnapshot();
  try {
    await Promise.all([clearEmbeddingCache(), clearIndexedDocuments()]);
  } catch {
    // The prefixed AsyncStorage wipe below remains the final cleanup attempt.
  }
  try {
    await clearApiKeys();
  } catch {
    // SecureStore cleanup is best-effort — the navigation still happens
  }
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
