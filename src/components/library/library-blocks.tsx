import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import { colors, fonts, gradients, radius, spacing, type } from '@/constants/tokens';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { rowArtwork } from '@/utils/thumb-artwork';

type BlockIcon = { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };

export type LibraryBlockData = {
  key: string;
  label: string;
  subtitle?: string;
  artwork?: string;
  icon?: BlockIcon;
  tint?: readonly [string, string];
  onPress: () => void;
  onLongPress?: () => void;
};

const DEFAULT_ICON: BlockIcon = { ios: 'music.note', android: 'music_note', web: 'music_note' };
const THUMB = 60;

function LibraryBlock({ block }: { block: LibraryBlockData }) {
  const { label, subtitle, artwork, icon, tint, onPress, onLongPress } = block;
  const visibleArtwork = useVisibleArtwork(artwork ? rowArtwork(artwork) : undefined);

  return (
    <PressableScale
      onPress={onPress}
      onLongPress={onLongPress}
      style={styles.block}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${label}, ${subtitle}` : label}>
      {visibleArtwork ? (
        <Image
          source={{ uri: visibleArtwork }}
          style={styles.thumb}
          contentFit="cover"
          transition={150}
          cachePolicy="disk"
          recyclingKey={visibleArtwork}
        />
      ) : (
        <LinearGradient
          colors={tint ?? gradients.midnight}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.thumb, styles.thumbGradient]}>
          <SymbolView name={icon ?? DEFAULT_ICON} size={26} tintColor={colors.text} />
        </LinearGradient>
      )}
      <View style={styles.text}>
        <Text numberOfLines={1} style={styles.label}>
          {label}
        </Text>
        {subtitle ? (
          <Text numberOfLines={1} style={styles.subtitle}>
            {subtitle}
          </Text>
        ) : null}
      </View>
    </PressableScale>
  );
}

/**
 * 2-column grid that fills the row: blocks share the leftover width after the
 * gap, so there is no per-screen measuring. Rows stack indefinitely.
 */
export function LibraryGrid({ blocks }: { blocks: LibraryBlockData[] }) {
  return (
    <View style={styles.grid}>
      {blocks.map((block) => (
        <LibraryBlock key={block.key} block={block} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  block: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexGrow: 1,
    flexBasis: '48%',
    minHeight: THUMB + spacing.sm * 2,
    padding: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  thumb: {
    width: THUMB,
    height: THUMB,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  thumbGradient: {
    borderWidth: 0,
  },
  text: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  label: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: colors.text,
  },
  subtitle: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
});
