import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { AnimatedSheet } from '@/components/animated-sheet';
import { FilesTab, type FileSort } from '@/components/files/files-tab';
import { PressableScale } from '@/components/pressable-scale';
import { TabScreen } from '@/components/tabs/tab-screen';
import { colors, control, fonts, radius, spacing, type } from '@/constants/tokens';

type SortOption = {
  id: FileSort;
  label: string;
  icon: { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };
};

const SORT_OPTIONS: SortOption[] = [
  {
    id: 'oldest',
    label: 'Old to new',
    icon: { ios: 'clock', android: 'schedule', web: 'schedule' },
  },
  {
    id: 'newest',
    label: 'New to old',
    icon: { ios: 'clock.arrow.circlepath', android: 'history', web: 'history' },
  },
  {
    id: 'az',
    label: 'A to Z',
    icon: { ios: 'textformat', android: 'sort_by_alpha', web: 'sort_by_alpha' },
  },
  {
    id: 'za',
    label: 'Z to A',
    icon: { ios: 'textformat', android: 'sort_by_alpha', web: 'sort_by_alpha' },
  },
];

export default function FilesRoute() {
  const [menuVisible, setMenuVisible] = useState(false);
  const [sort, setSort] = useState<FileSort>('newest');
  // Component-only for now: the query is held here and wired to the list later.
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);

  return (
    <>
      <TabScreen
        header={
          <View style={styles.headerRow}>
            <View style={styles.headerLeft}>
              <PressableScale
                onPress={() => setMenuVisible(true)}
                hitSlop={10}
                style={styles.menuButton}
                accessibilityRole="button"
                accessibilityLabel="Open files menu">
                <SymbolView
                  name={{ ios: 'line.3.horizontal', android: 'menu', web: 'menu' }}
                  size={22}
                  tintColor={colors.text}
                />
              </PressableScale>
              <Text style={styles.title} accessibilityRole="header">
                Files
              </Text>
            </View>
          </View>
        }>
        <FilesTab sort={sort} />
      </TabScreen>

      <AnimatedSheet
        visible={menuVisible}
        onClose={() => setMenuVisible(false)}
        maxHeight="60%">
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle} accessibilityRole="header">
            Sort files
          </Text>
          <Text style={styles.sheetCaption}>Search or choose the order of the Files list.</Text>
        </View>

        <View style={[styles.searchField, searchFocused && styles.searchFieldFocused]}>
          <SymbolView
            name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
            size={16}
            tintColor={colors.textSecondary}
          />
          <TextInput
            style={styles.searchInput}
            value={query}
            onChangeText={setQuery}
            placeholder="Search files"
            placeholderTextColor={colors.textSecondary}
            accessibilityLabel="Search files"
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
          />
          {query.length > 0 ? (
            <PressableScale
              onPress={() => setQuery('')}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Clear search text">
              <SymbolView
                name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }}
                size={18}
                tintColor={colors.textSecondary}
              />
            </PressableScale>
          ) : null}
        </View>

        <View style={styles.sortGrid} accessibilityRole="radiogroup" accessibilityLabel="Sort files">
          {SORT_OPTIONS.map((option) => {
            const selected = sort === option.id;
            return (
              <PressableScale
                key={option.id}
                onPress={() => {
                  setSort(option.id);
                  setMenuVisible(false);
                }}
                style={[styles.sortTile, selected && styles.sortTileSelected]}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`Sort ${option.label}`}>
                <View style={styles.sortTileIcon}>
                  <SymbolView name={option.icon} size={15} tintColor={colors.accent} />
                </View>
                <Text
                  numberOfLines={1}
                  style={[styles.sortTileLabel, selected && styles.sortTileLabelSelected]}>
                  {option.label}
                </Text>
              </PressableScale>
            );
          })}
        </View>
      </AnimatedSheet>
    </>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  menuButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  title: {
    ...type.display,
    color: colors.text,
  },
  sheetHead: {
    gap: 2,
  },
  sheetTitle: {
    ...type.title,
    color: colors.text,
  },
  sheetCaption: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  searchField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: control.md,
    borderRadius: radius.lg,
    paddingHorizontal: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  searchFieldFocused: {
    borderColor: colors.accent,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    // 16 also keeps iOS from zooming the field on focus.
    fontSize: 16,
    fontFamily: fonts.body,
    padding: 0,
  },
  sortGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  sortTile: {
    flexGrow: 1,
    flexBasis: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  sortTileSelected: {
    backgroundColor: colors.accentFaint,
    borderColor: colors.accentBorder,
  },
  sortTileIcon: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentFaint,
  },
  sortTileLabel: {
    ...type.bodyMedium,
    color: colors.text,
    flexShrink: 1,
  },
  sortTileLabelSelected: {
    color: colors.accent,
  },
});
