import AsyncStorage from '@react-native-async-storage/async-storage';
import { GEMINI_EMBEDDING_MODEL } from './gemini-embeddings';

const STORAGE_KEY = '@music:ai-embedding-cache-v1';
const MAX_ENTRIES = 600;

type CachedVector = {
  key: string;
  textHash: string;
  model: string;
  vector: number[];
  updatedAt: number;
};

let cache: CachedVector[] | null = null;
let loading: Promise<CachedVector[]> | null = null;

function hashText(text: string): string {
  // FNV-1a 32-bit hash; source text itself is not duplicated in this cache.
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function isCachedVector(value: unknown): value is CachedVector {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<CachedVector>;
  return (
    typeof item.key === 'string' &&
    typeof item.textHash === 'string' &&
    item.model === GEMINI_EMBEDDING_MODEL &&
    Array.isArray(item.vector) &&
    item.vector.length === 768 &&
    item.vector.every((part) => Number.isInteger(part) && part >= -127 && part <= 127) &&
    typeof item.updatedAt === 'number'
  );
}

async function load(): Promise<CachedVector[]> {
  if (cache) return cache;
  if (loading) return loading;
  loading = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      cache = Array.isArray(parsed) ? parsed.filter(isCachedVector).slice(-MAX_ENTRIES) : [];
    } catch {
      cache = [];
    } finally {
      loading = null;
    }
    return cache;
  })();
  return loading;
}

async function persist(): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(cache ?? []));
}

export async function getCachedEmbedding(
  key: string,
  text: string,
): Promise<number[] | null> {
  const entries = await load();
  const hash = hashText(text);
  const found = entries.find(
    (entry) => entry.key === key && entry.textHash === hash && entry.model === GEMINI_EMBEDDING_MODEL,
  );
  return found?.vector ?? null;
}

export async function setCachedEmbeddings(
  entries: Array<{ key: string; text: string; vector: number[] }>,
): Promise<void> {
  await load();
  const next = [...(cache ?? [])];
  for (const entry of entries) {
    const textHash = hashText(entry.text);
    const existing = next.findIndex(
      (item) => item.key === entry.key && item.textHash === textHash && item.model === GEMINI_EMBEDDING_MODEL,
    );
    const value: CachedVector = {
      key: entry.key,
      textHash,
      model: GEMINI_EMBEDDING_MODEL,
      vector: entry.vector,
      updatedAt: Date.now(),
    };
    if (existing >= 0) next.splice(existing, 1);
    next.push(value);
  }
  cache = next.slice(-MAX_ENTRIES);
  await persist();
}

export async function removeCachedEmbedding(key: string): Promise<void> {
  const entries = await load();
  cache = entries.filter((entry) => entry.key !== key);
  await persist();
}

export async function removeCachedEmbeddingsByPrefix(prefix: string): Promise<void> {
  const entries = await load();
  cache = entries.filter((entry) => !entry.key.startsWith(prefix));
  await persist();
}

export async function clearEmbeddingCache(): Promise<void> {
  cache = [];
  await AsyncStorage.removeItem(STORAGE_KEY);
}
