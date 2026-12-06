import { SymbolView } from 'expo-symbols';
import { useState, type ReactNode } from 'react';
import {
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { control, icon as iconSize, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

const SEARCH_ICON = { ios: 'magnifyingglass', android: 'search', web: 'search' } as const;
const CLEAR_ICON = { ios: 'xmark.circle.fill', android: 'cancel', web: 'cancel' } as const;

type SearchFieldProps = {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  onSubmit?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  autoFocus?: boolean;
  /** Replaces the leading search glyph — e.g. a back chevron in search mode. */
  leading?: ReactNode;
  /** Optional trailing content rendered before the clear button. */
  trailing?: ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  returnKeyType?: TextInputProps['returnKeyType'];
};

/** Height is a comfortable 52dp — above the 48dp touch floor, below a button. */
const HEIGHT = control.touch + spacing.xs;

/**
 * The app's single search input.
 *
 * Search had three hand-built variants (Search, Files header, Files sheet)
 * with different heights, radii, and focus rings. This is the one field they
 * all use now: 52dp, token colours, an accent focus border, a clear button,
 * and an optional leading slot for search-mode back navigation.
 */
export function SearchField({
  value,
  onChangeText,
  placeholder = 'Search',
  onSubmit,
  onFocus,
  onBlur,
  autoFocus,
  leading,
  trailing,
  style,
  accessibilityLabel,
  returnKeyType = 'search',
}: SearchFieldProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [focused, setFocused] = useState(false);

  return (
    <View style={[styles.wrap, focused && styles.wrapFocused, style]}>
      {leading ? <View style={styles.leading}>{leading}</View> : null}
      {!leading ? (
        <SymbolView
          name={SEARCH_ICON}
          size={iconSize.md}
          tintColor={focused ? tc.accent : tc.textSecondary}
          style={styles.searchGlyph}
        />
      ) : null}
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={tc.textSecondary}
        style={styles.input}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={autoFocus}
        returnKeyType={returnKeyType}
        onSubmitEditing={onSubmit}
        onFocus={() => {
          setFocused(true);
          onFocus?.();
        }}
        onBlur={() => {
          setFocused(false);
          onBlur?.();
        }}
        accessibilityLabel={accessibilityLabel ?? placeholder}
        accessibilityRole="search"
        selectionColor={tc.accent}
        cursorColor={tc.accent}
      />
      {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
      {value.length > 0 ? (
        <PressableScale
          onPress={() => onChangeText('')}
          hitSlop={spacing.md}
          style={styles.clear}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          haptic={false}>
          <SymbolView name={CLEAR_ICON} size={iconSize.sm} tintColor={tc.textSecondary} />
        </PressableScale>
      ) : null}
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  wrap: {
    height: HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md2,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  wrapFocused: {
    borderColor: c.accentBorder,
    backgroundColor: c.surface2,
  },
  searchGlyph: {
    marginLeft: spacing.xxs,
  },
  leading: {
    marginLeft: -spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    height: '100%',
    padding: 0,
    ...type.body,
    color: c.text,
  },
  trailing: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  clear: {
    width: control.sm,
    height: control.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
