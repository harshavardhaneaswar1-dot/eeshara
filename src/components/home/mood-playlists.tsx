import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import { VisibleArtworkImage } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import type { MoodCard } from '@/hooks/use-mood-playlists';
import { fonts, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { thumbArtwork } from '@/utils/thumb-artwork';

import { ShelfList } from './shelf';

const CARD_WIDTH = 152;
const CARD_ART_HEIGHT = 108;

type MoodPlaylistsProps = {
  cards: MoodCard[];
  onPressMood: (card: MoodCard) => void;
};

/**
 * Horizontal row of mood cards — cover art with the mood label under it. The
 * label is the curated mood name ("Romantic"), not the playlist's own title,
 * so the shelf reads the same regardless of which playlist backs a mood.
 */
export function MoodPlaylists({ cards, onPressMood }: MoodPlaylistsProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  if (cards.length === 0) return null;

  return (
    <ShelfList
      data={cards}
      keyExtractor={(card) => card.key}
      artworkOf={(card) => card.artwork}
      renderItem={({ item }) => (
        <PressableScale
          onPress={() => onPressMood(item)}
          style={styles.card}
          accessibilityRole="button"
          accessibilityLabel={`${item.label} playlist — ${item.title}`}>
          {item.artwork ? (
            <VisibleArtworkImage
              uri={thumbArtwork(item.artwork)}
              style={styles.art}
              contentFit="cover"
              transition={150}
              cachePolicy="disk"
              recyclingKey={item.key}
            />
          ) : (
            <View style={[styles.art, styles.artFallback]}>
              <SymbolView
                name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
                size={24}
                tintColor={tc.textSecondary}
              />
            </View>
          )}
          <Text numberOfLines={1} style={styles.label}>
            {item.label}
          </Text>
          <Text numberOfLines={1} style={styles.caption}>
            {item.title}
          </Text>
        </PressableScale>
      )}
      itemSize={CARD_WIDTH}
    />
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  card: {
    width: CARD_WIDTH,
    gap: spacing.xs,
  },
  art: {
    width: CARD_WIDTH,
    height: CARD_ART_HEIGHT,
    borderRadius: radius.lg,
    backgroundColor: c.surface2,
    marginBottom: spacing.sm,
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: c.hairline,
  },
  label: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: c.text,
  },
  caption: {
    ...type.bodySm,
    color: c.textSecondary,
  },
});
