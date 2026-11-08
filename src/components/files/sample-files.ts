import type { RecentFile } from '@/state/recent-files';

/**
 * Fixtures for the Files tab. The text lives in the JS bundle and is
 * served straight to the viewer, so opening a sample never touches the
 * filesystem and never trips Android's per-path read-permission check.
 *
 * These ship in release builds on purpose: the Files tab has something to
 * open before the user grants "All files access", and the viewer can be
 * tried on web where the native MediaStore module does not exist.
 */
const SHOW_SAMPLE_FILES = true;

type Sample = { id: string; name: string; content: string };

const SAMPLES: Sample[] = [
  {
    id: 'quick-start',
    name: 'eeshara-quick-start.txt',
    content: `Welcome to Eeshara
==================

Eeshara is a music player with a small reading room attached. This file is
one of three sample documents that ship with the app, so the Files tab has
something to open before you allow access to your own storage.

What to try here
----------------
- Tap the magnifying glass to search inside this document.
- Select any line and copy it.
- Check the word and line count in the footer.

The Files tab
-------------
With "All files access" granted, Eeshara lists recent PDFs, Excel workbooks,
CSV files and plain text from your device. Nothing is uploaded, and the list
is read from Android's MediaStore each time the tab regains focus.

The other samples
-----------------
- road-trip-queue.txt - a short playlist with notes.
- listening-stats.csv - a tiny spreadsheet for the table viewer.
`,
  },
  {
    id: 'road-trip-queue',
    name: 'road-trip-queue.txt',
    content: `Road trip queue
===============

A slow build for the first hour, then the windows-down stretch.

1. Ilahi - Arijit Singh
   Start quiet. Let the intro breathe before the first chorus.

2. Kun Faya Kun - A. R. Rahman
   The long one. Perfect for an empty highway after sunset.

3. Kesariya - Arijit Singh
   Keep this for the first fuel stop; everyone knows the hook.

4. Tum Hi Ho - Arijit Singh
   Windows up, volume down. Let it land.

5. Chaiyya Chaiyya - Sukhwinder Singh
   Windows down again. This is the point of the trip.

Notes
-----
- Add two songs per person before leaving.
- No skipping during the first minute of track two.
- The last song is whoever is driving.
`,
  },
  {
    id: 'listening-stats',
    name: 'listening-stats.csv',
    content: `Month,Songs,Minutes,New artists
January,184,612,23
February,201,688,31
March,167,554,18
April,243,801,42
May,219,744,36
June,198,662,27
`,
  },
];

let cached: RecentFile[] | null = null;

/** URI scheme for the in-memory fixtures; never resolved as a disk path. */
const SAMPLE_SCHEME = 'eeshara-sample://';

export function createSampleFiles(): RecentFile[] {
  if (!SHOW_SAMPLE_FILES) return [];
  if (cached) return cached;

  const now = Date.now();
  cached = SAMPLES.map(({ id, name, content }) => ({
    uri: `${SAMPLE_SCHEME}${id}`,
    name,
    mimeType: name.endsWith('.csv') ? 'text/csv' : 'text/plain',
    size: content.length,
    modifiedAt: now,
    folder: 'Sample files',
  }));
  return cached;
}

/** True for a fixture URI, so the Files tab can group samples separately. */
export function isSampleFile(uri: string): boolean {
  return uri.startsWith(SAMPLE_SCHEME);
}

/**
 * Returns the embedded text for a fixture URI, or null for every real file.
 * The viewer calls this first so sample files bypass expo-file-system
 * entirely — no cache write, no `content://` permission, no native read.
 */
export function sampleFileContent(uri: string): string | null {
  if (!SHOW_SAMPLE_FILES) return null;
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
