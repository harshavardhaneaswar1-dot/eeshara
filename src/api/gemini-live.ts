/**
 * Gemini Live API client over a plain WebSocket.
 *
 * Uses the v1beta `BidiGenerateContent` endpoint directly instead of the
 * `@google/genai` SDK: the SDK pulls Node polyfills that are awkward inside
 * React Native, while the wire protocol here is four small JSON messages.
 *
 * Speech pipeline (same shape as the validated web prototype):
 *   mic PCM16 (16 kHz) → base64 → `realtimeInput`
 *   model replies in PCM16 (24 kHz) chunks → `react-native-audio-api` playback
 *   captions arrive as input/output transcription; tool calls round-trip as
 *   `toolCall` → handler → `toolResponse`.
 *
 * Protobuf-JSON accepts both camelCase and snake_case field names; everything
 * is sent camelCase because the server replies in camelCase.
 */
import CryptoJS from 'crypto-js';

const LIVE_WS_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

/** Models known to work with the Live endpoint; the list is overridable per call. */
export const LIVE_MODELS = [
  // Current GA conversational voice model (primary).
  'gemini-3.8-live',
  // GA compatibility fallback; Google lists retirement no earlier than 2027-03-31.
  'gemini-live-2.5-flash-native-audio',
] as const;

/** Prebuilt voice names the API accepts (null/empty → server picks). */
export const LIVE_VOICES = ['Auto', 'Zephyr', 'Charon', 'Aoede', 'Puck'] as const;

/**
 * Voice-specific system instruction. Mirrors the web prototype's rules —
 * short spoken replies, interruption-friendly, language-following — plus the
 * music-assistant identity so the tool descriptions land in context.
 */
export const VOICE_SYSTEM_PROMPT =
  'You are eeshara, a voice assistant inside a music app. You can search the ' +
  'catalog, play and queue songs, control playback and read the player state ' +
  'with your tools — prefer them over describing what you cannot do. Keep every ' +
  'spoken reply to 1-3 short sentences: this is a live voice chat, not text. ' +
  'Never use Markdown, lists or links — your words are spoken aloud. The user ' +
  'may interrupt you at any time; if interrupted, listen and answer what they ' +
  'asked next. Reply in the language the user speaks.';

/** One function the model may call mid-conversation. */
export type LiveToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
};

/** A completed tool result, mirrored back to the model. */
export type LiveToolResponse = {
  id: string;
  name: string;
  response: Record<string, unknown>;
};

/**
 * Everything the server can send, flattened into a discriminated union so the
 * session hook never touches raw wire shapes.
 */
export type LiveServerEvent =
  | { type: 'setup-complete' }
  | { type: 'audio'; base64: string }
  | { type: 'interrupted' }
  | { type: 'input-transcript'; text: string }
  | { type: 'output-transcript'; text: string }
  | { type: 'turn-complete' }
  | { type: 'tool-call'; calls: LiveToolCall[] }
  | { type: 'go-away'; timeLeft?: number };

export type LiveSessionOptions = {
  apiKey: string;
  model: string;
  /** Prebuilt voice name, or null/'' for the server default. */
  voice: string | null;
  systemInstruction: string;
  onOpen: () => void;
  onEvent: (event: LiveServerEvent) => void;
  onClose: (info: { code: number; reason: string }) => void;
  onError: (message: string) => void;
};

export type LiveSessionHandle = {
  /** Streams one base64 PCM16 chunk (mic side). */
  sendAudioChunk: (base64: string, sampleRate: number) => void;
  /** Marks the user's spoken turn as over (VAD assist). */
  sendAudioStreamEnd: () => void;
  /** Types a text turn; the model still answers by voice. */
  sendText: (text: string) => void;
  sendToolResponses: (responses: LiveToolResponse[]) => void;
  close: () => void;
};

/** ArrayBuffer of PCM16 little-endian → base64 (the app's proven CryptoJS path). */
export function encodePcm16Base64(buffer: ArrayBuffer): string {
  return CryptoJS.enc.Base64.stringify(CryptoJS.lib.WordArray.create(new Uint8Array(buffer)));
}

/**
 * Base64 PCM16 (24 kHz, mono) → Float32 samples for playback buffers.
 * Gemini's inline audio is always signed 16-bit little-endian. The return is
 * an ArrayBuffer-backed view, which is what `copyToChannel` requires.
 */
export function decodePcm16ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const bytes = CryptoJS.enc.Base64.parse(base64);
  // WordArray words are big-endian 32-bit; rebuild little-endian bytes.
  const words = bytes.words;
  const sigBytes = bytes.sigBytes;
  const out = new Float32Array(Math.floor(sigBytes / 2));
  let byteIndex = 0;
  for (let i = 0; i < out.length; i++) {
    const lo = byteAt(words, sigBytes, byteIndex);
    const hi = byteAt(words, sigBytes, byteIndex + 1);
    const sample = (hi << 8) | lo;
    out[i] = (sample << 16) >> 16; // sign-extend 16-bit
    out[i] /= 32768;
    byteIndex += 2;
  }
  return out;
}

function byteAt(words: number[], sigBytes: number, index: number): number {
  if (index >= sigBytes) return 0;
  const word = words[index >>> 2] ?? 0;
  const shift = 24 - (index % 4) * 8; // big-endian within each word
  return (word >>> shift) & 0xff;
}

/** Music tools exposed to Gemini Live; each maps to a real app-store action. */
function buildVoiceToolDeclarations() {
  return [
    {
      name: 'search_music',
      description: 'Search the app catalog (JioSaavn and YouTube) for playable songs. Returns titles, artists and direct URLs. Use a returned URL with play_music or queue_music. Never invent URLs.',
      parameters: { type: 'OBJECT', properties: { query: { type: 'STRING', description: 'Song, artist, album or mood.' }, limit: { type: 'INTEGER', description: '1 to 8 results.' } }, required: ['query'] },
    },
    {
      name: 'search_youtube',
      description: 'Search YouTube specifically when the app catalog does not find the requested song or the user explicitly asks for YouTube. Returns playable watch URLs. Never invent URLs.',
      parameters: { type: 'OBJECT', properties: { query: { type: 'STRING' }, limit: { type: 'INTEGER' } }, required: ['query'] },
    },
    {
      name: 'movie_songs',
      description: 'Find a movie soundtrack album and its songs in the user’s configured language. Use for film soundtrack requests before a general song search. Returns song titles and playable URLs.',
      parameters: { type: 'OBJECT', properties: { movie: { type: 'STRING' }, limit: { type: 'INTEGER' } }, required: ['movie'] },
    },
    {
      name: 'play_music',
      description: 'Play one song or a remote album/playlist from a direct JioSaavn or YouTube URL. Search first if the user has not provided a link.',
      parameters: { type: 'OBJECT', properties: { url: { type: 'STRING', description: 'Direct song, album or playlist URL.' } }, required: ['url'] },
    },
    {
      name: 'play_playlist',
      description: 'Play a playlist saved in the user library. First use get_library with section playlists if you need to discover its name. Pass its exact or partial title or id.',
      parameters: { type: 'OBJECT', properties: { playlist: { type: 'STRING', description: 'Saved playlist title or id.' } }, required: ['playlist'] },
    },
    {
      name: 'queue_music',
      description: 'Add a song, album or playlist from a direct JioSaavn/YouTube URL to the current queue without replacing the current song. position next inserts after current; end appends.',
      parameters: { type: 'OBJECT', properties: { url: { type: 'STRING', description: 'Direct song, album or playlist URL.' }, position: { type: 'STRING', enum: ['next', 'end'] } }, required: ['url'] },
    },
    {
      name: 'control_playback',
      description: 'Control playback. Actions: pause, resume, next, previous, seek (absolute seconds), volume (0 to 1), remove (upcoming song title), clear_queue. Clearing queue requires user confirmation.',
      parameters: { type: 'OBJECT', properties: { action: { type: 'STRING', enum: ['pause','resume','next','previous','seek','volume','remove','clear_queue'] }, seconds: { type: 'NUMBER' }, level: { type: 'NUMBER' }, title: { type: 'STRING', description: 'Upcoming song title for remove.' } }, required: ['action'] },
    },
    {
      name: 'get_music_state',
      description: 'Read the actual current song, playback status, position, full queue in pages, shuffle and repeat. Use this before answering questions about what is playing or queued.',
      parameters: { type: 'OBJECT', properties: { offset: { type: 'INTEGER', description: 'Queue offset, default 0.' }, limit: { type: 'INTEGER', description: 'Rows to return, 1 to 200; default 120.' } } },
    },
    {
      name: 'get_lyrics',
      description: 'Fetch lyrics for the current song, or for a song from a direct JioSaavn/YouTube URL. Omit url for the current song. Returns lyric text and source.',
      parameters: { type: 'OBJECT', properties: { url: { type: 'STRING', description: 'Optional direct song URL.' } } },
    },
    {
      name: 'get_library',
      description: 'Read the user’s real saved library: playlists, favorites, downloads, listening history, most-played tracks and listening stats. Sections: overview, playlists, favorites, downloads, history, top, stats.',
      parameters: { type: 'OBJECT', properties: { section: { type: 'STRING', enum: ['overview','playlists','favorites','downloads','history','top','stats'] }, limit: { type: 'INTEGER', description: 'Maximum rows, 1 to 50.' } } },
    },
    {
      name: 'update_library',
      description: 'Favorite or unfavorite the current song or a song URL, download it for offline listening, or remove its existing download. Removing a download asks for confirmation. Actions: favorite, unfavorite, download, remove_download.',
      parameters: { type: 'OBJECT', properties: { action: { type: 'STRING', enum: ['favorite','unfavorite','download','remove_download'] }, url: { type: 'STRING', description: 'Optional direct song URL; omit for current song.' } }, required: ['action'] },
    },
    {
      name: 'manage_playlist',
      description: 'Create, rename, delete, or edit saved playlists. Actions: create (title, optional urls/source), rename (playlist and title), delete (playlist), add_tracks (playlist and urls/source), remove_track (playlist and one song URL). Delete requires user confirmation. sources: favorites, downloads, history, top.',
      parameters: { type: 'OBJECT', properties: { action: { type: 'STRING', enum: ['create','rename','delete','add_tracks','remove_track'] }, playlist: { type: 'STRING' }, title: { type: 'STRING' }, urls: { type: 'ARRAY', items: { type: 'STRING' } }, source: { type: 'STRING', enum: ['favorites','downloads','history','top'] } }, required: ['action'] },
    },
    {
      name: 'merge_playlists',
      description: 'Combine two or more saved playlists into a new custom playlist. Originals are kept. Provide playlist titles or ids and an optional new title.',
      parameters: { type: 'OBJECT', properties: { playlists: { type: 'ARRAY', items: { type: 'STRING' } }, title: { type: 'STRING' } }, required: ['playlists'] },
    },
    {
      name: 'set_sleep_timer',
      description: 'Set a sleep timer, stop at end of current song, or clear the timer. Actions: set (minutes 1 to 480), end_of_track, off.',
      parameters: { type: 'OBJECT', properties: { action: { type: 'STRING', enum: ['set','end_of_track','off'] }, minutes: { type: 'INTEGER' } }, required: ['action'] },
    },
  ];
}

/** Typed access to the slice of every server message this client handles. */
type WireMessage = {
  setupComplete?: unknown;
  serverContent?: {
    interrupted?: boolean;
    turnComplete?: boolean;
    modelTurn?: {
      parts?: { inlineData?: { mimeType?: string; data?: string } }[];
    };
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
  };
  toolCall?: {
    functionCalls?: { id?: unknown; name?: unknown; args?: unknown }[];
  };
  goAway?: { timeLeft?: string };
  error?: { message?: string; code?: number };
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

/** Opens the WebSocket, performs the setup handshake, returns a live handle. */
export function connectLiveSession(options: LiveSessionOptions): Promise<LiveSessionHandle> {
  return new Promise<LiveSessionHandle>((resolve, reject) => {
    let promiseSettled = false;
    let setupComplete = false;
    let setupTimer: ReturnType<typeof setTimeout> | null = null;
    const url = `${LIVE_WS_URL}?key=${encodeURIComponent(options.apiKey)}`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }

    const clearSetupTimer = () => {
      if (setupTimer !== null) {
        clearTimeout(setupTimer);
        setupTimer = null;
      }
    };

    const closeSocket = (code: number, reason: string) => {
      try {
        if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) {
          ws.close(code, reason);
        }
      } catch {
        // The native socket may already be closing.
      }
    };

    const fail = (message: string) => {
      if (promiseSettled) return;
      promiseSettled = true;
      clearSetupTimer();
      closeSocket(1011, 'Live setup failed');
      reject(new Error(message));
    };

    const setupMessage = {
      setup: {
        model: `models/${options.model}`,
        generationConfig: {
          responseModalities: ['AUDIO'],
          ...(options.voice
            ? {
                speechConfig: {
                  voiceConfig: { prebuiltVoiceConfig: { voiceName: options.voice } },
                },
              }
            : {}),
        },
        systemInstruction: { parts: [{ text: options.systemInstruction }] },
        tools: [{ functionDeclarations: buildVoiceToolDeclarations() }],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
      },
    };

    // A socket can open successfully but never receive setupComplete. Bound
    // both the WebSocket handshake and the Gemini setup phase.
    setupTimer = setTimeout(() => {
      fail('Gemini Live connection timed out during setup. Check your network, API key, and model access, then retry.');
    }, 20000);

    ws.onopen = () => {
      try {
        ws.send(JSON.stringify(setupMessage));
        options.onOpen();
      } catch (error) {
        fail(error instanceof Error ? `Could not send Gemini setup: ${error.message}` : 'Could not send Gemini setup.');
      }
    };

    ws.onmessage = (raw: WebSocketMessageEvent) => {
      let msg: WireMessage;
      try {
        msg = JSON.parse(String(raw.data)) as WireMessage;
      } catch {
        return;
      }

      if (msg.setupComplete !== undefined) {
        if (!promiseSettled) {
          promiseSettled = true;
          setupComplete = true;
          clearSetupTimer();
          resolve(handle);
          options.onEvent({ type: 'setup-complete' });
        }
        return;
      }

      if (msg.error) {
        const detail = msg.error.message || 'Unknown Gemini Live API error';
        const message = `Gemini Live API error${msg.error.code ? ` (${msg.error.code})` : ''}: ${detail}`;
        if (!promiseSettled) {
          fail(message);
        } else {
          options.onError(message);
          closeSocket(1011, 'Gemini Live server error');
        }
        return;
      }

      const sc = msg.serverContent;
      if (sc) {
        if (sc.interrupted) options.onEvent({ type: 'interrupted' });
        for (const part of sc.modelTurn?.parts ?? []) {
          if (part.inlineData?.data) {
            options.onEvent({ type: 'audio', base64: part.inlineData.data });
          }
        }
        if (sc.inputTranscription?.text) {
          options.onEvent({ type: 'input-transcript', text: sc.inputTranscription.text });
        }
        if (sc.outputTranscription?.text) {
          options.onEvent({ type: 'output-transcript', text: sc.outputTranscription.text });
        }
        if (sc.turnComplete) options.onEvent({ type: 'turn-complete' });
      }

      const calls: LiveToolCall[] = [];
      for (const rawCall of msg.toolCall?.functionCalls ?? []) {
        const record = asRecord(rawCall);
        if (!record) continue;
        const name = typeof record.name === 'string' ? record.name : '';
        if (!name) continue;
        calls.push({
          id: typeof record.id === 'string' ? record.id : name,
          name,
          args: asRecord(record.args) ?? {},
        });
      }
      if (calls.length > 0) options.onEvent({ type: 'tool-call', calls });

      if (msg.goAway) {
        const seconds = Number(msg.goAway.timeLeft);
        options.onEvent({ type: 'go-away', ...(Number.isFinite(seconds) ? { timeLeft: seconds } : {}) });
      }
    };

    ws.onerror = () => {
      const message = 'Live socket error — check the API key, model access, and network.';
      if (!promiseSettled) fail(message);
      else {
        options.onError(message);
        closeSocket(1011, 'Live socket error');
      }
    };

    ws.onclose = (event: WebSocketCloseEvent) => {
      clearSetupTimer();
      if (!promiseSettled) {
        fail(event.reason || `Gemini Live socket closed before setup (code ${event.code}).`);
        return;
      }
      if (setupComplete) {
        options.onClose({ code: event.code ?? 1006, reason: event.reason ?? '' });
      }
    };

    const handle: LiveSessionHandle = {
      sendAudioChunk(base64, sampleRate) {
        if (ws.readyState !== WebSocket.OPEN) return;
        ws.send(JSON.stringify({
          realtimeInput: { audio: { data: base64, mimeType: `audio/pcm;rate=${sampleRate}` } },
        }));
      },
      sendAudioStreamEnd() {
        if (ws.readyState !== WebSocket.OPEN) return;
        ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      },
      sendText(text) {
        if (ws.readyState !== WebSocket.OPEN) return;
        ws.send(JSON.stringify({
          clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true },
        }));
      },
      sendToolResponses(responses) {
        if (ws.readyState !== WebSocket.OPEN || responses.length === 0) return;
        ws.send(JSON.stringify({
          toolResponse: {
            functionResponses: responses.map((item) => ({
              id: item.id, name: item.name, response: item.response,
            })),
          },
        }));
      },
      close() {
        clearSetupTimer();
        closeSocket(1000, 'client stop');
      },
    };
  });
}
