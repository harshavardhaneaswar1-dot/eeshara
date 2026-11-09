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

export type BackdropPaletteId =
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
  {
    id: 'orchid',
    label: 'Orchid',
    swatch: ['#1A0B22', '#E879F9'],
    base: ['#1A0B22', '#2A1338', '#110816'],
    glows: [
      { x: 0.1, y: 0.74, radius: 0.62, color: '#E879F9', opacity: 0.3 },
      { x: 0.92, y: 0.1, radius: 0.5, color: '#D946EF', opacity: 0.3 },
      { x: 0.55, y: 0.42, radius: 0.52, color: '#A21CAF', opacity: 0.14 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#E879F9',
        core: '#FCE7F3',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#C026D3',
        core: '#F5D0FE',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#A21CAF',
        core: '#FAE8FF',
        opacity: 0.7,
      },
    ],
  },
  {
    id: 'gold',
    label: 'Gold',
    swatch: ['#120C03', '#FBBF24'],
    base: ['#120C03', '#2A1D0C', '#0E0A04'],
    glows: [
      { x: 0.08, y: 0.76, radius: 0.64, color: '#FBBF24', opacity: 0.3 },
      { x: 0.94, y: 0.1, radius: 0.52, color: '#F97316', opacity: 0.28 },
      { x: 0.55, y: 0.4, radius: 0.5, color: '#F59E0B', opacity: 0.12 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#FBBF24',
        core: '#FEF3C7',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#F97316',
        core: '#FFEDD5',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#F59E0B',
        core: '#FDE68A',
        opacity: 0.7,
      },
    ],
  },
  {
    id: 'ocean',
    label: 'Ocean',
    swatch: ['#061E38', '#38BDF8'],
    base: ['#0E2A47', '#091522', '#040B12'],
    glows: [
      { x: 0.8, y: 0.04, radius: 0.55, color: '#0EA5E9', opacity: 0.34 },
      { x: 1.02, y: 0.42, radius: 0.48, color: '#0369A1', opacity: 0.32 },
      { x: 0.02, y: 0.8, radius: 0.6, color: '#38BDF8', opacity: 0.26 },
      { x: 0.55, y: 0.55, radius: 0.5, color: '#0284C7', opacity: 0.14 },
    ],
    ribbons: [],
    notes: [
      {
        path: NOTE_BEAMED,
        x: 0.17,
        y: 0.5,
        size: 0.15,
        color: '#7DD3FC',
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
        color: '#0EA5E9',
        opacity: 0.5,
        drift: 0.009,
        duration: 9800,
      },
      {
        path: NOTE_BEAMED,
        x: 0.9,
        y: 0.32,
        size: 0.075,
        color: '#93C5FD',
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
      color: '#38BDF8',
      opacity: 0.62,
    },
  },
  {
    id: 'lime',
    label: 'Lime',
    swatch: ['#0D1204', '#A3E635'],
    base: ['#0D1204', '#202A08', '#0F1505'],
    glows: [
      { x: 0.1, y: 0.74, radius: 0.62, color: '#A3E635', opacity: 0.28 },
      { x: 0.92, y: 0.1, radius: 0.5, color: '#84CC16', opacity: 0.3 },
      { x: 0.55, y: 0.42, radius: 0.52, color: '#38BDF8', opacity: 0.1 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#A3E635',
        core: '#ECFCCB',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#84CC16',
        core: '#D9F99D',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#4ADE80',
        core: '#DCFCE7',
        opacity: 0.7,
      },
    ],
  },
  {
    id: 'amethyst',
    label: 'Amethyst',
    swatch: ['#120A24', '#8B5CF6'],
    base: ['#120A24', '#1C1044', '#0B0618'],
    glows: [
      { x: 0.1, y: 0.74, radius: 0.62, color: '#8B5CF6', opacity: 0.3 },
      { x: 0.92, y: 0.1, radius: 0.5, color: '#C084FC', opacity: 0.28 },
      { x: 0.55, y: 0.42, radius: 0.52, color: '#6D28D9', opacity: 0.14 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#8B5CF6',
        core: '#EDE9FE',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#A78BFA',
        core: '#F5F3FF',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#C084FC',
        core: '#FAE8FF',
        opacity: 0.7,
      },
    ],
  },
  {
    id: 'sapphire',
    label: 'Sapphire',
    swatch: ['#0A1032', '#818CF8'],
    base: ['#0A1032', '#0B0E23', '#050614'],
    glows: [
      { x: 0.8, y: 0.04, radius: 0.55, color: '#A5B4FC', opacity: 0.32 },
      { x: 1.02, y: 0.42, radius: 0.48, color: '#4338CA', opacity: 0.3 },
      { x: 0.02, y: 0.8, radius: 0.6, color: '#818CF8', opacity: 0.26 },
      { x: 0.55, y: 0.55, radius: 0.5, color: '#3730A3', opacity: 0.14 },
    ],
    ribbons: [],
    notes: [
      {
        path: NOTE_BEAMED,
        x: 0.17,
        y: 0.5,
        size: 0.15,
        color: '#A5B4FC',
        opacity: 0.7,
        drift: 0.014,
        duration: 7200,
      },
      {
        path: NOTE_EIGHTH,
        x: 0.82,
        y: 0.68,
        size: 0.11,
        color: '#818CF8',
        opacity: 0.6,
        drift: 0.011,
        duration: 8600,
      },
      {
        path: NOTE_EIGHTH,
        x: 0.32,
        y: 0.74,
        size: 0.085,
        color: '#6366F1',
        opacity: 0.5,
        drift: 0.009,
        duration: 9800,
      },
      {
        path: NOTE_BEAMED,
        x: 0.9,
        y: 0.32,
        size: 0.075,
        color: '#93C5FD',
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
      color: '#818CF8',
      opacity: 0.62,
    },
  },
  {
    id: 'ruby',
    label: 'Ruby',
    swatch: ['#17070C', '#F43F5E'],
    base: ['#17070C', '#2A1018', '#0E050A'],
    glows: [
      { x: 0.08, y: 0.76, radius: 0.64, color: '#F43F5E', opacity: 0.3 },
      { x: 0.94, y: 0.1, radius: 0.52, color: '#E11D48', opacity: 0.28 },
      { x: 0.55, y: 0.4, radius: 0.5, color: '#BE123C', opacity: 0.12 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#F43F5E',
        core: '#FFE4E6',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#FB7185',
        core: '#FECDD3',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#E11D48',
        core: '#FFE4E6',
        opacity: 0.7,
      },
    ],
  },
  {
    id: 'rosegold',
    label: 'Rose Gold',
    swatch: ['#1A0E12', '#FDA4AF'],
    base: ['#1A0E12', '#28141A', '#120A0E'],
    glows: [
      { x: 0.08, y: 0.76, radius: 0.64, color: '#FDA4AF', opacity: 0.26 },
      { x: 0.94, y: 0.1, radius: 0.52, color: '#FB7185', opacity: 0.26 },
      { x: 0.55, y: 0.4, radius: 0.5, color: '#BE123C', opacity: 0.1 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#FDA4AF',
        core: '#FFF1F2',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#FECDD3',
        core: '#FFE4E6',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#FB7185',
        core: '#FFE4E6',
        opacity: 0.7,
      },
    ],
  },
  {
    id: 'champagne',
    label: 'Champagne',
    swatch: ['#14110A', '#F5E6C8'],
    base: ['#14110A', '#262014', '#0E0B08'],
    glows: [
      { x: 0.1, y: 0.74, radius: 0.62, color: '#F5E6C8', opacity: 0.24 },
      { x: 0.92, y: 0.1, radius: 0.5, color: '#B08D57', opacity: 0.3 },
      { x: 0.55, y: 0.42, radius: 0.52, color: '#E7C88F', opacity: 0.1 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#F5E6C8',
        core: '#FEFCF3',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#E7C88F',
        core: '#FDF6E3',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#B08D57',
        core: '#F5EDDA',
        opacity: 0.7,
      },
    ],
  },
  {
    id: 'copper',
    label: 'Copper',
    swatch: ['#180D08', '#F97316'],
    base: ['#180D08', '#2E160B', '#100805'],
    glows: [
      { x: 0.08, y: 0.76, radius: 0.64, color: '#F97316', opacity: 0.3 },
      { x: 0.94, y: 0.1, radius: 0.52, color: '#FB923C', opacity: 0.28 },
      { x: 0.55, y: 0.4, radius: 0.5, color: '#C2410C', opacity: 0.12 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#F97316',
        core: '#FFEDD5',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#FB923C',
        core: '#FFF7ED',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#C2410C',
        core: '#FED7AA',
        opacity: 0.7,
      },
    ],
  },
  {
    id: 'mint',
    label: 'Mint',
    swatch: ['#091710', '#6EE7B7'],
    base: ['#091710', '#0F2318', '#08150F'],
    glows: [
      { x: 0.1, y: 0.74, radius: 0.62, color: '#6EE7B7', opacity: 0.26 },
      { x: 0.92, y: 0.1, radius: 0.5, color: '#34D399', opacity: 0.28 },
      { x: 0.55, y: 0.42, radius: 0.52, color: '#2DD4BF', opacity: 0.1 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#6EE7B7',
        core: '#D1FAE5',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#34D399',
        core: '#A7F3D0',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#2DD4BF',
        core: '#CCFBF1',
        opacity: 0.7,
      },
    ],
  },
  {
    id: 'platinum',
    label: 'Platinum',
    swatch: ['#0B0F14', '#CBD5E1'],
    base: ['#0B0F14', '#141B22', '#080B0F'],
    glows: [
      { x: 0.1, y: 0.74, radius: 0.62, color: '#CBD5E1', opacity: 0.2 },
      { x: 0.92, y: 0.1, radius: 0.5, color: '#64748B', opacity: 0.26 },
      { x: 0.55, y: 0.42, radius: 0.52, color: '#94A3B8', opacity: 0.1 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#CBD5E1',
        core: '#F8FAFC',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#94A3B8',
        core: '#E2E8F0',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#64748B',
        core: '#CBD5E1',
        opacity: 0.7,
      },
    ],
  },
  {
    id: 'forest',
    label: 'Forest',
    swatch: ['#0B1410', '#4ADE80'],
    base: ['#0B1410', '#12261C', '#08100C'],
    glows: [
      { x: 0.1, y: 0.74, radius: 0.62, color: '#4ADE80', opacity: 0.26 },
      { x: 0.92, y: 0.1, radius: 0.5, color: '#22C55E', opacity: 0.28 },
      { x: 0.55, y: 0.42, radius: 0.52, color: '#84CC16', opacity: 0.1 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#4ADE80',
        core: '#DCFCE7',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#22C55E',
        core: '#BBF7D0',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#84CC16',
        core: '#ECFCCB',
        opacity: 0.7,
      },
    ],
  },
  {
    id: 'espresso',
    label: 'Espresso',
    swatch: ['#171009', '#D6B08C'],
    base: ['#171009', '#2A1A0C', '#0E0906'],
    glows: [
      { x: 0.08, y: 0.76, radius: 0.64, color: '#D6B08C', opacity: 0.24 },
      { x: 0.94, y: 0.1, radius: 0.52, color: '#E8C9A8', opacity: 0.24 },
      { x: 0.55, y: 0.4, radius: 0.5, color: '#8A5A2B', opacity: 0.12 },
    ],
    ribbons: [
      {
        y: 0.5,
        amplitude: 0.065,
        width: 0.09,
        color: '#D6B08C',
        core: '#F5EDE3',
        opacity: 0.9,
      },
      {
        y: 0.59,
        amplitude: 0.05,
        width: 0.062,
        color: '#E8C9A8',
        core: '#FAF3EA',
        opacity: 0.8,
      },
      {
        y: 0.66,
        amplitude: 0.038,
        width: 0.036,
        color: '#A16A38',
        core: '#F0E2D0',
        opacity: 0.7,
      },
    ],
  },
];

export function getBackdropPalette(id: BackdropPaletteId = 'aurora'): BackdropPalette {
  return BACKDROP_PALETTES.find((palette) => palette.id === id) ?? BACKDROP_PALETTES[0]!;
}
