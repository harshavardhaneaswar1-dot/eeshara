import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SymbolView } from 'expo-symbols';

import type { Track } from '@/api/types';
import { PressableScale } from '@/components/pressable-scale';
import { useToast } from '@/components/toast';
import { colors, fonts, radius, spacing, type } from '@/constants/tokens';
import { useSavedPlaylists } from '@/state/playlists';

type Props = {
  track: Track | null;
  visible: boolean;
  onClose: () => void;
};

/** Pick a custom playlist for a track, or create one on the spot. */
export function PlaylistPickerSheet({ track, visible, onClose }: Props) {
  const { playlists, createPlaylist, addTrackToPlaylist, isTrackInPlaylist } = useSavedPlaylists();
  const toast = useToast();
  const [name, setName] = useState('');
  const custom = playlists.filter((p) => p.kind === 'custom');

  const pick = (id: string, title: string) => {
    if (!track) return;
    if (isTrackInPlaylist(id, track.id)) {
      toast('Already in that playlist');
    } else if (addTrackToPlaylist(id, track)) {
      toast(`Added to ${title}`);
    } else {
      toast('Could not add track');
    }
    setName('');
    onClose();
  };

  const create = () => {
    if (!track) return;
    const playlist = createPlaylist(name.trim() || `My Playlist ${custom.length + 1}`);
    addTrackToPlaylist(playlist.id, track);
    toast(`Created ${playlist.title}`);
    setName('');
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Dismiss playlist picker">
        <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()} accessibilityRole="menu">
          <View style={styles.head}>
            <SymbolView
              name={{ ios: 'plus.circle.fill', android: 'add_circle', web: 'add_circle' }}
              size={20}
              tintColor={colors.accent}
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
          <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
            {custom.length === 0 && (
              <Text style={styles.body}>No custom playlists yet — create one below.</Text>
            )}
            {custom.map((p) => {
              const saved = track ? isTrackInPlaylist(p.id, track.id) : false;
              return (
                <PressableScale
                  key={p.id}
                  onPress={() => pick(p.id, p.title)}
                  hitSlop={10}
                  style={styles.row}
                  accessibilityRole="button"
                  accessibilityLabel={`Add to ${p.title}${saved ? ', already added' : ''}`}>
                  <SymbolView
                    name={{ ios: 'music.note.list', android: 'queue_music', web: 'queue_music' }}
                    size={18}
                    tintColor={saved ? colors.accent : colors.textSecondary}
                  />
                  <View style={styles.rowText}>
                    <Text numberOfLines={1} style={styles.rowTitle}>
                      {p.title}
                    </Text>
                    <Text style={styles.rowSub}>
                      {p.count} songs{saved ? ' · added' : ''}
                    </Text>
                  </View>
                </PressableScale>
              );
            })}
          </ScrollView>
          <View style={styles.createRow}>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="New playlist name"
              placeholderTextColor={colors.textSecondary}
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
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.scrim,
    justifyContent: 'flex-end',
    padding: spacing.lg,
    paddingBottom: spacing.xl,
  },
  sheet: {
    maxHeight: '70%',
    borderRadius: radius.md,
    backgroundColor: colors.glassStrong,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    padding: spacing.lg,
    gap: spacing.md,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: {
    ...type.heading,
    color: colors.text,
    flex: 1,
  },
  subtitle: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  list: {
    maxHeight: 260,
  },
  body: {
    ...type.bodySm,
    color: colors.textSecondary,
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
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: colors.text,
  },
  rowSub: {
    ...type.bodySm,
    color: colors.textSecondary,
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
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    color: colors.text,
    fontSize: 14,
    fontFamily: fonts.body,
  },
  createButton: {
    height: 46,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createLabel: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: colors.accentInk,
  },
});
