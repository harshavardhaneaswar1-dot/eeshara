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
import { TurboModuleRegistry } from 'react-native';
import { requestRecordingPermissionsAsync, useAudioStream, type AudioStreamBuffer } from 'expo-audio';
import type { AudioContext } from 'react-native-audio-api';

import { IS_WEB } from '@/api/web-proxy';

import {
  connectLiveSession,
  LIVE_MODELS,
  decodePcm16ToFloat32,
  encodePcm16Base64,
  VOICE_SYSTEM_PROMPT,
  type LiveServerEvent,
  type LiveSessionHandle,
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
  voiceLanguage?: string | null;
  systemInstruction?: string;
};

/** ~100 ms of mono PCM16 at 16 kHz, in bytes — one outbound message. */
const FLUSH_BYTES = 3200;
/** Jitter buffer ahead of real time, in seconds, so chunk seams never pop. */
const SCHEDULE_HEAD_SECONDS = 0.05;
/** Model audio sample rate (the Live API's fixed output rate). */
const MODEL_SAMPLE_RATE = 24000;
/** Automatic reconnect passes before surfacing a disconnect as an error. */
const MAX_RECONNECT_ATTEMPTS = 3;
/** First backoff step for a dropped socket; grows linearly, capped at 2.5 s. */
const RECONNECT_BACKOFF_MS = 750;
/** Errors that mean every model will fail the same way — surface immediately. */
const FATAL_CONNECT_ERROR =
  /api key|unauthori[sz]ed|authentication|\b401\b|\b403\b|network|socket error|failed to fetch|offline/i;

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
  const modelRef = useRef(options.model);
  const voiceRef = useRef(options.voice);
  const voiceLanguageRef = useRef(options.voiceLanguage);
  const systemRef = useRef(options.systemInstruction);
  const startedRef = useRef(false);

  // Connection lifecycle: which model/key is active, the latest resumption
  // handle, and a generation id that invalidates callbacks from old sockets.
  const activeModelRef = useRef<string | null>(null);
  const apiKeyRef = useRef('');
  const resumeHandleRef = useRef<string | null>(null);
  const connGenRef = useRef(0);
  const reconnectAttemptsRef = useRef(0);
  const reconnectingRef = useRef(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // When the current session went live; a session that lasted a while resets
  // the consecutive-reconnect budget so later drops get fresh attempts.
  const liveSinceRef = useRef(0);
  // Assigned below via effect so early socket callbacks always reach the
  // latest reconnect implementation without changing `dial`'s identity.
  const reconnectRef = useRef<(reason: string) => void>(() => {});

  useEffect(() => {
    toolsRef.current = options.tools;
  }, [options.tools]);

  useEffect(() => {
    modelRef.current = options.model;
    voiceRef.current = options.voice;
    voiceLanguageRef.current = options.voiceLanguage;
    systemRef.current = options.systemInstruction;
  }, [options.model, options.systemInstruction, options.voice, options.voiceLanguage]);

  // Persona/system prompt edits mid-call reach the model without reconnecting.
  // On models that don't accept contextUpdate the server simply ignores it;
  // the next dial always uses the latest prompt from `systemRef`.
  useEffect(() => {
    const text = (options.systemInstruction ?? VOICE_SYSTEM_PROMPT).trim();
    if (!startedRef.current || !text) return;
    sessionRef.current?.updateContext({ systemInstruction: text });
  }, [options.systemInstruction]);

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
      // A Web Audio source is silent until it is routed to the destination.
      source.connect(ctx.destination);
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
              typeof call.args.seconds === 'number' ? call.args.seconds : undefined,
              typeof call.args.level === 'number' ? call.args.level : undefined,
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
        case 'resumption-update':
          // Keep the newest handle; a fresh socket can resume from it without
          // dropping the conversation's context.
          resumeHandleRef.current = event.handle;
          pushEvent('session resumption handle updated');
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
          if (resumeHandleRef.current) {
            // Proactively move the conversation to a fresh socket before the
            // server drains this one; the handle keeps the session context.
            reconnectRef.current('go-away');
          } else {
            setStatusNote(
              event.timeLeft
                ? `Gemini will end this session in ${event.timeLeft}s — reconnect to keep talking.`
                : 'Gemini is ending this session soon — reconnect to keep talking.',
            );
          }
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

  /**
   * Releases every resource and invalidates in-flight callbacks. Safe to call
   * from any state (idle, connecting, live, reconnecting, error).
   */
  const teardown = useCallback(
    (finalStatus: LiveStatus, note: string) => {
      startedRef.current = false;
      reconnectingRef.current = false;
      reconnectAttemptsRef.current = 0;
      liveSinceRef.current = 0;
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      // Bump first so callbacks fired by close() are ignored.
      connGenRef.current += 1;
      apiKeyRef.current = '';
      micHeldRef.current = false;
      micAccRef.current = new Uint8Array(0);
      sessionRef.current?.close();
      sessionRef.current = null;
      activeModelRef.current = null;
      resumeHandleRef.current = null;
      stopPlayback();
      if (playCtxRef.current) {
        void playCtxRef.current.close().catch(() => undefined);
        playCtxRef.current = null;
      }
      stream.stop();
      setStatus(finalStatus);
      setStatusNote(note);
    },
    [stopPlayback, stream],
  );

  /**
   * Opens one socket for `model`. Callbacks are generation-guarded so a socket
   * that was already replaced (go-away swap, reconnect, teardown) can never
   * mutate live state. Setup failures reject before any callback fires, so
   * callers can still try the next candidate model.
   */
  const dial = useCallback(
    (apiKey: string, model: string, resumeHandle: string | null, gen: number): Promise<LiveSessionHandle> =>
      connectLiveSession({
        apiKey,
        model,
        voice: voiceRef.current ?? null,
        voiceLanguage: voiceLanguageRef.current ?? null,
        systemInstruction: systemRef.current ?? VOICE_SYSTEM_PROMPT,
        resumeHandle,
        onOpen: () => {
          if (connGenRef.current !== gen) return;
          pushEvent('socket open');
        },
        onEvent: (event: LiveServerEvent) => {
          if (connGenRef.current !== gen) return;
          handleServerEvent(event);
        },
        onClose: ({ code, reason }) => {
          if (connGenRef.current !== gen) return;
          pushEvent(`socket closed (${code}${reason ? `: ${reason}` : ''})`);
          if (!startedRef.current) return;
          reconnectRef.current(reason || `socket closed (code ${code})`);
        },
        onError: (message) => {
          if (connGenRef.current !== gen) return;
          // Server-side errors can arrive after setupComplete. Tear down every
          // resource and release the start guard so Retry can create a new socket.
          teardown('error', message);
        },
      }),
    [handleServerEvent, pushEvent, teardown],
  );

  /**
   * Recovers a live session after a GoAway or an unexpected socket close:
   * resume the conversation with the latest handle on the same model, then
   * fall back to a fresh session across the model list. A few passes are
   * retried with backoff before surfacing an error.
   */
  const reconnect = useCallback(
    (reason: string) => {
      if (!startedRef.current || reconnectingRef.current) return;
      const apiKey = apiKeyRef.current;
      if (!apiKey) {
        teardown('idle', 'Disconnected');
        return;
      }
      // A session that stayed up for a while earns a fresh reconnect budget.
      if (Date.now() - liveSinceRef.current > 15_000) {
        reconnectAttemptsRef.current = 0;
      }
      if (reconnectAttemptsRef.current >= MAX_RECONNECT_ATTEMPTS) {
        teardown('error', `Connection lost (${reason}). Tap Retry to start a new session.`);
        return;
      }
      reconnectingRef.current = true;
      reconnectAttemptsRef.current += 1;
      const attempt = reconnectAttemptsRef.current;
      const goAway = reason === 'go-away';

      // Invalidate the old socket immediately; its remaining events are stale.
      connGenRef.current += 1;
      const gen = connGenRef.current;
      const stale = sessionRef.current;
      sessionRef.current = null;
      stale?.close();

      setStatus('connecting');
      setStatusNote(
        goAway
          ? 'Refreshing the live session…'
          : `Reconnecting… (attempt ${attempt} of ${MAX_RECONNECT_ATTEMPTS})`,
      );

      const delay = goAway ? 250 : Math.min(RECONNECT_BACKOFF_MS * attempt, 2500);
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
      }
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        void (async () => {
          if (!startedRef.current || connGenRef.current !== gen) return;
          const baseModel = modelRef.current ?? LIVE_MODELS[0];
          const handle = resumeHandleRef.current;
          const liveNote = goAway ? 'Live — session refreshed' : 'Live — reconnected';
          let lastError: unknown = null;

          const commit = (session: LiveSessionHandle, model: string) => {
            if (!startedRef.current || connGenRef.current !== gen) {
              session.close();
              return;
            }
            sessionRef.current = session;
            activeModelRef.current = model;
            // The old socket may have dropped mid-reply before turn-complete,
            // which would otherwise leave the mic held on the new session.
            micHeldRef.current = false;
            micAccRef.current = new Uint8Array(0);
            liveSinceRef.current = Date.now();
            reconnectingRef.current = false;
            reconnectAttemptsRef.current = 0;
            setStatus('live');
            setStatusNote(liveNote);
          };

          if (handle) {
            const resumeModel = activeModelRef.current ?? baseModel;
            try {
              const session = await dial(apiKey, resumeModel, handle, gen);
              if (!startedRef.current || connGenRef.current !== gen) {
                session.close();
                return;
              }
              commit(session, resumeModel);
              return;
            } catch (error) {
              if (!startedRef.current || connGenRef.current !== gen) return;
              const message = error instanceof Error ? error.message : String(error);
              if (FATAL_CONNECT_ERROR.test(message)) {
                teardown('error', message);
                return;
              }
              lastError = error;
              pushEvent(`resume failed (${message}); starting a fresh session`);
              // The handle may have expired (evicted after an hour) or the
              // model may be gone; start over rather than retrying it.
              resumeHandleRef.current = null;
            }
          }

          const candidates = [
            baseModel,
            ...LIVE_MODELS.filter((model) => model !== baseModel),
          ];
          for (const model of candidates) {
            if (!startedRef.current || connGenRef.current !== gen) return;
            try {
              const session = await dial(apiKey, model, null, gen);
              commit(session, model);
              if (connGenRef.current !== gen) return;
              return;
            } catch (error) {
              lastError = error;
              const message = error instanceof Error ? error.message : String(error);
              // A bad key or dead network fails every model the same way; show
              // it directly instead of cycling through the fallback list.
              if (FATAL_CONNECT_ERROR.test(message)) {
                teardown('error', message);
                return;
              }
              pushEvent(`model ${model} unavailable (${message}); trying next`);
            }
          }

          if (!startedRef.current || connGenRef.current !== gen) return;
          const detail =
            lastError instanceof Error ? lastError.message : String(lastError ?? 'connection failed');
          pushEvent(`reconnect attempt ${attempt} failed (${detail})`);
          reconnectingRef.current = false;
          // Next pass re-reads the attempt counter and either schedules another
          // backoff or tears down once the budget is spent.
          reconnectRef.current('retry');
        })();
      }, delay);
    },
    [dial, pushEvent, teardown],
  );

  useEffect(() => {
    reconnectRef.current = reconnect;
  }, [reconnect]);

  const stop = useCallback(() => {
    teardown('idle', 'Stopped');
  }, [teardown]);

  /** Cuts off the current model turn and hands the mic back to the user. */
  const stopSpeaking = useCallback(() => {
    stopPlayback();
    micHeldRef.current = false;
    micAccRef.current = new Uint8Array(0);
    pushEvent('model stopped by user');
  }, [pushEvent, stopPlayback]);

  const start = useCallback(async (apiKey: string): Promise<string | null> => {
    if (startedRef.current) return 'A Live Talk session is already starting or active.';
    if (IS_WEB) {
      const message = 'Live Talk needs the Android or iOS app — open Eeshara on your phone to use voice.';
      setStatus('error');
      setStatusNote(message);
      return message;
    }
    setStatus('connecting');
    setStatusNote('Connecting to the Live API…');
    setLines([]);
    setSpeaking(false);
    setMuted(false);
    mutedRef.current = false;
    micHeldRef.current = false;
    micAccRef.current = new Uint8Array(0);
    startedRef.current = true;
    reconnectAttemptsRef.current = 0;
    reconnectingRef.current = false;
    resumeHandleRef.current = null;
    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    const gen = (connGenRef.current += 1);

    try {
      if (!apiKey.trim()) {
        throw new Error('Add a Gemini API key in ☰ → API keys first.');
      }
      // The playback module is required lazily — deliberately NOT import():
      // Expo's async-require runtime evaluates dynamic-import graphs eagerly,
      // which crashed the whole route in Expo Go even through try/catch. An
      // inline `require` stays lazy in Metro.
      //
      // react-native-audio-api throws while its module factory evaluates when
      // the native AudioAPIModule is missing (Expo Go, or a dev build made
      // before the package was added). Metro reports a module-factory throw as
      // a fatal error before try/catch can see it, so check the native module
      // registry first and never evaluate the package when it is absent.
      let hasNativeAudioModule = false;
      try {
        hasNativeAudioModule = Boolean(TurboModuleRegistry.get('AudioAPIModule'));
      } catch {
        hasNativeAudioModule = false;
      }
      let playbackCtor: (new () => AudioContext) | null = null;
      if (hasNativeAudioModule) {
        try {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const mod = require('react-native-audio-api') as {
            AudioContext?: new () => AudioContext;
          };
          playbackCtor = mod?.AudioContext ?? null;
        } catch (error) {
          console.log(
            '[live] react-native-audio-api unavailable:',
            error instanceof Error ? error.message : error,
          );
        }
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

      const trimmedKey = apiKey.trim();
      apiKeyRef.current = trimmedKey;
      const preferredModel = modelRef.current ?? LIVE_MODELS[0];
      const candidates = [
        preferredModel,
        ...LIVE_MODELS.filter((model) => model !== preferredModel),
      ];
      let session: LiveSessionHandle | null = null;
      let connectedModel: string | null = null;
      let lastError: unknown = null;
      for (const model of candidates) {
        try {
          const candidate = await dial(trimmedKey, model, null, gen);
          if (!startedRef.current || connGenRef.current !== gen) {
            candidate.close();
            return null;
          }
          session = candidate;
          connectedModel = model;
          break;
        } catch (error) {
          lastError = error;
          const message = error instanceof Error ? error.message : String(error);
          if (!startedRef.current || connGenRef.current !== gen) return null;
          if (FATAL_CONNECT_ERROR.test(message)) throw error;
          pushEvent(`model ${model} unavailable (${message}); trying next`);
        }
      }
      if (!session || !connectedModel) {
        throw lastError ?? new Error('No Gemini Live model accepted the connection.');
      }
      sessionRef.current = session;
      activeModelRef.current = connectedModel;

      await stream.start();
      if (!startedRef.current || connGenRef.current !== gen) {
        return null;
      }
      liveSinceRef.current = Date.now();
      setStatus('live');
      setStatusNote('Live — start talking (headphones avoid echo)');
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      teardown('error', message);
      return message;
    }
  }, [dial, pushEvent, stream, teardown]);

  const sendText = useCallback((text: string) => {
    const trimmed = text.trim();
    const session = sessionRef.current;
    if (!trimmed || !session) return;
    appendLine('you', trimmed);
    session.sendText(trimmed);
  }, [appendLine]);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    if (next) {
      micAccRef.current = new Uint8Array(0);
      sessionRef.current?.sendAudioStreamEnd();
      pushEvent('mic muted');
    } else {
      pushEvent('mic unmuted');
    }
  }, [pushEvent]);

  // Leaving the screen tears everything down and cancels any pending retry.
  useEffect(
    () => () => {
      startedRef.current = false;
      reconnectingRef.current = false;
      connGenRef.current += 1;
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      apiKeyRef.current = '';
      sessionRef.current?.close();
      sessionRef.current = null;
      activeModelRef.current = null;
      resumeHandleRef.current = null;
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
    stopSpeaking,
    sendText,
    toggleMute,
  };
}
