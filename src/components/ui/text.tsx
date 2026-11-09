import { Text, type TextProps } from 'react-native';

import { fonts, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors } from '@/theme';

export type TextVariant = keyof typeof type;

export type TextTone =
  | 'primary'
  | 'secondary'
  | 'accent'
  | 'danger'
  | 'success'
  | 'warning'
  | 'muted'
  | 'onAccent';

/**
 * Tone → palette-role keys, resolved against the active theme at render —
 * the old import-time record froze the shipped accent into every text node.
 */
const TONE_KEYS: Record<TextTone, keyof ThemeColors> = {
  primary: 'text',
  secondary: 'textSecondary',
  accent: 'accent',
  danger: 'danger',
  success: 'success',
  warning: 'warning',
  muted: 'textSecondary',
  onAccent: 'onAccent',
};

type AppTextProps = TextProps & {
  variant?: TextVariant;
  tone?: TextTone;
  /** Render with the monospace face (code, sheet coordinates). */
  mono?: boolean;
};

/**
 * One text primitive for the whole app.
 *
 * Typography lives in the token scale, so screens choose a role and a tone
 * instead of re-declaring fontFamily/fontSize/lineHeight at every call site.
 */
export function AppText({
  variant = 'body',
  tone = 'primary',
  mono = false,
  style,
  ...rest
}: AppTextProps) {
  const tc = useThemedColors();
  return (
    <Text
      {...rest}
      style={[
        type[variant],
        mono && { fontFamily: fonts.mono },
        { color: tc[TONE_KEYS[tone]] },
        style,
      ]}
    />
  );
}
