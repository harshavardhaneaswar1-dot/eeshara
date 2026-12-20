import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PressableScale } from '@/components/pressable-scale';
import { Button } from '@/components/ui';
import { fade, opacity, overlay, radius, spacing, type } from '@/constants/tokens';
import { recordError } from '@/state/diagnostics';
import { usePlayerActions } from '@/state/player';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';

type VideoModule = typeof import('expo-video');
type VideoPlayerStatus = import('expo-video').VideoPlayerStatus;
type BrightnessModule = typeof import('expo-brightness');
type ScreenOrientationModule = typeof import('expo-screen-orientation');

// These native modules are loaded lazily so the file viewer still opens in older
// standalone builds / Expo Go versions that don't ship them yet.
let Video: VideoModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  Video = require('expo-video') as VideoModule;
} catch {
  Video = null;
}

let Brightness: BrightnessModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  Brightness = require('expo-brightness') as BrightnessModule;
} catch {
  Brightness = null;
}

let ScreenOrientation: ScreenOrientationModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ScreenOrientation = require('expo-screen-orientation') as ScreenOrientationModule;
} catch {
  ScreenOrientation = null;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;
const MAX_VOLUME = 2;
const SNAP_STEP = 0.05;
const SWIPE_SPAN_FACTOR = 0.62;
const MIN_SWIPE_SPAN = 220;
const CONTROLS_HIDE_DELAY = 3500;
const HUD_HIDE_DELAY = 900;

// RN 0.88 dropped `StyleSheet.absoluteFillObject` from its types, so keep the
// fill inline instead of spreading a style registry entry.
const ABSOLUTE_FILL = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
} as const;

type HudKind = 'volume' | 'brightness' | 'zoom';
type HudState = { kind: HudKind; value: number };
type GestureMode = 'undecided' | 'brightness' | 'volume' | 'pinch' | 'ignored';
type GestureSession = {
  mode: GestureMode;
  startX: number;
  startBrightness: number;
  startVolume: number;
  pinchDistance: number;
  pinchBaseZoom: number;
  hapticStep: number;
};
type VideoPreviewProps = {
  uri: string;
  onOpenExternal: () => Promise<void>;
  /** Lets the parent viewer hide its header / relayout safe areas in landscape. */
  onLandscapeChange?: (landscape: boolean) => void;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const snapTo = (value: number, step: number) => Math.round(value / step) * step;

const snapVolume = (value: number) =>
  Math.round(clamp(snapTo(value, SNAP_STEP), 0, MAX_VOLUME) * 100) / 100;

const snapBrightness = (value: number) =>
  Math.round(clamp(snapTo(value, SNAP_STEP), 0, 1) * 100) / 100;

const snapZoom = (value: number) => Math.round(clamp(value, MIN_ZOOM, MAX_ZOOM) * 100) / 100;

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${minutes}:${String(secs).padStart(2, '0')}`;
}

function formatZoom(zoom: number): string {
  return `${zoom.toFixed(2).replace(/\.?0+$/, '')}×`;
}

export function VideoPreview({ uri, onOpenExternal, onLandscapeChange }: VideoPreviewProps) {
  if (!Video) {
    return <VideoUnavailable onOpenExternal={onOpenExternal} />;
  }
  return (
    <VideoPreviewPlayer
      uri={uri}
      onOpenExternal={onOpenExternal}
      onLandscapeChange={onLandscapeChange}
    />
  );
}

function VideoUnavailable({ onOpenExternal }: { onOpenExternal: () => Promise<void> }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(videoStylesFactory);
  return (
    <View style={styles.fallbackCenter}>
      <View style={styles.fallbackIcon}>
        <SymbolView
          name={{ ios: 'play.rectangle.fill', android: 'movie', web: 'movie' }}
          size={26}
          tintColor={tc.textSecondary}
        />
      </View>
      <Text style={styles.fallbackTitle}>Video player isn&apos;t in this build</Text>
      <Text style={styles.fallbackBody}>
        Install the latest Eeshara build to play videos here, or open this file in another app.
      </Text>
      <Button label="Open externally" onPress={() => void onOpenExternal()} style={styles.fallbackButton} />
    </View>
  );
}

function VideoPreviewPlayer({ uri, onOpenExternal, onLandscapeChange }: VideoPreviewProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(videoStylesFactory);
  const insets = useSafeAreaInsets();
  const { pause } = usePlayerActions();
  const { VideoView, useVideoPlayer } = Video!;

  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
    instance.timeUpdateEventInterval = 0.25;
    instance.volume = 1;
    instance.play();
  });

  const [status, setStatus] = useState<VideoPlayerStatus>(player.status);
  const [error, setError] = useState<string | null>(null);
  const [firstFrame, setFirstFrame] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [landscape, setLandscape] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [hud, setHud] = useState<HudState | null>(null);

  // Animated values are created once via lazy state (stable across renders).
  const [controlsOpacity] = useState(() => new Animated.Value(1));
  const [hudOpacity] = useState(() => new Animated.Value(0));

  const isPlayingRef = useRef(false);
  const endedRef = useRef(false);
  const durationRef = useRef(0);
  const volumeRef = useRef(1);
  const brightnessRef = useRef(0.5);
  const initialBrightnessRef = useRef(0.5);
  const brightnessTouchedRef = useRef(false);
  const zoomRef = useRef(1);
  const landscapeRef = useRef(false);
  const controlsVisibleRef = useRef(true);
  const stageSizeRef = useRef({ width: 0, height: 0 });
  const controlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Incremented on every HUD update so a stopped fade-out can never clear a newer HUD.
  const hudSeqRef = useRef(0);
  const onLandscapeChangeRef = useRef(onLandscapeChange);
  const gestureRef = useRef<GestureSession>({
    mode: 'ignored',
    startX: 0,
    startBrightness: 0.5,
    startVolume: 1,
    pinchDistance: 0,
    pinchBaseZoom: 1,
    hapticStep: -1,
  });

  // ---- Stable helpers (only touch refs, state setters, player and module refs) ----

  const clearControlsTimer = () => {
    if (controlsTimerRef.current !== null) {
      clearTimeout(controlsTimerRef.current);
      controlsTimerRef.current = null;
    }
  };

  const scheduleControlsHide = () => {
    clearControlsTimer();
    if (isPlayingRef.current && !endedRef.current) {
      controlsTimerRef.current = setTimeout(() => {
        controlsTimerRef.current = null;
        controlsVisibleRef.current = false;
        setControlsVisible(false);
      }, CONTROLS_HIDE_DELAY);
    }
  };

  const hideControls = () => {
    clearControlsTimer();
    controlsVisibleRef.current = false;
    setControlsVisible(false);
  };

  const revealControls = () => {
    controlsVisibleRef.current = true;
    setControlsVisible(true);
    scheduleControlsHide();
  };

  const toggleControls = () => {
    if (!isPlayingRef.current || endedRef.current) {
      // Keep controls on screen while paused or ended.
      revealControls();
      return;
    }
    if (controlsVisibleRef.current) hideControls();
    else revealControls();
  };

  const showHud = (next: HudState) => {
    const seq = ++hudSeqRef.current;
    setHud(next);
    if (hudTimerRef.current !== null) {
      clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
    hudOpacity.stopAnimation();
    Animated.timing(hudOpacity, {
      toValue: 1,
      duration: 110,
      useNativeDriver: true,
    }).start();
    hudTimerRef.current = setTimeout(() => {
      hudTimerRef.current = null;
      Animated.timing(hudOpacity, {
        toValue: 0,
        duration: 180,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished && hudSeqRef.current === seq) setHud(null);
      });
    }, HUD_HIDE_DELAY);
  };

  const applyVolume = (value: number) => {
    const next = snapVolume(value);
    if (next !== volumeRef.current) {
      volumeRef.current = next;
      setVolume(next);
    }
    showHud({ kind: 'volume', value: next });
  };

  const applyBrightness = (value: number) => {
    const next = snapBrightness(value);
    if (next !== brightnessRef.current) {
      brightnessRef.current = next;
      brightnessTouchedRef.current = true;
      if (Brightness) {
        void Brightness.setBrightnessAsync(next).catch(() => {});
      }
    }
    showHud({ kind: 'brightness', value: next });
  };

  const applyZoom = (value: number) => {
    const next = snapZoom(value);
    if (next !== zoomRef.current) {
      zoomRef.current = next;
      setZoom(next);
    }
    showHud({ kind: 'zoom', value: next });
  };

  const seekTo = (time: number) => {
    const limit = durationRef.current > 0 ? durationRef.current : Math.max(0, time);
    const target = clamp(time, 0, limit);
    setPosition(target);
    // `seekBy` avoids assigning the hook-returned player object, which the
    // React Compiler lint forbids outside render-owned mutations.
    player.seekBy(target - player.currentTime);
    if (endedRef.current) {
      endedRef.current = false;
      setEnded(false);
    }
    clearControlsTimer();
    scheduleControlsHide();
  };

  const replay = () => {
    endedRef.current = false;
    setEnded(false);
    setPosition(0);
    player.seekBy(-player.currentTime);
    player.play();
    haptics.light();
  };

  const togglePlayback = () => {
    if (endedRef.current) {
      replay();
      return;
    }
    haptics.light();
    if (player.playing) player.pause();
    else player.play();
  };

  const nudgeZoom = (delta: number) => {
    const target = clamp(snapTo(zoomRef.current + delta, ZOOM_STEP), MIN_ZOOM, MAX_ZOOM);
    applyZoom(target);
  };

  const resetZoom = () => {
    applyZoom(1);
  };

  const toggleRotate = () => {
    if (!ScreenOrientation) return;
    const next = !landscapeRef.current;
    haptics.light();
    void ScreenOrientation.lockAsync(
      next
        ? ScreenOrientation.OrientationLock.LANDSCAPE
        : ScreenOrientation.OrientationLock.PORTRAIT_UP,
    )
      .then(() => {
        landscapeRef.current = next;
        setLandscape(next);
        onLandscapeChangeRef.current?.(next);
      })
      .catch((cause: unknown) => {
        void recordError('Video preview rotate', cause, 'warning', 'file');
      });
  };

  // ---- Gestures: tap toggles controls, vertical swipe = brightness/volume, pinch = zoom ----

  // The responder is built once; its handlers only read refs, so it never goes stale.
  // eslint-disable-next-line react-hooks/refs
  const [panResponder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: (event) => {
        gestureRef.current = {
          mode: 'undecided',
          startX: event.nativeEvent.locationX,
          startBrightness: brightnessRef.current,
          startVolume: volumeRef.current,
          pinchDistance: 0,
          pinchBaseZoom: zoomRef.current,
          hapticStep: -1,
        };
        clearControlsTimer();
      },
      onPanResponderMove: (event, gestureState) => {
        const session = gestureRef.current;
        const touches = event.nativeEvent.touches;

        if (touches.length >= 2) {
          const first = touches[0];
          const second = touches[1];
          if (!first || !second) return;
          const distance = Math.hypot(first.pageX - second.pageX, first.pageY - second.pageY);
          if (session.mode !== 'pinch') {
            session.mode = 'pinch';
            session.pinchDistance = distance;
            session.pinchBaseZoom = zoomRef.current;
            showHud({ kind: 'zoom', value: zoomRef.current });
          } else if (session.pinchDistance > 1) {
            const next = session.pinchBaseZoom * (distance / session.pinchDistance);
            applyZoom(next);
          }
          return;
        }

        if (session.mode === 'pinch' || session.mode === 'ignored') return;

        const absX = Math.abs(gestureState.dx);
        const absY = Math.abs(gestureState.dy);
        if (session.mode === 'undecided') {
          if (absX < 8 && absY < 8) return;
          if (absY < absX * 1.15) {
            session.mode = 'ignored';
            return;
          }
          const halfWidth = (stageSizeRef.current.width || 360) / 2;
          session.mode = session.startX < halfWidth ? 'brightness' : 'volume';
          if (session.mode === 'brightness' && !Brightness) {
            session.mode = 'ignored';
            return;
          }
          const initial =
            session.mode === 'brightness' ? brightnessRef.current : volumeRef.current;
          session.hapticStep = Math.round(initial * 10);
          showHud({ kind: session.mode, value: initial });
        }

        const span = Math.max(
          stageSizeRef.current.height * SWIPE_SPAN_FACTOR,
          MIN_SWIPE_SPAN,
        );
        if (session.mode === 'brightness') {
          const raw = session.startBrightness + -gestureState.dy / span;
          const next = snapBrightness(raw);
          if (next !== brightnessRef.current) {
            applyBrightness(next);
            const step = Math.round(next * 10);
            if (step !== session.hapticStep) {
              session.hapticStep = step;
              haptics.select();
            }
          }
        } else if (session.mode === 'volume') {
          const raw = session.startVolume + (-gestureState.dy / span) * MAX_VOLUME;
          const next = snapVolume(raw);
          if (next !== volumeRef.current) {
            applyVolume(next);
            const step = Math.round(next * 10);
            if (step !== session.hapticStep) {
              session.hapticStep = step;
              haptics.select();
            }
          }
        }
      },
      onPanResponderRelease: () => {
        const session = gestureRef.current;
        const wasTap = session.mode === 'undecided';
        session.mode = 'ignored';
        if (wasTap) toggleControls();
        else if (controlsVisibleRef.current) scheduleControlsHide();
      },
      onPanResponderTerminate: () => {
        gestureRef.current.mode = 'ignored';
        if (controlsVisibleRef.current) scheduleControlsHide();
      },
    }),
  );

  // ---- Effects ----

  // Library music should not talk over the video's own soundtrack.
  useEffect(() => {
    pause();
  }, [pause]);

  useEffect(() => {
    onLandscapeChangeRef.current = onLandscapeChange;
  }, [onLandscapeChange]);

  useEffect(() => {
    const subs = [
      player.addListener('statusChange', ({ status: nextStatus, error: cause }) => {
        setStatus(nextStatus);
        if (nextStatus === 'error') {
          const message = cause?.message ?? 'Playback failed.';
          setError(message);
          void recordError('Video preview', cause ?? new Error(message), 'error', 'file');
        } else if (nextStatus === 'readyToPlay') {
          setError(null);
        }
      }),
      player.addListener('playingChange', ({ isPlaying: nowPlaying }) => {
        isPlayingRef.current = nowPlaying;
        setIsPlaying(nowPlaying);
        if (controlsTimerRef.current !== null) {
          clearTimeout(controlsTimerRef.current);
          controlsTimerRef.current = null;
        }
        if (nowPlaying) {
          endedRef.current = false;
          setEnded(false);
          controlsTimerRef.current = setTimeout(() => {
            controlsTimerRef.current = null;
            controlsVisibleRef.current = false;
            setControlsVisible(false);
          }, CONTROLS_HIDE_DELAY);
        } else {
          controlsVisibleRef.current = true;
          setControlsVisible(true);
        }
      }),
      player.addListener('sourceLoad', ({ duration: loadedDuration }) => {
        if (Number.isFinite(loadedDuration) && loadedDuration > 0) {
          durationRef.current = loadedDuration;
          setDuration(loadedDuration);
        }
      }),
      player.addListener('timeUpdate', ({ currentTime }) => {
        setPosition(currentTime);
        if (durationRef.current <= 0 && player.duration > 0) {
          durationRef.current = player.duration;
          setDuration(player.duration);
        }
      }),
      player.addListener('playToEnd', () => {
        endedRef.current = true;
        setEnded(true);
        isPlayingRef.current = false;
        setIsPlaying(false);
        if (controlsTimerRef.current !== null) {
          clearTimeout(controlsTimerRef.current);
          controlsTimerRef.current = null;
        }
        controlsVisibleRef.current = true;
        setControlsVisible(true);
        if (durationRef.current > 0) {
          setPosition(durationRef.current);
        }
      }),
    ];
    return () => {
      for (const subscription of subs) subscription.remove();
      if (controlsTimerRef.current !== null) {
        clearTimeout(controlsTimerRef.current);
        controlsTimerRef.current = null;
      }
    };
  }, [player]);

  // Remember the screen brightness the user had before this preview touched it.
  useEffect(() => {
    if (!Brightness) return;
    let cancelled = false;
    Brightness.getBrightnessAsync()
      .then((value) => {
        if (cancelled || brightnessTouchedRef.current) return;
        if (typeof value !== 'number' || !Number.isFinite(value)) return;
        const next = Math.round(clamp(value, 0, 1) * 100) / 100;
        initialBrightnessRef.current = next;
        brightnessRef.current = next;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Restore brightness and portrait orientation when leaving the player.
  useEffect(() => {
    return () => {
      if (controlsTimerRef.current !== null) {
        clearTimeout(controlsTimerRef.current);
        controlsTimerRef.current = null;
      }
      if (hudTimerRef.current !== null) {
        clearTimeout(hudTimerRef.current);
        hudTimerRef.current = null;
      }
      controlsOpacity.stopAnimation();
      hudOpacity.stopAnimation();
      if (landscapeRef.current) {
        landscapeRef.current = false;
        if (ScreenOrientation) {
          void ScreenOrientation.lockAsync(
            ScreenOrientation.OrientationLock.PORTRAIT_UP,
          ).catch(() => {});
        }
        onLandscapeChangeRef.current?.(false);
      }
      if (brightnessTouchedRef.current && Brightness) {
        if (Platform.OS === 'android') {
          void Brightness.restoreSystemBrightnessAsync().catch(() => {});
        } else {
          void Brightness.setBrightnessAsync(initialBrightnessRef.current).catch(() => {});
        }
      }
    };
  }, [controlsOpacity, hudOpacity]);

  useEffect(() => {
    Animated.timing(controlsOpacity, {
      toValue: controlsVisible ? 1 : 0,
      duration: controlsVisible ? 140 : 200,
      useNativeDriver: true,
    }).start();
  }, [controlsOpacity, controlsVisible]);

  // Values above 1 are boosted by the native expo-video patch in our builds; Expo Go
  // caps them at 100% because it ships its own native binary.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability
    player.volume = volume;
  }, [player, volume]);

  if (error || status === 'error') {
    return (
      <View style={styles.fallbackCenter}>
        <View style={styles.fallbackIcon}>
          <SymbolView
            name={{ ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' }}
            size={26}
            tintColor={tc.warning}
          />
        </View>
        <Text style={styles.fallbackTitle}>Couldn&apos;t play this video</Text>
        <Text style={styles.fallbackBody}>
          {error ||
            'The format may not be supported on this device. You can still open it in another app.'}
        </Text>
        <Button
          label="Open externally"
          onPress={() => void onOpenExternal()}
          style={styles.fallbackButton}
        />
      </View>
    );
  }

  const hudBoost = hud?.kind === 'volume' && hud.value > 1.001;
  const hudProgress = hud
    ? hud.kind === 'volume'
      ? hud.value / MAX_VOLUME
      : hud.kind === 'zoom'
        ? (hud.value - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM)
        : hud.value
    : 0;
  const hudCaption = hud
    ? hud.kind === 'zoom'
      ? 'Zoom'
      : hud.kind === 'volume'
        ? hudBoost
          ? 'Volume boost'
          : 'Volume'
        : 'Brightness'
    : '';
  const hudValue = hud ? (hud.kind === 'zoom' ? formatZoom(hud.value) : `${Math.round(hud.value * 100)}%`) : '';
  const hudIcon =
    hud?.kind === 'brightness'
      ? { ios: 'sun.max.fill' as const, android: 'brightness_6' as const, web: 'brightness_6' as const }
      : hud?.kind === 'zoom'
        ? { ios: 'plus.magnifyingglass' as const, android: 'zoom_in' as const, web: 'zoom_in' as const }
        : { ios: 'speaker.wave.2.fill' as const, android: 'volume_up' as const, web: 'volume_up' as const };

  return (
    <View
      style={styles.stage}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        stageSizeRef.current = { width, height };
      }}>
      <View style={styles.viewport} pointerEvents="none">
        <View style={[styles.zoomLayer, { transform: [{ scale: zoom }] }]}>
          <VideoView
            player={player}
            style={styles.video}
            contentFit="contain"
            nativeControls={false}
            surfaceType="textureView"
            onFirstFrameRender={() => setFirstFrame(true)}
          />
        </View>
      </View>

      <View style={styles.gestureLayer} {...panResponder.panHandlers} />

      <Animated.View
        style={[styles.overlay, { opacity: controlsOpacity }]}
        pointerEvents={controlsVisible ? 'box-none' : 'none'}>
        <PressableScale
          onPress={togglePlayback}
          style={styles.centerBtn}
          feedback="highlight"
          accessibilityRole="button"
          accessibilityLabel={ended ? 'Replay' : isPlaying ? 'Pause' : 'Play'}>
          {isPlaying && !ended ? (
            // Two solid bars read cleaner than the hollow Material `pause` glyph at this size.
            <View style={styles.pauseGlyph}>
              <View style={[styles.pauseBar, { backgroundColor: tc.text }]} />
              <View style={[styles.pauseBar, { backgroundColor: tc.text }]} />
            </View>
          ) : (
            <SymbolView
              name={
                ended
                  ? { ios: 'arrow.counterclockwise', android: 'replay', web: 'replay' }
                  : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }
              }
              size={ended ? 30 : 34}
              tintColor={tc.text}
            />
          )}
        </PressableScale>

        <LinearGradient
          colors={[fade.black, overlay.viewer]}
          style={[
            styles.bottomBar,
            { paddingBottom: landscape ? Math.max(insets.bottom, spacing.sm) : spacing.sm },
          ]}
          pointerEvents="box-none">
          <SeekBar
            duration={duration}
            position={position}
            accentColor={tc.accent}
            textColor={tc.text}
            onSeek={seekTo}
            onScrubStart={clearControlsTimer}
            onScrubEnd={scheduleControlsHide}
          />
          <View style={styles.toolRow} pointerEvents="box-none">
            <View style={styles.toolGroup} pointerEvents="box-none">
              {ScreenOrientation ? (
                <PressableScale
                  onPress={toggleRotate}
                  style={styles.toolBtn}
                  accessibilityRole="button"
                  accessibilityLabel={landscape ? 'Rotate to portrait' : 'Rotate to landscape'}>
                  <SymbolView
                    name={{ ios: 'rotate.right', android: 'screen_rotation', web: 'screen_rotation' }}
                    size={22}
                    tintColor={tc.text}
                  />
                </PressableScale>
              ) : null}
            </View>
            <View style={styles.toolGroup} pointerEvents="box-none">
              <PressableScale
                onPress={() => nudgeZoom(-ZOOM_STEP)}
                disabled={zoom <= MIN_ZOOM + 0.001}
                style={[styles.toolBtn, zoom <= MIN_ZOOM + 0.001 && styles.toolBtnDisabled]}
                accessibilityRole="button"
                accessibilityLabel="Zoom out"
                haptic>
                <SymbolView
                  name={{ ios: 'minus.magnifyingglass', android: 'zoom_out', web: 'zoom_out' }}
                  size={22}
                  tintColor={tc.text}
                />
              </PressableScale>
              <PressableScale
                onPress={resetZoom}
                style={styles.zoomLabelBtn}
                accessibilityRole="button"
                accessibilityLabel={`Zoom ${formatZoom(zoom)}. Tap to reset zoom`}>
                <Text style={styles.zoomLabel}>{formatZoom(zoom)}</Text>
              </PressableScale>
              <PressableScale
                onPress={() => nudgeZoom(ZOOM_STEP)}
                disabled={zoom >= MAX_ZOOM - 0.001}
                style={[styles.toolBtn, zoom >= MAX_ZOOM - 0.001 && styles.toolBtnDisabled]}
                accessibilityRole="button"
                accessibilityLabel="Zoom in"
                haptic>
                <SymbolView
                  name={{ ios: 'plus.magnifyingglass', android: 'zoom_in', web: 'zoom_in' }}
                  size={22}
                  tintColor={tc.text}
                />
              </PressableScale>
            </View>
          </View>
        </LinearGradient>
      </Animated.View>

      {hud ? (
        <View
          style={[styles.hudWrap, { paddingTop: landscape ? insets.top + spacing.md : spacing.md }]}
          pointerEvents="none">
          <Animated.View style={[styles.hud, { opacity: hudOpacity }]}>
            <SymbolView name={hudIcon} size={24} tintColor={hudBoost ? tc.warning : tc.accent} />
            <View style={styles.hudTextWrap}>
              <View style={styles.hudLabelRow}>
                <Text style={[styles.hudCaption, hudBoost && styles.hudBoostCaption]}>
                  {hudCaption}
                </Text>
                <Text style={[styles.hudLabel, hudBoost && styles.hudBoostLabel]}>
                  {hudValue}
                </Text>
              </View>
              <View style={styles.hudTrack}>
                <View
                  style={[
                    styles.hudFill,
                    hudBoost && styles.hudFillBoost,
                    { flex: clamp(hudProgress, 0, 1) },
                  ]}
                />
                <View style={{ flex: 1 - clamp(hudProgress, 0, 1) }} />
              </View>
            </View>
          </Animated.View>
        </View>
      ) : null}

      {!firstFrame ? (
        <View style={styles.loading} pointerEvents="none">
          <ActivityIndicator color={tc.accent} size="large" />
        </View>
      ) : null}
    </View>
  );
}

function SeekBar({
  duration,
  position,
  accentColor,
  textColor,
  onSeek,
  onScrubStart,
  onScrubEnd,
}: {
  duration: number;
  position: number;
  accentColor: string;
  textColor: string;
  onSeek: (time: number) => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
}) {
  const styles = useThemedStyles(videoStylesFactory);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const trackWidthRef = useRef(0);
  const durationRef = useRef(duration);
  const dragRatioRef = useRef<number | null>(null);
  const onSeekRef = useRef(onSeek);
  const onScrubStartRef = useRef(onScrubStart);
  const onScrubEndRef = useRef(onScrubEnd);

  useEffect(() => {
    durationRef.current = duration;
  }, [duration]);

  useEffect(() => {
    onSeekRef.current = onSeek;
  }, [onSeek]);

  useEffect(() => {
    onScrubStartRef.current = onScrubStart;
  }, [onScrubStart]);

  useEffect(() => {
    onScrubEndRef.current = onScrubEnd;
  }, [onScrubEnd]);

  // The responder is built once; its handlers only read refs, so it never goes stale.
  // eslint-disable-next-line react-hooks/refs
  const [panResponder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        if (trackWidthRef.current <= 0 || durationRef.current <= 0) return;
        const ratio = clamp(event.nativeEvent.locationX / trackWidthRef.current, 0, 1);
        dragRatioRef.current = ratio;
        setDragRatio(ratio);
        onScrubStartRef.current();
      },
      onPanResponderMove: (event) => {
        if (trackWidthRef.current <= 0 || durationRef.current <= 0) return;
        const ratio = clamp(event.nativeEvent.locationX / trackWidthRef.current, 0, 1);
        dragRatioRef.current = ratio;
        setDragRatio(ratio);
      },
      onPanResponderRelease: () => {
        const ratio = dragRatioRef.current;
        dragRatioRef.current = null;
        setDragRatio(null);
        onScrubEndRef.current();
        if (ratio !== null && durationRef.current > 0) {
          onSeekRef.current(ratio * durationRef.current);
        }
      },
      onPanResponderTerminate: () => {
        dragRatioRef.current = null;
        setDragRatio(null);
        onScrubEndRef.current();
      },
    }),
  );

  const progress =
    dragRatio ?? (duration > 0 ? clamp(position / duration, 0, 1) : 0);
  const shownPosition = dragRatio !== null && duration > 0 ? dragRatio * duration : position;

  return (
    <View style={styles.seekRow}>
      <Text style={[styles.timeText, { color: textColor }]}>{formatTime(shownPosition)}</Text>
      <View
        style={styles.seekHit}
        onLayout={(event: LayoutChangeEvent) => {
          const width = event.nativeEvent.layout.width;
          trackWidthRef.current = width;
          setTrackWidth(width);
        }}
        {...panResponder.panHandlers}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Seek"
        accessibilityValue={{
          min: 0,
          max: Math.max(1, Math.round(duration)),
          now: Math.round(shownPosition),
        }}>
        <View style={styles.seekTrack} pointerEvents="none">
          <View
            style={[
              styles.seekFill,
              { backgroundColor: accentColor, flex: progress },
            ]}
          />
          <View style={{ flex: 1 - progress }} />
        </View>
        {trackWidth > 0 ? (
          <View
            pointerEvents="none"
            style={[
              styles.seekThumb,
              {
                left: clamp(progress * trackWidth - 6, 0, Math.max(0, trackWidth - 12)),
                backgroundColor: accentColor,
              },
            ]}
          />
        ) : null}
      </View>
      <Text style={[styles.timeText, { color: textColor }]}>{formatTime(duration)}</Text>
    </View>
  );
}

const videoStylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    stage: { flex: 1, backgroundColor: '#000', overflow: 'hidden' },
    viewport: { flex: 1, overflow: 'hidden', backgroundColor: '#000' },
    zoomLayer: { flex: 1 },
    video: { flex: 1, width: '100%', height: '100%', backgroundColor: '#000' },
    gestureLayer: { ...ABSOLUTE_FILL },
    overlay: {
      ...ABSOLUTE_FILL,
      justifyContent: 'center',
      alignItems: 'center',
    },
    centerBtn: {
      width: 68,
      height: 68,
      borderRadius: 34,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: overlay.media,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    pauseGlyph: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    pauseBar: { width: 6, height: 28, borderRadius: 3 },
    bottomBar: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      paddingTop: spacing.xxl,
      paddingHorizontal: spacing.md,
    },
    seekRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    timeText: {
      ...type.timecode,
      fontVariant: ['tabular-nums'],
      minWidth: 40,
      textAlign: 'center',
    },
    seekHit: { flex: 1, height: 32, justifyContent: 'center' },
    seekTrack: {
      height: 4,
      borderRadius: radius.dot,
      backgroundColor: c.hairlineSoft,
      flexDirection: 'row',
      overflow: 'hidden',
    },
    seekFill: { height: 4, borderRadius: radius.dot },
    seekThumb: {
      position: 'absolute',
      top: 8,
      width: 12,
      height: 12,
      borderRadius: 6,
    },
    toolRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: spacing.xs,
      minHeight: 48,
    },
    toolGroup: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    toolBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: overlay.media,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    toolBtnDisabled: { opacity: opacity.disabled },
    zoomLabelBtn: {
      minWidth: 62,
      height: 44,
      paddingHorizontal: spacing.sm,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: overlay.media,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    zoomLabel: {
      ...type.bodySemiBold,
      color: c.text,
      fontVariant: ['tabular-nums'],
    },
    hudWrap: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' },
    hud: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      borderRadius: radius.pill,
      backgroundColor: c.surface3,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
      minWidth: 172,
    },
    hudTextWrap: { flex: 1, gap: 5 },
    hudLabelRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: spacing.sm,
    },
    hudCaption: { ...type.label, color: c.textSecondary, textTransform: 'uppercase' },
    hudLabel: { ...type.heading, color: c.text, fontVariant: ['tabular-nums'] },
    hudBoostCaption: { color: c.warning },
    hudBoostLabel: { color: c.warning },
    hudTrack: {
      height: 4,
      borderRadius: radius.dot,
      backgroundColor: c.hairlineSoft,
      flexDirection: 'row',
      overflow: 'hidden',
    },
    hudFill: { height: 4, borderRadius: radius.dot, backgroundColor: c.accent },
    hudFillBoost: { backgroundColor: c.warning },
    loading: {
      ...ABSOLUTE_FILL,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#000',
    },
    fallbackCenter: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
      padding: spacing.xl,
      backgroundColor: c.bg,
    },
    fallbackIcon: {
      width: 56,
      height: 56,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface2,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    fallbackTitle: { ...type.heading, color: c.text, textAlign: 'center' },
    fallbackBody: { ...type.bodySm, color: c.textSecondary, textAlign: 'center' },
    fallbackButton: { marginTop: spacing.sm, alignSelf: 'center' },
  });
