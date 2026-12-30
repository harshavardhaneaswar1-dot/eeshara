import { RouteErrorFallback } from '@/components/route-error-fallback';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { control, radius, spacing, type } from '@/constants/tokens';
import { clearDiagnostics, getDiagnostics, type DiagnosticEntry } from '@/state/diagnostics';
import {
  clearIntelligenceMetrics,
  getIntelligenceMetrics,
  type IntelligenceMetric,
} from '@/intelligence/metrics';
import { useThemedColors } from '@/theme';

type Filter = 'all' | DiagnosticEntry['level'];

export default function DiagnosticsScreen() {
  const tc = useThemedColors();
  const [entries, setEntries] = useState<DiagnosticEntry[]>([]);
  const [aiMetrics, setAiMetrics] = useState<IntelligenceMetric[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [records, metrics] = await Promise.all([
        getDiagnostics(),
        getIntelligenceMetrics(),
      ]);
      setEntries(records);
      setAiMetrics(metrics);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([getDiagnostics(), getIntelligenceMetrics()]).then(([records, metrics]) => {
      if (cancelled) return;
      setEntries(records);
      setAiMetrics(metrics);
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  const counts = useMemo(() => ({
    crash: entries.filter((entry) => entry.level === 'crash').length,
    error: entries.filter((entry) => entry.level === 'error').length,
    warning: entries.filter((entry) => entry.level === 'warning').length,
  }), [entries]);

  const aiSummary = useMemo(() => {
    const total = aiMetrics.length;
    const average = (values: number[]) =>
      values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
    const relevance = aiMetrics
      .map((item) => item.conversationRelevance)
      .filter((value): value is number => value !== null);
    const successful = aiMetrics.filter((item) => item.success).length;
    return {
      total,
      successRate: total > 0 ? Math.round((successful / total) * 100) : 0,
      avgLatencyMs: average(aiMetrics.map((item) => item.durationMs)),
      avgRetrievalMs: average(aiMetrics.map((item) => item.retrievalMs)),
      avgPromptTokens: average(aiMetrics.map((item) => item.promptTokensEstimate)),
      avgRetrievedTokens: average(aiMetrics.map((item) => item.retrievedTokensEstimate)),
      avgSummarySavings: average(aiMetrics.map((item) => item.summarySavingsTokensEstimate)),
      avgAttempts: average(aiMetrics.map((item) => item.providerAttempts.length)),
      avgRelevance: average(relevance),
      failures: total - successful,
    };
  }, [aiMetrics]);

  const visibleEntries = useMemo(
    () => filter === 'all' ? entries : entries.filter((entry) => entry.level === filter),
    [entries, filter],
  );

  // Keep every occurrence in storage, but group identical incidents in the
  // timeline so repeated startup warnings do not overwhelm the screen.
  const visibleGroups = useMemo(() => {
    const grouped = new Map<string, DiagnosticEntry[]>();
    for (const entry of visibleEntries) {
      const key = [entry.source, entry.category || 'general', entry.message].join('::');
      const items = grouped.get(key) ?? [];
      items.push(entry);
      grouped.set(key, items);
    }
    return Array.from(grouped, ([key, items]) => ({ key, items, latest: items[0] }));
  }, [visibleEntries]);

  const exportReport = async () => {
    const report = {
      app: 'Eeshara',
      generatedAt: new Date().toISOString(),
      summary: { total: entries.length, ...counts },
      entries,
      aiMetrics,
    };
    try {
      await Share.share({
        title: 'Eeshara nurse report',
        message: JSON.stringify(report, null, 2),
      });
    } catch {
      Alert.alert('Export failed', 'Could not open the share menu.');
    }
  };

  const confirmClear = () => Alert.alert(
    'Clear nurse records?',
    'This permanently removes diagnostic history and local AI request metrics stored on this device.',
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear records', style: 'destructive', onPress: () => {
        void Promise.all([clearDiagnostics(), clearIntelligenceMetrics()]).then(refresh);
      } },
    ],
  );

  const levelColor = (level: DiagnosticEntry['level']) =>
    level === 'crash' ? tc.danger : level === 'warning' ? tc.warning : tc.accent;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: tc.bg }]} edges={['top', 'bottom']}>
      <ScreenHeader title="Eeshara Nurse" subtitle="App health & incident centre" />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={[styles.hero, { backgroundColor: tc.surface1, borderColor: tc.hairline }]}>
          <View style={styles.heroTop}>
            <View style={[styles.pulse, { backgroundColor: tc.accentSoft, borderColor: tc.accentBorder }]}>
              <Text style={[styles.pulseText, { color: tc.accent }]}>✚</Text>
            </View>
            <View style={styles.heroCopy}>
              <Text style={[styles.heroTitle, { color: tc.text }]}>Your app&apos;s nurse</Text>
              <Text style={[styles.body, { color: tc.textSecondary }]}>
                A local record of problems Eeshara has detected. Open an incident to inspect its details.
              </Text>
            </View>
          </View>
          <View style={[styles.statusLine, { borderTopColor: tc.hairline }]}>
            <View style={[styles.statusDot, { backgroundColor: entries.length ? tc.warning : tc.accent }]} />
            <Text style={[styles.statusText, { color: tc.text }]}>
              {loading ? 'Checking saved records…' : entries.length ? 'Incidents have been recorded' : 'No incidents recorded yet'}
            </Text>
            <Text style={[styles.statusMeta, { color: tc.textSecondary }]}>
              {entries.length}/150
            </Text>
          </View>
        </View>

        <View style={styles.metrics}>
          <View style={[styles.metric, { backgroundColor: tc.surface1, borderColor: tc.hairline }]}>
            <Text style={[styles.metricValue, { color: tc.text }]}>{entries.length}</Text>
            <Text style={[styles.metricLabel, { color: tc.textSecondary }]}>All events</Text>
          </View>
          <View style={[styles.metric, { backgroundColor: tc.surface1, borderColor: tc.hairline }]}>
            <Text style={[styles.metricValue, { color: tc.danger }]}>{counts.crash}</Text>
            <Text style={[styles.metricLabel, { color: tc.textSecondary }]}>Crashes</Text>
          </View>
          <View style={[styles.metric, { backgroundColor: tc.surface1, borderColor: tc.hairline }]}>
            <Text style={[styles.metricValue, { color: tc.accent }]}>{counts.error}</Text>
            <Text style={[styles.metricLabel, { color: tc.textSecondary }]}>Errors</Text>
          </View>
          <View style={[styles.metric, { backgroundColor: tc.surface1, borderColor: tc.hairline }]}>
            <Text style={[styles.metricValue, { color: tc.warning }]}>{counts.warning}</Text>
            <Text style={[styles.metricLabel, { color: tc.textSecondary }]}>Warnings</Text>
          </View>
        </View>

        <View style={[styles.aiPanel, { backgroundColor: tc.surface1, borderColor: tc.hairline }]}>
          <View style={styles.aiPanelHead}>
            <View style={styles.aiPanelCopy}>
              <Text style={[styles.sectionTitle, { color: tc.text }]}>AI request telemetry</Text>
              <Text style={[styles.body, { color: tc.textSecondary }]}>
                Last {aiMetrics.length} of 200 local records. Token counts are estimates, not provider-billed usage.
              </Text>
            </View>
            <Text style={[styles.aiPanelCount, { color: tc.textSecondary }]}>
              {aiMetrics.length}/200
            </Text>
          </View>
          <View style={styles.metrics}>
            <View style={[styles.metric, { backgroundColor: tc.surface2, borderColor: tc.hairline }]}>
              <Text style={[styles.metricValue, { color: tc.text }]}>{aiSummary.total}</Text>
              <Text style={[styles.metricLabel, { color: tc.textSecondary }]}>Requests</Text>
            </View>
            <View style={[styles.metric, { backgroundColor: tc.surface2, borderColor: tc.hairline }]}>
              <Text style={[styles.metricValue, { color: tc.accent }]}>{aiSummary.successRate}%</Text>
              <Text style={[styles.metricLabel, { color: tc.textSecondary }]}>Succeeded</Text>
            </View>
            <View style={[styles.metric, { backgroundColor: tc.surface2, borderColor: tc.hairline }]}>
              <Text style={[styles.metricValue, { color: tc.text }]}>{Math.round(aiSummary.avgLatencyMs)} ms</Text>
              <Text style={[styles.metricLabel, { color: tc.textSecondary }]}>Avg latency</Text>
            </View>
            <View style={[styles.metric, { backgroundColor: tc.surface2, borderColor: tc.hairline }]}>
              <Text style={[styles.metricValue, { color: tc.text }]}>{Math.round(aiSummary.avgAttempts * 10) / 10}</Text>
              <Text style={[styles.metricLabel, { color: tc.textSecondary }]}>Avg attempts</Text>
            </View>
          </View>
          <View style={styles.metrics}>
            <View style={[styles.metric, { backgroundColor: tc.surface2, borderColor: tc.hairline }]}>
              <Text style={[styles.metricValue, { color: tc.text }]}>{Math.round(aiSummary.avgPromptTokens)}</Text>
              <Text style={[styles.metricLabel, { color: tc.textSecondary }]}>Prompt tokens est.</Text>
            </View>
            <View style={[styles.metric, { backgroundColor: tc.surface2, borderColor: tc.hairline }]}>
              <Text style={[styles.metricValue, { color: tc.text }]}>{Math.round(aiSummary.avgRetrievedTokens)}</Text>
              <Text style={[styles.metricLabel, { color: tc.textSecondary }]}>Retrieved est.</Text>
            </View>
            <View style={[styles.metric, { backgroundColor: tc.surface2, borderColor: tc.hairline }]}>
              <Text style={[styles.metricValue, { color: tc.text }]}>{Math.round(aiSummary.avgSummarySavings)}</Text>
              <Text style={[styles.metricLabel, { color: tc.textSecondary }]}>Summary saved</Text>
            </View>
            <View style={[styles.metric, { backgroundColor: tc.surface2, borderColor: tc.hairline }]}>
              <Text style={[styles.metricValue, { color: tc.text }]}>{aiSummary.avgRelevance ? aiSummary.avgRelevance.toFixed(2) : '—'}</Text>
              <Text style={[styles.metricLabel, { color: tc.textSecondary }]}>Avg relevance</Text>
            </View>
          </View>
          <Text style={[styles.aiPanelFoot, { color: tc.textSecondary }]}>
            Retrieval: {Math.round(aiSummary.avgRetrievalMs)} ms average · {aiSummary.failures} failed requests. No prompt text or API keys are stored.
          </Text>
        </View>

        <View style={styles.actions}>
          <PressableScale onPress={() => void refresh()} style={[styles.primaryAction, { backgroundColor: tc.accent }]} accessibilityRole="button">
            <Text style={[styles.primaryActionText, { color: tc.onAccent }]}>{loading ? 'Refreshing…' : 'Refresh records'}</Text>
          </PressableScale>
          <PressableScale onPress={() => void exportReport()} style={[styles.secondaryAction, { borderColor: tc.hairline }]} accessibilityRole="button">
            <Text style={[styles.secondaryActionText, { color: tc.text }]}>Export</Text>
          </PressableScale>
        </View>

        <View style={styles.sectionHead}>
          <View>
            <Text style={[styles.sectionTitle, { color: tc.text }]}>Incident history</Text>
            <Text style={[styles.body, { color: tc.textSecondary }]}>Newest records appear first.</Text>
          </View>
          <PressableScale onPress={confirmClear} accessibilityRole="button" disabled={entries.length === 0}>
            <Text style={[styles.clearText, { color: entries.length ? tc.danger : tc.textSecondary }]}>Clear</Text>
          </PressableScale>
        </View>

        <View style={styles.filters}>
          {([
            ['all', 'All', entries.length],
            ['crash', 'Crashes', counts.crash],
            ['error', 'Errors', counts.error],
            ['warning', 'Warnings', counts.warning],
          ] as const).map(([value, label, count]) => (
            <PressableScale
              key={value}
              onPress={() => setFilter(value)}
              style={[
                styles.filterChip,
                { borderColor: filter === value ? tc.accent : tc.hairline },
                filter === value && { backgroundColor: tc.accentSoft },
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected: filter === value }}>
              <Text style={[styles.filterText, { color: filter === value ? tc.accent : tc.textSecondary }]}>
                {label} · {count}
              </Text>
            </PressableScale>
          ))}
        </View>

        {visibleGroups.length === 0 ? (
          <View style={[styles.empty, { backgroundColor: tc.surface1, borderColor: tc.hairline }]}>
            <Text style={[styles.emptyTitle, { color: tc.text }]}>
              {loading ? 'Loading records…' : entries.length ? 'No events in this filter' : 'The record book is empty'}
            </Text>
            <Text style={[styles.body, { color: tc.textSecondary }]}>
              {entries.length
                ? 'Choose another filter to see the saved incidents.'
                : 'When an instrumented error or crash is detected, its record will appear here.'}
            </Text>
          </View>
        ) : visibleGroups.map((group) => {
          const entry = group.latest;
          const expanded = expandedId === group.key;
          return (
            <View key={group.key} style={[styles.event, { backgroundColor: tc.surface1, borderColor: tc.hairline, borderLeftColor: levelColor(entry.level) }]}>
              <PressableScale
                onPress={() => setExpandedId(expanded ? null : group.key)}
                style={styles.eventPress}
                accessibilityRole="button"
                accessibilityState={{ expanded }}>
                <View style={styles.eventTop}>
                  <View style={styles.eventCopy}>
                    <Text numberOfLines={1} style={[styles.source, { color: tc.text }]}>{entry.source}</Text>
                    <Text style={[styles.category, { color: tc.accent }]}>{(entry.category || 'general').toUpperCase()}</Text>
                    <Text numberOfLines={2} style={[styles.message, { color: tc.textSecondary }]}>{entry.message}</Text>
                  </View>
                  <View style={[styles.levelPill, { backgroundColor: levelColor(entry.level) + '18' }]}>
                    <Text style={[styles.levelText, { color: levelColor(entry.level) }]}>{entry.level.toUpperCase()}</Text>
                  </View>
                </View>
                <View style={styles.eventBottom}>
                  <Text style={[styles.date, { color: tc.textSecondary }]}>{new Date(entry.timestamp).toLocaleString()}{group.items.length > 1 ? ` · ${group.items.length} occurrences` : ''}</Text>
                  <Text style={[styles.expandText, { color: tc.accent }]}>{expanded ? 'Hide details' : 'View details'}</Text>
                </View>
              </PressableScale>
              {expanded ? (
                <View style={[styles.details, { borderTopColor: tc.hairline }]}>
                  <Text selectable style={[styles.detailLabel, { color: tc.textSecondary }]}>MESSAGE</Text>
                  <Text selectable style={[styles.detailValue, { color: tc.text }]}>{entry.message}</Text>
                  {entry.details ? <>
                    <Text style={[styles.detailLabel, { color: tc.textSecondary }]}>CONTEXT</Text>
                    <Text selectable style={[styles.detailValue, { color: tc.text }]}>{entry.details}</Text>
                  </> : null}
                  {entry.stack ? <>
                    <Text style={[styles.detailLabel, { color: tc.textSecondary }]}>STACK TRACE</Text>
                    <Text selectable style={[styles.stack, { color: tc.textSecondary }]}>{entry.stack}</Text>
                  </> : null}
                  <Text style={[styles.detailLabel, { color: tc.textSecondary }]}>OCCURRENCES · {group.items.length}</Text>
                  {group.items.map((item) => (
                    <Text key={item.id} selectable style={[styles.detailValue, { color: tc.textSecondary }]}>
                      {new Date(item.timestamp).toLocaleString()} · {item.id}
                    </Text>
                  ))}
                </View>
              ) : null}
            </View>
          );
        })}

        <View style={[styles.limitNote, { borderColor: tc.hairline }]}>
          <Text style={[styles.noteTitle, { color: tc.text }]}>What the nurse can currently see</Text>
          <Text style={[styles.body, { color: tc.textSecondary }]}>
            Uncaught JavaScript errors, React screen-render errors, console warnings/errors, failed network requests, JioSaavn and YouTube API failures, audio playback failures, music download failures and saved torrent diagnostic checkpoints.
          </Text>
          <Text style={[styles.body, { color: tc.textSecondary }]}>
            More module-specific checks (such as storage, permissions, file handling and individual screen operations) can be added as they are instrumented. Android may keep hard native crash dumps outside the app, so those cannot all be read automatically.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.lg },
  hero: { padding: spacing.lg, borderRadius: radius.xl, borderWidth: 1, gap: spacing.md },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  pulse: { width: 48, height: 48, borderRadius: radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  pulseText: { fontSize: 24, fontWeight: '700' },
  heroCopy: { flex: 1, gap: spacing.xs },
  heroTitle: { ...type.title },
  body: { ...type.bodySm, lineHeight: 19 },
  statusLine: { borderTopWidth: 1, paddingTop: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  statusDot: { width: 8, height: 8, borderRadius: radius.pill },
  statusText: { ...type.bodySemiBold, flex: 1 },
  statusMeta: { ...type.caption, fontVariant: ['tabular-nums'] },
  metrics: { flexDirection: 'row', gap: spacing.xs },
  metric: { flex: 1, minWidth: 0, paddingVertical: spacing.md, paddingHorizontal: spacing.xs, borderRadius: radius.lg, borderWidth: 1, alignItems: 'center', gap: spacing.xs },
  metricValue: { ...type.title, fontVariant: ['tabular-nums'] },
  metricLabel: { ...type.caption, textAlign: 'center' },
  aiPanel: { padding: spacing.lg, borderRadius: radius.xl, borderWidth: 1, gap: spacing.md },
  aiPanelHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  aiPanelCopy: { flex: 1, gap: spacing.xs },
  aiPanelCount: { ...type.caption, fontVariant: ['tabular-nums'] },
  aiPanelFoot: { ...type.caption, lineHeight: 17 },
  actions: { flexDirection: 'row', gap: spacing.sm },
  primaryAction: { minHeight: control.md, flex: 1.4, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.md },
  primaryActionText: { ...type.button },
  secondaryAction: { minHeight: control.md, flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1 },
  secondaryActionText: { ...type.button },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.sm },
  sectionTitle: { ...type.title },
  clearText: { ...type.bodySemiBold },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  filterChip: { paddingVertical: spacing.xs, paddingHorizontal: spacing.sm, borderRadius: radius.pill, borderWidth: 1 },
  filterText: { ...type.caption },
  empty: { padding: spacing.lg, borderRadius: radius.lg, borderWidth: 1, gap: spacing.xs },
  emptyTitle: { ...type.bodySemiBold },
  event: { borderRadius: radius.xl, borderWidth: 1, borderLeftWidth: 3, overflow: 'hidden' },
  eventPress: { padding: spacing.lg, gap: spacing.md },
  eventTop: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  eventCopy: { flex: 1, gap: spacing.xs },
  source: { ...type.bodySemiBold },
  category: { ...type.caption, letterSpacing: 0.4 },
  message: { ...type.bodySm, lineHeight: 19 },
  levelPill: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radius.pill },
  levelText: { ...type.caption },
  eventBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  date: { ...type.caption, flex: 1 },
  expandText: { ...type.caption },
  details: { borderTopWidth: 1, padding: spacing.md, gap: spacing.sm },
  detailLabel: { ...type.caption, letterSpacing: 0.5 },
  detailValue: { ...type.bodySm },
  stack: { ...type.caption, fontFamily: 'monospace', lineHeight: 17 },
  limitNote: { borderWidth: 1, borderRadius: radius.xl, padding: spacing.lg, gap: spacing.sm, marginTop: spacing.xs },
  noteTitle: { ...type.bodySemiBold },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="diagnostics" />;
}
