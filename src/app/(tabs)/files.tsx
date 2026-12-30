import { RouteErrorFallback } from '@/components/route-error-fallback';
import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Keyboard, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { AnimatedSheet } from '@/components/animated-sheet';
import {
  fileKindLabel,
  formatFullDate,
  formatSize,
  formatWhen,
  openRecentFile,
  visualFor,
} from '@/components/files/file-meta';
import { FilesTab, type FileSort } from '@/components/files/files-tab';
import { MediaTab, type MediaCategory } from '@/components/files/media-tab';
import { PressableScale } from '@/components/pressable-scale';
import { TabScreen } from '@/components/tabs/tab-screen';
import { useToast } from '@/components/toast';
import { SearchField } from '@/components/ui';
import { control, layout, radius, spacing, type } from '@/constants/tokens';
import { useFileGroups, type FileGroup } from '@/state/file-groups';
import {
  deleteDeviceFile,
  fileKind,
  isFileAccessGranted,
  openFileAccessSettings,
  type RecentFile,
} from '@/state/recent-files';
import { confirm } from '@/utils/confirm';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

type IconName = { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };

const CATEGORY_TABS: { id: MediaCategory; label: string; icon: IconName }[] = [
  {
    id: 'videos',
    label: 'Videos',
    icon: { ios: 'video.fill', android: 'movie', web: 'movie' },
  },
  {
    id: 'images',
    label: 'Images',
    icon: { ios: 'photo.fill', android: 'photo', web: 'photo' },
  },
  {
    id: 'files',
    label: 'Files',
    icon: { ios: 'doc.text.fill', android: 'description', web: 'description' },
  },
];

type SortOption = {
  id: FileSort;
  label: string;
  icon: IconName;
};

type SheetMode = 'menu' | 'file' | 'groups' | 'create';

/**
 * Folds a group or file name for search. Casing, accents and separators never
 * decide a match: "A" equals "a", and "Road-Trip", "road trip" and "ROAD_TRIP"
 * all fold to the same words.
 */
function foldSearch(value: string): string {
  const lower = value.toLowerCase();
  // Hermes has normalize(); the guard keeps search alive on older engines.
  const plain =
    typeof lower.normalize === 'function'
      ? lower.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      : lower;
  return plain
    .replace(/[^a-z0-9\u00c0-\u024f\u0900-\u0dff]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Every typed word must appear, so word order and extra spacing do not matter. */
function matchesQuery(haystack: string, query: string): boolean {
  return query.split(' ').every((token) => haystack.includes(token));
}

const SORT_OPTIONS: SortOption[] = [
  {
    id: 'oldest',
    label: 'Old to new',
    icon: { ios: 'clock', android: 'schedule', web: 'schedule' },
  },
  {
    id: 'newest',
    label: 'New to old',
    icon: { ios: 'clock.arrow.circlepath', android: 'history', web: 'history' },
  },
  {
    id: 'az',
    label: 'A to Z',
    icon: { ios: 'textformat', android: 'sort_by_alpha', web: 'sort_by_alpha' },
  },
  {
    id: 'za',
    label: 'Z to A',
    icon: { ios: 'textformat', android: 'sort_by_alpha', web: 'sort_by_alpha' },
  },
];

const FOLDER_ICON: IconName = { ios: 'folder.fill', android: 'folder', web: 'folder' };
const FOLDER_PLUS_ICON: IconName = {
  ios: 'folder.badge.plus',
  android: 'create_new_folder',
  web: 'create_new_folder',
};
const CREATE_ICON: IconName = { ios: 'plus.circle.fill', android: 'add_circle', web: 'add_circle' };
const DELETE_ICON: IconName = { ios: 'trash.fill', android: 'delete', web: 'delete' };
const SEARCH_ICON: IconName = { ios: 'magnifyingglass', android: 'search', web: 'search' };

function SheetHeader({
  title,
  caption,
  onBack,
}: {
  title: string;
  caption?: string;
  onBack?: () => void;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.sheetHead}>
      <View style={styles.sheetHeadRow}>
        {onBack ? (
          <PressableScale
            onPress={onBack}
            hitSlop={10}
            style={styles.sheetIconButton}
            accessibilityRole="button"
            accessibilityLabel="Back">
            <SymbolView
              name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
              size={20}
              tintColor={tc.text}
            />
          </PressableScale>
        ) : null}
        <View style={styles.sheetHeadText}>
          <Text numberOfLines={1} style={styles.sheetTitle} accessibilityRole="header">
            {title}
          </Text>
          {caption ? (
            <Text numberOfLines={1} style={styles.sheetCaption}>
              {caption}
            </Text>
          ) : null}
        </View>
      </View>
    </View>
  );
}

function GroupRow({
  group,
  expanded,
  onToggle,
  onOpenFile,
  onRemoveFile,
}: {
  group: FileGroup;
  expanded: boolean;
  onToggle: () => void;
  onOpenFile: (file: RecentFile) => void;
  onRemoveFile: (file: RecentFile) => void;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const count = group.files.length;
  return (
    <View style={styles.groupCard}>
      <PressableScale
        onPress={onToggle}
        style={styles.groupRow}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${group.name}, ${count} ${count === 1 ? 'file' : 'files'}`}
        accessibilityHint={expanded ? 'Collapses this group' : 'Shows the files in this group'}>
        <View style={styles.groupIcon}>
          <SymbolView name={FOLDER_ICON} size={18} tintColor={tc.accent} />
        </View>
        <View style={styles.rowText}>
          <Text numberOfLines={1} style={styles.groupName}>
            {group.name}
          </Text>
          <Text style={styles.groupMeta}>
            {count} {count === 1 ? 'file' : 'files'}
          </Text>
        </View>
        <SymbolView
          name={
            expanded
              ? { ios: 'chevron.up', android: 'expand_less', web: 'expand_less' }
              : { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }
          }
          size={18}
          tintColor={tc.textSecondary}
        />
      </PressableScale>
      {expanded ? (
        <View style={styles.groupFiles}>
          {count === 0 ? (
            <Text style={styles.groupEmpty}>No files in this group yet.</Text>
          ) : (
            group.files.map((file) => (
              <View key={file.uri} style={styles.groupFileRow}>
                <PressableScale
                  onPress={() => onOpenFile(file)}
                  style={styles.groupFileOpen}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${file.name}`}>
                  <SymbolView
                    name={visualFor(fileKind(file.name, file.mimeType), tc).icon}
                    size={15}
                    tintColor={tc.textSecondary}
                  />
                  <Text numberOfLines={1} style={styles.groupFileName}>
                    {file.name}
                  </Text>
                </PressableScale>
                <PressableScale
                  onPress={() => onRemoveFile(file)}
                  hitSlop={4}
                  style={styles.groupFileDelete}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${file.name} from ${group.name}`}>
                  <SymbolView
                    name={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }}
                    size={16}
                    tintColor={tc.textSecondary}
                  />
                </PressableScale>
              </View>
            ))
          )}
        </View>
      ) : null}
    </View>
  );
}

function FileResultRow({
  file,
  onPress,
  onLongPress,
}: {
  file: RecentFile;
  onPress: () => void;
  /** Opens the details sheet — same hold as rows in the Files list. */
  onLongPress?: () => void;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const visual = visualFor(fileKind(file.name, file.mimeType), tc);
  const meta = [file.folder, formatSize(file.size), formatWhen(file.modifiedAt)]
    .filter(Boolean)
    .join(' · ');
  return (
    <PressableScale
      onPress={onPress}
      onLongPress={onLongPress}
      style={styles.fileResult}
      accessibilityRole="button"
      accessibilityLabel={`Open ${file.name}`}>
      <View style={[styles.fileResultIcon, { backgroundColor: visual.background }]}>
        <SymbolView name={visual.icon} size={18} tintColor={visual.tint} />
      </View>
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={styles.fileResultName}>
          {file.name}
        </Text>
        {meta ? (
          <Text numberOfLines={1} style={styles.fileResultMeta}>
            {meta}
          </Text>
        ) : null}
      </View>
      <SymbolView
        name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
        size={16}
        tintColor={tc.textSecondary}
      />
    </PressableScale>
  );
}

function ActionTile({
  label,
  icon,
  onPress,
  danger = false,
  wide = false,
}: {
  label: string;
  icon: IconName;
  onPress: () => void;
  danger?: boolean;
  wide?: boolean;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  return (
    <PressableScale
      onPress={onPress}
      style={[styles.actionTile, danger && styles.actionTileDanger, wide && styles.actionTileWide]}
      accessibilityRole="button"
      accessibilityLabel={label}>
      <View style={[styles.actionIcon, danger && styles.actionIconDanger]}>
        <SymbolView name={icon} size={16} tintColor={danger ? tc.danger : tc.accent} />
      </View>
      <Text
        numberOfLines={2}
        style={[styles.actionLabel, danger && styles.actionLabelDanger]}>
        {label}
      </Text>
    </PressableScale>
  );
}

function InfoRow({ label, value, selectable }: { label: string; value: string; selectable?: boolean }) {
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text selectable={selectable} style={styles.infoValue}>
        {value}
      </Text>
    </View>
  );
}

export default function FilesRoute() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [menuVisible, setMenuVisible] = useState(false);
  const [mode, setMode] = useState<SheetMode>('menu');
  const [sort, setSort] = useState<FileSort>('newest');
  const [activeCategory, setActiveCategory] = useState<MediaCategory>('files');
  const [query, setQuery] = useState('');
  const [knownFiles, setKnownFiles] = useState<RecentFile[]>([]);
  const [activeFile, setActiveFile] = useState<RecentFile | null>(null);
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const [groupName, setGroupName] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const [searchMode, setSearchMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<RecentFile[]>([]);
  const handleMediaFilesChange = useCallback((mediaFiles: RecentFile[]) => {
    setKnownFiles((current) => {
      const byUri = new Map(current.map((file) => [file.uri, file]));
      mediaFiles.forEach((file) => byUri.set(file.uri, file));
      return [...byUri.values()];
    });
  }, []);
  const { groups, createGroup, addFileToGroup, removeFileFromGroup, isFileInGroup } =
    useFileGroups();
  const toast = useToast();

  const openMenu = () => {
    setActiveFile(null);
    setMode('menu');
    setQuery('');
    setGroupName('');
    setExpandedGroupId(null);
    setMenuVisible(true);
  };

  const openFileDetails = (file: RecentFile) => {
    setActiveFile(file);
    setMode('file');
    setQuery('');
    setGroupName('');
    setExpandedGroupId(null);
    setMenuVisible(true);
  };

  const closeSheet = () => setMenuVisible(false);

  const selectFileForBulkAction = (file: RecentFile) => {
    setSelectedFiles((current) => current.some((item) => item.uri === file.uri) ? current : [...current, file]);
    closeSheet();
    toast('File selected');
  };

  const toggleSelectedFile = (file: RecentFile) => {
    setSelectedFiles((current) => current.some((item) => item.uri === file.uri)
      ? current.filter((item) => item.uri !== file.uri)
      : [...current, file]);
  };

  const deleteSelectedFiles = () => {
    if (selectedFiles.length === 0) return;
    const batch = [...selectedFiles];
    void confirm({
      title: `Delete ${batch.length} selected ${batch.length === 1 ? 'file' : 'files'}?`,
      message: 'These files will be permanently removed from this phone. This cannot be undone.',
      confirmLabel: 'Delete',
      destructive: true,
    }).then(async (approved) => {
      if (!approved) return;
      if (!isFileAccessGranted()) {
        toast('Allow Eeshara “All files access” to delete device files.', 'warning');
        openFileAccessSettings();
        return;
      }
      let deletedCount = 0;
      for (const file of batch) {
        try {
          if (await deleteDeviceFile(file)) {
            deletedCount += 1;
            for (const group of groups) {
              if (group.files.some((item) => item.uri === file.uri)) removeFileFromGroup(group.id, file.uri);
            }
          }
        } catch { /* Continue with the remaining selected files. */ }
      }
      setSelectedFiles([]);
      setReloadToken((value) => value + 1);
      toast(deletedCount === batch.length ? `Deleted ${deletedCount} files` : `Deleted ${deletedCount} of ${batch.length} files`, deletedCount === batch.length ? 'success' : 'warning');
    });
  };

  /** YouTube-style: tapping the top search icon swaps the title row for a field. */
  const enterSearch = () => setSearchMode(true);
  const exitSearch = () => {
    setSearchMode(false);
    setSearchQuery('');
    Keyboard.dismiss();
  };

  const foldedQuery = foldSearch(query);
  const searching = foldedQuery.length > 0;
  const foldedSearchQuery = foldSearch(searchQuery);
  const headerSearching = foldedSearchQuery.length > 0;

  // Search everything the user can see: the current Files list plus files kept
  // inside a group even if they have since dropped out of the recent list.
  const searchableFiles = useMemo(() => {
    const byUri = new Map<string, RecentFile>();
    for (const file of knownFiles) byUri.set(file.uri, file);
    for (const group of groups) {
      for (const file of group.files) {
        if (!byUri.has(file.uri)) byUri.set(file.uri, file);
      }
    }
    return [...byUri.values()];
  }, [groups, knownFiles]);

  /**
   * Groups and files whose name contains the folded query. Shared by the menu
   * sheet's search and the header search — identical rules, two entry points.
   */
  const collectMatches = useCallback(
    (folded: string) => {
      if (folded.length === 0) return { groups: [], files: [] };
      return {
        groups: groups.filter((group) => matchesQuery(foldSearch(group.name), folded)),
        files: [...searchableFiles]
          .filter((file) => matchesQuery(foldSearch(file.name), folded))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
      };
    },
    [groups, searchableFiles],
  );

  const sheetMatches = useMemo(() => collectMatches(foldedQuery), [collectMatches, foldedQuery]);
  const searchMatches = useMemo(
    () => collectMatches(foldedSearchQuery),
    [collectMatches, foldedSearchQuery],
  );

  const activeGroups = useMemo(
    () =>
      activeFile
        ? groups.filter((group) => group.files.some((file) => file.uri === activeFile.uri))
        : [],
    [groups, activeFile],
  );

  const openSearchFile = (file: RecentFile) => {
    setMenuVisible(false);
    openRecentFile(file);
  };

  const addActiveFileToGroup = (group: FileGroup) => {
    if (!activeFile) return;
    if (addFileToGroup(group.id, activeFile)) {
      toast(`Added to ${group.name}`);
      closeSheet();
    } else {
      toast(`Already in ${group.name}`, 'warning');
    }
  };

  const removeGroupFile = (group: FileGroup, file: RecentFile) => {
    removeFileFromGroup(group.id, file.uri);
    toast(`Removed from ${group.name}`);
  };

  const createGroupForActiveFile = () => {
    if (!activeFile) return;
    const fallback = `New group ${groups.length + 1}`;
    const group = createGroup(groupName.trim() || fallback, activeFile);
    toast(`Created ${group.name}`);
    setGroupName('');
    closeSheet();
  };

  /**
   * Permanently removes the active file from the phone's storage after an
   * explicit destructive confirmation. Group memberships go too, and the list
   * re-reads storage so the row disappears without leaving the tab.
   */
  const deleteActiveFile = () => {
    if (!activeFile) return;
    const file = activeFile;
    void confirm({
      title: 'Delete from device?',
      message: `${file.name} will be permanently removed from this phone. This cannot be undone.`,
      confirmLabel: 'Delete',
      destructive: true,
    }).then(async (approved) => {
      if (!approved) return;
      if (!isFileAccessGranted()) {
        toast('Allow Eeshara “All files access” to delete device files.', 'warning');
        openFileAccessSettings();
        return;
      }
      try {
        const deleted = await deleteDeviceFile(file);
        if (!deleted) {
          toast('Android could not delete this file. Check file access or whether another app is using it.', 'warning');
          return;
        }
        for (const group of groups) {
          if (group.files.some((item) => item.uri === file.uri)) {
            removeFileFromGroup(group.id, file.uri);
          }
        }
        closeSheet();
        setReloadToken((value) => value + 1);
        toast('Deleted from device');
      } catch {
        toast('Could not delete this file', 'warning');
      }
    });
  };

  const renderMenu = () => (
    <>
      <View style={styles.categoryBox} accessibilityRole="tablist">
        {CATEGORY_TABS.map((tab) => {
          const selected = activeCategory === tab.id;
          return (
            <PressableScale
              key={tab.id}
              onPress={() => {
                setActiveCategory(tab.id);
                setMenuVisible(false);
                setQuery('');
              }}
              style={[styles.categoryPart, selected && styles.categoryPartActive]}
              accessibilityRole="tab"
              accessibilityLabel={`Show ${tab.label.toLowerCase()}`}
              accessibilityState={{ selected }}>
              <SymbolView
                name={tab.icon}
                size={16}
                tintColor={selected ? tc.accent : tc.textSecondary}
              />
              <Text
                numberOfLines={1}
                style={[styles.categoryLabel, selected && styles.categoryLabelActive]}>
                {tab.label}
              </Text>
            </PressableScale>
          );
        })}
      </View>

      <SheetHeader title="Files" caption="Search files and groups." />

      <SearchField
        value={query}
        onChangeText={setQuery}
        placeholder="Search files and groups"
        accessibilityLabel="Search files and groups"
      />

      {searching ? (
        <ScrollView
          style={styles.resultScroll}
          contentContainerStyle={styles.resultContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {sheetMatches.groups.length > 0 ? (
            <>
              <Text style={styles.sectionLabel}>Groups</Text>
              {sheetMatches.groups.map((group) => (
                <GroupRow
                  key={group.id}
                  group={group}
                  expanded={expandedGroupId === group.id}
                  onToggle={() =>
                    setExpandedGroupId((current) => (current === group.id ? null : group.id))
                  }
                  onOpenFile={openSearchFile}
                  onRemoveFile={(file) => removeGroupFile(group, file)}
                />
              ))}
            </>
          ) : null}

          {sheetMatches.files.length > 0 ? (
            <>
              <Text style={styles.sectionLabel}>Files</Text>
              {sheetMatches.files.map((file) => (
                <FileResultRow
                  key={file.uri}
                  file={file}
                  onPress={() => openSearchFile(file)}
                  onLongPress={() => openFileDetails(file)}
                />
              ))}
            </>
          ) : null}

          {sheetMatches.groups.length === 0 && sheetMatches.files.length === 0 ? (
            <View style={styles.searchEmpty}>
              <SymbolView
                name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                size={22}
                tintColor={tc.textSecondary}
              />
              <Text style={styles.searchEmptyText}>
                No groups or files match “{query.trim()}”.
              </Text>
            </View>
          ) : null}
        </ScrollView>
      ) : (
        <>
          <View
            style={styles.sortGrid}
            accessibilityRole="radiogroup"
            accessibilityLabel="Sort files">
            {SORT_OPTIONS.map((option) => {
              const selected = sort === option.id;
              return (
                <PressableScale
                  key={option.id}
                  onPress={() => {
                    setSort(option.id);
                    setMenuVisible(false);
                  }}
                  style={[styles.sortTile, selected && styles.sortTileSelected]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`Sort ${option.label}`}>
                  <View style={styles.sortTileIcon}>
                    <SymbolView name={option.icon} size={15} tintColor={tc.accent} />
                  </View>
                  <Text
                    numberOfLines={1}
                    style={[styles.sortTileLabel, selected && styles.sortTileLabelSelected]}>
                    {option.label}
                  </Text>
                </PressableScale>
              );
            })}
          </View>

          <PressableScale
            onPress={() => {
              setMenuVisible(false);
              router.push('/sample-files');
            }}
            style={styles.sampleRow}
            accessibilityRole="button"
            accessibilityLabel="Open sample files">
            <View style={styles.actionIcon}>
              <SymbolView name={{ ios: 'doc.text.magnifyingglass', android: 'manage_search', web: 'manage_search' }} size={16} tintColor={tc.accent} />
            </View>
            <View style={styles.rowText}>
              <Text style={styles.groupName}>Sample files</Text>
              <Text style={styles.groupMeta}>Try the built-in document samples</Text>
            </View>
            <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={16} tintColor={tc.textSecondary} />
          </PressableScale>

          {groups.length > 0 ? (
            <View style={styles.groupSection}>
              <Text style={styles.sectionLabel}>Groups</Text>
              <ScrollView
                style={styles.groupScroll}
                contentContainerStyle={styles.groupList}
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}>
                {groups.map((group) => (
                  <GroupRow
                    key={group.id}
                    group={group}
                    expanded={expandedGroupId === group.id}
                    onToggle={() =>
                      setExpandedGroupId((current) => (current === group.id ? null : group.id))
                    }
                    onOpenFile={openSearchFile}
                    onRemoveFile={(file) => removeGroupFile(group, file)}
                  />
                ))}
              </ScrollView>
            </View>
          ) : (
            <View style={styles.tipCard}>
              <SymbolView name={FOLDER_ICON} size={18} tintColor={tc.accent} />
              <Text style={styles.tipText}>
                Open a file&apos;s details to see its information and add it to a group.
              </Text>
            </View>
          )}
        </>
      )}
    </>
  );

  /**
   * The header search, YouTube-style: the header's search icon swaps the title
   * row for one field over every file the tab has listed plus every group
   * member, with the same group/file result rows the menu sheet shows.
   */
  const renderSearchResults = () => (
    <View style={styles.searchBody}>
      {headerSearching ? (
        <ScrollView
          style={styles.searchResults}
          contentContainerStyle={styles.searchResultsContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {searchMatches.groups.length > 0 ? (
            <>
              <Text style={styles.sectionLabel}>Groups</Text>
              {searchMatches.groups.map((group) => (
                <GroupRow
                  key={group.id}
                  group={group}
                  expanded={expandedGroupId === group.id}
                  onToggle={() =>
                    setExpandedGroupId((current) => (current === group.id ? null : group.id))
                  }
                  onOpenFile={openSearchFile}
                  onRemoveFile={(file) => removeGroupFile(group, file)}
                />
              ))}
            </>
          ) : null}

          {searchMatches.files.length > 0 ? (
            <>
              <Text style={styles.sectionLabel}>Files</Text>
              {searchMatches.files.map((file) => (
                <FileResultRow
                  key={file.uri}
                  file={file}
                  onPress={() => openSearchFile(file)}
                  onLongPress={() => openFileDetails(file)}
                />
              ))}
            </>
          ) : null}

          {searchMatches.groups.length === 0 && searchMatches.files.length === 0 ? (
            <View style={styles.searchEmpty}>
              <SymbolView name={SEARCH_ICON} size={22} tintColor={tc.textSecondary} />
              <Text style={styles.searchEmptyText}>
                No groups or files match “{searchQuery.trim()}”.
              </Text>
            </View>
          ) : null}
        </ScrollView>
      ) : (
        <View style={styles.searchIdle}>
          <SymbolView name={SEARCH_ICON} size={22} tintColor={tc.textSecondary} />
          <Text style={styles.searchIdleText}>
            Find any document from the Files list, or a file inside a group.
          </Text>
        </View>
      )}
    </View>
  );

  const renderFileDetails = (file: RecentFile) => {
    const visual = visualFor(fileKind(file.name, file.mimeType), tc);
    return (
      <>
        <SheetHeader title="File details" onBack={() => setMode('menu')} />

        <View style={styles.fileIdentity}>
          <View style={[styles.fileIdentityIcon, { backgroundColor: visual.background }]}>
            <SymbolView name={visual.icon} size={26} tintColor={visual.tint} />
          </View>
          <View style={styles.fileIdentityText}>
            <Text numberOfLines={2} style={styles.fileIdentityName}>
              {file.name}
            </Text>
            <Text style={styles.fileIdentityKind}>{fileKindLabel(file.name, file.mimeType)}</Text>
          </View>
        </View>

        <ScrollView
          style={styles.detailScroll}
          contentContainerStyle={styles.detailContent}
          showsVerticalScrollIndicator={false}>
          <View style={styles.infoCard}>
            <InfoRow label="Type" value={fileKindLabel(file.name, file.mimeType)} />
            <InfoRow label="Size" value={formatSize(file.size) || 'Unknown'} />
            <InfoRow label="Modified" value={formatFullDate(file.modifiedAt)} />
            <InfoRow label="Folder" value={file.folder || 'Unknown'} />
            <InfoRow label="Location" value="On this device" />
            <InfoRow label="MIME type" value={file.mimeType || 'Unknown'} />
            <InfoRow
              label="Groups"
              value={
                activeGroups.length > 0
                  ? activeGroups.map((group) => group.name).join(', ')
                  : 'Not in a group yet'
              }
            />
            <InfoRow label="Path" value={file.uri} selectable />
          </View>

          <View style={styles.actionGrid}>
            <ActionTile
              label="Add to group"
              icon={FOLDER_PLUS_ICON}
              onPress={() => setMode('groups')}
            />
            <ActionTile
              label="Create a group"
              icon={CREATE_ICON}
              onPress={() => {
                setGroupName('');
                setMode('create');
              }}
            />
            <ActionTile
              label="Select"
              icon={{ ios: 'checkmark.circle', android: 'check_circle_outline', web: 'check_circle_outline' }}
              onPress={() => selectFileForBulkAction(file)}
            />
            <ActionTile
              label="Delete from device"
              icon={DELETE_ICON}
              onPress={deleteActiveFile}
              danger
              wide
            />
          </View>
        </ScrollView>
      </>
    );
  };

  const renderGroupPicker = (file: RecentFile) => (
    <>
      <SheetHeader
        title="Add to group"
        caption={file.name}
        onBack={() => setMode('file')}
      />

      {groups.length === 0 ? (
        <View style={styles.emptyGroups}>
          <SymbolView name={FOLDER_ICON} size={24} tintColor={tc.textSecondary} />
          <Text style={styles.emptyGroupsText}>
            No groups yet. Create one and this file goes in first.
          </Text>
        </View>
      ) : (
        <ScrollView
          style={styles.pickerScroll}
          contentContainerStyle={styles.groupList}
          showsVerticalScrollIndicator={false}>
          {groups.map((group) => {
            const added = isFileInGroup(group.id, file.uri);
            const count = group.files.length;
            return (
              <PressableScale
                key={group.id}
                onPress={() => addActiveFileToGroup(group)}
                style={[styles.pickerRow, added && styles.pickerRowAdded]}
                accessibilityRole="button"
                accessibilityLabel={
                  added
                    ? `${group.name}, this file is already in the group`
                    : `Add to ${group.name}`
                }>
                <View style={styles.groupIcon}>
                  <SymbolView name={FOLDER_ICON} size={18} tintColor={tc.accent} />
                </View>
                <View style={styles.rowText}>
                  <Text numberOfLines={1} style={styles.groupName}>
                    {group.name}
                  </Text>
                  <Text style={[styles.groupMeta, added && styles.groupMetaAdded]}>
                    {count} {count === 1 ? 'file' : 'files'}
                    {added ? ' · Added' : ''}
                  </Text>
                </View>
                <SymbolView
                  name={
                    added
                      ? { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }
                      : CREATE_ICON
                  }
                  size={18}
                  tintColor={added ? tc.accent : tc.textSecondary}
                />
              </PressableScale>
            );
          })}
        </ScrollView>
      )}

      <PressableScale
        onPress={() => {
          setGroupName('');
          setMode('create');
        }}
        style={styles.createRowButton}
        accessibilityRole="button"
        accessibilityLabel="Create a new group">
        <SymbolView name={CREATE_ICON} size={18} tintColor={tc.accent} />
        <Text style={styles.createRowLabel}>Create a new group</Text>
      </PressableScale>
    </>
  );

  const renderCreateGroup = (file: RecentFile) => (
    <>
      <SheetHeader
        title="Create a group"
        caption={file.name}
        onBack={() => setMode('groups')}
      />
      <TextInput
        value={groupName}
        onChangeText={setGroupName}
        placeholder="Group name"
        placeholderTextColor={tc.textSecondary}
        maxLength={60}
        autoFocus
        style={styles.createInput}
        accessibilityLabel="New group name"
        returnKeyType="done"
        onSubmitEditing={createGroupForActiveFile}
      />
      <PressableScale
        onPress={createGroupForActiveFile}
        style={styles.primaryButton}
        accessibilityRole="button"
        accessibilityLabel="Create group and add this file">
        <Text style={styles.primaryButtonLabel}>Create and add file</Text>
      </PressableScale>
    </>
  );

  return (
    <>
      <TabScreen
        compactHeader={searchMode}
        header={
          searchMode ? (
            <SearchField
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search files and groups"
              accessibilityLabel="Search files and groups"
              autoFocus
              leading={
                <PressableScale
                  onPress={exitSearch}
                  hitSlop={spacing.sm}
                  style={styles.searchBack}
                  accessibilityRole="button"
                  accessibilityLabel="Close search">
                  <SymbolView
                    name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
                    size={20}
                    tintColor={tc.text}
                  />
                </PressableScale>
              }
            />
          ) : (
            <View style={styles.headerRow}>
              <View style={styles.headerLeft}>
                <PressableScale
                  onPress={openMenu}
                  hitSlop={10}
                  style={styles.menuButton}
                  accessibilityRole="button"
                  accessibilityLabel="Open files menu">
                  <SymbolView
                    name={{ ios: 'line.3.horizontal', android: 'menu', web: 'menu' }}
                    size={22}
                    tintColor={tc.text}
                  />
                </PressableScale>
                <View style={styles.titleBlock}>
                  <Text style={styles.title} accessibilityRole="header">
                    Files
                  </Text>
                  <Text style={styles.subtitle} numberOfLines={1}>
                    {activeCategory === 'files'
                      ? 'Documents, imports and groups'
                      : activeCategory === 'videos'
                        ? 'Videos on this device'
                        : 'Photos on this device'}
                  </Text>
                </View>
              </View>
              <PressableScale
                onPress={enterSearch}
                hitSlop={10}
                style={styles.menuButton}
                accessibilityRole="button"
                accessibilityLabel="Search files">
                <SymbolView name={SEARCH_ICON} size={22} tintColor={tc.text} />
              </PressableScale>
            </View>
          )
        }>
        {searchMode ? (
          renderSearchResults()
        ) : activeCategory === 'files' ? (
          <FilesTab
            sort={sort}
            selectedUris={selectedFiles.map((file) => file.uri)}
            onToggleSelected={toggleSelectedFile}
            onDeleteSelected={deleteSelectedFiles}
            onClearSelection={() => setSelectedFiles([])}
            onFileLongPress={openFileDetails}
            onFilesChange={setKnownFiles}
            reloadToken={reloadToken}
          />
        ) : (
          <MediaTab
            category={activeCategory}
            sort={sort}
            onFileLongPress={openFileDetails}
            onFilesChange={handleMediaFilesChange}
          />
        )}
      </TabScreen>

      <AnimatedSheet visible={menuVisible} onClose={closeSheet} maxHeight="82%">
        {mode === 'file' && activeFile
          ? renderFileDetails(activeFile)
          : mode === 'groups' && activeFile
            ? renderGroupPicker(activeFile)
            : mode === 'create' && activeFile
              ? renderCreateGroup(activeFile)
              : renderMenu()}
      </AnimatedSheet>
    </>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minWidth: 0,
  },
  categoryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    padding: spacing.xs,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    backgroundColor: c.surface1,
  },
  categoryPart: {
    flex: 1,
    minHeight: control.touch,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  categoryPartActive: {
    borderColor: c.accentBorder,
    backgroundColor: c.accentSoft,
  },
  categoryLabel: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  categoryLabelActive: {
    color: c.accent,
  },
  menuButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  title: {
    ...type.display,
    color: c.text,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  subtitle: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  sheetHead: {
    gap: 2,
  },
  sheetHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  sheetHeadText: {
    flex: 1,
    gap: 1,
  },
  sheetIconButton: {
    width: 36,
    height: 36,
    marginLeft: -spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  sheetTitle: {
    ...type.title,
    color: c.text,
  },
  sheetCaption: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  searchBody: {
    flex: 1,
  },
  searchResults: {
    flex: 1,
  },
  searchResultsContent: {
    gap: spacing.xs,
    // Clear the floating mini-player like the Files list does.
    paddingBottom: layout.miniPlayer + spacing.xxl,
  },
  searchIdle: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingBottom: layout.miniPlayer,
    paddingHorizontal: spacing.lg,
  },
  searchIdleText: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
  },
  searchBack: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  sectionLabel: {
    ...type.overline,
    color: c.textSecondary,
    textTransform: 'uppercase',
    paddingHorizontal: spacing.xs,
  },
  groupSection: {
    gap: spacing.xs,
  },
  groupScroll: {
    maxHeight: 220,
  },
  groupList: {
    gap: spacing.sm,
  },
  groupCard: {
    borderRadius: radius.md,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    overflow: 'hidden',
  },
  groupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 56,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  groupIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFaint,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  groupName: {
    ...type.bodyMedium,
    color: c.text,
  },
  groupMeta: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  groupMetaAdded: {
    color: c.accent,
  },
  groupFiles: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.hairlineSoft,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
  groupFileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingLeft: spacing.sm,
    paddingRight: spacing.xs,
    borderRadius: radius.sm,
  },
  groupFileOpen: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
  },
  groupFileDelete: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  groupFileName: {
    ...type.bodySm,
    color: c.text,
    flex: 1,
  },
  groupEmpty: {
    ...type.bodySm,
    color: c.textSecondary,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  resultScroll: {
    maxHeight: 340,
  },
  resultContent: {
    gap: spacing.xs,
    paddingBottom: spacing.xs,
  },
  fileResult: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 52,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  fileResultIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fileResultName: {
    ...type.bodyMedium,
    color: c.text,
  },
  fileResultMeta: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  searchEmpty: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
  },
  searchEmptyText: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
  },
  tipCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  tipText: {
    ...type.bodySm,
    color: c.textSecondary,
    flex: 1,
  },
  sortGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  sampleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  sortTile: {
    flexGrow: 1,
    flexBasis: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  sortTileSelected: {
    backgroundColor: c.accentFaint,
    borderColor: c.accentBorder,
  },
  sortTileIcon: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFaint,
  },
  sortTileLabel: {
    ...type.bodyMedium,
    color: c.text,
    flexShrink: 1,
  },
  sortTileLabelSelected: {
    color: c.accent,
  },
  fileIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  fileIdentityIcon: {
    width: 52,
    height: 52,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fileIdentityText: {
    flex: 1,
    gap: 2,
  },
  fileIdentityName: {
    ...type.heading,
    color: c.text,
  },
  fileIdentityKind: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  detailScroll: {
    flexGrow: 0,
    maxHeight: 420,
  },
  detailContent: {
    gap: spacing.md,
    paddingBottom: spacing.xs,
  },
  infoCard: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  infoLabel: {
    ...type.bodySm,
    color: c.textSecondary,
    width: 78,
  },
  infoValue: {
    ...type.bodySm,
    color: c.text,
    flex: 1,
    textAlign: 'right',
  },
  actionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  actionTile: {
    flexGrow: 1,
    flexBasis: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 56,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  actionIcon: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFaint,
  },
  actionLabel: {
    ...type.bodyMedium,
    color: c.text,
    flex: 1,
  },
  actionTileDanger: {
    borderColor: c.danger,
  },
  actionTileWide: {
    flexBasis: '100%',
  },
  actionIconDanger: {
    // Hex-alpha suffix (#RRGGBBAA): a soft red disc behind the icon, without
    // dimming the icon itself the way View opacity would.
    backgroundColor: `${c.danger}2E`,
  },
  actionLabelDanger: {
    color: c.danger,
  },
  pickerScroll: {
    maxHeight: 280,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 56,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  pickerRowAdded: {
    backgroundColor: c.accentFaint,
    borderColor: c.accentBorder,
  },
  emptyGroups: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
  },
  emptyGroupsText: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
  },
  createRowButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    minHeight: control.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentBorder,
  },
  createRowLabel: {
    ...type.bodyMedium,
    color: c.accent,
  },
  createInput: {
    height: 48,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    color: c.text,
    ...type.body,
  },
  primaryButton: {
    minHeight: control.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonLabel: {
    ...type.button,
    color: c.onAccent,
  },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="files" />;
}
