import { Button } from '../../shared/ui/button';
import { Skeleton } from '../../shared/ui/skeleton';

export function LoadingRows() {
  return <div data-testid="alerts-loading" className="space-y-2 p-3">{[0, 1, 2].map(i => <Skeleton key={i} className="h-6 w-full" />)}</div>;
}

export function LoadError({ onRetry }: { onRetry: () => void }) {
  return <div role="alert" className="flex items-center gap-2 p-3">
    <p className="text-down">Could not load alerts.</p>
    <Button size="xs" variant="outline" onClick={onRetry}>Retry</Button>
  </div>;
}
