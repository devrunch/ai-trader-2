import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

const VersionSchema = z.object({ id: z.string().min(1) });
const CHECK_MS = 5 * 60_000;

/** The build the server now serves (a static file written at build time, not API data); null when it cannot be read. */
async function servedBuildId(signal: AbortSignal): Promise<string | null> {
  try {
    const response = await fetch('/version.json', { cache: 'no-store', signal });
    const parsed = VersionSchema.safeParse(await response.json());
    return parsed.success ? parsed.data.id : null;
  } catch {
    return null;
  }
}

/** True once the server serves a newer build than this page: an open tab keeps old code after a deploy and can misread new replies. */
export function useNewVersion(current: string): boolean {
  const served = useQuery({ queryKey: ['app-version', current], enabled: current !== 'dev', refetchInterval: CHECK_MS, refetchOnWindowFocus: true, staleTime: 60_000,
    queryFn: ({ signal }) => servedBuildId(signal) });
  return typeof served.data === 'string' && served.data !== current;
}
