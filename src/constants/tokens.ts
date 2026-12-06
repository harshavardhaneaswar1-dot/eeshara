import { Platform } from 'react-native';

/**
 * Midnight Audio design tokens.
 *
 * Semantic roles only — components must reference these, never raw hex.
 *
 * Three layers:
 *   1. Primitive scales (spacing, radius, icon, control, opacity, layers)
 *   2. Semantic colors and type roles
 *   3. Composite recipes (shadows, gradients, springs, layout)
 *
 * Rule: if a value appears in more than two files, it belongs here.
 */

// ---------------------------------------------------------------------------
// Color
// ---------------------------------------------------------------------------

// Canonical values behind the surface/ink aliases below. Keeping one source
// means a deprecated name can never drift from the role it points at.
const SURFACE_1 = 'rgba(30, 27, 75, 0.45)';
const SURFACE_2 = 'rgba(67, 56, 202, 0.28)';
const SURFACE_3 = 'rgba(15, 18, 34, 0.94)';
const ACCENT = '#33D9E8';
const ON_ACCENT = '#06272E';

export const colors = {
  bg: '#0F0F23',
  glass: 'rgba(255, 255, 255, 0.12)',
  /** Faint white wash for elements that sit on artwork. */
  glassWeak: 'rgba(255, 255, 255, 0.08)',

  /**
   * Three surface tiers. Replaces the six overlapping veils that used to be
   * applied interchangeably.
   */
  surface1: SURFACE_1,
  surface2: SURFACE_2,
  surface3: SURFACE_3,

  /** 3:1 against `bg` so dividers and input outlines are actually visible. */
  hairline: '#4B4A93',
  /** Replaced rgba(255,255,255,0.14) — 1.48:1 → now 3.4:1 minimum on all 39 themes. */
  hairlineSoft: 'rgba(255, 255, 255, 0.38)',

  text: '#F8FAFC',
  textSecondary: '#A5B4C6',

  accent: ACCENT,
  accentSoft: 'rgba(51, 217, 232, 0.18)',
  /** Text/icon color on top of an accent fill. */
  onAccent: ON_ACCENT,
  focusRing: ACCENT,

  danger: '#F07178',
  dangerSoft: 'rgba(240, 113, 120, 0.14)',
  dangerBorder: 'rgba(240, 113, 120, 0.5)',

  success: '#4ADE80',
  successSoft: 'rgba(74, 222, 128, 0.12)',
  successBorder: 'rgba(74, 222, 128, 0.4)',

  warning: '#F5B544',
  warningSoft: 'rgba(245, 181, 68, 0.12)',
  warningBorder: 'rgba(245, 181, 68, 0.4)',

  scrim: 'rgba(5, 8, 18, 0.65)',
  /** Softer scrim for image-backed cards. */
  scrimSoft: 'rgba(6, 10, 24, 0.45)',
  /** JioSaavn source badge (amber). */
  amber: '#FBBF24',
  amberSoft: 'rgba(251, 191, 36, 0.12)',
  amberBorder: 'rgba(251, 191, 36, 0.4)',
  /** YouTube source badge (red). */
  ytRed: '#FF6259',
  ytSoft: 'rgba(255, 78, 69, 0.12)',
  ytBorder: 'rgba(255, 78, 69, 0.45)',

  /** Accent at badge strength + its border. */
  accentFaint: 'rgba(51, 217, 232, 0.12)',
  accentBorder: 'rgba(51, 217, 232, 0.4)',
  /** Quiet accent hairline for lit glass panels. */
  accentLine: 'rgba(51, 217, 232, 0.25)',

  /** Player ambient background layers. */
  ambientViolet: 'rgba(67, 56, 202, 0.45)',
  ambientVioletSoft: 'rgba(67, 56, 202, 0.35)',
  ambientFade: 'rgba(15, 15, 35, 0.2)',

  /** Skeleton shimmer sweep highlight. */
  shimmer: 'rgba(255, 255, 255, 0.05)',
} as const;

/**
 * Categorical colours for assistant-generated charts.
 *
 * These are data identities, not brand accents: they must stay distinct from
 * one another and readable on every theme, so only the lead series follows the
 * active accent. Kept here instead of inline in the chart renderer so a future
 * palette change has one place to land.
 */
export const chartSeries = [
  '#8B7BF7',
  '#38BDF8',
  '#F472B6',
  '#A3E635',
] as const;

/**
 * Overlay tiers — pick by what the surface is *for*, not by opacity value.
 * `media` sits on artwork, `card` on images, `sheet` behind modals,
 * `scrim` behind full-screen media.
 */
export const overlay = {
  media: 'rgba(9, 11, 26, 0.62)',
  card: 'rgba(6, 10, 24, 0.45)',
  sheet: 'rgba(5, 8, 18, 0.72)',
  scrim: 'rgba(5, 8, 18, 0.65)',
  /** Near-black backdrop for the full-screen image viewer. */
  viewer: 'rgba(0, 0, 0, 0.92)',
  /** Deep vignette behind the welcome/setup backdrops. */
  vignette: '#04050E',
} as const;

/**
 * Transparent gradient stops. Gradient arrays must end in one of these rather
 * than a hand-written `rgba(...,0)` that silently stops matching the theme.
 */
export const fade = {
  accent: 'rgba(51, 217, 232, 0)',
  violet: 'rgba(67, 56, 202, 0)',
  bg: 'rgba(15, 15, 35, 0)',
  /** Transparent end of `scrim` — use behind full-screen media. */
  scrim: 'rgba(5, 8, 18, 0)',
  /** Transparent end of the card scrim — matches `overlay.card`. */
  card: 'rgba(6, 10, 24, 0)',
  white: 'rgba(255, 255, 255, 0)',
  black: 'rgba(0, 0, 0, 0)',
} as const;

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export const spacing = {
  /** Hairline gap — the step below `xs`. */
  xxs: 2,
  xs: 4,
  /** Intermediate step between `xs` and `sm`. */
  xs2: 6,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  /** Section gutters and tablet-safe margins. */
  xxxl: 48,
  huge: 64,
  /** Default horizontal screen padding. */
  gutter: 16,
} as const;

export const radius = {
  xs: 6,
  /** Alias of `sm` for call sites named by value. */
  r10: 10,
  sm: 10,
  /** Alias of `md2` for call sites named by value. */
  r14: 14,
  /** Intermediate step the old scale was missing (badges, chips, inputs). */
  md2: 14,
  md: 18,
  /** Card step between `md` and `lg`. */
  r20: 20,
  lg: 22,
  xl: 32,
  pill: 999,
  full: 9999,
  /** 2.5px progress tracks. */
  progress: 2.5,
  /** Tiny status dots. */
  dot: 3,
} as const;

export const border = {
  thin: 1,
  medium: 2,
  thick: 3,
} as const;

/** Icon glyph sizes. Pair with `control` for the touch target, not the glyph. */
export const icon = {
  xs: 12,
  sm: 16,
  md: 20,
  lg: 24,
  xl: 32,
} as const;

/**
 * Touch targets. `md` is the legacy 44pt floor; use `touch` (48dp) for
 * Android-facing controls. Tiny visuals get `hitSlop` derived from
 * `(target - visual) / 2`.
 */
export const control = {
  sm: 32,
  md: 44,
  /** Android 48dp minimum touch target; visual glyphs may be smaller. */
  touch: 48,
  lg: 56,
  xl: 64,
} as const;

/** Dimming roles — replaces ad-hoc 0.4/0.45/0.55/0.7/0.8/0.85 literals. */
export const opacity = {
  disabled: 0.4,
  pressed: 0.7,
  muted: 0.6,
  played: 0.45,
  hint: 0.8,
} as const;

/** Stacking order. Never write a raw zIndex. */
export const layers = {
  base: 0,
  dock: 20,
  sheet: 100,
  toast: 200,
  splash: 1000,
} as const;

/**
 * Fixed chrome measurements. Screens use `miniPlayer + tabBar` as their
 * bottom scroll inset so content can never hide under the dock.
 */
export const layout = {
  /** Docked mini-player height (excludes tab bar). */
  miniPlayer: 64,
  /** Native tab bar height on iOS; Android is close enough for inset math. */
  tabBar: 49,
  /** Safe content width on a phone; caps line length on larger devices. */
  maxContentWidth: 560,
  screenPadding: 16,
} as const;

export const breakpoints = {
  /** Below this, hero type and two-column layouts must downscale. */
  sm: 380,
  md: 600,
  lg: 900,
} as const;

// ---------------------------------------------------------------------------
// Type
// ---------------------------------------------------------------------------

export const fonts = {
  display: 'Righteous_400Regular',
  body: 'Poppins_400Regular',
  /** True italic face — custom fonts do not synthesize obliques reliably. */
  bodyItalic: 'Poppins_400Regular_Italic',
  bodyMedium: 'Poppins_500Medium',
  bodySemiBold: 'Poppins_600SemiBold',
  bodyBold: 'Poppins_700Bold',
  /**
   * Platform monospace, used for code blocks and sheet coordinates.
   * `Menlo` only exists on iOS — Android and web fall back to a proportional
   * face if it is named directly.
   */
  mono:
    Platform.select({ ios: 'Menlo', android: 'monospace', web: 'ui-monospace, SFMono-Regular, Menlo, monospace' }) ??
    'monospace',
} as const;

/**
 * Every role carries its own `lineHeight` and tracking. Do not override these
 * per screen — if a screen needs something different, the scale is missing a
 * role.
 */
export const type = {
  hero: { fontFamily: fonts.display, fontSize: 64, lineHeight: 68, letterSpacing: -1 },
  displayLg: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34, letterSpacing: 0.4 },
  display: { fontFamily: fonts.display, fontSize: 22, lineHeight: 28, letterSpacing: 0.3 },
  /** One title scale for every screen header, across all header variants. */
  screenTitle: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 20,
    lineHeight: 26,
    letterSpacing: -0.2,
  },
  /** Section label above a group of related rows. */
  sectionTitle: { fontFamily: fonts.bodySemiBold, fontSize: 16, lineHeight: 22, letterSpacing: 0.1 },
  /** Secondary line under a title: counts, dates, short status. */
  metadata: { fontFamily: fonts.body, fontSize: 12, lineHeight: 17 },
  /** Screen-level title, e.g. a playlist name. */
  title: { fontFamily: fonts.bodySemiBold, fontSize: 20, lineHeight: 26 },
  heading: { fontFamily: fonts.bodySemiBold, fontSize: 16, lineHeight: 22 },
  bodyLg: { fontFamily: fonts.body, fontSize: 16, lineHeight: 24 },
  /**
   * Full-screen timed lyric line. Deliberately larger than every UI role and
   * without a fixed `lineHeight`: translated sheets wrap at arbitrary lengths,
   * and line height must follow the font scale instead of clipping it.
   */
  lyric: { fontFamily: fonts.bodyBold, fontSize: 26, letterSpacing: -0.3 },
  /** Untimed lyrics reader — long-form leading. */
  lyricPlain: { fontFamily: fonts.body, fontSize: 17, lineHeight: 29 },
  body: { fontFamily: fonts.body, fontSize: 14, lineHeight: 20 },
  bodyMedium: { fontFamily: fonts.bodyMedium, fontSize: 14, lineHeight: 20 },
  bodySemiBold: { fontFamily: fonts.bodySemiBold, fontSize: 14, lineHeight: 20 },
  bodyBold: { fontFamily: fonts.bodyBold, fontSize: 14, lineHeight: 20 },
  bodySm: { fontFamily: fonts.body, fontSize: 12, lineHeight: 16 },
  /** Inline and block code across chat replies and file previews. */
  code: { fontFamily: fonts.mono, fontSize: 13, lineHeight: 20 },
  caption: { fontFamily: fonts.bodyMedium, fontSize: 12, lineHeight: 16 },
  label: { fontFamily: fonts.bodySemiBold, fontSize: 11, lineHeight: 14, letterSpacing: 0.4 },
  overline: { fontFamily: fonts.bodyBold, fontSize: 10, lineHeight: 14, letterSpacing: 0.8 },
  micro: { fontFamily: fonts.bodyBold, fontSize: 10, lineHeight: 13 },
  button: { fontFamily: fonts.bodySemiBold, fontSize: 14, lineHeight: 18 },
  /** Timecodes and counters — add `fontVariant: ['tabular-nums']` at the call site. */
  timecode: { fontFamily: fonts.bodyMedium, fontSize: 12, lineHeight: 16, letterSpacing: 0.2 },
} as const;

// ---------------------------------------------------------------------------
// Motion
// ---------------------------------------------------------------------------

export const motion = {
  fast: 150,
  base: 250,
  slow: 400,
  /** Kept for existing call sites; prefer fast/base/slow in new code. */
  micro: 160,
  move: 220,
  standard: 240,
  entrance: 300,
  wow: 480,
  /** Progress fill — one duration everywhere (player, mini-player, hero). */
  progress: 320,
  /** Skeleton shimmer cycle. */
  skeleton: 1100,
  /** Delay between staggered section entrances. */
  stagger: 60,
} as const;

/**
 * Cubic-bezier control points, as plain arrays so this file stays free of
 * runtime imports. Use with `Easing.bezier(...easings.standard)`.
 */
export const easings = {
  standard: [0.2, 0, 0, 1],
  decelerate: [0, 0, 0.2, 1],
  accelerate: [0.4, 0, 1, 1],
} as const;

/**
 * Reanimated spring presets. `press` snaps with no visible bounce —
 * it is the ONE press feel for the whole app (see PressableScale).
 */
export const springs = {
  press: { damping: 26, stiffness: 420, mass: 0.6 },
  gentle: { damping: 22, stiffness: 220, mass: 0.7 },
  bouncy: { damping: 13, stiffness: 190, mass: 0.7 },
  /** Settles a sheet or player after a drag. */
  settle: { damping: 18, stiffness: 220, mass: 0.8 },
  /** Fast dismissal; no overshoot. */
  dismiss: { damping: 26, stiffness: 300, mass: 0.7 },
  /** Small scale pop on selection. */
  pop: { damping: 11, stiffness: 340, mass: 0.5 },
} as const;

// ---------------------------------------------------------------------------
// Composites
// ---------------------------------------------------------------------------

export const gradients = {
  aurora: ['#4338CA', '#33D9E8'] as const,
  violet: ['#4338CA', '#7C3AED'] as const,
  midnight: ['#1E1B4B', '#312E81'] as const,
  /** @deprecated Not part of the brand. Migrate to `aurora` / `midnight`. */
  ember: ['#F97316', '#DB2777'] as const,
  /** @deprecated Not part of the brand. Migrate to `aurora` / `midnight`. */
  teal: ['#0EA5E9', '#14B8A6'] as const,
};

export const shadow = {
  bubble: {
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 9,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
  floating: {
    shadowColor: '#000000',
    shadowOpacity: 0.24,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 7 },
    elevation: 8,
  },
  /** Drop shadow for the player's floating artwork — present, not heavy. */
  art: {
    shadowColor: '#000000',
    shadowOpacity: 0.32,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  /** Softer halo for stacked cards — several panels share one screen. */
  cardGlow: {
    shadowColor: '#33D9E8',
    shadowOpacity: 0.12,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 0 },
    elevation: 10,
  },
} as const;
