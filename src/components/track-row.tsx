import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { memo, useMemo } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { formatTime } from '@/api/jiosaavn';
import { isLocalTrack, type Track } from '@/api/types';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { PlayingIndicator } from '@/components/playing-indicator';
import { PressableScale } from '@/components/pressable-scale';
import { TrackMenuButton, type MenuOption } from '@/components/track-menu-button';
import { radius, spacing, type } from '@/constants/tokens';
import { usePlayerTrack, useTrackDuration } from '@/state/player';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { rowArtwork } from '@/utils/thumb-artwork';

const TRACK_ROW_HEIGHT = 64;

type TrackRowProps = {
  track: Track;
  onPress?: () => void;
  /**
   * Queue actions. Omit both and the row renders exactly as it always has —
   * that's what keeps the artist and playlist screens untouched. When present
   * the ⋮ button is rendered as a SIBLING of the pressable row, never inside
   * it, so one tap can't both start the song and open the menu.
   */
  onPlayNext?: (track: Track) => void;
  onAddToQueue?: (track: Track) => void;
  onAddToPlaylist?: (track: Track) => void;
  /** Adds a destructive "Remove from playlist" entry — only pass on a custom playlist's own screen. */
  onRemoveFromPlaylist?: (track: Track) => void;
  /** Adds a destructive "Remove download" entry - only pass for saved offline tracks. */
  onRemoveDownload?: (track: Track) => void;
};

function TrackRowImpl({
  track,
  onPress,
  onPlayNext,
  onAddToQueue,
  onAddToPlaylist,
  onRemoveFromPlaylist,
  onRemoveDownload,
}: TrackRowProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const compact = useWindowDimensions().width < 380;
  const currentTrack = usePlayerTrack();
  const isCurrent = currentTrack?.id === track.id;
  const local = isLocalTrack(track);
  const isYoutube = track.source === 'youtube' && !local;
  const duration = useTrackDuration(track);
  const showMenu = Boolean(
    onPlayNext || onAddToQueue || onAddToPlaylist || onRemoveFromPlaylist || onRemoveDownload,
  );
  const artwork = useVisibleArtwork(track.artwork ? rowArtwork(track.artwork) : undefined);

  const menuOptions = useMemo<MenuOption[]>(() => {
    if (!showMenu) return [];
    const options: MenuOption[] = [];
    if (onPlayNext) {
      options.push({
        key: 'play-next',
        label: 'Play next',
        icon: { ios: 'text.insert', android: 'playlist_play', web: 'playlist_play' },
        onSelect: () => onPlayNext(track),
      });
    }
    if (onAddToQueue) {
      options.push({
        key: 'add-to-queue',
        label: 'Add to queue',
        icon: { ios: 'text.append', android: 'queue_music', web: 'queue_music' },
        onSelect: () => onAddToQueue(track),
      });
    }
    if (onAddToPlaylist) {
      options.push({
        key: 'add-to-playlist',
        label: 'Add to playlist',
        icon: { ios: 'text.badge.plus', android: 'playlist_add', web: 'playlist_add' },
        onSelect: () => onAddToPlaylist(track),
      });
    }
    if (onRemoveFromPlaylist) {
      options.push({
        key: 'remove-from-playlist',
        label: 'Remove from playlist',
        icon: { ios: 'minus.circle', android: 'playlist_remove', web: 'playlist_remove' },
        tone: 'danger',
        onSelect: () => onRemoveFromPlaylist(track),
      });
    }
    if (onRemoveDownload) {
      options.push({
        key: 'remove-download',
        label: 'Remove download',
        icon: { ios: 'trash', android: 'delete', web: 'delete' },
        tone: 'danger',
        onSelect: () => onRemoveDownload(track),
      });
    }
    return options;
  }, [
    showMenu,
    onPlayNext,
    onAddToQueue,
    onAddToPlaylist,
    onRemoveFromPlaylist,
    onRemoveDownload,
    track,
  ]);

  return (
    <View style={styles.rowWrap}>
      <PressableScale
        onPress={onPress}
        style={[styles.row, compact && styles.rowCompact]}
        accessibilityRole="button"
        accessibilityState={{ selected: isCurrent }}
        accessibilityLabel={`${track.title} by ${track.artist}${track.hasLyrics === true ? '. Has lyrics.' : ''} . ${local ? 'Saved on this device' : isYoutube ? 'YouTube' : 'JioSaavn'}`}>
        <View style={styles.artWrap}>
          {artwork ? (
            <Image
              source={{ uri: artwork }}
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
                size={20}
                tintColor={tc.textSecondary}
              />
            </View>
          )}
          <View style={styles.playingBadge} pointerEvents="none">
            <PlayingIndicator trackId={track.id} size={18} />
          </View>
        </View>
        <View style={styles.meta}>
          <Text numberOfLines={1} style={[styles.title, isCurrent && styles.titleCurrent]}>
            {track.title}
          </Text>
          <Text numberOfLines={1} style={styles.artist}>
            {track.artist}
            {track.year ? ` • ${track.year}` : ''}
          </Text>
        </View>
        {!compact && track.hasLyrics === true && (
          <View
            style={[styles.sourceBadge, styles.badgeLyrics]}
            accessible
            accessibilityLabel="Has lyrics">
            <Text style={[styles.sourceLabel, styles.labelLyrics]}>Lyrics</Text>
          </View>
        )}
        {!compact && (
          <View
            style={[styles.sourceBadge, isYoutube ? styles.badgeYt : styles.badgeJio]}
            accessible
            accessibilityLabel={
              local ? 'Source: saved on this device' : isYoutube ? 'Source: YouTube' : 'Source: JioSaavn'
            }>
            <Text style={[styles.sourceLabel, isYoutube && styles.labelYt]}>
              {local ? 'Local' : isYoutube ? 'YT' : 'Jio'}
            </Text>
          </View>
        )}
        <Text style={styles.duration}>{duration > 0 ? formatTime(duration) : '—'}</Text>
      </PressableScale>
      {showMenu && (
        <TrackMenuButton
          trigger="tap"
          options={menuOptions}
          accessibilityLabel={`More options for ${track.title}`}
        />
      )}
    </View>
  );
}

export const TrackRow = memo(TrackRowImpl);

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  rowWrap: {
    height: TRACK_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
  },
  row: {
    flex: 1,
    height: TRACK_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
  },
  rowCompact: {
    gap: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  art: {
    width: 48,
    height: 48,
    borderRadius: radius.sm,
    backgroundColor: c.surface1,
  },
  artWrap: {
    width: 48,
    height: 48,
  },
  playingBadge: {
    position: 'absolute',
    right: 3,
    bottom: 3,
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
    ...type.bodySm,
    color: c.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  sourceBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.xs,
    borderWidth: 1,
  },
  badgeJio: {
    backgroundColor: c.amberSoft,
    borderColor: c.amberBorder,
  },
  badgeYt: {
    backgroundColor: c.ytSoft,
    borderColor: c.ytBorder,
  },
  badgeLyrics: {
    backgroundColor: c.accentFaint,
    borderColor: c.accentBorder,
  },
  sourceLabel: {
    ...type.micro,
    color: c.amber,
  },
  labelYt: {
    color: c.ytRed,
  },
  labelLyrics: {
    color: c.accent,
  },
});
