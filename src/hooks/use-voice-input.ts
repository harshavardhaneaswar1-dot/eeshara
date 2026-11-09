import {
  getRecordingPermissionsAsync,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';

import { transcribeAudio } from '@/api/transcribe';

/** Keep one voice note short enough to transcribe inline and cheaply. */
const MAX_RECORDING_MS = 60_000;

type VoiceInputOptions = {
  /** Transcript to place in the composer. Never sent automatically. */
  onTranscript: (text: string) => void;
  onError?: (message: string) => void;
  /** Pause music for the recording; return true when it was actually playing. */
  pausePlayback?: () => boolean;
  /** Resume music after recording if pausePlayback returned true. */
  resumePlayback?: () => void;
};

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'Voice input failed. Check your connection and try again.';
}

/**
 * Records a short native voice note, pauses music around the microphone, then
 * transcribes the clip with Gemini. The recording file is deleted after use.
 */
export function useVoiceInput(options: VoiceInputOptions) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder, 200);
  const [starting, setStarting] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);
  const recordingRef = useRef(false);
  const stoppingRef = useRef(false);
  const pausedByUsRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  /** Undo the microphone audio session and put the music back exactly once. */
  const restoreAfterRecording = useCallback(async () => {
    clearTimer();
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMix',
    }).catch(() => undefined);
    if (!pausedByUsRef.current) return;
    pausedByUsRef.current = false;
    optionsRef.current.resumePlayback?.();
  }, []);

  const removeFile = (uri: string | null) => {
    if (!uri) return;
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch {
      // Cache cleanup is best-effort.
    }
  };

  const stop = useCallback(async () => {
    if (stoppingRef.current || !recordingRef.current) return;
    stoppingRef.current = true;
    recordingRef.current = false;
    clearTimer();
    setRecording(false);

    let uri: string | null = null;
    try {
      await recorder.stop();
      uri = recorder.uri;
    } catch (error) {
      await restoreAfterRecording();
      if (mountedRef.current) optionsRef.current.onError?.(errorMessage(error));
      stoppingRef.current = false;
      return;
    }

    // Music can come back as soon as the microphone closes; transcription is
    // a network step and does not need the player paused.
    await restoreAfterRecording();
    if (!uri) {
      if (mountedRef.current) {
        optionsRef.current.onError?.('The recording could not be saved. Try again.');
      }
      stoppingRef.current = false;
      return;
    }

    setTranscribing(true);
    try {
      const transcript = await transcribeAudio(uri);
      if (!mountedRef.current) return;
      const text = transcript.trim();
      if (text) optionsRef.current.onTranscript(text);
      else optionsRef.current.onError?.('No speech was detected in that recording.');
    } catch (error) {
      if (mountedRef.current) optionsRef.current.onError?.(errorMessage(error));
    } finally {
      removeFile(uri);
      if (mountedRef.current) setTranscribing(false);
      stoppingRef.current = false;
    }
  }, [recorder, restoreAfterRecording]);

  const stopRef = useRef(stop);
  useEffect(() => {
    stopRef.current = stop;
  }, [stop]);

  const start = useCallback(async () => {
    if (starting || recordingRef.current || transcribing || stoppingRef.current) return;
    setStarting(true);
    try {
      let permission = await getRecordingPermissionsAsync();
      if (!permission.granted) permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        if (mountedRef.current) {
          optionsRef.current.onError?.(
            'Microphone access is off. Enable it in Settings to use voice input.',
          );
        }
        return;
      }

      pausedByUsRef.current = optionsRef.current.pausePlayback?.() ?? false;
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        interruptionMode: 'doNotMix',
      });
      await recorder.prepareToRecordAsync();
      recorder.record();
      recordingRef.current = true;
      if (mountedRef.current) setRecording(true);
      clearTimer();
      timerRef.current = setTimeout(() => {
        void stopRef.current();
      }, MAX_RECORDING_MS);
    } catch (error) {
      recordingRef.current = false;
      await restoreAfterRecording();
      if (mountedRef.current) optionsRef.current.onError?.(errorMessage(error));
    } finally {
      if (mountedRef.current) setStarting(false);
    }
  }, [recorder, restoreAfterRecording, starting, transcribing]);

  const toggle = useCallback(async () => {
    if (recordingRef.current) await stop();
    else await start();
  }, [start, stop]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
      const wasRecording = recordingRef.current;
      recordingRef.current = false;
      if (wasRecording) void recorder.stop().catch(() => undefined);
      if (wasRecording || pausedByUsRef.current) void restoreAfterRecording();
    };
  }, [recorder, restoreAfterRecording]);

  return {
    starting,
    recording,
    transcribing,
    /** Elapsed recording time, or 0 once the clip is closed. */
    durationMs: recording ? recorderState.durationMillis : 0,
    maxDurationMs: MAX_RECORDING_MS,
    start,
    stop,
    toggle,
  };
}
