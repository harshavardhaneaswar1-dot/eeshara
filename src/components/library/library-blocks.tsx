import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import { useVisibleArtwork } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { TrackMenuButton, type MenuOption } from '@/components/track-menu-button';
import { fonts, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { rowArtwork } from '@/utils/thumb-artwork';

type BlockIcon = { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };

export type LibraryQuickAction = {
  key: string;
  label: string;
  hint: string;
  icon: BlockIcon;
  tint?: readonly [string, string];
  onPress: () => void;
};

/**
 * The two "make a playlist" affordances. They sit above the saved list because
 * an empty library still needs a way in, and a full one still needs a shortcut.
 */
export function LibraryQuickActions({ actions }: { actions: LibraryQuickAction[] }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.quickRow}>
      {actions.map((action) => (
        <PressableScale
          key={action.key}
          onPress={action.onPress}
          style={styles.quick}
          accessibilityRole="button"
          accessibilityLabel={`${action.label}. ${action.hint}`}>
          <LinearGradient
            colors={action.tint ?? tc.gradients.aurora}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.quickIcon}>
            <SymbolView name={action.icon} size={20} tintColor={tc.text} />
          </LinearGradient>
          <View style={styles.quickText}>
            <Text numberOfLines={1} style={styles.quickLabel}>
              {action.label}
            </Text>
            <Text numberOfLines={1} style={styles.quickHint}>
              {action.hint}
            </Text>
          </View>
        </PressableScale>
      ))}
    </View>
  );
}

export type LibraryPlaylistRowData = {
  id: string;
  title: string;
  subtitle: string;
  artwork?: string;
  icon?: BlockIcon;
  tint?: readonly [string, string];
  onPress: () => void;
  /** Visible overflow menu; omit for system rows that have no destructive action. */
  menu?: MenuOption[];
};

const DEFAULT_ICON: BlockIcon = { ios: 'music.note', android: 'music_note', web: 'music_note' };
const THUMB = 52;

/**
 * One saved playlist (or the pinned Top 50). The ⋮ button is a sibling of the
 * pressable row so opening the menu can never also start playback, and it is
 * always visible — long-press-only actions are undiscoverable and impossible
 * to reach with a screen reader.
 */
export function LibraryPlaylistRow({ item }: { item: LibraryPlaylistRowData }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const { title, subtitle, artwork, icon, tint, onPress, menu } = item;
  const visibleArtwork = useVisibleArtwork(artwork ? rowArtwork(artwork) : undefined);

  return (
    <View style={styles.row}>
      <PressableScale
        onPress={onPress}
        style={styles.rowMain}
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${subtitle}`}>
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
            colors={tint ?? tc.gradients.midnight}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.thumb, styles.thumbGradient]}>
            <SymbolView name={icon ?? DEFAULT_ICON} size={22} tintColor={tc.text} />
          </LinearGradient>
        )}
        <View style={styles.rowText}>
          <Text numberOfLines={1} style={styles.rowTitle}>
            {title}
          </Text>
          <Text numberOfLines={1} style={styles.rowSubtitle}>
            {subtitle}
          </Text>
        </View>
      </PressableScale>

      {menu && menu.length > 0 ? (
        <TrackMenuButton
          trigger="tap"
          options={menu}
          accessibilityLabel={`More options for ${title}`}
        />
      ) : (
        <View style={styles.chevron} accessible={false}>
          <SymbolView
            name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
            size={16}
            tintColor={tc.textSecondary}
          />
        </View>
      )}
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  quickRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  quick: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexGrow: 1,
    flexBasis: 0,
    minHeight: 64,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  quickIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  quickLabel: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: c.text,
  },
  quickHint: {
    ...type.micro,
    color: c.textSecondary,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: THUMB + spacing.sm * 2,
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingLeft: spacing.sm,
    paddingVertical: spacing.sm,
    minWidth: 0,
  },
  thumb: {
    width: THUMB,
    height: THUMB,
    borderRadius: radius.sm,
    backgroundColor: c.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  thumbGradient: {
    borderWidth: 0,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: c.text,
  },
  rowSubtitle: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  chevron: {
    width: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
