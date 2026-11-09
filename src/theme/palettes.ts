/**
 * User-selectable colour themes.
 *
 * A theme recolours only the brand family — the accent scale, the ambient
 * glows behind the player/stats/tabs, the accent gradient stops, and the card
 * glow. Every neutral and status role (surfaces, text, hairlines, danger,
 * success, warning, source badges) is inherited from `constants/tokens`
 * unchanged, so the contrast rules that hold for Aurora hold for every theme.
 *
 * The themes mirror the backdrop palettes in
 * `constants/backdrops.ts` by the same ids: picking a theme also recolours the
 * welcome and setup backdrops, which read their palette by the same id. Aurora
 * is the shipped look, so its palette is derived to the exact current token values.
 */

import {
  colors as NEUTRAL_COLORS,
  fade as NEUTRAL_FADE,
  overlay as NEUTRAL_OVERLAY,
  shadow as NEUTRAL_SHADOW,
} from '@/constants/tokens';

export type ThemeId =
  | 'aurora'
  | 'violet'
  | 'sunset'
  | 'emerald'
  | 'neon'
  | 'orchid'
  | 'gold'
  | 'ocean'
  | 'lime'
  | 'amethyst'
  | 'sapphire'
  | 'ruby'
  | 'rosegold'
  | 'champagne'
  | 'copper'
  | 'mint'
  | 'platinum'
  | 'forest'
  | 'espresso';

/**
 * Widens the `as const` literal types from tokens.ts so palettes built from
 * derived rgba strings still satisfy the same shapes.
 */
type Widen<T> = T extends string
  ? string
  : T extends number
    ? number
    : { -readonly [K in keyof T]: Widen<T[K]> };

export type ThemeColors = Widen<typeof NEUTRAL_COLORS>;
export type ThemeFade = Widen<typeof NEUTRAL_FADE>;
export type ThemeOverlay = Widen<typeof NEUTRAL_OVERLAY>;
export type ThemeShadow = Widen<typeof NEUTRAL_SHADOW>;

/** Same shapes as `tokens.gradients`, minus the two deprecated recipes. */
export type ThemeGradients = {
  aurora: readonly [string, string];
  violet: readonly [string, string];
  midnight: readonly [string, string];
};

export type Palette = {
  id: ThemeId;
  label: string;
  /** Preview chip for the Settings cards: accent first, ambient second. */
  swatch: readonly [string, string];
  colors: ThemeColors;
  overlay: ThemeOverlay;
  gradients: ThemeGradients;
  fade: ThemeFade;
  shadow: ThemeShadow;
};

/**
 * #rrggbb → `rgba(r, g, b, a)`, formatted exactly like the hand-written
 * tokens so the derived Aurora palette is byte-identical to the shipped one.
 */
function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

export function withAlpha(color: string, opacity: number): string {
  return alpha(color, opacity);
}

/** Per-theme seed. Everything else is derived from these four decisions. */
type Seed = {
  /**
   * Page background. Aurora keeps the shipped navy; the others shift the same
   * deep dark toward the palette hue (darker or equal luminance, so every
   * neutral/text contrast holds).
   */
  bg: string;
  /** Interactive accent — buttons, tints, active states. */
  accent: string;
  /** Dark text/icon colour that sits on top of an accent fill. */
  ink: string;
  /** Ambient glow hue — player backdrop, tab ambient, violet-equivalent stops. */
  ambient: string;
  /** Second gradient stop for the `violet`-equivalent recipe. */
  secondary: string;
};

const AURORA_MIDNIGHT: readonly [string, string] = ['#1E1B4B', '#312E81'];

function palette(id: ThemeId, label: string, seed: Seed, midnight: readonly [string, string]): Palette {
  const { bg, accent, ink, ambient, secondary } = seed;
  return {
    id,
    label,
    swatch: [accent, ambient] as const,
    colors: {
      ...NEUTRAL_COLORS,
      bg,
      // The surface tiers wash the palette over the page — panels follow the
      // theme instead of staying indigo on a green or rose bg. Aurora stays
      // byte-exact: surface is the midnight stop at 0.45, raised is ambient at 0.28.
      surface: alpha(midnight[0], 0.45),
      surfaceRaised: alpha(ambient, 0.28),
      surface1: alpha(midnight[0], 0.45),
      surface2: alpha(ambient, 0.28),
      accent,
      accentSoft: alpha(accent, 0.18),
      accentInk: ink,
      onAccent: ink,
      focusRing: accent,
      accentFaint: alpha(accent, 0.12),
      accentBorder: alpha(accent, 0.4),
      accentLine: alpha(accent, 0.25),
      ambientViolet: alpha(ambient, 0.45),
      ambientVioletSoft: alpha(ambient, 0.35),
      ambientFade: alpha(bg, 0.2),
    },
    overlay: NEUTRAL_OVERLAY,
    gradients: {
      aurora: [ambient, accent] as const,
      violet: [ambient, secondary] as const,
      midnight,
    },
    fade: {
      ...NEUTRAL_FADE,
      bg: alpha(bg, 0),
      accent: alpha(accent, 0),
      violet: alpha(ambient, 0),
    },
    shadow: {
      ...NEUTRAL_SHADOW,
      cardGlow: { ...NEUTRAL_SHADOW.cardGlow, shadowColor: accent },
    },
  };
}

export const THEMES: Record<ThemeId, Palette> = {
  aurora: palette(
    'aurora',
    'Aurora',
    { bg: '#0F0F23', accent: '#33D9E8', ink: '#06272E', ambient: '#4338CA', secondary: '#7C3AED' },
    AURORA_MIDNIGHT,
  ),
  violet: palette(
    'violet',
    'Violet',
    { bg: '#131024', accent: '#A78BFA', ink: '#1E1042', ambient: '#6D28D9', secondary: '#D946EF' },
    ['#170E2E', '#2A1B54'],
  ),
  sunset: palette(
    'sunset',
    'Sunset',
    { bg: '#190F13', accent: '#FB7185', ink: '#2B0A12', ambient: '#9F1239', secondary: '#F43F5E' },
    ['#24101A', '#3D1626'],
  ),
  emerald: palette(
    'emerald',
    'Emerald',
    { bg: '#0C1611', accent: '#2DD4BF', ink: '#04211C', ambient: '#047857', secondary: '#10B981' },
    ['#0A201A', '#12352A'],
  ),
  neon: palette(
    'neon',
    'Neon Blue',
    { bg: '#0D1428', accent: '#00CFFF', ink: '#00234B', ambient: '#1D4ED8', secondary: '#00A6FF' },
    ['#001044', '#001B70'],
  ),
  orchid: palette(
    'orchid',
    'Orchid',
    { bg: '#1D0F24', accent: '#E879F9', ink: '#2B0A33', ambient: '#A21CAF', secondary: '#D946EF' },
    ['#281236', '#3A1C4E'],
  ),
  gold: palette(
    'gold',
    'Gold',
    { bg: '#1A1409', accent: '#FBBF24', ink: '#2E1F04', ambient: '#B45309', secondary: '#F97316' },
    ['#2A1D0C', '#3B2A10'],
  ),
  ocean: palette(
    'ocean',
    'Ocean',
    { bg: '#0C1626', accent: '#38BDF8', ink: '#04283F', ambient: '#075985', secondary: '#0EA5E9' },
    ['#12233D', '#1A3253'],
  ),
  lime: palette(
    'lime',
    'Lime',
    { bg: '#101606', accent: '#A3E635', ink: '#1A2E03', ambient: '#4D7C0F', secondary: '#84CC16' },
    ['#202A08', '#2D390E'],
  ),
  amethyst: palette(
    'amethyst',
    'Amethyst',
    { bg: '#0E0A20', accent: '#8B5CF6', ink: '#100620', ambient: '#4C1D95', secondary: '#C084FC' },
    ['#1C1044', '#2B1A5E'],
  ),
  sapphire: palette(
    'sapphire',
    'Sapphire',
    { bg: '#0B0E23', accent: '#818CF8', ink: '#0A0B2A', ambient: '#3730A3', secondary: '#A5B4FC' },
    ['#141B45', '#1F2860'],
  ),
  ruby: palette(
    'ruby',
    'Ruby',
    { bg: '#1B0A10', accent: '#F43F5E', ink: '#1F070D', ambient: '#9F1239', secondary: '#FB7185' },
    ['#2A1018', '#3B1A24'],
  ),
  rosegold: palette(
    'rosegold',
    'Rose Gold',
    { bg: '#1A0E12', accent: '#FDA4AF', ink: '#2B0A12', ambient: '#BE123C', secondary: '#FECDD3' },
    ['#28141A', '#361D26'],
  ),
  champagne: palette(
    'champagne',
    'Champagne',
    { bg: '#14110A', accent: '#F5E6C8', ink: '#2A2210', ambient: '#92703A', secondary: '#E7C88F' },
    ['#262014', '#352B1B'],
  ),
  copper: palette(
    'copper',
    'Copper',
    { bg: '#180D08', accent: '#F97316', ink: '#2B1204', ambient: '#C2410C', secondary: '#FDBA74' },
    ['#2E160B', '#40200E'],
  ),
  mint: palette(
    'mint',
    'Mint',
    { bg: '#091710', accent: '#6EE7B7', ink: '#04211C', ambient: '#065F46', secondary: '#A7F3D0' },
    ['#0F2318', '#182E22'],
  ),
  platinum: palette(
    'platinum',
    'Platinum',
    { bg: '#0B0F14', accent: '#CBD5E1', ink: '#0F172A', ambient: '#475569', secondary: '#94A3B8' },
    ['#141B22', '#1C2731'],
  ),
  forest: palette(
    'forest',
    'Forest',
    { bg: '#0B1410', accent: '#4ADE80', ink: '#0B2211', ambient: '#166534', secondary: '#86EFAC' },
    ['#12261C', '#1A3527'],
  ),
  espresso: palette(
    'espresso',
    'Espresso',
    { bg: '#171009', accent: '#D6B08C', ink: '#221408', ambient: '#8A5A2B', secondary: '#E8C9A8' },
    ['#2A1A0C', '#3A240F'],
  ),
};

export const DEFAULT_THEME: ThemeId = 'aurora';

/**
 * Flat render-time accessor: every colours field at top level plus the
 * composite recipes, so screen code reads `c`-free `t.accent`, `t.fade.violet`,
 * `t.gradients.aurora`, `t.shadow.cardGlow`, `t.overlay.sheet`. One identity
 * per palette — hooks memoise on it.
 */
export type ThemeAccess = ThemeColors & {
  id: ThemeId;
  label: string;
  fade: ThemeFade;
  gradients: ThemeGradients;
  shadow: ThemeShadow;
  overlay: ThemeOverlay;
};

function access(p: Palette): ThemeAccess {
  const { id, label, colors, fade, gradients, shadow, overlay } = p;
  return { ...colors, id, label, fade, gradients, shadow, overlay };
}

export const THEME_ACCESS: Record<ThemeId, ThemeAccess> = {
  aurora: access(THEMES.aurora),
  violet: access(THEMES.violet),
  sunset: access(THEMES.sunset),
  emerald: access(THEMES.emerald),
  neon: access(THEMES.neon),
  orchid: access(THEMES.orchid),
  gold: access(THEMES.gold),
  ocean: access(THEMES.ocean),
  lime: access(THEMES.lime),
  amethyst: access(THEMES.amethyst),
  sapphire: access(THEMES.sapphire),
  ruby: access(THEMES.ruby),
  rosegold: access(THEMES.rosegold),
  champagne: access(THEMES.champagne),
  copper: access(THEMES.copper),
  mint: access(THEMES.mint),
  platinum: access(THEMES.platinum),
  forest: access(THEMES.forest),
  espresso: access(THEMES.espresso),
};

/** Picker order: matches `BACKDROP_PALETTES`, Aurora (the shipped look) first. */
export const THEME_LIST: readonly Palette[] = [
  THEMES.aurora,
  THEMES.violet,
  THEMES.sunset,
  THEMES.emerald,
  THEMES.neon,
  THEMES.orchid,
  THEMES.gold,
  THEMES.ocean,
  THEMES.lime,
  THEMES.amethyst,
  THEMES.sapphire,
  THEMES.ruby,
  THEMES.rosegold,
  THEMES.champagne,
  THEMES.copper,
  THEMES.mint,
  THEMES.platinum,
  THEMES.forest,
  THEMES.espresso,
];

function isThemeId(value: string): value is ThemeId {
  return Object.prototype.hasOwnProperty.call(THEMES, value);
}

/** Storage-safe lookup: unknown or missing values fall back to the default. */
export function resolveThemeId(stored: string | null | undefined): ThemeId {
  return stored && isThemeId(stored) ? stored : DEFAULT_THEME;
}
