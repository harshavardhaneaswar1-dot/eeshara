import { RouteErrorFallback } from '@/components/route-error-fallback';
import { router, Stack } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressableScale } from '@/components/pressable-scale';
import { radius, spacing, type } from '@/constants/tokens';
import { ensureSampleFile, isSampleSupported, SAMPLE_FILES } from '@/state/sample-files';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

export default function SampleFilesScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [busy, setBusy] = useState<string | null>(null);

  const open = async (sample: (typeof SAMPLE_FILES)[number]) => {
    if (busy) return;
    setBusy(sample.name);
    try {
      const uri = await ensureSampleFile(sample);
      router.push({
        pathname: '/file-viewer',
        params: { uri, name: sample.name, mimeType: sample.mimeType, size: '0', modifiedAt: String(Date.now()) },
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <PressableScale onPress={() => router.back()} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="Go back">
          <SymbolView name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }} size={20} tintColor={tc.text} />
        </PressableScale>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Sample files</Text>
          <Text style={styles.subtitle}>Open a sample file to see how files look here.</Text>
        </View>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        {SAMPLE_FILES.map((sample) => {
          const supported = isSampleSupported(sample.name);
          return (
            <PressableScale key={sample.name} onPress={() => void open(sample)} style={styles.row} accessibilityRole="button" accessibilityLabel={`Open ${sample.name}`}>
              <View style={styles.rowText}>
                <Text style={styles.name}>{sample.name}</Text>
                <Text style={styles.desc}>{sample.description}{!supported ? ' · needs the full app' : ''}</Text>
              </View>
              {busy === sample.name ? <ActivityIndicator color={tc.accent} /> : <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={18} tintColor={tc.textSecondary} />}
            </PressableScale>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.hairlineSoft },
  backBtn: { width: 44, height: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface1 },
  title: { ...type.heading, color: c.text },
  subtitle: { ...type.bodySm, color: c.textSecondary },
  content: { padding: spacing.md, gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: c.surface1, borderWidth: 1, borderColor: c.hairlineSoft },
  rowText: { flex: 1, gap: 2 },
  name: { ...type.bodyMedium, color: c.text },
  desc: { ...type.bodySm, color: c.textSecondary },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="sample files" />;
}
