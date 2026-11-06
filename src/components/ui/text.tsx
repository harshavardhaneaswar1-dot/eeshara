import { Text, type TextProps } from 'react-native';

import { colors, fonts, type } from '@/constants/tokens';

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

const TONES: Record<TextTone, string> = {
  primary: colors.text,
  secondary: colors.textSecondary,
  accent: colors.accent,
  danger: colors.danger,
  success: colors.success,
  warning: colors.warning,
  muted: colors.textSecondary,
  onAccent: colors.onAccent,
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
  return (
    <Text
      {...rest}
      style={[
        type[variant],
        mono && { fontFamily: fonts.mono },
        { color: TONES[tone] },
        style,
      ]}
    />
  );
}
