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

import type { Track } from '@/api/types';
import { ArtworkVisibilityProvider } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { QueueEmpty } from '@/components/queue/queue-empty';
import { QUEUE_ROW_HEIGHT, QueueRow } from '@/components/queue/queue-row';
import { useToast } from '@/components/toast';
import { radius, shadow, spacing, type } from '@/constants/tokens';
import { usePlayerActions, usePlayerQueue } from '@/state/player';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { confirm } from '@/utils/confirm';
import { haptics } from '@/utils/haptics';
import { rowArtwork } from '@/utils/thumb-artwork';
import { prefetchArtwork } from '@/utils/visible-artwork';

/** Downward travel (px) that dismisses the page. */
const DISMISS_DISTANCE = 110;
const DISMISS_SPRING = { damping: 26, stiffness: 300, mass: 0.7 } as const;

/** Gap between queue tiles. */
const QUEUE_ROW_GAP = 8;

/**
 * Staggered reveal on open. The player pushes this page the instant the swipe
 * commits, so the page paints fully-formed and reads as a hard cut. The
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

function queueSummary(count: number, seconds: number): string {
  if (count === 0) return 'No songs in the queue';
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `${count} ${count === 1 ? 'song' : 'songs'}, ${minutes} ${
    minutes === 1 ? 'minute' : 'minutes'
  }`;
}

/**
 * Full-screen queue page — opened by tapping (or swiping up on) the UP NEXT
 * header of the player. Three ways out: the grabber's own drag-down, the
 * chevron, and the system back button. The header row carries its own drag
 * down too. Nothing on the list may host a gesture handler — a page-wide one
 * swallows the ScrollView's touches and the list stops moving.
 *
 * The page is one flat play order:
 *   - every song is listed, played songs included, numbered from 1;
 *   - no row is highlighted, pinned or otherwise promoted;
 *   - dragging reports an absolute order position straight to moveOrder;
 *   - only songs after the current one can be swiped away — the player
 *     refuses to orphan playback by removing history or the playing song;
 *   - clearing asks first, then trims the order back to the playing song.
 */
export default function QueueScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const { playAt, moveOrder, removeFromQueue, restoreToQueue, clearQueue } = usePlayerActions();
  const toast = useToast();
  const { order, upNextIndex } = usePlayerQueue();
  const orderSeconds = useMemo(
    () => order.reduce((total, item) => total + item.duration, 0),
    [order],
  );
  const subtitle =
    order.length === 0 ? 'Nothing queued yet' : queueSummary(order.length, orderSeconds);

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
  // horizontal padding so tiles align edge to edge.
  const rowWidth = Math.max(0, windowWidth - spacing.lg * 2);
  // One shared slot style for every row: a fresh array per row per render
  // gives the native side a new style object to diff on every queue change.
  const slotStyle = useMemo(
    () => [styles.sortableRow, { width: rowWidth }],
    [rowWidth, styles.sortableRow],
  );
  // Swipe action panel: 45% of the row card, so it scales with the viewport.
  const actionWidth = Math.round(rowWidth * 0.45);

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

  // The queue is always a modal, so dismiss it as a modal. `canGoBack()` can
  // report true while the GO_BACK lands on a nested navigator that has nothing
  // to pop, which left the chevron feeling dead. `canDismiss()` asks the modal
  // stack itself; if the route was opened cold (deep link) there is nothing to
  // dismiss, so fall back to the app's landing tab (the full player is
  // archived for now — it owned this fallback before the archive).
  const close = useCallback(() => {
    if (router.canDismiss()) {
      router.dismiss();
    } else {
      router.replace('/home');
    }
  }, []);

  // Swipe removal commits immediately and then offers Undo — the deliberate
  // trade: a queue edit should feel instant, and a 7 s window covers the
  // mistake. The player hands back the removed index so Undo restores the
  // original slot instead of appending to the tail. The committing row fires
  // the haptic; Undo gets a light one of its own.
  const handleRemove = useCallback(
    (track: Track) => {
      const at = removeFromQueue(track);
      if (at === null) return;
      toast(`Removed ${track.title}`, {
        tone: 'warning',
        action: {
          label: 'Undo',
          onPress: () => {
            if (restoreToQueue(track, at)) haptics.light();
          },
        },
      });
    },
    [removeFromQueue, restoreToQueue, toast],
  );

  // `Alert.alert` is a no-op on web, so the shared helper picks window.confirm
  // there. clearQueue keeps the playing song, which is why this confirms first.
  const handleClear = useCallback(async () => {
    if (order.length === 0) return;
    const ok = await confirm({
      title: 'Clear queue?',
      message: 'This removes every song except the one playing.',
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

          {/* The pan owns the title block only. It used to wrap the whole
              header, button included, and a handler sitting over a Pressable
              can hold the touch long enough that the chevron never sees a
              press — the page ends up with no working close button. The
              player's header keeps its controls outside the gesture for the
              same reason; this one now does too. */}
          <View style={styles.header}>
            <GestureDetector gesture={headerDismissGesture}>
              <View style={styles.headerText}>
                <Text style={styles.title} accessibilityRole="header">
                  Queue
                </Text>
                <Text numberOfLines={1} style={styles.subtitle}>
                  {subtitle}
                </Text>
              </View>
            </GestureDetector>
            <PressableScale
              onPress={close}
              hitSlop={12}
              style={styles.closeButton}
              accessibilityRole="button"
              accessibilityLabel="Close queue"
              accessibilityHint="Returns to the player">
              <SymbolView
                name={{ ios: 'chevron.down', android: 'keyboard_arrow_down', web: 'expand_more' }}
                size={22}
                tintColor={tc.text}
              />
            </PressableScale>
          </View>

          {order.length === 0 ? (
            <GestureDetector gesture={headerDismissGesture}>
              <QueueEmpty />
            </GestureDetector>
          ) : (
            <Animated.ScrollView
              ref={scrollRef}
              style={styles.flex}
              onScroll={handleScroll}
              showsVerticalScrollIndicator={false}
              scrollEventThrottle={16}
              contentContainerStyle={styles.listContent}>
              <View style={styles.sectionRow}>
                <Text style={styles.sectionTitle}>Play order</Text>
              </View>

              {/* Children ARE the items — Sortable.Flex has no data/renderItem.
                  The order of these children is the play order, and dragged
                  indexes are already absolute order positions. */}
              <Sortable.Flex
                flexDirection="column"
                // Wrap is the library default; in a fixed-height vertical
                // queue it can spill the last row into an off-screen second
                // column when measurement drifts by a pixel.
                flexWrap="nowrap"
                width="fill"
                // Gaps add real height — without accounting for them the last
                // row clips once rowGap separates the tiles.
                height={
                  visibleOrder.length * QUEUE_ROW_HEIGHT +
                  Math.max(0, visibleOrder.length - 1) * QUEUE_ROW_GAP
                }
                rowGap={QUEUE_ROW_GAP}
                paddingHorizontal={spacing.lg}
                // Makes Sortable.Handle the only thing that can start a drag,
                // so the row's tap-to-play is never stolen.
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
                  moveOrder(fromIndex, toIndex);
                }}>
                {visibleOrder.map((item, index) => (
                  <View key={item.id} style={slotStyle}>
                    {/* Rows past the reveal window mount plain — they're
                        off screen and animating them is wasted work. Rows
                        are keyed by track id, so a reorder or delete
                        re-renders rather than remounts and never replays
                        the cascade. */}
                    <Animated.View
                      style={styles.rowReveal}
                      entering={
                        index < REVEAL_COUNT
                          ? FadeInDown.delay(index * REVEAL_STEP).duration(REVEAL_DURATION)
                          : undefined
                      }>
                      <QueueRow
                        track={item}
                        position={index}
                        displayIndex={index + 1}
                        total={order.length}
                        removable={index > upNextIndex}
                        isCurrent={index === upNextIndex}
                        actionWidth={actionWidth}
                        nextSlot={upNextIndex + 1}
                        artEnabled={
                          artworkReady && index >= artWindow.start && index < artWindow.end
                        }
                        onPlay={playAt}
                        onRemove={handleRemove}
                        onMove={moveOrder}
                      />
                    </Animated.View>
                  </View>
                ))}
              </Sortable.Flex>

              <View style={styles.footer}>
                <Text style={styles.hint}>
                  Drag the handle to reorder. Swipe an upcoming song to remove it.
                </Text>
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
                    accessibilityLabel={`Show more queue songs, ${
                      order.length - visibleOrder.length
                    } remaining`}>
                    <Text style={styles.showMoreText}>
                      Show {Math.min(QUEUE_RENDER_CHUNK, order.length - visibleOrder.length)}{' '}
                      more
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
                  accessibilityHint="Asks for confirmation before removing the other songs">
                  <SymbolView
                    name={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }}
                    size={15}
                    tintColor={tc.danger}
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

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: c.bg,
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
    width: 40,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: c.surfaceRaised,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.md,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    ...type.displayLg,
    color: c.text,
  },
  subtitle: {
    ...type.bodySm,
    color: c.textSecondary,
    marginTop: 1,
  },
  closeButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: c.glassStrong,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    ...shadow.bubble,
  },
  listContent: {
    paddingBottom: spacing.xl,
  },
  sectionRow: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
  },
  sectionTitle: {
    ...type.caption,
    color: c.textSecondary,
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
  hint: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
    paddingHorizontal: spacing.xl,
  },
  showMoreButton: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.glass,
  },
  showMoreText: {
    ...type.label,
    color: c.accent,
  },
  clearButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: c.dangerSoft,
    borderWidth: 1,
    borderColor: c.dangerBorder,
  },
  clearText: {
    ...type.label,
    color: c.danger,
  },
});
