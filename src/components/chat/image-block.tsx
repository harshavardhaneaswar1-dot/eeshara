/**
 * Inline picture card for assistant replies — the show_image tool queues an
 * image and this renders it inside the reply: a white card (study diagrams are
 * drawn light-on-white), the caption underneath, tap to open the full-screen
 * viewer. A dead or blocked link degrades to a tappable "Open image" row
 * instead of a broken frame, and the caption stays readable either way.
 */
import { useState } from 'react';
import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import type { ChatReplyImage } from '@/api/chat-ai';
import { PressableScale } from '@/components/pressable-scale';
import { MarkdownText } from '@/components/markdown-text';
import { fonts, radius, spacing } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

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

function ImageBlock({ image }: { image: ChatReplyImage }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [failed, setFailed] = useState(false);
  const [viewer, setViewer] = useState(false);

  const openExternally = () => {
    void Linking.openURL(image.url).catch(() => undefined);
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
        <PressableScale
          style={styles.frame}
          onPress={() => setViewer(true)}
          haptic={false}
          accessibilityRole="button"
          accessibilityLabel={image.caption || 'View image full screen'}>
          <Image
            source={{ uri: image.url }}
            style={styles.image}
            contentFit="contain"
            cachePolicy="memory-disk"
            transition={150}
            onError={() => setFailed(true)}
            accessibilityLabel={image.caption ?? undefined}
          />
        </PressableScale>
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
    // Study diagrams are light-on-white; a white "paper" card keeps them
    // readable on the dark chat background.
    frame: {
      backgroundColor: '#FFFFFF',
      borderRadius: radius.sm,
      height: 240,
      overflow: 'hidden',
    },
    image: {
      flex: 1,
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
