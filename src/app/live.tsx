import { RouteErrorFallback } from '@/components/route-error-fallback';
/**
 * Gemini Live talk screen.
 *
 * Full-duplex voice: mic PCM streams to the Live API, the model answers by
 * voice, and it can drive the app's own player mid-conversation through the
 * same voice-scoped tools the text assistant uses. Voice needs the SDK 58
 * dev build (native mic streaming + Web Audio playback); in Expo Go the
 * session fails fast with the reason in the status line.
 */
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { VOICE_SYSTEM_PROMPT } from '@/api/gemini-live';
import { getMovieSongs } from '@/api/movie-songs';
import { searchYouTube } from '@/api/youtube';
import { resolveMusicLink } from '@/api/music-link';
import type { Track } from '@/api/types';
import { AnimatedSheet } from '@/components/animated-sheet';
import { EmptyBlock } from '@/components/home/empty-block';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { useToast } from '@/components/toast';
import { control, fonts, radius, spacing, type } from '@/constants/tokens';
import { fetchPlaylistTracks } from '@/hooks/use-playlist-tracks';
import { runSearch } from '@/hooks/use-track-search';
import { useLiveSession, type LiveToolHandlers } from '@/hooks/use-live-session';
import { getKeyRing, saveActiveSlot } from '@/state/api-keys';
import { useDownloadsActions, useDownloadsShelf } from '@/state/downloads';
import { useFavorites } from '@/state/favorites';
import {
  DEFAULT_LIVE_VOICE_ID,
  LIVE_VOICE_GROUPS,
  liveVoiceOption,
  loadLiveVoice,
  saveLiveVoice,
  type LiveVoiceOption,
} from '@/state/live-voice';
import { loadPersona, onPersonaChange, type Persona } from '@/state/persona';
import { usePlayStats } from '@/state/play-stats';
import { usePlayerActions } from '@/state/player';
import { useSavedPlaylists } from '@/state/playlists';
import { confirm } from '@/utils/confirm';
import { normalizeText } from '@/utils/track-text';
import { useThemedColors, useThemedStyles, type ThemeColors } from '@/theme';
import { haptics } from '@/utils/haptics';

/** Live Talk reuses the same app stores and real player actions as text chat. */
function useVoiceTools(): LiveToolHandlers {
  const player = usePlayerActions();
  const toast = useToast();
  const favorites = useFavorites();
  const downloads = useDownloadsShelf();
  const downloadActions = useDownloadsActions();
  const stats = usePlayStats();
  const playlists = useSavedPlaylists();

  const resolveTrack = useCallback(async (url: string): Promise<Track> => {
    const resolved = await resolveMusicLink(url);
    if (resolved.kind !== 'track') throw new Error('Please provide one song link, not an album or playlist.');
    return resolved.track;
  }, []);

  const findPlaylist = useCallback((query: string) => {
    const all = playlists.getPlaylists();
    const raw = query.trim();
    const exactId = all.find((item) => item.id === raw);
    if (exactId) return exactId;
    const needle = normalizeText(raw);
    const exact = all.find((item) => normalizeText(item.title) === needle);
    if (exact) return exact;
    const matches = all.filter((item) => normalizeText(item.title).includes(needle));
    if (matches.length > 1) throw new Error(`Several playlists match: ${matches.slice(0,5).map(x=>x.title).join(', ')}. Please specify one.`);
    return matches[0] ?? null;
  }, [playlists]);

  const libraryTracks = useCallback((source: string): Track[] => {
    if (source === 'favorites') return favorites.favorites;
    if (source === 'downloads') return downloads.downloadedTracks;
    if (source === 'history') return stats.recentTracks;
    if (source === 'top') return stats.topTracks;
    return [];
  }, [favorites, downloads, stats]);

  return useMemo(() => ({
    searchYouTube: async (query, limit) => {
      const tracks = await searchYouTube(query, limit);
      return tracks.flatMap(track => track.source === 'youtube' ? [{ title:track.title, artist:track.artist, source:'youtube', duration:track.duration, url:`https://www.youtube.com/watch?v=${track.videoId}` }] : []);
    },
    movieSongs: async (movie, limit) => ({ ...(await getMovieSongs(movie, limit)) }),
    searchMusic: async (query, limit) => {
      const outcome = await runSearch(query, 'combine');
      return outcome.tracks.map((track) => ({
        title: track.title, artist: track.artist, source: track.source,
        duration: track.duration,
        url: track.permaUrl || (track.source === 'youtube' && track.videoId ? `https://www.youtube.com/watch?v=${track.videoId}` : ''),
      })).filter(item => item.url).slice(0, Math.min(8, Math.max(1, limit)));
    },
    playMusic: async (url) => {
      const resolved = await resolveMusicLink(url);
      if (resolved.kind === 'track') {
        const { track } = resolved;
        player.playTrack(track, { forceYouTubeRelated: true });
        toast('Playing now');
        return { kind: 'track', title: track.title, artist: track.artist, source: track.source };
      }
      if (!resolved.playlist.tracks.length) throw new Error('That playlist has no playable songs.');
      player.playFromList(resolved.playlist.tracks, 0);
      toast('Playlist loaded');
      return { kind: 'playlist', title: resolved.playlist.title, count: resolved.playlist.tracks.length };
    },
    playPlaylist: async (query) => {
      const target = findPlaylist(query);
      if (!target) throw new Error(`No saved playlist matches “${query}”.`);
      const tracks = await fetchPlaylistTracks(target);
      if (!tracks.length) throw new Error(`“${target.title}” has no playable songs.`);
      player.playFromList(tracks, 0);
      toast('Playlist loaded');
      return { title: target.title, count: tracks.length, firstTitle: tracks[0]?.title ?? '' };
    },
    queueMusic: async (url, position) => {
      const resolved = await resolveMusicLink(url);
      const snapshot = player.getState();
      const idle = !snapshot.current && snapshot.queue.length === 0;
      const tracks = resolved.kind === 'track' ? [resolved.track] : resolved.playlist.tracks;
      if (!tracks.length) throw new Error('That link has no playable songs.');
      if (idle) {
        player.playFromList(tracks, 0);
        return { ok: true, started: true, added: tracks.length, title: tracks[0]?.title };
      }
      const added = player.queueTracks(tracks, position === 'next' ? 'next' : 'end');
      if (!added) throw new Error('Those songs are already in the queue.');
      return { ok: true, started: false, added, skipped: tracks.length - added };
    },
    controlPlayback: async (action, seconds, level, title) => {
      const snapshot = player.getState();
      const result = (ok: boolean, detail: string) => ({ action, ok, detail });
      switch (action) {
        case 'pause':
          if (!snapshot.current) return result(false, 'Nothing is loaded.');
          if (!snapshot.isPlaying) return result(true, 'Already paused.');
          player.pause(); return result(true, 'Playback paused.');
        case 'resume':
          if (!snapshot.current) return result(false, 'Nothing is loaded.');
          if (snapshot.isPlaying) return result(true, 'Already playing.');
          player.resume(); return result(true, `Resumed “${snapshot.current.title}”.`);
        case 'next':
          if (!snapshot.current) return result(false, 'Nothing is loaded.');
          player.next(); return result(true, 'Skipped to next track.');
        case 'previous':
          if (!snapshot.current) return result(false, 'Nothing is loaded.');
          player.previous(); return result(true, 'Went to previous track.');
        case 'seek': {
          if (!snapshot.current) return result(false, 'Nothing is loaded.');
          const target = Math.min(Math.max(0, seconds ?? 0), snapshot.duration || Number.MAX_SAFE_INTEGER);
          player.seek(target); return result(true, `Seeked to ${Math.round(target)} seconds.`);
        }
        case 'volume': {
          const bounded = Math.min(1, Math.max(0, level ?? 0));
          player.setVolume(bounded); return result(true, `Volume set to ${Math.round(bounded*100)}%.`);
        }
        case 'remove': {
          const needle = normalizeText(title ?? '');
          if (!needle) return result(false, 'A song title is required to remove an upcoming track.');
          const target = snapshot.queue.slice(snapshot.currentIndex + 1).find(t => normalizeText(t.title) === needle)
            ?? snapshot.queue.slice(snapshot.currentIndex + 1).find(t => normalizeText(t.title).includes(needle));
          if (!needle || !target) return result(false, 'No matching upcoming song was found.');
          player.removeFromQueue(target); return result(true, `Removed “${target.title}” from queue.`);
        }
        case 'clear_queue': {
          const count = snapshot.queue.length - snapshot.currentIndex - 1;
          if (count <= 0) return result(true, 'Upcoming queue is already empty.');
          const ok = await confirm({ title: 'Clear the queue?', message: `${count} upcoming songs will be removed.`, confirmLabel: 'Clear', destructive: true });
          if (!ok) return { action, ok: false, cancelled: true, detail: 'User cancelled.' };
          player.clearQueue(); return result(true, 'Cleared upcoming queue.');
        }
        default: return result(false, `Unknown action: ${action}`);
      }
    },
    getMusicState: async (offset = 0, limit = 120) => {
      const snapshot = player.getState();
      const safeOffset = Math.max(0, Math.floor(offset));
      const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)));
      return {
        current: snapshot.current ? { title: snapshot.current.title, artist: snapshot.current.artist, source: snapshot.current.source } : null,
        isPlaying: snapshot.isPlaying, phase: snapshot.phase,
        positionSeconds: Math.round(snapshot.position), durationSeconds: Math.round(snapshot.duration),
        queue: snapshot.queue.slice(safeOffset, safeOffset + safeLimit).map(t => ({ title: t.title, artist: t.artist, source: t.source })),
        queueTotal: snapshot.queue.length, queueOffset: safeOffset, currentIndex: snapshot.currentIndex,
        shuffle: snapshot.shuffle, repeat: snapshot.repeat,
      };
    },
    getLibrary: async (section = 'overview', limit = 15) => {
      const all = playlists.getPlaylists();
      const cap = Math.min(50, Math.max(1, limit));
      const mapTrack = (track: Track) => ({ title: track.title, artist: track.artist, source: track.source, url: track.permaUrl ?? (track.source === 'youtube' && track.videoId ? `https://www.youtube.com/watch?v=${track.videoId}` : '') });
      if (section === 'playlists') return { playlists: all.slice(0, cap).map(p => ({ id:p.id,title:p.title,kind:p.kind,count:p.count })) };
      if (section === 'favorites') return { favorites: favorites.favorites.slice(0,cap).map(mapTrack), total:favorites.favorites.length };
      if (section === 'downloads') return { downloads: downloads.downloadedTracks.slice(0,cap).map(mapTrack), total:downloads.downloadedTracks.length };
      if (section === 'history') return { history: stats.recentTracks.slice(0,cap).map(mapTrack), total:stats.recentTracks.length };
      if (section === 'top') return { top: stats.topTracks.slice(0,cap).map((t)=>({...mapTrack(t),plays:stats.counts[t.id] ?? 0})), total:stats.topTracks.length };
      const week = stats.playsSince(Date.now() - 6 * 24 * 60 * 60 * 1000);
      if (section === 'stats') return { totalPlays:stats.totalPlays, distinctTracks:stats.distinctTracks, weekPlays:week.total, days:week.days };
      return { playlistCount:all.length, favoriteCount:favorites.favorites.length, downloadCount:downloads.downloadedTracks.length, historyCount:stats.recentTracks.length, totalPlays:stats.totalPlays, distinctTracks:stats.distinctTracks };
    },
    updateLibrary: async (action, url) => {
      const track = url ? await resolveTrack(url) : player.getState().current;
      if (!track) throw new Error('No current song or song link was provided.');
      if (action === 'favorite' || action === 'unfavorite') {
        const isSaved = favorites.favorites.some(t => t.id === track.id);
        if ((action === 'favorite' && isSaved) || (action === 'unfavorite' && !isSaved)) return { ok:true, detail: action === 'favorite' ? 'Already in favorites.' : 'Not in favorites.' };
        favorites.toggleFavorite(track);
        return { ok:true, detail: action === 'favorite' ? `Added “${track.title}” to favorites.` : `Removed “${track.title}” from favorites.` };
      }
      if (action === 'download') {
        if (downloads.downloadedTracks.some(t=>t.id===track.id)) return { ok:true, detail:'Already downloaded.' };
        downloadActions.toggleDownload(track); return { ok:true, detail:`Started downloading “${track.title}”.` };
      }
      if (action === 'remove_download') {
        if (!downloads.downloadedTracks.some(t=>t.id===track.id)) return { ok:false, detail:'That song is not downloaded.' };
        const ok = await confirm({ title:'Remove download?', message:`“${track.title}” will no longer be available offline.`, confirmLabel:'Remove', destructive:true });
        if (!ok) return { ok:false, cancelled:true, detail:'Cancelled by user.' };
        downloadActions.toggleDownload(track); return { ok:true, detail:`Removed “${track.title}” from downloads.` };
      }
      throw new Error(`Unknown library action: ${action}`);
    },
    managePlaylist: async (action, query, title, urls, source) => {
      if (action === 'create') {
        const name = title?.trim();
        if (!name) throw new Error('A playlist name is required.');
        const tracks: Track[] = source ? libraryTracks(source) : [];
        for (const url of urls ?? []) { try { const r = await resolveMusicLink(url); if (r.kind==='track') tracks.push(r.track); else tracks.push(...r.playlist.tracks); } catch {} }
        const created = playlists.createPlaylist(name, tracks);
        return { ok:true, title:created.title, count:created.count };
      }
      const target = findPlaylist(query ?? '');
      if (!target) throw new Error(`No saved playlist matches “${query ?? ''}”.`);
      if (action === 'rename') {
        if (!title?.trim()) throw new Error('A new playlist name is required.');
        playlists.renamePlaylist(target.id, title.trim());
        return { ok:true, detail:`Renamed “${target.title}” to “${title.trim()}”.` };
      }
      if (action === 'delete') {
        const ok = await confirm({ title:'Delete playlist?', message:`“${target.title}” will be removed.`, confirmLabel:'Delete', destructive:true });
        if (!ok) return { ok:false, cancelled:true, detail:'Cancelled by user.' };
        playlists.removePlaylist(target.id); return { ok:true, detail:`Deleted “${target.title}”.` };
      }
      if (action === 'add_tracks') {
        if (target.kind !== 'custom') throw new Error('Only custom playlists can be edited.');
        const tracks: Track[] = source ? libraryTracks(source) : [];
        for (const url of urls ?? []) { try { const r = await resolveMusicLink(url); if (r.kind==='track') tracks.push(r.track); else tracks.push(...r.playlist.tracks); } catch {} }
        if (!tracks.length) throw new Error('No songs were supplied.');
        const added = playlists.addTracksToPlaylist(target.id, tracks);
        return { ok:true, added, title:target.title };
      }
      if (action === 'remove_track') {
        if (target.kind !== 'custom') throw new Error('Only custom playlists can be edited.');
        const url = urls?.[0]; if (!url) throw new Error('A song URL is required.');
        const track = await resolveTrack(url);
        const stored = (target.tracks ?? []).find(t => t.id === track.id);
        if (!stored) throw new Error(`“${track.title}” is not in “${target.title}”.`);
        playlists.removeTrackFromPlaylist(target.id, stored.id);
        return { ok:true, detail:`Removed “${stored.title}”.` };
      }
      throw new Error(`Unknown playlist action: ${action}`);
    },
    mergePlaylists: async (queries, title) => {
      const targets = (queries ?? []).map(findPlaylist).filter((x): x is NonNullable<typeof x> => Boolean(x));
      const unique = targets.filter((item,index)=>targets.findIndex(x=>x.id===item.id)===index);
      if (unique.length < 2) throw new Error('Choose at least two different saved playlists.');
      const groups = await Promise.all(unique.map(fetchPlaylistTracks));
      const seen = new Set<string>(); const tracks: Track[] = [];
      for (const group of groups) for (const track of group) if (!seen.has(track.id)) { seen.add(track.id); tracks.push(track); }
      const name = title?.trim() || unique.map(x=>x.title).join(' + ');
      const merged = playlists.createPlaylist(name, tracks);
      return { ok:true, title:merged.title, count:merged.count, sources:unique.map(x=>x.title) };
    },
    setSleepTimer: async (action, minutes) => {
      if (action === 'set') {
        const value = Math.round(minutes ?? 0);
        if (!Number.isFinite(value) || value < 1 || value > 480) throw new Error('Choose a timer from 1 to 480 minutes.');
        player.setSleepTimer(value); return { ok:true, detail:`Sleep timer set for ${value} minutes.` };
      }
      if (action === 'end_of_track') { player.setSleepEndOfTrack(); return { ok:true, detail:'Playback will stop at the end of this song.' }; }
      player.clearSleepTimer(); return { ok:true, detail:'Sleep timer cleared.' };
    },
  }), [player, toast, favorites, downloads, downloadActions, stats, playlists, resolveTrack, findPlaylist, libraryTracks]);
}

/** Slow opacity pulse for the orb while the session is live. */
function useOrbPulse(active: boolean) {
  const value = useSharedValue(1);
  useEffect(() => {
    if (active) {
      value.value = withRepeat(withTiming(0.55, { duration: 900 }), -1, true);
    } else {
      value.value = withTiming(1, { duration: 200 });
    }
  }, [active, value]);
  return useAnimatedStyle(() => ({ opacity: value.value }));
}

/** Voice prompt with the saved persona's name and personality folded in. */
function buildVoiceInstruction(persona: Persona): string {
  const name = persona.name.trim().slice(0, 50);
  const description = persona.description.trim().slice(0, 2000);
  const base = name ? VOICE_SYSTEM_PROMPT.replace('eeshara', name) : VOICE_SYSTEM_PROMPT;
  if (!description) return base;
  return name
    ? `${base}\n\n${description}`
    : `${base}\n\nPersonality and tone:\n${description}`;
}

export default function LiveScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const { height: windowHeight } = useWindowDimensions();
  const tools = useVoiceTools();
  const [voiceId, setVoiceId] = useState(DEFAULT_LIVE_VOICE_ID);
  const [voiceSheetOpen, setVoiceSheetOpen] = useState(false);
  const [persona, setPersona] = useState<Persona>({ name: '', description: '' });

  useEffect(() => {
    let active = true;
    void loadLiveVoice().then((saved) => {
      if (active) setVoiceId(saved);
    });
    return () => {
      active = false;
    };
  }, []);

  // Persona edits made on another screen reach the next dial (and, mid-call,
  // the hook's contextUpdate effect).
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void loadPersona().then((next) => {
        if (active) setPersona(next);
      });
    };
    refresh();
    const unsubscribe = onPersonaChange(refresh);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const voice = liveVoiceOption(voiceId);
  const systemInstruction = useMemo(() => buildVoiceInstruction(persona), [persona]);
  const live = useLiveSession({
    tools,
    voice: voice.voiceName,
    voiceLanguage: voice.languageCode,
    systemInstruction,
  });
  const [typed, setTyped] = useState('');
  const transcriptRef = useRef<ScrollViewInstance>(null);

  const orbStyle = useOrbPulse(live.status === 'live');
  const isLive = live.status === 'live';
  const connecting = live.status === 'connecting';
  const voiceLocked = isLive || connecting;

  const handleChooseVoice = useCallback((option: LiveVoiceOption) => {
    setVoiceId(option.id);
    setVoiceSheetOpen(false);
    void saveLiveVoice(option.id);
  }, []);

  // Keep the newest caption in view.
  useEffect(() => {
    transcriptRef.current?.scrollToEnd({ animated: true });
  }, [live.lines.length]);

  const { start: startLive } = live;

  const handleStart = useCallback(async () => {
    haptics.light();
    try {
      const ring = await getKeyRing('gemini');
      const attempts = ring.keys
        .map((key, index) => ({
          key,
          slot: index + 1,
          distance: (index - (ring.activeSlot - 1) + ring.keys.length) % ring.keys.length,
        }))
        .filter((item): item is { key: string; slot: number; distance: number } => Boolean(item.key?.trim()))
        .sort((a, b) => a.distance - b.distance);

      if (attempts.length === 0) {
        await startLive('');
        return;
      }

      let lastError: string | null = null;
      for (const attempt of attempts) {
        lastError = await startLive(attempt.key);
        if (lastError === null) {
          await saveActiveSlot('gemini', attempt.slot);
          return;
        }

        // Rotate only when the server rejected the credential. Network,
        // microphone, timeout and model errors should be shown immediately.
        const keyRejected = /api key|invalid.{0,12}key|key.{0,12}invalid|unauthori[sz]ed|forbidden|\b401\b|\b403\b/i.test(lastError);
        if (!keyRejected) break;
      }
      haptics.error();
      console.log('[live] all eligible Gemini keys failed', lastError);
    } catch (error) {
      haptics.error();
      console.log('[live] start failed', error);
    }
  }, [startLive]);

  // The hook's actions are stable callbacks; keeping them in local constants
  // avoids depending on the whole changing `live` object.
  const { stop: stopLive, stopSpeaking, sendText } = live;
  const handleStop = useCallback(() => {
    haptics.light();
    stopLive();
  }, [stopLive]);

  const handleStopSpeaking = useCallback(() => {
    haptics.light();
    stopSpeaking();
  }, [stopSpeaking]);

  const handleSendText = useCallback(() => {
    const text = typed.trim();
    if (!text || !isLive) return;
    haptics.light();
    sendText(text);
    setTyped('');
  }, [isLive, sendText, typed]);

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Live talk" backLabel="Back" />
      <ScrollView
        ref={transcriptRef}
        style={styles.fill}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <View style={styles.orbWrap}>
          <Animated.View style={[styles.orb, orbStyle]}>
            <SymbolView
              name={{ ios: 'waveform', android: 'graphic_eq', web: 'graphic_eq' }}
              size={44}
              tintColor={tc.onAccent}
            />
          </Animated.View>
          <View style={styles.statusRow}>
            <View
              style={[
                styles.dot,
                isLive ? styles.dotLive : connecting ? styles.dotBusy : live.status === 'error' ? styles.dotError : styles.dotIdle,
              ]}
            />
            <Text style={styles.statusText}>{live.statusNote}</Text>
          </View>
          <PressableScale
            onPress={() => setVoiceSheetOpen(true)}
            disabled={voiceLocked}
            haptic={!voiceLocked}
            hitSlop={8}
            style={styles.voiceChip}
            accessibilityRole="button"
            accessibilityState={{ disabled: voiceLocked }}
            accessibilityLabel={`Voice: ${voice.label}. Tap to change.`}
            accessibilityHint={
              voiceLocked ? 'End the session to change voice.' : 'Opens the voice picker.'
            }>
            <SymbolView
              name={{ ios: 'waveform', android: 'graphic_eq', web: 'graphic_eq' }}
              size={12}
              tintColor={tc.textSecondary}
            />
            <Text
              numberOfLines={1}
              style={[styles.voiceChipText, voiceLocked && styles.voiceChipTextLocked]}>
              Voice: {voice.label}
            </Text>
            <SymbolView
              name={{ ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }}
              size={11}
              tintColor={tc.textSecondary}
            />
          </PressableScale>
          <Text style={styles.voiceCaption}>
            {voiceLocked ? 'End the session to change voice.' : voice.accent}
          </Text>
        </View>

        {!isLive ? (
          <View style={styles.buttonRow}>
            {connecting ? (
              <ActivityIndicator size="small" color={tc.accent} />
            ) : (
              <PressableScale style={styles.primaryButton} onPress={() => void handleStart()}>
                <SymbolView
                  name={{ ios: 'mic.fill', android: 'mic', web: 'mic' }}
                  size={16}
                  tintColor={tc.onAccent}
                />
                <Text style={styles.primaryLabel}>
                  {live.status === 'error' ? 'Retry' : 'Start talking'}
                </Text>
              </PressableScale>
            )}
          </View>
        ) : (
          <View style={styles.buttonRow}>
            <PressableScale
              style={[styles.secondaryButton, live.muted && styles.secondaryActive]}
              onPress={live.toggleMute}>
              <SymbolView
                name={{
                  ios: live.muted ? 'mic.slash.fill' : 'mic.fill',
                  android: live.muted ? 'mic_off' : 'mic',
                  web: 'mic',
                }}
                size={14}
                tintColor={live.muted ? tc.onAccent : tc.text}
              />
              <Text style={[styles.secondaryLabel, live.muted && styles.secondaryLabelActive]}>
                {live.muted ? 'Muted' : 'Mute'}
              </Text>
            </PressableScale>
            {live.speaking ? (
              <PressableScale
                style={[styles.secondaryButton, styles.secondaryActive]}
                onPress={handleStopSpeaking}
                accessibilityRole="button"
                accessibilityLabel="Stop Gemini speaking">
                <Text style={[styles.secondaryLabel, styles.secondaryLabelActive]}>Stop Gemini</Text>
              </PressableScale>
            ) : null}
            <PressableScale style={styles.stopButton} onPress={handleStop}>
              <Text style={styles.stopLabel}>End</Text>
            </PressableScale>
          </View>
        )}

        <View style={styles.composerRow}>
          <TextInput
            style={styles.composer}
            value={typed}
            onChangeText={setTyped}
            placeholder={isLive ? 'Type instead — replies still come by voice' : 'Connect to type'}
            placeholderTextColor={tc.textSecondary}
            editable={isLive}
            onSubmitEditing={handleSendText}
            returnKeyType="send"
          />
          <PressableScale
            onPress={handleSendText}
            disabled={!isLive || typed.trim().length === 0}
            style={styles.sendButton}
            accessibilityRole="button"
            accessibilityLabel="Send typed message">
            <SymbolView
              name={{ ios: 'arrow.up', android: 'arrow_upward', web: 'arrow_upward' }}
              size={16}
              tintColor={!isLive || typed.trim().length === 0 ? tc.textSecondary : tc.onAccent}
            />
          </PressableScale>
        </View>

        <View style={styles.transcriptCard}>
          <Text style={styles.sectionTitle}>Transcript</Text>
          {live.lines.length === 0 ? (
            <EmptyBlock
              icon={{ ios: 'waveform.badge.mic', android: 'mic_none', web: 'mic' }}
              title="Nothing said yet"
              body="Tap Start, then just talk. Ask for a song, skip tracks, or check what is playing — the assistant controls the app by voice."
            />
          ) : (
            <View style={styles.linesWrap}>
              {live.lines.map((line, index) => (
                <Text key={index} style={styles.lineText}>
                  <Text style={line.speaker === 'you' ? styles.youLabel : styles.geminiLabel}>
                    {line.speaker === 'you' ? 'You: ' : 'Gemini: '}
                  </Text>
                  {line.text}
                </Text>
              ))}
            </View>
          )}
        </View>

        {isLive && (
          <Text style={styles.hint}>
            {live.speaking
              ? 'Gemini is speaking — tap Stop Gemini to cut in.'
              : 'Listening… speak when you are ready.'}
          </Text>
        )}
      </ScrollView>

      <AnimatedSheet
        visible={voiceSheetOpen}
        onClose={() => setVoiceSheetOpen(false)}
        maxHeight={Math.round(windowHeight * 0.75)}>
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle}>Voice</Text>
          <Text style={styles.sheetBody}>
            Pick how the assistant sounds — Auto, or a Boy or Girl voice. Accent and language follow each voice; changes apply to your next session.
          </Text>
        </View>

        <ScrollView
          style={styles.voiceListScroll}
          contentContainerStyle={styles.voiceList}
          showsVerticalScrollIndicator={false}
          bounces={false}
          nestedScrollEnabled>
          {LIVE_VOICE_GROUPS.map((group) => (
            <View key={group.key} style={styles.voiceGroup}>
              {group.title ? (
                <Text style={styles.voiceGroupTitle}>{group.title}</Text>
              ) : null}
              {group.options.map((option) => {
                const selected = option.id === voiceId;
                return (
                  <PressableScale
                    key={option.id}
                    onPress={() => handleChooseVoice(option)}
                    haptic
                    style={[styles.voiceRow, selected && styles.voiceRowSelected]}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${group.title ? `${group.title}. ` : ''}${option.label}. ${option.accent}. ${option.description}`}>
                    <View style={styles.voiceRowBody}>
                      <Text style={[styles.voiceLabel, selected && styles.voiceLabelSelected]}>
                        {option.label}
                      </Text>
                      <Text style={styles.voiceAccent}>{option.accent}</Text>
                      <Text style={styles.voiceHint}>{option.description}</Text>
                    </View>
                    {selected && (
                      <SymbolView
                        name={{ ios: 'checkmark', android: 'check', web: 'check' }}
                        size={16}
                        tintColor={tc.accent}
                      />
                    )}
                  </PressableScale>
                );
              })}
            </View>
          ))}
        </ScrollView>
      </AnimatedSheet>
    </View>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    fill: { flex: 1, backgroundColor: c.bg },
    content: {
      padding: spacing.lg,
      paddingBottom: spacing.xxl,
      gap: spacing.lg,
    },
    orbWrap: { alignItems: 'center', gap: spacing.md, paddingTop: spacing.xl },
    orb: {
      width: 132,
      height: 132,
      borderRadius: radius.full,
      backgroundColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: c.accent,
      shadowOpacity: 0.45,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 8 },
      elevation: 10,
    },
    statusRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    dot: { width: 10, height: 10, borderRadius: radius.xs, backgroundColor: c.textSecondary },
    dotLive: { backgroundColor: c.accent },
    dotBusy: { backgroundColor: c.textSecondary },
    dotError: { backgroundColor: c.danger },
    dotIdle: { backgroundColor: c.textSecondary },
    statusText: { ...type.body, color: c.textSecondary },
    voiceChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      height: control.md,
      paddingHorizontal: spacing.md,
      borderRadius: radius.pill,
      backgroundColor: c.surface1,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    voiceChipText: { ...type.label, color: c.text, maxWidth: 170 },
    voiceChipTextLocked: { color: c.textSecondary },
    voiceCaption: { ...type.caption, color: c.textSecondary, textAlign: 'center' },
    sheetHead: { gap: spacing.xxs },
    sheetTitle: { ...type.heading, color: c.text },
    sheetBody: { ...type.bodySm, color: c.textSecondary },
    voiceListScroll: { flexShrink: 1 },
    voiceList: { gap: spacing.md },
    voiceGroup: { gap: spacing.xs },
    voiceGroupTitle: {
      ...type.overline,
      letterSpacing: 1.2,
      textTransform: 'uppercase',
      color: c.textSecondary,
      paddingHorizontal: spacing.sm,
      paddingTop: spacing.xs,
    },
    voiceRow: {
      minHeight: control.md,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: 'transparent',
    },
    voiceRowSelected: {
      backgroundColor: c.accentSoft,
      borderColor: c.accentLine,
    },
    voiceRowBody: { flex: 1, gap: spacing.xxs },
    voiceLabel: { ...type.body, fontFamily: fonts.bodySemiBold, color: c.text },
    voiceLabelSelected: { color: c.accent },
    voiceAccent: { ...type.caption, color: c.textSecondary },
    voiceHint: { ...type.bodySm, color: c.textSecondary },
    buttonRow: { flexDirection: 'row', justifyContent: 'center', gap: spacing.md },
    primaryButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      minHeight: control.touch,
      backgroundColor: c.accent,
      paddingHorizontal: spacing.xl,
      paddingVertical: control.sm,
      borderRadius: radius.pill,
    },
    primaryLabel: { ...type.bodyBold, fontSize: 16, lineHeight: 20, color: c.onAccent },
    secondaryButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      minHeight: control.touch,
      borderWidth: 1,
      borderColor: c.hairline,
      paddingHorizontal: spacing.lg,
      paddingVertical: control.sm,
      borderRadius: radius.pill,
    },
    secondaryActive: { backgroundColor: c.danger, borderColor: c.danger },
    secondaryLabel: { ...type.body, color: c.text },
    secondaryLabelActive: { color: c.onAccent },
    stopButton: {
      minHeight: control.touch,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.danger,
      paddingHorizontal: spacing.xl,
      paddingVertical: control.sm,
      borderRadius: radius.pill,
    },
    stopLabel: { ...type.bodySemiBold, color: c.onAccent },
    composerRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
    composer: {
      flex: 1,
      ...type.body,
      color: c.text,
      backgroundColor: c.surface1,
      borderColor: c.hairline,
      borderWidth: 1,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      paddingVertical: control.sm * 0.7,
    },
    sendButton: {
      width: control.touch,
      height: control.touch,
      borderRadius: radius.pill,
      backgroundColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    transcriptCard: {
      backgroundColor: c.surface1,
      borderColor: c.hairline,
      borderWidth: 1,
      borderRadius: radius.xl,
      padding: spacing.lg,
      gap: spacing.md,
    },
    sectionTitle: {
      ...type.overline,
      letterSpacing: 1.2,
      textTransform: 'uppercase',
      color: c.textSecondary,
    },
    linesWrap: { gap: spacing.sm },
    lineText: { ...type.bodyLg, lineHeight: 22, color: c.text },
    youLabel: { ...type.bodyBold, color: c.text },
    geminiLabel: { ...type.bodyBold, color: c.accent },
    hint: { ...type.caption, color: c.textSecondary, textAlign: 'center' },
  });


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="live" />;
}
