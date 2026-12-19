import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { control, radius, spacing, type } from '@/constants/tokens';
import { clearDiagnostics, getDiagnostics, type DiagnosticEntry } from '@/state/diagnostics';
import { useThemedColors } from '@/theme';

export default function DiagnosticsScreen() {
  const tc = useThemedColors();
  const [entries, setEntries] = useState<DiagnosticEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setEntries(await getDiagnostics());
    setLoading(false);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const exportReport = async () => {
    const report = { app: 'Eeshara', generatedAt: new Date().toISOString(), entries };
    try {
      await Share.share({ title: 'Eeshara diagnostic report', message: JSON.stringify(report, null, 2) });
    } catch {
      Alert.alert('Export failed', 'Could not open the share menu.');
    }
  };

  const confirmClear = () => Alert.alert(
    'Clear diagnostic history?',
    'This permanently removes locally stored diagnostic records.',
    [{ text: 'Cancel', style: 'cancel' }, { text: 'Clear', style: 'destructive', onPress: () => { void clearDiagnostics().then(refresh); } }],
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: tc.bg }]} edges={['top', 'bottom']}>
      <ScreenHeader title="Diagnostics" subtitle="Eeshara health & error history" />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={[styles.intro, { backgroundColor: tc.surface, borderColor: tc.hairline }]} >
          <Text style={[styles.heading, { color: tc.text }]}>Your app's health records</Text>
          <Text style={[styles.body, { color: tc.textSecondary }]}>Errors are stored on this device so they remain available after reopening Eeshara. The history keeps the latest 150 records.</Text>
          <Text style={[styles.count, { color: tc.accent }]}>{entries.length} recorded {entries.length === 1 ? 'event' : 'events'}</Text>
        </View>
        <View style={styles.actions}>
          <PressableScale onPress={() => void exportReport()} style={[styles.action, { backgroundColor: tc.accent }]} accessibilityRole="button">
            <Text style={[styles.actionText, { color: tc.onAccent }]}>Export report</Text>
          </PressableScale>
          <PressableScale onPress={confirmClear} style={[styles.action, { borderColor: tc.hairline, borderWidth: 1 }]} accessibilityRole="button">
            <Text style={[styles.actionText, { color: tc.text }]}>Clear history</Text>
          </PressableScale>
        </View>
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: tc.text }]}>Recent events</Text>
          <PressableScale onPress={() => void refresh()} accessibilityRole="button"><Text style={[styles.refresh, { color: tc.accent }]}>{loading ? 'Loading…' : 'Refresh'}</Text></PressableScale>
        </View>
        {entries.length === 0 && !loading ? (
          <View style={[styles.empty, { borderColor: tc.hairline }]}><Text style={[styles.emptyTitle, { color: tc.text }]}>No errors recorded</Text><Text style={[styles.body, { color: tc.textSecondary }]}>When supported errors occur, their details will appear here.</Text></View>
        ) : entries.map((entry) => (
          <View key={entry.id} style={[styles.event, { backgroundColor: tc.surface, borderColor: tc.hairline }]} >
            <View style={styles.eventTop}>
              <Text style={[styles.source, { color: tc.text }]}>{entry.source}</Text>
              <Text style={[styles.level, { color: entry.level === 'crash' ? tc.danger : tc.accent }]}>{entry.level.toUpperCase()}</Text>
            </View>
            <Text selectable style={[styles.message, { color: tc.textSecondary }]}>{entry.message}</Text>
            <Text style={[styles.date, { color: tc.textSecondary }]}>{new Date(entry.timestamp).toLocaleString()}</Text>
            {entry.stack ? <Text selectable style={[styles.stack, { color: tc.textSecondary }]}>{entry.stack}</Text> : null}
            {entry.details ? <Text selectable style={[styles.stack, { color: tc.textSecondary }]}>{entry.details}</Text> : null}
          </View>
        ))}
        <Text style={[styles.note, { color: tc.textSecondary }]}>Some low-level Android native crashes cannot be captured by an app process. Native checkpoints and other available details can still be recorded.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md },
  intro: { padding: spacing.lg, borderRadius: radius.lg, borderWidth: 1, gap: spacing.sm },
  heading: { ...type.title },
  body: { ...type.bodySm, lineHeight: 20 },
  count: { ...type.bodySemiBold },
  actions: { flexDirection: 'row', gap: spacing.sm },
  action: { minHeight: control.md, flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.md },
  actionText: { ...type.button },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.sm },
  sectionTitle: { ...type.title },
  refresh: { ...type.bodySemiBold },
  empty: { padding: spacing.lg, borderRadius: radius.lg, borderWidth: 1, gap: spacing.xs },
  emptyTitle: { ...type.bodySemiBold },
  event: { padding: spacing.md, borderRadius: radius.md, borderWidth: 1, gap: spacing.sm },
  eventTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  source: { ...type.bodySemiBold, flex: 1 },
  level: { ...type.caption },
  message: { ...type.bodySm },
  date: { ...type.caption },
  stack: { ...type.caption, fontFamily: 'monospace' },
  note: { ...type.caption, lineHeight: 18, marginTop: spacing.sm },
});