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
import { useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { ChatReplyImage } from '@/api/chat-ai';
import { MarkdownText } from '@/components/markdown-text';
import { PressableScale } from '@/components/pressable-scale';
import { useToast } from '@/components/toast';
import { fonts, radius, spacing } from '@/constants/tokens';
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
          ? 'Saving needs the app build - Expo Go cannot grant photo access.'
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
                tintColor="#FFFFFF"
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
          <SymbolView name={{ ios: 'xmark', android: 'close', web: 'close' }} size={18} tintColor="#FFFFFF" />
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

export function InlineReplyImages({ text, images }: { text: string; images: ChatReplyImage[] }) {
  if (images.length > 0) {
    const markerRe = /(?:<|&lt;)\s*image\s*(?:>|&gt;)/gi;
    const parts = text.split(markerRe);
    if (parts.length > 1) {
      // Multiple images: show them together in one horizontal gallery at the first marker.
      // This keeps layout stable and avoids splitting images into separate cards.
      if (images.length > 1) {
        const firstMarkerIndex = parts.findIndex((_part, i) => i < parts.length - 1);
        return (
          <View>
            {parts.map((part, index) => {
              const chunk = part.trim();
              const isLast = index === parts.length - 1;
              const showGallery = index === firstMarkerIndex;
              return (
                <View key={`img-part-${index}`}>
                  {chunk ? <MarkdownText text={chunk} /> : null}
                  {showGallery ? <ReplyImages images={images} /> : null}
                  {isLast && !showGallery && firstMarkerIndex === -1 ? <ReplyImages images={images} /> : null}
                </View>
              );
            })}
          </View>
        );
      }

      // Single image: place it at its first marker.
      const image = images[0];
      const firstMarkerIndex = 0;
      return (
        <View>
          {parts.map((part, index) => {
            const chunk = part.trim();
            return (
              <View key={`img-part-${index}`}>
                {chunk ? <MarkdownText text={chunk} /> : null}
                {index === firstMarkerIndex && index < parts.length - 1 ? (
                  <ReplyImages images={[image]} />
                ) : null}
              </View>
            );
          })}
        </View>
      );
    }
  }

  const embedded = findEmbeddedImage(text);
  if (embedded) {
    const queued = images.find((image) => image.url === embedded.url);
    const image: ChatReplyImage = {
      url: embedded.url,
      ...(queued?.caption ?? embedded.caption ? { caption: queued?.caption ?? embedded.caption } : {}),
    };
    const remaining = images.filter((img) => img.url !== embedded.url);
    const before = text.slice(0, embedded.start).trim();
    const after = stripImageMarkers(text.slice(embedded.end)).trim();
    return (
      <View>
        {before ? <MarkdownText text={before} /> : null}
        <ReplyImages images={[image, ...remaining]} />
        {after ? <MarkdownText text={after} /> : null}
      </View>
    );
  }

  if (images.length > 0) {
    return (
      <View>
        <MarkdownText text={text} />
        <ReplyImages images={images} />
      </View>
    );
  }
  return <MarkdownText text={stripImageMarkers(text)} />;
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
      backgroundColor: c.surfaceRaised,
      overflow: 'hidden',
      height: 240,
    },
    compactFrame: {
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
      backgroundColor: c.surfaceRaised,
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
      backgroundColor: c.surface,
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
      backgroundColor: 'rgba(15, 18, 34, 0.72)',
      borderRadius: radius.xs + 4,
      flexDirection: 'row',
      gap: spacing.xs,
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.xs + 1,
      position: 'absolute',
      right: spacing.sm,
      top: spacing.sm,
    },
    saveChipText: {
      color: '#FFFFFF',
      fontFamily: fonts.bodyMedium,
      fontSize: 12,
    },
    caption: {
      color: c.textSecondary,
      fontFamily: fonts.body,
      fontSize: 12,
      lineHeight: 17,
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
      paddingVertical: spacing.xs + 2,
    },
    fallbackText: {
      color: c.text,
      fontFamily: fonts.bodyMedium,
      fontSize: 13,
    },
    viewerBackdrop: {
      alignItems: 'center',
      backgroundColor: 'rgba(0,0,0,0.92)',
      flex: 1,
      justifyContent: 'center',
    },
    viewerImage: {
      height: '100%',
      width: '100%',
    },
    viewerClose: {
      alignItems: 'center',
      backgroundColor: 'rgba(15, 18, 34, 0.94)',
      borderRadius: 20,
      height: 40,
      justifyContent: 'center',
      position: 'absolute',
      right: spacing.lg,
      top: spacing.xxl,
      width: 40,
    },
  });
