import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useMemo } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Sortable, {
  SortableItemEntering,
  SortableItemExiting,
} from 'react-native-sortables';

import { PressableScale } from '@/components/pressable-scale';
import { QueueEmpty } from '@/components/queue/queue-empty';
import { QUEUE_ROW_HEIGHT, QueueRow } from '@/components/queue/queue-row';
import { colors, radius, shadow, spacing, type } from '@/constants/tokens';
import { usePlayer } from '@/state/player';
import { haptics } from '@/utils/haptics';

/** Downward travel (px) that dismisses the page. */
const DISMISS_DISTANCE = 110;
const DISMISS_SPRING = { damping: 26, stiffness: 300, mass: 0.7 } as const;

/** Gap between bordered queue cards. */
const QUEUE_ROW_GAP = 8;

/**
 * Full-screen queue page — opened by tapping (or swiping up on) the UP NEXT
 * header of the player. Drag the grabber down to dismiss, tap the chevron to
 * close.
 *
 * Renders the FULL order (played + current + upcoming), not just the tail:
 *   order[i]        absolute position i — tap plays it via playAt(i)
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
  const { order, upNextIndex, playAt, moveOrder, removeFromQueue, clearQueue } =
    usePlayer();
  // Songs after the current one — the badge counts these, not the whole list.
  const upcomingCount = Math.max(0, order.length - upNextIndex - 1);
  const dragY = useSharedValue(0);
  // Sortable auto-scroll drives our scroll view, so it needs an animated ref.
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const { width: windowWidth } = useWindowDimensions();
  // Sortable.Flex measures each child and lays it out at its measured width
  // (default alignItems is flex-start, not stretch). A percentage width
  // resolves against the content-sized measuring parent, so rows came out at
  // content width — narrow cards, durations pushed out. An explicit numeric
  // width measures identically for every row. It mirrors the Flex's own
  // horizontal padding so cards align edge to edge.
  const rowWidth = Math.max(0, windowWidth - spacing.sm * 2);

  const close = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/player');
    }
  }, []);

  const dismissGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([10, 10])
        .failOffsetX([-24, 24])
        .onUpdate((e) => {
          'worklet';
          // eslint-disable-next-line react-hooks/immutability
          if (e.translationY > 0) dragY.value = e.translationY;
        })
        .onEnd((e) => {
          'worklet';
          if (e.translationY > DISMISS_DISTANCE || e.velocityY > 900) {
            // eslint-disable-next-line react-hooks/immutability
            dragY.value = withSpring(600, { damping: 30, stiffness: 400 });
            close();
          } else {
            dragY.value = withSpring(0, DISMISS_SPRING);
          }
        })
        .runOnJS(true),
    [close, dragY],
  );

  const containerStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.value }],
  }));

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <Animated.View style={[styles.flex, containerStyle]}>
        <GestureDetector gesture={dismissGesture}>
          <View style={styles.handleZone} accessibilityLabel="Drag down to close queue">
            <View style={styles.grabber} />
          </View>
        </GestureDetector>

        <View style={styles.header}>
          <Text style={styles.title}>UP NEXT</Text>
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

        {order.length === 0 ? (
          <QueueEmpty />
        ) : (
          <Animated.ScrollView
            ref={scrollRef}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            contentContainerStyle={styles.listContent}>
            {/* Children ARE the items — Sortable.Flex has no data/renderItem.
                So the order of these children is `order`, which makes
                fromIndex/toIndex absolute positions with no conversion on tap.
                Drags map to moveUpNext's tail indices by subtracting 1 (see
                onDragEnd) — played and current rows are locked so a drag can
                only ever start among upcoming rows. */}
            <Sortable.Flex
              flexDirection="column"
              width="fill"
              // Gaps add real height — without accounting for them the last
              // row clips once rowGap separates the cards.
              height={
                order.length * QUEUE_ROW_HEIGHT +
                Math.max(0, order.length - 1) * QUEUE_ROW_GAP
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
              itemEntering={SortableItemEntering}
              itemExiting={SortableItemExiting}
              itemsLayoutTransitionMode="all"
              onDragStart={() => haptics.light()}
              onDragEnd={({ fromIndex, toIndex }) => {
                haptics.medium();
                // Absolute positions straight in — every row moves, the
                // highlight follows by object identity.
                moveOrder(fromIndex, toIndex);
              }}>
              {order.map((item, index) => {
                const isCurrent = index === upNextIndex;
                const isPlayed = index < upNextIndex;
                const isUpcoming = !isPlayed && !isCurrent;
                return (
                  <View key={item.id} style={[styles.sortableRow, { width: rowWidth }]}>
                    <QueueRow
                      track={item}
                      index={index}
                      // Absolute row → tail index relative to the current song
                      // (removeFromQueue counts forward from it). Played and
                      // current rows get none, so they can't be swiped.
                      tailIndex={isUpcoming ? index - upNextIndex - 1 : undefined}
                      // Stable context callbacks — inline closures here would
                      // re-render every row on each player tick and mutation,
                      // defeating QueueRow's memo.
                      onPlay={playAt}
                      onRemove={removeFromQueue}
                      isCurrent={isCurrent}
                      isPlayed={isPlayed}
                    />
                  </View>
                );
              })}
            </Sortable.Flex>

            <View style={styles.footer}>
              <PressableScale
                onPress={() => {
                  haptics.medium();
                  clearQueue();
                }}
                hitSlop={8}
                style={styles.clearButton}
                accessibilityRole="button"
                accessibilityLabel="Clear queue">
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
    paddingTop: spacing.lg,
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