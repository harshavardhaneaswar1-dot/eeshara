/**
 * Code-drawn ambient backdrops.
 *
 * The welcome and setup screens used to share a single static JPEG. These
 * palettes render the same idea with SVG gradients, so the backdrop is crisp
 * at any resolution and can be re-coloured without shipping new artwork.
 *
 * A future appearance picker can list `BACKDROP_PALETTES` and pass the chosen
 * `id` to `<AmbientBackdrop palette=… />`; `swatch` is ready for a preview chip.
 */

export type BackdropPaletteId = 'aurora' | 'violet' | 'sunset' | 'emerald' | 'neon';

export type BackdropGlow = {
  /** Centre position as fractions of the screen. */
  x: number;
  y: number;
  /** Radius as a fraction of screen width. */
  radius: number;
  color: string;
  opacity: number;
};

export type BackdropRibbon = {
  /** Baseline height as a fraction of screen height. */
  y: number;
  /** Wave amplitude as a fraction of screen height. */
  amplitude: number;
  /** Core stroke width as a fraction of screen width. */
  width: number;
  color: string;
  /** Brighter inner stroke. */
  core: string;
  opacity: number;
};

export type BackdropNote = {
  /** Glyph path drawn inside a 100 × 100 box. */
  path: string;
  /** Centre position as fractions of the screen. */
  x: number;
  y: number;
  /** Glyph height as a fraction of screen width. */
  size: number;
  color: string;
  opacity: number;
  /** Slow vertical float amplitude as a fraction of screen height. */
  drift: number;
  /** Float duration in milliseconds. */
  duration: number;
};

export type BackdropBars = {
  /** Centre position as fractions of the screen. */
  x: number;
  y: number;
  /** Bar width as a fraction of screen width. */
  width: number;
  /** Gap between bars as a fraction of screen width. */
  gap: number;
  /** Peak bar heights as fractions of screen width. */
  heights: readonly number[];
  color: string;
  opacity: number;
};

export type BackdropPalette = {
  id: BackdropPaletteId;
  label: string;
  /** Two-colour preview for a future appearance picker. */
  swatch: readonly [string, string];
  base: readonly [string, string, string];
  glows: readonly BackdropGlow[];
  ribbons: readonly BackdropRibbon[];
  /** Optional floating glyphs; only palettes that define them render any. */
  notes?: readonly BackdropNote[];
  /** Optional audio visualizer; only palettes that define it render one. */
  bars?: BackdropBars;
};

/** Eighth note (♪) drawn inside a 100 × 100 box. */
const NOTE_EIGHTH =
  'M 4 74 C 4 60 20 54 34 58 C 48 62 52 76 44 85 C 36 94 18 92 10 85 C 6 81 4 78 4 74 Z ' +
  'M 42 8 H 50 V 66 H 42 Z ' +
  'M 50 10 C 64 16 72 28 68 44 C 66 34 60 26 50 24 Z';

/** Beamed note pair (♫) drawn inside a 100 × 100 box. */
const NOTE_BEAMED =
  'M 3 82 C 3 72 14 68 25 71 C 36 74 38 84 30 89 C 22 94 10 92 5 87 C 3.5 85.5 3 84 3 82 Z ' +
  'M 55 74 C 55 64 66 60 77 63 C 88 66 90 76 82 81 C 74 86 62 84 57 79 C 55.5 77.5 55 76 55 74 Z ' +
  'M 29 14 H 37 V 76 H 29 Z ' +
  'M 81 6 H 89 V 68 H 81 Z ' +
  'M 29 12 L 89 2 L 89 18 L 29 28 Z';

export const BACKDROP_PALETTES: readonly BackdropPalette[] = [
  {
    id: 'aurora',
    label: 'Aurora',
    swatch: ['#06060F', '#33D9E8'],
    base: ['#06060F', '#0C0D26', '#070714'],
    glows: [
      { x: 0.1, y: 0.74, radius: 0.62, color: '#33D9E8', opacity: 0.28 },
      { x: 0.92, y: 0.1, radius: 0.5, color: '#4338CA', opacity: 0.34 },
      { x: 0.55, y: 0.42, radius: 0.52, color: '#0EA5E9', opacity: 0.12 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#33D9E8',
        core: '#A5F3FC',
        opacity: 0.9,
      },
      {
        y: 0.585,
        amplitude: 0.05,
        width: 0.062,
        color: '#22D3EE',
        core: '#CFFAFE',
        opacity: 0.8,
      },
      {
        y: 0.655,
        amplitude: 0.038,
        width: 0.036,
        color: '#5B4CF0',
        core: '#C7D2FE',
        opacity: 0.75,
      },
    ],
  },
  {
    id: 'violet',
    label: 'Violet',
    swatch: ['#080512', '#A78BFA'],
    base: ['#080512', '#170E2E', '#0A0616'],
    glows: [
      { x: 0.1, y: 0.74, radius: 0.62, color: '#8B5CF6', opacity: 0.3 },
      { x: 0.92, y: 0.1, radius: 0.5, color: '#D946EF', opacity: 0.3 },
      { x: 0.55, y: 0.42, radius: 0.52, color: '#6366F1', opacity: 0.14 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#A78BFA',
        core: '#EDE9FE',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#C084FC',
        core: '#FAE8FF',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#E879F9',
        core: '#FCE7F3',
        opacity: 0.7,
      },
    ],
  },
  {
    id: 'sunset',
    label: 'Sunset',
    swatch: ['#120609', '#FB7185'],
    base: ['#120609', '#24101A', '#0D0508'],
    glows: [
      { x: 0.08, y: 0.76, radius: 0.64, color: '#FB7185', opacity: 0.3 },
      { x: 0.94, y: 0.1, radius: 0.52, color: '#FB923C', opacity: 0.3 },
      { x: 0.55, y: 0.4, radius: 0.5, color: '#F43F5E', opacity: 0.12 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#FB7185',
        core: '#FFE4E6',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#FB923C',
        core: '#FFEDD5',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#F43F5E',
        core: '#FFE4E6',
        opacity: 0.7,
      },
    ],
  },
  {
    id: 'emerald',
    label: 'Emerald',
    swatch: ['#04100C', '#2DD4BF'],
    base: ['#04100C', '#0A201A', '#05110D'],
    glows: [
      { x: 0.1, y: 0.74, radius: 0.62, color: '#2DD4BF', opacity: 0.28 },
      { x: 0.92, y: 0.1, radius: 0.5, color: '#10B981', opacity: 0.3 },
      { x: 0.55, y: 0.42, radius: 0.52, color: '#38BDF8', opacity: 0.1 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#2DD4BF',
        core: '#CCFBF1',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#34D399',
        core: '#D1FAE5',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#38BDF8',
        core: '#E0F2FE',
        opacity: 0.7,
      },
    ],
  },
  {
    id: 'neon',
    label: 'Neon Blue',
    swatch: ['#001B70', '#00CFFF'],
    base: ['#001B70', '#001044', '#00051C'],
    glows: [
      { x: 0.8, y: 0.04, radius: 0.55, color: '#00A6FF', opacity: 0.34 },
      { x: 1.02, y: 0.42, radius: 0.48, color: '#0066FF', opacity: 0.32 },
      { x: 0.02, y: 0.8, radius: 0.6, color: '#00CFFF', opacity: 0.26 },
      { x: 0.55, y: 0.55, radius: 0.5, color: '#004CFF', opacity: 0.14 },
    ],
    ribbons: [],
    notes: [
      {
        path: NOTE_BEAMED,
        x: 0.17,
        y: 0.5,
        size: 0.15,
        color: '#22D3EE',
        opacity: 0.7,
        drift: 0.014,
        duration: 7200,
      },
      {
        path: NOTE_EIGHTH,
        x: 0.82,
        y: 0.68,
        size: 0.11,
        color: '#38BDF8',
        opacity: 0.6,
        drift: 0.011,
        duration: 8600,
      },
      {
        path: NOTE_EIGHTH,
        x: 0.32,
        y: 0.74,
        size: 0.085,
        color: '#00CFFF',
        opacity: 0.5,
        drift: 0.009,
        duration: 9800,
      },
      {
        path: NOTE_BEAMED,
        x: 0.9,
        y: 0.32,
        size: 0.075,
        color: '#60A5FA',
        opacity: 0.4,
        drift: 0.008,
        duration: 10_400,
      },
    ],
    bars: {
      x: 0.86,
      y: 0.47,
      width: 0.012,
      gap: 0.024,
      heights: [0.04, 0.085, 0.17, 0.11, 0.055],
      color: '#00BFFF',
      opacity: 0.62,
    },
  },
];

export function getBackdropPalette(id: BackdropPaletteId = 'aurora'): BackdropPalette {
  return BACKDROP_PALETTES.find((palette) => palette.id === id) ?? BACKDROP_PALETTES[0]!;
}
