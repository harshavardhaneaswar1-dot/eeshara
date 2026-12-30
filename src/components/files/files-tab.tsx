import { router } from 'expo-router';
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
import { SectionHeader } from '@/components/home/section-header';
import { SkeletonRows } from '@/components/home/skeleton-shelf';
import { PressableScale } from '@/components/pressable-scale';
import { Button, Chip } from '@/components/ui';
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

type LoadMode = 'initial' | 'refresh' | 'silent';

type FilterKind = 'all' | 'docs' | 'xls' | 'pdf' | 'ppt' | 'images' | 'videos';

/** Order applied to the recent-files list. */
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
    id: 'docs',
    label: 'Docs',
    icon: { ios: 'doc.fill', android: 'description', web: 'description' },
  },
  {
    id: 'xls',
    label: 'Sheets',
    icon: { ios: 'tablecells.fill', android: 'table_chart', web: 'table_chart' },
  },
  {
    id: 'pdf',
    label: 'PDF',
    icon: { ios: 'doc.richtext.fill', android: 'picture_as_pdf', web: 'picture_as_pdf' },
  },
  {
    id: 'ppt',
    label: 'PPT',
    icon: { ios: 'rectangle.stack.fill', android: 'slideshow', web: 'slideshow' },
  },
  {
    id: 'images',
    label: 'Images',
    icon: { ios: 'photo.fill', android: 'image', web: 'image' },
  },
  {
    id: 'videos',
    label: 'Videos',
    icon: { ios: 'play.rectangle.fill', android: 'movie', web: 'movie' },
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
  selected,
  selectionMode,
  onToggleSelected,
}: {
  item: RecentFile;
  onLongPress?: (file: RecentFile) => void;
  selected?: boolean;
  selectionMode?: boolean;
  onToggleSelected?: (file: RecentFile) => void;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const longPressed = useRef(false);
  const visual = visualFor(fileKind(item.name, item.mimeType), tc);
  const meta = [item.folder, formatSize(item.size), formatWhen(item.modifiedAt)]
    .filter(Boolean)
    .join(' · ');

  return (
    <View style={styles.row}>
      <PressableScale
        onPress={() => {
          if (selectionMode) { onToggleSelected?.(item); return; }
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
        style={styles.rowMain}
        accessibilityRole="button"
        accessibilityLabel={`Open ${item.name}`}
        accessibilityHint={onLongPress ? 'Hold for file details' : undefined}>
        {selectionMode ? (
          <SymbolView name={selected ? { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' } : { ios: 'circle', android: 'radio_button_unchecked', web: 'radio_button_unchecked' }} size={23} tintColor={selected ? tc.accent : tc.textSecondary} />
        ) : null}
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
    </View>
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
          <Chip
            key={f.id}
            label={f.label}
            accessibilityLabel={`Filter by ${f.label}`}
            selected={isActive}
            onPress={() => onChange(f.id)}
            trailing={
              count > 0 ? (
                <Text style={[filterStyles.count, isActive && filterStyles.countActive]}>
                  {count}
                </Text>
              ) : undefined
            }
          />
        );
      })}
    </ScrollView>
  );
}

const filterStylesFactory = (c: ThemeColors) => StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  count: {
    ...type.label,
    color: c.textSecondary,
  },
  countActive: {
    color: c.accent,
  },
});

export function FilesTab({
  sort = 'newest',
  onFileLongPress,
  onFilesChange,
  reloadToken = 0,
  selectedUris = [],
  onToggleSelected,
  onDeleteSelected,
}: {
  sort?: FileSort;
  /** Opens the file details sheet from the Details chip or a short hold. */
  onFileLongPress?: (file: RecentFile) => void;
  /** Lets the route search every listed file without owning the loader. */
  onFilesChange?: (files: RecentFile[]) => void;
  /** Bumped by the route after an outside change (delete) to re-read storage. */
  reloadToken?: number;
  selectedUris?: string[];
  onToggleSelected?: (file: RecentFile) => void;
  onDeleteSelected?: () => void;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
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
      const next = await listRecentFiles(1000);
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

  // Storage changed outside this component (a file was deleted). Re-read on
  // the next token only — the mount load above already covers the first run.
  const lastReloadToken = useRef(reloadToken);
  useEffect(() => {
    if (reloadToken === lastReloadToken.current) return;
    lastReloadToken.current = reloadToken;
    void load('silent');
  }, [reloadToken, load]);

  // The system settings screen is a separate app: reload when the user comes
  // back so granting access does not require leaving and re-entering the tab.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void load('silent');
    });
    return () => subscription.remove();
  }, [load]);

  useEffect(() => {
    onFilesChange?.(files);
  }, [files, onFilesChange]);

  // Keep documents plus supported image/video media in the Files browser.
  // Audio, archives and unknown binary files remain excluded.
  const supportedFiles = useMemo(
    () =>
      files.filter((file) => {
        const kind = fileKind(file.name, file.mimeType);
        return (
          kind === 'word' ||
          kind === 'text' ||
          kind === 'sheet' ||
          kind === 'pdf' ||
          kind === 'slides' ||
          kind === 'image' ||
          kind === 'video'
        );
      }),
    [files],
  );

  const filterCounts = useMemo<Record<FilterKind, number>>(() => {
    const counts: Record<FilterKind, number> = {
      all: supportedFiles.length,
      docs: 0,
      xls: 0,
      pdf: 0,
      ppt: 0,
      images: 0,
      videos: 0,
    };
    for (const file of supportedFiles) {
      const kind = fileKind(file.name, file.mimeType);
      if (kind === 'word' || kind === 'text') counts.docs += 1;
      else if (kind === 'sheet') counts.xls += 1;
      else if (kind === 'pdf') counts.pdf += 1;
      else if (kind === 'slides') counts.ppt += 1;
      else if (kind === 'image') counts.images += 1;
      else if (kind === 'video') counts.videos += 1;
    }
    return counts;
  }, [supportedFiles]);

  // The subset that passes the active filter.
  const filteredFiles = useMemo(() => {
    if (activeFilter === 'all') return supportedFiles;
    return supportedFiles.filter((file) => {
      const kind = fileKind(file.name, file.mimeType);
      if (activeFilter === 'docs') return kind === 'word' || kind === 'text';
      if (activeFilter === 'xls') return kind === 'sheet';
      if (activeFilter === 'pdf') return kind === 'pdf';
      if (activeFilter === 'ppt') return kind === 'slides';
      if (activeFilter === 'images') return kind === 'image';
      return kind === 'video';
    });
  }, [supportedFiles, activeFilter]);

  const sections = useMemo(() => {
    const sorted = sortFiles(filteredFiles, sort);

    let sections: { title: string; data: RecentFile[] }[];
    if (sort === 'az' || sort === 'za') {
      // Name order reads as one flat list; a date heading would contradict it.
      sections = sorted.length > 0 ? [{ title: 'All files', data: sorted }] : [];
    } else {
      const buckets = new Map<string, RecentFile[]>();
      for (const file of sorted) {
        const label = dayLabel(file.modifiedAt);
        const bucket = buckets.get(label);
        if (bucket) bucket.push(file);
        else buckets.set(label, [file]);
      }
      const order = sort === 'oldest' ? [...SECTION_ORDER].reverse() : SECTION_ORDER;
      sections = order.filter((label) => buckets.has(label)).map((label) => ({
        title: label,
        data: buckets.get(label) ?? [],
      }));
    }

    return sections;
  }, [filteredFiles, sort]);

  const support = recentFilesSupport();
  if (support !== 'ready') {
    const copy =
      support === 'android-only'
        ? {
            icon: { ios: 'iphone', android: 'phone_android', web: 'phone_android' } as const,
            title: 'Android only',
            body: 'Recent files are read from Android storage. Open a sample document here, or pick a file from the app that owns it.',
          }
        : support === 'android-version'
          ? {
              icon: { ios: 'arrow.down.circle', android: 'system_update', web: 'system_update' } as const,
              title: 'Android 11 required',
              body: 'Automatic recent files need “All files access”, which Android 11 added. Open a sample document here, or open the file from its own app.',
            }
          : {
              icon: { ios: 'wrench.and.screwdriver', android: 'build', web: 'build' } as const,
              title: 'File scan unavailable',
              body: "This build doesn't include the file reader yet. Open a sample document now, or install a newer build to scan your device.",
            };
    return (
      <View style={styles.center}>
        <EmptyBlock
          icon={copy.icon}
          title={copy.title}
          body={copy.body}
          actionLabel="Open sample files"
          onAction={() => router.push('/sample-files')}
        />
      </View>
    );
  }

  if (!granted) {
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
            Turn on “All files access” for Eeshara in Android settings, then come back and tap
            “I already allowed it”. Files stay on this phone.
          </Text>
          <Button
            label="Allow access"
            onPress={openFileAccessSettings}
            style={styles.permissionButton}
            accessibilityHint="Opens Android settings for file access"
          />
          <Button
            label="I already allowed it"
            variant="ghost"
            onPress={() => void load('refresh')}
            icon={
              <SymbolView
                name={{ ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' }}
                size={15}
                tintColor={tc.textSecondary}
              />
            }
          />
        </View>
      </View>
    );
  }

  if (loading) {
    return (
      <View style={styles.skeletonHost}>
        <SkeletonRows count={6} />
      </View>
    );
  }

  if (error) {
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

  if (files.length === 0) {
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
            progressBackgroundColor={tc.surface2}
          />
        }
        ListEmptyComponent={
          <EmptyBlock
            icon={{ ios: 'doc.text.magnifyingglass', android: 'description', web: 'description' }}
            title="No files yet"
            body="PDFs, sheets and documents you save will appear here. Pull down to refresh after saving one."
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
      removeClippedSubviews
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void load('refresh')}
          tintColor={tc.accent}
          colors={[tc.accent]}
          progressBackgroundColor={tc.surface2}
        />
      }
      ListHeaderComponent={
        <View>
          {selectedUris.length > 0 ? (
            <View style={styles.selectionBar}>
              <Text style={styles.selectionCount}>{selectedUris.length} selected</Text>
              <PressableScale onPress={() => selectedUris.forEach((uri) => { const file = supportedFiles.find((item) => item.uri === uri); if (file) onToggleSelected?.(file); })} accessibilityRole="button"><Text style={styles.selectionAction}>Clear</Text></PressableScale>
              <PressableScale onPress={onDeleteSelected} accessibilityRole="button" style={styles.selectionDelete}>
                <SymbolView name={{ ios: 'trash', android: 'delete', web: 'delete' }} size={16} tintColor={tc.danger} />
                <Text style={styles.selectionDeleteText}>Delete selected</Text>
              </PressableScale>
            </View>
          ) : null}
          <SectionHeader
            title="Recent files"
            caption={`${filteredFiles.length} ${filteredFiles.length === 1 ? 'file' : 'files'}`}
            icon={{ ios: 'folder.fill', android: 'folder', web: 'folder' }}
          />
          <FilterBar
            active={activeFilter}
            counts={filterCounts}
            onChange={setActiveFilter}
          />
          {error ? (
            <View style={[styles.accessBanner, styles.errorBanner]}>
              <Text numberOfLines={2} style={styles.bannerBody}>
                {error}
              </Text>
              <PressableScale
                onPress={() => void load('refresh')}
                hitSlop={8}
                style={styles.bannerButton}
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
      renderItem={({ item }) => <FileRow item={item} onLongPress={onFileLongPress} selectionMode={selectedUris.length > 0} selected={selectedUris.includes(item.uri)} onToggleSelected={onToggleSelected} />}
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      ListEmptyComponent={
        <View style={styles.filterEmpty}>
          {activeFilter !== 'all' ? (
            <EmptyBlock
              icon={FILTERS.find((f) => f.id === activeFilter)?.icon ?? { ios: 'doc', android: 'description', web: 'description' }}
              title={`No ${FILTERS.find((f) => f.id === activeFilter)?.label ?? ''} files`}
              body="Nothing here yet. Pick another type or pull down to refresh."
              actionLabel="Show all"
              onAction={() => setActiveFilter('all')}
            />
          ) : (
            <EmptyBlock
              icon={{ ios: 'doc.text.magnifyingglass', android: 'description', web: 'description' }}
              title="No previewable files"
              body="Files on this device aren't a type Eeshara can preview yet. Pull down to refresh after saving a new one."
              actionLabel="Refresh"
              onAction={() => void load('refresh')}
            />
          )}
        </View>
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
    backgroundColor: c.surface1,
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
    alignSelf: 'stretch',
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
  accessBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  bannerBody: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  errorBanner: {
    borderColor: c.danger,
  },
  bannerButton: {
    minHeight: control.touch,
    justifyContent: 'center',
  },
  bannerAction: {
    ...type.bodyMedium,
    color: c.accent,
  },
  selectionBar: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    marginHorizontal: spacing.md, marginTop: spacing.sm, padding: spacing.md,
    borderRadius: radius.md, backgroundColor: c.surface1, borderWidth: 1, borderColor: c.hairlineSoft,
  },
  selectionCount: { ...type.bodyMedium, color: c.text, flex: 1 },
  selectionAction: { ...type.bodySm, color: c.accent },
  selectionDelete: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  selectionDeleteText: { ...type.bodySm, color: c.danger },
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
    gap: spacing.sm,
    padding: spacing.md,
    marginHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
    minHeight: control.touch,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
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
    height: spacing.md,
  },
  filterEmpty: {
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.md,
  },
});
