import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { EmptyBlock } from '@/components/home/empty-block';
import { SkeletonRows } from '@/components/home/skeleton-shelf';
import { PressableScale } from '@/components/pressable-scale';
import { control, layout, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';
import {
  fileKind,
  isFileAccessGranted,
  listRecentFiles,
  openFileAccessSettings,
  recentFilesSupport,
  type RecentFile,
} from '@/state/recent-files';
import {
  formatSize,
  formatWhen,
  openRecentFile,
  visualFor,
} from './file-meta';
import { createSampleFiles, isSampleFile } from './sample-files';

type LoadMode = 'initial' | 'refresh' | 'silent';

type FilterKind = 'all' | 'pdf' | 'sheet' | 'text' | 'word' | 'slides' | 'other';

/** Order applied to both sample and real files. */
export type FileSort = 'newest' | 'oldest' | 'az' | 'za';

function sortFiles(files: RecentFile[], sort: FileSort): RecentFile[] {
  const sorted = [...files];
  switch (sort) {
    case 'oldest':
      sorted.sort((a, b) => a.modifiedAt - b.modifiedAt);
      break;
    case 'az':
      sorted.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
      break;
    case 'za':
      sorted.sort((a, b) => b.name.localeCompare(a.name, undefined, { sensitivity: 'base' }));
      break;
    default:
      sorted.sort((a, b) => b.modifiedAt - a.modifiedAt);
  }
  return sorted;
}

type FilterOption = {
  id: FilterKind;
  label: string;
  icon: { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };
};

const FILTERS: FilterOption[] = [
  {
    id: 'all',
    label: 'All',
    icon: { ios: 'square.grid.2x2.fill', android: 'grid_view', web: 'grid_view' },
  },
  {
    id: 'pdf',
    label: 'PDF',
    icon: { ios: 'doc.richtext.fill', android: 'picture_as_pdf', web: 'picture_as_pdf' },
  },
  {
    id: 'sheet',
    label: 'Sheets',
    icon: { ios: 'tablecells.fill', android: 'table_chart', web: 'table_chart' },
  },
  {
    id: 'text',
    label: 'Text',
    icon: { ios: 'doc.text.fill', android: 'description', web: 'description' },
  },
  {
    id: 'word',
    label: 'Word',
    icon: { ios: 'doc.fill', android: 'description', web: 'description' },
  },
  {
    id: 'slides',
    label: 'Slides',
    icon: { ios: 'rectangle.stack.fill', android: 'slideshow', web: 'slideshow' },
  },
  {
    id: 'other',
    label: 'Other',
    icon: { ios: 'doc', android: 'insert_drive_file', web: 'insert_drive_file' },
  },
];

const SECTION_ORDER = ['Today', 'Yesterday', 'Earlier this week', 'Older'] as const;

function startOfDay(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function dayLabel(ms: number): string {
  const today = startOfDay(Date.now());
  const day = startOfDay(ms);
  if (day >= today) return 'Today';
  if (day >= today - 24 * 60 * 60 * 1000) return 'Yesterday';
  if (day >= today - 7 * 24 * 60 * 60 * 1000) return 'Earlier this week';
  return 'Older';
}

function FileRow({
  item,
  onLongPress,
}: {
  item: RecentFile;
  onLongPress?: (file: RecentFile) => void;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const longPressed = useRef(false);
  const visual = visualFor(fileKind(item.name, item.mimeType), tc);
  const meta = [item.folder, formatSize(item.size), formatWhen(item.modifiedAt)]
    .filter(Boolean)
    .join(' · ');

  return (
    <PressableScale
      onPress={() => {
        // A completed long-press already opened the details sheet; ignore the
        // release's tap so it does not also launch the viewer underneath.
        if (longPressed.current) return;
        openRecentFile(item);
      }}
      onLongPress={
        onLongPress
          ? () => {
              longPressed.current = true;
              haptics.medium();
              onLongPress(item);
            }
          : undefined
      }
      onPressOut={() => {
        if (!longPressed.current) return;
        // Clear after the current event batch: onPress still fires on release
        // and must see the flag, while the next tap must not.
        setTimeout(() => {
          longPressed.current = false;
        }, 0);
      }}
      delayLongPress={500}
      style={styles.row}
      accessibilityRole="button"
      accessibilityLabel={`Open ${item.name}`}
      accessibilityHint={
        onLongPress ? 'Hold for 0.5 seconds for file details and groups' : undefined
      }>
      <View style={[styles.fileIcon, { backgroundColor: visual.background }]}>
        <SymbolView name={visual.icon} size={22} tintColor={visual.tint} />
      </View>
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={styles.fileName}>
          {item.name}
        </Text>
        <Text numberOfLines={1} style={styles.fileMeta}>
          {meta}
        </Text>
      </View>
      <SymbolView
        name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
        size={18}
        tintColor={tc.textSecondary}
      />
    </PressableScale>
  );
}

function FilterBar({
  active,
  counts,
  onChange,
}: {
  active: FilterKind;
  counts: Record<FilterKind, number>;
  onChange: (kind: FilterKind) => void;
}) {
  const tc = useThemedColors();
  const filterStyles = useThemedStyles(filterStylesFactory);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={filterStyles.bar}>
      {FILTERS.map((f) => {
        const isActive = f.id === active;
        const count = counts[f.id];
        return (
          <PressableScale
            key={f.id}
            onPress={() => onChange(f.id)}
            style={[filterStyles.chip, isActive && filterStyles.chipActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: isActive }}
            accessibilityLabel={`Filter by ${f.label}`}>
            <SymbolView
              name={f.icon}
              size={15}
              tintColor={isActive ? tc.accent : tc.textSecondary}
            />
            <Text style={[filterStyles.chipLabel, isActive && filterStyles.chipLabelActive]}>
              {f.label}
            </Text>
            {count > 0 && (
              <View style={[filterStyles.badge, isActive && filterStyles.badgeActive]}>
                <Text style={[filterStyles.badgeText, isActive && filterStyles.badgeTextActive]}>
                  {count}
                </Text>
              </View>
            )}
          </PressableScale>
        );
      })}
    </ScrollView>
  );
}

const filterStylesFactory = (c: ThemeColors) => StyleSheet.create({
  bar: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  chipActive: {
    backgroundColor: c.accentFaint,
    borderColor: c.accentBorder,
  },
  chipLabel: {
    ...type.label,
    color: c.textSecondary,
  },
  chipLabelActive: {
    color: c.accent,
  },
  badge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: c.glassWeak,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeActive: {
    backgroundColor: c.accentFaint,
  },
  badgeText: {
    fontSize: 10,
    color: c.textSecondary,
    fontWeight: '600',
  },
  badgeTextActive: {
    color: c.accent,
  },
});

export function FilesTab({
  sort = 'newest',
  onFileLongPress,
  onFilesChange,
}: {
  sort?: FileSort;
  /** Opens the file details sheet after a two-second hold. */
  onFileLongPress?: (file: RecentFile) => void;
  /** Lets the route search every listed file without owning the loader. */
  onFilesChange?: (files: RecentFile[]) => void;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  // TEMP fixtures (see sample-files.ts): dev-only in-memory text files.
  const [samples] = useState(createSampleFiles);
  const [granted, setGranted] = useState(() => isFileAccessGranted());
  const [files, setFiles] = useState<RecentFile[]>([]);
  const [loading, setLoading] = useState(() => isFileAccessGranted());
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<FilterKind>('all');

  const load = useCallback(async (mode: LoadMode = 'initial') => {
    // Let the mount effect yield first; every setState below then happens
    // asynchronously instead of cascading during the effect itself.
    await Promise.resolve();
    const access = isFileAccessGranted();
    setGranted(access);

    if (!access) {
      setFiles([]);
      setLoading(false);
      setRefreshing(false);
      setError(null);
      return;
    }

    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);

    try {
      const next = await listRecentFiles(150);
      setFiles(next);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read recent files.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    // Defer the first read one tick: the list load starts asynchronously and
    // should not cascade state updates during the mount effect.
    const timer = setTimeout(() => {
      void load('initial');
    }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  // The system settings screen is a separate app: reload when the user comes
  // back so granting access does not require leaving and re-entering the tab.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void load('silent');
    });
    return () => subscription.remove();
  }, [load]);

  // TEMP fixtures win over real entries at the top of the list, deduped by URI
  // so a sample appearing in MediaStore twice can never render twice.
  const displayFiles = useMemo(() => {
    if (samples.length === 0) return files;
    const seen = new Set(samples.map((sample) => sample.uri));
    return [...samples, ...files.filter((file) => !seen.has(file.uri))];
  }, [files, samples]);

  useEffect(() => {
    onFilesChange?.(displayFiles);
  }, [displayFiles, onFilesChange]);

  // Per-kind counts for the filter badges.
  const filterCounts = useMemo<Record<FilterKind, number>>(() => {
    const counts: Record<FilterKind, number> = {
      all: displayFiles.length,
      pdf: 0,
      sheet: 0,
      text: 0,
      word: 0,
      slides: 0,
      other: 0,
    };
    for (const file of displayFiles) {
      const kind = fileKind(file.name, file.mimeType);
      if (kind === 'image' || kind === 'audio' || kind === 'video' || kind === 'archive') {
        continue;
      }
      counts[kind] += 1;
    }
    return counts;
  }, [displayFiles]);

  // The subset that passes the active filter.
  const filteredFiles = useMemo(() => {
    if (activeFilter === 'all') return displayFiles;
    return displayFiles.filter(
      (file) => fileKind(file.name, file.mimeType) === activeFilter,
    );
  }, [displayFiles, activeFilter]);

  const sections = useMemo(() => {
    const sampleFiles: RecentFile[] = [];
    const realFiles: RecentFile[] = [];
    for (const file of filteredFiles) {
      if (isSampleFile(file.uri)) sampleFiles.push(file);
      else realFiles.push(file);
    }

    const sortedSamples = sortFiles(sampleFiles, sort);
    const sortedReal = sortFiles(realFiles, sort);

    let realSections: { title: string; data: RecentFile[] }[];
    if (sort === 'az' || sort === 'za') {
      // Name order reads as one flat list; a date heading would contradict it.
      realSections = sortedReal.length > 0 ? [{ title: 'All files', data: sortedReal }] : [];
    } else {
      const buckets = new Map<string, RecentFile[]>();
      for (const file of sortedReal) {
        const label = dayLabel(file.modifiedAt);
        const bucket = buckets.get(label);
        if (bucket) bucket.push(file);
        else buckets.set(label, [file]);
      }
      const order = sort === 'oldest' ? [...SECTION_ORDER].reverse() : SECTION_ORDER;
      realSections = order.filter((label) => buckets.has(label)).map((label) => ({
        title: label,
        data: buckets.get(label) ?? [],
      }));
    }

    return sortedSamples.length > 0
      ? [{ title: 'Sample files', data: sortedSamples }, ...realSections]
      : realSections;
  }, [filteredFiles, sort]);

  const support = recentFilesSupport();
  if (support !== 'ready' && samples.length === 0) {
    const copy =
      support === 'android-only'
        ? {
            icon: { ios: 'iphone', android: 'phone_android', web: 'phone_android' } as const,
            title: 'Android only',
            body: 'Recent files are read from Android storage. This screen is available in the Android build of Eeshara.',
          }
        : support === 'android-version'
          ? {
              icon: { ios: 'arrow.down.circle', android: 'system_update', web: 'system_update' } as const,
              title: 'Android 11 required',
              body: 'Automatic recent files need the “All files access” permission, which Android added in version 11.',
            }
          : {
              icon: { ios: 'wrench.and.screwdriver', android: 'build', web: 'build' } as const,
              title: 'Rebuild needed',
              body: "This build doesn't include the file reader yet. Rebuild the Android app to turn on recent files.",
            };
    return (
      <View style={styles.center}>
        <EmptyBlock icon={copy.icon} title={copy.title} body={copy.body} />
      </View>
    );
  }

  if (!granted && samples.length === 0) {
    return (
      <View style={styles.center}>
        <View style={styles.permissionCard}>
          <View style={styles.permissionIcon}>
            <SymbolView
              name={{ ios: 'folder.badge.gearshape', android: 'folder_open', web: 'folder_open' }}
              size={28}
              tintColor={tc.accent}
            />
          </View>
          <Text style={styles.permissionTitle}>Show recent files</Text>
          <Text style={styles.permissionBody}>
            Eeshara needs “All files access” once, so this page can list every file on your
            device automatically. Nothing is uploaded.
          </Text>
          <PressableScale
            onPress={openFileAccessSettings}
            style={styles.permissionButton}
            accessibilityRole="button"
            accessibilityLabel="Open Android file access settings">
            <Text style={styles.permissionButtonLabel}>Allow access</Text>
          </PressableScale>
          <PressableScale
            onPress={() => void load('refresh')}
            style={styles.permissionRetry}
            accessibilityRole="button"
            accessibilityLabel="Refresh after allowing access">
            <SymbolView
              name={{ ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' }}
              size={15}
              tintColor={tc.textSecondary}
            />
            <Text style={styles.permissionRetryLabel}>I already allowed it</Text>
          </PressableScale>
        </View>
      </View>
    );
  }

  if (loading && samples.length === 0) {
    return (
      <View style={styles.skeletonHost}>
        <SkeletonRows count={6} />
      </View>
    );
  }

  if (error && samples.length === 0) {
    return (
      <View style={styles.center}>
        <EmptyBlock
          icon={{ ios: 'exclamationmark.triangle', android: 'warning', web: 'warning' }}
          title="Could not read files"
          body={error}
          actionLabel="Try again"
          onAction={() => void load('refresh')}
          tone="danger"
        />
      </View>
    );
  }

  if (displayFiles.length === 0) {
    return (
      <SectionList
        sections={[]}
        contentContainerStyle={styles.emptyContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load('refresh')}
            tintColor={tc.accent}
            colors={[tc.accent]}
            progressBackgroundColor={tc.surfaceRaised}
          />
        }
        ListEmptyComponent={
          <EmptyBlock
            icon={{ ios: 'doc.text.magnifyingglass', android: 'description', web: 'description' }}
            title="No files yet"
            body="Everything you download — documents, images, audio, video, archives and more — will appear here automatically."
            actionLabel="Refresh"
            onAction={() => void load('refresh')}
          />
        }
      />
    );
  }

  return (
    <SectionList
      sections={sections}
      keyExtractor={(item) => item.uri}
      showsVerticalScrollIndicator={false}
      stickySectionHeadersEnabled={false}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void load('refresh')}
          tintColor={tc.accent}
          colors={[tc.accent]}
          progressBackgroundColor={tc.surfaceRaised}
        />
      }
      ListHeaderComponent={
        <View>
          <View style={styles.listHeader}>
            <Text style={styles.listHeaderTitle}>Recent files</Text>
            <Text style={styles.listHeaderCount}>
              {filteredFiles.length} {filteredFiles.length === 1 ? 'file' : 'files'}
            </Text>
          </View>
          <FilterBar
            active={activeFilter}
            counts={filterCounts}
            onChange={setActiveFilter}
          />
          {support === 'ready' && !granted ? (
            <View style={styles.accessBanner}>
              <View style={styles.bannerCopy}>
                <Text style={styles.bannerTitle}>Samples are ready to open</Text>
                <Text style={styles.bannerBody}>
                  Allow file access to list your own files too, not just the samples.
                </Text>
              </View>
              <PressableScale
                onPress={openFileAccessSettings}
                style={styles.bannerButton}
                accessibilityRole="button"
                accessibilityLabel="Allow Android file access">
                <Text style={styles.bannerButtonLabel}>Allow</Text>
              </PressableScale>
            </View>
          ) : null}
          {error ? (
            <View style={[styles.accessBanner, styles.errorBanner]}>
              <Text numberOfLines={2} style={styles.bannerBody}>
                {error}
              </Text>
              <PressableScale
                onPress={() => void load('refresh')}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Try reading files again">
                <Text style={styles.bannerAction}>Try again</Text>
              </PressableScale>
            </View>
          ) : null}
        </View>
      }
      renderSectionHeader={({ section }) => (
        <Text style={styles.sectionTitle}>{section.title}</Text>
      )}
      renderItem={({ item }) => <FileRow item={item} onLongPress={onFileLongPress} />}
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      ListEmptyComponent={
        activeFilter !== 'all' ? (
          <View style={styles.filterEmpty}>
            <EmptyBlock
              icon={FILTERS.find((f) => f.id === activeFilter)?.icon ?? { ios: 'doc', android: 'description', web: 'description' }}
              title={`No ${FILTERS.find((f) => f.id === activeFilter)?.label ?? ''} files`}
              body="Nothing here yet. Try a different filter or pull to refresh."
              actionLabel="Show all"
              onAction={() => setActiveFilter('all')}
            />
          </View>
        ) : null
      }
    />
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  center: {
    flex: 1,
    justifyContent: 'center',
    paddingBottom: spacing.lg,
  },
  permissionCard: {
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.xl,
    borderRadius: radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  permissionIcon: {
    width: 62,
    height: 62,
    borderRadius: radius.pill,
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentLine,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  permissionTitle: {
    ...type.display,
    color: c.text,
    textAlign: 'center',
  },
  permissionBody: {
    ...type.body,
    color: c.textSecondary,
    textAlign: 'center',
  },
  permissionButton: {
    marginTop: spacing.sm,
    height: control.md,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  permissionButtonLabel: {
    ...type.button,
    color: c.accentInk,
  },
  permissionRetry: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    minHeight: control.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  permissionRetryLabel: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  skeletonHost: {
    paddingTop: spacing.md,
    paddingHorizontal: spacing.md,
  },
  content: {
    paddingTop: spacing.xs,
    paddingBottom: layout.miniPlayer + spacing.xxl,
  },
  emptyContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingBottom: layout.miniPlayer + spacing.xxl,
  },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingBottom: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  listHeaderTitle: {
    ...type.heading,
    color: c.text,
  },
  listHeaderCount: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  accessBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  bannerCopy: {
    flex: 1,
    gap: 2,
  },
  bannerTitle: {
    ...type.bodyMedium,
    color: c.text,
  },
  bannerBody: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  bannerButton: {
    minHeight: control.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerButtonLabel: {
    ...type.button,
    color: c.accentInk,
  },
  errorBanner: {
    borderColor: c.danger,
  },
  bannerAction: {
    ...type.bodyMedium,
    color: c.accent,
  },
  sectionTitle: {
    ...type.overline,
    color: c.textSecondary,
    textTransform: 'uppercase',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    marginHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  fileIcon: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
    gap: 3,
  },
  fileName: {
    ...type.bodyMedium,
    color: c.text,
  },
  fileMeta: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  separator: {
    height: spacing.sm,
  },
  filterEmpty: {
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.md,
  },
});
