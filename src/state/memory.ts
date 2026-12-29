import { removeCachedEmbedding, removeCachedEmbeddingsByPrefix } from '@/intelligence/embeddings/embedding-cache';
import AsyncStorage from '@react-native-async-storage/async-storage';

const MANUAL_KEY = '@music/memory-v1';
const AUTOMATIC_KEY = '@music/auto-memory-v1';
const AUTO_ENABLED_KEY = '@music/auto-memory-enabled-v1';
export const MAX_NOTE_CHARS = 500;
export const MAX_MANUAL_NOTES = 20;
export const MAX_AUTOMATIC_NOTES = 30;

export type MemoryNote = {
  id: string;
  text: string;
  createdAt: number;
  source?: 'manual' | 'automatic';
  sourceSessionId?: string;
};

let manualCache: MemoryNote[] = [];
let automaticCache: MemoryNote[] = [];
let cache: MemoryNote[] = [];
let loaded = false;
let loadFailed = false;
let loadPromise: Promise<MemoryNote[]> | null = null;
let memoryRevision = 0;

function isMemoryNote(value: unknown): value is MemoryNote {
  if (!value || typeof value !== 'object') return false;
  const note = value as Partial<MemoryNote>;
  return (
    typeof note.id === 'string' &&
    typeof note.text === 'string' &&
    typeof note.createdAt === 'number' &&
    (note.source === undefined || note.source === 'manual' || note.source === 'automatic') &&
    (note.sourceSessionId === undefined || typeof note.sourceSessionId === 'string')
  );
}

function cleanNotes(value: unknown, source: 'manual' | 'automatic'): MemoryNote[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(isMemoryNote)
    .map((note) => ({
      ...note,
      source,
      text: note.text.trim().slice(0, MAX_NOTE_CHARS),
    }))
    .filter((note) => note.text.length > 0)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, source === 'manual' ? MAX_MANUAL_NOTES : MAX_AUTOMATIC_NOTES);
}

function refreshCombinedCache(): void {
  cache = [...manualCache, ...automaticCache].sort((a, b) => b.createdAt - a.createdAt);
}

async function persistManual(): Promise<void> {
  await AsyncStorage.setItem(MANUAL_KEY, JSON.stringify(manualCache));
}

async function persistAutomatic(): Promise<void> {
  await AsyncStorage.setItem(AUTOMATIC_KEY, JSON.stringify(automaticCache));
}

const LOAD_FAILED_MESSAGE =
  'Saved memories could not be read, so this change was not saved to avoid overwriting them.';

/** Loads manual notes and opt-in automatic memories once per app session. */
export async function loadMemory(): Promise<MemoryNote[]> {
  if (loaded) return cache;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const entries = await AsyncStorage.multiGet([MANUAL_KEY, AUTOMATIC_KEY]);
      const manual = cleanNotes(
        entries[0]?.[1] ? JSON.parse(entries[0][1]!) : [],
        'manual',
      );
      const automatic = cleanNotes(
        entries[1]?.[1] ? JSON.parse(entries[1][1]!) : [],
        'automatic',
      );
      manualCache = manual;
      automaticCache = automatic;
      refreshCombinedCache();
      loadFailed = false;
      loaded = true;
    } catch {
      // Leave any loaded data untouched and do not mark loaded: mutations are
      // blocked while loadFailed is true so stored notes cannot be wiped.
      loadFailed = true;
    } finally {
      loadPromise = null;
    }
    return cache;
  })();
  return loadPromise;
}

export function isMemoryLoadFailed(): boolean {
  return loadFailed;
}

export function getMemorySnapshot(): MemoryNote[] {
  return cache;
}

export async function loadAutoMemoryEnabled(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(AUTO_ENABLED_KEY)) === '1';
  } catch {
    return false;
  }
}

export async function setAutoMemoryEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(AUTO_ENABLED_KEY, enabled ? '1' : '0');
  memoryRevision += 1;
}

export function getMemoryRevision(): number {
  return memoryRevision;
}

export async function addMemory(text: string): Promise<MemoryNote | null> {
  const trimmed = text.trim().slice(0, MAX_NOTE_CHARS);
  if (!trimmed) return null;
  await loadMemory();
  if (loadFailed) throw new Error(LOAD_FAILED_MESSAGE);
  const note: MemoryNote = {
    id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    text: trimmed,
    createdAt: Date.now(),
    source: 'manual',
  };
  manualCache = [note, ...manualCache].slice(0, MAX_MANUAL_NOTES);
  refreshCombinedCache();
  await persistManual();
  return note;
}

/** Adds durable AI-extracted facts without evicting user-authored notes. */
export async function addAutomaticMemories(
  candidates: string[],
  sourceSessionId: string,
  expectedRevision?: number,
): Promise<MemoryNote[]> {
  await loadMemory();
  if (loadFailed) return [];
  if (expectedRevision !== undefined && expectedRevision !== memoryRevision) return [];
  const added: MemoryNote[] = [];
  const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const existingKeys = new Set(
    [...manualCache, ...automaticCache].map((note) => normalize(note.text)),
  );
  const batchTime = Date.now();

  for (const candidate of candidates) {
    const text = candidate.trim().slice(0, MAX_NOTE_CHARS);
    if (!text) continue;
    const key = normalize(text);
    if (!key || existingKeys.has(key)) continue;
    existingKeys.add(key);
    added.push({
      id: `auto_${batchTime}_${Math.random().toString(36).slice(2, 8)}`,
      text,
      createdAt: batchTime,
      source: 'automatic',
      sourceSessionId,
    });
  }

  if (added.length > 0) {
    // Keep candidate order inside the batch: newest extraction first, in the
    // order the extractor returned it.
    automaticCache = [...added, ...automaticCache].slice(0, MAX_AUTOMATIC_NOTES);
    refreshCombinedCache();
    await persistAutomatic();
  }
  return added;
}

export async function removeMemory(id: string): Promise<void> {
  memoryRevision += 1;
  await loadMemory();
  if (loadFailed) throw new Error(LOAD_FAILED_MESSAGE);
  const nextManual = manualCache.filter((note) => note.id !== id);
  const nextAutomatic = automaticCache.filter((note) => note.id !== id);
  if (nextManual.length !== manualCache.length) {
    manualCache = nextManual;
    await persistManual();
  }
  if (nextAutomatic.length !== automaticCache.length) {
    automaticCache = nextAutomatic;
    await persistAutomatic();
  }
  await removeCachedEmbedding(`memory:${id}`).catch(() => undefined);
  refreshCombinedCache();
}

export async function clearMemory(): Promise<void> {
  memoryRevision += 1;
  manualCache = [];
  automaticCache = [];
  refreshCombinedCache();
  loaded = true;
  loadFailed = false;
  try {
    await AsyncStorage.multiRemove([MANUAL_KEY, AUTOMATIC_KEY]);
    await removeCachedEmbeddingsByPrefix('memory:');
  } catch {
    // The in-memory cache is already empty.
  }
}

export function resetMemorySnapshot(): void {
  memoryRevision += 1;
  manualCache = [];
  automaticCache = [];
  cache = [];
  loaded = false;
  loadFailed = false;
  loadPromise = null;
}
