import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getLyrics, LYRICS_SOURCE_LABELS, type LyricsPayload } from '@/api/lyrics';
import { ScreenHeader } from '@/components/screen-header';
import { Button } from '@/components/ui';
import { spacing, type } from '@/constants/tokens';
import { usePlayerTrack } from '@/state/player';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

type LyricsState =
  | { key: string; status: 'ready'; payload: LyricsPayload }
  | { key: string; status: 'empty' }
  | { key: string; status: 'error' };

/**
 * Full-screen lyrics for whatever is playing.
 *
 * DEMAND-ONLY: the fetch below lives in a mount effect, so it runs because a
 * user opened this screen — nothing here is prefetched, warmed by the queue,
 * or triggered by track changes elsewhere. Leaving the page drops the copy;
 * only the small bounded text cache in `api/lyrics.ts` survives.
 *
 * The track is read straight from the player context rather than passed as a
 * route param, so the page can never show lyrics for a song that isn't the one
 * actually playing.
 *
 * A failed request is an ERROR, not an empty result. Reporting a network
 * failure as "no lyrics" told users the song had none when the lookup had
 * simply not run.
 */
export default function LyricsScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const track = usePlayerTrack();
  const [result, setResult] = useState<LyricsState | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const trackKey = track ? `${track.source}:${track.id}` : null;
  // Stable handle for the fetch below so the effect can depend on the string
  // key only (track identity changes every queue mutation and would refire
  // the lookup for the same song).
  const trackRef = useRef(track);
  useEffect(() => {
    trackRef.current = track;
  }, [track]);

  useEffect(() => {
    const current = trackRef.current;
    if (!current || !trackKey) return;
    // Catches leaving the page, switching songs, and unmount — an in-flight
    // lookup is abandoned rather than resolving into a screen nobody is on.
    const controller = new AbortController();
    getLyrics(current, controller.signal).then(
      (payload) => {
        if (controller.signal.aborted) return;
        setResult(
          payload.text
            ? { key: trackKey, status: 'ready', payload }
            : { key: trackKey, status: 'empty' },
        );
      },
      () => {
        if (!controller.signal.aborted) setResult({ key: trackKey, status: 'error' });
      },
    );
    return () => controller.abort();
    // trackKey + retryToken only: the track object is read through the ref
    // above, which exhaustive-deps does not require.
  }, [trackKey, retryToken]);

  const current = result?.key === trackKey ? result : null;
  // True until this exact track's lookup lands. Never a separate flag.
  const loading = track !== null && current === null;

  if (!track) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <ScreenHeader title="Lyrics" backLabel="Back" />
        <View style={styles.centered}>
          <Text style={styles.body}>Nothing is playing right now.</Text>
          <Button
            label="Browse home"
            variant="secondary"
            onPress={() => router.replace('/home')}
          />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader
        title="Lyrics"
        subtitle={`${track.title} · ${track.artist}`}
        backLabel="Back"
      />

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="small" color={tc.accent} />
          <Text style={styles.body}>Loading lyrics…</Text>
        </View>
      ) : current?.status === 'ready' ? (
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}>
          <Text style={styles.lyrics} selectable accessibilityLiveRegion="polite">
            {current.payload.text}
          </Text>
          {current.payload.source !== 'none' ? (
            <Text style={styles.source}>
              Lyrics from {LYRICS_SOURCE_LABELS[current.payload.source]}
            </Text>
          ) : null}
        </ScrollView>
      ) : current?.status === 'error' ? (
        <View style={styles.centered}>
          <Text style={styles.title} accessibilityRole="header">
            Couldn&apos;t load lyrics
          </Text>
          <Text style={styles.body}>
            The lyrics service didn&apos;t respond. Check your connection and try again.
          </Text>
          <Button
            label="Try again"
            variant="secondary"
            onPress={() => setRetryToken((token) => token + 1)}
          />
        </View>
      ) : (
        <View style={styles.centered}>
          <Text style={styles.title} accessibilityRole="header">
            No lyrics for this track
          </Text>
          <Text style={styles.body}>
            Genius, JioSaavn and Gaana don&apos;t have lyrics for this song yet.
          </Text>
        </View>
      )}
    </SafeAreaView>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: c.bg,
  },
  content: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
  },
  title: {
    ...type.heading,
    color: c.text,
    textAlign: 'center',
  },
  body: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
    maxWidth: 320,
  },
  lyrics: {
    ...type.body,
    color: c.text,
    lineHeight: 26,
  },
  source: {
    ...type.micro,
    color: c.textSecondary,
    alignSelf: 'center',
    marginTop: spacing.xl,
  },
});
