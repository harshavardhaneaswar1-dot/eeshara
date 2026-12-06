import * as SystemUI from 'expo-system-ui';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { useArtworkPalette } from '@/hooks/use-artwork-palette';
import { usePlayerTrack } from '@/state/player';
import {
  getThemeId,
  getThemeMode,
  onThemeChange,
  onThemeModeChange,
  type ThemeMode,
} from '@/state/theme';
import {
  THEMES,
  themeAccess,
  type Palette,
  type ThemeAccess,
  type ThemeColors,
  type ThemeId,
} from './palettes';

export type { Palette, ThemeAccess, ThemeColors, ThemeId } from './palettes';
export {
  DEFAULT_THEME,
  THEME_LIST,
  THEMES,
  THEME_ACCESS,
  resolveThemeId,
  themeAccess,
  withAlpha,
} from './palettes';

/**
 * Theme context.
 *
 * `ThemeProvider` renders once for the whole app; a palette switch re-renders
 * everything that reads colour through `usePalette` / `useThemedColors` /
 * `useThemedStyles` with a new, identity-stable palette object. Screens may
 * pass `palette.id` to backdrop components (which ship a palette by the same
 * name in `constants/backdrops.ts`).
 */
const ThemeContext = createContext<Palette>(THEMES.aurora);

/** Live artwork-following mode, shared with the Settings pickers. */
export function useThemeMode(): ThemeMode {
  const [mode, setMode] = useState<ThemeMode>(getThemeMode);
  useEffect(() => onThemeModeChange(setMode), []);
  return mode;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [themeId, setThemeId] = useState<ThemeId>(getThemeId);
  useEffect(() => onThemeChange(setThemeId), []);
  const mode = useThemeMode();
  const manualPalette = THEMES[themeId];

  // Auto mode is app-wide, not player-only: the provider sits above the
  // navigator, so every route, sheet and system surface recolours with the
  // song. With no artwork (or an unreadable one) the hook returns the manual
  // palette untouched, which is the documented fallback.
  const track = usePlayerTrack();
  const palette = useArtworkPalette(track?.artwork, manualPalette, mode === 'auto');

  // Paints the Android window (and the web body) behind the edge-to-edge
  // system bars, so the window colour and screen background never disagree —
  // visible as dark edges by every sheet reveal or modal peek.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(palette.colors.bg).catch(() => {
      // Window colour is cosmetic — still apply the palette if this fails.
    });
  }, [palette]);

  return <ThemeContext.Provider value={palette}>{children}</ThemeContext.Provider>;
}

/** The active palette; provider-less callers get the shipped Aurora look. */
export function usePalette(): Palette {
  return useContext(ThemeContext);
}

/** Shortcut for style objects and inline styles — one flat, identity-stable object. */
export function useThemedColors(): ThemeAccess {
  return themeAccess(usePalette());
}

/**
 * Builds a StyleSheet on the active palette, rebuilding only when it changes.
 * The factory is a module-level `(colors) => StyleSheet.create({ … })`
 * that replaced the import-time `StyleSheet.create` blocks, so every colour
 * ref updates on theme switch.
 */
export function useThemedStyles<T>(factory: (colors: ThemeColors) => T): T {
  const palette = usePalette();
  return useMemo(() => factory(palette.colors), [factory, palette]);
}
