import AsyncStorage from '@react-native-async-storage/async-storage';
import { GEMINI_EMBEDDING_MODEL } from './gemini-embeddings';

const STORAGE_KEY = '@music:ai-embedding-cache-v2';
const MAX_ENTRIES = 600;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const PERSIST_DEBOUNCE_MS = 500;
const TEXT_PREFIX_LENGTH = 64;
const MAX_VECTOR_LENGTH = 4_096;

type CachedVector = {
  key: string;
  textHash: string;
  textPrefix: string;
  model: string;
  vector: number[];
  updatedAt: number;
};

let cache: CachedVector[] | null = null;
let loading: Promise<CachedVector[]> | null = null;
let cacheRevision = 0;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

/** Wider than FNV-1a 32-bit; combined with a stored text prefix on lookup. */
function hashText(text: string): string {
  let fnv = 0x811c9dc5;
  let djb2 = 5381;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    fnv ^= code;
    fnv = Math.imul(fnv, 0x01000193);
    djb2 = (Math.imul(djb2, 33) + code) | 0;
  }
  return `${(fnv >>> 0).toString(16).padStart(8, '0')}${(djb2 >>> 0)
    .toString(16)
    .padStart(8, '0')}${text.length.toString(16)}`;
}

function textPrefix(text: string): string {
  return text.slice(0, TEXT_PREFIX_LENGTH);
}

function isCachedVector(value: unknown): value is CachedVector {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<CachedVector>;
  return (
    typeof item.key === 'string' &&
    typeof item.textHash === 'string' &&
    typeof item.textPrefix === 'string' &&
    item.model === GEMINI_EMBEDDING_MODEL &&
    Array.isArray(item.vector) &&
    item.vector.length > 0 &&
    item.vector.length <= MAX_VECTOR_LENGTH &&
    item.vector.every((part) => Number.isInteger(part) && part >= -127 && part <= 127) &&
    typeof item.updatedAt === 'number'
  );
}

function pruneEntries(entries: CachedVector[], now = Date.now()): CachedVector[] {
  return entries.filter((entry) => now - entry.updatedAt <= MAX_AGE_MS);
}

async function load(): Promise<CachedVector[]> {
  if (cache) return cache;
  if (loading) return loading;
  const revision = cacheRevision;
  const pending = (async () => {
    let loaded: CachedVector[] = [];
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      loaded = Array.isArray(parsed)
        ? pruneEntries(parsed.filter(isCachedVector)).slice(-MAX_ENTRIES)
        : [];
    } catch {
      loaded = [];
    }
    // Do not let a read already in flight resurrect vectors after a full reset.
    if (revision === cacheRevision) cache = loaded;
    return cache ?? [];
  })();
  loading = pending;
  try {
    return await pending;
  } finally {
    if (loading === pending) loading = null;
  }
}

function enqueueWrite(revision: number, write: () => Promise<void>): Promise<void> {
  const next = writeQueue
    .then(async () => {
      if (revision !== cacheRevision) return;
      await write();
    })
    .catch(() => undefined);
  writeQueue = next;
  return next;
}

function persistNow(revision: number): Promise<void> {
  const snapshot = cache ?? [];
  return enqueueWrite(revision, () => AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot)));
}

function schedulePersist(): void {
  const revision = cacheRevision;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void persistNow(revision);
  }, PERSIST_DEBOUNCE_MS);
}

/** Flushes debounced cache writes (used on teardown and in tests). */
export async function flushEmbeddingCacheWrites(): Promise<void> {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  await persistNow(cacheRevision);
  await writeQueue;
}

export async function getCachedEmbedding(
  key: string,
  text: string,
): Promise<number[] | null> {
  const entries = await load();
  const hash = hashText(text);
  const prefix = textPrefix(text);
  const found = entries.find(
    (entry) =>
      entry.key === key &&
      entry.textHash === hash &&
      entry.textPrefix === prefix &&
      entry.model === GEMINI_EMBEDDING_MODEL &&
      Date.now() - entry.updatedAt <= MAX_AGE_MS,
  );
  return found?.vector ?? null;
}

export async function setCachedEmbeddings(
  entries: { key: string; text: string; vector: number[] }[],
): Promise<void> {
  const revision = cacheRevision;
  await load();
  if (revision !== cacheRevision) return;
  const now = Date.now();
  const next = pruneEntries(cache ?? [], now);
  for (const entry of entries) {
    if (entry.vector.length === 0 || entry.vector.length > MAX_VECTOR_LENGTH) continue;
    // Replace any previous vector for the same key so edited text does not
    // leave orphaned entries behind.
    const existing = next.findIndex((item) => item.key === entry.key);
    if (existing >= 0) next.splice(existing, 1);
    next.push({
      key: entry.key,
      textHash: hashText(entry.text),
      textPrefix: textPrefix(entry.text),
      model: GEMINI_EMBEDDING_MODEL,
      vector: entry.vector,
      updatedAt: now,
    });
  }
  // Most-recently-used entries are kept; writes move entries to the end.
  cache = next.slice(-MAX_ENTRIES);
  schedulePersist();
}

export async function removeCachedEmbedding(key: string): Promise<void> {
  const revision = cacheRevision;
  const entries = await load();
  if (revision !== cacheRevision) return;
  cache = entries.filter((entry) => entry.key !== key);
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  await persistNow(revision);
}

export async function removeCachedEmbeddingsByPrefix(prefix: string): Promise<void> {
  const revision = cacheRevision;
  const entries = await load();
  if (revision !== cacheRevision) return;
  cache = entries.filter((entry) => !entry.key.startsWith(prefix));
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  await persistNow(revision);
}

export async function clearEmbeddingCache(): Promise<void> {
  cacheRevision += 1;
  cache = [];
  loading = null;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  const revision = cacheRevision;
  await enqueueWrite(revision, () => AsyncStorage.removeItem(STORAGE_KEY));
}
