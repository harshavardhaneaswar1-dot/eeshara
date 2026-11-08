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
    ThemeProvider,
    router,
    usePathname,
    type ErrorBoundaryProps,
} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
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
import { maybeClearArtworkDiskCache } from '@/utils/artwork-cache';

SplashScreen.preventAutoHideAsync();

// React Navigation's DefaultTheme is the LIGHT theme. Using it under a
// dark-only app made navigator-owned surfaces (cards, backdrops, modal
// transitions) flash light. Build the theme from our own tokens instead.
const navigationTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colors.accent,
    background: colors.bg,
    card: colors.bg,
    text: colors.text,
    border: colors.hairline,
    notification: colors.danger,
  },
};

// Release builds never show LogBox; this keeps dev output clean where
// lists nest inside ScrollViews elsewhere in the app.
LogBox.ignoreLogs(['VirtualizedLists should never be nested inside plain ScrollViews']);

/**
 * Hydrates the synchronous language/country snapshots used by search ranking
 * and the API modules before any screen renders — a search that fires before
 * AsyncStorage resolves would otherwise rank against the 'en' default.
 */
function usePreferencesHydrated(): boolean {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    let cancelled = false;
    loadPreferences().finally(() => {
      if (!cancelled) setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return hydrated;
}

export default function RootLayout() {
  // Backgrounding frees decoded bitmaps (the screens' artwork switches also
  // blank them). Temp files stay so returning can reload with no network;
  // artwork-cache.ts wipes them only once the cleanup window has expired.
  useEffect(() => {
    // Delay the launch-time check so it cannot race the first Home images
    // loading from disk.
    const startupCleanup = setTimeout(() => {
      void maybeClearArtworkDiskCache();
    }, 5000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'background') return;
      Image.clearMemoryCache().catch(() => {});
      void maybeClearArtworkDiskCache();
    });
    return () => {
      clearTimeout(startupCleanup);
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
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  // Tab screens mount their own bubble inside `TabScreen`, where it can be
  // anchored above the native tab bar. The player and its sheet routes don't
  // want it at all. Explicit lists so new pushed routes get the dock by
  // default.
  const TAB_ROUTES = ['/home', '/search', '/library', '/files', '/assistant'] as const;
  const HIDDEN_BUBBLE_ROUTES = [
    '/',
    '/setup',
    '/player',
    '/lyrics',
    '/queue',
    '/file-viewer',
  ] as const;
  const onTabRoute = (TAB_ROUTES as readonly string[]).includes(pathname);
  const dockBubble =
    !onTabRoute && !(HIDDEN_BUBBLE_ROUTES as readonly string[]).includes(pathname);

  if (!fontsLoaded || !hydrated) {
    // The native splash stays up because hideAsync lives inside
    // AnimatedSplashOverlay, which is not mounted yet. Paint the app
    // background anyway so a slow hydrate never shows a transparent frame.
    return <View style={styles.bootScreen} />;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={navigationTheme}>
        {/* One light status bar for the whole app — every route is dark. */}
        <StatusBar style="light" />
        {/*
          PlayStatsProvider and FavoritesProvider sit above PlayerProvider on
          purpose: the player records each play and ranks recommendations from
          favorites/top tracks, and a provider nested inside it could not be
          consumed by it.
        */}
        <PlayStatsProvider>
          <FavoritesProvider>
          <PlayerProvider>
            <DownloadsProvider>
              <SavedPlaylistsProvider>
                <FileGroupsProvider>
                <ToastProvider>
                <AnimatedSplashOverlay />
                <IncomingFileHandler />
                <Stack
                  screenOptions={{
                    headerShown: false,
                    contentStyle: { backgroundColor: colors.bg },
                  }}>
                  <Stack.Screen name="(tabs)" options={{ animation: 'none' }} />
                  <Stack.Screen
                    name="player"
                    options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
                  />
                  <Stack.Screen
                    name="queue"
                    options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
                  />
                  <Stack.Screen
                    name="file-viewer"
                    options={{ animation: 'slide_from_right' }}
                  />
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
          </PlayerProvider>
          </FavoritesProvider>
        </PlayStatsProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}

/**
 * Router-level fallback. Without this, a render error in any route leaves the
 * user on a blank dark screen with no way back except force-quitting.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <View style={styles.errorRoot}>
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
        style={styles.errorButton}
        accessibilityRole="button"
        accessibilityLabel="Try again">
        <Text style={styles.errorButtonText}>Try again</Text>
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
    backgroundColor: colors.bg,
  },
  errorRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.xl,
    backgroundColor: colors.bg,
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
    backgroundColor: colors.accent,
  },
  errorButtonText: {
    ...type.button,
    color: colors.onAccent,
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
