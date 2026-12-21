/**
 * Inline image rendering for assistant replies.
 *
 * The model places images via the `show_image` tool and marks each location
 * with an `<image>` marker on its own line. This component renders those images
 * inline as bordered cards, supports multiple images in a grid, and degrades
 * gracefully when an image URL fails to load.
 */
import { Image } from 'expo-image';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { ChatReplyImage } from '@/api/chat-ai';
import { MarkdownText } from '@/components/markdown-text';
import { PressableScale } from '@/components/pressable-scale';
import { useToast } from '@/components/toast';
import { colors, overlay, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

type MediaLibraryModule = typeof import('expo-media-library/legacy');

let MediaLibrary: MediaLibraryModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MediaLibrary = require('expo-media-library/legacy') as MediaLibraryModule;
} catch {
  MediaLibrary = null;
}

const IN_EXPO_GO =
  (globalThis as { expo?: { modules?: { ExpoGo?: unknown } } }).expo?.modules?.ExpoGo != null;

const IMAGE_MARKER = /(?:<|&lt;)\s*image\s*(?:>|&gt;)/gi;
const FILE_IMAGE_URL =
  /https?:\/\/[^\s<>"')]+\.(?:png|jpe?g|webp|avif|gif|bmp|svg)(?:\?[^\s<>"')]*)?/i;
const MARKDOWN_IMAGE = /!\[([^\]\n]{0,120})\]\((https?:\/\/[^\s)]+)\)/i;
const MARKDOWN_LINK =
  /(?:^|[(\s])\[([^\]\n]{1,120})\]\((https?:\/\/[^\s)]+\.(?:png|jpe?g|webp|avif|gif|bmp|svg)(?:\?[^\s)]*)?)\)/i;

type EmbeddedImage = { url: string; caption?: string; start: number; end: number };

function stripImageMarkers(text: string): string {
  return text.replace(IMAGE_MARKER, '').trim();
}

function findEmbeddedImage(text: string): EmbeddedImage | null {
  const markdown = MARKDOWN_IMAGE.exec(text);
  if (markdown && /^https?:\/\//i.test(markdown[2] ?? '')) {
    const caption = (markdown[1] ?? '').trim();
    return { url: markdown[2]!, ...(caption ? { caption } : {}), start: markdown.index, end: markdown.index + markdown[0].length };
  }
  const link = MARKDOWN_LINK.exec(text);
  if (link) {
    const caption = (link[1] ?? '').trim();
    return { url: link[2]!, ...(caption ? { caption } : {}), start: link.index, end: link.index + link[0].length };
  }
  const bare = FILE_IMAGE_URL.exec(text);
  if (bare) return { url: bare[0], start: bare.index, end: bare.index + bare[0].length };
  return null;
}

function imageExtension(url: string): string {
  const path = url.split(/[?#]/)[0] ?? '';
  const match = /\.(png|jpe?g|webp|avif|gif|bmp|svg)$/i.exec(path);
  return (match?.[1] ?? 'png').toLowerCase().replace('jpeg', 'jpg');
}

function ImageCard({
  image,
  compact = false,
  embedded = false,
}: {
  image: ChatReplyImage;
  compact?: boolean;
  embedded?: boolean;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const toast = useToast();
  const [failed, setFailed] = useState(false);
  const [viewer, setViewer] = useState(false);
  const [saving, setSaving] = useState(false);

  const openExternally = () => {
    void Linking.openURL(image.url).catch(() => undefined);
  };

  const saveImage = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const media = MediaLibrary;
      if (!media) {
        toast('Image saving is not in this app version yet - update the app.', 'warning');
        return;
      }
      const permission = await media.requestPermissionsAsync();
      if (!permission.granted) {
        toast('Allow photo access in Settings to save images.', 'warning');
        return;
      }
      const name = `eeshara-${Date.now()}.${imageExtension(image.url)}`;
      const target = `${LegacyFileSystem.cacheDirectory}${name}`;
      const { uri, status } = await LegacyFileSystem.downloadAsync(image.url, target);
      if (status !== 200) throw new Error(`Download failed (${status})`);
      await media.saveToLibraryAsync(uri);
      toast('Image saved to your gallery');
    } catch (error) {
      console.warn('Saving the chat image failed', error);
      toast(
        IN_EXPO_GO
          ? 'Saving images needs the full app build.'
          : 'Could not save the image.',
        'error',
      );
    } finally {
      setSaving(false);
    }
  };

  const frameStyle = compact ? styles.compactFrame : styles.frame;
  const imageStyle = compact ? styles.compactImage : styles.image;

  return (
    <View style={[compact ? styles.compactWrap : styles.wrap, embedded && styles.embeddedWrap]}>
      {failed ? (
        <PressableScale
          style={styles.fallback}
          onPress={openExternally}
          accessibilityRole="link"
          accessibilityLabel="Open image in a browser">
          <SymbolView name={{ ios: 'arrow.up.right', android: 'open_in_new', web: 'open_in_new' }} size={14} tintColor={tc.text} />
          <Text numberOfLines={1} style={styles.fallbackText}>Open image</Text>
        </PressableScale>
      ) : (
        <View>
          <Pressable
            style={frameStyle}
            onPress={() => setViewer(true)}
            accessibilityRole="button"
            accessibilityLabel={image.caption ?? 'Open image'}>
            <Image
              source={{ uri: image.url }}
              style={imageStyle}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={150}
              onError={() => setFailed(true)}
            />
          </Pressable>
          {!compact && (
            <PressableScale
              style={styles.saveChip}
              onPress={() => void saveImage()}
              haptic={false}
              accessibilityRole="button"
              accessibilityLabel={saving ? 'Saving image to gallery' : 'Save image to your gallery'}>
              <SymbolView
                name={{
                  ios: saving ? 'hourglass' : 'square.and.arrow.down',
                  android: saving ? 'hourglass_empty' : 'file_download',
                  web: saving ? 'hourglass_empty' : 'file_download',
                }}
                size={13}
                tintColor={colors.text}
              />
              <Text style={styles.saveChipText}>{saving ? 'Saving…' : 'Save'}</Text>
            </PressableScale>
          )}
        </View>
      )}
      {!compact && image.caption ? (
        <Text numberOfLines={2} style={styles.caption}>{image.caption}</Text>
      ) : null}

      <Modal visible={viewer} transparent animationType="fade" onRequestClose={() => setViewer(false)}>
        <Pressable style={styles.viewerBackdrop} onPress={() => setViewer(false)}>
          <Image source={{ uri: image.url }} style={styles.viewerImage} contentFit="contain" cachePolicy="memory-disk" />
        </Pressable>
        <Pressable
          style={styles.viewerClose}
          onPress={() => setViewer(false)}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Close image">
          <SymbolView name={{ ios: 'xmark', android: 'close', web: 'close' }} size={18} tintColor={colors.text} />
        </Pressable>
      </Modal>
    </View>
  );
}

export function ReplyImages({ images }: { images: ChatReplyImage[] }) {
  const styles = useThemedStyles(stylesFactory);
  if (images.length === 0) return null;
  if (images.length === 1) return <ImageCard image={images[0]} />;

  return (
    <View style={styles.galleryContainer}>
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.galleryRow}>
        {images.map((image, index) => (
          <View key={`${image.url}-${index}`} style={styles.gallerySlide}>
            <ImageCard image={image} embedded />
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const EMPTY_REPLY_IMAGES: ChatReplyImage[] = [];

type ReplySegment =
  | { kind: 'text'; text: string }
  | { kind: 'images'; images: ChatReplyImage[] };

/**
 * Split a reply into the pieces the renderer shows: text runs with the
 * `<image>` markers removed, and one image group placed at the marker (or
 * inline where a direct image URL appeared).
 */
function buildReplySegments(text: string, images: ChatReplyImage[]): ReplySegment[] {
  const segments: ReplySegment[] = [];

  if (images.length > 0) {
    const parts = text.split(IMAGE_MARKER);
    if (parts.length > 1) {
      parts.forEach((part, index) => {
        const chunk = part.trim();
        if (chunk) segments.push({ kind: 'text', text: chunk });
        if (index === 0) segments.push({ kind: 'images', images });
      });
      return segments;
    }

    const embedded = findEmbeddedImage(text);
    if (embedded) {
      const queued = images.find((image) => image.url === embedded.url);
      const image: ChatReplyImage = {
        url: embedded.url,
        ...(queued?.caption ?? embedded.caption
          ? { caption: queued?.caption ?? embedded.caption }
          : {}),
      };
      const remaining = images.filter((img) => img.url !== embedded.url);
      const before = text.slice(0, embedded.start).trim();
      const after = stripImageMarkers(text.slice(embedded.end)).trim();
      if (before) segments.push({ kind: 'text', text: before });
      segments.push({ kind: 'images', images: [image, ...remaining] });
      if (after) segments.push({ kind: 'text', text: after });
      return segments;
    }

    const stripped = stripImageMarkers(text);
    if (stripped) segments.push({ kind: 'text', text: stripped });
    segments.push({ kind: 'images', images });
    return segments;
  }

  const stripped = stripImageMarkers(text);
  if (stripped) segments.push({ kind: 'text', text: stripped });
  return segments;
}

export function InlineReplyImages({
  text,
  images,
  reveal = false,
  onRevealDone,
}: {
  text: string;
  images?: ChatReplyImage[];
  reveal?: boolean;
  onRevealDone?: () => void;
}) {
  const safeImages = images ?? EMPTY_REPLY_IMAGES;
  const segments = useMemo(() => buildReplySegments(text, safeImages), [text, safeImages]);
  const textChunkCount = useMemo(
    () => segments.reduce((count, segment) => (segment.kind === 'text' ? count + 1 : count), 0),
    [segments],
  );
  const remainingRef = useRef(textChunkCount);
  const finishedRef = useRef(!reveal);
  const onDoneRef = useRef(onRevealDone);

  useEffect(() => {
    onDoneRef.current = onRevealDone;
  }, [onRevealDone]);

  useEffect(() => {
    remainingRef.current = textChunkCount;
    finishedRef.current = !reveal || textChunkCount === 0;
    if (reveal && textChunkCount === 0) {
      onDoneRef.current?.();
    }
  }, [reveal, textChunkCount, segments]);

  const handleChunkDone = useCallback(() => {
    if (finishedRef.current) return;
    remainingRef.current -= 1;
    if (remainingRef.current <= 0) {
      finishedRef.current = true;
      onDoneRef.current?.();
    }
  }, []);

  if (segments.length === 0) return null;

  return (
    <View>
      {segments.map((segment, index) =>
        segment.kind === 'text' ? (
          <MarkdownText
            key={`text-${index}`}
            text={segment.text}
            reveal={reveal}
            onRevealDone={handleChunkDone}
          />
        ) : (
          <ReplyImages key={`images-${index}`} images={segment.images} />
        ),
      )}
    </View>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    wrap: {
      gap: spacing.xs,
      marginTop: spacing.sm,
    },
    compactWrap: {
      flex: 1,
    },
    embeddedWrap: {
      marginTop: 0,
    },
    frame: {
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: c.accentBorder,
      backgroundColor: c.surface2,
      overflow: 'hidden',
      height: 240,
    },
    compactFrame: {
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
      backgroundColor: c.surface2,
      overflow: 'hidden',
      height: 160,
    },
    image: {
      width: '100%',
      height: '100%',
    },
    compactImage: {
      width: '100%',
      height: '100%',
    },
    galleryContainer: {
      marginTop: spacing.sm,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
      backgroundColor: c.surface1,
      padding: spacing.xs,
    },
    galleryRow: {
      gap: spacing.sm,
      paddingRight: spacing.xs,
    },
    gallerySlide: {
      width: 280,
    },
    saveChip: {
      alignItems: 'center',
      backgroundColor: overlay.sheet,
      borderRadius: radius.sm,
      flexDirection: 'row',
      gap: spacing.xs,
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.xs,
      position: 'absolute',
      right: spacing.sm,
      top: spacing.sm,
    },
    saveChipText: {
      ...type.bodySm,
      color: colors.text,
    },
    caption: {
      ...type.bodySm,
      color: c.textSecondary,
    },
    fallback: {
      alignItems: 'center',
      alignSelf: 'flex-start',
      borderColor: c.hairline,
      borderRadius: radius.xs,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      gap: spacing.xs,
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.xs2,
    },
    fallbackText: {
      ...type.bodySm,
      color: c.text,
    },
    viewerBackdrop: {
      alignItems: 'center',
      backgroundColor: overlay.viewer,
      flex: 1,
      justifyContent: 'center',
    },
    viewerImage: {
      height: '100%',
      width: '100%',
    },
    viewerClose: {
      alignItems: 'center',
      backgroundColor: overlay.sheet,
      borderRadius: radius.pill,
      height: 40,
      justifyContent: 'center',
      position: 'absolute',
      right: spacing.lg,
      top: spacing.xxl,
      width: 40,
    },
  });
