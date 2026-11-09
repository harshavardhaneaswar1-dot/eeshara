import AsyncStorage from '@react-native-async-storage/async-storage';

import { registerReset } from '@/state/reset';
import { DEFAULT_THEME, resolveThemeId, type ThemeId } from '@/theme/palettes';

const THEME_KEY = '@music/theme';

/**
 * Synchronous snapshot of the chosen theme id — the root layout reads this
 * before the first paint (hydrated by `loadTheme`) and the provider updates
 * from it on every edit, so a palette switch applies instantly without a
 * navigation reset.
 */
let activeThemeId: ThemeId = DEFAULT_THEME;

type ThemeListener = (id: ThemeId) => void;
const themeListeners = new Set<ThemeListener>();

export function onThemeChange(listener: ThemeListener): () => void {
  themeListeners.add(listener);
  return () => {
    themeListeners.delete(listener);
  };
}

function emitThemeChange(): void {
  for (const listener of themeListeners) listener(activeThemeId);
}

export function getThemeId(): ThemeId {
  return activeThemeId;
}

/**
 * Called from the root hydration gate so the provider mounts with the
 * persisted palette instead of flashing the default on every cold start.
 */
export async function loadTheme(): Promise<void> {
  try {
    const id = await AsyncStorage.getItem(THEME_KEY);
    const resolved = resolveThemeId(id);
    if (resolved !== activeThemeId) {
      activeThemeId = resolved;
      emitThemeChange();
    }
  } catch {
    // Storage read failed — the in-memory default still applies.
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

// resetAppData wipes every `@music*` key, including this one. The provider
// would otherwise keep serving the wiped palette for the rest of the session,
// mirroring the preferences-snapshot reset.
registerReset(() => {
  if (activeThemeId !== DEFAULT_THEME) {
    activeThemeId = DEFAULT_THEME;
    emitThemeChange();
  }
});
