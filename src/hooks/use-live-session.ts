/**
 * React glue for a Gemini Live voice session.
 *
 * Owns three resources with strictly ordered teardown:
 *   1. the protocol session (`@/api/gemini-live`)
 *   2. a native mic stream (`expo-audio` useAudioStream, PCM16 @ 16 kHz)
 *   3. a playback context (`react-native-audio-api` AudioContext, 24 kHz chunks)
 *
 * Session callbacks fire outside React, so every mutable they touch lives in a
 * ref; state (status, transcript, notes) is mirrored into useState for the UI.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { requestRecordingPermissionsAsync, useAudioStream, type AudioStreamBuffer } from 'expo-audio';
import type { AudioContext } from 'react-native-audio-api';

import {
  connectLiveSession,
  LIVE_MODELS,
  decodePcm16ToFloat32,
  encodePcm16Base64,
  VOICE_SYSTEM_PROMPT,
  type LiveServerEvent,
  type LiveSessionHandle,
  type LiveSessionOptions,
  type LiveToolCall,
  type LiveToolResponse,
} from '@/api/gemini-live';

export type LiveStatus = 'idle' | 'connecting' | 'live' | 'error';

export type LiveTurnLine = { speaker: 'you' | 'gemini'; text: string };

/** The voice-scoped tool handlers the host screen wires against the player. */
export type LiveToolHandlers = {
  searchMusic?: (query: string, limit: number) => Promise<Record<string, unknown>[]>;
  searchYouTube?: (query: string, limit: number) => Promise<Record<string, unknown>[]>;
  movieSongs?: (movie: string, limit: number) => Promise<Record<string, unknown>>;
  playMusic?: (url: string) => Promise<Record<string, unknown>>;
  playPlaylist?: (playlist: string) => Promise<Record<string, unknown>>;
  queueMusic?: (url: string, position?: string) => Promise<Record<string, unknown>>;
  controlPlayback?: (action: string, seconds?: number, level?: number, title?: string) => Promise<Record<string, unknown>>;
  getMusicState?: (offset?: number, limit?: number) => Promise<Record<string, unknown>>;
  getLyrics?: (url?: string) => Promise<Record<string, unknown>>;
  getLibrary?: (section?: string, limit?: number) => Promise<Record<string, unknown>>;
  updateLibrary?: (action: string, url?: string) => Promise<Record<string, unknown>>;
  managePlaylist?: (action: string, playlist?: string, title?: string, urls?: string[], source?: string) => Promise<Record<string, unknown>>;
  mergePlaylists?: (playlists: string[], title?: string) => Promise<Record<string, unknown>>;
  setSleepTimer?: (action: string, minutes?: number) => Promise<Record<string, unknown>>;
};

export type UseLiveSessionOptions = {
  tools: LiveToolHandlers;
  model?: string;
  voice?: string | null;
  systemInstruction?: string;
};

/** ~100 ms of mono PCM16 at 16 kHz, in bytes — one outbound message. */
const FLUSH_BYTES = 3200;
/** Jitter buffer ahead of real time, in seconds, so chunk seams never pop. */
const SCHEDULE_HEAD_SECONDS = 0.05;
/** Model audio sample rate (the Live API's fixed output rate). */
const MODEL_SAMPLE_RATE = 24000;

export function useLiveSession(options: UseLiveSessionOptions) {
  const [status, setStatus] = useState<LiveStatus>('idle');
  const [statusNote, setStatusNote] = useState('Idle — no connection');
  const [lines, setLines] = useState<LiveTurnLine[]>([]);
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);

  // Everything the out-of-React callbacks touch lives in refs.
  const sessionRef = useRef<LiveSessionHandle | null>(null);
  const playCtxRef = useRef<AudioContext | null>(null);
  const pendingSourcesRef = useRef<{ stop: () => void }[]>([]);
  const nextPlayTimeRef = useRef(0);
  const micAccRef = useRef<Uint8Array>(new Uint8Array(0));
  const micHeldRef = useRef(false); // half-duplex: no mic while the model speaks
  const mutedRef = useRef(false);
  const toolsRef = useRef(options.tools);
  const startedRef = useRef(false);

  useEffect(() => {
    toolsRef.current = options.tools;
  }, [options.tools]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  /** Rolling diagnostics — mirrors the web prototype's pipeline log. */
  const pushEvent = useCallback((text: string) => {
    console.log(`[live] ${text}`);
  }, []);

  const appendLine = useCallback((speaker: 'you' | 'gemini', text: string) => {
    if (!text) return;
    setLines((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.speaker === speaker) {
        const copy = prev.slice(0, -1);
        copy.push({ speaker, text: last.text + text });
        return copy;
      }
      return [...prev, { speaker, text }];
    });
  }, []);

  /** Drops every queued model chunk — barge-in or stop. */
  const stopPlayback = useCallback(() => {
    for (const source of pendingSourcesRef.current) {
      try {
        source.stop();
      } catch {
        // already ended
      }
    }
    pendingSourcesRef.current = [];
    nextPlayTimeRef.current = 0;
    setSpeaking(false);
  }, []);

  /** Decodes one model chunk and schedules it on the playback timeline. */
  const scheduleChunk = useCallback(
    (base64: string) => {
      const ctx = playCtxRef.current;
      if (!ctx) return;
      const samples = decodePcm16ToFloat32(base64);
      if (samples.length === 0) return;
      const buffer = ctx.createBuffer(1, samples.length, MODEL_SAMPLE_RATE);
      buffer.copyToChannel(samples, 0);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.onended = () => {
        pendingSourcesRef.current = pendingSourcesRef.current.filter((item) => item !== source);
        if (pendingSourcesRef.current.length === 0) setSpeaking(false);
      };
      if (nextPlayTimeRef.current < ctx.currentTime + SCHEDULE_HEAD_SECONDS) {
        nextPlayTimeRef.current = ctx.currentTime + SCHEDULE_HEAD_SECONDS;
      }
      source.start(nextPlayTimeRef.current);
      nextPlayTimeRef.current += buffer.duration;
      pendingSourcesRef.current.push(source);
      setSpeaking(true);
    },
    [],
  );

  /** Tool round-trip: dispatch each call, mirror failures as error responses. */
  const dispatchToolCalls = useCallback(async (calls: LiveToolCall[]) => {
    const session = sessionRef.current;
    if (!session) return;
    const handlers = toolsRef.current;
    const responses: LiveToolResponse[] = [];

    for (const call of calls) {
      let response: Record<string, unknown>;
      try {
        switch (call.name) {
          case 'search_youtube':
            response = { results: (await handlers.searchYouTube?.(String(call.args.query ?? ''), Number(call.args.limit) || 5)) ?? [] };
            break;
          case 'movie_songs':
            response = (await handlers.movieSongs?.(String(call.args.movie ?? ''), Number(call.args.limit) || 15)) ?? { error: 'Movie soundtrack search is not wired up.' };
            break;
          case 'search_music':
            response = {
              results: (await handlers.searchMusic?.(
                String(call.args.query ?? ''),
                Number(call.args.limit) || 5,
              )) ?? [],
            };
            break;
          case 'play_music':
            response = (await handlers.playMusic?.(String(call.args.url ?? ''))) ?? {
              error: 'Playing is not wired up.',
            };
            break;
          case 'queue_music':
            response = (await handlers.queueMusic?.(String(call.args.url ?? ''), String(call.args.position ?? 'end'))) ?? {
              error: 'Queuing is not wired up.',
            };
            break;
          case 'control_playback':
            response = (await handlers.controlPlayback?.(
              String(call.args.action ?? ''),
              Number(call.args.seconds),
              Number(call.args.level),
              String(call.args.title ?? ''),
            )) ?? { error: 'Playback control is not wired up.' };
            break;
          case 'get_music_state':
            response = (await handlers.getMusicState?.(
              Number(call.args.offset) || 0,
              Number(call.args.limit) || 120,
            )) ?? { error: 'Player state is not wired up.' };
            break;
          case 'play_playlist':
            response = (await handlers.playPlaylist?.(String(call.args.playlist ?? ''))) ?? { error: 'Saved playlist playback is not wired up.' };
            break;
          case 'get_lyrics':
            response = (await handlers.getLyrics?.(typeof call.args.url === 'string' ? call.args.url : undefined)) ?? { error: 'Lyrics lookup is not wired up.' };
            break;
          case 'get_library':
            response = (await handlers.getLibrary?.(String(call.args.section ?? 'overview'), Number(call.args.limit) || 15)) ?? { error: 'Library access is not wired up.' };
            break;
          case 'update_library':
            response = (await handlers.updateLibrary?.(String(call.args.action ?? ''), typeof call.args.url === 'string' ? call.args.url : undefined)) ?? { error: 'Library updates are not wired up.' };
            break;
          case 'manage_playlist':
            response = (await handlers.managePlaylist?.(
              String(call.args.action ?? ''),
              typeof call.args.playlist === 'string' ? call.args.playlist : undefined,
              typeof call.args.title === 'string' ? call.args.title : undefined,
              Array.isArray(call.args.urls) ? call.args.urls.filter((v): v is string => typeof v === 'string') : undefined,
              typeof call.args.source === 'string' ? call.args.source : undefined,
            )) ?? { error: 'Playlist management is not wired up.' };
            break;
          case 'merge_playlists':
            response = (await handlers.mergePlaylists?.(
              Array.isArray(call.args.playlists) ? call.args.playlists.filter((v): v is string => typeof v === 'string') : [],
              typeof call.args.title === 'string' ? call.args.title : undefined,
            )) ?? { error: 'Playlist merging is not wired up.' };
            break;
          case 'set_sleep_timer':
            response = (await handlers.setSleepTimer?.(String(call.args.action ?? ''), Number(call.args.minutes))) ?? { error: 'Sleep timer is not wired up.' };
            break;
          default:
            response = { error: `Unknown tool ${call.name}` };
        }
      } catch (error) {
        response = { error: error instanceof Error ? error.message : String(error) };
      }
      responses.push({ id: call.id, name: call.name, response });
    }

    session.sendToolResponses(responses);
    pushEvent(`tool responses sent ×${responses.length}`);
  }, [pushEvent]);

  const handleServerEvent = useCallback(
    (event: LiveServerEvent) => {
      switch (event.type) {
        case 'setup-complete':
          pushEvent('setup complete ✓');
          break;
        case 'audio':
          // Half-duplex: hold the mic while the model has queued audio so
          // speaker output cannot loop back in through the microphone.
          if (!micHeldRef.current) {
            micHeldRef.current = true;
            pushEvent('mic held (model speaking)');
          }
          scheduleChunk(event.base64);
          break;
        case 'interrupted':
          stopPlayback();
          micHeldRef.current = false;
          appendLine('gemini', ' [interrupted] ');
          pushEvent('interrupted — mic resumed');
          break;
        case 'input-transcript':
          appendLine('you', event.text);
          break;
        case 'output-transcript':
          appendLine('gemini', event.text);
          break;
        case 'turn-complete':
          micHeldRef.current = false;
          pushEvent('turn complete');
          break;
        case 'tool-call':
          pushEvent(`tool call: ${event.calls.map((call) => call.name).join(', ')}`);
          void dispatchToolCalls(event.calls);
          break;
        case 'go-away':
          pushEvent(`server go-away${event.timeLeft ? ` (${event.timeLeft}s left)` : ''}`);
          break;
      }
    },
    [appendLine, dispatchToolCalls, pushEvent, scheduleChunk, stopPlayback],
  );

  // Mic stream: buffers arrive as native PCM16; flush ~100 ms per message.
  const handleMicBuffer = useCallback((buffer: AudioStreamBuffer) => {
    if (micHeldRef.current || mutedRef.current) return;
    const session = sessionRef.current;
    if (!session) return;
    const incoming = new Uint8Array(buffer.data);
    const merged = new Uint8Array(micAccRef.current.length + incoming.length);
    merged.set(micAccRef.current);
    merged.set(incoming, micAccRef.current.length);
    if (merged.length >= FLUSH_BYTES) {
      const bytesPerMs = (buffer.sampleRate * buffer.channels * 2) / 1000;
      const wholeMs = Math.floor(merged.length / bytesPerMs);
      const sendLength = Math.max(1, Math.floor(wholeMs * bytesPerMs));
      session.sendAudioChunk(encodePcm16Base64(merged.buffer.slice(0, sendLength)), buffer.sampleRate);
      micAccRef.current = new Uint8Array(merged.length - sendLength);
      if (micAccRef.current.length > 0) {
        micAccRef.current.set(merged.subarray(sendLength));
      }
    } else {
      micAccRef.current = merged;
    }
  }, []);

  const streamOptions = useMemo(
    () => ({
      sampleRate: 16000,
      channels: 1,
      encoding: 'int16' as const,
      onBuffer: handleMicBuffer,
    }),
    [handleMicBuffer],
  );
  // The stream object is a stable native shared object, so the callbacks below
  // can use it directly instead of mirroring it into a ref.
  const { stream } = useAudioStream(streamOptions);

  const stop = useCallback(() => {
    startedRef.current = false;
    micHeldRef.current = false;
    micAccRef.current = new Uint8Array(0);
    sessionRef.current?.close();
    sessionRef.current = null;
    stopPlayback();
    if (playCtxRef.current) {
      void playCtxRef.current.close().catch(() => undefined);
      playCtxRef.current = null;
    }
    stream.stop();
    setStatus((prev) => (prev === 'error' ? prev : 'idle'));
    setStatusNote((prev) => (prev.startsWith('Live') ? 'Stopped' : prev));
  }, [stopPlayback, stream]);

  const start = useCallback(async (apiKey: string): Promise<string | null> => {
    if (startedRef.current) return 'A Live Talk session is already starting or active.';
    setStatus('connecting');
    setStatusNote('Connecting to the Live API…');
    setLines([]);
    setSpeaking(false);
    setMuted(false);
    mutedRef.current = false;
    micHeldRef.current = false;
    micAccRef.current = new Uint8Array(0);
    startedRef.current = true;

    try {
      if (!apiKey.trim()) {
        throw new Error('Add a Gemini API key in ☰ → API keys first.');
      }
      // The playback module is required lazily — deliberately NOT import():
      // Expo's async-require runtime evaluates dynamic-import graphs eagerly,
      // which crashed the whole route in Expo Go even through try/catch. An
      // inline `require` stays lazy in Metro, so nothing touches the native
      // module until Start is tapped, and the miss is catchable here.
      let playbackCtor: (new () => AudioContext) | null = null;
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const mod = require('react-native-audio-api') as {
          AudioContext?: new () => AudioContext;
        };
        playbackCtor = mod.AudioContext ?? null;
      } catch (error) {
        console.log(
          '[live] react-native-audio-api unavailable:',
          error instanceof Error ? error.message : error,
        );
      }
      if (!playbackCtor) {
        throw new Error(
          'Voice needs the full app build — update Eeshara or install the latest APK, then try again.',
        );
      }
      const micPermission = await requestRecordingPermissionsAsync();
      if (!micPermission.granted) {
        throw new Error('Microphone permission was denied — allow the mic and try again.');
      }
      // Playback context is created inside the tap gesture, so Android's audio
      // focus and iOS's audio session start with the user's intent.
      const ctx = new playbackCtor();
      await ctx.resume();
      playCtxRef.current = ctx;
      nextPlayTimeRef.current = 0;

      const sessionOptions: LiveSessionOptions = {
        apiKey: apiKey.trim(),
        model: options.model ?? LIVE_MODELS[0],
        voice: options.voice ?? null,
        systemInstruction: options.systemInstruction ?? VOICE_SYSTEM_PROMPT,
        onOpen: () => pushEvent('socket open'),
        onEvent: handleServerEvent,
        onClose: ({ code, reason }) => {
          pushEvent(`socket closed (${code}${reason ? `: ${reason}` : ''})`);
          if (startedRef.current) {
            startedRef.current = false;
            micHeldRef.current = false;
            micAccRef.current = new Uint8Array(0);
            stream.stop();
            stopPlayback();
            if (playCtxRef.current) {
              void playCtxRef.current.close().catch(() => undefined);
              playCtxRef.current = null;
            }
            sessionRef.current = null;
            setStatus('idle');
            setStatusNote(`Disconnected (${reason || `code ${code}`})`);
          }
        },
        onError: (message) => {
          // Server-side errors can arrive after setupComplete. Tear down every
          // resource and release the start guard so Retry can create a new socket.
          startedRef.current = false;
          micHeldRef.current = false;
          micAccRef.current = new Uint8Array(0);
          sessionRef.current?.close();
          sessionRef.current = null;
          stream.stop();
          stopPlayback();
          if (playCtxRef.current) {
            void playCtxRef.current.close().catch(() => undefined);
            playCtxRef.current = null;
          }
          setStatus('error');
          setStatusNote(message);
        },
      };
      let session: LiveSessionHandle;
      try {
        session = await connectLiveSession(sessionOptions);
      } catch (primaryError) {
        const message = primaryError instanceof Error ? primaryError.message : String(primaryError);
        const fallbackModel = LIVE_MODELS.find((model) => model !== sessionOptions.model);
        const modelUnavailable = /model.{0,40}(not found|unsupported|not supported|invalid)|unknown model|model.*404/i.test(message);
        if (!fallbackModel || !modelUnavailable) throw primaryError;
        pushEvent(`model ${sessionOptions.model} unavailable; trying ${fallbackModel}`);
        session = await connectLiveSession({ ...sessionOptions, model: fallbackModel });
      }
      sessionRef.current = session;

      await stream.start();
      setStatus('live');
      setStatusNote('Live — start talking (headphones avoid echo)');
      return null;
    } catch (error) {
      startedRef.current = false;
      micHeldRef.current = false;
      micAccRef.current = new Uint8Array(0);
      stopPlayback();
      const message = error instanceof Error ? error.message : String(error);
      setStatus('error');
      setStatusNote(message);
      sessionRef.current?.close();
      sessionRef.current = null;
      if (playCtxRef.current) {
        void playCtxRef.current.close().catch(() => undefined);
        playCtxRef.current = null;
      }
      stream.stop();
      return message;
    }
  }, [handleServerEvent, options.model, options.systemInstruction, options.voice, pushEvent, stopPlayback, stream]);

  const sendText = useCallback((text: string) => {
    const trimmed = text.trim();
    const session = sessionRef.current;
    if (!trimmed || !session) return;
    appendLine('you', trimmed);
    session.sendText(trimmed);
  }, [appendLine]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (next) {
        micAccRef.current = new Uint8Array(0);
        sessionRef.current?.sendAudioStreamEnd();
        pushEvent('mic muted');
      } else {
        pushEvent('mic unmuted');
      }
      return next;
    });
  }, [pushEvent]);

  // Leaving the screen tears everything down.
  useEffect(
    () => () => {
      sessionRef.current?.close();
      sessionRef.current = null;
      playCtxRef.current?.close().catch(() => undefined);
      playCtxRef.current = null;
      stream.stop();
    },
    [stream],
  );

  return {
    status,
    statusNote,
    lines,
    speaking,
    muted,
    start,
    stop,
    sendText,
    toggleMute,
  };
}
