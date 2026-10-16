import type { Track } from '@/api/types';
import { stripQualifiers } from './search-rank';

/**
 * Progressive relaxations for a query the server answered with zero rows —
 * a miss usually means the raw string was stricter than the catalog
 * (`(Remix)` groups, a trailing `Part 2`), not that nothing matches:
 * 1. strip qualifier parens / soundtrack tags: `Vaathi Coming (Remix)` → `Vaathi Coming`
 * 2. drop the trailing token: `kolvery di songs` → `kolvery di`
 * At most two steps; each is only ever tried after the previous string
 * returned nothing.
 */
export function relaxedQueries(query: string): string[] {
  const steps: string[] = [];

  const stripped = stripQualifiers(query);
  if (stripped && stripped !== query) steps.push(stripped);

  const base = stripped || query;
  const tokens = base.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    const dropped = tokens.slice(0, -1).join(' ');
    if (dropped && !steps.includes(dropped)) steps.push(dropped);
  }

  return steps.slice(0, 2);
}

/**
 * Fetches the query as-is; only when it yields zero rows does it walk the
 * relaxed strings. A working search is never re-fetched — the happy path is
 * a single call, exactly as before. A failed relaxed attempt behaves like an
 * empty one (only the original query's failure propagates, preserving the
 * existing error-screen contract).
 */
export async function fetchWithRecovery(
  query: string,
  fetchPage: (q: string) => Promise<Track[]>,
): Promise<Track[]> {
  const primary = await fetchPage(query);
  if (primary.length > 0) return primary;

  for (const relaxed of relaxedQueries(query)) {
    try {
      const rows = await fetchPage(relaxed);
      if (rows.length > 0) return rows;
    } catch {
      // keep stepping — recovery is best-effort
    }
  }

  return [];
}
