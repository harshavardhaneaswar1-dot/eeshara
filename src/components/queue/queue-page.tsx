import { StyleSheet, useWindowDimensions, View, type ViewStyle } from 'react-native';
import { useCallback, useMemo, type ReactElement } from 'react';
import { runOnJS, useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import ReorderableList from 'react-native-reorderable-list';

import type { Track } from '@/api/types';
import { QUEUE_ROW_HEIGHT, QueueRow } from '@/components/queue/queue-row';
import { spacing } from '@/constants/tokens';
import { useThemedStyles } from '@/theme';

type QueuePageProps = {
  /** Full play order — played rows included, numbered from 1. */
  order: Track[];
  /** Position of the currently playing row in the order. */
  upNextIndex: number;
  onPlay: (track: Track) => void;
  onRemove: (track: Track) => void;
  onReorder: (from: number, to: number) => void;
  /** Reports whether the list is scrolled to the top, so the player can let
   *  an overscroll-down dismiss the screen only after the queue reaches top. */
  onAtTopChange?: (atTop: boolean) => void;
  ListHeaderComponent?: ReactElement;
  ListFooterComponent?: ReactElement;
  contentContainerStyle?: ViewStyle;
};

/**
 * Queue page built on `react-native-reorderable-list`: the order of the
 * rendered rows is the play order, and a committed drag reports the absolute
 * from/to slots through `onReorder`. Rows reuse `QueueRow`, so swiping to
 * remove, the overflow menu and "play next" behave like the other queue pages.
 */
export function QueuePage({
  order,
  upNextIndex,
  onPlay,
  onRemove,
  onReorder,
  onAtTopChange,
  ListHeaderComponent,
  ListFooterComponent,
  contentContainerStyle,
}: QueuePageProps) {
  const styles = useThemedStyles(stylesFactory);
  const { width: windowWidth } = useWindowDimensions();
  const rowWidth = useMemo(() => Math.max(0, windowWidth - spacing.lg * 2), [windowWidth]);
  // Only notify when the at-top state actually flips; scroll fires often.
  // ReorderableList only accepts a Reanimated scroll handler, so track the
  // flip on the UI thread and hop to JS just for the parent state update.
  const atTopSV = useSharedValue(true);
  const reportAtTop = useCallback(
    (atTop: boolean) => onAtTopChange?.(atTop),
    [onAtTopChange],
  );
  const handleScroll = useAnimatedScrollHandler(
    {
      onScroll: (event) => {
        'worklet';
        const atTop = event.contentOffset.y <= 2;
        if (atTop === atTopSV.value) return;
        atTopSV.value = atTop;
        runOnJS(reportAtTop)(atTop);
      },
    },
    [reportAtTop],
  );

  const renderRow = useMemo(
    () =>
      function renderQueueRow({ item, index }: { item: Track; index: number }) {
        return (
          <View style={styles.slot}>
            <QueueRow
              track={item}
              position={index}
              displayIndex={index + 1}
              total={order.length}
              removable={index > upNextIndex}
              isCurrent={index === upNextIndex}
              actionWidth={Math.round(rowWidth * 0.45)}
              onPlay={onPlay}
              onRemove={onRemove}
              onMove={(from, to) => onReorder(from, to)}
            />
          </View>
        );
      },
    [order.length, onPlay, onRemove, onReorder, rowWidth, styles.slot, upNextIndex],
  );

  return (
    <ReorderableList
      data={order}
      keyExtractor={(item) => item.id}
      renderItem={renderRow}
      onReorder={(event) => onReorder(event.from, event.to)}
      // Handle-only drag: grip calls useReorderableDrag(), pan activates after
      // matching long press so movement tracking works.
      panActivateAfterLongPress={520}
      onScroll={handleScroll}
      ListHeaderComponent={ListHeaderComponent}
      ListFooterComponent={ListFooterComponent}
      contentContainerStyle={contentContainerStyle}
      showsVerticalScrollIndicator={false}
    />
  );
}

const stylesFactory = () =>
  StyleSheet.create({
    slot: {
      height: QUEUE_ROW_HEIGHT,
      width: '100%',
    },
  });
