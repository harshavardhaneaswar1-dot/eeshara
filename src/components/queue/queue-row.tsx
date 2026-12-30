import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useMemo } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type AccessibilityActionEvent,
} from 'react-native';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import {
  useIsActive,
  useReorderableDrag,
} from 'react-native-reorderable-list';

import { formatTime } from '@/api/jiosaavn';
import { isLocalTrack, type Track } from '@/api/types';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { useTrackDuration } from '@/state/player';
import { PressableScale } from '@/components/pressable-scale';
import { radius, shadow, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';
import { rowArtwork } from '@/utils/thumb-artwork';

/**
 * Fixed row height. Sortable.Flex needs every child to report the same
 * measured height so it can resolve drop targets, so this stays constant — no
 * variable-height artwork, no wrapping meta lines.
 */
export const QUEUE_ROW_HEIGHT = 64;

const GRIP = 44;

type QueueRowProps = {
  track: Track;
  /** Absolute position in the player's order — used for move actions. */
  position: number;
  /** 1-based position in the full play order. */
  displayIndex: number;
  /** Number of songs in the full play order. */
  total: number;
  /** Stable callbacks from the player context, both keyed by track identity. */
  onPlay: (track: Track) => void;
  onRemove: (track: Track) => void;
  onMove: (from: number, to: number) => void;
  /**
   * Only songs ahead of the playing one can be removed: the player refuses to
   * orphan playback by deleting history or the current track.
   */
  removable?: boolean;
  /** The playing row's title uses the accent colour, same layout and size. */
  isCurrent?: boolean;
  /** Width of the swipe-to-remove panel; 45% of the row, set by the screen. */
  actionWidth: number;
};

function QueueRowImpl({
  track,
  position,
  displayIndex,
  total,
  onPlay,
  onRemove,
  onMove,
  removable = true,
  isCurrent = false,
  actionWidth,
}: QueueRowProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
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
  const drag = useReorderableDrag();
  const handleGripPress = useCallback(() => {
    const target = canMoveUp ? position - 1 : canMoveDown ? position + 1 : position;
    if (target === position) return;
    haptics.light();
    onMove(position, target);
  }, [canMoveDown, canMoveUp, onMove, position]);
  // Plain boolean from the reorderable cell. The library already scales the
  // dragged cell; this drives the row's own card treatment (accent border,
  // lifted shadow, highlighted grip) so "picked up" reads before first move.
  const isDragging = useIsActive();
  const duration = useTrackDuration(track);
  const local = isLocalTrack(track);

  // Dragging is the fast path, but it is not the only path: WCAG 2.2 requires
  // a single-pointer alternative, so the same row exposes move actions on the
  // screen-reader rotor.
  const handleAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      const action = event.nativeEvent.actionName;
      if (action === 'remove' && removable) {
        handleRemove();
      } else if (action === 'moveUp' && canMoveUp) {
        haptics.light();
        onMove(position, position - 1);
      } else if (action === 'moveDown' && canMoveDown) {
        haptics.light();
        onMove(position, position + 1);
      }
    },
    [canMoveDown, canMoveUp, handleRemove, onMove, position, removable],
  );

  // Format once per URL — calling rowArtwork() per render hands expo-image a
  // fresh source object every time.
  const artworkUri = useMemo(
    () => (track.artwork ? rowArtwork(track.artwork) : null),
    [track.artwork],
  );
  const visibleArtwork = useVisibleArtwork(artworkUri);

  // The panel width is driven by the screen so it stays at 45% of the row on
  // every device; the height fills the fixed 64pt row. It used to be an empty
  // View, so swiping revealed blank space and then deleted the row — now the
  // gesture shows what it is about to do.
  const renderTrash = useCallback(
    () => (
      <View
        style={[styles.trash, { width: actionWidth, height: '100%', opacity: 0 }]}
        accessibilityElementsHidden>
        <SymbolView
          name={{ ios: 'trash.fill', android: 'delete', web: 'delete' }}
          size={20}
          tintColor={tc.danger}
        />
        <Text style={styles.trashLabel}>Remove</Text>
      </View>
    ),
    [actionWidth, styles, tc.danger],
  );

  const rowBody = (
    <View
      style={[
        styles.rowWrap,
        isDragging && styles.rowWrapDragging,
      ]}>
      <PressableScale
        onPress={handlePress}
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel={
          isCurrent
            ? `Playing now: ${track.title} by ${track.artist}. Position ${displayIndex} of ${total}`
            : `Play ${track.title} by ${track.artist}. Position ${displayIndex} of ${total}`
        }
        accessibilityState={{ selected: isCurrent }}
        accessibilityActions={[
          ...(removable ? [{ name: 'remove', label: 'Remove from queue' }] : []),
          ...(canMoveUp ? [{ name: 'moveUp', label: 'Move up' }] : []),
          ...(canMoveDown ? [{ name: 'moveDown', label: 'Move down' }] : []),
        ]}
        onAccessibilityAction={handleAccessibilityAction}>
        <Text style={styles.position}>{displayIndex}</Text>

        {visibleArtwork ? (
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
              tintColor={tc.textSecondary}
            />
          </View>
        )}

        <View style={styles.meta}>
          <Text numberOfLines={1} style={[styles.title, isCurrent && styles.titleCurrent]}>
            {track.title}
          </Text>
          <Text numberOfLines={1} style={styles.artist}>
            {track.artist}
            {track.year ? ` • ${track.year}` : ''}
          </Text>
        </View>

        <Text style={styles.duration}>{duration > 0 ? formatTime(duration) : '—'}</Text>
      </PressableScale>
    </View>
  );

  const grip = (
    <Pressable
      onPress={handleGripPress}
      onLongPress={() => {
        haptics.medium();
        drag();
      }}
      delayLongPress={500}
      style={[styles.grip, isDragging && styles.gripDragging]}
      accessibilityRole="button"
      accessibilityLabel={`Move ${track.title} ${canMoveUp ? 'up' : 'down'} one position`}
      accessibilityHint="Tap to move one position toward the top; long press and drag to choose a position."
      accessibilityActions={[
        ...(canMoveUp ? [{ name: 'moveUp', label: 'Move up' }] : []),
        ...(canMoveDown ? [{ name: 'moveDown', label: 'Move down' }] : []),
      ]}
      onAccessibilityAction={handleAccessibilityAction}>
      <SymbolView
        name={{ ios: 'line.3.horizontal', android: 'drag_handle', web: 'drag_handle' }}
        size={18}
        tintColor={isDragging ? tc.onAccent : tc.textSecondary}
      />
    </Pressable>
  );

  const content = removable ? (
    <ReanimatedSwipeable
      renderLeftActions={renderTrash}
      renderRightActions={renderTrash}
      friction={1}
      leftThreshold={Math.min(96, actionWidth * 0.45)}
      rightThreshold={Math.min(96, actionWidth * 0.45)}
      overshootLeft={false}
      overshootRight={false}
      onSwipeableWillOpen={handleRemove}>
      {rowBody}
    </ReanimatedSwipeable>
  ) : (
    rowBody
  );

  return (
    <View style={styles.rowOuter}>
      <View style={styles.rowContent}>{content}</View>
      {grip}
    </View>
  );
}

export const QueueRow = memo(QueueRowImpl);

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  rowOuter: {
    height: QUEUE_ROW_HEIGHT,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
  },
  rowContent: {
    flex: 1,
    height: '100%',
  },
  rowWrap: {
    height: QUEUE_ROW_HEIGHT,
    // Fill the sortable slot — without this the card sizes to its content,
    // which is why rows rendered at varying widths.
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md2,
    // Borderless and transparent at rest: rows sit directly on the panel's
    // glass instead of reading as their own tiles.
  },
  rowWrapDragging: {
    backgroundColor: c.surface2,
    ...shadow.floating,
  },
  trash: {
    // Width is set per-device from the row width (45%); height fills the row.
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xxs,
    backgroundColor: c.dangerSoft,
    borderWidth: 1,
    borderColor: c.dangerBorder,
    borderRadius: radius.md2,
  },
  trashLabel: {
    ...type.caption,
    color: c.danger,
  },
  grip: {
    width: GRIP,
    height: GRIP,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: spacing.xs,
    borderRadius: radius.pill,
  },
  gripDragging: {
    backgroundColor: c.accent,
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
    color: c.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  art: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: c.surface1,
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: c.hairline,
  },
  meta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  title: {
    ...type.bodySemiBold,
    color: c.text,
  },
  titleCurrent: {
    color: c.accent,
  },
  artist: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  duration: {
    ...type.timecode,
    color: c.textSecondary,
    fontVariant: ['tabular-nums'],
  },
});
