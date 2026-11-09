import { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SymbolView } from 'expo-symbols';

import type { Track } from '@/api/types';
import { AnimatedSheet } from '@/components/animated-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { useToast } from '@/components/toast';
import { Chip } from '@/components/ui/chip';
import { fonts, radius, spacing, type } from '@/constants/tokens';
import { useSavedPlaylists } from '@/state/playlists';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

type Props = {
  track: Track | null;
  visible: boolean;
  onClose: () => void;
};

type SortMode = 'recent' | 'name' | 'songs';

/** Pick a custom playlist for a track, or create one on the spot. */
export function PlaylistPickerSheet({ track, visible, onClose }: Props) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const { playlists, createPlaylist, addTrackToPlaylist, isTrackInPlaylist } = useSavedPlaylists();
  const toast = useToast();
  const [name, setName] = useState('');
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SortMode>('recent');
  const custom = playlists.filter((p) => p.kind === 'custom');
  const ordered = [...custom].sort((a, b) => {
    if (sortBy === 'name') return a.title.localeCompare(b.title);
    if (sortBy === 'songs') return b.count - a.count || a.title.localeCompare(b.title);
    return 0;
  });

  const close = () => {
    setDuplicateId(null);
    onClose();
  };

  const changeSort = (next: SortMode) => {
    setSortBy(next);
    setDuplicateId(null);
  };

  const pick = (id: string, title: string) => {
    if (!track) return;
    if (isTrackInPlaylist(id, track.id)) {
      setDuplicateId(id);
      return;
    }
    if (addTrackToPlaylist(id, track)) {
      toast(`Added to ${title}`);
    } else {
      toast('Could not add track');
    }
    setName('');
    close();
  };

  const create = () => {
    if (!track) return;
    const playlist = createPlaylist(name.trim() || `My Playlist ${custom.length + 1}`);
    addTrackToPlaylist(playlist.id, track);
    toast(`Created ${playlist.title}`);
    setName('');
    close();
  };

  return (
    <AnimatedSheet visible={visible} onClose={close} maxHeight="70%">
      <View style={styles.head}>
        <SymbolView
          name={{ ios: 'plus.circle.fill', android: 'add_circle', web: 'add_circle' }}
          size={20}
          tintColor={tc.accent}
        />
        <Text numberOfLines={1} style={styles.title}>
          Add to playlist
        </Text>
      </View>
      {track && (
        <Text numberOfLines={1} style={styles.subtitle}>
          {track.title} — {track.artist}
        </Text>
      )}
      {custom.length > 1 && (
        <View style={styles.sortRow}>
          <Text style={styles.sortLabel}>SORT</Text>
          <Chip
            label="Recent"
            selected={sortBy === 'recent'}
            onPress={() => changeSort('recent')}
          />
          <Chip label="Name" selected={sortBy === 'name'} onPress={() => changeSort('name')} />
          <Chip label="Songs" selected={sortBy === 'songs'} onPress={() => changeSort('songs')} />
        </View>
      )}
      <ScrollView
        style={[styles.list, custom.length > 1 && styles.listWithSort]}
        showsVerticalScrollIndicator={false}>
        {custom.length === 0 && (
          <Text style={styles.body}>No custom playlists yet — create one below.</Text>
        )}
        {ordered.map((p) => {
          const saved = track ? isTrackInPlaylist(p.id, track.id) : false;
          return (
            <View key={p.id}>
              <PressableScale
                onPress={() => pick(p.id, p.title)}
                hitSlop={10}
                style={[styles.row, saved && styles.rowAdded]}
                accessibilityRole="button"
                accessibilityLabel={
                  saved
                    ? `${p.title}, this track is already in this playlist`
                    : `Add to ${p.title}`
                }
                accessibilityHint={saved ? 'Shows a duplicate warning' : undefined}>
                <SymbolView
                  name={{ ios: 'music.note.list', android: 'queue_music', web: 'queue_music' }}
                  size={18}
                  tintColor={saved ? tc.accent : tc.textSecondary}
                />
                <View style={styles.rowText}>
                  <Text numberOfLines={1} style={styles.rowTitle}>
                    {p.title}
                  </Text>
                  <Text style={[styles.rowSub, saved && styles.rowSubAdded]}>
                    {p.count} {p.count === 1 ? 'song' : 'songs'}
                    {saved ? ' · Added' : ''}
                  </Text>
                </View>
                {saved && (
                  <SymbolView
                    name={{
                      ios: 'checkmark.circle.fill',
                      android: 'check_circle',
                      web: 'check_circle',
                    }}
                    size={18}
                    tintColor={tc.accent}
                  />
                )}
              </PressableScale>
              {saved && duplicateId === p.id && (
                <View
                  style={styles.duplicate}
                  accessibilityRole="alert"
                  accessibilityLiveRegion="polite">
                  <SymbolView
                    name={{
                      ios: 'exclamationmark.circle.fill',
                      android: 'error',
                      web: 'error',
                    }}
                    size={16}
                    tintColor={tc.warning}
                  />
                  <Text numberOfLines={2} style={styles.duplicateText}>
                    “{p.title}” already has this track.
                  </Text>
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>
      <View style={styles.createRow}>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="New playlist name"
          placeholderTextColor={tc.textSecondary}
          maxLength={60}
          style={styles.input}
          accessibilityLabel="New playlist name"
        />
        <PressableScale
          onPress={create}
          hitSlop={10}
          style={styles.createButton}
          accessibilityRole="button"
          accessibilityLabel="Create playlist and add track">
          <Text style={styles.createLabel}>Create</Text>
        </PressableScale>
      </View>
    </AnimatedSheet>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: {
    ...type.heading,
    color: c.text,
    flex: 1,
  },
  subtitle: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  duplicate: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginVertical: spacing.xs,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    backgroundColor: c.warningSoft,
    borderWidth: 1,
    borderColor: c.warningBorder,
  },
  duplicateText: {
    ...type.bodySm,
    color: c.warning,
    flex: 1,
  },
  sortRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  sortLabel: {
    ...type.label,
    color: c.textSecondary,
  },
  list: {
    maxHeight: 260,
  },
  /** Keeps the sheet's total height stable when the sort row is visible. */
  listWithSort: {
    maxHeight: 216,
  },
  body: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
    paddingVertical: spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
  },
  rowAdded: {
    backgroundColor: c.accentFaint,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: c.text,
  },
  rowSub: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  rowSubAdded: {
    color: c.accent,
  },
  createRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  input: {
    flex: 1,
    height: 46,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    color: c.text,
    ...type.body,
  },
  createButton: {
    height: 46,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createLabel: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: c.accentInk,
  },
});
