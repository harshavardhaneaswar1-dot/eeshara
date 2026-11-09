import CryptoJS from 'crypto-js';
import { File } from 'expo-file-system';

import { getKeyRing, saveActiveSlot } from '@/state/api-keys';
import { GEMINI_MODELS } from '@/state/model-choice';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const REQUEST_TIMEOUT_MS = 45_000;
/** Gemini inline data is capped at ~20 MB; a 60-second voice note is far smaller. */
const MAX_AUDIO_BYTES = 18 * 1024 * 1024;
const MAX_TRANSCRIPT_CHARS = 4_000;

const TRANSCRIBE_PROMPT =
  'You are a speech transcription engine. Transcribe the attached audio exactly as spoken.\n' +
  'Rules:\n' +
  '- Output only the transcript, using normal punctuation.\n' +
  '- Keep the speaker’s original language and script; never translate.\n' +
  '- Do not add commentary, speaker labels, timestamps, or surrounding quotation marks.\n' +
  '- If the clip contains only silence or noise, output nothing at all.';

type GeminiPart = { text?: string; thought?: boolean };
type GeminiResponse = {
  candidates?: {
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
};

function audioMimeType(uri: string): string {
  const path = uri.split('?')[0]?.toLowerCase() ?? '';
  if (path.endsWith('.caf')) return 'audio/x-caf';
  if (path.endsWith('.wav')) return 'audio/wav';
  if (path.endsWith('.3gp')) return 'audio/3gpp';
  if (path.endsWith('.mp3')) return 'audio/mp3';
  if (path.endsWith('.ogg') || path.endsWith('.opus')) return 'audio/ogg';
  // RecordingPresets.HIGH_QUALITY writes AAC in an MP4 container on both
  // platforms, so the URI normally ends in .m4a.
  return 'audio/mp4';
}

function base64(buffer: ArrayBuffer): string {
  return CryptoJS.enc.Base64.stringify(
    CryptoJS.lib.WordArray.create(new Uint8Array(buffer)),
  );
}

function cleanTranscript(raw: string): string {
  let text = raw.trim();
  if (text.startsWith('```') && text.endsWith('```')) {
    text = text.slice(3, -3).trim();
  }
  text = text.replace(/^(?:transcript|transcription)\s*:\s*/i, '').trim();
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) ||
      (text.startsWith('“') && text.endsWith('”')))
  ) {
    text = text.slice(1, -1).trim();
  }
  return text.replace(/\n{3,}/g, '\n\n').slice(0, MAX_TRANSCRIPT_CHARS);
}

function readTranscript(data: GeminiResponse): string {
  if (data.promptFeedback?.blockReason) {
    throw new Error('That recording could not be transcribed. Try again.');
  }
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  return cleanTranscript(
    parts
      .filter((part) => part.thought !== true)
      .map((part) => part.text ?? '')
      .join(' '),
  );
}

async function postAudio(args: {
  key: string;
  model: string;
  base64Audio: string;
  mimeType: string;
  signal?: AbortSignal;
}): Promise<GeminiResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const abort = () => controller.abort();
  args.signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch(
      `${GEMINI_BASE}/${args.model}:generateContent?key=${encodeURIComponent(args.key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: TRANSCRIBE_PROMPT },
                {
                  inline_data: {
                    mime_type: args.mimeType,
                    data: args.base64Audio,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 2048,
            thinkingConfig: { thinkingLevel: 'minimal' },
          },
        }),
        signal: controller.signal,
      },
    );
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(
        `Transcription failed (${response.status})${detail ? `: ${detail.slice(0, 160)}` : ''}`,
      );
    }
    return (await response.json()) as GeminiResponse;
  } finally {
    clearTimeout(timeout);
    args.signal?.removeEventListener('abort', abort);
  }
}

/**
 * Sends one short recording to Gemini as inline audio and returns the spoken
 * text. Keys are tried in ring order, then the second free model, so a spent
 * daily quota on one key does not disable voice input for the whole app.
 */
export async function transcribeAudio(
  uri: string,
  options: { signal?: AbortSignal } = {},
): Promise<string> {
  const ring = await getKeyRing('gemini');
  const keys = ring.keys
    .map((key, index) => ({ key, slot: index + 1 }))
    .filter((entry): entry is { key: string; slot: number } => Boolean(entry.key));
  if (keys.length === 0) {
    throw new Error('Voice input needs a Gemini API key. Add one in ☰ → API keys.');
  }

  const file = new File(uri);
  if (!file.exists) throw new Error('The recording could not be found.');
  if (typeof file.size === 'number' && file.size > MAX_AUDIO_BYTES) {
    throw new Error('That recording is too long to transcribe.');
  }
  const buffer = await file.arrayBuffer();
  if (buffer.byteLength === 0) throw new Error('The recording is empty.');
  if (buffer.byteLength > MAX_AUDIO_BYTES) {
    throw new Error('That recording is too long to transcribe.');
  }

  const base64Audio = base64(buffer);
  const mimeType = audioMimeType(uri);
  const orderedKeys = [
    ...keys.filter((entry) => entry.slot >= ring.activeSlot),
    ...keys.filter((entry) => entry.slot < ring.activeSlot),
  ];
  const models = GEMINI_MODELS.flatMap((model) => (model.apiModel ? [model.apiModel] : []));
  let lastError: unknown = null;

  for (const model of models) {
    for (const entry of orderedKeys) {
      if (options.signal?.aborted) throw new Error('Transcription cancelled.');
      try {
        const data = await postAudio({
          key: entry.key,
          model,
          base64Audio,
          mimeType,
          signal: options.signal,
        });
        saveActiveSlot('gemini', entry.slot).catch(() => undefined);
        return readTranscript(data);
      } catch (error) {
        if (options.signal?.aborted) throw new Error('Transcription cancelled.');
        lastError = error;
      }
    }
  }

  throw new Error(
    lastError instanceof Error
      ? lastError.message
      : 'Voice input could not reach Gemini. Check your connection and try again.',
  );
}
