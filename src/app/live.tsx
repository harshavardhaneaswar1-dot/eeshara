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
  View,
  type ScrollViewInstance,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { resolveMusicLink } from '@/api/music-link';
import type { Track } from '@/api/types';
import { EmptyBlock } from '@/components/home/empty-block';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { useToast } from '@/components/toast';
import { control, radius, spacing, type } from '@/constants/tokens';
import { runSearch } from '@/hooks/use-track-search';
import { useLiveSession, type LiveToolHandlers } from '@/hooks/use-live-session';
import { getKeyRing, saveActiveSlot } from '@/state/api-keys';
import { usePlayerActions } from '@/state/player';
import { useThemedColors, useThemedStyles, type ThemeColors } from '@/theme';
import { haptics } from '@/utils/haptics';

function trackUrl(track: Track): string {
  return (
    track.permaUrl ||
    (track.source === 'youtube' && track.videoId ? `https://www.youtube.com/watch?v=${track.videoId}` : '')
  );
}

/** Voice tools wired against the live player — mirrors the assistant tab's
 * chat handlers, trimmed to what a spoken conversation can actually use. */
function useVoiceTools(): LiveToolHandlers {
  const player = usePlayerActions();
  const toast = useToast();

  return useMemo(
    () => ({
      searchMusic: async (query, limit) => {
        const outcome = await runSearch(query, 'combine');
        return outcome.tracks
          .map((track) => ({
            title: track.title,
            artist: track.artist,
            source: track.source,
            url: trackUrl(track),
          }))
          .filter((item) => item.url.length > 0)
          .slice(0, Math.min(8, Math.max(1, limit)));
      },
      playMusic: async (url) => {
        const resolved = await resolveMusicLink(url);
        if (resolved.kind === 'track') {
          const { track } = resolved;
          // A song the assistant starts also brings its YouTube suggestions,
          // so the queue never dead-ends after one track.
          player.playTrack(track, { forceYouTubeRelated: true });
          toast('Playing now');
          return { kind: 'track', title: track.title, artist: track.artist, source: track.source };
        }
        const { playlist } = resolved;
        if (playlist.tracks.length === 0) {
          throw new Error('That playlist has no playable songs.');
        }
        player.playFromList(playlist.tracks, 0);
        toast('Playlist loaded');
        return {
          kind: 'playlist',
          title: playlist.title,
          count: playlist.tracks.length,
          firstTitle: playlist.tracks[0]?.title ?? '',
        };
      },
      queueMusic: async (url) => {
        const resolved = await resolveMusicLink(url);
        if (resolved.kind !== 'track') {
          throw new Error('Only single songs can be queued.');
        }
        const { track } = resolved;
        const added = player.addToQueue(track);
        return added
          ? { ok: true, title: track.title, detail: 'Added to the queue.' }
          : { ok: false, detail: 'That song is already in the queue.' };
      },
      controlPlayback: async (action, seconds, level) => {
        // Idempotent verbs, same rule as the text assistant: the model may be
        // one state tick behind, and a stale pause must never resume playback.
        const snapshot = player.getState();
        const result = (ok: boolean, detail: string) => ({ action, ok, detail });
        switch (action) {
          case 'pause':
            if (!snapshot.current) return result(false, 'Nothing is loaded.');
            if (!snapshot.isPlaying) return result(true, 'Playback is already paused.');
            player.pause();
            return result(true, 'Playback paused.');
          case 'resume':
            if (!snapshot.current) return result(false, 'Nothing is loaded.');
            if (snapshot.isPlaying) return result(true, 'Playback is already running.');
            player.resume();
            return result(true, `Resumed “${snapshot.current.title}”.`);
          case 'next':
            if (!snapshot.current) return result(false, 'Nothing is loaded.');
            player.next();
            return result(true, 'Skipped to the next track.');
          case 'previous':
            if (!snapshot.current) return result(false, 'Nothing is loaded.');
            player.previous();
            return result(true, 'Went back to the previous track.');
          case 'seek': {
            if (!snapshot.current) return result(false, 'Nothing is loaded.');
            const target = Math.min(Math.max(0, seconds ?? 0), snapshot.duration || Number.MAX_SAFE_INTEGER);
            player.seek(target);
            return result(true, `Seeked to ${Math.round(target)} seconds.`);
          }
          case 'volume': {
            const bounded = Math.min(1, Math.max(0, level ?? 1));
            player.setVolume(bounded);
            return result(true, `Volume set to ${Math.round(bounded * 100)}%.`);
          }
          default:
            return result(false, `Unknown action ${action}.`);
        }
      },
      getMusicState: async () => {
        const snapshot = player.getState();
        return {
          current: snapshot.current
            ? { title: snapshot.current.title, artist: snapshot.current.artist }
            : null,
          isPlaying: snapshot.isPlaying,
          positionSeconds: Math.round(snapshot.position),
          durationSeconds: Math.round(snapshot.duration),
          queueCount: snapshot.queue.length,
          upNext: snapshot.queue
            .slice(snapshot.currentIndex + 1, snapshot.currentIndex + 4)
            .map((track) => `${track.title} — ${track.artist}`),
          shuffle: snapshot.shuffle,
          repeat: snapshot.repeat,
        };
      },
    }),
    [player, toast],
  );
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

export default function LiveScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const tools = useVoiceTools();
  const live = useLiveSession({ tools });
  const [typed, setTyped] = useState('');
  const transcriptRef = useRef<ScrollViewInstance>(null);

  const orbStyle = useOrbPulse(live.status === 'live');
  const isLive = live.status === 'live';
  const connecting = live.status === 'connecting';

  // Keep the newest caption in view.
  useEffect(() => {
    transcriptRef.current?.scrollToEnd({ animated: true });
  }, [live.lines.length]);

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
        await live.start('');
        return;
      }

      let lastError: string | null = null;
      for (const attempt of attempts) {
        lastError = await live.start(attempt.key);
        if (lastError === null) {
          await saveActiveSlot('gemini', attempt.slot);
          return;
        }

        // Rotate only when the server rejected the credential. Network,
        // microphone, timeout and model errors should be shown immediately.
        const keyRejected = /api key|invalid.{0,12}key|key.{0,12}invalid|unauthori[sz]ed|forbidden|\\b401\\b|\\b403\\b/i.test(lastError);
        if (!keyRejected) break;
      }
      haptics.error();
      console.log('[live] all eligible Gemini keys failed', lastError);
    } catch (error) {
      haptics.error();
      console.log('[live] start failed', error);
    }
  }, [live]);

  const handleStop = useCallback(() => {
    haptics.light();
    live.stop();
  }, [live]);

  const handleSendText = useCallback(() => {
    const text = typed.trim();
    if (!text || !isLive) return;
    haptics.light();
    live.sendText(text);
    setTyped('');
  }, [isLive, live, typed]);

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
              ? 'Gemini is speaking — mic held to avoid echo.'
              : 'Listening… talk over Gemini any time.'}
          </Text>
        )}
      </ScrollView>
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
