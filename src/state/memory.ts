import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = '@music/memory-v1';
const MAX_NOTES = 20;
const MAX_NOTE_CHARS = 500;

export type MemoryNote = {
  id: string;
  text: string;
  createdAt: number;
};

let cache: MemoryNote[] = [];
let loaded = false;
let loadFailed = false;
let loadPromise: Promise<MemoryNote[]> | null = null;

function isMemoryNote(value: unknown): value is MemoryNote {
  if (!value || typeof value !== 'object') return false;
  const note = value as Partial<MemoryNote>;
  return (
    typeof note.id === 'string' &&
    typeof note.text === 'string' &&
    typeof note.createdAt === 'number'
  );
}

function cleanNotes(value: unknown): MemoryNote[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(isMemoryNote)
    .map((note) => ({
      ...note,
      text: note.text.trim().slice(0, MAX_NOTE_CHARS),
    }))
    .filter((note) => note.text.length > 0)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_NOTES);
}

async function persist(notes: MemoryNote[]): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(notes));
  } catch {
    // The in-memory cache still works for this session.
  }
}

/** Loads once, then serves the cache. Safe to call from chat before every turn. */
export async function loadMemory(): Promise<MemoryNote[]> {
  if (loaded) return cache;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(KEY);
      cache = cleanNotes(raw ? JSON.parse(raw) : []);
      loadFailed = false;
      loaded = true;
    } catch {
      // Distinguish a storage failure from "no notes": leave `loaded` false so
      // a retry re-reads, and flag it for callers that show empty states.
      cache = [];
      loadFailed = true;
    }
    loadPromise = null;
    return cache;
  })();
  return loadPromise;
}

/** True when the most recent `loadMemory` attempt failed to read storage. */
export function isMemoryLoadFailed(): boolean {
  return loadFailed;
}

/** Synchronous snapshot for callers that already hydrated the store. */
export function getMemorySnapshot(): MemoryNote[] {
  return cache;
}

export async function addMemory(text: string): Promise<MemoryNote | null> {
  const trimmed = text.trim().slice(0, MAX_NOTE_CHARS);
  if (!trimmed) return null;
  await loadMemory();
  const note: MemoryNote = {
    id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    text: trimmed,
    createdAt: Date.now(),
  };
  cache = [note, ...cache].slice(0, MAX_NOTES);
  await persist(cache);
  return note;
}

export async function removeMemory(id: string): Promise<void> {
  await loadMemory();
  cache = cache.filter((note) => note.id !== id);
  await persist(cache);
}

export async function clearMemory(): Promise<void> {
  cache = [];
  loaded = true;
  try {
    await AsyncStorage.removeItem(KEY);
  } catch {
    // Best effort — the cache is already empty.
  }
}

/** Called by the global reset after AsyncStorage has been wiped. */
export function resetMemorySnapshot(): void {
  cache = [];
  loaded = false;
  loadFailed = false;
  loadPromise = null;
}
