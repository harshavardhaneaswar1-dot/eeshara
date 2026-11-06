import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { useRef, useState } from 'react';
import { Dimensions, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';

import { colors, fonts, motion, radius, shadow, spacing, type } from '@/constants/tokens';
import { PressableScale } from '@/components/pressable-scale';
import { haptics } from '@/utils/haptics';

export type MenuOption = {
  key: string;
  label: string;
  icon: { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };
  onSelect: () => void;
  /** Destructive actions render in the danger tone. */
  tone?: 'danger';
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

const MENU_WIDTH = 200;
const MENU_ITEM_HEIGHT = 46;
const EDGE_MARGIN = 12;
/** Hold duration before the menu opens. */
const HOLD_DELAY = 280;

export function TrackMenuButton({
  options,
  accessibilityLabel,
  trigger = 'tap',
}: TrackMenuButtonProps) {
  const anchorRef = useRef<View>(null);
  const [position, setPosition] = useState<{ left: number; top: number; openedBelow: boolean } | null>(
    null,
  );

  const open = () => {
    // Confirmation buzz: the press-in tick already played, this is the
    // "menu is up" moment after the hold completes.
    haptics.medium();
    anchorRef.current?.measureInWindow((x, y, w, h) => {
      const { width, height } = Dimensions.get('window');
      const menuHeight = options.length * MENU_ITEM_HEIGHT + spacing.sm;
      const left = Math.min(Math.max(x + w - MENU_WIDTH, EDGE_MARGIN), width - MENU_WIDTH - EDGE_MARGIN);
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
            tintColor={colors.textSecondary}
          />
        </PressableScale>
      </View>

      <Modal visible={position !== null} transparent animationType="fade" onRequestClose={close}>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Dismiss menu">
          {position && (
            <Animated.View
              entering={(position.openedBelow ? FadeInDown : FadeInUp).duration(motion.micro)}
              style={[styles.menu, { left: position.left, top: position.top }]}
              accessibilityRole="menu">
              {options.map((option, index) => (
                <PressableScale
                  key={option.key}
                  onPress={() => {
                    close();
                    option.onSelect();
                  }}
                  style={[styles.item, index !== options.length - 1 && styles.itemDivider]}
                  accessibilityRole="menuitem"
                  accessibilityLabel={option.label}>
                  <SymbolView
                    name={option.icon}
                    size={17}
                    tintColor={option.tone === 'danger' ? colors.danger : colors.accent}
                    style={styles.itemIcon}
                  />
                  <Text
                    style={[styles.itemLabel, option.tone === 'danger' && styles.itemLabelDanger]}>
                    {option.label}
                  </Text>
                </PressableScale>
              ))}
            </Animated.View>
          )}
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  anchor: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  button: {
    width: 36,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  backdrop: {
    flex: 1,
    backgroundColor: colors.scrim,
  },
  menu: {
    position: 'absolute',
    width: MENU_WIDTH,
    paddingVertical: spacing.xs / 2,
    borderRadius: radius.sm,
    backgroundColor: colors.glassStrong,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    ...shadow.floating,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    height: MENU_ITEM_HEIGHT,
    paddingHorizontal: spacing.md,
  },
  itemDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairlineSoft,
  },
  itemIcon: {
    width: 20,
  },
  itemLabel: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: colors.text,
  },
  itemLabelDanger: {
    color: colors.danger,
  },
});
