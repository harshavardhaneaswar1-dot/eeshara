import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  type AccessibilityActionEvent,
} from 'react-native';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import Sortable from 'react-native-sortables';

import { formatTime } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { colors, radius, spacing, type } from '@/constants/tokens';
import { haptics } from '@/utils/haptics';
import { rowArtwork } from '@/utils/thumb-artwork';

/**
 * Fixed row height. Sortable.Flex needs every child to report the same
 * measured height so it can resolve drop targets, so this stays constant — no
 * variable-height artwork, no wrapping meta lines.
 */
export const QUEUE_ROW_HEIGHT = 64;

const GRIP = 40;

type QueueRowProps = {
  track: Track;
  /** Absolute position in the player's order — used for move actions. */
  position: number;
  /** 1-based position inside the visible running order. */
  displayIndex: number;
  /** Number of songs in the visible running order. */
  total: number;
  /** Stable callbacks from the player context, both keyed by track identity. */
  onPlay: (track: Track) => void;
  onRemove: (track: Track) => void;
  onMove: (from: number, to: number) => void;
  /** Phase-2 gate: rows mount with fallback art until the artwork is warm. */
  artEnabled?: boolean;
};

function QueueRowImpl({
  track,
  position,
  displayIndex,
  total,
  onPlay,
  onRemove,
  onMove,
  artEnabled = false,
}: QueueRowProps) {
  // Handlers read the track object, never an index: the player resolves the
  // position against the live order at call time, so this row's props (and
  // the memo bail-out) survive every queue mutation.
  const handlePress = useCallback(() => onPlay(track), [onPlay, track]);
  const handleRemove = useCallback(() => {
    haptics.medium();
    onRemove(track);
  }, [onRemove, track]);
  const canMoveUp = displayIndex > 1;
  const canMoveDown = displayIndex < total;

  // Dragging is the fast path, but it is not the only path: WCAG 2.2 requires
  // a single-pointer alternative, so the same row exposes move actions on the
  // screen-reader rotor.
  const handleAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      const action = event.nativeEvent.actionName;
      if (action === 'remove') {
        handleRemove();
      } else if (action === 'moveUp' && canMoveUp) {
        haptics.light();
        onMove(position, position - 1);
      } else if (action === 'moveDown' && canMoveDown) {
        haptics.light();
        onMove(position, position + 1);
      }
    },
    [canMoveDown, canMoveUp, handleRemove, onMove, position],
  );

  // Format once per URL — calling rowArtwork() per render hands expo-image a
  // fresh source object every time.
  const artworkUri = useMemo(
    () => (track.artwork ? rowArtwork(track.artwork) : null),
    [track.artwork],
  );
  const visibleArtwork = useVisibleArtwork(artworkUri);

  const content = (
    <View style={styles.rowWrap}>
      <PressableScale
        onPress={handlePress}
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel={`Play ${track.title} by ${track.artist}. Position ${displayIndex} of ${total}`}
        accessibilityActions={[
          { name: 'remove', label: 'Remove from queue' },
          ...(canMoveUp ? [{ name: 'moveUp', label: 'Move up' }] : []),
          ...(canMoveDown ? [{ name: 'moveDown', label: 'Move down' }] : []),
        ]}
        onAccessibilityAction={handleAccessibilityAction}>
        <Text style={styles.position}>{displayIndex}</Text>

        {visibleArtwork && artEnabled ? (
          <Image
            source={{ uri: visibleArtwork }}
            style={styles.art}
            contentFit="cover"
            transition={150}
            cachePolicy="disk"
            recyclingKey={track.id}
          />
        ) : (
          <View style={[styles.art, styles.artFallback]}>
            <SymbolView
              name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
              size={18}
              tintColor={colors.textSecondary}
            />
          </View>
        )}

        <View style={styles.meta}>
          <Text numberOfLines={1} style={styles.title}>
            {track.title}
          </Text>
          <Text numberOfLines={1} style={styles.artist}>
            {track.artist}
            {track.year ? ` • ${track.year}` : ''}
          </Text>
        </View>

        <Text style={styles.duration}>{formatTime(track.duration)}</Text>
      </PressableScale>

      {/* Drag handle on the right. `customHandle` on Sortable.Flex means this
          is the only place a drag can start, so tap-to-play stays untouched. */}
      <Sortable.Handle style={styles.grip}>
        <SymbolView
          name={{ ios: 'line.3.horizontal', android: 'drag_handle', web: 'drag_handle' }}
          size={16}
          tintColor={colors.textSecondary}
        />
      </Sortable.Handle>
    </View>
  );

  // Every row in the running order is upcoming, so every row removes the same
  // way. The trash reveals underneath as you pull — a full swipe either way
  // fires the removal the moment the release commits (WillOpen), not after the
  // panel's open spring settles (Open), so the list starts closing the gap
  // immediately. Short swipes spring back.
  return (
    <ReanimatedSwipeable
      renderLeftActions={renderTrash}
      renderRightActions={renderTrash}
      onSwipeableWillOpen={handleRemove}>
      {content}
    </ReanimatedSwipeable>
  );
}

function renderTrash() {
  return (
    <View style={styles.trash} accessibilityElementsHidden>
      <SymbolView
        name={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }}
        size={20}
        tintColor={colors.danger}
      />
    </View>
  );
}

export const QueueRow = memo(QueueRowImpl);

const styles = StyleSheet.create({
  rowWrap: {
    height: QUEUE_ROW_HEIGHT,
    // Fill the sortable slot — without this the card sizes to its content,
    // which is why rows rendered at varying widths.
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md2,
    // A quiet tile instead of a bordered card. The gap between rows is what
    // makes each one read as a separate, draggable piece.
    backgroundColor: colors.surface,
  },
  trash: {
    width: 88,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: radius.md2,
  },
  grip: {
    width: GRIP,
    // Track the parent instead of the fixed constant: the 1px border shrinks
    // the content box, and fixed heights would overflow it by 2px.
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: spacing.xs,
  },
  row: {
    flex: 1,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  position: {
    ...type.timecode,
    width: 16,
    textAlign: 'center',
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  art: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  meta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  title: {
    ...type.bodySemiBold,
    color: colors.text,
  },
  artist: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  duration: {
    ...type.timecode,
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
});
