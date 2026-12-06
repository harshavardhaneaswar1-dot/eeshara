import { useEffect, useId } from 'react';
import { type ThemeColors, useThemedStyles } from '@/theme';
import {
  StyleSheet,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, {
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';

import {
  getBackdropPalette,
  type BackdropBars,
  type BackdropNote,
  type BackdropRibbon,
  type BackdropPaletteId,
} from '@/constants/backdrops';
import { overlay } from '@/constants/tokens';

type AmbientBackdropProps = {
  /** Palette id from `BACKDROP_PALETTES`. Defaults to the brand aurora. */
  palette?: BackdropPaletteId;
  /** Set false for a still backdrop (reduced-motion is honoured separately). */
  animated?: boolean;
  /** Adds the soft scrim that keeps form fields readable over the glow. */
  dim?: boolean;
  style?: StyleProp<ViewStyle>;
};

/**
 * Code-drawn ambient backdrop for the welcome and setup screens.
 *
 * Compose with SVG instead of a bitmap: soft radial blooms behind a set of
 * flowing ribbon paths whose ends fade off-screen. A dark vignette protects
 * the title and the CTA, and the whole layer breathes slowly (transform only,
 * cancelled for reduced-motion users).
 *
 * Palettes may also declare floating music notes and an audio visualizer.
 * Both are drawn as vectors — never as font glyphs — so they render the same
 * on every device, and both animate through transforms only.
 */
export function AmbientBackdrop({
  palette = 'aurora',
  animated = true,
  dim = false,
  style,
}: AmbientBackdropProps) {
  const styles = useThemedStyles(stylesFactory);
  const { width, height } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const breathe = useSharedValue(0);
  const paletteFor = getBackdropPalette(palette);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const moving = animated && !reduceMotion;

  useEffect(() => {
    if (!moving) {
      cancelAnimation(breathe);
      breathe.value = 0;
      return;
    }
    breathe.value = withRepeat(
      withTiming(1, { duration: 16_000, easing: Easing.inOut(Easing.sin) }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(breathe);
    };
  }, [breathe, moving]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + breathe.value * 0.035 }, { translateY: breathe.value * -8 }],
  }));

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      renderToHardwareTextureAndroid
      style={[StyleSheet.absoluteFill, styles.root, animatedStyle, style]}>
      <Svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`}>
        <Defs>
          <LinearGradient id={`${uid}-base`} x1="0" y1="0" x2="0.65" y2="1">
            <Stop offset="0" stopColor={paletteFor.base[0]} />
            <Stop offset="0.52" stopColor={paletteFor.base[1]} />
            <Stop offset="1" stopColor={paletteFor.base[2]} />
          </LinearGradient>

          {paletteFor.glows.map((glow, index) => (
            <RadialGradient
              key={`glow-def-${index}`}
              id={`${uid}-glow-${index}`}
              cx="50%"
              cy="50%"
              r="50%">
              <Stop offset="0" stopColor={glow.color} stopOpacity={glow.opacity} />
              <Stop offset="0.5" stopColor={glow.color} stopOpacity={glow.opacity * 0.55} />
              <Stop offset="1" stopColor={glow.color} stopOpacity={0} />
            </RadialGradient>
          ))}

          {paletteFor.ribbons.map((ribbon, index) => (
            <LinearGradient
              key={`ribbon-def-${index}`}
              id={`${uid}-ribbon-${index}`}
              x1="0"
              y1="0"
              x2="1"
              y2="0">
              <Stop offset="0" stopColor={ribbon.color} stopOpacity={0} />
              <Stop offset="0.32" stopColor={ribbon.color} stopOpacity={0.55} />
              <Stop offset="0.62" stopColor={ribbon.color} stopOpacity={0.7} />
              <Stop offset="1" stopColor={ribbon.color} stopOpacity={0} />
            </LinearGradient>
          ))}

          {paletteFor.ribbons.map((ribbon, index) => (
            <LinearGradient
              key={`core-def-${index}`}
              id={`${uid}-core-${index}`}
              x1="0"
              y1="0"
              x2="1"
              y2="0">
              <Stop offset="0" stopColor={ribbon.core} stopOpacity={0} />
              <Stop offset="0.34" stopColor={ribbon.core} stopOpacity={0.55} />
              <Stop offset="0.62" stopColor={ribbon.core} stopOpacity={0.75} />
              <Stop offset="1" stopColor={ribbon.core} stopOpacity={0} />
            </LinearGradient>
          ))}

          <LinearGradient id={`${uid}-vignette`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={overlay.vignette} stopOpacity="0.55" />
            <Stop offset="0.24" stopColor={overlay.vignette} stopOpacity="0" />
            <Stop offset="0.7" stopColor={overlay.vignette} stopOpacity="0" />
            <Stop offset="1" stopColor={overlay.vignette} stopOpacity="0.5" />
          </LinearGradient>
        </Defs>

        <Rect width={width} height={height} fill={`url(#${uid}-base)`} />

        {paletteFor.glows.map((glow, index) => (
          <Ellipse
            key={`glow-${index}`}
            cx={width * glow.x}
            cy={height * glow.y}
            rx={width * glow.radius}
            ry={width * glow.radius * 1.15}
            fill={`url(#${uid}-glow-${index})`}
          />
        ))}

        {paletteFor.ribbons.map((ribbon, index) => {
          const d = ribbonPath(width, height, ribbon);
          const coreWidth = width * ribbon.width * 0.32;
          return (
            <G key={`ribbon-${index}`}>
              <Path
                d={d}
                fill="none"
                stroke={`url(#${uid}-ribbon-${index})`}
                strokeWidth={width * ribbon.width * 2.8}
                strokeLinecap="round"
                opacity={ribbon.opacity * 0.16}
              />
              <Path
                d={d}
                fill="none"
                stroke={`url(#${uid}-ribbon-${index})`}
                strokeWidth={width * ribbon.width}
                strokeLinecap="round"
                opacity={ribbon.opacity * 0.55}
              />
              <Path
                d={d}
                fill="none"
                stroke={`url(#${uid}-core-${index})`}
                strokeWidth={coreWidth}
                strokeLinecap="round"
                opacity={ribbon.opacity * 0.55}
              />
            </G>
          );
        })}

        <Rect width={width} height={height} fill={`url(#${uid}-vignette)`} />
      </Svg>

      {paletteFor.bars ? (
        <Visualizer bars={paletteFor.bars} width={width} height={height} moving={moving} />
      ) : null}

      {paletteFor.notes?.map((note, index) => (
        <MusicNote
          key={`note-${index}`}
          note={note}
          index={index}
          width={width}
          height={height}
          moving={moving}
        />
      ))}

      {dim ? <View style={[StyleSheet.absoluteFill, styles.dim]} /> : null}
    </Animated.View>
  );
}

/** A smooth, off-screen-to-off-screen wave that reads as a flowing ribbon. */
function ribbonPath(width: number, height: number, ribbon: BackdropRibbon): string {
  const y = height * ribbon.y;
  const a = height * ribbon.amplitude;
  const start = -width * 0.18;
  const end = width * 1.18;

  return [
    `M ${start} ${y + a * 0.35}`,
    `C ${width * 0.16} ${y - a * 1.15}, ${width * 0.34} ${y - a * 1.5}, ${width * 0.5} ${
      y - a * 0.1
    }`,
    `S ${width * 0.8} ${y + a * 1.25}, ${end} ${y + a * 0.15}`,
  ].join(' ');
}

/** A floating music glyph with a soft bloom, drawn as a vector path. */
function MusicNote({
  note,
  index,
  width,
  height,
  moving,
}: {
  note: BackdropNote;
  index: number;
  width: number;
  height: number;
  moving: boolean;
}) {
  const styles = useThemedStyles(stylesFactory);
  const drift = useSharedValue(0);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const size = width * note.size;

  useEffect(() => {
    if (!moving) {
      cancelAnimation(drift);
      drift.value = 0;
      return;
    }
    drift.value = withRepeat(
      withTiming(note.drift * height, {
        duration: note.duration + index * 700,
        easing: Easing.inOut(Easing.sin),
      }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(drift);
    };
  }, [drift, height, index, moving, note.drift, note.duration]);

  const driftStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: drift.value }],
  }));

  return (
    <Animated.View
      style={[
        styles.note,
        {
          top: height * note.y - size / 2,
          left: width * note.x - size / 2,
          width: size,
          height: size,
          opacity: note.opacity,
        },
        driftStyle,
      ]}>
      <Svg width="100%" height="100%" viewBox="0 0 100 100">
        <Defs>
          <RadialGradient id={`${uid}-halo`} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={note.color} stopOpacity="0.55" />
            <Stop offset="0.6" stopColor={note.color} stopOpacity="0.18" />
            <Stop offset="1" stopColor={note.color} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Ellipse cx="50" cy="50" rx="50" ry="50" fill={`url(#${uid}-halo)`} />
        <Path d={note.path} fill={note.color} opacity="0.92" />
      </Svg>
    </Animated.View>
  );
}

/** The five-bar audio visualizer, pulsing through a centre-anchored scaleY. */
function Visualizer({
  bars,
  width,
  height,
  moving,
}: {
  bars: BackdropBars;
  width: number;
  height: number;
  moving: boolean;
}) {
  const styles = useThemedStyles(stylesFactory);
  const barWidth = width * bars.width;
  const gap = width * bars.gap;
  const tallest = width * Math.max(...bars.heights);
  const totalWidth = bars.heights.length * barWidth + (bars.heights.length - 1) * gap;

  return (
    <View
      style={[
        styles.visualizer,
        {
          left: width * bars.x - totalWidth / 2,
          top: height * bars.y - tallest / 2,
          height: tallest,
          gap,
          opacity: bars.opacity,
        },
      ]}>
      {bars.heights.map((bar, index) => (
        <VisualizerBar
          key={`bar-${index}`}
          width={barWidth}
          height={width * bar}
          color={bars.color}
          index={index}
          moving={moving}
        />
      ))}
    </View>
  );
}

function VisualizerBar({
  width: barWidth,
  height,
  color,
  index,
  moving,
}: {
  width: number;
  height: number;
  color: string;
  index: number;
  moving: boolean;
}) {
  const styles = useThemedStyles(stylesFactory);
  const pulse = useSharedValue(1);

  useEffect(() => {
    if (!moving) {
      cancelAnimation(pulse);
      pulse.value = 1;
      return;
    }
    const duration = 620 + index * 80;
    pulse.value = withDelay(
      index * 130,
      withRepeat(
        withSequence(
          withTiming(1.15, { duration, easing: Easing.inOut(Easing.sin) }),
          withTiming(0.58, { duration, easing: Easing.inOut(Easing.sin) }),
        ),
        -1,
        true,
      ),
    );
    return () => {
      cancelAnimation(pulse);
    };
  }, [index, moving, pulse]);

  const pulseStyle = useAnimatedStyle(() => ({
    transform: [{ scaleY: pulse.value }],
  }));

  return (
    <Animated.View
      style={[
        styles.bar,
        {
          width: barWidth,
          height,
          borderRadius: barWidth / 2,
          backgroundColor: color,
        },
        pulseStyle,
      ]}
    />
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  root: {
    backgroundColor: c.bg,
    overflow: 'hidden',
  },
  note: {
    position: 'absolute',
  },
  visualizer: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
  },
  bar: {
    flexShrink: 0,
  },
  dim: {
    backgroundColor: c.scrimSoft,
  },
});
