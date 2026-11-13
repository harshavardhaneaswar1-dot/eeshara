/**
 * Inline picture card for assistant replies — the show_image tool queues an
 * image and this renders it inside the reply: a violet blurred-glass card with
 * a gradient border, the caption underneath, tap to open the full-screen
 * viewer, and a Save chip that stores the picture in the device's gallery.
 * A dead or blocked link degrades to a tappable "Open image" row instead of a
 * broken frame, and the caption stays readable either way.
 */
import { useState } from 'react';
import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView } from 'expo-symbols';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import { Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import type { ChatReplyImage } from '@/api/chat-ai';
import { useToast } from '@/components/toast';
import { PressableScale } from '@/components/pressable-scale';
import { MarkdownText } from '@/components/markdown-text';
import { fonts, radius, spacing } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

// Gallery saving uses the classic media-library API: Expo Go bundles only
// this native side, and the newer ExpoMediaLibraryNext module needs a
// development build.
type MediaLibraryModule = typeof import('expo-media-library/legacy');

// The native side ships with the app build and Expo Go but never inside an
// OTA bundle, so it resolves defensively — an update cannot crash the chat
// where the module is missing.
let MediaLibrary: MediaLibraryModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MediaLibrary = require('expo-media-library/legacy') as MediaLibraryModule;
} catch {
  MediaLibrary = null;
}

/** Expo Go cannot grant Android's granular media permissions, so saving to
 * the gallery works only in the app's own build — the same check the module
 * itself uses to warn. */
const IN_EXPO_GO =
  (globalThis as { expo?: { modules?: { ExpoGo?: unknown } } }).expo?.modules
    ?.ExpoGo != null;

/**
 * The marker the model writes on its own line to say "the picture goes here".
 * Tolerates HTML-escaped forms and a bracketed variant smaller models emit.
 */
const IMAGE_MARKER = /(?:<|&lt;)\s*image\s*(?:>|&gt;)/gi;

function stripImageMarkers(text: string): string {
  return text.replace(IMAGE_MARKER, '').trim();
}

/** A text URL that points straight at an image file, ready to render. */
const FILE_IMAGE_URL =
  /https?:\/\/[^\s<>"')]+\.(?:png|jpe?g|webp|avif|gif|bmp|svg)(?:\?[^\s<>"')]*)?/i;

/** Markdown image syntax: ![caption](url). */
const MARKDOWN_IMAGE = /!\[([^\]\n]{0,120})\]\((https?:\/\/[^\s)]+)\)/i;

/** Markdown link whose href is a direct image file: [caption](url). */
const MARKDOWN_LINK =
  /(?:^|[(\s])\[([^\]\n]{1,120})\]\((https?:\/\/[^\s)]+\.(?:png|jpe?g|webp|avif|gif|bmp|svg)(?:\?[^\s)]*)?)\)/i;

type EmbeddedImage = { url: string; caption?: string; start: number; end: number };

/**
 * Finds the first image the model pasted into its own reply text — markdown
 * image syntax, a markdown link to an image file, or a bare image URL.
 * Small models often skip the tool and paste the link; the reply still gets
 * the real picture at the exact spot the model chose.
 */
function findEmbeddedImage(text: string): EmbeddedImage | null {
  const markdown = MARKDOWN_IMAGE.exec(text);
  if (markdown && /^https?:\/\//i.test(markdown[2] ?? '')) {
    const caption = (markdown[1] ?? '').trim();
    return {
      url: markdown[2]!,
      ...(caption ? { caption } : {}),
      start: markdown.index,
      end: markdown.index + markdown[0].length,
    };
  }
  const link = MARKDOWN_LINK.exec(text);
  if (link) {
    const caption = (link[1] ?? '').trim();
    return {
      url: link[2]!,
      ...(caption ? { caption } : {}),
      start: link.index,
      end: link.index + link[0].length,
    };
  }
  const bare = FILE_IMAGE_URL.exec(text);
  if (bare) {
    return { url: bare[0], start: bare.index, end: bare.index + bare[0].length };
  }
  return null;
}

function imageExtension(url: string): string {
  const path = url.split(/[?#]/)[0] ?? '';
  const match = /\.(png|jpe?g|webp|avif|gif|bmp|svg)$/i.exec(path);
  const ext = (match?.[1] ?? 'png').toLowerCase().replace('jpeg', 'jpg');
  return ext;
}

function ImageBlock({ image }: { image: ChatReplyImage }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const toast = useToast();
  const [failed, setFailed] = useState(false);
  const [viewer, setViewer] = useState(false);
  const [saving, setSaving] = useState(false);

  const openExternally = () => {
    void Linking.openURL(image.url).catch(() => undefined);
  };

  /** Downloads the picture and files it into the device's gallery. */
  const saveImage = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const media = MediaLibrary;
      if (!media) {
        toast(
          'Image saving is not in this app version yet — update the app.',
          'warning',
        );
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
          ? 'Saving needs the app build — Expo Go cannot grant photo access.'
          : 'Could not save the image.',
        'error',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.wrap}>
      {failed ? (
        <PressableScale
          style={styles.fallback}
          onPress={openExternally}
          accessibilityRole="link"
          accessibilityLabel="Open image in a browser"
          accessibilityHint={image.url}>
          <SymbolView
            name={{ ios: 'arrow.up.right', android: 'open_in_new', web: 'open_in_new' }}
            size={14}
            tintColor={tc.text}
          />
          <Text numberOfLines={1} style={styles.fallbackText}>
            Open image
          </Text>
        </PressableScale>
      ) : (
        <View>
          {/* The frame is a thin accent→violet gradient ring around the glass. */}
          <LinearGradient
            colors={[tc.accent, tc.ambientViolet, tc.accentSoft]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.borderRing}>
            <BlurView intensity={32} tint="dark" style={styles.glass}>
              <View style={styles.violetWash} />
              <Image
                source={{ uri: image.url }}
                style={styles.image}
                contentFit="contain"
                cachePolicy="memory-disk"
                transition={150}
                onError={() => setFailed(true)}
                accessibilityLabel={image.caption ?? undefined}
              />
            </BlurView>
          </LinearGradient>
          <PressableScale
            style={styles.saveChip}
            onPress={() => void saveImage()}
            haptic={false}
            accessibilityRole="button"
            accessibilityLabel={
              saving ? 'Saving image to gallery' : 'Save image to your gallery'
            }>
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
        </View>
      )}
      {image.caption ? (
        <Text style={styles.caption} accessibilityRole="text">
          {image.caption}
        </Text>
      ) : null}

      <Modal
        visible={viewer}
        transparent
        animationType="fade"
        onRequestClose={() => setViewer(false)}>
        <Pressable style={styles.viewerBackdrop} onPress={() => setViewer(false)}>
          <Image
            source={{ uri: image.url }}
            style={styles.viewerImage}
            contentFit="contain"
            cachePolicy="memory-disk"
          />
        </Pressable>
        <Pressable
          style={styles.viewerClose}
          onPress={() => setViewer(false)}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Close image">
          <SymbolView
            name={{ ios: 'xmark', android: 'close', web: 'close' }}
            size={18}
            tintColor="#FFFFFF"
          />
        </Pressable>
      </Modal>
    </View>
  );
}

/**
 * Renders every picture a reply showed, in the order the model queued them.
 * Lives at the bottom of a reply block, next to the source cards.
 */
export function ReplyImages({ images }: { images: ChatReplyImage[] }) {
  return (
    <View>
      {images.map((image) => (
        <ImageBlock key={image.url} image={image} />
      ))}
    </View>
  );
}

/**
 * The ChatGPT-style placement, in priority order:
 * 1. The model queued an image via show_image and wrote the <image> marker —
 *    the reply splits there: text, picture, text.
 * 2. The model pasted an image URL into its own text (bare, markdown link or
 *    markdown image) — that URL becomes the picture at that exact spot.
 * 3. No marker and no pasted URL — the queued picture still shows, under the
 *    text instead of stranded at the very end of the conversation.
 */
export function InlineReplyImages({
  text,
  images,
}: {
  text: string;
  images: ChatReplyImage[];
}) {
  if (images.length > 0) {
    const marker = /(?:<|&lt;)\s*image\s*(?:>|&gt;)/i;
    const cut = text.search(marker);
    if (cut >= 0) {
      const before = text.slice(0, cut).trim();
      const after = stripImageMarkers(text.slice(cut));
      return (
        <View>
          {before ? <MarkdownText text={before} /> : null}
          <ReplyImages images={images} />
          {after ? <MarkdownText text={after} /> : null}
        </View>
      );
    }
  }

  const embedded = findEmbeddedImage(text);
  if (embedded) {
    // A queued picture with the same URL is consumed here so it never shows twice.
    const queued = images.find((image) => image.url === embedded.url);
    const image: ChatReplyImage = {
      url: embedded.url,
      ...(queued?.caption ?? embedded.caption
        ? { caption: queued?.caption ?? embedded.caption }
        : {}),
    };
    const before = text.slice(0, embedded.start).trim();
    const after = stripImageMarkers(text.slice(embedded.end)).trim();
    return (
      <View>
        {before ? <MarkdownText text={before} /> : null}
        <ReplyImages images={[image]} />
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
    // Thin accent→violet ring; the inner card sits 1.5dp inside it.
    borderRing: {
      borderRadius: radius.sm + 2,
      padding: 1.5,
    },
    // Blurred violet glass: the blur picks up the ambient glows behind the
    // chat, the violet wash tints it toward the theme.
    glass: {
      borderRadius: radius.sm,
      height: 240,
      overflow: 'hidden',
      backgroundColor: 'rgba(67, 56, 202, 0.28)',
    },
    violetWash: {
      backgroundColor: 'rgba(67, 56, 202, 0.32)',
      bottom: 0,
      left: 0,
      position: 'absolute',
      right: 0,
      top: 0,
    },
    image: {
      flex: 1,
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
    caption: {
      color: c.textSecondary,
      fontFamily: fonts.body,
      fontSize: 12,
      lineHeight: 17,
    },
    viewerBackdrop: {
      alignItems: 'center',
      backgroundColor: 'rgba(5, 8, 18, 0.97)',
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
