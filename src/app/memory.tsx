import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyBlock } from '@/components/home/empty-block';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { useToast } from '@/components/toast';
import { colors, control, opacity, radius, spacing, type } from '@/constants/tokens';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import {
    addMemory,
    clearMemory,
    isMemoryLoadFailed,
    loadMemory,
    removeMemory,
    type MemoryNote,
} from '@/state/memory';
import { confirm } from '@/utils/confirm';
import { haptics } from '@/utils/haptics';

/**
 * Small, user-authored memory. Notes are sent to the assistant as context with
 * every chat turn, so the user stays in control of what the model remembers.
 */
export default function MemoryScreen() {
  const toast = useToast();
  const bottomInset = useMiniPlayerInset();
  const [notes, setNotes] = useState<MemoryNote[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadMemory()
      .then((items) => {
        if (cancelled) return;
        setNotes(items);
        // `loadMemory` resolves even on failure; check the store flag so a read
        // error is not shown as "no notes".
        setLoadError(isMemoryLoadFailed());
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [retryToken]);

  const save = useCallback(async () => {
    const text = draft.trim();
    if (!text || saving) return;
    setSaving(true);
    try {
      const note = await addMemory(text);
      if (!note) return;
      setNotes((previous) => [note, ...previous]);
      setDraft('');
      haptics.light();
      toast('Saved to memory');
    } catch {
      toast('Could not save that note');
    } finally {
      setSaving(false);
    }
  }, [draft, saving, toast]);

  const remove = useCallback(
    async (note: MemoryNote) => {
      const ok = await confirm({
        title: 'Forget this note?',
        message: note.text,
        confirmLabel: 'Forget',
        destructive: true,
      });
      if (!ok) return;
      removeMemory(note.id)
        .then(() => {
          setNotes((previous) => previous.filter((item) => item.id !== note.id));
          haptics.light();
          toast('Forgotten');
        })
        .catch(() => toast('Could not remove that note'));
    },
    [toast],
  );

  const clearAll = useCallback(async () => {
    if (notes.length === 0) return;
    const ok = await confirm({
      title: 'Clear all memory?',
      message: 'The assistant will stop seeing these notes.',
      confirmLabel: 'Clear all',
      destructive: true,
    });
    if (!ok) return;
    clearMemory()
      .then(() => {
        setNotes([]);
        haptics.medium();
        toast('Memory cleared');
      })
      .catch(() => toast('Could not clear memory'));
  }, [notes.length, toast]);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader title="Memory" backLabel="Back" />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + bottomInset }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <Text style={styles.note}>
          Notes here are sent with your chat messages so the assistant can remember preferences,
          people, or plans. They are user notes — not a hidden persona.
        </Text>

        <View style={styles.composer}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="e.g. I prefer Telugu songs and a 320 kbps stream"
            placeholderTextColor={colors.textSecondary}
            style={styles.input}
            multiline
            maxLength={500}
            accessibilityLabel="New memory note"
          />
          <PressableScale
            onPress={() => {
              void save();
            }}
            disabled={!draft.trim() || saving}
            style={[styles.saveButton, (!draft.trim() || saving) && styles.saveDisabled]}
            accessibilityRole="button"
            accessibilityLabel="Save memory note">
            <Text style={styles.saveText}>{saving ? 'Saving…' : 'Save note'}</Text>
          </PressableScale>
        </View>

        <View style={styles.listHeader}>
          <Text style={styles.listTitle}>
            {loading
              ? 'Loading…'
              : loadError
                ? 'Memory unavailable'
                : `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`}
          </Text>
          {notes.length > 0 && (
            <PressableScale
              onPress={clearAll}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Clear all memory">
              <Text style={styles.clearText}>Clear all</Text>
            </PressableScale>
          )}
        </View>

        {!loading && loadError && (
          <EmptyBlock
            tone="danger"
            icon={{ ios: 'exclamationmark.triangle', android: 'warning', web: 'warning' }}
            title="Couldn't load memory"
            body="Your saved notes could not be read. Try again."
            actionLabel="Try again"
            onAction={() => {
              setLoading(true);
              setLoadError(false);
              setRetryToken((token) => token + 1);
            }}
          />
        )}

        {!loading && !loadError && notes.length === 0 && (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>Nothing saved yet</Text>
            <Text style={styles.emptyBody}>
              Add a note above. Keep it short — a sentence or two is easiest for the model to use.
            </Text>
          </View>
        )}

        {notes.map((note) => (
          <View key={note.id} style={styles.card}>
            <Text style={styles.cardText}>{note.text}</Text>
            <PressableScale
              onPress={() => remove(note)}
              hitSlop={10}
              style={styles.deleteButton}
              accessibilityRole="button"
              accessibilityLabel="Forget this note">
              <SymbolView
                name={{ ios: 'trash', android: 'delete', web: 'delete' }}
                size={16}
                tintColor={colors.danger}
              />
            </PressableScale>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  note: {
    ...type.body,
    color: colors.textSecondary,
    marginBottom: spacing.lg,
  },
  composer: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.glass,
  },
  input: {
    minHeight: 76,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    color: colors.text,
    ...type.bodyLg,
    textAlignVertical: 'top',
  },
  saveButton: {
    alignSelf: 'flex-end',
    minHeight: control.md,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  saveDisabled: {
    opacity: opacity.disabled,
  },
  saveText: {
    ...type.button,
    color: colors.accentInk,
  },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
  },
  listTitle: {
    ...type.overline,
    color: colors.textSecondary,
  },
  clearText: {
    ...type.bodySemiBold,
    color: colors.danger,
  },
  empty: {
    padding: spacing.xl,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    alignItems: 'center',
    gap: spacing.xs,
  },
  emptyTitle: {
    ...type.heading,
    color: colors.text,
  },
  emptyBody: {
    ...type.bodySm,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  cardText: {
    ...type.body,
    flex: 1,
    color: colors.text,
  },
  deleteButton: {
    width: control.md,
    height: control.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
