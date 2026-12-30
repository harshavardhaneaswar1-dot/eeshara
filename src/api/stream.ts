import { decryptMediaUrl } from './jiosaavn';
import { getAudioQuality } from '@/state/preferences';
import { findDownloadedUri } from '@/state/download-index';
import { isLocalTrack, type Track } from './types';
import { resolveYouTubeStream } from './youtube';

export interface StreamInfo {
  url: string;
  duration: number;
  /**
   * Higher-quality URL to swap in once audio is actually flowing. JioSaavn
   * serves the same track at two bitrates off one link, so the small file
   * starts almost immediately and this replaces it mid-song.
   */
  upgradeUrl?: string;
}

export async function resolveStreamUrl(
  track: Track,
  options?: { refresh?: boolean },
): Promise<StreamInfo> {
  // Offline copy wins: a finished download plays from disk with no network.
  // A refresh explicitly bypasses it — a corrupt local file would otherwise
  // retry identically instead of re-resolving from the network.
  if (!options?.refresh) {
    try {
      const local = await findDownloadedUri(track.id);
      if (local) return { url: local, duration: track.duration };
    } catch {
      // index/file checks are best-effort — fall through to the network
    }
  }

  if (isLocalTrack(track) && track.source === 'youtube') {
    throw new Error('This saved file is no longer available on this device. Download it again.');
  }

  if (track.source === 'youtube') {
    return resolveYouTubeStream(track.videoId, options?.refresh === true);
  }

  if (!track.encryptedMediaUrl) {
    throw new Error('Could not resolve a stream URL for this track.');
  }

  // 320kbps has to fill a much larger buffer before the first sound, which is
  // most of the tap-to-sound wait. Start on the 96kbps copy and let the
  // player swap to 320 once audio is running (see player.tsx).
  if (getAudioQuality() === '320') {
    const low = decryptMediaUrl(track.encryptedMediaUrl, '96');
    const high = decryptMediaUrl(track.encryptedMediaUrl, '320');
    if (low && high && low !== high) {
      return { url: low, duration: track.duration, upgradeUrl: high };
    }
    const fallback = low ?? high;
    if (!fallback) {
      throw new Error('Could not resolve a stream URL for this track.');
    }
    return { url: fallback, duration: track.duration };
  }

  const url = decryptMediaUrl(track.encryptedMediaUrl, getAudioQuality());
  if (!url) {
    throw new Error('Could not resolve a stream URL for this track.');
  }
  return { url, duration: track.duration };
}
