import { Platform } from 'react-native';
import { requireNativeModule } from 'expo-modules-core';

import type { NativeTorrentDownloaderModule, TorrentSupport } from './types';

let nativeModule: NativeTorrentDownloaderModule | null = null;

if (Platform.OS === 'android') {
  try {
    nativeModule = requireNativeModule<NativeTorrentDownloaderModule>('TorrentDownloader');
  } catch {
    nativeModule = null;
  }
}

export function getNativeTorrentModule(): NativeTorrentDownloaderModule | null {
  return nativeModule;
}

export function torrentSupport(): TorrentSupport {
  if (Platform.OS !== 'android') return 'android-only';
  if (Number(Platform.Version) < 28) return 'android-version';
  if (!nativeModule) return 'needs-rebuild';
  return 'ready';
}

export function isTorrentReady(): boolean {
  return torrentSupport() === 'ready';
}
