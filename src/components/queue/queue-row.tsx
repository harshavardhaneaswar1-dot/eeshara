import { Image } from 'expo-image';
import { router } from 'expo-router';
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
import { useReorderableDrag } from 'react-native-reorderable-list';

import { formatTime } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { TrackMenuButton, type MenuOption } from '@/components/track-menu-button';
import { radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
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
  /** 1-based position in the full play order. */
  displayIndex: number;
  /** Number of songs in the full play order. */
  total: number;
  /** Stable callbacks from the player context, both keyed by track identity. */
  onPlay: (track: Track) => void;
  onRemove: (track: Track) => void;
  onMove: (from: number, to: number) => void;
  /** Phase-2 gate: rows mount with fallback art until the artwork is warm. */
  artEnabled?: boolean;
  /**
   * Only songs ahead of the playing one can be removed: the player refuses to
   * orphan playback by deleting history or the current track.
   */
  removable?: boolean;
  /** The playing row gets the accent card wash — colour only, same size. */
  isCurrent?: boolean;
  /**
   * Absolute slot "Play next" moves a track into — one past the playing row.
   * The track is already in the queue, so this is a move, not a re-queue.
   */
  nextSlot: number;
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
  artEnabled = false,
  removable = true,
  isCurrent = false,
  nextSlot,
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

  // Rows are a control surface: the overflow menu mirrors the swipe (remove)
  // and the drag (move) while adding the two jumps a song usually wants.
  // "Play next" is a MOVE — addToQueue/playNext reject a track that already
  // exists in the order, and that duplicate guard is what keeps row ids unique.
  // A menu appears per row, built only when its inputs change.
  const menuOptions = useMemo<MenuOption[]>(() => {
    const options: MenuOption[] = [];
    // `nextSlot` must be a real slot: with the last song playing there is no
    // position one past it, and moveOrder would reject the no-op.
    if (!isCurrent && position !== nextSlot && nextSlot < total) {
      options.push({
        key: 'play-next',
        label: 'Play next',
        icon: { ios: 'forward.end.fill', android: 'skip_next', web: 'skip_next' },
        onSelect: () => onMove(position, nextSlot),
      });
    }
    options.push({
      key: 'go-to-artist',
      label: 'Go to artist',
      icon: { ios: 'person', android: 'person', web: 'person' },
      section: 'Go to',
      onSelect: () => router.push({ pathname: '/artist', params: { name: track.artist } }),
    });
    // Album ids only exist on JioSaavn rows; YouTube rows skip the entry
    // rather than opening an empty playlist page.
    const albumId = track.albumId;
    if (albumId) {
      options.push({
        key: 'go-to-album',
        label: 'Go to album',
        icon: { ios: 'square.stack', android: 'album', web: 'album' },
        section: 'Go to',
        onSelect: () =>
          router.push({
            pathname: '/playlist',
            params: { albumId, title: track.album, artwork: track.artwork },
          }),
      });
    }
    if (removable) {
      options.push({
        key: 'remove',
        label: 'Remove from queue',
        icon: { ios: 'trash', android: 'delete', web: 'delete' },
        tone: 'danger',
        // Shares the swipe path's callback so the screen's Undo toast still
        // appears — removeFromQueue reports the index it dropped.
        onSelect: handleRemove,
      });
    }
    return options;
  }, [
    handleRemove,
    isCurrent,
    nextSlot,
    onMove,
    position,
    removable,
    total,
    track.album,
    track.albumId,
    track.artist,
    track.artwork,
  ]);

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
  // every device; the height fills the fixed 64pt row.
  const renderTrash = useCallback(
    () => (
      <View
        style={{ width: actionWidth, height: '100%' }}
        accessibilityElementsHidden>
      </View>
    ),
    [actionWidth],
  );

  const content = (
    <View style={[styles.rowWrap, isCurrent && styles.rowWrapCurrent]}>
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
              tintColor={tc.textSecondary}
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

      {/* Sibling, never inside the pressable row: a tap here opens the menu
          instead of starting the song, and the grip stays the only drag
          origin (`customHandle`). */}
      <TrackMenuButton
        trigger="tap"
        options={menuOptions}
        accessibilityLabel={`More options for ${track.title}`}
      />

      {/* Drag handle - starts reorder drag via react-native-reorderable-list. */}
      <Pressable
        onPressIn={drag}
        style={styles.grip}
        accessibilityRole="button"
        accessibilityLabel={`Reorder ${track.title}`}
        accessibilityHint="Press and drag to reorder this song">
        <SymbolView
          name={{ ios: 'line.3.horizontal', android: 'drag_handle', web: 'drag_handle' }}
          size={16}
          tintColor={isCurrent ? tc.accent : tc.textSecondary}
        />
      </Pressable>
    </View>
  );

  // Played and current rows stay swipe-proof: there is nothing honest to
  // remove them into. Upcoming rows reveal the trash as you pull — a full
  // swipe either way fires the removal the moment the release commits
  // (WillOpen), not after the panel's open spring settles (Open), so the list
  // starts closing the gap immediately. Short swipes spring back.
  if (!removable) {
    return content;
  }

  return (
    <ReanimatedSwipeable
      renderLeftActions={renderTrash}
      renderRightActions={renderTrash}
      friction={1}
      leftThreshold={Math.min(96, actionWidth * 0.45)}
      rightThreshold={Math.min(96, actionWidth * 0.45)}
      overshootLeft={false}
      overshootRight={false}
      onSwipeableWillOpen={handleRemove}>
      {content}
    </ReanimatedSwipeable>
  );
}

export const QueueRow = memo(QueueRowImpl);

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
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
    backgroundColor: c.surface,
  },
  rowWrapCurrent: {
    // Same card dimensions and layout — only the fill changes, matching the
    // accent treatment the playing song had before the flat-order redesign.
    backgroundColor: c.accentFaint,
  },
  trash: {
    // Width is set per-device from the row width (40%); height fills the row.
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.dangerSoft,
    borderWidth: 1,
    borderColor: c.dangerBorder,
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
    color: c.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  art: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: c.surface,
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
