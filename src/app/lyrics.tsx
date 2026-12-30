import { RouteErrorFallback } from '@/components/route-error-fallback';
import { Redirect } from 'expo-router';

/**
 * Compatibility route for older links and saved navigation targets.
 * Lyrics now live inside the full-screen player so playback controls remain
 * available while reading and following timed lyrics.
 */
export default function LyricsScreen() {
  return <Redirect href="/player?showLyrics=1" />;
}


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="lyrics" />;
}
