import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Track } from '@/api/types';
import { ArtworkVisibilityProvider } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { QueueEmpty } from '@/components/queue/queue-empty';
import { QueuePage } from '@/components/queue/queue-page';
import { useToast } from '@/components/toast';
import { radius, shadow, spacing, type } from '@/constants/tokens';
import { usePlayerActions, usePlayerQueue } from '@/state/player';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { confirm } from '@/utils/confirm';
import { haptics } from '@/utils/haptics';

/** Downward travel (px) that dismisses the page. */
const DISMISS_DISTANCE = 110;
const DISMISS_SPRING = { damping: 26, stiffness: 300, mass: 0.7 } as const;

/**
 * ReorderableList mounts every child it is given, so a 2,000-song playlist
 * used to create 2,000 live rows on open. Render a chunk first and let the
 * user expand; the order of the rendered rows is the play order.
 *
 * Kept deliberately small: every mounted row is a view tree plus a text
 * layout, and 250 of them cost measurable memory before a single image loads.
 */
const QUEUE_RENDER_CHUNK = 100;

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

  const [renderLimit, setRenderLimit] = useState(QUEUE_RENDER_CHUNK);
  const visibleOrder = useMemo(
    () => order.slice(0, Math.min(order.length, renderLimit)),
    [order, renderLimit],
  );
  const dragY = useSharedValue(0);
  // Sortable auto-scroll drives our scroll view, so it needs an animated ref.
  const scrollRef = useAnimatedRef<Animated.ScrollView>();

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
              showsVerticalScrollIndicator={false}
              scrollEventThrottle={16}
              contentContainerStyle={styles.listContent}>
              <View style={styles.sectionRow}>
                <Text style={styles.sectionTitle}>Play order</Text>
              </View>

              {/* The queue page is built on react-native-reorderable-list:
                  the order of the rendered rows is the play order, and a
                  committed drag reports absolute from/to slots. */}
              <QueuePage
                order={visibleOrder}
                upNextIndex={upNextIndex}
                onPlay={playAt}
                onRemove={handleRemove}
                onReorder={moveOrder}
              />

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
