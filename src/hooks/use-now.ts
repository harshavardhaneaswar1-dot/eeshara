import { useEffect, useState } from 'react';

/**
 * A ticking "now" sourced from timers, so render stays pure (no `Date.now()`
 * during render). Stays at 0 until the first tick lands — callers should treat
 * 0 as "clock not warm yet".
 */
export function useNow(intervalMs = 15_000, enabled = true): number {
  const [now, setNow] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const tick = () => setNow(Date.now());
    const timeout = setTimeout(tick, 0);
    const interval = setInterval(tick, intervalMs);
    return () => {
      clearTimeout(timeout);
      clearInterval(interval);
    };
  }, [enabled, intervalMs]);

  return now;
}
