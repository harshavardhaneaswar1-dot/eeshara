import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  getLyrics,
  LYRICS_SOURCE_LABELS,
  type LyricsPayload,
  type LyricsSource,
} from '@/api/lyrics';
import type { TimedLyricLine } from '@/api/lrclib';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { Button } from '@/components/ui';
import { fonts, radius, shadow, spacing, type } from '@/constants/tokens';
import { usePlayerActions, usePlayerTrack, usePlayerTransport } from '@/state/player';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';

type LyricsState =
  | { key: string; status: 'ready'; payload: LyricsPayload }
  | { key: string; status: 'empty' }
  | { key: string; status: 'error' };

/** Fine enough to correct a drifting sheet without a slider. */
const OFFSET_STEP_MS = 500;
const OFFSET_LIMIT_MS = 3000;

/**
 * Full-screen lyrics for whatever is playing.
 *
 * DEMAND-ONLY: the fetch below lives in a mount effect, so it runs because a
 * user opened this screen — nothing here is prefetched, warmed by the queue,
 * or triggered by track changes elsewhere. Leaving the page drops the copy;
 * only the small bounded cache in `api/lyrics.ts` survives.
 *
 * The track is read straight from the player context rather than passed as a
 * route param, so the page can never show lyrics for a song that isn't the one
 * actually playing.
 *
 * Two presentations share this screen:
 *   - timed lyrics (LRCLib): the active line follows playback, the list
 *     auto-scrolls, and any line can be tapped to seek there;
 *   - plain lyrics (Genius / JioSaavn / Gaana): the original reader.
 * A failed request is an ERROR, not an empty result — a lookup error must not
 * masquerade as "this song has no lyrics".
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
    const currentTrack = trackRef.current;
    if (!currentTrack || !trackKey) return;
    // Catches leaving the page, switching songs, and unmount — an in-flight
    // lookup is abandoned rather than resolving into a screen nobody is on.
    const controller = new AbortController();
    getLyrics(currentTrack, controller.signal).then(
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
      ) : current?.status === 'ready' && current.payload.synced ? (
        // Keyed by track: a new song remounts the view, which resets the
        // offset, follow mode and measured line positions without an effect
        // that sets state after every track change.
        <SyncedLyrics
          key={trackKey}
          lines={current.payload.synced}
          source={current.payload.source}
        />
      ) : current?.status === 'ready' ? (
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}>
          {/* No timing for this song: say so, otherwise a reader who expected
              the karaoke view reads a still page as a broken one. */}
          <View style={styles.untimedNote}>
            <SymbolView
              name={{ ios: 'clock', android: 'schedule', web: 'schedule' }}
              size={14}
              tintColor={tc.textSecondary}
            />
            <Text style={styles.untimedText}>
              Timed lyrics aren&apos;t available for this song
            </Text>
          </View>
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
            None of the lyrics sources have this song yet.
          </Text>
        </View>
      )}
    </SafeAreaView>
  );
}

/**
 * Timed reader. Mounted per track (see the key above), so all of its local
 * state — offset, follow mode, line positions — starts fresh with each song.
 */
function SyncedLyrics({
  lines,
  source,
}: {
  lines: TimedLyricLine[];
  source: LyricsPayload['source'];
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const { currentTime } = usePlayerTransport();
  const { seek } = usePlayerActions();
  const reduceMotion = useReducedMotion();
  const [offsetMs, setOffsetMs] = useState(0);
  const [follow, setFollow] = useState(true);
  const [measured, setMeasured] = useState(false);
  const [viewportHeight, setViewportHeight] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  const lineOffsets = useRef<number[]>([]);

  const offsetLabel = `${offsetMs > 0 ? '+' : ''}${(offsetMs / 1000).toFixed(1)}s`;
  const canEarlier = offsetMs > -OFFSET_LIMIT_MS;
  const canLater = offsetMs < OFFSET_LIMIT_MS;

  /**
   * Last line whose timestamp has passed. Binary search because a sheet can
   * be hundreds of rows and this runs on every 1 Hz transport tick.
   */
  const activeIndex = useMemo(() => {
    if (lines.length === 0) return -1;
    const time = currentTime + offsetMs / 1000;
    let low = 0;
    let high = lines.length - 1;
    let found = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (lines[mid].at <= time) {
        found = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return found;
  }, [lines, currentTime, offsetMs]);

  const scrollToLine = useCallback(
    (index: number, animated: boolean) => {
      if (viewportHeight <= 0) return;
      const y = lineOffsets.current[index];
      if (y === undefined) return;
      // Park the active line about a third down, leaving the next lines
      // visible — a center-locked list makes the song feel like it is
      // scrolling past the user rather than being read.
      scrollRef.current?.scrollTo({
        y: Math.max(0, y - viewportHeight * 0.35),
        animated,
      });
    },
    [viewportHeight],
  );

  // Auto-follow while the user hasn't taken over the list. `measured` gates
  // the first scroll until every row has reported its layout, so the page
  // doesn't jump to a guessed offset and then jump again.
  useEffect(() => {
    if (!follow || !measured || activeIndex < 0) return;
    scrollToLine(activeIndex, !reduceMotion);
  }, [activeIndex, follow, measured, reduceMotion, scrollToLine]);

  const handleLineLayout = useCallback(
    (index: number, event: LayoutChangeEvent) => {
      lineOffsets.current[index] = event.nativeEvent.layout.y;
      if (index === lines.length - 1 && !measured) setMeasured(true);
    },
    [lines.length, measured],
  );

  const jumpToActive = useCallback(() => {
    if (activeIndex < 0) return;
    haptics.light();
    setFollow(true);
    scrollToLine(activeIndex, !reduceMotion);
  }, [activeIndex, reduceMotion, scrollToLine]);

  const handleLinePress = useCallback(
    (line: TimedLyricLine, index: number) => {
      haptics.light();
      seek(Math.max(0, line.at + offsetMs / 1000));
      setFollow(true);
      // Seek updates the clock on the next tick; scroll now so the tap feels
      // immediate instead of waiting a second for the highlight to catch up.
      scrollToLine(index, !reduceMotion);
    },
    [offsetMs, reduceMotion, scrollToLine, seek],
  );

  const changeOffset = useCallback((delta: number) => {
    setOffsetMs((value) =>
      Math.max(-OFFSET_LIMIT_MS, Math.min(OFFSET_LIMIT_MS, value + delta)),
    );
    setFollow(true);
    haptics.light();
  }, []);

  const handleViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    setViewportHeight((previous) => (Math.abs(previous - height) < 1 ? previous : height));
  }, []);

  return (
    <View style={styles.flex}>
      <View style={styles.toolbar}>
        <View style={styles.syncLabel}>
          <SymbolView
            name={{ ios: 'waveform', android: 'graphic_eq', web: 'graphic_eq' }}
            size={14}
            tintColor={tc.accent}
          />
          <Text style={styles.syncText}>Synced · tap a line to jump</Text>
        </View>

        <View style={styles.offsetGroup}>
          <PressableScale
            onPress={() => changeOffset(-OFFSET_STEP_MS)}
            disabled={!canEarlier}
            hitSlop={6}
            style={[styles.offsetButton, !canEarlier && styles.offsetDisabled]}
            accessibilityRole="button"
            accessibilityLabel="Lyrics earlier by half a second"
            accessibilityState={{ disabled: !canEarlier }}>
            <SymbolView
              name={{ ios: 'minus', android: 'remove', web: 'remove' }}
              size={16}
              tintColor={tc.text}
            />
          </PressableScale>

          <PressableScale
            onPress={() => {
              setOffsetMs(0);
              setFollow(true);
              haptics.light();
            }}
            hitSlop={6}
            style={styles.offsetValueButton}
            accessibilityRole="button"
            accessibilityLabel={`Lyrics offset ${offsetLabel}`}
            accessibilityHint="Resets the offset to zero">
            <Text style={styles.offsetValue}>{offsetLabel}</Text>
          </PressableScale>

          <PressableScale
            onPress={() => changeOffset(OFFSET_STEP_MS)}
            disabled={!canLater}
            hitSlop={6}
            style={[styles.offsetButton, !canLater && styles.offsetDisabled]}
            accessibilityRole="button"
            accessibilityLabel="Lyrics later by half a second"
            accessibilityState={{ disabled: !canLater }}>
            <SymbolView
              name={{ ios: 'plus', android: 'add', web: 'add' }}
              size={16}
              tintColor={tc.text}
            />
          </PressableScale>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.flex}
        contentContainerStyle={styles.syncedContent}
        showsVerticalScrollIndicator={false}
        onLayout={handleViewportLayout}
        onScrollBeginDrag={() => setFollow(false)}>
        {lines.map((line, index) => {
          const isActive = index === activeIndex;
          return (
            <PressableScale
              key={`${line.at}-${index}`}
              onPress={() => handleLinePress(line, index)}
              onLayout={(event) => handleLineLayout(index, event)}
              haptic={false}
              scaleTo={1}
              style={styles.lineRow}
              accessibilityRole="button"
              accessibilityLabel={line.text || 'Instrumental break'}
              accessibilityHint="Jumps playback to this line"
              accessibilityState={{ selected: isActive }}>
              <Text
                style={[
                  styles.line,
                  !line.text && styles.lineGap,
                  isActive && styles.lineActive,
                ]}>
                {line.text || '\u266A'}
              </Text>
            </PressableScale>
          );
        })}
        {source !== 'none' ? (
          <Text style={styles.source}>
            Synced lyrics from {LYRICS_SOURCE_LABELS[source as LyricsSource]}
          </Text>
        ) : null}
      </ScrollView>

      {!follow && activeIndex >= 0 ? (
        <View style={styles.followDock} pointerEvents="box-none">
          <PressableScale
            onPress={jumpToActive}
            style={styles.followPill}
            accessibilityRole="button"
            accessibilityLabel="Back to the current line">
            <SymbolView
              name={{
                ios: 'arrow.down.to.line',
                android: 'vertical_align_center',
                web: 'vertical_align_center',
              }}
              size={16}
              tintColor={tc.accent}
            />
            <Text style={styles.followText}>Back to current line</Text>
          </PressableScale>
        </View>
      ) : null}
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: c.bg,
  },
  flex: {
    flex: 1,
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
  untimedNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    marginBottom: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  untimedText: {
    ...type.micro,
    color: c.textSecondary,
    flexShrink: 1,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xs,
  },
  syncLabel: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  syncText: {
    ...type.micro,
    color: c.textSecondary,
    flexShrink: 1,
  },
  offsetGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs / 2,
  },
  offsetButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  offsetDisabled: {
    opacity: 0.4,
  },
  offsetValueButton: {
    minWidth: 54,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
    borderRadius: radius.pill,
  },
  offsetValue: {
    ...type.timecode,
    color: c.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  syncedContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: 140,
  },
  lineRow: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.sm,
  },
  line: {
    ...type.body,
    color: c.textSecondary,
    lineHeight: 26,
  },
  lineActive: {
    ...type.bodySemiBold,
    color: c.accent,
    lineHeight: 26,
  },
  lineGap: {
    color: c.textSecondary,
    opacity: 0.45,
  },
  followDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: spacing.lg,
    alignItems: 'center',
  },
  followPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: c.glassStrong,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    ...shadow.bubble,
  },
  followText: {
    ...type.bodySm,
    fontFamily: fonts.bodyMedium,
    color: c.text,
  },
});
