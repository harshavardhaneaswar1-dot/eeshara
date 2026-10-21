import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  FadeInDown,
  FadeOut,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EMPTY_LYRICS, getLyrics, type LyricsPayload } from '@/api/lyrics';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { colors, fonts, motion, radius, spacing, type } from '@/constants/tokens';
import { usePlayer } from '@/state/player';
import { activeLyricIndex, parseLrc, type LyricLine } from '@/utils/lrc';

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
 */
export default function LyricsScreen() {
  const { track, currentTime, seek } = usePlayer();
  // The result is stamped with the track it belongs to, so a song change
  // invalidates it without the effect ever having to reset state on the way in
  // — no cascading render, and no stale lyrics flashing for the new track.
  const [result, setResult] = useState<{ key: string; payload: LyricsPayload } | null>(null);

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
        if (!controller.signal.aborted) setResult({ key: trackKey, payload });
      },
      () => {
        if (!controller.signal.aborted) setResult({ key: trackKey, payload: EMPTY_LYRICS });
      },
    );
    return () => controller.abort();
    // trackKey only: the track object is read through the ref above, which
    // exhaustive-deps does not require as a dependency.
  }, [trackKey]);

  const payload = result?.key === trackKey ? result.payload : EMPTY_LYRICS;
  // True until this exact track's lookup lands. Never a separate flag.
  const loading = track !== null && result?.key !== trackKey;

  // Synced sources get per-line timing; everything else falls back to the
  // plain block below. Parsing memoised on the raw string so it runs once per
  // track, not once per render.
  const lines = useMemo(() => (payload.synced ? parseLrc(payload.synced) : []), [payload.synced]);
  const hasSynced = lines.length > 0;
  const activeIndex = useMemo(() => activeLyricIndex(lines, currentTime), [lines, currentTime]);

  const reduceMotion = useReducedMotion();
  const listRef = useRef<FlatList<LyricLine>>(null);
  // Auto-follow is the default but yields to the reader: any drag hands control
  // back until they tap Resume, so the page never fights a scroll.
  const [follow, setFollow] = useState(true);
  // Last line we scrolled to. Guards against re-scrolling on every status tick
  // while the highlight sits on the same line.
  const scrolledIndex = useRef(-1);
  // Index already retried after a scrollToIndex failure — the retry fires
  // once per line so a still-unmeasurable row can't loop forever.
  const retriedIndex = useRef(-1);

  useEffect(() => {
    scrolledIndex.current = -1;
    retriedIndex.current = -1;
  }, [trackKey]);

  useEffect(() => {
    if (!follow || activeIndex < 0 || activeIndex === scrolledIndex.current) return;
    scrolledIndex.current = activeIndex;
    listRef.current?.scrollToIndex({
      index: activeIndex,
      // Sit the active line a third down so the words just sung stay readable.
      viewPosition: 0.33,
      animated: !reduceMotion,
    });
  }, [activeIndex, follow, reduceMotion]);

  const resumeFollow = useCallback(() => {
    // Force the effect to re-scroll even if the highlight never moved.
    scrolledIndex.current = -1;
    setFollow(true);
  }, []);

  const handleScrollToIndexFailed = useCallback(
    (info: { index: number; averageItemLength: number }) => {
      // Virtualised lists can't measure an off-screen row yet. Land near the
      // target using the running average, then let the next tick refine it.
      // Reset the guard first — it was set before the scroll was attempted,
      // so without this a failure would never retry.
      scrolledIndex.current = -1;
      listRef.current?.scrollToOffset({
        offset: info.averageItemLength * info.index,
        animated: false,
      });
      // Retry the exact line once the offset lands near it.
      const target = info.index;
      if (retriedIndex.current === target) return;
      retriedIndex.current = target;
      setTimeout(() => {
        if (scrolledIndex.current !== -1) return;
        scrolledIndex.current = target;
        try {
          listRef.current?.scrollToIndex({
            index: target,
            viewPosition: 0.33,
            animated: false,
          });
        } catch {
          scrolledIndex.current = -1;
        }
      }, 100);
    },
    [],
  );

  const renderLine = useCallback(
    ({ item, index }: { item: LyricLine; index: number }) => (
      <LyricLineRow
        item={item}
        isActive={index === activeIndex}
        isPast={activeIndex >= 0 && index < activeIndex}
        reduceMotion={reduceMotion}
        onSeek={seek}
      />
    ),
    [activeIndex, reduceMotion, seek],
  );

  if (!track) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <ScreenHeader title="Lyrics" backLabel="Back" />
        <View style={styles.centered}>
          <Text style={styles.body}>Nothing is playing right now.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const sourceLabel =
    payload.source === 'lrclib'
      ? 'Lyrics from LRCLIB'
      : payload.source === 'jiosaavn'
        ? 'Lyrics from JioSaavn'
        : null;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader title="Lyrics" subtitle={`${track.title} · ${track.artist}`} backLabel="Back" />

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={styles.body}>Loading lyrics…</Text>
        </View>
      ) : payload.instrumental ? (
        <View style={styles.centered}>
          <Text style={styles.body}>This track is instrumental.</Text>
        </View>
      ) : hasSynced ? (
        <>
          <FlatList
            ref={listRef}
            data={lines}
            keyExtractor={(item, index) => `${item.time}-${index}`}
            renderItem={renderLine}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            // Any drag takes over from auto-follow; Resume brings it back.
            onScrollBeginDrag={() => setFollow(false)}
            onScrollToIndexFailed={handleScrollToIndexFailed}
            initialNumToRender={24}
            windowSize={9}
            ListFooterComponent={
              sourceLabel ? <Text style={styles.source}>{sourceLabel}</Text> : null
            }
          />
          {!follow && (
            <Animated.View
              style={styles.followDock}
              entering={FadeInDown.duration(motion.entrance)}
              exiting={FadeOut.duration(motion.move)}
              pointerEvents="box-none">
              <PressableScale
                onPress={resumeFollow}
                hitSlop={10}
                style={styles.followButton}
                accessibilityRole="button"
                accessibilityLabel="Resume following the song">
                <SymbolView
                  name={{ ios: 'arrow.down.circle.fill', android: 'my_location', web: 'my_location' }}
                  size={15}
                  tintColor={colors.accentInk}
                />
                <Text style={styles.followLabel}>Follow</Text>
              </PressableScale>
            </Animated.View>
          )}
        </>
      ) : payload.text ? (
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}>
          <Text style={styles.lyrics}>{payload.text}</Text>
          {sourceLabel ? <Text style={styles.source}>{sourceLabel}</Text> : null}
        </ScrollView>
      ) : (
        <View style={styles.centered}>
          <Text style={styles.body}>Coming soon.</Text>
        </View>
      )}
    </SafeAreaView>
  );
}

const LyricLineRow = memo(function LyricLineRow({
  item,
  isActive,
  isPast,
  reduceMotion,
  onSeek,
}: {
  item: LyricLine;
  isActive: boolean;
  isPast: boolean;
  reduceMotion: boolean;
  onSeek: (seconds: number) => void;
}) {
  const active = useSharedValue(isActive ? 1 : 0);

  useEffect(() => {
    active.value = reduceMotion
      ? isActive
        ? 1
        : 0
      : withTiming(isActive ? 1 : 0, { duration: motion.move });
    // active is a stable shared value — intentionally not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, reduceMotion]);

  const textStyle = useAnimatedStyle(() => ({
    opacity: 0.88 + active.value * 0.12,
    transform: [{ scale: 1 + active.value * 0.025 }],
  }));

  return (
    <PressableScale
      onPress={() => onSeek(item.time)}
      hitSlop={8}
      style={styles.line}
      accessibilityRole="button"
      accessibilityLabel={`Seek to: ${item.text}`}>
      <Animated.Text
        style={[
          styles.lineText,
          isPast && styles.lineTextPast,
          isActive && styles.lineTextActive,
          textStyle,
        ]}>
        {item.text}
      </Animated.Text>
    </PressableScale>
  );
});

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.xl,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
  },
  body: {
    ...type.bodySm,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  lyrics: {
    ...type.body,
    color: colors.text,
    lineHeight: 26,
    fontFamily: fonts.body,
  },
  listContent: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  line: {
    minHeight: 34,
    justifyContent: 'center',
    paddingVertical: spacing.xs,
  },
  lineText: {
    ...type.body,
    fontSize: 17,
    lineHeight: 24,
    fontFamily: fonts.body,
    color: colors.text,
  },
  lineTextPast: {
    color: colors.textSecondary,
  },
  lineTextActive: {
    color: colors.accent,
    fontFamily: fonts.bodySemiBold,
  },
  source: {
    ...type.micro,
    color: colors.textSecondary,
    alignSelf: 'center',
    marginTop: spacing.xl,
  },
  followDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: spacing.xl,
    alignItems: 'center',
  },
  followButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    height: 38,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  followLabel: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: colors.accentInk,
  },
});
