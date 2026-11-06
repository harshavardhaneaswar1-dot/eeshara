import { FlatList, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { spacing } from '@/constants/tokens';
import { useArtworkReporter } from '@/utils/visible-artwork';

const GAP = spacing.md;

type ShelfListProps<Item> = {
  data: readonly Item[];
  keyExtractor: (item: Item, index: number) => string;
  renderItem: (info: { item: Item; index: number }) => React.ReactElement;
  contentStyle?: StyleProp<ViewStyle>;
  /**
   * Card width for card-aligned snapping and layout pre-measure. Every shelf
   * renders children of one size, so pass it whenever items share a width.
   */
  itemSize?: number;
  /** Artwork URL per item — reported into the visible-links pool. */
  artworkOf?: (item: Item) => string | undefined;
};

/**
 * Windowed horizontal card row. Only visible cells (+ a small window) stay
 * mounted and decoded; a 200-favorite shelf costs ~8 images instead of 200.
 */
export function ShelfList<Item>({
  data,
  keyExtractor,
  renderItem,
  contentStyle,
  itemSize,
  artworkOf,
}: ShelfListProps<Item>) {
  const reporter = useArtworkReporter<Item>(artworkOf ?? (() => undefined));
  return (
    <FlatList
      data={data}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      horizontal
      showsHorizontalScrollIndicator={false}
      decelerationRate="fast"
      snapToInterval={itemSize ? itemSize + GAP : undefined}
      disableIntervalMomentum={itemSize ? true : undefined}
      keyboardShouldPersistTaps="handled"
      removeClippedSubviews
      initialNumToRender={4}
      maxToRenderPerBatch={3}
      windowSize={3}
      updateCellsBatchingPeriod={50}
      viewabilityConfig={reporter.viewabilityConfig}
      onViewableItemsChanged={reporter.onViewableItemsChanged}
      getItemLayout={
        itemSize
          ? (_, index) => ({
              // Stride must match the rendered pitch exactly: with no
              // separator, every sibling is `itemSize` plus the `gap` below,
              // which is also what snapToInterval snaps to.
              length: itemSize + GAP,
              offset: (itemSize + GAP) * index,
              index,
            })
          : undefined
      }
      // No ItemSeparatorComponent: the content's `gap` already spaces cells,
      // and Yoga counts a separator between every sibling — pairing the two
      // tripled the real pitch while snapping still used itemSize + GAP.
      contentContainerStyle={[styles.content, contentStyle]}
    />
  );
}

const styles = StyleSheet.create({
  content: {
    gap: GAP,
    paddingRight: spacing.sm,
  },
});
