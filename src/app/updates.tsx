import { RouteErrorFallback } from '@/components/route-error-fallback';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { Button } from '@/components/ui';
import { control, icon as iconSize, radius, spacing, type } from '@/constants/tokens';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { ACTIVITY_DATA } from '@/generated/activity';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';

type Icon = { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };

const ICONS = {
  idle: { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' },
  checking: {
    ios: 'arrow.triangle.2.circlepath',
    android: 'sync',
    web: 'sync',
  },
  downloading: { ios: 'arrow.down.circle.fill', android: 'download', web: 'download' },
  ready: { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' },
  error: {
    ios: 'exclamationmark.triangle.fill',
    android: 'warning',
    web: 'warning',
  },
  info: { ios: 'info.circle.fill', android: 'info', web: 'info' },
  chevronDown: { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' },
  chevronUp: { ios: 'chevron.up', android: 'expand_less', web: 'expand_less' },
} satisfies Record<string, Icon>;

type Tone = 'accent' | 'success' | 'danger' | 'neutral';

/**
 * Badge colouring per status tone. The neutral/status families never change;
 * the accent triplet reads the live palette so the badge follows the theme.
 */
function toneStyles(c: ThemeColors): Record<Tone, { tint: string; background: string; border: string }> {
  return {
    accent: {
      tint: c.accent,
      background: c.accentSoft,
      border: c.accentBorder,
    },
    success: {
      tint: c.success,
      background: c.successSoft,
      border: c.successBorder,
    },
    danger: {
      tint: c.danger,
      background: c.dangerSoft,
      border: c.dangerBorder,
    },
    neutral: {
      tint: c.textSecondary,
      background: c.surface1,
      border: c.hairlineSoft,
    },
  };
}

const MONTHS = [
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

function two(value: number): string {
  return String(value).padStart(2, '0');
}

function formatDateTime(value: Date | null | undefined): string {
  if (!value) return '—';
  return `${value.getDate()} ${MONTHS[value.getMonth()]} ${value.getFullYear()} · ${two(
    value.getHours(),
  )}:${two(value.getMinutes())}`;
}

function shortId(value: string | null | undefined): string {
  if (!value) return '—';
  return value.length > 13 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
}

function autoCheckLabel(value: Updates.UpdatesCheckAutomaticallyValue | null): string {
  switch (value) {
    case Updates.UpdatesCheckAutomaticallyValue.ON_LOAD:
      return 'On launch';
    case Updates.UpdatesCheckAutomaticallyValue.WIFI_ONLY:
      return 'Wi-Fi only';
    case Updates.UpdatesCheckAutomaticallyValue.ON_ERROR_RECOVERY:
      return 'Only after an error';
    case Updates.UpdatesCheckAutomaticallyValue.NEVER:
      return 'Manual only';
    default:
      // The app config omits the field, so the native default (on launch) wins.
      return 'On launch';
  }
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

function InfoRow({
  label,
  value,
  selectable = false,
}: {
  label: string;
  value: string;
  selectable?: boolean;
}) {
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text
        numberOfLines={1}
        selectable={selectable}
        style={styles.infoValue}
        accessibilityLabel={`${label}: ${value}`}>
        {value}
      </Text>
    </View>
  );
}

function Step({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.step}>
      <View style={styles.dot} />
      <Text style={styles.stepText}>{children}</Text>
    </View>
  );
}

/**
 * In-app update centre.
 *
 * The GitHub workflow (`.github/workflows/eas-update.yml`) publishes a new EAS
 * Update to the build's channel on every push. This screen is the in-app half:
 * it reads that channel through `expo-updates`, downloads a found update and
 * restarts into it. Expo Go and development builds cannot use the API, so the
 * screen explains that state instead of failing silently.
 */
export default function UpdatesScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const bottomInset = useMiniPlayerInset();
  const enabled = Updates.isEnabled;
  const {
    currentlyRunning,
    isChecking,
    isDownloading,
    isUpdateAvailable,
    isUpdatePending,
    isRestarting,
    downloadProgress,
    lastCheckForUpdateTimeSinceRestart,
    checkError,
    downloadError,
  } = Updates.useUpdates();

  const [upToDate, setUpToDate] = useState(false);
  const [showTechnical, setShowTechnical] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoChecked = useRef(false);

  const check = useCallback(async () => {
    if (!Updates.isEnabled) return;
    setError(null);
    setUpToDate(false);
    try {
      const result = await Updates.checkForUpdateAsync();
      if (!result.isAvailable) {
        setUpToDate(true);
        return;
      }
      haptics.success();
      const fetched = await Updates.fetchUpdateAsync();
      if (!fetched.isNew) setUpToDate(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong.');
    }
  }, []);

  const download = useCallback(async () => {
    if (!Updates.isEnabled) return;
    setError(null);
    try {
      const fetched = await Updates.fetchUpdateAsync();
      if (!fetched.isNew) setUpToDate(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong.');
    }
  }, []);

  const apply = useCallback(async () => {
    try {
      await Updates.reloadAsync({
        reloadScreenOptions: {
          backgroundColor: tc.bg,
          spinner: { enabled: true, color: tc.accent, size: 'medium' },
        },
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not restart.');
    }
  }, [tc.bg, tc.accent]);

  // One automatic check per visit: the update page is already a deliberate
  // action, and expo-updates also checks on cold launch.
  useEffect(() => {
    if (!enabled || autoChecked.current) return;
    autoChecked.current = true;
    void check();
  }, [check, enabled]);

  const busy = isChecking || isDownloading;
  const hookError = checkError ?? downloadError;
  const shownError = error ?? (busy ? null : (hookError?.message ?? null));

  let tone: Tone = 'accent';
  let icon: Icon = ICONS.idle;
  let title = 'Keep Eeshara up to date';
  let body = 'Pick up the latest screens, fixes and features — no store update needed.';
  let action: 'check' | 'download' | 'restart' | null = 'check';

  if (!enabled) {
    tone = 'neutral';
    icon = ICONS.info;
    title = 'Updates live in the installed app';
    body =
      'Updates are available in the installed app. This preview build won’t receive them here, so there’s nothing to download.';
    action = null;
  } else if (isRestarting) {
    tone = 'accent';
    icon = ICONS.checking;
    title = 'Restarting Eeshara…';
    body = 'The downloaded update is being applied.';
    action = null;
  } else if (isUpdatePending) {
    tone = 'success';
    icon = ICONS.ready;
    title = 'Update ready to install';
    body = 'Restart Eeshara to switch to the new version. Your library and downloads stay on the device.';
    action = 'restart';
  } else if (isDownloading) {
    tone = 'accent';
    icon = ICONS.downloading;
    title = 'Downloading update…';
    body = 'Keep Eeshara open until the download finishes.';
    action = null;
  } else if (isChecking) {
    tone = 'accent';
    icon = ICONS.checking;
    title = 'Checking for updates…';
    body = 'Looking for a newer version of Eeshara.';
    action = null;
  } else if (shownError) {
    tone = 'danger';
    icon = ICONS.error;
    title = "Couldn't check for updates";
    body = `${shownError} Check your connection and try again.`;
    action = 'check';
  } else if (isUpdateAvailable) {
    tone = 'accent';
    icon = ICONS.downloading;
    title = 'Update available';
    body = 'A newer version is ready. Download it now and it will install the next time you restart.';
    action = 'download';
  } else if (upToDate) {
    tone = 'success';
    icon = ICONS.ready;
    title = "You're up to date";
    body = 'The latest published version is already on this device.';
    action = 'check';
  }

  const percent = Math.round(Math.min(Math.max(downloadProgress ?? 0, 0), 1) * 100);
  const toneStyle = toneStyles(tc)[tone];

  let buttonLabel = 'Check for updates';
  let buttonLoading = isChecking;
  let buttonDisabled = false;
  let buttonHint: string | undefined = 'Looks for a newer version of Eeshara';

  if (action === 'restart') {
    buttonLabel = 'Restart & apply update';
    buttonLoading = isRestarting;
    buttonHint = 'Closes the app and reopens it on the downloaded update';
  } else if (action === 'download') {
    buttonLabel = 'Download update';
    buttonLoading = isDownloading;
    buttonHint = 'Downloads the update so it can be applied on restart';
  } else if (action === null) {
    buttonDisabled = true;
    buttonHint = enabled ? undefined : 'Updates are available in the installed app';
  }

  if (isDownloading) {
    buttonLabel = 'Downloading update…';
    buttonLoading = true;
  }

  const onPrimary = () => {
    haptics.light();
    if (action === 'restart') {
      void apply();
      return;
    }
    if (action === 'download') {
      void download();
      return;
    }
    void check();
  };

  const channel = currentlyRunning.channel ?? Updates.channel;
  const runtimeVersion = currentlyRunning.runtimeVersion ?? Updates.runtimeVersion;
  const updateId = currentlyRunning.updateId ?? Updates.updateId;
  const createdAt = currentlyRunning.createdAt ?? Updates.createdAt;
  const isEmbedded = currentlyRunning.isEmbeddedLaunch;
  const version = Constants.expoConfig?.version ?? '1.0.0';
  const buildContext = !enabled
    ? 'This build'
    : isEmbedded
      ? 'Installed build'
      : 'Over-the-air update';

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader title="Updates" subtitle="Quietly kept up to date" />

      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + bottomInset }]}
        showsVerticalScrollIndicator={false}>
        <View
          style={[
            styles.statusCard,
            { backgroundColor: toneStyle.background, borderColor: toneStyle.border },
          ]}>
          <View style={[styles.statusIcon, { backgroundColor: toneStyle.background }]}>
            <SymbolView name={icon} size={22} tintColor={toneStyle.tint} />
          </View>
          <Text
            style={[styles.statusTitle, { color: toneStyle.tint }]}
            accessibilityRole="header"
            accessibilityLiveRegion="polite">
            {title}
          </Text>
          <Text style={styles.statusBody}>{body}</Text>

          {isDownloading ? (
            <View
              style={styles.progress}
              accessibilityRole="progressbar"
              accessibilityLabel="Update download progress"
              accessibilityValue={{ min: 0, max: 100, now: percent }}>
              <View style={[styles.progressFill, { width: `${percent}%` }]} />
            </View>
          ) : null}

          <Button
            label={buttonLabel}
            onPress={onPrimary}
            disabled={!enabled || buttonDisabled}
            loading={buttonLoading}
            fullWidth
            accessibilityHint={buttonHint}
            style={styles.action}
          />
        </View>

        <Card title="About this version">
          <Text style={styles.versionLine}>
            Eeshara {version} · {buildContext}
          </Text>
          <InfoRow label="Version" value={version} />
          <InfoRow label="Channel" value={channel ?? 'Default'} />
          <Text style={styles.detailTitle}>Recent improvements</Text>
          {ACTIVITY_DATA.updates.slice(0, 3).map((update, index) => (
            <Step key={`${update.date}-${update.title}-${index}`}>
              <Text style={styles.emphasis}>{update.title}</Text>
              {update.points[0] ? ` — ${update.points[0]}` : ''}
            </Step>
          ))}
          <Text style={styles.aboutNote}>Your library and downloads stay on this device.</Text>
        </Card>

        <Card title="How updates work">
          <Step>
            Updates arrive quietly while you listen. You can also tap{' '}
            <Text style={styles.emphasis}>Check for updates</Text> any time.
          </Step>
          <Step>
            When one is ready, restart Eeshara to apply it. Nothing in your library is removed.
          </Step>
        </Card>

        <View style={styles.card}>
          <PressableScale
            onPress={() => setShowTechnical((value) => !value)}
            accessibilityRole="button"
            accessibilityLabel="Diagnostics"
            accessibilityHint={
              showTechnical
                ? 'Hides build IDs and update logs'
                : 'Shows build IDs and update logs'
            }
            accessibilityState={{ expanded: showTechnical }}
            style={styles.disclosureHeader}>
            <View style={styles.disclosureTitles}>
              <Text style={[styles.cardTitle, styles.disclosureTitle]}>Diagnostics</Text>
              <Text style={styles.disclosureSubtitle}>
                Build IDs, channel and update logs
              </Text>
            </View>
            <SymbolView
              name={showTechnical ? ICONS.chevronUp : ICONS.chevronDown}
              size={iconSize.md}
              tintColor={tc.textSecondary}
            />
          </PressableScale>

          {showTechnical ? (
            <View style={styles.disclosureBody}>
              <InfoRow label="App version" value={Constants.expoConfig?.version ?? '1.0.0'} />
              <InfoRow label="Runtime version" value={runtimeVersion ?? '—'} />
              <InfoRow label="Channel" value={channel ?? 'Not configured'} />
              <InfoRow
                label="Source"
                value={
                  !enabled
                    ? 'Development build'
                    : isEmbedded
                      ? 'Built-in bundle'
                      : 'Downloaded update'
                }
              />
              <InfoRow label="Update ID" value={shortId(updateId)} selectable />
              <InfoRow label="Published" value={formatDateTime(createdAt)} />
              <InfoRow label="Auto-check" value={autoCheckLabel(Updates.checkAutomatically)} />
              <InfoRow
                label="Last checked"
                value={
                  lastCheckForUpdateTimeSinceRestart
                    ? formatDateTime(lastCheckForUpdateTimeSinceRestart)
                    : 'Not yet this session'
                }
              />

              <View style={styles.divider} />

              <Text style={styles.detailTitle} accessibilityRole="header">
                Release pipeline
              </Text>
              <Text style={styles.detailText}>
                Pushes to <Text style={styles.code}>master</Text> trigger{' '}
                <Text style={styles.code}>eas-update.yml</Text> on GitHub Actions. That workflow
                publishes an EAS Update to the production channel; a manual run can target preview
                instead.
              </Text>
              <Text style={styles.detailText}>
                Only JavaScript and assets ship this way. New native modules need a fresh build,
                and a build only accepts updates with a matching runtime version.
              </Text>
            </View>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: c.bg,
  },
  content: {
    padding: spacing.lg,
    gap: spacing.lg,
  },
  statusCard: {
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    gap: spacing.sm,
    alignItems: 'center',
  },
  statusIcon: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusTitle: {
    ...type.display,
    textAlign: 'center',
  },
  statusBody: {
    ...type.body,
    color: c.textSecondary,
    textAlign: 'center',
    maxWidth: 320,
  },
  action: {
    marginTop: spacing.sm,
  },
  progress: {
    height: 6,
    alignSelf: 'stretch',
    marginTop: spacing.xs,
    borderRadius: radius.pill,
    backgroundColor: c.glass,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radius.pill,
    backgroundColor: c.accent,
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
  versionLine: {
    ...type.bodyMedium,
    color: c.text,
  },
  aboutNote: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  infoLabel: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  infoValue: {
    ...type.bodySm,
    color: c.text,
    flexShrink: 1,
    textAlign: 'right',
  },
  disclosureHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: control.md,
  },
  disclosureTitles: {
    flex: 1,
    gap: spacing.xs,
  },
  disclosureTitle: {
    marginBottom: 0,
  },
  disclosureSubtitle: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  disclosureBody: {
    gap: spacing.sm,
  },
  divider: {
    height: 1,
    marginVertical: spacing.sm,
    backgroundColor: c.hairlineSoft,
  },
  detailTitle: {
    ...type.bodySemiBold,
    color: c.text,
  },
  detailText: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  step: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  dot: {
    width: 6,
    height: 6,
    marginTop: 7,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
  },
  stepText: {
    ...type.body,
    color: c.textSecondary,
    flex: 1,
  },
  emphasis: {
    ...type.bodyMedium,
    color: c.text,
  },
  code: {
    ...type.bodySm,
    color: c.accent,
  },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="updates" />;
}
