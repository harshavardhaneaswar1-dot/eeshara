import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = '@music/searchHistory';
export const MAX_HISTORY = 20;

export async function loadSearchHistory(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, MAX_HISTORY);
  } catch {
    return [];
  }
}

export async function addSearchHistory(query: string): Promise<string[]> {
  const trimmed = query.trim();
  if (!trimmed) return loadSearchHistory();
  try {
    const existing = await loadSearchHistory();
    const next = [
      trimmed,
      ...existing.filter((item) => item.toLowerCase() !== trimmed.toLowerCase()),
    ].slice(0, MAX_HISTORY);
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
    return next;
  } catch {
    return loadSearchHistory();
  }
}

export async function removeSearchHistory(query: string): Promise<string[]> {
  try {
    const existing = await loadSearchHistory();
    const next = existing.filter((item) => item.toLowerCase() !== query.toLowerCase());
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
    return next;
  } catch {
    return loadSearchHistory();
  }
}

export async function clearSearchHistory(): Promise<void> {
  try {
    await AsyncStorage.removeItem(KEY);
  } catch {
    // ignore — history clear is best-effort
  }
}
