import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import Sortable from 'react-native-sortables';

import { formatTime } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { colors, fonts, radius, spacing, type } from '@/constants/tokens';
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
  /** Upcoming rows swipe to remove; played and current rows render bare. */
  swipeable?: boolean;
  /** Stable callbacks from the player context, both keyed by track identity.
   *  Rows keep identical props through every queue mutation, so memo skips
   *  all of them except the one whose flags actually changed. */
  onPlay: (track: Track) => void;
  onRemove: (track: Track) => void;
  /** The playing row gets the accent card treatment. */
  isCurrent?: boolean;
  /** Played rows are dimmed. */
  isPlayed?: boolean;
  /** Phase-2 gate: rows mount with fallback art until the artwork is warm. */
  artEnabled?: boolean;
};

function QueueRowImpl({
  track,
  swipeable,
  onPlay,
  onRemove,
  isCurrent,
  isPlayed,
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

  // Format once per URL — calling rowArtwork() per render hands expo-image a
  // fresh source object every time.
  const artworkUri = useMemo(
    () => (track.artwork ? rowArtwork(track.artwork) : null),
    [track.artwork],
  );
  const visibleArtwork = useVisibleArtwork(artworkUri);

  const content = (
    <View
      style={[
        styles.rowWrap,
        isCurrent && styles.rowWrapCurrent,
        isPlayed && styles.rowWrapPlayed,
      ]}>
      <PressableScale
        onPress={handlePress}
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel={
          isCurrent
            ? `Playing now: ${track.title} by ${track.artist}`
            : `${isPlayed ? 'Played. ' : ''}Play ${track.title} by ${track.artist}`
        }
        accessibilityState={{ selected: isCurrent }}
        // Swipe-to-remove is invisible to switch/VoiceOver users. A custom
        // action puts the same operation on the accessibility rotor.
        accessibilityActions={
          swipeable ? [{ name: 'remove', label: 'Remove from queue' }] : undefined
        }
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'remove' && swipeable) handleRemove();
        }}>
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
          is the only place a drag can start, so tap-to-play stays untouched.
          Every row's grip is live, including the current song — the highlight
          follows by object identity. */}
      <Sortable.Handle style={styles.grip}>
        <SymbolView
          name={{ ios: 'line.3.horizontal', android: 'drag_handle', web: 'drag_handle' }}
          size={16}
          tintColor={isCurrent ? colors.accent : colors.textSecondary}
        />
      </Sortable.Handle>
    </View>
  );

  // Upcoming rows swipe to remove; played and current rows render bare.
  // The trash reveals underneath as you pull — a full swipe either way fires
  // the removal the moment the release commits (WillOpen), not after the
  // panel's open spring settles (Open), so the list starts closing the gap
  // immediately. Short swipes spring back.
  if (!swipeable) return content;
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
    borderRadius: radius.sm,
    // Card border — the gap between rows (rowGap on Sortable.Flex) is what
    // makes each row read as a distinct card while dragging.
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  rowWrapCurrent: {
    backgroundColor: colors.accentFaint,
    borderColor: colors.accentBorder,
  },
  rowWrapPlayed: {
    // Deliberately NOT a group opacity. Dimming the whole row dropped the
    // 12 px artist line to ~3.35:1, below the 4.5:1 floor. A sunken background
    // marks the row as played while every glyph keeps its full contrast.
    backgroundColor: colors.bg,
  },
  trash: {
    width: 88,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.sm,
  },
  grip: {
    width: GRIP,
    // Track the parent instead of the fixed constant: the 1px border shrinks
    // the content box, and fixed heights would overflow it by 2px.
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    // Duration now sits directly left of the grip, so keep a clean gap.
    marginLeft: spacing.xs,
  },
  row: {
    flex: 1,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  art: {
    width: 44,
    height: 44,
    borderRadius: radius.xs,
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
    ...type.body,
    fontFamily: fonts.bodySemiBold,
    color: colors.text,
  },
  artist: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  duration: {
    ...type.bodySm,
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
});