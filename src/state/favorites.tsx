import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

import type { Track } from '@/api/types';
import { registerReset } from '@/state/reset';

const KEY = '@music/favorites';
const MAX_FAVORITES = 200;

type FavoritesContextValue = {
  favorites: Track[];
  isFavorite: (id: string) => boolean;
  toggleFavorite: (track: Track) => void;
};

const FavoritesContext = createContext<FavoritesContextValue | null>(null);

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const [favorites, setFavorites] = useState<Track[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadFavorites().then((items) => {
      if (cancelled) return;
      setFavorites(items);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist after hydration so the initial load never clobbers stored data.
  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(KEY, JSON.stringify(favorites)).catch(() => {
      // favorites persistence is best-effort
    });
  }, [favorites, loaded]);

  // "Reset app" must empty this in memory too, otherwise the next
  // `toggleFavorite` would write the pre-reset list straight back.
  useEffect(() => registerReset(() => setFavorites([])), []);

  const isFavorite = useCallback(
    (id: string) => favorites.some((item) => item.id === id),
    [favorites],
  );

  const toggleFavorite = useCallback((track: Track) => {
    setFavorites((prev) =>
      prev.some((item) => item.id === track.id)
        ? prev.filter((item) => item.id !== track.id)
        : [track, ...prev].slice(0, MAX_FAVORITES),
    );
  }, []);

  const value: FavoritesContextValue = { favorites, isFavorite, toggleFavorite };
  return <FavoritesContext.Provider value={value}>{children}</FavoritesContext.Provider>;
}

export function useFavorites(): FavoritesContextValue {
  const context = useContext(FavoritesContext);
  if (!context) {
    throw new Error('useFavorites must be used within FavoritesProvider');
  }
  return context;
}

/**
 * Fresh AsyncStorage read of the stored list. The provider keeps its own
 * hydrated copy for React consumers; search ranking calls this directly
 * because `runSearch` runs outside any component tree.
 */
export async function loadFavorites(): Promise<Track[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is Track => isTrack(item)).slice(0, MAX_FAVORITES);
  } catch {
    return [];
  }
}

function isTrack(value: unknown): value is Track {
  if (!value || typeof value !== 'object') return false;
  const t = value as Record<string, unknown>;
  return (
    typeof t.id === 'string' &&
    typeof t.title === 'string' &&
    typeof t.artist === 'string' &&
    (t.source === 'jiosaavn' || t.source === 'youtube')
  );
}
