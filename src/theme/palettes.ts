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
  | 'espresso'
  | 'oldbrass'
  | 'ambernoir'
  | 'oxblood'
  | 'burgundy'
  | 'tourmaline'
  | 'terracotta'
  | 'olive'
  | 'jade'
  | 'celadon'
  | 'peacock'
  | 'malachite'
  | 'porcelain'
  | 'onyx'
  | 'gunmetal'
  | 'prussian'
  | 'ember'
  | 'cashmere'
  | 'pewter'
  | 'obsidian'
  | 'mauve';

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
      surface1: alpha(midnight[0], 0.45),
      surface2: alpha(ambient, 0.28),
      accent,
      accentSoft: alpha(accent, 0.18),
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
  // -- The 2026 premium expansion. Same five-seed recipe; every accent was
  // luminance-checked against its derived background (≥4.5:1) and every ink
  // against its accent, so the frozen text/hairline roles stay safe.
  oldbrass: palette(
    'oldbrass',
    'Old Brass',
    { bg: '#161108', accent: '#D4AF37', ink: '#2E2504', ambient: '#6B4F12', secondary: '#A67C00' },
    ['#241D0B', '#332812'],
  ),
  ambernoir: palette(
    'ambernoir',
    'Amber Noir',
    { bg: '#12100A', accent: '#E8C766', ink: '#2B230A', ambient: '#584A1F', secondary: '#B48A3A' },
    ['#1E1A0E', '#2A2512'],
  ),
  oxblood: palette(
    'oxblood',
    'Oxblood',
    { bg: '#160807', accent: '#C96A64', ink: '#1F0805', ambient: '#5E201C', secondary: '#8B3A36' },
    ['#250F0B', '#341811'],
  ),
  burgundy: palette(
    'burgundy',
    'Burgundy Silk',
    { bg: '#160A10', accent: '#BE5F78', ink: '#1A050D', ambient: '#4A1A28', secondary: '#C0708E' },
    ['#210F18', '#2E1622'],
  ),
  tourmaline: palette(
    'tourmaline',
    'Tourmaline',
    { bg: '#160F14', accent: '#E572B4', ink: '#2A0F1F', ambient: '#571F3D', secondary: '#C0449B' },
    ['#221620', '#2F1E2B'],
  ),
  terracotta: palette(
    'terracotta',
    'Terracotta',
    { bg: '#171009', accent: '#D97D5B', ink: '#2B1409', ambient: '#5C3320', secondary: '#B4552E' },
    ['#241609', '#322010'],
  ),
  olive: palette(
    'olive',
    'Olive Grove',
    { bg: '#14170C', accent: '#9AAE5A', ink: '#232B0C', ambient: '#3E4A22', secondary: '#6F8F3A' },
    ['#1F240F', '#2B3116'],
  ),
  jade: palette(
    'jade',
    'Imperial Jade',
    { bg: '#0A1611', accent: '#1FA97C', ink: '#03251A', ambient: '#0F4A33', secondary: '#34D399' },
    ['#12241C', '#1A3128'],
  ),
  celadon: palette(
    'celadon',
    'Celadon',
    { bg: '#111512', accent: '#A9D6BC', ink: '#1E2E23', ambient: '#39523F', secondary: '#7AB89A' },
    ['#1B241E', '#262F29'],
  ),
  peacock: palette(
    'peacock',
    'Peacock',
    { bg: '#0B1516', accent: '#1098AD', ink: '#062A30', ambient: '#0F4954', secondary: '#22D3EE' },
    ['#122325', '#1A2F31'],
  ),
  malachite: palette(
    'malachite',
    'Malachite',
    { bg: '#0D1510', accent: '#2FD574', ink: '#052E14', ambient: '#145A2E', secondary: '#4ADE80' },
    ['#14241B', '#1D3025'],
  ),
  porcelain: palette(
    'porcelain',
    'Porcelain',
    { bg: '#121110', accent: '#F4EFEA', ink: '#262320', ambient: '#45423C', secondary: '#C9C4BA' },
    ['#1E1C1A', '#292624'],
  ),
  onyx: palette(
    'onyx',
    'Warm Onyx',
    { bg: '#111110', accent: '#D8D5CD', ink: '#26241F', ambient: '#3B3934', secondary: '#A8A49A' },
    ['#1B1B19', '#252422'],
  ),
  gunmetal: palette(
    'gunmetal',
    'Gunmetal',
    { bg: '#101418', accent: '#8F9BA6', ink: '#131820', ambient: '#2A323D', secondary: '#5B6773' },
    ['#171E24', '#202A32'],
  ),
  prussian: palette(
    'prussian',
    'Prussian Blue',
    { bg: '#0F1218', accent: '#5B7FB4', ink: '#0C1220', ambient: '#1E2E45', secondary: '#8FA8CC' },
    ['#171E2C', '#20293A'],
  ),
  ember: palette(
    'ember',
    'Ember Noir',
    { bg: '#160C08', accent: '#F4653A', ink: '#2B0F04', ambient: '#5C2412', secondary: '#FFA35C' },
    ['#22120B', '#2F1B0F'],
  ),
  cashmere: palette(
    'cashmere',
    'Cashmere',
    { bg: '#141110', accent: '#C9BEB0', ink: '#26211D', ambient: '#3F3831', secondary: '#9C9184' },
    ['#1F1B18', '#2B2621'],
  ),
  pewter: palette(
    'pewter',
    'Pewter',
    { bg: '#121315', accent: '#A7A9AC', ink: '#1F2022', ambient: '#33353A', secondary: '#7E8085' },
    ['#1B1D20', '#25282C'],
  ),
  obsidian: palette(
    'obsidian',
    'Obsidian White',
    { bg: '#0B0B0C', accent: '#EDEDED', ink: '#1C1C1E', ambient: '#2E2E30', secondary: '#B8B8B8' },
    ['#131315', '#1B1B1E'],
  ),
  mauve: palette(
    'mauve',
    'Purple Reign',
    { bg: '#120F18', accent: '#B39DDB', ink: '#1E1830', ambient: '#352C4E', secondary: '#D1B8F7' },
    ['#1B1726', '#251F34'],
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

/**
 * One flat accessor per palette OBJECT (not per id) — scoped palettes such as
 * the player's artwork-derived one have their own identity, and hooks/consumers
 * can still memoise on the stable result.
 */
const ACCESS_BY_PALETTE = new WeakMap<Palette, ThemeAccess>();

export function themeAccess(p: Palette): ThemeAccess {
  const cached = ACCESS_BY_PALETTE.get(p);
  if (cached) return cached;
  const value = access(p);
  ACCESS_BY_PALETTE.set(p, value);
  return value;
}

export const THEME_ACCESS: Record<ThemeId, ThemeAccess> = Object.fromEntries(
  (Object.entries(THEMES) as [ThemeId, Palette][]).map(([id, p]) => [id, themeAccess(p)]),
) as Record<ThemeId, ThemeAccess>;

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
  // 2026 premium expansion — same order as the seed table above.
  THEMES.oldbrass,
  THEMES.ambernoir,
  THEMES.oxblood,
  THEMES.burgundy,
  THEMES.tourmaline,
  THEMES.terracotta,
  THEMES.olive,
  THEMES.jade,
  THEMES.celadon,
  THEMES.peacock,
  THEMES.malachite,
  THEMES.porcelain,
  THEMES.onyx,
  THEMES.gunmetal,
  THEMES.prussian,
  THEMES.ember,
  THEMES.cashmere,
  THEMES.pewter,
  THEMES.obsidian,
  THEMES.mauve,
];

/**
 * The six looks surfaced directly on the Settings Appearance card. Everything
 * else lives behind "More themes" (`/appearance`), which lists every palette.
 */
export const FEATURED_THEME_IDS: readonly ThemeId[] = [
  'copper',
  'aurora',
  'gold',
  'lime',
  'platinum',
  'champagne',
];

function isThemeId(value: string): value is ThemeId {
  return Object.prototype.hasOwnProperty.call(THEMES, value);
}

/** Storage-safe lookup: unknown or missing values fall back to the default. */
export function resolveThemeId(stored: string | null | undefined): ThemeId {
  return stored && isThemeId(stored) ? stored : DEFAULT_THEME;
}
