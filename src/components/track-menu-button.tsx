import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { Fragment, useRef, useState } from 'react';
import { Dimensions, Modal, Pressable, StyleSheet, Text, View, type ViewInstance } from 'react-native';
import Animated, { FadeInDown, FadeInUp, useReducedMotion } from 'react-native-reanimated';

import { control, fonts, motion, radius, shadow, spacing, type } from '@/constants/tokens';
import { PressableScale } from '@/components/pressable-scale';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';

export type MenuOption = {
  key: string;
  label: string;
  icon: { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };
  onSelect: () => void;
  /**
   * One short supporting line under the label. Omit it and the item stays a
   * single label row — no blank second line is reserved.
   */
  description?: string;
  /**
   * Heading for a run of adjacent options, e.g. "Queue" or "Go to". Adjacent
   * options sharing a section render under one header; options without one
   * render without a header. Destructive options always sort last.
   */
  section?: string;
  /** Destructive actions render in the danger tone. Defaults to 'default'. */
  tone?: 'default' | 'danger';
};

type TrackMenuButtonProps = {
  options: MenuOption[];
  accessibilityLabel?: string;
  /**
   * How the menu opens. Defaults to 'hold' — a bare tap would fight the row's
   * own tap-to-play target on lists where the button sits inside it. Pass
   * 'tap' when the button is a sibling of the pressable row instead.
   */
  trigger?: 'tap' | 'hold';
};

type MenuGroup = {
  title?: string;
  options: MenuOption[];
};

const MENU_WIDTH = 200;
/** Wider only when an option adds a description or section header. */
const MENU_WIDTH_DETAILED = 264;
const MENU_ITEM_HEIGHT = control.touch;
/** Description rows get room for two lines without shrinking the touch target. */
const MENU_ITEM_DESCRIPTION_HEIGHT = 56;
const SECTION_HEADER_HEIGHT = 26;
const EDGE_MARGIN = 12;
/** Hold duration before the menu opens. */
const HOLD_DELAY = 280;

function sectionTitle(section?: string): string | undefined {
  const title = section?.trim();
  return title ? title : undefined;
}

function optionDescription(option: MenuOption): string | undefined {
  const description = option.description?.trim();
  return description ? description : undefined;
}

/** Preserve the caller's order while keeping destructive actions at the end. */
function orderOptions(options: MenuOption[]): MenuOption[] {
  const hasDanger = options.some((option) => option.tone === 'danger');
  if (!hasDanger) return options;
  const safe = options.filter((option) => option.tone !== 'danger');
  const danger = options.filter((option) => option.tone === 'danger');
  return safe.length > 0 ? [...safe, ...danger] : options;
}

/**
 * Collapse adjacent options that share a section into one group. Options
 * without a section form unlabelled runs, so a menu that never passes section
 * metadata still renders as one flat list.
 */
function groupOptions(options: MenuOption[]): MenuGroup[] {
  const groups: MenuGroup[] = [];
  for (const option of options) {
    const title = sectionTitle(option.section);
    const current = groups[groups.length - 1];
    if (current && current.title === title) {
      current.options.push(option);
    } else {
      groups.push({ title, options: [option] });
    }
  }
  return groups;
}

function estimateMenuHeight(groups: MenuGroup[]): number {
  let height = spacing.sm;
  for (const group of groups) {
    if (group.title) height += SECTION_HEADER_HEIGHT;
    for (const option of group.options) {
      height += optionDescription(option) ? MENU_ITEM_DESCRIPTION_HEIGHT : MENU_ITEM_HEIGHT;
    }
  }
  return height;
}

export function TrackMenuButton({
  options,
  accessibilityLabel,
  trigger = 'tap',
}: TrackMenuButtonProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();
  const anchorRef = useRef<ViewInstance>(null);
  const [position, setPosition] = useState<{ left: number; top: number; openedBelow: boolean } | null>(
    null,
  );

  const orderedOptions = orderOptions(options);
  const groups = groupOptions(orderedOptions);
  const detailed = orderedOptions.some((option) =>
    Boolean(optionDescription(option) || sectionTitle(option.section)),
  );
  const menuWidth = detailed ? MENU_WIDTH_DETAILED : MENU_WIDTH;
  const menuHeight = estimateMenuHeight(groups);

  const open = () => {
    // Confirmation buzz: the press-in tick already played, this is the
    // "menu is up" moment after the hold completes.
    haptics.medium();
    anchorRef.current?.measureInWindow((x, y, w, h) => {
      const { width, height } = Dimensions.get('window');
      const left = Math.min(
        Math.max(x + w - menuWidth, EDGE_MARGIN),
        width - menuWidth - EDGE_MARGIN,
      );
      const openedBelow = y + h + 6 + menuHeight <= height - EDGE_MARGIN;
      const top = openedBelow ? y + h + 6 : Math.max(y - 6 - menuHeight, EDGE_MARGIN);
      setPosition({ left, top, openedBelow });
    });
  };

  const close = () => setPosition(null);

  return (
    <>
      <View ref={anchorRef} collapsable={false} style={styles.anchor}>
        <PressableScale
          onPress={trigger === 'tap' ? open : undefined}
          onLongPress={trigger === 'tap' ? undefined : open}
          delayLongPress={HOLD_DELAY}
          onAccessibilityTap={open}
          hitSlop={8}
          style={styles.button}
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel ?? 'More options'}
          accessibilityHint={trigger === 'tap' ? 'Opens more options' : 'Hold for more options'}>
          <SymbolView
            name={{ ios: 'ellipsis', android: 'more_vert', web: 'more_vert' }}
            size={18}
            tintColor={tc.textSecondary}
          />
        </PressableScale>
      </View>

      <Modal
        visible={position !== null}
        transparent
        // Back dismisses the modal through onRequestClose; reduced motion gets
        // no native fade at all, and the menu itself skips its slide-in.
        animationType={reduceMotion ? 'none' : 'fade'}
        onRequestClose={close}>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Dismiss menu">
          {position && (
            <Animated.View
              entering={
                reduceMotion
                  ? undefined
                  : (position.openedBelow ? FadeInDown : FadeInUp).duration(motion.micro)
              }
              style={[styles.menu, { left: position.left, top: position.top, width: menuWidth }]}
              accessibilityRole="menu">
              {groups.map((group, groupIndex) => (
                <Fragment key={`${group.title ?? 'group'}-${groupIndex}`}>
                  {group.title ? (
                    <Text style={styles.sectionHeader} accessibilityRole="header">
                      {group.title}
                    </Text>
                  ) : null}
                  {group.options.map((option, index) => {
                    const description = optionDescription(option);
                    return (
                      <PressableScale
                        key={option.key}
                        onPress={() => {
                          close();
                          option.onSelect();
                        }}
                        haptic
                        style={[
                          styles.item,
                          description ? styles.itemWithDescription : null,
                          index !== group.options.length - 1 && styles.itemDivider,
                        ]}
                        accessibilityRole="menuitem"
                        accessibilityLabel={option.label}
                        accessibilityHint={description}>
                        <SymbolView
                          name={option.icon}
                          size={17}
                          tintColor={option.tone === 'danger' ? tc.danger : tc.accent}
                          style={styles.itemIcon}
                        />
                        <View style={styles.itemText}>
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.itemLabel,
                              option.tone === 'danger' && styles.itemLabelDanger,
                            ]}>
                            {option.label}
                          </Text>
                          {description ? (
                            <Text numberOfLines={1} style={styles.itemDescription}>
                              {description}
                            </Text>
                          ) : null}
                        </View>
                      </PressableScale>
                    );
                  })}
                </Fragment>
              ))}
            </Animated.View>
          )}
        </Pressable>
      </Modal>
    </>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  anchor: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  button: {
    width: control.touch,
    height: control.touch,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  backdrop: {
    flex: 1,
    backgroundColor: c.scrim,
  },
  menu: {
    position: 'absolute',
    paddingVertical: spacing.xs / 2,
    borderRadius: radius.sm,
    backgroundColor: c.surface3,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    ...shadow.floating,
  },
  sectionHeader: {
    ...type.overline,
    height: SECTION_HEADER_HEIGHT,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    color: c.textSecondary,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: MENU_ITEM_HEIGHT,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs / 2,
  },
  itemWithDescription: {
    minHeight: MENU_ITEM_DESCRIPTION_HEIGHT,
  },
  itemDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.hairlineSoft,
  },
  itemIcon: {
    width: 20,
  },
  itemText: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs / 2,
  },
  itemLabel: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: c.text,
  },
  itemLabelDanger: {
    color: c.danger,
  },
  itemDescription: {
    ...type.bodySm,
    color: c.textSecondary,
  },
});
