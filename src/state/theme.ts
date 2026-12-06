import AsyncStorage from '@react-native-async-storage/async-storage';

import { registerReset } from '@/state/reset';
import { DEFAULT_THEME, resolveThemeId, type ThemeId } from '@/theme/palettes';

const THEME_KEY = '@music/theme';
const THEME_MODE_KEY = '@music/theme-mode';

/**
 * `manual` paints the chosen theme everywhere. `auto` derives the app palette
 * from the current song's artwork and falls back to the chosen theme whenever
 * there is no artwork or its colour cannot be read.
 */
export type ThemeMode = 'manual' | 'auto';

/**
 * Synchronous snapshot of the chosen theme id - the root layout reads this
 * before the first paint (hydrated by `loadTheme`) and the provider updates
 * from it on every edit, so a palette switch applies instantly without a
 * navigation reset.
 */
let activeThemeId: ThemeId = DEFAULT_THEME;
let activeThemeMode: ThemeMode = 'manual';

type ThemeListener = (id: ThemeId) => void;
const themeListeners = new Set<ThemeListener>();

type ThemeModeListener = (mode: ThemeMode) => void;
const themeModeListeners = new Set<ThemeModeListener>();

export function onThemeChange(listener: ThemeListener): () => void {
  themeListeners.add(listener);
  return () => {
    themeListeners.delete(listener);
  };
}

export function onThemeModeChange(listener: ThemeModeListener): () => void {
  themeModeListeners.add(listener);
  return () => {
    themeModeListeners.delete(listener);
  };
}

function emitThemeChange(): void {
  for (const listener of themeListeners) listener(activeThemeId);
}

function emitThemeModeChange(): void {
  for (const listener of themeModeListeners) listener(activeThemeMode);
}

export function getThemeId(): ThemeId {
  return activeThemeId;
}

export function getThemeMode(): ThemeMode {
  return activeThemeMode;
}

/**
 * Called from the root hydration gate so the provider mounts with the
 * persisted palette instead of flashing the default on every cold start.
 */
export async function loadTheme(): Promise<void> {
  try {
    const [storedId, storedMode] = await Promise.all([
      AsyncStorage.getItem(THEME_KEY),
      AsyncStorage.getItem(THEME_MODE_KEY),
    ]);
    const resolved = resolveThemeId(storedId);
    if (resolved !== activeThemeId) {
      activeThemeId = resolved;
      emitThemeChange();
    }
    const mode: ThemeMode = storedMode === 'auto' ? 'auto' : 'manual';
    if (mode !== activeThemeMode) {
      activeThemeMode = mode;
      emitThemeModeChange();
    }
  } catch {
    // Storage read failed - the in-memory default still applies.
  }
}

/**
 * Applies a theme immediately and persists it — tapping an appearance card in
 * Settings recolours the running app without waiting for a save or restart.
 */
export async function setTheme(id: ThemeId): Promise<void> {
  const changed = activeThemeId !== id;
  activeThemeId = id;
  try {
    await AsyncStorage.setItem(THEME_KEY, id);
  } catch {
    // in-memory snapshot still applies for this session
  }
  if (changed) emitThemeChange();
}

/**
 * Turns artwork-following on or off. The chosen theme id is untouched: while
 * `auto`, it is the fallback used whenever a cover cannot supply a colour.
 */
export async function setThemeMode(mode: ThemeMode): Promise<void> {
  const changed = activeThemeMode !== mode;
  activeThemeMode = mode;
  try {
    await AsyncStorage.setItem(THEME_MODE_KEY, mode);
  } catch {
    // in-memory snapshot still applies for this session
  }
  if (changed) emitThemeModeChange();
}

// resetAppData wipes every `@music*` key, including these. The provider
// would otherwise keep serving the wiped palette for the rest of the session,
// mirroring the preferences-snapshot reset.
registerReset(() => {
  if (activeThemeMode !== 'manual') {
    activeThemeMode = 'manual';
    emitThemeModeChange();
  }
  if (activeThemeId !== DEFAULT_THEME) {
    activeThemeId = DEFAULT_THEME;
    emitThemeChange();
  }
});
