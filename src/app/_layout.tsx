import { Poppins_400Regular, Poppins_500Medium, Poppins_600SemiBold, Poppins_700Bold } from '@expo-google-fonts/poppins';
import { Righteous_400Regular } from '@expo-google-fonts/righteous';
import { useFonts } from 'expo-font';
import {
  DefaultTheme,
  Stack,
  ThemeProvider,
  usePathname,
  type ErrorBoundaryProps,
} from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, LogBox, Pressable, StyleSheet, Text, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { Image } from 'expo-image';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { NowPlayingBubble } from '@/components/now-playing-bubble';
import { ToastProvider } from '@/components/toast';
import { colors } from '@/constants/tokens';
import { FavoritesProvider } from '@/state/favorites';
import { DownloadsProvider } from '@/state/downloads';
import { PlayerProvider } from '@/state/player';
import { PlayStatsProvider } from '@/state/play-stats';
import { loadPreferences } from '@/state/preferences';
import { maybeClearArtworkDiskCache } from '@/utils/artwork-cache';
import { SavedPlaylistsProvider } from '@/state/playlists';

SplashScreen.preventAutoHideAsync();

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
    Poppins_500Medium,
    Poppins_600SemiBold,
    Poppins_700Bold,
  });
  const hydrated = usePreferencesHydrated();
  const pathname = usePathname();
  // Home hosts the bubble inside its own tab dock (above the tab bar); the
  // player screen doesn't want it at all. Explicit denylist so new
  // routes get the mini-player by default.
  const HIDDEN_BUBBLE_ROUTES = ['/player', '/lyrics', '/queue'] as const;
  const isHome = pathname === '/home' || pathname.startsWith('/home/');
  const dockBubble =
    !isHome && !(HIDDEN_BUBBLE_ROUTES as readonly string[]).includes(pathname);

  if (!fontsLoaded || !hydrated) {
    return <GestureHandlerRootView style={{ flex: 1 }} />;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={DefaultTheme}>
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
                <ToastProvider>
                <AnimatedSplashOverlay />
                <Stack
                  screenOptions={{
                    headerShown: false,
                    contentStyle: { backgroundColor: colors.bg },
                  }}>
                  <Stack.Screen
                    name="player"
                    options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
                  />
                  <Stack.Screen
                    name="queue"
                    options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
                  />
                </Stack>
                {/* Floating mini-player for every non-home screen, anchored
                    to the screen bottom; zero-height host so the bubble's own
                    `bottom: 100%` positioning places it. */}
                {dockBubble && (
                  <View style={styles.bubbleDock} pointerEvents="box-none">
                    <NowPlayingBubble />
                  </View>
                )}
                </ToastProvider>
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
      <Text style={styles.errorTitle}>Something went wrong</Text>
      <Text style={styles.errorBody}>{error.message}</Text>
      <Pressable
        onPress={() => {
          void retry();
        }}
        style={styles.errorButton}
        accessibilityRole="button"
        accessibilityLabel="Try again">
        <Text style={styles.errorButtonText}>Try again</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  errorRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    padding: 28,
    backgroundColor: colors.bg,
  },
  errorTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: colors.text,
    textAlign: 'center',
  },
  errorBody: {
    fontSize: 14,
    lineHeight: 21,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  errorButton: {
    marginTop: 8,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 999,
    backgroundColor: colors.accent,
  },
  errorButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.bg,
  },
  bubbleDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
});
