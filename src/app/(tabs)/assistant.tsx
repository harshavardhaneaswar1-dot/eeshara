import { RouteErrorFallback } from '@/components/route-error-fallback';
import { AssistantTab } from '@/components/assistant/assistant-tab';

export default function AssistantRoute() {
  return <AssistantTab />;
}


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="assistant" />;
}
