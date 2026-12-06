import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type ScrollViewInstance,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import {
  getLyrics,
  LYRICS_SOURCE_LABELS,
  type LyricsPayload,
  type LyricsSource,
} from '@/api/lyrics';
import type { TimedLyricLine } from '@/api/lrclib';
import { PressableScale } from '@/components/pressable-scale';
import { control, fonts, opacity, radius, shadow, spacing, type } from '@/constants/tokens';
import { usePlayerActions, usePlayerTrack, usePlayerTransport } from '@/state/player';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';

const SKELETON_WIDTHS = ['92%', '76%', '85%', '63%', '88%', '71%', '90%', '58%', '82%'] as const;

/**
 * Lyric-shaped loading placeholder: a column of staggered lines instead of a
 * lone spinner in the middle of a blank panel. Pulses gently, and holds still
 * under reduced motion.
 */
function LyricsSkeleton() {
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();
  const pulse = useSharedValue(0.45);

  useEffect(() => {
    if (reduceMotion) {
      pulse.value = 0.6;
      return;
    }
    pulse.value = withRepeat(
      withSequence(
        withTiming(0.85, { duration: 720, easing: Easing.inOut(Easing.quad) }),
        withTiming(0.45, { duration: 720, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      true,
    );
    return () => {
      pulse.value = 0.45;
    };
  }, [pulse, reduceMotion]);

  const pulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

  return (
    <View style={styles.skeletonWrap} accessibilityLabel="Loading lyrics" accessibilityRole="progressbar">
      <Text style={styles.skeletonLabel}>Loading lyrics…</Text>
      <Animated.View style={[styles.skeletonLines, pulseStyle]} accessibilityElementsHidden>
        {SKELETON_WIDTHS.map((width, index) => (
          <View key={index} style={[styles.skeletonLine, { width }]} />
        ))}
      </Animated.View>
    </View>
  );
}

type LyricsState =
  | { key: string; status: 'ready'; payload: LyricsPayload }
  | { key: string; status: 'empty' }
  | { key: string; status: 'error' };

/** Fine enough to correct a drifting sheet without a slider. */
const OFFSET_STEP_MS = 500;
const OFFSET_LIMIT_MS = 3000;
/** Strong ease-out: motion starts immediately and settles without a bounce. */
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
/** The current line parks at the exact middle of the box while following. */
const ACTIVE_LINE_ANCHOR = 0.5;

/**
 * Lyrics living inside the full-screen player.
 *
 * Mounted over the artwork/metadata slot while the player is in lyrics mode,
 * so the page keeps its own background and the transport below stays put.
 * Timed sheets behave exactly like the old standalone reader: the current
 * line is bright, the list follows it, and every line is a seek target. All
 * of the highlight motion runs in Reanimated worklets — the 1 Hz playback
 * tick never triggers a line render.
 *
 * The parent keys this component by track, so a song change remounts it and
 * offset, follow mode and measured line positions start fresh.
 */
export function LyricsPanel() {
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
    // Catches unmount, switching songs, and closing lyrics mode — an
    // in-flight lookup is abandoned rather than resolving into a panel
    // nobody is looking at.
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
      <View style={styles.centered}>
        <Text style={styles.stateBody}>Nothing is playing right now.</Text>
      </View>
    );
  }

  if (loading) {
    return <LyricsSkeleton />;
  }

  if (current?.status === 'ready' && current.payload.synced) {
    return (
      <SyncedLines
        lines={current.payload.synced}
        source={current.payload.source}
        styles={styles}
      />
    );
  }

  if (current?.status === 'ready') {
    return (
      <View style={styles.flex}>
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
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.plainContent}
          showsVerticalScrollIndicator={false}>
          <Text style={styles.plainText} selectable accessibilityLiveRegion="polite">
            {current.payload.text}
          </Text>
          {current.payload.source !== 'none' ? (
            <Text style={styles.source}>
              Lyrics from {LYRICS_SOURCE_LABELS[current.payload.source]}
            </Text>
          ) : null}
        </ScrollView>
      </View>
    );
  }

  if (current?.status === 'error') {
    return (
      <View style={styles.centered}>
        <Text style={styles.stateTitle} accessibilityRole="header">
          Couldn&apos;t load lyrics
        </Text>
        <Text style={styles.stateBody}>
          The lyrics service didn&apos;t respond. Check your connection and try again.
        </Text>
        <PressableScale
          onPress={() => setRetryToken((token) => token + 1)}
          style={styles.retry}
          accessibilityRole="button"
          accessibilityLabel="Try loading lyrics again">
          <Text style={styles.retryText}>Try again</Text>
        </PressableScale>
      </View>
    );
  }

  return (
    <View style={styles.centered}>
      <Text style={styles.stateTitle} accessibilityRole="header">
        No lyrics for this track
      </Text>
      <Text style={styles.stateBody}>None of the lyrics sources have this song yet.</Text>
    </View>
  );
}

/**
 * Timed reader. The slot's height comes from the player's layout, so the
 * scroll viewport is simply whatever space the panel is given.
 */
function SyncedLines({
  lines,
  source,
  styles,
}: {
  lines: TimedLyricLine[];
  source: LyricsPayload['source'];
  styles: ReturnType<typeof stylesFactory>;
}) {
  const tc = useThemedColors();
  const { currentTime } = usePlayerTransport();
  const { seek } = usePlayerActions();
  const reduceMotion = useReducedMotion();
  const [offsetMs, setOffsetMs] = useState(0);
  const [follow, setFollow] = useState(true);
  const [measured, setMeasured] = useState(false);
  const [offsetOpen, setOffsetOpen] = useState(false);
  const [viewportHeight, setViewportHeight] = useState(0);
  const scrollRef = useRef<ScrollViewInstance>(null);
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

  // The UI-thread copy of the highlight. Lines animate from this shared value,
  // so a clock tick re-renders the screen but never a single lyric line.
  const activeIndexSV = useSharedValue(activeIndex);
  useEffect(() => {
    activeIndexSV.set(activeIndex);
  }, [activeIndex, activeIndexSV]);

  const scrollToLine = useCallback(
    (index: number, animated: boolean) => {
      if (viewportHeight <= 0) return;
      const y = lineOffsets.current[index];
      if (y === undefined) return;
      // Park the active line just above the middle, leaving the next lines
      // visible — a centre-locked list feels like text scrolling past the
      // reader instead of a page being followed.
      scrollRef.current?.scrollTo({
        y: Math.max(0, y - viewportHeight * ACTIVE_LINE_ANCHOR),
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
    (index: number) => {
      const line = lines[index];
      if (!line) return;
      haptics.light();
      seek(Math.max(0, line.at + offsetMs / 1000));
      setFollow(true);
      // Seek updates the clock on the next tick; scroll now so the tap feels
      // immediate instead of waiting a second for the highlight to catch up.
      scrollToLine(index, !reduceMotion);
    },
    [lines, offsetMs, reduceMotion, scrollToLine, seek],
  );

  const changeOffset = useCallback((delta: number) => {
    setOffsetMs((value) =>
      Math.max(-OFFSET_LIMIT_MS, Math.min(OFFSET_LIMIT_MS, value + delta)),
    );
    setFollow(true);
    haptics.light();
  }, []);

  const resetOffset = useCallback(() => {
    setOffsetMs(0);
    setFollow(true);
    haptics.light();
  }, []);

  const handleViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    setViewportHeight((previous) => (Math.abs(previous - height) < 1 ? previous : height));
  }, []);

  const offsetPill = (
    <PressableScale
      onPress={() => {
        haptics.light();
        setOffsetOpen((open) => !open);
      }}
      hitSlop={6}
      style={[styles.offsetPill, (offsetOpen || offsetMs !== 0) && styles.offsetPillActive]}
      accessibilityRole="button"
      accessibilityLabel="Adjust lyrics timing"
      accessibilityState={{ expanded: offsetOpen }}>
      <SymbolView
        name={{ ios: 'slider.horizontal.3', android: 'tune', web: 'tune' }}
        size={15}
        tintColor={offsetMs !== 0 ? tc.accent : tc.textSecondary}
      />
      {offsetMs !== 0 ? <Text style={styles.offsetPillText}>{offsetLabel}</Text> : null}
    </PressableScale>
  );

  return (
    <View style={styles.flex}>
      {/* Slim control row above the sheet: only the timing pill lives here,
          right-aligned, so the lyric lines own the rest of the slot. */}
      <View style={styles.panelTop}>{offsetPill}</View>

      {offsetOpen ? (
        <View style={styles.offsetBar}>
          <PressableScale
            onPress={() => changeOffset(-OFFSET_STEP_MS)}
            disabled={!canEarlier}
            hitSlop={6}
            style={[styles.offsetStep, !canEarlier && styles.offsetDisabled]}
            accessibilityRole="button"
            accessibilityLabel="Lyrics earlier by half a second"
            accessibilityState={{ disabled: !canEarlier }}>
            <SymbolView
              name={{ ios: 'minus', android: 'remove', web: 'remove' }}
              size={15}
              tintColor={tc.text}
            />
          </PressableScale>

          <PressableScale
            onPress={resetOffset}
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
            style={[styles.offsetStep, !canLater && styles.offsetDisabled]}
            accessibilityRole="button"
            accessibilityLabel="Lyrics later by half a second"
            accessibilityState={{ disabled: !canLater }}>
            <SymbolView
              name={{ ios: 'plus', android: 'add', web: 'add' }}
              size={15}
              tintColor={tc.text}
            />
          </PressableScale>

          {offsetMs !== 0 ? (
            <PressableScale
              onPress={resetOffset}
              hitSlop={6}
              style={styles.offsetResetButton}
              accessibilityRole="button"
              accessibilityLabel="Reset lyrics timing">
              <Text style={styles.offsetReset}>Reset</Text>
            </PressableScale>
          ) : (
            <Text style={styles.offsetHint}>Timing</Text>
          )}
        </View>
      ) : null}

      <ScrollView
        ref={scrollRef}
        style={styles.flex}
        contentContainerStyle={styles.syncedContent}
        showsVerticalScrollIndicator={false}
        onLayout={handleViewportLayout}
        onScrollBeginDrag={() => setFollow(false)}>
        {lines.map((line, index) => (
          <LyricLine
            key={`${line.at}-${index}`}
            index={index}
            text={line.text}
            activeIndex={activeIndexSV}
            reduced={reduceMotion}
            styles={styles}
            onSeek={handleLinePress}
            onLineLayout={handleLineLayout}
          />
        ))}
        {source !== 'none' ? (
          <Text style={styles.source}>
            Synced by {LYRICS_SOURCE_LABELS[source as LyricsSource]}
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
              size={15}
              tintColor={tc.accent}
            />
            <Text style={styles.followText}>Back to current line</Text>
          </PressableScale>
        </View>
      ) : null}
    </View>
  );
}

type LyricLineProps = {
  index: number;
  text: string;
  activeIndex: SharedValue<number>;
  reduced: boolean;
  styles: ReturnType<typeof stylesFactory>;
  onSeek: (index: number) => void;
  onLineLayout: (index: number, event: LayoutChangeEvent) => void;
};

/**
 * One timed line.
 *
 * Memoised and driven by a shared active index: when the clock advances, the
 * parent re-renders but every line's props stay identical, and each line's
 * opacity/scale is animated on the UI thread instead of through React.
 */
const LyricLine = memo(function LyricLine({
  index,
  text,
  activeIndex,
  reduced,
  styles,
  onSeek,
  onLineLayout,
}: LyricLineProps) {
  const animatedStyle = useAnimatedStyle(() => {
    const distance = Math.abs(index - activeIndex.get());
    const isActive = distance === 0;
    // Bright current line, two soft neighbours, then a quiet backdrop. The
    // song's own words stay readable without competing with the active row.
    const targetOpacity = isActive ? 1 : distance === 1 ? 0.52 : distance === 2 ? 0.3 : 0.16;
    const targetScale = reduced ? 1 : isActive ? 1.02 : distance === 1 ? 0.99 : 0.975;
    const duration = reduced ? 120 : 320;
    return {
      opacity: withTiming(targetOpacity, { duration, easing: EASE_OUT }),
      transform: [{ scale: withTiming(targetScale, { duration, easing: EASE_OUT }) }],
    };
  }, [index, activeIndex, reduced]);

  return (
    <Pressable
      onPress={() => onSeek(index)}
      onLayout={(event) => onLineLayout(index, event)}
      style={({ pressed }) => [styles.lineRow, pressed && styles.lineRowPressed]}
      accessibilityRole="button"
      accessibilityLabel={text || 'Instrumental break'}
      accessibilityHint="Jumps playback to this line">
      <Animated.Text
        maxFontSizeMultiplier={1.3}
        style={[styles.line, !text && styles.lineGap, animatedStyle]}>
        {text || '\u266A'}
      </Animated.Text>
    </Pressable>
  );
});

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    flex: {
      flex: 1,
    },
    panelTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      paddingHorizontal: spacing.md,
      paddingTop: spacing.xs,
      paddingBottom: spacing.xs,
    },
    offsetPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      minWidth: control.touch,
      height: control.touch,
      paddingHorizontal: spacing.sm,
      borderRadius: radius.pill,
      backgroundColor: c.glass,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    offsetPillActive: {
      backgroundColor: c.accentSoft,
      borderColor: c.accentBorder,
    },
    offsetPillText: {
      ...type.micro,
      color: c.accent,
      fontVariant: ['tabular-nums'],
    },
    offsetBar: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-end',
      gap: spacing.xs,
      marginHorizontal: spacing.md,
      marginBottom: spacing.sm,
      padding: spacing.xs,
      borderRadius: radius.pill,
      backgroundColor: c.surface3,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
      ...shadow.bubble,
    },
    offsetStep: {
      width: control.touch,
      height: control.touch,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.pill,
    },
    offsetDisabled: {
      opacity: opacity.disabled,
    },
    offsetValueButton: {
      minWidth: 56,
      height: control.touch,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.xs,
      borderRadius: radius.pill,
    },
    offsetValue: {
      ...type.timecode,
      color: c.text,
      fontVariant: ['tabular-nums'],
    },
    offsetResetButton: {
      height: control.touch,
      justifyContent: 'center',
      paddingHorizontal: spacing.sm,
      borderRadius: radius.pill,
    },
    offsetReset: {
      ...type.caption,
      color: c.accent,
    },
    offsetHint: {
      ...type.micro,
      color: c.textSecondary,
      paddingHorizontal: spacing.sm,
    },
    syncedContent: {
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.xs,
      paddingBottom: 110,
    },
    lineRow: {
      minHeight: control.touch,
      justifyContent: 'center',
      paddingVertical: spacing.xs,
      borderRadius: radius.sm,
    },
    lineRowPressed: {
      backgroundColor: c.glassWeak,
    },
    line: {
      ...type.lyric,
      color: c.text,
      // Scale grows the line to the right instead of pulling its left edge
      // off the gutter, which is what keeps the page left-aligned.
      transformOrigin: 'left center',
    },
    lineGap: {
      ...type.body,
      color: c.textSecondary,
      letterSpacing: 0,
    },
    plainContent: {
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.sm,
      paddingBottom: spacing.xl,
    },
    plainText: {
      ...type.lyricPlain,
      color: c.text,
    },
    skeletonWrap: {
      flex: 1,
      gap: spacing.lg,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.xl,
    },
    skeletonLabel: {
      ...type.overline,
      color: c.textSecondary,
      textTransform: 'uppercase',
    },
    skeletonLines: {
      gap: spacing.md,
    },
    skeletonLine: {
      height: 18,
      borderRadius: radius.xs,
      backgroundColor: c.surface3,
    },
    centered: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
    },
    stateTitle: {
      ...type.heading,
      color: c.text,
      textAlign: 'center',
    },
    stateBody: {
      ...type.bodySm,
      color: c.textSecondary,
      textAlign: 'center',
      maxWidth: 300,
    },
    retry: {
      minHeight: control.touch,
      justifyContent: 'center',
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      borderRadius: radius.pill,
      backgroundColor: c.glass,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    retryText: {
      ...type.bodySm,
      fontFamily: fonts.bodyMedium,
      color: c.text,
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
      marginHorizontal: spacing.lg,
      marginTop: spacing.xs,
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.xs,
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
    followDock: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: spacing.md,
      alignItems: 'center',
    },
    followPill: {
      minHeight: control.touch,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.pill,
      backgroundColor: c.surface3,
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
