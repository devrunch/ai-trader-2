import { useNewVersion } from '../../shared/api/app-version';
import { Button } from '../../shared/ui/button';

/** Asks for a reload after a deploy, so a long-open tab does not keep running old code against the new server. */
export function NewVersionBar({ current = __BUILD_ID__, reload = () => { window.location.reload(); } }: { current?: string; reload?: () => void }) {
  if (!useNewVersion(current)) return null;
  return <div role="status" className="flex shrink-0 items-center justify-center gap-3 border-b bg-accent/15 px-3 py-1.5 text-sm">
    <span>A new version is available.</span>
    <Button size="xs" onClick={reload}>Reload</Button>
  </div>;
}
