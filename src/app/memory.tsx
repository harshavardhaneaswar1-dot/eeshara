import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { useToast } from '@/components/toast';
import { colors, fonts, radius, spacing, type } from '@/constants/tokens';
import {
  addMemory,
  clearMemory,
  loadMemory,
  removeMemory,
  type MemoryNote,
} from '@/state/memory';
import { haptics } from '@/utils/haptics';

/**
 * Small, user-authored memory. Notes are sent to the assistant as context with
 * every chat turn, so the user stays in control of what the model remembers.
 */
export default function MemoryScreen() {
  const toast = useToast();
  const [notes, setNotes] = useState<MemoryNote[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadMemory()
      .then((items) => {
        if (!cancelled) setNotes(items);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
    (note: MemoryNote) => {
      Alert.alert('Forget this note?', note.text, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Forget',
          style: 'destructive',
          onPress: () => {
            removeMemory(note.id)
              .then(() => {
                setNotes((previous) => previous.filter((item) => item.id !== note.id));
                haptics.light();
                toast('Forgotten');
              })
              .catch(() => toast('Could not remove that note'));
          },
        },
      ]);
    },
    [toast],
  );

  const clearAll = useCallback(() => {
    if (notes.length === 0) return;
    Alert.alert('Clear all memory?', 'The assistant will stop seeing these notes.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear all',
        style: 'destructive',
        onPress: () => {
          clearMemory()
            .then(() => {
              setNotes([]);
              haptics.medium();
              toast('Memory cleared');
            })
            .catch(() => toast('Could not clear memory'));
        },
      },
    ]);
  }, [notes.length, toast]);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader title="Memory" backLabel="Back" />
      <ScrollView
        contentContainerStyle={styles.content}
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
            {loading ? 'Loading…' : `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`}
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

        {!loading && notes.length === 0 && (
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
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 21,
    textAlignVertical: 'top',
  },
  saveButton: {
    alignSelf: 'flex-end',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  saveDisabled: {
    opacity: 0.45,
  },
  saveText: {
    ...type.label,
    color: colors.bg,
  },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
  },
  listTitle: {
    ...type.label,
    color: colors.textSecondary,
  },
  clearText: {
    ...type.label,
    color: colors.danger,
  },
  empty: {
    padding: spacing.xl,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.glass,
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
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.glass,
  },
  cardText: {
    ...type.body,
    flex: 1,
    color: colors.text,
  },
  deleteButton: {
    padding: spacing.xs,
  },
});
