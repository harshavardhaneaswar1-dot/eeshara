import { withAlpha, type Palette, type ThemeColors } from './palettes';

/**
 * Derives a player palette from the dominant tone of the current artwork.
 *
 * When Settings → Appearance → Auto is on, the app-wide theme provider swaps
 * its palette for this one, so every colour the app paints — page washes, the
 * ambient glow behind the artwork, play buttons, progress fills, tabs and
 * sheets — follows the song. Only the brand family is rebuilt: neutrals, text
 * and status colours stay inherited from the selected theme, and the derived
 * background is always deep enough that every one of those neutrals keeps its
 * contrast. A cover whose colour cannot be read leaves the selected theme in
 * place as the fallback.
 */

const MIN_ACCENT_LUMINANCE = 0.3;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

type Hsl = { h: number; s: number; l: number };

function hexToHsl(hex: string): Hsl | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  const r = ((value >> 16) & 255) / 255;
  const g = ((value >> 8) & 255) / 255;
  const b = (value & 255) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return { h: 0, s: 0, l };

  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let h: number;
  if (max === r) h = (g - b) / delta + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / delta + 2;
  else h = (r - g) / delta + 4;

  return { h: h * 60, s, l };
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;

  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const channel = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/** WCAG relative luminance, used to keep the derived accent readable. */
function relativeLuminance(hex: string): number {
  const value = parseInt(hex.slice(1), 16);
  const linear = (v: number) => {
    const channel = v / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * linear((value >> 16) & 255) +
    0.7152 * linear((value >> 8) & 255) +
    0.0722 * linear(value & 255)
  );
}

export function deriveArtworkPalette(base: Palette, dominant: string): Palette {
  const hsl = hexToHsl(dominant);
  if (!hsl) return base;

  const h = hsl.h;
  const sat = clamp(hsl.s, 0, 0.92);
  // A truly monochrome cover (black, white, greyscale print) gets a neutral
  // player rather than an invented hue; everything else is tinted by its tone.
  const neutral = sat < 0.04;
  const tone = (hue: number, s: number, l: number) => hslToHex(hue, neutral ? 0 : s, l);

  const bg = tone(h, clamp(sat * 0.4, 0.1, 0.38), 0.058);
  const midnight0 = tone(h, clamp(sat * 0.45, 0.12, 0.38), 0.135);
  const midnight1 = tone(h, clamp(sat * 0.5, 0.14, 0.42), 0.205);
  const ambient = tone(h, clamp(sat * 0.9, 0.16, 0.72), 0.34);
  const secondary = tone(h + 32, clamp(sat, 0.14, 0.78), 0.56);

  // The accent is what the play button and progress bar are painted with, so
  // lift it until the theme's dark `onAccent` ink stays readable on top.
  let accentL = clamp(hsl.l, 0.62, 0.72);
  let accent = tone(h, clamp(sat, 0.12, 0.82), accentL);
  for (let i = 0; i < 12 && relativeLuminance(accent) < MIN_ACCENT_LUMINANCE; i += 1) {
    accentL = Math.min(0.86, accentL + 0.02);
    accent = tone(h, clamp(sat, 0.12, 0.82), accentL);
  }

  const colors: ThemeColors = {
    ...base.colors,
    bg,
    // Same surface recipe as the shipped themes: a dark stop for raised
    // panels and the ambient tone for translucent overlays.
    surface1: withAlpha(midnight0, 0.45),
    surface2: withAlpha(ambient, 0.28),
    accent,
    accentSoft: withAlpha(accent, 0.18),
    focusRing: accent,
    accentFaint: withAlpha(accent, 0.12),
    accentBorder: withAlpha(accent, 0.4),
    accentLine: withAlpha(accent, 0.25),
    ambientViolet: withAlpha(ambient, 0.45),
    ambientVioletSoft: withAlpha(ambient, 0.35),
    ambientFade: withAlpha(bg, 0.2),
  };

  return {
    ...base,
    swatch: [accent, ambient],
    colors,
    gradients: {
      aurora: [ambient, accent],
      violet: [ambient, secondary],
      midnight: [midnight0, midnight1],
    },
    fade: {
      ...base.fade,
      bg: withAlpha(bg, 0),
      accent: withAlpha(accent, 0),
      violet: withAlpha(ambient, 0),
    },
    shadow: {
      ...base.shadow,
      cardGlow: { ...base.shadow.cardGlow, shadowColor: accent },
    },
  };
}
