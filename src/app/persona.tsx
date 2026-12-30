import { RouteErrorFallback } from '@/components/route-error-fallback';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyboardStickyView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyBlock } from '@/components/home/empty-block';
import { ScreenHeader } from '@/components/screen-header';
import { useToast } from '@/components/toast';
import { Button } from '@/components/ui';
import { radius, spacing, type } from '@/constants/tokens';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { loadPersona, savePersona, type Persona } from '@/state/persona';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';

/**
 * The assistant's voice lives here: a name and a short brief. Kept deliberately
 * plain — this is a form, not a stage — with one explanation of what the text
 * actually changes.
 */
export default function PersonaScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const toast = useToast();
  const bottomInset = useMiniPlayerInset();
  const [persona, setPersona] = useState<Persona>({ name: '', description: '' });
  const [loading, setLoading] = useState(true);
  /**
   * `loadPersona` currently resolves to the empty default when stored data is
   * unreadable, without exposing a failure flag. Keep the form locked unless the
   * load actually resolved so the defaults can never silently replace a persona.
   */
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadPersona()
      .then((data) => {
        if (cancelled) return;
        setPersona(data);
        setLoaded(true);
      })
      .catch(() => {
        // The store does not throw today, but if it ever does, do not show an
        // editable empty form that could overwrite the stored persona.
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [retryToken]);

  const handleSave = async () => {
    if (saving || !loaded) return;
    setSaving(true);
    try {
      await savePersona({ name: persona.name.trim(), description: persona.description.trim() });
      haptics.success();
      toast('Persona saved');
    } catch {
      toast('Could not save persona');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.root}>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <ScreenHeader title="AI persona" subtitle="How your assistant talks" />
        {loading ? (
          <View style={styles.centered}>
            <ActivityIndicator color={tc.accent} />
          </View>
        ) : loadError ? (
          <View style={[styles.centered, styles.errorWrap]}>
            <EmptyBlock
              tone="danger"
              icon={{ ios: 'exclamationmark.triangle', android: 'warning', web: 'warning' }}
              title="Couldn't load persona"
              body="Your saved persona could not be read. Try again before saving so it isn't overwritten."
              actionLabel="Try again"
              onAction={() => {
                setLoading(true);
                setLoadError(false);
                setLoaded(false);
                setRetryToken((token) => token + 1);
              }}
            />
          </View>
        ) : (
                      <KeyboardStickyView style={styles.flexOffset}>
              <ScrollView
              contentContainerStyle={[
                styles.content,
                { paddingBottom: spacing.xxl + bottomInset },
              ]}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled">
              <View style={styles.intro}>
                <View style={styles.introIcon}>
                  <SymbolView
                    name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }}
                    size={20}
                    tintColor={tc.accent}
                  />
                </View>
                <View style={styles.introText}>
                  <Text style={styles.introTitle}>Give the assistant a character</Text>
                  <Text style={styles.introBody}>
                    The name and description are sent with every chat turn. Keep the brief short and
                    concrete: tone, taste, and how opinionated it should be.
                  </Text>
                </View>
              </View>

              <View style={styles.card}>
                <View style={styles.field}>
                  <View style={styles.labelRow}>
                    <Text style={styles.label}>NAME</Text>
                    <Text style={styles.counter}>{persona.name.length}/50</Text>
                  </View>
                  <TextInput
                    style={styles.input}
                    value={persona.name}
                    onChangeText={(text) => setPersona((current) => ({ ...current, name: text }))}
                    placeholder="Music Maestro"
                    placeholderTextColor={tc.textSecondary}
                    maxLength={50}
                    returnKeyType="next"
                    accessibilityLabel="Assistant name"
                  />
                </View>

                <View style={styles.divider} />

                <View style={styles.field}>
                  <View style={styles.labelRow}>
                    <Text style={styles.label}>PERSONALITY BRIEF</Text>
                    <Text style={styles.counter}>{persona.description.length}/2000</Text>
                  </View>
                  <TextInput
                    style={[styles.input, styles.textArea]}
                    value={persona.description}
                    onChangeText={(text) =>
                      setPersona((current) => ({ ...current, description: text }))
                    }
                    placeholder="Warm, concise, and honest about what it doesn't know. Recommends by mood rather than genre."
                    placeholderTextColor={tc.textSecondary}
                    multiline
                    textAlignVertical="top"
                    maxLength={2000}
                    accessibilityLabel="Personality description"
                  />
                </View>
              </View>

              <Button
                label={saving ? 'Saving…' : 'Save persona'}
                size="lg"
                loading={saving}
                disabled={saving || !loaded}
                onPress={handleSave}
                icon={
                  <SymbolView
                    name={{ ios: 'checkmark', android: 'check', web: 'check' }}
                    size={18}
                    tintColor={tc.onAccent}
                  />
                }
              />

              <Button
                label="Back to settings"
                variant="ghost"
                onPress={() => {
                  if (router.canGoBack()) router.back();
                  else router.replace('/settings');
                }}
              />
            </ScrollView>
          </KeyboardStickyView>
        )}
      </SafeAreaView>
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: c.bg,
  },
  safe: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  flexOffset: {
    flex: 1,
    paddingBottom: spacing.md,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorWrap: {
    paddingHorizontal: spacing.lg,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  intro: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  introIcon: {
    width: 38,
    height: 38,
    borderRadius: radius.md2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentBorder,
  },
  introText: {
    flex: 1,
    gap: spacing.xs,
  },
  introTitle: {
    ...type.heading,
    color: c.text,
  },
  introBody: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  card: {
    borderRadius: radius.lg,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    padding: spacing.lg,
    gap: spacing.lg,
  },
  field: {
    gap: spacing.sm,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  label: {
    ...type.overline,
    color: c.textSecondary,
    letterSpacing: 1.2,
  },
  counter: {
    ...type.timecode,
    color: c.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  input: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md2,
    backgroundColor: c.surface2,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    color: c.text,
    ...type.body,
  },
  textArea: {
    minHeight: 148,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.hairlineSoft,
  },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="persona" />;
}
