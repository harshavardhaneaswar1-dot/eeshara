import { usePathname } from 'expo-router';

import { layout, spacing } from '@/constants/tokens';

/**
 * Routes where `_layout.tsx` does not mount the floating mini-player.
 * Keep in sync with `HIDDEN_BUBBLE_ROUTES` there; the two live apart because
 * the layout needs the list at module scope and screens need it at runtime.
 */
const HIDDEN_BUBBLE_ROUTES = [
  '/',
  '/setup',
  '/player',
  '/lyrics',
  '/queue',
  '/file-viewer',
] as const;

/** Tab screens render their own bubble above the native tab bar. */
const TAB_ROUTES = ['/home', '/search', '/library', '/files', '/assistant'] as const;

/**
 * Bottom padding a pushed screen's scroll surface needs so its final row
 * clears the floating mini-player. Tab roots return 0 because `TabScreen`
 * owns the bubble and their panes reserve `layout.miniPlayer` themselves;
 * the hidden routes have no bubble at all. The welcome screen has no scroll
 * content to protect.
 */
export function useMiniPlayerInset(): number {
  const pathname = usePathname();
  if (pathname === '/') return 0;
  if ((TAB_ROUTES as readonly string[]).includes(pathname)) return 0;
  if ((HIDDEN_BUBBLE_ROUTES as readonly string[]).includes(pathname)) return 0;
  return layout.miniPlayer + spacing.sm;
}
