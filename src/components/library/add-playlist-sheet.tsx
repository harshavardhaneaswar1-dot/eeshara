import * as Clipboard from 'expo-clipboard';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native';

import { AnimatedSheet } from '@/components/animated-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { fonts, radius, spacing, type } from '@/constants/tokens';
import { useSavedPlaylists } from '@/state/playlists';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';

type Props = {
  visible: boolean;
  onClose: () => void;
};

/**
 * Paste a JioSaavn or YouTube playlist link; we resolve it, then keep only the
 * link + metadata (tracks are fetched when the block is opened).
 */
export function AddPlaylistSheet({ visible, onClose }: Props) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const { addPlaylist } = useSavedPlaylists();
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setLink('');
    setError(null);
    setBusy(false);
  };

  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const paste = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      if (text) {
        setLink(text.trim());
        setError(null);
      } else {
        setError('Your clipboard is empty.');
      }
    } catch {
      setError('Could not read the clipboard.');
    }
  };

  const submit = async () => {
    if (busy || link.trim().length === 0) return;
    setBusy(true);
    setError(null);
    const result = await addPlaylist(link);
    if (result.ok) {
      reset();
      onClose();
      return;
    }
    setError(result.error);
    setBusy(false);
  };

  return (
    <AnimatedSheet visible={visible} onClose={close} dismissible={!busy}>
      <View style={styles.head}>
        <SymbolView
          name={{ ios: 'plus.circle.fill', android: 'add_circle', web: 'add_circle' }}
          size={20}
          tintColor={tc.accent}
        />
        <Text style={styles.title}>Add playlist</Text>
      </View>
      <Text style={styles.body}>
        Paste a JioSaavn or YouTube playlist link. It is saved to your library and the songs load
        when you open it.
      </Text>

      <View style={styles.inputRow}>
        <TextInput
          value={link}
          onChangeText={(text) => {
            setLink(text);
            setError(null);
          }}
          placeholder="https://…"
          placeholderTextColor={tc.textSecondary}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="done"
          onSubmitEditing={submit}
          style={styles.input}
          accessibilityLabel="Playlist link"
        />
        <PressableScale
          onPress={paste}
          hitSlop={8}
          style={styles.pasteButton}
          accessibilityRole="button"
          accessibilityLabel="Paste from clipboard">
          <Text style={styles.pasteLabel}>Paste</Text>
        </PressableScale>
      </View>

      {error && (
        <Text
          style={styles.error}
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive">
          {error}
        </Text>
      )}

      <PressableScale
        onPress={() => {
          haptics.medium();
          submit();
        }}
        haptic={false}
        disabled={busy || link.trim().length === 0}
        style={[styles.submit, (busy || link.trim().length === 0) && styles.submitDisabled]}
        accessibilityRole="button"
        accessibilityLabel="Save playlist to library">
        {busy ? (
          <ActivityIndicator size="small" color={tc.accentInk} />
        ) : (
          <Text style={styles.submitLabel}>Add to library</Text>
        )}
      </PressableScale>
    </AnimatedSheet>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: {
    ...type.heading,
    color: c.text,
  },
  body: {
    ...type.bodySm,
    color: c.textSecondary,
    lineHeight: 18,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  input: {
    flex: 1,
    height: 46,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    color: c.text,
    ...type.body,
  },
  pasteButton: {
    height: 46,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  pasteLabel: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: c.text,
  },
  error: {
    ...type.bodySm,
    color: c.danger,
  },
  submit: {
    height: 46,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accent,
  },
  submitDisabled: {
    opacity: 0.4,
  },
  submitLabel: {
    ...type.body,
    fontFamily: fonts.bodySemiBold,
    color: c.accentInk,
  },
});
