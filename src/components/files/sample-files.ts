import type { RecentFile } from '@/state/recent-files';

/**
 * Fixtures for the Files tab. The text lives in the JS bundle and is
 * served straight to the viewer, so opening a sample never touches the
 * filesystem and never trips Android's per-path read-permission check.
 *
 * Dev-only by design: in a release build `createSampleFiles()` returns an
 * empty list, which is what makes the real permission / loading / error /
 * empty branches of the Files tab reachable again.
 */
const TEMP_SAMPLE_FILES = __DEV__;

type Sample = { id: string; name: string; content: string };

const SAMPLES: Sample[] = [];

let cached: RecentFile[] | null = null;

/** URI scheme for the in-memory fixtures; never resolved as a disk path. */
const SAMPLE_SCHEME = 'eeshara-sample://';

export function createSampleFiles(): RecentFile[] {
  if (!TEMP_SAMPLE_FILES) return [];
  if (cached) return cached;

  const now = Date.now();
  cached = SAMPLES.map(({ id, name, content }) => ({
    uri: `${SAMPLE_SCHEME}${id}`,
    name,
    mimeType: 'text/plain',
    size: content.length,
    modifiedAt: now,
    folder: 'Sample files',
  }));
  return cached;
}

/**
 * Returns the embedded text for a fixture URI, or null for every real file.
 * The viewer calls this first so sample files bypass expo-file-system
 * entirely — no cache write, no `content://` permission, no native read.
 */
export function sampleFileContent(uri: string): string | null {
  if (!TEMP_SAMPLE_FILES) return null;
  // Route params are normally decoded once before they reach us, but accept a
  // still-encoded value too so a URL-encoding round-trip can never hide a
  // fixture behind the filesystem path.
  let resolved = uri;
  if (!resolved.startsWith(SAMPLE_SCHEME)) {
    try {
      resolved = decodeURIComponent(uri);
    } catch {
      return null;
    }
  }
  if (!resolved.startsWith(SAMPLE_SCHEME)) return null;
  const id = resolved.slice(SAMPLE_SCHEME.length);
  return SAMPLES.find((sample) => sample.id === id)?.content ?? null;
}
