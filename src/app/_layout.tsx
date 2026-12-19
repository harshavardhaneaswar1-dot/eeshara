import {
    Poppins_400Regular,
    Poppins_400Regular_Italic,
    Poppins_500Medium,
    Poppins_600SemiBold,
    Poppins_700Bold,
} from '@expo-google-fonts/poppins';
import { Righteous_400Regular } from '@expo-google-fonts/righteous';
import { useFonts } from 'expo-font';
import { Image } from 'expo-image';
import {
    DarkTheme,
    Stack,
    ThemeProvider as NavThemeProvider,
    router,
    usePathname,
    type ErrorBoundaryProps,
} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useReducedMotion } from 'react-native-reanimated';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { useEffect, useMemo, useState } from 'react';
import { AppState, LogBox, Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IncomingFileHandler } from '@/components/incoming-file-handler';
import { NowPlayingBubble } from '@/components/now-playing-bubble';
import { AnimatedSplashOverlay } from '@/components/splash-overlay';
import { ToastProvider } from '@/components/toast';
import { colors, control, radius, spacing, type } from '@/constants/tokens';
import { DownloadsProvider } from '@/state/downloads';
import { FavoritesProvider } from '@/state/favorites';
import { FileGroupsProvider } from '@/state/file-groups';
import { PlayStatsProvider } from '@/state/play-stats';
import { PlayerProvider } from '@/state/player';
import { SavedPlaylistsProvider } from '@/state/playlists';
import { loadPreferences } from '@/state/preferences';
import { getThemeId, loadTheme } from '@/state/theme';
import { ThemeProvider, THEME_ACCESS, usePalette } from '@/theme';
import { maybeClearArtworkDiskCache } from '@/utils/artwork-cache';
import { recordError } from '@/state/diagnostics';

SplashScreen.preventAutoHideAsync();

// React Navigation's DefaultTheme is the LIGHT theme. Using it under a
// dark-only app made navigator-owned surfaces (cards, backdrops, modal
// transitions) flash light. The navigator theme is built from the resolved
// palette inside RootNav (see navigationTheme there) so a theme switch also
// recolours every navigator-owned surface — the modal reveal included.

// Release builds never show LogBox; this keeps dev output clean where
// lists nest inside ScrollViews elsewhere in the app.
LogBox.ignoreLogs(['VirtualizedLists should never be nested inside plain ScrollViews']);

// Tab screens mount their own bubble inside `TabScreen`, where it can be
// anchored above the native tab bar. The player and its sheet routes don't
// want it at all. Explicit lists so new pushed routes get the dock by
// default.
const TAB_ROUTES = ['/home', '/downloads', '/library', '/files', '/assistant'] as const;
const HIDDEN_BUBBLE_ROUTES = [
  '/',
  '/setup',
  '/player',
  '/lyrics',
  '/file-viewer',
] as const;

/**
 * Hydrates the boot-time state before any screen renders: the synchronous
 * language/country snapshots used by search ranking and the API modules, and
 * the persisted theme id so the root palette is correct on the very first
 * painted frame (no default-colour flash before the user's theme applies).
 */
function usePreferencesHydrated(): boolean {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    let cancelled = false;
    Promise.all([loadPreferences(), loadTheme()]).finally(() => {
      if (!cancelled) setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return hydrated;
}

export default function RootLayout() {
  // Central Nurse instrumentation: uncaught JS errors, console warnings/errors and failed network requests.
  useEffect(() => {
    type GlobalHandler = (error: Error, isFatal?: boolean) => void;
    type ErrorUtilsLike = { getGlobalHandler?: () => GlobalHandler; setGlobalHandler?: (handler: GlobalHandler) => void };
    const errorUtils = (globalThis as typeof globalThis & { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
    const previousHandler = errorUtils?.getGlobalHandler?.();
    const handler: GlobalHandler = (error, isFatal) => {
      void recordError('JavaScript runtime', error, isFatal ? 'crash' : 'error', 'runtime');
      previousHandler?.(error, isFatal);
    };
    errorUtils?.setGlobalHandler?.(handler);

    const originalWarn = console.warn.bind(console);
    const originalError = console.error.bind(console);
    const reportConsole = (level: 'warning' | 'error', args: unknown[]) => {
      const message = args.map((item) => {
        if (item instanceof Error) return item.stack || item.message;
        if (typeof item === 'string') return item;
        try { return JSON.stringify(item); } catch { return String(item); }
      }).join(' ').slice(0, 4000);
      void import('@/state/diagnostics').then(({ recordDiagnostic }) =>
        recordDiagnostic({
          level,
          source: level === 'warning' ? 'Console warning' : 'Console error',
          category: 'console',
          message,
        }),
      );
    };
    const warn = (...args: unknown[]) => { reportConsole('warning', args); originalWarn(...args); };
    const error = (...args: unknown[]) => { reportConsole('error', args); originalError(...args); };
    console.warn = warn;
    console.error = error;

    const originalFetch = globalThis.fetch.bind(globalThis);
    const monitoredFetch: typeof fetch = async (input, init) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      const method = init?.method || (typeof input !== 'string' && 'method' in input ? input.method : 'GET') || 'GET';
      try {
        const response = await originalFetch(input, init);
        if (!response.ok) {
          void recordError(
            'Network request',
            new Error(`${method} request returned HTTP ${response.status}`),
            'error',
            'network',
          ).then(() => import('@/state/diagnostics')).then(({ recordDiagnostic }) =>
            recordDiagnostic({
              level: 'error',
              source: 'Network request',
              category: 'network',
              message: `${method} ${rawUrl.replace(/\\?.*$/, '')} returned HTTP ${response.status}`,
              details: `status=${response.status}; type=${response.type}`,
            }),
          );
        }
        return response;
      } catch (cause) {
        void recordError(
          'Network request',
          cause,
          'error',
          'network',
        );
        throw cause;
      }
    };
    globalThis.fetch = monitoredFetch;

    return () => {
      if (errorUtils?.setGlobalHandler && previousHandler) errorUtils.setGlobalHandler(previousHandler);
      if (console.warn === warn) console.warn = originalWarn;
      if (console.error === error) console.error = originalError;
      if (globalThis.fetch === monitoredFetch) globalThis.fetch = originalFetch;
    };
  }, []);
  // Backgrounding frees decoded bitmaps (the screens' artwork switches also
  // blank them). Temp files stay so returning can reload with no network;
  // artwork-cache.ts wipes them only once the cleanup window has expired.
  useEffect(() => {
    // Delay the launch-time check so it cannot race the first Home images
    // loading from disk.
    const startupCleanup = setTimeout(() => {
      void maybeClearArtworkDiskCache();
    }, 5000);
    let lateSweep: ReturnType<typeof setTimeout> | null = null;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'background') return;
      Image.clearMemoryCache().catch(() => {});
      void maybeClearArtworkDiskCache();
      // Decodes still in flight when we left the foreground land a beat later;
      // sweep again so the process freezes clean. Skipped when the user
      // already came back — a mid-session wipe would only force re-decodes.
      if (lateSweep) clearTimeout(lateSweep);
      lateSweep = setTimeout(() => {
        lateSweep = null;
        if (AppState.currentState !== 'active') {
          Image.clearMemoryCache().catch(() => {});
        }
      }, 1500);
    });
    return () => {
      clearTimeout(startupCleanup);
      if (lateSweep) clearTimeout(lateSweep);
      subscription.remove();
    };
  }, []);
  const [fontsLoaded] = useFonts({
    Righteous_400Regular,
    Poppins_400Regular,
    Poppins_400Regular_Italic,
    Poppins_500Medium,
    Poppins_600SemiBold,
    Poppins_700Bold,
  });
  const hydrated = usePreferencesHydrated();

  // Player state sits ABOVE the theme: auto mode derives the app palette from
  // the current track's artwork, and a provider nested below the player could
  // not read it. PlayStats/Favorites stay above Player for the same reason
  // records and recommendations need them.
  // RootNav is THE child of ThemeProvider: `usePalette` reads context, and a
  // component above its own provider would only ever see the Aurora default.
  return (
    <PlayStatsProvider>
      <FavoritesProvider>
        <PlayerProvider>
          <ThemeProvider>
            {/* One provider for the whole app: sheets and the chat composer read
                frame-synced IME height here instead of mounting their own listeners. */}
            <KeyboardProvider preserveEdgeToEdge>
              <RootNav fontsLoaded={fontsLoaded} hydrated={hydrated} />
            </KeyboardProvider>
          </ThemeProvider>
        </PlayerProvider>
      </FavoritesProvider>
    </PlayStatsProvider>
  );
}

type RootNavProps = {
  fontsLoaded: boolean;
  hydrated: boolean;
};

type RouteMotion = 'slide_from_bottom' | 'fade';

function RootNav({ fontsLoaded, hydrated }: RootNavProps) {
  // Everything visible here reads through this palette: navigator-owned
  // surfaces (below), stack contentStyle, NativeTabs tints, backdrop calls.
  const palette = usePalette();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const navigationTheme = useMemo(
    () => ({
      ...DarkTheme,
      colors: {
        ...DarkTheme.colors,
        primary: palette.colors.accent,
        background: palette.colors.bg,
        card: palette.colors.bg,
        text: palette.colors.text,
        border: palette.colors.hairline,
        notification: palette.colors.danger,
      },
    }),
    [palette],
  );
  // The rest of the app honours the OS reduced-motion setting (sheets, splash,
  // pressables, skeletons). Only the modal routes opt into custom motion;
  // reduced motion collapses their rise to a plain cross-fade.
  const reduceMotion = useReducedMotion();
  const motion = (routeMotion: RouteMotion): RouteMotion =>
    reduceMotion ? 'fade' : routeMotion;
  // Hierarchy pages (settings, artist, playlist, etc.) use the platform's stock
  // push: a side-push on iOS, the native fade/slide on Android, a push on web.
  // Back is the platform's own back action -- nothing here overrides it.
  const pushOptions = () => ({} as const);

  // Genuine ephemeral surfaces (player, queue, lyrics, file-viewer) rise from
  // the bottom as modals. Back pops the stack, which dismisses the modal and
  // reverses the same gesture on Android. Reduced motion becomes a crossfade.
  const sheetOptions = (fadeOnly = false) =>
    ({
      presentation: 'modal',
      animation: motion(fadeOnly ? 'fade' : 'slide_from_bottom'),
      animationMatchesGesture: true,
    }) as const;

  const onTabRoute = (TAB_ROUTES as readonly string[]).includes(pathname);
  const dockBubble =
    !onTabRoute && !(HIDDEN_BUBBLE_ROUTES as readonly string[]).includes(pathname);

  if (!fontsLoaded || !hydrated) {
    // The native splash stays up because hideAsync lives inside
    // AnimatedSplashOverlay, which is not mounted yet. Paint the palette's
    // background anyway so a slow hydrate never shows a transparent frame.
    return <View style={[styles.bootScreen, { backgroundColor: palette.colors.bg }]} />;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <NavThemeProvider value={navigationTheme}>
        {/* One light status bar for the whole app - every route is dark. */}
        <StatusBar style="light" />
        <DownloadsProvider>
          <SavedPlaylistsProvider>
            <FileGroupsProvider>
              <ToastProvider>
                <AnimatedSplashOverlay />
                <IncomingFileHandler />
                {/*
                  Two deliberate motions: hierarchy pages use the platform's
                  own push/back, while the four ephemeral surfaces use a modal
                  rise that back/gesture dismisses on Android.
                */}
                <Stack
                  screenOptions={{
                    headerShown: false,
                    contentStyle: { backgroundColor: palette.colors.bg },
                  }}>
                  {/* The stack floor: tab roots and boot flow own the frame. */}
                  <Stack.Screen name="(tabs)" options={{ animation: 'none' }} />
                  <Stack.Screen name="index" options={{ animation: 'none' }} />
                  <Stack.Screen name="setup" options={{ animation: 'none' }} />
                  {/* Sheets: ephemeral surfaces with gesture dismissal */}
                  <Stack.Screen name="player" options={sheetOptions()} />
                  <Stack.Screen name="queue" options={sheetOptions()} />
                  <Stack.Screen name="lyrics" options={sheetOptions()} />
                  <Stack.Screen name="file-viewer" options={sheetOptions()} />
                  {/* Pushes: hierarchy pages with platform back navigation */}
                  <Stack.Screen name="search" options={pushOptions()} />
                  <Stack.Screen name="settings" options={pushOptions()} />
                  <Stack.Screen name="appearance" options={pushOptions()} />
                  <Stack.Screen name="stats" options={pushOptions()} />
                  <Stack.Screen name="artist" options={pushOptions()} />
                  <Stack.Screen name="playlist" options={pushOptions()} />
                  <Stack.Screen name="charts" options={pushOptions()} />
                  <Stack.Screen name="api-keys" options={pushOptions()} />
                  <Stack.Screen name="persona" options={pushOptions()} />
                  <Stack.Screen name="memory" options={pushOptions()} />
                  <Stack.Screen name="cache" options={pushOptions()} />
                  <Stack.Screen name="diagnostics" options={pushOptions()} />
                  <Stack.Screen name="updates" options={pushOptions()} />
                  {/* Only ever reached via a bad link: overlay crossfade. */}
                  <Stack.Screen name="+not-found" options={sheetOptions(true)} />
                </Stack>
                {/* Floating mini-player for every non-home screen, anchored
                    to the screen bottom; zero-height host so the bubble's own
                    `bottom: 100%` positioning places it. */}
                {dockBubble && (
                  <View
                    style={[styles.bubbleDock, { bottom: insets.bottom }]}
                    pointerEvents="box-none">
                    <NowPlayingBubble />
                  </View>
                )}
              </ToastProvider>
            </FileGroupsProvider>
          </SavedPlaylistsProvider>
        </DownloadsProvider>
      </NavThemeProvider>
    </GestureHandlerRootView>
  );
}

/**
 * Router-level fallback. Without this, a render error in any route leaves the
 * user on a blank dark screen with no way back except force-quitting.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => { void recordError('Router render boundary', error, 'crash'); }, [error]);
  // This screen renders outside the ThemeProvider tree (it may have failed
  // mid-render) — the persisted store snapshot is the only palette still
  // readable here. Neutral text roles stay token-frozen in the stylesheet:
  // they are identical across every palette.
  const c = THEME_ACCESS[getThemeId()];
  return (
    <View style={[styles.errorRoot, { backgroundColor: c.bg }]}>
      <Text style={styles.errorTitle} accessibilityRole="header">
        Something went wrong
      </Text>
      <Text style={styles.errorBody}>
        Eeshara hit an unexpected error. Your library and downloads are safe.
      </Text>
      {__DEV__ ? <Text style={styles.errorDebug}>{error.message}</Text> : null}
      <Pressable
        onPress={() => {
          void retry();
        }}
        style={[styles.errorButton, { backgroundColor: c.accent }]}
        accessibilityRole="button"
        accessibilityLabel="Try again">
        <Text style={[styles.errorButtonText, { color: c.onAccent }]}>Try again</Text>
      </Pressable>
      <Pressable
        onPress={() => {
          router.replace('/home');
        }}
        style={styles.errorSecondary}
        accessibilityRole="button"
        accessibilityLabel="Go to home">
        <Text style={styles.errorSecondaryText}>Go to home</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bootScreen: {
    flex: 1,
  },
  errorRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.xl,
  },
  errorTitle: {
    ...type.title,
    color: colors.text,
    textAlign: 'center',
  },
  errorBody: {
    ...type.body,
    color: colors.textSecondary,
    textAlign: 'center',
    maxWidth: 320,
  },
  errorDebug: {
    ...type.bodySm,
    color: colors.danger,
    textAlign: 'center',
    maxWidth: 320,
  },
  errorButton: {
    minHeight: control.md,
    justifyContent: 'center',
    marginTop: spacing.sm,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.pill,
  },
  errorButtonText: {
    ...type.button,
  },
  errorSecondary: {
    minHeight: control.md,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  errorSecondaryText: {
    ...type.body,
    color: colors.textSecondary,
  },
  bubbleDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
});
