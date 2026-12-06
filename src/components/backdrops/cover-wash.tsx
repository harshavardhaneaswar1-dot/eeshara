import { Image } from 'expo-image';
import { memo, useCallback, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { usePalette } from '@/theme';
import { thumbArtwork } from '@/utils/thumb-artwork';

/** Track-change crossfade, matching the palette glide the app already uses. */
const SCENE_FADE = 650;
/** The wash's own drift - one slow lap so the page never looks frozen. */
const DRIFT_DURATION = 42_000;

type CoverWashProps = {
  /** Current track artwork. The wash uses its 150px rendition, never a hero. */
  artwork?: string;
  /** Auto is on: paint the cover itself. Manual paints the palette light only. */
  cover: boolean;
  /** Motion grant: playing, on screen, and the app foregrounded. */
  active: boolean;
  /**
   * Light drawn above each scene's cover, inside the drift. Mounted once per
   * scene, so it crossfades with the artwork like the wash itself.
   */
  children?: ReactNode;
};

type WashScene = { key: number; uri?: string };

/**
 * The crossfaded blurred-cover layer shared by the player and the tab shell.
 *
 * The cover is a 150px thumb stretched across the page and blurred, so the
 * whole surface carries the song's actual colours instead of one extracted
 * tone. A changed source mounts above the old scene and only starts fading
 * once its bitmap has decoded, so a skip never dips to bare background.
 *
 * Consumers own the base colour, grade, scrims and any extra light, and pass
 * that light through `children` so it lives inside the scene and fades with
 * it. Motion stops when paused / unfocused / backgrounded and is fully static
 * under Reduce Motion; only opacity and transform animate.
 */
export const CoverWash = memo(function CoverWash({
  artwork,
  cover,
  active,
  children,
}: CoverWashProps) {
  const reducedMotion = useReducedMotion();
  const uri = cover ? thumbArtwork(artwork) : undefined;

  const [scenes, setScenes] = useState<WashScene[]>(() => [{ key: 0, uri }]);
  const top = scenes[scenes.length - 1];

  // A changed source mounts above the old scene immediately (React's
  // prop-derived state adjustment, not an effect round-trip). The new scene
  // stays invisible until its image reports ready, then fades itself in.
  if (top.uri !== uri) {
    setScenes([...scenes.slice(-2), { key: top.key + 1, uri }]);
  }

  // When the incoming scene has fully covered the page, drop every older one.
  const settle = useCallback((key: number) => {
    setScenes((prev) => {
      const latest = prev[prev.length - 1];
      if (latest.key !== key || prev.length === 1) return prev;
      return [latest];
    });
  }, []);

  return (
    <View pointerEvents="none" style={styles.root}>
      {scenes.map((scene) => (
        <WashLayer
          key={scene.key}
          scene={scene}
          isTop={scene.key === top.key}
          active={active}
          reducedMotion={reducedMotion}
          onSettled={settle}>
          {children}
        </WashLayer>
      ))}
    </View>
  );
});

function WashLayer({
  scene,
  isTop,
  active,
  reducedMotion,
  onSettled,
  children,
}: {
  scene: WashScene;
  isTop: boolean;
  active: boolean;
  reducedMotion: boolean;
  onSettled: (key: number) => void;
  children?: ReactNode;
}) {
  const { colors } = usePalette();

  // An image-less scene (manual theme, or a cover that failed) is ready at once.
  const [loaded, setLoaded] = useState(!scene.uri);
  const opacity = useSharedValue(isTop ? 0 : 1);
  const drift = useSharedValue(0);

  useEffect(() => {
    if (!isTop || !loaded) return;
    opacity.value = withTiming(
      1,
      {
        duration: reducedMotion ? 0 : SCENE_FADE,
        easing: Easing.out(Easing.cubic),
      },
      (finished) => {
        if (finished) runOnJS(onSettled)(scene.key);
      },
    );
    return () => {
      cancelAnimation(opacity);
    };
  }, [isTop, loaded, opacity, reducedMotion, onSettled, scene.key]);

  useEffect(() => {
    if (reducedMotion) {
      cancelAnimation(drift);
      drift.value = 0.5;
      return;
    }
    if (!active) {
      cancelAnimation(drift);
      return;
    }
    drift.value = withRepeat(
      withTiming(1, { duration: DRIFT_DURATION, easing: Easing.inOut(Easing.sin) }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(drift);
    };
  }, [active, drift, reducedMotion]);

  const opacityStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
  const driftStyle = useAnimatedStyle(() => ({
    transform: [
      // Overscaled so the translation and a soft blur edge never show.
      { scale: 1.1 + drift.value * 0.02 },
      { translateX: (drift.value - 0.5) * 16 },
      { translateY: (drift.value - 0.5) * -22 },
    ],
  }));

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }, opacityStyle]}>
      <Animated.View style={[StyleSheet.absoluteFill, driftStyle]}>
        {scene.uri ? (
          <Image
            source={{ uri: scene.uri }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            blurRadius={30}
            cachePolicy="memory-disk"
            transition={0}
            onLoad={() => setLoaded(true)}
            onError={() => setLoaded(true)}
          />
        ) : null}
        {children}
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
  },
});
