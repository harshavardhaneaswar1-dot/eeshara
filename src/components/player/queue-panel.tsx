import { SymbolView } from 'expo-symbols';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { Track } from '@/api/types';
import { PressableScale } from '@/components/pressable-scale';
import { QueueEmpty } from '@/components/queue/queue-empty';
import { QueuePage } from '@/components/queue/queue-page';
import { useToast } from '@/components/toast';
import { radius, spacing, type } from '@/constants/tokens';
import { usePlayerActions, usePlayerQueue } from '@/state/player';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { confirm } from '@/utils/confirm';
import { haptics } from '@/utils/haptics';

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
 * In-player queue, shown as a mode that swaps the artwork/metadata slot for
 * the play order — the same slot the lyrics panel takes (see player.tsx).
 * The queue UI itself is unchanged from the old full-screen page: one flat
 * play order, reorder by the grip, swipe an upcoming song to remove it, and a
 * "Clear queue" that trims back to the playing song.
 *
 *   - every song is listed, played songs included, numbered from 1;
 *   - no row is highlighted, pinned or otherwise promoted;
 *   - dragging reports an absolute order position straight to moveOrder;
 *   - only songs after the current one can be swiped away — the player
 *     refuses to orphan playback by removing history or the playing song;
 *   - clearing asks first, then trims the order back to the playing song.
 */
type QueuePanelProps = {
  /** Reports whether the queue list is at the top (for dismiss priority). */
  onAtTopChange?: (atTop: boolean) => void;
};

export function QueuePanel({ onAtTopChange }: QueuePanelProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const { playAt, moveOrder, removeFromQueue, restoreToQueue, clearQueue } = usePlayerActions();
  const toast = useToast();
  const { order, upNextIndex } = usePlayerQueue();
  const orderSeconds = useMemo(
    () => order.reduce((total, item) => total + item.duration, 0),
    [order],
  );
  const subtitle = queueSummary(order.length, orderSeconds);

  const [renderLimit, setRenderLimit] = useState(QUEUE_RENDER_CHUNK);
  const visibleOrder = useMemo(
    () => order.slice(0, Math.min(order.length, renderLimit)),
    [order, renderLimit],
  );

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

  if (order.length === 0) return <QueueEmpty />;

  return (
    <QueuePage
      order={visibleOrder}
      upNextIndex={upNextIndex}
      onPlay={playAt}
      onRemove={handleRemove}
      onReorder={moveOrder}
      onAtTopChange={onAtTopChange}
      contentContainerStyle={styles.listContent}
      ListHeaderComponent={
        <View style={styles.sectionRow}>
          <Text style={styles.sectionTitle}>{subtitle}</Text>
          <Text style={styles.sectionHint}>
            Hold the handle to reorder · swipe an upcoming song to remove it
          </Text>
        </View>
      }
      ListFooterComponent={
        <View style={styles.footer}>
          {order.length > visibleOrder.length && (
            <PressableScale
              onPress={() => {
                haptics.light();
                setRenderLimit((limit) => Math.min(order.length, limit + QUEUE_RENDER_CHUNK));
              }}
              style={styles.showMoreButton}
              accessibilityRole="button"
              accessibilityLabel={`Show more queue songs, ${
                order.length - visibleOrder.length
              } remaining`}>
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
            accessibilityHint="Asks for confirmation before removing the other songs">
            <SymbolView
              name={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }}
              size={15}
              tintColor={tc.danger}
            />
            <Text style={styles.clearText}>Clear queue</Text>
          </PressableScale>
        </View>
      }
    />
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    listContent: {
      paddingBottom: spacing.xl,
    },
    sectionRow: {
      gap: 2,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.sm,
      paddingBottom: spacing.sm,
    },
    sectionTitle: {
      ...type.caption,
      color: c.textSecondary,
    },
    sectionHint: {
      ...type.bodySm,
      color: c.textSecondary,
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
      backgroundColor: c.surface1,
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
