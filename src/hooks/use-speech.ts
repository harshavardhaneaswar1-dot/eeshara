import * as Speech from 'expo-speech';
import { useCallback, useEffect, useRef, useState } from 'react';

import { getLanguage, type LanguageCode } from '@/state/preferences';

/** BCP-47 tags so the device picks a voice that matches the app language. */
const SPEECH_LANGUAGE: Record<LanguageCode, string> = {
  te: 'te-IN',
  hi: 'hi-IN',
  ta: 'ta-IN',
  en: 'en-IN',
};

/** Comfortably under platform TTS limits and gives natural pause points. */
const MAX_CHUNK_CHARS = 700;

type UseSpeechOptions = {
  /** Called once when reading begins, before the first word. */
  onStart?: () => void;
  /** Called once when reading ends, is stopped, or fails. */
  onEnd?: () => void;
};

function speechLanguage(): string {
  return SPEECH_LANGUAGE[getLanguage()] ?? 'en-IN';
}

/**
 * Turns rendered Markdown into something worth hearing: no fences or markers,
 * links reduced to their labels, and table rows read as comma-separated cells.
 * Code blocks are skipped — reading brace soup helps nobody.
 */
export function sanitizeForSpeech(markdown: string): string {
  let text = markdown;
  text = text.replace(/```[\s\S]*?```/g, ' ');
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  text = text.replace(/https?:\/\/\S+/g, 'link');
  text = text.replace(/^#{1,6}\s+/gm, '');
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  text = text.replace(/__([^_]+)__/g, '$1');
  text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2');
  text = text.replace(/(^|[^_\w])_([^_\n]+)_/g, '$1$2');
  text = text.replace(/~~([^~]+)~~/g, '$1');
  text = text.replace(/^\s*[-*+]\s+/gm, '');
  text = text.replace(/^\s*\d+[.)]\s+/gm, '');
  text = text.replace(/^\s*>\s?/gm, '');
  // Drop the |---|:--:| separator row, then read data rows as a sentence.
  text = text.replace(/^\s*\|(?:\s*:?-{2,}:?\s*\|)+\s*$/gm, '');
  text = text.replace(/^\s*\|(.+)\|\s*$/gm, (_match: string, inner: string) =>
    inner
      .split('|')
      .map((cell) => cell.trim())
      .filter(Boolean)
      .join(', '),
  );
  text = text.replace(/^\s*[-*_]{3,}\s*$/gm, '');
  text = text.replace(/<[^>]+>/g, ' ');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text.replace(/[ \t]+/g, ' ').trim();
}

/** Split at sentence or line breaks near the limit, never mid-word if possible. */
function chunkForSpeech(text: string, limit = MAX_CHUNK_CHARS): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    let cut = -1;
    for (const mark of ['. ', '! ', '? ', '। ', '.\n', '!\n', '?\n', '\n\n', '\n']) {
      const index = window.lastIndexOf(mark);
      if (index >= 0) cut = Math.max(cut, index + mark.length - 1);
    }
    if (cut < limit * 0.35) {
      const space = window.lastIndexOf(' ');
      cut = space >= limit * 0.35 ? space : limit - 1;
    }
    const chunk = rest.slice(0, cut + 1).trim();
    if (chunk) chunks.push(chunk);
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

/**
 * Read-aloud with a stable "which message is speaking" key. Chunks are queued
 * one at a time so Stop interrupts the whole reply, not just the current line.
 */
export function useSpeech(options: UseSpeechOptions = {}) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const activeKeyRef = useRef<string | null>(null);
  const sessionRef = useRef(0);
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  const finish = useCallback((token: number) => {
    if (sessionRef.current !== token) return;
    sessionRef.current += 1;
    activeKeyRef.current = null;
    setActiveKey(null);
    optionsRef.current.onEnd?.();
  }, []);

  const stop = useCallback(() => {
    if (activeKeyRef.current === null) return;
    sessionRef.current += 1;
    activeKeyRef.current = null;
    setActiveKey(null);
    void Speech.stop().catch(() => undefined);
    optionsRef.current.onEnd?.();
  }, []);

  const speak = useCallback(
    async (key: string, text: string) => {
      const cleaned = sanitizeForSpeech(text);
      const chunks = chunkForSpeech(cleaned);
      if (chunks.length === 0) return;

      const wasSpeaking = activeKeyRef.current !== null;
      sessionRef.current += 1;
      const token = sessionRef.current;
      activeKeyRef.current = key;
      setActiveKey(key);
      if (!wasSpeaking) optionsRef.current.onStart?.();
      // Switching replies keeps the same reading session: stop the old
      // utterance without firing onEnd and resuming the music in between.
      if (wasSpeaking) await Speech.stop().catch(() => undefined);
      if (sessionRef.current !== token) return;

      const speakChunk = (index: number) => {
        if (sessionRef.current !== token) return;
        const chunk = chunks[index];
        if (!chunk) {
          finish(token);
          return;
        }
        try {
          Speech.speak(chunk, {
            language: speechLanguage(),
            rate: 1,
            pitch: 1,
            onDone: () => {
              if (sessionRef.current !== token) return;
              if (index + 1 < chunks.length) speakChunk(index + 1);
              else finish(token);
            },
            onStopped: () => finish(token),
            onError: () => finish(token),
          });
        } catch {
          finish(token);
        }
      };
      speakChunk(0);
    },
    [finish],
  );

  const toggle = useCallback(
    (key: string, text: string) => {
      if (activeKeyRef.current === key) stop();
      else void speak(key, text);
    },
    [speak, stop],
  );

  // Leaving the screen must not leave the device talking to an empty room.
  // Ending the session also lets the host restore music that was paused.
  useEffect(
    () => () => {
      if (activeKeyRef.current === null) return;
      sessionRef.current += 1;
      activeKeyRef.current = null;
      void Speech.stop().catch(() => undefined);
      optionsRef.current.onEnd?.();
    },
    [],
  );

  return { activeKey, speaking: activeKey !== null, speak, stop, toggle };
}
