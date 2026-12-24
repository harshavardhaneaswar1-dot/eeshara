import { PermissionsAndroid, Platform } from 'react-native';

import { getNativeTorrentModule } from './torrents/native';

let permissionPrompted = false;
let pendingPermission: Promise<boolean> | null = null;

/**
 * Android 9 (API 28) has no scoped MediaStore collections for Music, Movies or
 * Downloads, so Eeshara writes directly to the public folders and needs the
 * legacy storage permission at runtime.
 */
export function needsLegacyStoragePermission(): boolean {
  return Platform.OS === 'android' && typeof Platform.Version === 'number' && Platform.Version < 29;
}

export function ensureSharedStoragePermission(): Promise<boolean> {
  if (!needsLegacyStoragePermission()) return Promise.resolve(true);
  if (pendingPermission) return pendingPermission;
  pendingPermission = (async () => {
    try {
      const permission = PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE;
      if (await PermissionsAndroid.check(permission)) return true;
      // Prompt at most once per session; later retries check silently so a denial
      // never turns automatic retries into repeated system dialogs.
      if (permissionPrompted) return false;
      permissionPrompted = true;
      const result = await PermissionsAndroid.request(permission, {
        title: 'Allow shared storage',
        message:
          'Eeshara needs storage access on Android 9 to copy downloads into Music, Movies, Pictures and Download folders so other apps can open them.',
        buttonPositive: 'Allow',
        buttonNegative: 'Not now',
      });
      return result === PermissionsAndroid.RESULTS.GRANTED;
    } catch {
      return false;
    }
  })().finally(() => {
    pendingPermission = null;
  });
  return pendingPermission;
}

/**
 * Copy a completed file into Android's shared folders: Music/Eeshara for audio,
 * Movies/Eeshara for video, Pictures/Eeshara for images, and Download/Eeshara for
 * everything else. Returns the shared URI, or null where no shared collection exists.
 */
export async function publishToSharedStorage(
  sourceUri: string,
  displayName: string,
): Promise<string | null> {
  if (Platform.OS !== 'android') return null;
  const native = getNativeTorrentModule();
  if (!native) {
    throw new Error('Shared storage needs a new app build that includes the downloader module.');
  }
  const granted = await ensureSharedStoragePermission();
  if (!granted) {
    throw new Error(
      'Storage permission is required to copy downloads to shared folders on Android 9. Allow storage access in system settings and tap Retry.',
    );
  }
  return native.publishMediaFile(sourceUri, displayName);
}

/** Remove a copy that Eeshara published to shared storage. Best-effort. */
export async function deleteSharedMedia(uri: string): Promise<boolean> {
  if (Platform.OS !== 'android' || !uri) return false;
  const native = getNativeTorrentModule();
  if (!native) return false;
  try {
    return await native.deletePublishedMedia(uri);
  } catch {
    return false;
  }
}
