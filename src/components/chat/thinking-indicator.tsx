import { SymbolView } from 'expo-symbols';
import type { ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  cubicBezier,
  FadeIn,
  useReducedMotion,
} from 'react-native-reanimated';

import type { ChatToolStatus } from '@/api/chat-ai';
import { radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

type SymbolName = ComponentProps<typeof SymbolView>['name'];

/** Strong ease-out matching the app's motion system. */
const DOT_TIMING = cubicBezier(0.23, 1, 0.32, 1);
const HALO_TIMING = cubicBezier(0.2, 0, 0, 1);
const DOT_DELAYS = [0, 140, 280] as const;
const DOT_DURATION = 560;
const HALO_DURATION = 1500;

const DEFAULT_ACTIVITY_ICON: SymbolName = {
  ios: 'bubble.left.fill',
  android: 'chat_bubble',
  web: 'chat_bubble',
};

/** "https://www.example.com/page" → "example.com" for the reading status row. */
function formatHost(url: string): string {
  const match = /^https?:\/\/([^/]+)/i.exec(url);
  return match ? match[1].replace(/^www\./i, '') : url;
}

/**
 * Human-readable live tool status, shared by the visible thinking card and the
 * screen-reader announcement in the assistant tab.
 */
export function toolStatusText(status: ChatToolStatus): string {
  if (status.kind === 'knowledge') {
    return `Searching your indexed documents for “${status.query}”…`;
  }
  if (status.kind === 'search') {
    return `Searching the web for “${status.query}”…`;
  }
  if (status.kind === 'catalog') {
    return `Searching the catalog for “${status.query}”…`;
  }
  if (status.kind === 'youtube') {
    return `Searching YouTube for “${status.query}”…`;
  }
  if (status.kind === 'movie') {
    return `Looking up songs from “${status.query}”…`;
  }
  if (status.kind === 'read') {
    return `Opening ${formatHost(status.url)}…`;
  }
  if (status.kind === 'image_search') {
    return `Finding images for “${status.query}”…`;
  }
  if (status.kind === 'lyrics') {
    return 'Fetching the lyrics…';
  }
  if (status.kind === 'state') {
    return 'Reading the player state…';
  }
  if (status.kind === 'control') {
    const labels: Record<string, string> = {
      pause: 'Pausing…',
      resume: 'Resuming…',
      next: 'Skipping ahead…',
      previous: 'Going back…',
      seek: 'Seeking…',
      volume: 'Changing volume…',
      remove: 'Removing from the queue…',
      clear_queue: 'Clearing the queue…',
    };
    return labels[status.action] ?? 'Controlling playback…';
  }
  if (status.kind === 'library') {
    const labels: Record<string, string> = {
      overview: 'Reading your library…',
      playlists: 'Reading your playlists…',
      favorites: 'Reading your favorites…',
      downloads: 'Reading your downloads…',
      history: 'Reading your listening history…',
      top: 'Reading your most-played songs…',
      stats: 'Reading your listening stats…',
    };
    return labels[status.section] ?? 'Reading your library…';
  }
  if (status.kind === 'update') {
    const labels: Record<string, string> = {
      favorite: 'Adding to favorites…',
      unfavorite: 'Removing from favorites…',
      download: 'Saving for offline…',
      remove_download: 'Removing the download…',
    };
    return labels[status.action] ?? 'Updating your library…';
  }
  if (status.kind === 'playlist') {
    const title = status.title ? `“${status.title}”` : 'the playlist';
    const labels: Record<string, string> = {
      create: 'Creating a playlist…',
      rename: `Renaming ${title}…`,
      delete: `Deleting ${title}…`,
      add_tracks: `Adding songs to ${title}…`,
      remove_track: `Removing a song from ${title}…`,
    };
    return labels[status.action] ?? 'Editing your playlist…';
  }
  if (status.kind === 'chat') {
    return status.title
      ? `Renaming this chat to “${status.title}”…`
      : 'Renaming this chat…';
  }
  if (status.kind === 'playlist_play') {
    return status.title ? `Playing “${status.title}”…` : 'Playing your playlist…';
  }
  if (status.kind === 'playlist_merge') {
    const names = status.names ?? [];
    return names.length > 0
      ? `Combining ${names.length} playlists…`
      : 'Combining your playlists…';
  }
  if (status.kind === 'sleep') {
    if (status.action === 'set') {
      return status.minutes
        ? `Setting the sleep timer for ${status.minutes} minutes…`
        : 'Setting the sleep timer…';
    }
    return status.action === 'end_of_track'
      ? 'Stopping after this song…'
      : 'Clearing the sleep timer…';
  }
  if (status.kind === 'queue') {
    if (status.title) {
      if (status.started) {
        return status.count
          ? `Playing “${status.title}” (${status.count} ${
              status.count === 1 ? 'song' : 'songs'
            })…`
          : `Playing “${status.title}”…`;
      }
      return status.count
        ? `Added “${status.title}” (${status.count} ${
            status.count === 1 ? 'song' : 'songs'
          }) to the queue`
        : `Added “${status.title}” to the queue`;
    }
    return status.position === 'next'
      ? 'Queueing to play next…'
      : 'Adding to the queue…';
  }
  if (status.title) {
    return status.count
      ? `Playing “${status.title}” (${status.count} ${
          status.count === 1 ? 'song' : 'songs'
        })…`
      : `Playing “${status.title}”…`;
  }
  return 'Starting playback…';
}

/** One glanceable glyph per tool activity kind. */
function toolStatusIcon(status: ChatToolStatus): SymbolName {
  switch (status.kind) {
    case 'search':
      return { ios: 'magnifyingglass', android: 'search', web: 'search' };
    case 'catalog':
      return { ios: 'music.note', android: 'music_note', web: 'music_note' };
    case 'youtube':
      return { ios: 'play.rectangle.fill', android: 'slideshow', web: 'slideshow' };
    case 'movie':
      return { ios: 'video.fill', android: 'movie', web: 'movie' };
    case 'read':
      return { ios: 'globe', android: 'public', web: 'public' };
    case 'image_search':
      return { ios: 'photo.on.rectangle', android: 'image', web: 'image' };
    case 'lyrics':
      return { ios: 'text.quote', android: 'lyrics', web: 'lyrics' };
    case 'play':
      return { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' };
    case 'playlist_play':
      return { ios: 'music.note.list', android: 'playlist_play', web: 'playlist_play' };
    case 'state':
      return { ios: 'waveform', android: 'graphic_eq', web: 'graphic_eq' };
    case 'control':
      return { ios: 'play.circle.fill', android: 'play_circle', web: 'play_circle' };
    case 'library':
      return { ios: 'rectangle.stack.fill', android: 'library_music', web: 'library_music' };
    case 'update':
      return { ios: 'heart', android: 'favorite', web: 'favorite' };
    case 'playlist':
      return { ios: 'music.note.list', android: 'queue_music', web: 'queue_music' };
    case 'playlist_merge':
      return { ios: 'arrow.triangle.2.circlepath', android: 'sync', web: 'sync' };
    case 'chat':
      return { ios: 'pencil', android: 'edit', web: 'edit' };
    case 'sleep':
      return { ios: 'moon.zzz.fill', android: 'bedtime', web: 'bedtime' };
    case 'queue':
      return { ios: 'text.badge.plus', android: 'playlist_add', web: 'playlist_add' };
    default:
      return { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' };
  }
}

/** Three staggered dots rising in a quiet wave while a reply is pending. */
function ThinkingDots() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();

  return (
    <View
      style={styles.dots}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      {DOT_DELAYS.map((delay, index) => (
        <Animated.View
          key={index}
          style={[
            styles.dot,
            { backgroundColor: tc.accent },
            !reduceMotion && {
              animationName: {
                from: { opacity: 0.35, transform: [{ translateY: 0 }] },
                to: { opacity: 1, transform: [{ translateY: -3 }] },
              },
              animationDuration: DOT_DURATION,
              animationDelay: delay,
              animationIterationCount: 'infinite',
              animationDirection: 'alternate',
              animationTimingFunction: DOT_TIMING,
            },
          ]}
        />
      ))}
    </View>
  );
}

/** Assistant avatar with a soft accent halo that pings outward. */
function ThinkingAvatar() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();

  return (
    <View style={styles.avatar}>
      {!reduceMotion ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.avatarHalo,
            {
              borderColor: tc.accent,
              animationName: {
                from: { opacity: 0.5, transform: [{ scale: 0.95 }] },
                to: { opacity: 0, transform: [{ scale: 1.5 }] },
              },
              animationDuration: HALO_DURATION,
              animationIterationCount: 'infinite',
              animationTimingFunction: HALO_TIMING,
            },
          ]}
        />
      ) : null}
      <SymbolView
        name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }}
        size={15}
        tintColor={tc.accent}
      />
    </View>
  );
}

type ThinkingIndicatorProps = {
  /** Model name shown before "is thinking", e.g. "FreeAI Chat" or "Auto". */
  modelName?: string | null;
  /** Live tool status; null while the model is composing its next step. */
  status?: ChatToolStatus | null;
};

/**
 * The thinking card shown in place of the next assistant reply. It mirrors the
 * reply card's surface and avatar, with animated dots and the current tool
 * activity so a long tool call never looks frozen.
 */
export function ThinkingIndicator({ modelName, status }: ThinkingIndicatorProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();
  const title = modelName ? `${modelName} is thinking` : 'Thinking';
  const activity = status
    ? { icon: toolStatusIcon(status), text: toolStatusText(status) }
    : { icon: DEFAULT_ACTIVITY_ICON, text: 'Working on a reply…' };
  const accessibilityLabel = status ? `${title}. ${activity.text}` : title;

  return (
    <Animated.View
      entering={reduceMotion ? undefined : FadeIn.duration(200)}
      style={styles.wrap}
      accessible
      accessibilityLabel={accessibilityLabel}>
      <View style={styles.card}>
        <ThinkingAvatar />
        <View style={styles.body}>
          <View style={styles.titleRow}>
            <Text numberOfLines={1} style={styles.title}>
              {title}
            </Text>
            <ThinkingDots />
          </View>
          <Animated.View
            key={status ? activity.text : 'idle'}
            entering={reduceMotion ? undefined : FadeIn.duration(160)}
            style={styles.activityRow}>
            <SymbolView name={activity.icon} size={13} tintColor={tc.accent} />
            <Text numberOfLines={2} style={styles.activity}>
              {activity.text}
            </Text>
          </Animated.View>
        </View>
      </View>
    </Animated.View>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    wrap: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs,
    },
    card: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: c.surface1,
    },
    avatar: {
      width: 28,
      height: 28,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.accentFaint,
      borderWidth: 1,
      borderColor: c.accentLine,
    },
    avatarHalo: {
      position: 'absolute',
      top: -1,
      left: -1,
      right: -1,
      bottom: -1,
      borderRadius: radius.pill,
      borderWidth: 1,
    },
    body: {
      flex: 1,
      minWidth: 0,
      minHeight: 28,
      justifyContent: 'center',
      gap: 3,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs2,
    },
    title: {
      ...type.bodySemiBold,
      color: c.text,
      flexShrink: 1,
    },
    dots: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingTop: 1,
    },
    dot: {
      width: 5,
      height: 5,
      borderRadius: radius.pill,
      opacity: 0.65,
    },
    activityRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 5,
    },
    activity: {
      ...type.bodySm,
      color: c.textSecondary,
      flex: 1,
    },
  });
