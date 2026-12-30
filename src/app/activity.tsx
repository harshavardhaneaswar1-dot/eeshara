import { RouteErrorFallback } from '@/components/route-error-fallback';
import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import * as WebBrowser from 'expo-web-browser';
import { useMemo, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { Button, Chip } from '@/components/ui';
import { control, icon as iconSize, radius, spacing, type } from '@/constants/tokens';
import {
  ACTIVITY_DATA,
  ACTIVITY_FILES,
  ACTIVITY_REPO,
  type DeviceMessage,
  type DrawbackItem,
  type WorkLogEntry,
} from '@/generated/activity';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';

type Icon = { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };

const ICONS = {
  updates: { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' } satisfies Icon,
  work: { ios: 'checklist', android: 'checklist', web: 'checklist' } satisfies Icon,
  messages: {
    ios: 'bubble.left.and.bubble.right',
    android: 'forum',
    web: 'forum',
  } satisfies Icon,
  chevron: {
    ios: 'chevron.right',
    android: 'chevron_right',
    web: 'chevron_right',
  } satisfies Icon,
  edit: { ios: 'square.and.pencil', android: 'edit', web: 'edit' } satisfies Icon,
  github: { ios: 'link', android: 'link', web: 'link' } satisfies Icon,
  review: {
    ios: 'exclamationmark.triangle',
    android: 'warning',
    web: 'warning',
  } satisfies Icon,
};

type TabId = 'updates' | 'work' | 'messages' | 'drawbacks';
type DrawbackFilter = 'all' | 'open' | 'completed';

function githubFileUrl(file: string, edit = false): string {
  const action = edit ? 'edit' : 'blob';
  return `https://github.com/${ACTIVITY_REPO.owner}/${ACTIVITY_REPO.name}/${action}/${ACTIVITY_REPO.branch}/${file}`;
}

function openUrl(url: string) {
  haptics.light();
  void WebBrowser.openBrowserAsync(url);
}

function formatDate(date: string): string {
  if (!date) return '';
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return date;
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  return `${day} ${months[month - 1]} ${year}`;
}

function Card({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(stylesFactory);
  return <View style={styles.card}>{children}</View>;
}

function Bullet({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.bulletRow}>
      <View style={styles.bulletDot} />
      <Text style={styles.bulletText}>{children}</Text>
    </View>
  );
}

function GuideCard() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [expanded, setExpanded] = useState(false);

  const files: { label: string; key: keyof typeof ACTIVITY_FILES; hint: string }[] = [
    { label: 'Recent updates', key: 'updates', hint: 'Append under ## Updates' },
    { label: 'Work history', key: 'workLog', hint: 'Append under ## Work log' },
    { label: 'Messages', key: 'notes', hint: 'Phone and AI notes' },
    { label: 'Drawbacks review', key: 'drawbacks', hint: 'Full checklist from DRAWBACKS.md' },
    { label: 'Change requests', key: 'changeRequests', hint: 'Formal requests' },
  ];

  return (
    <Card>
      <Text style={styles.cardTitle} accessibilityRole="header">
        How this page is updated
      </Text>
      <Text style={styles.guideLead}>
        This page is built from files in the GitHub repo. The desktop AI keeps them current:
      </Text>
      <Bullet>
        <Text style={styles.strong}>Updates</Text> — the AI adds plain-English changes to{' '}
        <Text style={styles.code}>{ACTIVITY_FILES.updates}</Text> at the top of its list.
      </Bullet>
      <Bullet>
        <Text style={styles.strong}>Work history</Text> — after each job the AI adds the area,
        summary, and commit hash to <Text style={styles.code}>{ACTIVITY_FILES.workLog}</Text>.
      </Bullet>
      <Bullet>
        <Text style={styles.strong}>Messages</Text> — you write notes in{' '}
        <Text style={styles.code}>{ACTIVITY_FILES.notes}</Text> on GitHub, and the AI replies in the
        same file.
      </Bullet>
      <Bullet>
        <Text style={styles.strong}>Drawbacks</Text> — the full review checklist lives in{' '}
        <Text style={styles.code}>{ACTIVITY_FILES.drawbacks}</Text>, with each item marked Open or
        Done.
      </Bullet>
      <Bullet>
        After editing, run <Text style={styles.code}>npm run activity</Text> locally (the publish
        workflow also does it) to rebuild the snapshot inside the app.
      </Bullet>

      <PressableScale
        onPress={() => setExpanded((value) => !value)}
        accessibilityRole="button"
        accessibilityLabel={expanded ? 'Hide AI update files' : 'Show AI update files'}
        accessibilityState={{ expanded }}
        style={styles.disclosure}>
        <Text style={styles.disclosureLabel}>
          {expanded ? 'Hide files the AI edits' : 'Show files the AI edits'}
        </Text>
        <SymbolView
          name={expanded ? ICONS.chevron : ICONS.chevron}
          size={iconSize.sm}
          tintColor={tc.textSecondary}
          style={expanded ? styles.chevronOpen : undefined}
        />
      </PressableScale>

      {expanded ? (
        <View style={styles.fileList}>
          {files.map((file) => (
            <PressableScale
              key={file.key}
              onPress={() => openUrl(githubFileUrl(ACTIVITY_FILES[file.key], true))}
              accessibilityRole="link"
              accessibilityLabel={`Open ${ACTIVITY_FILES[file.key]} on GitHub`}
              accessibilityHint="Opens the GitHub editor for this file"
              style={styles.fileRow}>
              <View style={styles.fileTitles}>
                <Text style={styles.fileName}>{ACTIVITY_FILES[file.key]}</Text>
                <Text style={styles.fileHint}>{file.hint}</Text>
              </View>
              <SymbolView name={ICONS.edit} size={iconSize.sm} tintColor={tc.accent} />
            </PressableScale>
          ))}
        </View>
      ) : null}

      <Text style={styles.guideNote}>
        Never paste API keys, tokens, or passwords into these files. They are public repo content.
      </Text>
    </Card>
  );
}

export default function ActivityScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const bottomInset = useMiniPlayerInset();
  const [tab, setTab] = useState<TabId>('updates');
  const [drawbackFilter, setDrawbackFilter] = useState<DrawbackFilter>('all');

  const { updates, workLog, messages, drawbacks } = ACTIVITY_DATA;
  const latestUpdate = updates[0] ?? null;

  const tabs = useMemo(
    () => [
      { id: 'updates' as const, label: `Updates (${updates.length})`, icon: ICONS.updates },
      { id: 'work' as const, label: `Work history (${workLog.length})`, icon: ICONS.work },
      { id: 'messages' as const, label: `Messages (${messages.length})`, icon: ICONS.messages },
      { id: 'drawbacks' as const, label: `Drawbacks (${drawbacks.length})`, icon: ICONS.review },
    ],
    [updates.length, workLog.length, messages.length, drawbacks.length],
  );

  const activeTab = tabs.find((item) => item.id === tab) ?? tabs[0];

  const openDrawbacks = useMemo(
    () => drawbacks.filter((item) => item.status === 'open').length,
    [drawbacks],
  );
  const completedDrawbacks = drawbacks.length - openDrawbacks;

  const filteredDrawbacks = useMemo(() => {
    const list =
      drawbackFilter === 'all'
        ? drawbacks
        : drawbacks.filter((item) => item.status === drawbackFilter);
    const groups: { key: string; title: string; items: DrawbackItem[] }[] = [];
    for (const item of list) {
      const key = `${item.group}::${item.section || 'General'}`;
      let group = groups.find((entry) => entry.key === key);
      if (!group) {
        group = { key, title: `${item.group} · ${item.section || 'General'}`, items: [] };
        groups.push(group);
      }
      group.items.push(item);
    }
    return groups;
  }, [drawbacks, drawbackFilter]);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader
        title="Activity"
        subtitle="Updates, work history, and notes between your devices"
      />

      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + bottomInset }]}
        showsVerticalScrollIndicator={false}>
        <GuideCard />

        <View style={styles.tabRow} accessibilityRole="tablist">
          {tabs.map((item) => (
            <Chip
              key={item.id}
              label={item.label}
              selected={tab === item.id}
              onPress={() => {
                haptics.light();
                setTab(item.id);
              }}
              accessibilityLabel={item.label}
              accessibilityHint={`Shows ${item.id === 'work' ? 'work history' : item.id}`}
            />
          ))}
        </View>

        {tab === 'updates' ? (
          <View style={styles.list}>
            {latestUpdate ? (
              <View style={styles.latestBanner}>
                <SymbolView
                  name={activeTab.icon}
                  size={iconSize.sm}
                  tintColor={tc.accent}
                />
                <Text style={styles.latestText}>
                  Latest: {latestUpdate.title}
                  {latestUpdate.date ? ` · ${formatDate(latestUpdate.date)}` : ''}
                </Text>
              </View>
            ) : null}
            {updates.length === 0 ? (
              <Card>
                <Text style={styles.emptyTitle}>No updates yet</Text>
                <Text style={styles.emptyBody}>
                  New changes will show here after the desktop AI adds them to{' '}
                  {ACTIVITY_FILES.updates} and the snapshot is rebuilt.
                </Text>
              </Card>
            ) : (
              updates.map((update, index) => (
                <Card key={`${update.date}-${update.title}-${index}`}>
                  {update.date ? <Text style={styles.entryDate}>{formatDate(update.date)}</Text> : null}
                  <Text style={styles.entryTitle}>{update.title}</Text>
                  {update.points.map((point, pointIndex) => (
                    <Bullet key={`${index}-${pointIndex}`}>{point}</Bullet>
                  ))}
                </Card>
              ))
            )}
            <Button
              label="Open updates file on GitHub"
              variant="secondary"
              fullWidth
              icon={<SymbolView name={ICONS.github} size={iconSize.sm} tintColor={tc.text} />}
              onPress={() => openUrl(githubFileUrl(ACTIVITY_FILES.updates, true))}
              accessibilityHint="Opens UPDATES.md in the GitHub editor"
            />
          </View>
        ) : null}

        {tab === 'work' ? (
          <View style={styles.list}>
            {workLog.length === 0 ? (
              <Card>
                <Text style={styles.emptyTitle}>No work logged yet</Text>
                <Text style={styles.emptyBody}>
                  Completed jobs will appear here once they are added to {ACTIVITY_FILES.workLog}.
                </Text>
              </Card>
            ) : (
              workLog.map((entry: WorkLogEntry, index) => (
                <Card key={`${entry.date}-${entry.title}-${index}`}>
                  <View style={styles.entryHeader}>
                    {entry.date ? (
                      <Text style={styles.entryDate}>{formatDate(entry.date)}</Text>
                    ) : (
                      <View />
                    )}
                    {entry.commit ? (
                      <View style={styles.commitPill}>
                        <Text style={styles.commitText}>{entry.commit}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.entryTitle}>{entry.title}</Text>
                  {entry.points.map((point, pointIndex) => (
                    <Bullet key={`${index}-${pointIndex}`}>{point}</Bullet>
                  ))}
                </Card>
              ))
            )}
            <Button
              label="Open work log on GitHub"
              variant="secondary"
              fullWidth
              icon={<SymbolView name={ICONS.github} size={iconSize.sm} tintColor={tc.text} />}
              onPress={() => openUrl(githubFileUrl(ACTIVITY_FILES.workLog, true))}
              accessibilityHint="Opens WORK_LOG.md in the GitHub editor"
            />
          </View>
        ) : null}

        {tab === 'messages' ? (
          <View style={styles.list}>
            <View style={styles.messageIntro}>
              <Text style={styles.guideLead}>
                Write to the desktop AI by editing {ACTIVITY_FILES.notes} on GitHub. Replies from both
                sides appear here as bubbles.
              </Text>
            </View>
            {messages.length === 0 ? (
              <Card>
                <Text style={styles.emptyTitle}>No messages yet</Text>
                <Text style={styles.emptyBody}>
                  Tap “Write a message” below, add a note under ## Messages, and commit it to{' '}
                  {ACTIVITY_REPO.branch}.
                </Text>
              </Card>
            ) : (
              messages.map((message: DeviceMessage, index) => (
                <MessageBubble
                  key={`${message.date}-${message.sender}-${index}`}
                  message={message}
                />
              ))
            )}
            <Button
              label="Write a message"
              fullWidth
              icon={<SymbolView name={ICONS.edit} size={iconSize.sm} tintColor={tc.onAccent} />}
              onPress={() => openUrl(githubFileUrl(ACTIVITY_FILES.notes, true))}
              accessibilityHint="Opens DEVICE_NOTES.md on GitHub so you can add a message"
            />
            <Button
              label="New change request"
              variant="secondary"
              fullWidth
              icon={<SymbolView name={ICONS.github} size={iconSize.sm} tintColor={tc.text} />}
              onPress={() => openUrl(githubFileUrl(ACTIVITY_FILES.changeRequests, true))}
              accessibilityHint="Opens CHANGE_REQUESTS.md on GitHub"
            />
          </View>
        ) : null}

        {tab === 'drawbacks' ? (
          <View style={styles.list}>
            <Card>
              <Text style={styles.cardTitle} accessibilityRole="header">
                Drawbacks checklist
              </Text>
              <Text style={styles.guideLead}>
                Every item from the code review, grouped by area. Tap an item to read the full
                description. {completedDrawbacks} marked Done, {openDrawbacks} still open.
              </Text>
              <View style={styles.filterRow}>
                {(
                  [
                    { id: 'all' as const, label: `All (${drawbacks.length})` },
                    { id: 'open' as const, label: `Open (${openDrawbacks})` },
                    { id: 'completed' as const, label: `Done (${completedDrawbacks})` },
                  ]
                ).map((filter) => (
                  <Chip
                    key={filter.id}
                    label={filter.label}
                    selected={drawbackFilter === filter.id}
                    onPress={() => {
                      haptics.light();
                      setDrawbackFilter(filter.id);
                    }}
                    accessibilityHint={`Shows ${filter.label} drawbacks`}
                  />
                ))}
              </View>
            </Card>

            {filteredDrawbacks.length === 0 ? (
              <Card>
                <Text style={styles.emptyTitle}>Nothing in this filter</Text>
                <Text style={styles.emptyBody}>
                  Choose another filter or add items to {ACTIVITY_FILES.drawbacks}.
                </Text>
              </Card>
            ) : (
              filteredDrawbacks.map((group) => (
                <View key={group.key} style={styles.drawbackGroup}>
                  <Text style={styles.groupTitle} accessibilityRole="header">
                    {group.title}
                  </Text>
                  {group.items.map((item) => (
                    <DrawbackCard key={`${item.group}-${item.id}`} item={item} />
                  ))}
                </View>
              ))
            )}
            <Button
              label="Open drawbacks file on GitHub"
              variant="secondary"
              fullWidth
              icon={<SymbolView name={ICONS.github} size={iconSize.sm} tintColor={tc.text} />}
              onPress={() => openUrl(githubFileUrl(ACTIVITY_FILES.drawbacks, true))}
              accessibilityHint="Opens DRAWBACKS.md in the GitHub editor"
            />
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function DrawbackCard({ item }: { item: DrawbackItem }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [expanded, setExpanded] = useState(false);
  const done = item.status === 'completed';

  const severityColor =
    item.severity === 'CRITICAL' || item.severity === 'HIGH'
      ? tc.danger
      : item.severity === 'MEDIUM'
        ? tc.accent
        : tc.textSecondary;

  return (
    <PressableScale
      onPress={() => {
        haptics.light();
        setExpanded((value) => !value);
      }}
      accessibilityRole="button"
      accessibilityLabel={`${item.id}. ${item.title}. ${item.severity}. ${done ? 'Done' : 'Open'}`}
      accessibilityHint={expanded ? 'Hides the full description' : 'Shows the full description'}
      accessibilityState={{ expanded }}
      style={styles.drawbackCard}>
      <View style={styles.drawbackHeader}>
        <Text style={styles.drawbackId}>{item.id}</Text>
        <View style={styles.badgeRow}>
          <View style={[styles.badge, { borderColor: severityColor }]}>
            <Text style={[styles.badgeText, { color: severityColor }]}>{item.severity}</Text>
          </View>
          <View
            style={[
              styles.badge,
              { borderColor: done ? tc.success : tc.hairlineSoft },
              done && { backgroundColor: tc.successSoft },
            ]}>
            <Text style={[styles.badgeText, { color: done ? tc.success : tc.textSecondary }]}>
              {done ? 'Done' : 'Open'}
            </Text>
          </View>
        </View>
      </View>
      <Text style={styles.drawbackTitle}>{item.title}</Text>
      {expanded ? (
        <Text style={styles.drawbackDetails} selectable>
          {item.details || 'No extra details.'}
        </Text>
      ) : (
        <Text style={styles.drawbackMore}>Tap to read details</Text>
      )}
    </PressableScale>
  );
}

function MessageBubble({ message }: { message: DeviceMessage }) {
  const styles = useThemedStyles(stylesFactory);
  const isDesktop = message.sender === 'desktop';
  return (
    <View style={[styles.bubbleRow, isDesktop ? styles.bubbleRowLeft : styles.bubbleRowRight]}>
      <View style={[styles.bubble, isDesktop ? styles.bubbleDesktop : styles.bubbleYou]}>
        <Text style={styles.bubbleSender}>
          {isDesktop ? 'Desktop agent' : 'You'}
          {message.date ? ` · ${formatDate(message.date)}` : ''}
        </Text>
        <Text style={styles.bubbleBody}>{message.body}</Text>
      </View>
    </View>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: c.bg,
    },
    content: {
      padding: spacing.lg,
      gap: spacing.lg,
    },
    card: {
      padding: spacing.lg,
      borderRadius: radius.md,
      backgroundColor: c.surface1,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
      gap: spacing.sm,
    },
    cardTitle: {
      ...type.heading,
      color: c.text,
      marginBottom: spacing.xs,
    },
    strong: {
      ...type.bodyMedium,
      color: c.text,
    },
    code: {
      ...type.bodySm,
      color: c.accent,
    },
    guideLead: {
      ...type.bodySm,
      color: c.textSecondary,
    },
    guideNote: {
      ...type.caption,
      color: c.textSecondary,
      marginTop: spacing.xs,
    },
    disclosure: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: control.touch,
      marginTop: spacing.xs,
      paddingHorizontal: spacing.md,
      borderRadius: radius.sm,
      backgroundColor: c.glass,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    disclosureLabel: {
      ...type.bodySm,
      color: c.text,
    },
    chevronOpen: {
      transform: [{ rotate: '90deg' }],
    },
    fileList: {
      gap: spacing.xs,
    },
    fileRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.md,
      minHeight: control.touch,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.sm,
      backgroundColor: c.surface2,
    },
    fileTitles: {
      flex: 1,
      gap: 2,
    },
    fileName: {
      ...type.bodySm,
      color: c.text,
    },
    fileHint: {
      ...type.caption,
      color: c.textSecondary,
    },
    tabRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing.sm,
    },
    list: {
      gap: spacing.md,
    },
    latestBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.sm,
      backgroundColor: c.accentSoft,
      borderWidth: 1,
      borderColor: c.accentBorder,
    },
    latestText: {
      ...type.bodySm,
      color: c.text,
      flex: 1,
    },
    entryHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
    },
    entryDate: {
      ...type.caption,
      color: c.textSecondary,
    },
    entryTitle: {
      ...type.bodySemiBold,
      color: c.text,
    },
    commitPill: {
      paddingHorizontal: spacing.sm,
      paddingVertical: 2,
      borderRadius: radius.pill,
      backgroundColor: c.glass,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    commitText: {
      ...type.caption,
      color: c.textSecondary,
    },
    bulletRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: spacing.sm,
    },
    bulletDot: {
      width: 6,
      height: 6,
      marginTop: 7,
      borderRadius: radius.pill,
      backgroundColor: c.accent,
    },
    bulletText: {
      ...type.body,
      color: c.textSecondary,
      flex: 1,
    },
    emptyTitle: {
      ...type.bodySemiBold,
      color: c.text,
    },
    emptyBody: {
      ...type.bodySm,
      color: c.textSecondary,
    },
    messageIntro: {
      paddingHorizontal: spacing.xs,
    },
    bubbleRow: {
      flexDirection: 'row',
    },
    bubbleRowLeft: {
      justifyContent: 'flex-start',
    },
    bubbleRowRight: {
      justifyContent: 'flex-end',
    },
    bubble: {
      maxWidth: '86%',
      padding: spacing.md,
      borderRadius: radius.md,
      gap: spacing.xs,
      borderWidth: 1,
    },
    bubbleDesktop: {
      backgroundColor: c.surface1,
      borderColor: c.hairlineSoft,
      borderTopLeftRadius: radius.sm,
    },
    bubbleYou: {
      backgroundColor: c.accentSoft,
      borderColor: c.accentBorder,
      borderTopRightRadius: radius.sm,
    },
    bubbleSender: {
      ...type.caption,
      color: c.textSecondary,
    },
    bubbleBody: {
      ...type.body,
      color: c.text,
    },
    filterRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing.sm,
      marginTop: spacing.xs,
    },
    drawbackGroup: {
      gap: spacing.sm,
    },
    groupTitle: {
      ...type.bodySemiBold,
      color: c.text,
      marginTop: spacing.xs,
    },
    drawbackCard: {
      padding: spacing.md,
      borderRadius: radius.md,
      backgroundColor: c.surface1,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
      gap: spacing.xs,
    },
    drawbackHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
    },
    drawbackId: {
      ...type.caption,
      color: c.textSecondary,
    },
    badgeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      flexShrink: 1,
    },
    badge: {
      paddingHorizontal: spacing.sm,
      paddingVertical: 2,
      borderRadius: radius.pill,
      borderWidth: 1,
    },
    badgeText: {
      ...type.caption,
    },
    drawbackTitle: {
      ...type.bodyMedium,
      color: c.text,
    },
    drawbackDetails: {
      ...type.bodySm,
      color: c.textSecondary,
      marginTop: spacing.xs,
    },
    drawbackMore: {
      ...type.caption,
      color: c.textSecondary,
    },
  });


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="activity" />;
}
