import { RouteErrorFallback } from '@/components/route-error-fallback';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyboardStickyView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyBlock } from '@/components/home/empty-block';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { useToast } from '@/components/toast';
import { border, control, icon, opacity, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import {
  MAX_AUTOMATIC_NOTES,
  MAX_MANUAL_NOTES,
  MAX_NOTE_CHARS,
  addMemory,
  clearMemory,
  isMemoryLoadFailed,
  loadAutoMemoryEnabled,
  loadMemory,
  removeMemory,
  setAutoMemoryEnabled,
  type MemoryNote,
} from '@/state/memory';
import {
  listIndexedDocuments,
  removeIndexedDocument,
  type IndexedDocumentSummary,
} from '@/intelligence/rag/document-store';
import { confirm } from '@/utils/confirm';
import { haptics } from '@/utils/haptics';

/** The composer caps input at MAX_NOTE_CHARS and the store trims on save. */
const MAX_NOTE_LENGTH = MAX_NOTE_CHARS;
/** Switch the counter to its warning colour this close to the cap. */
const COUNTER_WARNING_AT = MAX_NOTE_LENGTH - 50;

/**
 * Small, user-authored memory. Notes are sent to the assistant as context with
 * every chat turn, so the user stays in control of what the model remembers.
 */
export default function MemoryScreen() {
const tc = useThemedColors();
const styles = useThemedStyles(stylesFactory);
  const toast = useToast();
  const bottomInset = useMiniPlayerInset();
  const [notes, setNotes] = useState<MemoryNote[]>([]);
  const [automaticEnabled, setAutomaticEnabled] = useState(false);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [documents, setDocuments] = useState<IndexedDocumentSummary[]>([]);
  const [documentsLoading, setDocumentsLoading] = useState(true);

  const reloadDocuments = useCallback(async () => {
    try {
      setDocuments(await listIndexedDocuments());
    } catch {
      setDocuments([]);
    } finally {
      setDocumentsLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    listIndexedDocuments()
      .then((items) => {
        if (!cancelled) setDocuments(items);
      })
      .catch(() => {
        if (!cancelled) setDocuments([]);
      })
      .finally(() => {
        if (!cancelled) setDocumentsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [retryToken]);

  const removeDocument = useCallback(
    async (document: IndexedDocumentSummary) => {
      const ok = await confirm({
        title: 'Remove from AI knowledge?',
        message: `“${document.name}” will no longer be used as a document source. The original file is not deleted.`,
        confirmLabel: 'Remove',
        destructive: true,
      });
      if (!ok) return;
      try {
        await removeIndexedDocument(document.sourceUri);
        await reloadDocuments();
        haptics.light();
        toast('Removed from AI knowledge');
      } catch {
        toast('Could not remove that document');
      }
    },
    [reloadDocuments, toast],
  );

  useEffect(() => {
    let cancelled = false;
    Promise.all([loadMemory(), loadAutoMemoryEnabled()])
      .then(([items, enabled]) => {
        if (cancelled) return;
        setNotes(items);
        setAutomaticEnabled(enabled);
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

  const toggleAutomaticMemory = useCallback(
    async (enabled: boolean) => {
      setAutomaticEnabled(enabled);
      try {
        await setAutoMemoryEnabled(enabled);
        toast(enabled ? 'Automatic memory enabled' : 'Automatic memory paused');
      } catch {
        setAutomaticEnabled(!enabled);
        toast('Could not update automatic memory');
      }
    },
    [toast],
  );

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

  const startEdit = useCallback(
    (note: MemoryNote) => {
      if (editSaving) return;
      // One card edits at a time — switching drops the previous unsaved draft.
      setEditingId(note.id);
      setEditDraft(note.text);
    },
    [editSaving],
  );

  const cancelEdit = useCallback(() => {
    setEditingId(null);
    setEditDraft('');
  }, []);

  const saveEdit = useCallback(async () => {
    const oldNote = notes.find((note) => note.id === editingId);
    if (!oldNote || editSaving) return;
    const text = editDraft.trim();
    if (!text || text === oldNote.text) return;

    setEditSaving(true);
    try {
      // The store is append-only, so an edit re-adds the note (which lands at
      // the top) and then drops the old copy; local state mirrors that move.
      const note = await addMemory(text);
      if (!note) {
        toast('Could not update that note');
        return;
      }
      await removeMemory(oldNote.id);
      setNotes((previous) => [note, ...previous.filter((item) => item.id !== oldNote.id)]);
      setEditingId(null);
      setEditDraft('');
      haptics.light();
      toast('Note updated');
    } catch {
      toast('Could not update that note');
    } finally {
      setEditSaving(false);
    }
  }, [editDraft, editSaving, editingId, notes, toast]);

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
      message: 'The assistant will stop seeing these notes and automatic memories.',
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

  const editingNote = notes.find((note) => note.id === editingId) ?? null;
  const canSaveEdit =
    editingNote != null && !!editDraft.trim() && editDraft.trim() !== editingNote.text;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader title="Memory" backLabel="Back" />
      <KeyboardStickyView style={styles.flexOffset}>
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + bottomInset }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}>
          <Text style={styles.note}>
            Relevant notes are added to chat context when useful. You can write notes yourself
            or enable automatic memory to save durable preferences and project decisions.
          </Text>

          <View style={styles.automaticRow}>
            <View style={styles.automaticCopy}>
              <Text style={styles.automaticTitle}>Automatic memory</Text>
              <Text style={styles.automaticDescription}>
                When enabled, Eeshara can save a few useful preferences and ongoing project decisions
                from your chats. Review or delete them below.
              </Text>
            </View>
            <Switch
              value={automaticEnabled}
              onValueChange={(enabled) => {
                void toggleAutomaticMemory(enabled);
              }}
              trackColor={{ false: tc.hairline, true: tc.accent }}
              thumbColor={tc.onAccent}
              accessibilityLabel="Enable automatic memory"
            />
          </View>

          <View style={styles.composer}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="e.g. I prefer Telugu songs and a 320 kbps stream"
              placeholderTextColor={tc.textSecondary}
              style={styles.input}
              multiline
              maxLength={MAX_NOTE_LENGTH}
              returnKeyType="default"
              submitBehavior="newline"
              accessibilityLabel="New memory note"
            />
            <View style={styles.composerFooter}>
              <NoteCounter length={draft.length} />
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
          </View>

          <View style={styles.listHeader}>
            <Text style={styles.listTitle}>
              {loading
                ? 'Loading…'
                : loadError
                  ? 'Memory unavailable'
                  : `${notes.length} ${notes.length === 1 ? 'note' : 'notes'} · up to ${MAX_MANUAL_NOTES} manual + ${MAX_AUTOMATIC_NOTES} AI-saved`}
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

          {notes.map((note) => {
            const isEditing = note.id === editingId;
            return (
              <View key={note.id} style={[styles.card, isEditing && styles.cardEditing]}>
                {isEditing ? (
                  <>
                    <TextInput
                      value={editDraft}
                      onChangeText={setEditDraft}
                      style={styles.input}
                      multiline
                      maxLength={MAX_NOTE_LENGTH}
                      autoFocus
                      textAlignVertical="top"
                      returnKeyType="default"
                      submitBehavior="newline"
                      accessibilityLabel="Edit memory note"
                    />
                    <View style={styles.editActions}>
                      <NoteCounter length={editDraft.length} />
                      <View style={styles.editButtons}>
                        <PressableScale
                          onPress={cancelEdit}
                          disabled={editSaving}
                          style={styles.cancelButton}
                          accessibilityRole="button"
                          accessibilityLabel="Cancel editing">
                          <Text style={styles.cancelText}>Cancel</Text>
                        </PressableScale>
                        <PressableScale
                          onPress={() => {
                            void saveEdit();
                          }}
                          disabled={!canSaveEdit || editSaving}
                          style={[
                            styles.saveButton,
                            styles.inlineSaveButton,
                            (!canSaveEdit || editSaving) && styles.saveDisabled,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel="Save note changes">
                          <Text style={styles.saveText}>{editSaving ? 'Saving…' : 'Save'}</Text>
                        </PressableScale>
                      </View>
                    </View>
                  </>
                ) : (
                  <>
                    <View style={styles.cardCopy}>
                      {note.source === 'automatic' && (
                        <Text style={styles.automaticTag}>AI-saved</Text>
                      )}
                      <Text style={styles.cardText}>{note.text}</Text>
                    </View>
                    <View style={styles.cardActions}>
                      <PressableScale
                        onPress={() => startEdit(note)}
                        disabled={editSaving}
                        hitSlop={10}
                        style={styles.cardIconButton}
                        accessibilityRole="button"
                        accessibilityLabel="Edit note">
                        <SymbolView
                          name={{ ios: 'pencil', android: 'edit', web: 'edit' }}
                          size={icon.sm}
                          tintColor={tc.textSecondary}
                        />
                      </PressableScale>
                      <PressableScale
                        onPress={() => remove(note)}
                        hitSlop={10}
                        style={styles.cardIconButton}
                        accessibilityRole="button"
                        accessibilityLabel="Forget this note">
                        <SymbolView
                          name={{ ios: 'trash', android: 'delete', web: 'delete' }}
                          size={16}
                          tintColor={tc.danger}
                        />
                      </PressableScale>
                    </View>
                  </>
                )}
              </View>
            );
          })}

          <View style={styles.listHeader}>
            <Text style={styles.listTitle}>
              Document knowledge
              {documents.length > 0 ? ` · ${documents.length}` : ''}
            </Text>
          </View>
          <Text style={styles.documentsHint}>
            Files you add with “Add to AI” are stored on this device for document Q&amp;A.
            Remove a document here at any time; the original file is never deleted.
          </Text>
          {documentsLoading ? (
            <Text style={styles.documentsHint}>Loading documents…</Text>
          ) : documents.length === 0 ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>No documents yet</Text>
              <Text style={styles.emptyBody}>
                Open a PDF, text file or sheet and tap Add to AI to make it searchable in chat.
              </Text>
            </View>
          ) : (
            documents.map((document) => (
              <View key={document.id} style={styles.card}>
                <View style={styles.cardCopy}>
                  <Text style={styles.cardText}>{document.name}</Text>
                  <Text style={styles.documentsHint}>
                    {document.chunkCount} {document.chunkCount === 1 ? 'section' : 'sections'}
                  </Text>
                </View>
                <View style={styles.cardActions}>
                  <PressableScale
                    onPress={() => {
                      void removeDocument(document);
                    }}
                    hitSlop={10}
                    style={styles.cardIconButton}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${document.name} from AI knowledge`}>
                    <SymbolView
                      name={{ ios: 'trash', android: 'delete', web: 'delete' }}
                      size={16}
                      tintColor={tc.danger}
                    />
                  </PressableScale>
                </View>
              </View>
            ))
          )}
        </ScrollView>
            </KeyboardStickyView>
    </SafeAreaView>
  );
}

/**
 * Live "128 / 500" readout. It turns into a polite live region only near the
 * cap, so a screen reader is not announcing every single keystroke.
 */
function NoteCounter({ length }: { length: number }) {
const styles = useThemedStyles(stylesFactory);
  const nearLimit = length >= COUNTER_WARNING_AT;
  return (
    <Text
      style={[styles.counter, nearLimit && styles.counterWarning]}
      accessibilityLiveRegion={nearLimit ? 'polite' : 'none'}
      accessibilityLabel={`${length} of ${MAX_NOTE_LENGTH} characters used`}>
      {length} / {MAX_NOTE_LENGTH}
    </Text>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: c.bg,
  },
  flex: {
    flex: 1,
  },
  flexOffset: {
    flex: 1,
    paddingBottom: spacing.md,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  note: {
    ...type.body,
    color: c.textSecondary,
    marginBottom: spacing.lg,
  },
  automaticRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    marginBottom: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  automaticCopy: {
    flex: 1,
    gap: spacing.xs,
  },
  automaticTitle: {
    ...type.bodySemiBold,
    color: c.text,
  },
  automaticDescription: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  automaticTag: {
    ...type.caption,
    color: c.accent,
    marginBottom: spacing.xs,
  },
  cardCopy: {
    flex: 1,
  },
  composer: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: c.surface1,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.glass,
  },
  composerFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  counter: {
    ...type.timecode,
    color: c.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  counterWarning: {
    color: c.warning,
  },
  input: {
    minHeight: 76,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: c.surface2,
    color: c.text,
    ...type.bodyLg,
    textAlignVertical: 'top',
  },
  saveButton: {
    alignSelf: 'flex-end',
    minHeight: control.md,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
  },
  saveDisabled: {
    opacity: opacity.disabled,
  },
  saveText: {
    ...type.button,
    color: c.onAccent,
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
    color: c.textSecondary,
  },
  clearText: {
    ...type.bodySemiBold,
    color: c.danger,
  },
  empty: {
    padding: spacing.xl,
    borderRadius: radius.lg,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    alignItems: 'center',
    gap: spacing.xs,
  },
  emptyTitle: {
    ...type.heading,
    color: c.text,
  },
  emptyBody: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  cardText: {
    ...type.body,
    flex: 1,
    color: c.text,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  cardIconButton: {
    width: control.md,
    height: control.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardEditing: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  editActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  editButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  cancelButton: {
    minHeight: control.md,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: c.glass,
    borderWidth: border.thin,
    borderColor: c.hairlineSoft,
  },
  cancelText: {
    ...type.button,
    color: c.textSecondary,
  },
  inlineSaveButton: {
    alignSelf: 'center',
  },
  documentsHint: {
    ...type.bodySm,
    color: c.textSecondary,
    marginBottom: spacing.sm,
  },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="memory" />;
}
