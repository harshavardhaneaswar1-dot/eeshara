import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  FadeInDown,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type EntryExitAnimationFunction,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Sortable from 'react-native-sortables';

import { ArtworkVisibilityProvider } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { QueueEmpty } from '@/components/queue/queue-empty';
import { QUEUE_ROW_HEIGHT, QueueRow } from '@/components/queue/queue-row';
import { colors, radius, shadow, spacing, type } from '@/constants/tokens';
import { usePlayerActions, usePlayerQueue } from '@/state/player';
import { confirm } from '@/utils/confirm';
import { haptics } from '@/utils/haptics';
import { rowArtwork } from '@/utils/thumb-artwork';
import { prefetchArtwork } from '@/utils/visible-artwork';

/** Downward travel (px) that dismisses the page. */
const DISMISS_DISTANCE = 110;
const DISMISS_SPRING = { damping: 26, stiffness: 300, mass: 0.7 } as const;

/** Gap between bordered queue cards. */
const QUEUE_ROW_GAP = 8;

/**
 * Staggered reveal on open. The player now pushes this page the instant the
 * swipe commits, so the page paints fully-formed and reads as a hard cut. The
 * cascade gives that arrival somewhere to go.
 *
 * Only the first REVEAL_COUNT rows animate — everything below is off-screen,
 * and animating all of them is exactly what made the old `itemEntering`
 * default feel slow. Wrapping each row is deliberate: Sortable's own layout
 * animations and `itemsLayoutTransitionMode` stay untouched, so reorder drags
 * can't be destabilised by a layout animation fighting the library.
 */
const REVEAL_COUNT = 12;
const REVEAL_STEP = 40;
const REVEAL_DURATION = 200;

/**
 * Sortable.Flex mounts every child it is given, so a 2,000-song playlist used
 * to create 2,000 live rows on open. Render a chunk first and let the user
 * expand; the absolute indexes stay intact because the window always starts
 * at zero and moveOrder receives the same positions.
 *
 * Kept deliberately small: every mounted row is a view tree plus a text
 * layout, and 250 of them cost measurable memory before a single image loads.
 */
const QUEUE_RENDER_CHUNK = 100;

/** Row pitch used to turn a scroll offset into a row index. */
const ROW_STRIDE = QUEUE_ROW_HEIGHT + QUEUE_ROW_GAP;

/**
 * Rows above and below the viewport that may hold real artwork. Without a cap
 * the queue flipped all 250 mounted images on at once — 250 decoded bitmaps is
 * the single largest allocation this app makes.
 */
const ART_BUFFER_ROWS = 3;

/**
 * Delete exit: fade only, fast. The library default (300ms scale+fade)
 * lingers on the slot while the list is already sliding up into it, which
 * reads as the deleted row taking too long to clear.
 */
const QUEUE_ITEM_EXITING: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 1 },
    animations: { opacity: withTiming(0, { duration: 140 }) },
  };
};

/**
 * Full-screen queue page — opened by tapping (or swiping up on) the UP NEXT
 * header of the player. Three ways out: the grabber's own drag-down, the
 * chevron, and the system back button. The header row carries its own drag
 * down too. Nothing on the list may host a gesture handler — a page-wide one
 * swallows the ScrollView's touches and the list stops moving.
 *
 * Renders the order progressively (played + current + upcoming), not just the tail:
 *   order[i]        absolute position i — tap plays that track (playAt)
 *   i < upNextIndex played, dimmed, draggable, not swipeable
 *   i === upNextIndex playing, accent tint, draggable
 *   i > upNextIndex upcoming, draggable + swipe to remove
 *
 * Drags report absolute positions straight into moveOrder — no conversion.
 * Every row's grip is live, including the current song: the playing index
 * re-anchors by object identity, so the highlight follows wherever it goes.
 * Swipe-to-remove stays upcoming-only (removing the playing song would orphan
 * the player state). No local copy of the order is kept anywhere.
 */
export default function QueueScreen() {
  const { playAt, moveOrder, removeFromQueue, clearQueue } = usePlayerActions();
  const { order, upNextIndex } = usePlayerQueue();
  // Songs after the current one — the badge counts these, not the whole list.
  const upcomingCount = Math.max(0, order.length - upNextIndex - 1);
  // Phase 1: rows mount with text + fallback art only. Phase 2 waits for the
  // staggered reveal to finish, THEN prefetches and flips real artwork in.
  // Firing earlier dumped artwork onto rows that were still fading, which read
  // as a flicker rather than a settle. (requestIdleCallback is the
  // replacement for the deprecated InteractionManager.)
  const [artworkReady, setArtworkReady] = useState(false);
  const [renderLimit, setRenderLimit] = useState(QUEUE_RENDER_CHUNK);
  // Row range allowed to hold a decoded image. Starts at the reveal window and
  // follows the scroll position; everything outside renders its note glyph.
  const [artWindow, setArtWindow] = useState({ start: 0, end: REVEAL_COUNT });
  const visibleOrder = useMemo(
    () => order.slice(0, Math.min(order.length, renderLimit)),
    [order, renderLimit],
  );
  // The reveal timer outlives an idle callback the cleanup already cancels, so
  // it needs a handle of its own — without it every reorder left a ~680ms timer
  // pending that could still flip artworkReady on an unmounted screen.
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    let cancelled = false;
    const revealMs = REVEAL_COUNT * REVEAL_STEP + REVEAL_DURATION;
    const start = requestIdleCallback(
      () => {
        if (cancelled) return;
        prefetchArtwork(order.slice(0, REVEAL_COUNT).map((item) => rowArtwork(item.artwork)));
        // Let the prefetch land (or time out) before mounting real artwork.
        revealTimerRef.current = setTimeout(() => {
          revealTimerRef.current = null;
          if (!cancelled) setArtworkReady(true);
        }, revealMs);
      },
      { timeout: 600 },
    );
    return () => {
      cancelled = true;
      cancelIdleCallback(start);
      if (revealTimerRef.current !== null) {
        clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
    };
  }, [order]);
  const dragY = useSharedValue(0);
  // Sortable auto-scroll drives our scroll view, so it needs an animated ref.
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  // Sortable.Flex measures each child and lays it out at its measured width
  // (default alignItems is flex-start, not stretch). A percentage width
  // resolves against the content-sized measuring parent, so rows came out at
  // content width — narrow cards, durations pushed out. An explicit numeric
  // width measures identically for every row. It mirrors the Flex's own
  // horizontal padding so cards align edge to edge.
  const rowWidth = Math.max(0, windowWidth - spacing.sm * 2);
  // One shared slot style for every row: a fresh array per row per render
  // gives the native side a new style object to diff on every queue change.
  const slotStyle = useMemo(
    () => [styles.sortableRow, { width: rowWidth }],
    [rowWidth],
  );

  // Turning a scroll offset into a row range is cheap arithmetic; the state
  // update bails out (same object) unless the range actually moved a row, so
  // scrolling does not re-render the list. Only the handful of rows that enter
  // or leave the buffer re-render, and only those rows mount an <Image>.
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const first = Math.max(
        0,
        Math.floor(event.nativeEvent.contentOffset.y / ROW_STRIDE) - ART_BUFFER_ROWS,
      );
      const end = first + Math.ceil(windowHeight / ROW_STRIDE) + ART_BUFFER_ROWS * 2;
      setArtWindow((prev) => (prev.start === first && prev.end === end ? prev : { start: first, end }));
    },
    [windowHeight],
  );

  const close = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/player');
    }
  }, []);

  // `Alert.alert` is a no-op on web, so the shared helper picks window.confirm
  // there. Playback is stopped by clearQueue, which is why this confirms first.
  const handleClear = useCallback(async () => {
    if (order.length === 0) return;
    const ok = await confirm({
      title: 'Clear queue?',
      message: 'This removes every song from the queue. Playback stops.',
      confirmLabel: 'Clear',
      destructive: true,
    });
    if (!ok) return;
    haptics.medium();
    clearQueue();
  }, [clearQueue, order.length]);

  const dismissGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([10, 10])
        .failOffsetX([-24, 24])
        .onUpdate((e) => {
          'worklet';
          if (e.translationY > 0) dragY.value = e.translationY;
        })
        .onEnd((e) => {
          'worklet';
          if (e.translationY > DISMISS_DISTANCE || e.velocityY > 900) {
            dragY.value = withSpring(600, { damping: 30, stiffness: 400 });
            close();
          } else {
            dragY.value = withSpring(0, DISMISS_SPRING);
          }
        })
        .runOnJS(true),
    // dragY is a shared value — stable by nature, never a rebuild trigger.
    // Listing it here also makes the immutability lint treat it as frozen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [close],
  );

  // Header drag-down — the same dismissal as the grabber, on a much bigger
  // target. A plain Pan is deliberate here: the header doesn't scroll, so a
  // downward drag inside it can never be wanted by anything else. (An earlier
  // attempt wrapped the whole page in a Manual gesture gated on scroll
  // position — but a handler that size swallows the list's touches and the
  // ScrollView stops moving. Nothing above the list may host a gesture.)
  const headerDismissGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([10, 10])
        .failOffsetX([-24, 24])
        .onUpdate((e) => {
          'worklet';
          if (e.translationY > 0) dragY.value = e.translationY;
        })
        .onEnd((e) => {
          'worklet';
          if (e.translationY > DISMISS_DISTANCE || e.velocityY > 900) {
            dragY.value = withSpring(600, { damping: 30, stiffness: 400 });
            close();
          } else {
            dragY.value = withSpring(0, DISMISS_SPRING);
          }
        })
        .runOnJS(true),
    // close is stable; dragY is a shared value, stable by nature.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [close],
  );

  const containerStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.value }],
  }));

  return (
    <ArtworkVisibilityProvider>
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <Animated.View style={[styles.flex, containerStyle]}>
        <GestureDetector gesture={dismissGesture}>
          <View style={styles.handleZone} accessibilityLabel="Drag down to close queue">
            <View style={styles.grabber} />
          </View>
        </GestureDetector>

        <GestureDetector gesture={headerDismissGesture}>
          <View style={styles.header}>
          <Text style={styles.title} accessibilityRole="header">
            UP NEXT
          </Text>
          {upcomingCount > 0 && (
            <View style={styles.countBadge}>
              <Text style={styles.count}>{upcomingCount}</Text>
            </View>
          )}
          <View style={styles.headerSpacer} />
          <PressableScale
            onPress={close}
            hitSlop={12}
            style={styles.closeButton}
            accessibilityRole="button"
            accessibilityLabel="Close queue">
            <SymbolView
              name={{ ios: 'chevron.down', android: 'keyboard_arrow_down', web: 'expand_more' }}
              size={22}
              tintColor={colors.text}
            />
          </PressableScale>
          </View>
        </GestureDetector>

        {order.length === 0 ? (
          <GestureDetector gesture={headerDismissGesture}>
            <QueueEmpty />
          </GestureDetector>
        ) : (
          <Animated.ScrollView
            ref={scrollRef}
            onScroll={handleScroll}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            contentContainerStyle={styles.listContent}>
            {/* Children ARE the items — Sortable.Flex has no data/renderItem.
                So the order of these children is `order`, which makes
                fromIndex/toIndex absolute positions handed straight to
                moveOrder — no conversion. */}
            <Sortable.Flex
              flexDirection="column"
              width="fill"
              // Gaps add real height — without accounting for them the last
              // row clips once rowGap separates the cards.
              height={
                visibleOrder.length * QUEUE_ROW_HEIGHT +
                Math.max(0, visibleOrder.length - 1) * QUEUE_ROW_GAP
              }
              rowGap={QUEUE_ROW_GAP}
              paddingHorizontal={spacing.sm}
              // Makes Sortable.Handle the only thing that can start a drag, so
              // the row's tap-to-play is never stolen.
              customHandle
              strategy="insert"
              // Auto-scroll needs our scrollable's animated ref.
              scrollableRef={scrollRef}
              autoScrollEnabled
              autoScrollDirection="vertical"
              activeItemScale={1.02}
              // No mount cascade: the default entering scales+fades every
              // row over 300ms, so opening the page felt slow while 20+
              // rows settled. Rows render instantly; the fast delete fade
              // below is untouched.
              itemEntering={null}
              itemExiting={QUEUE_ITEM_EXITING}
              itemsLayoutTransitionMode="all"
              onDragStart={() => haptics.light()}
              onDragEnd={({ fromIndex, toIndex }) => {
                haptics.medium();
                // Absolute positions straight in — every row moves, the
                // highlight follows by object identity.
                moveOrder(fromIndex, toIndex);
              }}>
              {visibleOrder.map((item, index) => {
                const isCurrent = index === upNextIndex;
                const isPlayed = index < upNextIndex;
                const isUpcoming = !isPlayed && !isCurrent;
                return (
                  <View key={item.id} style={slotStyle}>
                    {/* Rows past the reveal window mount plain — they're off
                        screen and animating them is wasted work. Rows are keyed
                        by track id, so a reorder or delete re-renders rather
                        than remounts and never replays the cascade. */}
                    <Animated.View
                      style={styles.rowReveal}
                      entering={
                        index < REVEAL_COUNT
                          ? FadeInDown.delay(index * REVEAL_STEP).duration(REVEAL_DURATION)
                          : undefined
                      }>
                      <QueueRow
                        track={item}
                        swipeable={isUpcoming}
                        artEnabled={
                          artworkReady && index >= artWindow.start && index < artWindow.end
                        }
                        // Both callbacks and `track` stay identical through
                        // queue mutations (positions resolve by id inside the
                        // player), so memo skips every row a delete didn't
                        // actually change — no full-list re-render on removal.
                        onPlay={playAt}
                        onRemove={removeFromQueue}
                        isCurrent={isCurrent}
                        isPlayed={isPlayed}
                      />
                    </Animated.View>
                  </View>
                );
              })}
            </Sortable.Flex>

            <View style={styles.footer}>
              {order.length > visibleOrder.length && (
                <PressableScale
                  onPress={() => {
                    haptics.light();
                    setRenderLimit((limit) =>
                      Math.min(order.length, limit + QUEUE_RENDER_CHUNK),
                    );
                  }}
                  style={styles.showMoreButton}
                  accessibilityRole="button"
                  accessibilityLabel={`Show more queue songs, ${order.length - visibleOrder.length} remaining`}>
                  <Text style={styles.showMoreText}>
                    Show {Math.min(QUEUE_RENDER_CHUNK, order.length - visibleOrder.length)} more
                  </Text>
                </PressableScale>
              )}
              <PressableScale
                onPress={() => {
                  void handleClear();
                }}
                hitSlop={8}
                style={styles.clearButton}
                accessibilityRole="button"
                accessibilityLabel="Clear queue"
                accessibilityHint="Asks for confirmation before removing all songs">
                <SymbolView
                  name={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }}
                  size={15}
                  tintColor={colors.danger}
                />
                <Text style={styles.clearText}>Clear queue</Text>
              </PressableScale>
            </View>
          </Animated.ScrollView>
        )}
      </Animated.View>
      </SafeAreaView>
    </ArtworkVisibilityProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  flex: {
    flex: 1,
  },
  rowReveal: {
    // Fills the fixed-height slot so the Sortable measurement is unchanged —
    // the reveal animates transform/opacity, never layout.
    flex: 1,
  },
  handleZone: {
    alignItems: 'center',
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  grabber: {
    width: 36,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: colors.surfaceRaised,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  title: {
    ...type.heading,
    color: colors.text,
    letterSpacing: 1.2,
  },
  countBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  count: {
    ...type.micro,
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  headerSpacer: {
    flex: 1,
  },
  closeButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.glassStrong,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    ...shadow.bubble,
  },
  listContent: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.xl,
  },
  sortableRow: {
    height: QUEUE_ROW_HEIGHT,
    // Without an explicit width the wrapper sizes to its content, so rows
    // with short titles render narrow and long ones push duration/grip out.
    width: '100%',
  },
  footer: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.lg,
  },
  showMoreButton: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.glass,
  },
  showMoreText: {
    ...type.label,
    color: colors.accent,
  },
  clearButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
  },
  clearText: {
    ...type.label,
    color: colors.danger,
  },
});