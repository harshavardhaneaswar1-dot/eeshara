import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

import type { RecentFile } from '@/state/recent-files';
import { registerReset } from '@/state/reset';

const KEY = '@music/file-groups';
const MAX_GROUPS = 80;
const MAX_FILES_IN_GROUP = 500;

export type FileGroup = {
  id: string;
  name: string;
  files: RecentFile[];
  createdAt: number;
};

type FileGroupsContextValue = {
  groups: FileGroup[];
  /** Creates a group with its first file — an empty group is not a state. */
  createGroup: (name: string, file: RecentFile) => FileGroup;
  addFileToGroup: (id: string, file: RecentFile) => boolean;
  removeFileFromGroup: (id: string, uri: string) => void;
  isFileInGroup: (id: string, uri: string) => boolean;
};

const FileGroupsContext = createContext<FileGroupsContextValue | null>(null);

/**
 * File groups are the Files tab's version of a playlist: a named bucket of
 * documents the user can search alongside individual file names. Stored next
 * to the playlists so a reset clears both.
 */
export function FileGroupsProvider({ children }: { children: ReactNode }) {
  const [groups, setGroups] = useState<FileGroup[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadGroups().then((items) => {
      if (cancelled) return;
      setGroups(items);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist only after hydration so the first paint never clobbers storage.
  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(KEY, JSON.stringify(groups)).catch(() => {
      // group persistence is best-effort
    });
  }, [groups, loaded]);

  useEffect(
    () =>
      registerReset(() => {
        setGroups([]);
      }),
    [],
  );

  const createGroup = useCallback(
    (name: string, file: RecentFile): FileGroup => {
      const group: FileGroup = {
        id: `file-group:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: (name.trim() || 'New group').slice(0, 60),
        files: [file],
        createdAt: Date.now(),
      };
      setGroups((prev) => [group, ...prev].slice(0, MAX_GROUPS));
      return group;
    },
    [],
  );

  const addFileToGroup = useCallback(
    (id: string, file: RecentFile): boolean => {
      const target = groups.find((group) => group.id === id);
      if (!target || target.files.some((item) => item.uri === file.uri)) return false;
      setGroups((prev) =>
        prev.map((group) => {
          if (group.id !== id) return group;
          if (group.files.some((item) => item.uri === file.uri)) return group;
          return {
            ...group,
            files: [file, ...group.files].slice(0, MAX_FILES_IN_GROUP),
          };
        }),
      );
      return true;
    },
    [groups],
  );

  const removeFileFromGroup = useCallback((id: string, uri: string) => {
    setGroups((prev) =>
      prev
        .map((group) =>
          group.id === id
            ? { ...group, files: group.files.filter((item) => item.uri !== uri) }
            : group,
        )
        // A group that loses its last file deletes itself — an empty bucket
        // holds nothing and only clutters the groups list.
        .filter((group) => group.files.length > 0),
    );
  }, []);

  const isFileInGroup = useCallback(
    (id: string, uri: string) =>
      groups.some((group) => group.id === id && group.files.some((item) => item.uri === uri)),
    [groups],
  );

  return (
    <FileGroupsContext.Provider
      value={{ groups, createGroup, addFileToGroup, removeFileFromGroup, isFileInGroup }}>
      {children}
    </FileGroupsContext.Provider>
  );
}

export function useFileGroups(): FileGroupsContextValue {
  const context = useContext(FileGroupsContext);
  if (!context) {
    throw new Error('useFileGroups must be used within FileGroupsProvider');
  }
  return context;
}

async function loadGroups(): Promise<FileGroup[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (
      parsed
        .filter(isFileGroup)
        // Groups that were persisted empty (older data) self-heal away.
        .filter((group) => group.files.length > 0)
        .slice(0, MAX_GROUPS)
    );
  } catch {
    return [];
  }
}

function isFileGroup(value: unknown): value is FileGroup {
  if (!value || typeof value !== 'object') return false;
  const group = value as Record<string, unknown>;
  if (
    typeof group.id !== 'string' ||
    typeof group.name !== 'string' ||
    typeof group.createdAt !== 'number' ||
    !Array.isArray(group.files)
  ) {
    return false;
  }
  return group.files.every(isRecentFile);
}

function isRecentFile(value: unknown): value is RecentFile {
  if (!value || typeof value !== 'object') return false;
  const file = value as Record<string, unknown>;
  return (
    typeof file.uri === 'string' &&
    typeof file.name === 'string' &&
    (file.mimeType === null || typeof file.mimeType === 'string') &&
    typeof file.size === 'number' &&
    typeof file.modifiedAt === 'number' &&
    typeof file.folder === 'string'
  );
}
