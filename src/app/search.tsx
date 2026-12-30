import { RouteErrorFallback } from '@/components/route-error-fallback';
import { SearchTab } from '@/components/search/search-tab';

export default function SearchRoute() {
  return <SearchTab pushed />;
}


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="search" />;
}
