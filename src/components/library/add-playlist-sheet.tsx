import * as Clipboard from 'expo-clipboard';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { colors, fonts, radius, spacing, type } from '@/constants/tokens';
import { PressableScale } from '@/components/pressable-scale';
import { useSavedPlaylists } from '@/state/playlists';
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
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Dismiss" />
        <View style={styles.sheet} accessibilityRole="menu">
          <View style={styles.head}>
            <SymbolView
              name={{ ios: 'plus.circle.fill', android: 'add_circle', web: 'add_circle' }}
              size={20}
              tintColor={colors.accent}
            />
            <Text style={styles.title}>Add playlist</Text>
          </View>
          <Text style={styles.body}>
            Paste a JioSaavn or YouTube playlist link. It is saved to your library and the songs
            load when you open it.
          </Text>

          <View style={styles.inputRow}>
            <TextInput
              value={link}
              onChangeText={(text) => {
                setLink(text);
                setError(null);
              }}
              placeholder="https://…"
              placeholderTextColor={colors.textSecondary}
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

          {error && <Text style={styles.error}>{error}</Text>}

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
              <ActivityIndicator size="small" color={colors.accentInk} />
            ) : (
              <Text style={styles.submitLabel}>Add to library</Text>
            )}
          </PressableScale>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.scrim,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  sheet: {
    borderRadius: radius.md,
    backgroundColor: colors.glassStrong,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    padding: spacing.lg,
    gap: spacing.md,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: {
    ...type.heading,
    color: colors.text,
  },
  body: {
    ...type.bodySm,
    color: colors.textSecondary,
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
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    color: colors.text,
    fontSize: 14,
    fontFamily: fonts.body,
  },
  pasteButton: {
    height: 46,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  pasteLabel: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: colors.text,
  },
  error: {
    ...type.bodySm,
    color: colors.danger,
  },
  submit: {
    height: 46,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  submitDisabled: {
    opacity: 0.4,
  },
  submitLabel: {
    ...type.body,
    fontFamily: fonts.bodySemiBold,
    color: colors.accentInk,
  },
});
