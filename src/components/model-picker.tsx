import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SymbolView } from 'expo-symbols';

import { AnimatedSheet } from '@/components/animated-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { control, fonts, radius, spacing, type } from '@/constants/tokens';
import type { ProviderKeys } from '@/state/api-keys';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import {
  CHAT_MODELS,
  chatModel,
  type ChatModelId,
  type ChatModelOption,
} from '@/state/model-choice';

type ModelPickerProps = {
  value: ChatModelId;
  /** The model that produced the latest reply, for Auto's chip label. */
  lastModel: ChatModelId | null;
  /** Saved provider keys; models without one are shown as unavailable. */
  keys: ProviderKeys | null;
  /** Text-only routes are hidden while files are waiting to be sent. */
  hasAttachments?: boolean;
  onChange: (id: ChatModelId) => void;
};

function isAvailable(
  option: ChatModelOption,
  keys: ProviderKeys | null,
): boolean {
  // Keys are still loading — keep every row tappable rather than flashing a
  // disabled state on first open.
  if (!keys || !option.provider) return true;
  return Boolean(keys[option.provider]);
}

function missingKeyHint(option: ChatModelOption): string {
  if (option.provider === 'gemini') return 'Add a Gemini key in API keys.';
  if (option.provider === 'nvidia') return 'Add an NVIDIA key in API keys.';
  if (option.provider === 'freeai') return 'Add a FreeAI token in API keys.';
  return '';
}

/**
 * Compact model selector for the chat header. The chip names the model in
 * use; tapping it opens a bottom sheet with the fallback chain and the models.
 * Auto shows the last model that answered beside it.
 */
export function ModelPicker({
  value,
  lastModel,
  keys,
  hasAttachments = false,
  onChange,
}: ModelPickerProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [open, setOpen] = useState(false);
  const { height: windowHeight } = useWindowDimensions();
  const current = chatModel(value);
  const last = lastModel ? chatModel(lastModel) : null;
  const chipLabel = value === 'auto' && last ? `Auto · ${last.short}` : current.short;
  const visibleModels = hasAttachments
    ? CHAT_MODELS.filter((option) => option.supportsAttachments !== false)
    : CHAT_MODELS;

  const choose = (option: ChatModelOption) => {
    if (!isAvailable(option, keys)) return;
    onChange(option.id);
    setOpen(false);
  };
  const openApiKeys = useCallback(() => {
    setOpen(false);
    router.push('/api-keys');
  }, []);
  const needsKey = visibleModels.some((option) => !isAvailable(option, keys));

  return (
    <>
      <PressableScale
        onPress={() => setOpen(true)}
        haptic
        hitSlop={8}
        style={styles.chip}
        accessibilityRole="button"
        accessibilityLabel={`Model: ${current.label}. Tap to change.`}>
        <Text
          numberOfLines={1}
          style={[styles.chipText, value !== 'auto' && styles.chipTextActive]}>
          {chipLabel}
        </Text>
        <SymbolView
          name={{ ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }}
          size={11}
          tintColor={tc.textSecondary}
        />
      </PressableScale>

      <AnimatedSheet
        visible={open}
        onClose={() => setOpen(false)}
        maxHeight={Math.round(windowHeight * 0.8)}>
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle}>Model</Text>
          <Text style={styles.sheetBody}>
            {hasAttachments
              ? 'Files need Gemini, so NVIDIA and FreeAI are hidden while files are attached.'
              : 'Free-tier routes. Gemini Auto handles files; NVIDIA and FreeAI are text only.'}
          </Text>
        </View>

        <ScrollView
          style={styles.listScroll}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          bounces={false}
          nestedScrollEnabled>
          {visibleModels.map((option) => {
            const selected = option.id === value;
            const available = isAvailable(option, keys);
            return (
              <PressableScale
                key={option.id}
                onPress={available ? () => choose(option) : undefined}
                // `onPress={undefined}` alone still scales and focuses the row,
                // so an unavailable model looked and felt selectable.
                disabled={!available}
                haptic={available}
                style={[
                  styles.row,
                  selected && styles.rowSelected,
                  !available && styles.rowDisabled,
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected, disabled: !available }}
                accessibilityLabel={`${option.label}. ${
                  available ? option.hint : missingKeyHint(option)
                }`}>
                <View style={styles.rowBody}>
                  <Text style={[styles.rowLabel, selected && styles.rowLabelSelected]}>
                    {option.label}
                  </Text>
                  <Text style={styles.rowHint}>
                    {available ? option.hint : missingKeyHint(option)}
                  </Text>
                </View>
                {selected && (
                  <SymbolView
                    name={{ ios: 'checkmark', android: 'check', web: 'check' }}
                    size={16}
                    tintColor={tc.accent}
                  />
                )}
              </PressableScale>
            );
          })}
        </ScrollView>

        {needsKey && (
          <PressableScale
            onPress={openApiKeys}
            haptic
            style={styles.keyLink}
            accessibilityRole="button"
            accessibilityLabel="Open API keys"
            accessibilityHint="Add the key for an unavailable model">
            <Text style={styles.keyLinkText}>Open API keys</Text>
            <SymbolView
              name={{ ios: 'arrow.up.right', android: 'open_in_new', web: 'open_in_new' }}
              size={14}
              tintColor={tc.accent}
            />
          </PressableScale>
        )}

        {value === 'auto' && last && (
          <Text style={styles.foot}>Last reply came from {last.label}.</Text>
        )}
      </AnimatedSheet>
    </>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: control.md,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    flexShrink: 0,
  },
  chipText: {
    ...type.label,
    color: c.textSecondary,
    maxWidth: 150,
  },
  chipTextActive: {
    color: c.accent,
  },
  sheetHead: {
    gap: 2,
  },
  sheetTitle: {
    ...type.heading,
    color: c.text,
  },
  sheetBody: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  listScroll: {
    flexShrink: 1,
  },
  list: {
    gap: spacing.xs,
  },
  row: {
    minHeight: control.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  rowSelected: {
    backgroundColor: c.accentSoft,
    borderColor: c.accentLine,
  },
  rowDisabled: {
    // No group opacity: it dropped the "add a key" hint to 2.72:1. The row is
    // inert via `disabled`, and the hint text already explains why.
    backgroundColor: c.surface1,
    borderColor: c.hairlineSoft,
  },
  rowBody: {
    flex: 1,
    gap: 1,
  },
  rowLabel: {
    ...type.body,
    fontFamily: fonts.bodySemiBold,
    color: c.text,
  },
  rowLabelSelected: {
    color: c.accent,
  },
  rowHint: {
    ...type.caption,
    color: c.textSecondary,
  },
  keyLink: {
    minHeight: control.md,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: c.accentSoft,
  },
  keyLinkText: {
    ...type.bodySemiBold,
    color: c.accent,
  },
  foot: {
    ...type.caption,
    color: c.textSecondary,
  },
});
