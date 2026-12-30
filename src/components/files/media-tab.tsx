import * as MediaLibrary from 'expo-media-library/legacy';
import { Image } from 'expo-image';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SymbolView } from 'expo-symbols';

import { EmptyBlock } from '@/components/home/empty-block';
import { PressableScale } from '@/components/pressable-scale';
import { control, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';
import type { RecentFile } from '@/state/recent-files';
import { formatSize, formatWhen, openRecentFile } from './file-meta';
import type { FileSort } from './files-tab';

export type MediaCategory = 'files' | 'videos' | 'images';

type VideoModule = typeof import('expo-video');
type VideoThumbnail = import('expo-video').VideoThumbnail;

let Video: VideoModule | null = null;
try {
  // Bundled in Expo Go and newer builds; older APKs fall back to the icon.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  Video = require('expo-video') as VideoModule;
} catch {
  Video = null;
}

const THUMB_MAX_WIDTH = 480;
const THUMB_CACHE_LIMIT = 60;
/** Session cache so switching sort/tabs doesn't regenerate preview frames. */
const thumbCache = new Map<string, VideoThumbnail>();
const thumbInFlight = new Set<string>();
const thumbFailed = new Set<string>();

type MediaItem = RecentFile & {
  assetId: string;
  duration?: number;
  width: number;
  height: number;
};

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
    : `${minutes}:${String(rest).padStart(2, '0')}`;
}

function mimeFor(category: Exclude<MediaCategory, 'files'>, name: string): string {
  const extension = name.split('.').pop()?.toLowerCase();
  if (category === 'images') {
    if (extension === 'png') return 'image/png';
    if (extension === 'webp') return 'image/webp';
    if (extension === 'gif') return 'image/gif';
    return 'image/jpeg';
  }
  if (extension === 'mov') return 'video/quicktime';
  if (extension === 'webm') return 'video/webm';
  if (extension === 'mkv') return 'video/x-matroska';
  return 'video/mp4';
}

export function MediaTab({
  category,
  sort = 'newest',
  onFileLongPress,
  onFilesChange,
}: {
  category: Exclude<MediaCategory, 'files'>;
  sort?: FileSort;
  onFileLongPress?: (file: RecentFile) => void;
  onFilesChange?: (files: RecentFile[]) => void;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, VideoThumbnail>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [permissionGranted, setPermissionGranted] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isImages = category === 'images';
  const mediaType = isImages ? 'photo' : 'video';
  const granularPermission = isImages ? 'photo' : 'video';
  const title = isImages ? 'Images' : 'Videos';

  const load = useCallback(async (requestPermission = false) => {
    setLoading(true);
    try {
      setError(null);
      if (requestPermission) setRefreshing(true);
      let permission = await MediaLibrary.getPermissionsAsync(false, [granularPermission]);
      if (!permission.granted && requestPermission) {
        permission = await MediaLibrary.requestPermissionsAsync(false, [granularPermission]);
      }
      setPermissionGranted(permission.granted);
      if (!permission.granted) {
        setItems([]);
        return;
      }

      const result = await MediaLibrary.getAssetsAsync({
        mediaType,
        first: 500,
      });
      const next: MediaItem[] = result.assets.map((asset) => ({
        assetId: asset.id,
        uri: asset.uri,
        name: asset.filename || (isImages ? 'Image' : 'Video'),
        mimeType: mimeFor(category, asset.filename || ''),
        size: 0,
        modifiedAt: asset.modificationTime || asset.creationTime || 0,
        folder: 'Gallery',
        duration: asset.duration,
        width: asset.width,
        height: asset.height,
      }));
      if (sort === 'az' || sort === 'za') {
        next.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) * (sort === 'az' ? 1 : -1));
      } else if (sort === 'oldest') {
        next.sort((a, b) => a.modifiedAt - b.modifiedAt);
      } else {
        next.sort((a, b) => b.modifiedAt - a.modifiedAt);
      }
      setItems(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not load ${title.toLowerCase()}.`);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [category, granularPermission, isImages, mediaType, sort, title]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      void load(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [load]);

  useEffect(() => {
    onFilesChange?.(items);
  }, [items, onFilesChange]);

  // Pull a real frame out of each video so the grid shows previews instead of
  // the generic movie icon. Two workers keep large libraries from spawning a
  // burst of decoders while still filling the visible grid quickly.
  useEffect(() => {
    if (category !== 'videos' || !Video || items.length === 0) return;
    const video = Video;
    let cancelled = false;

    const queue = items.filter(
      (item) =>
        !thumbCache.has(item.assetId) &&
        !thumbInFlight.has(item.assetId) &&
        !thumbFailed.has(item.assetId),
    );
    if (queue.length === 0) return;

    const worker = async () => {
      while (!cancelled) {
        const item = queue.shift();
        if (!item) return;
        if (thumbInFlight.has(item.assetId) || thumbCache.has(item.assetId)) continue;
        thumbInFlight.add(item.assetId);
        let player: ReturnType<VideoModule['createVideoPlayer']> | null = null;
        try {
          player = video.createVideoPlayer(item.uri);
          const seconds =
            item.duration && item.duration > 3 ? Math.min(item.duration * 0.1, 30) : 0;
          const [thumbnail] = await player.generateThumbnailsAsync([seconds], {
            maxWidth: THUMB_MAX_WIDTH,
          });
          if (cancelled) {
            thumbnail?.release();
            continue;
          }
          if (!thumbnail) {
            thumbFailed.add(item.assetId);
            continue;
          }
          thumbCache.set(item.assetId, thumbnail);
          if (thumbCache.size > THUMB_CACHE_LIMIT) {
            const oldest = thumbCache.keys().next().value;
            if (oldest && oldest !== item.assetId) thumbCache.delete(oldest);
          }
          setThumbs((previous) => ({ ...previous, [item.assetId]: thumbnail }));
        } catch {
          if (!cancelled) thumbFailed.add(item.assetId);
        } finally {
          thumbInFlight.delete(item.assetId);
          try {
            player?.release();
          } catch {
            // Player may already be released with the screen.
          }
        }
      }
    };
    void Promise.all([worker(), worker()]);

    return () => {
      cancelled = true;
    };
  }, [category, items]);

  const handleRefresh = useCallback(() => {
    void load(true);
  }, [load]);

  const { width: windowWidth } = useWindowDimensions();
  const columns = isImages ? 3 : 2;
  // Explicit tile width stops the last row's single tile from stretching to
  // the full row width. Matches grid padding (spacing.sm each side) and gap.
  const tileWidth = Math.floor(
    (windowWidth - spacing.sm * 2 - spacing.sm * (columns - 1)) / columns,
  );

  const renderItem = useCallback(({ item }: { item: MediaItem }) => {
    const meta = isImages
      ? [formatWhen(item.modifiedAt), item.width && item.height ? `${item.width} × ${item.height}` : ''].filter(Boolean).join(' · ')
      : [formatDuration(item.duration ?? 0), formatWhen(item.modifiedAt)].filter(Boolean).join(' · ');
    const thumbnail = isImages ? undefined : thumbCache.get(item.assetId) ?? thumbs[item.assetId];
    return (
      <View style={[styles.tile, { width: tileWidth, flex: 0 }]}>
        <PressableScale
          onPress={() => openRecentFile(item)}
          onLongPress={onFileLongPress ? () => {
            haptics.medium();
            onFileLongPress(item);
          } : undefined}
          style={styles.tilePressable}
          accessibilityRole="button"
          accessibilityLabel={`Open ${item.name}`}
          accessibilityHint={onFileLongPress ? 'Hold for media details' : undefined}>
          {isImages ? (
            <Image source={{ uri: item.uri }} style={styles.thumbnail} contentFit="cover" transition={120} />
          ) : (
            <View style={styles.videoThumbnail}>
              {thumbnail ? (
                <Image
                  source={thumbnail}
                  style={styles.videoThumbnailImage}
                  contentFit="cover"
                  transition={120}
                />
              ) : (
                <SymbolView
                  name={{ ios: 'play.rectangle.fill', android: 'movie', web: 'movie' }}
                  size={34}
                  tintColor={tc.accent}
                />
              )}
              {item.duration ? (
                <View style={styles.durationBadge}>
                  <Text style={styles.durationText}>{formatDuration(item.duration)}</Text>
                </View>
              ) : null}
            </View>
          )}
          <View style={styles.tileText}>
            <Text numberOfLines={1} style={styles.itemName}>{item.name}</Text>
            <Text numberOfLines={1} style={styles.itemMeta}>{meta || formatSize(item.size)}</Text>
          </View>
        </PressableScale>
      </View>
    );
  }, [isImages, onFileLongPress, styles, tc.accent, thumbs, tileWidth]);

  const keyExtractor = useCallback((item: MediaItem) => item.assetId, []);

  const empty = useMemo(() => {
    if (error) {
      return (
        <EmptyBlock
          icon={{ ios: 'exclamationmark.triangle', android: 'warning', web: 'warning' }}
          title={`Couldn't load ${title.toLowerCase()}`}
          body={error}
          actionLabel="Try again"
          onAction={handleRefresh}
          tone="danger"
        />
      );
    }
    if (permissionGranted === false) {
      return (
        <EmptyBlock
          icon={{ ios: 'lock.fill', android: 'lock', web: 'lock' }}
          title={`${title} access needed`}
          body={`Allow Eeshara to access your ${title.toLowerCase()} to show them here. Your media stays on this device.`}
          actionLabel="Allow access"
          onAction={handleRefresh}
        />
      );
    }
    return (
      <EmptyBlock
        icon={isImages
          ? { ios: 'photo.on.rectangle', android: 'photo_library', web: 'photo_library' }
          : { ios: 'video', android: 'movie', web: 'movie' }}
        title={`No ${title.toLowerCase()} found`}
        body={`Your device's ${title.toLowerCase()} will appear here when available.`}
        actionLabel="Refresh"
        onAction={handleRefresh}
      />
    );
  }, [error, handleRefresh, isImages, permissionGranted, title]);

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={tc.accent} size="large" />
        <Text style={styles.loadingText}>Loading {title.toLowerCase()}…</Text>
      </View>
    );
  }

  return (
    <FlatList
      key={category}
      data={items}
      extraData={thumbs}
      numColumns={columns}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      contentContainerStyle={items.length ? styles.grid : styles.empty}
      columnWrapperStyle={items.length ? styles.gridRow : undefined}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={handleRefresh}
          tintColor={tc.accent}
          colors={[tc.accent]}
          progressBackgroundColor={tc.surface2}
        />
      }
      ListHeaderComponent={
        <View style={styles.header}>
          <Text style={styles.heading}>{title}</Text>
          <Text style={styles.caption}>{items.length} {items.length === 1 ? 'item' : 'items'} · Stored on this device</Text>
        </View>
      }
      ListEmptyComponent={empty}
    />
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  loadingText: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  grid: {
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.xxl + 80,
  },
  empty: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xxl + 80,
  },
  header: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
  },
  heading: {
    ...type.display,
    color: c.text,
  },
  caption: {
    ...type.bodySm,
    color: c.textSecondary,
    marginTop: 2,
  },
  gridRow: {
    gap: spacing.sm,
  },
  tile: {
    flex: 1,
    minWidth: 0,
    marginBottom: spacing.sm,
    overflow: 'hidden',
    borderRadius: radius.md,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  tilePressable: {
    minHeight: control.touch,
  },
  thumbnail: {
    width: '100%',
    aspectRatio: 1,
    backgroundColor: c.surface2,
  },
  videoThumbnail: {
    width: '100%',
    aspectRatio: 1.35,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surface2,
  },
  videoThumbnailImage: {
    width: '100%',
    height: '100%',
  },
  durationBadge: {
    position: 'absolute',
    right: spacing.xs,
    bottom: spacing.xs,
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
    borderRadius: radius.xs,
    backgroundColor: c.scrim,
  },
  durationText: {
    ...type.caption,
    color: c.onAccent,
    fontVariant: ['tabular-nums'],
  },
  tileText: {
    gap: 2,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  itemName: {
    ...type.bodyMedium,
    color: c.text,
  },
  itemMeta: {
    ...type.caption,
    color: c.textSecondary,
  },
});
