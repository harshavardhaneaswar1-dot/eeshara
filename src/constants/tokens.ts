/**
 * Midnight Audio design tokens.
 * Semantic roles only — components must reference these, never raw hex.
 * Palette structure follows the music-streaming skill spec (dark + album-art
 * vibrancy), with the app's cyan brand accent preserved for consistency
 * with the locked welcome/setup screens.
 */

export const colors = {
  bg: '#0F0F23',
  surface: 'rgba(30, 27, 75, 0.45)',
  surfaceRaised: 'rgba(67, 56, 202, 0.28)',
  glass: 'rgba(255, 255, 255, 0.12)',
  glassStrong: 'rgba(15, 18, 34, 0.94)',
  hairline: '#312E81',
  hairlineSoft: 'rgba(255, 255, 255, 0.14)',
  text: '#F8FAFC',
  textSecondary: '#A5B4C6',
  accent: '#33D9E8',
  accentSoft: 'rgba(51, 217, 232, 0.18)',
  accentInk: '#06272E',
  danger: '#F07178',
  dangerSoft: 'rgba(240, 113, 120, 0.14)',
  dangerBorder: 'rgba(240, 113, 120, 0.5)',
  scrim: 'rgba(5, 8, 18, 0.65)',
  /** Frosted overlay for controls sitting on top of artwork. */
  overlay: 'rgba(9, 11, 26, 0.62)',
  /** Softer scrim for image-backed cards. */
  scrimSoft: 'rgba(6, 10, 24, 0.45)',
  /** Faint scrim for home card artwork — brightens art while keeping text legible. */
  scrimFaint: 'rgba(6, 10, 24, 0.28)',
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
  ambientMid: 'rgba(15, 15, 35, 0.35)',
  /** Skeleton shimmer sweep highlight. */
  shimmer: 'rgba(255, 255, 255, 0.05)',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  xs: 6,
  sm: 10,
  md: 18,
  lg: 22,
  xl: 32,
  pill: 999,
} as const;

export const fonts = {
  display: 'Righteous_400Regular',
  body: 'Poppins_400Regular',
  bodyMedium: 'Poppins_500Medium',
  bodySemiBold: 'Poppins_600SemiBold',
  bodyBold: 'Poppins_700Bold',
} as const;

export const type = {
  hero: { fontFamily: fonts.display, fontSize: 64, letterSpacing: -1 },
  displayLg: { fontFamily: fonts.display, fontSize: 28, letterSpacing: 0.4 },
  display: { fontFamily: fonts.display, fontSize: 22, letterSpacing: 0.3 },
  heading: { fontFamily: fonts.bodySemiBold, fontSize: 16 },
  body: { fontFamily: fonts.body, fontSize: 14 },
  bodySm: { fontFamily: fonts.body, fontSize: 12 },
  label: { fontFamily: fonts.bodySemiBold, fontSize: 11 },
  micro: { fontFamily: fonts.bodyBold, fontSize: 10 },
} as const;

export const motion = {
  micro: 160,
  move: 220,
  standard: 240,
  entrance: 300,
  wow: 480,
  /** Delay between staggered section entrances. */
  stagger: 60,
} as const;

/**
 * Reanimated spring presets. `press` snaps with no visible bounce —
 * it is the ONE press feel for the whole app (see PressableScale).
 */
export const springs = {
  press: { damping: 26, stiffness: 420, mass: 0.6 },
  gentle: { damping: 22, stiffness: 220, mass: 0.7 },
  bouncy: { damping: 13, stiffness: 190, mass: 0.7 },
} as const;

export const gradients = {
  aurora: ['#4338CA', '#33D9E8'] as const,
  violet: ['#4338CA', '#7C3AED'] as const,
  ember: ['#F97316', '#DB2777'] as const,
  teal: ['#0EA5E9', '#14B8A6'] as const,
  midnight: ['#1E1B4B', '#312E81'] as const,
};

export const shadow = {
  bubble: {
    shadowColor: '#000000',
    shadowOpacity: 0.4,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  floating: {
    shadowColor: '#000000',
    shadowOpacity: 0.35,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 12,
  },
  /** Deep drop shadow for the player's floating artwork. */
  art: {
    shadowColor: '#000000',
    shadowOpacity: 0.5,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 14 },
    elevation: 14,
  },
  /** Cyan halo that makes a glass panel feel lit from within. */
  panelGlow: {
    shadowColor: '#33D9E8',
    shadowOpacity: 0.22,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 0 },
    elevation: 14,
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
