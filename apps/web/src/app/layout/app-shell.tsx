import { useEffect } from 'react';
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { SESSION_EXPIRED } from '../../shared/api/http';
import { ApiError } from '../../shared/api';
import { House, Shield } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../shared/ui/tooltip';
import { ThemeToggle } from '../../shared/ui/theme-toggle';
import { AiButton } from '../../shared/ui/ai-button';
import { Wordmark } from '../../shared/ui/brand-mark';
import { useSession } from '../../features/auth';
import { DeskRunningPill } from '../../features/desk';
import { AlertToasts, startAlertPush, useUnseenFires } from '../../features/alerts';
import { liveClient } from '../../shared/live';
import { NewVersionBar } from './new-version-bar';

function UnseenBadge() {
  const unseen = useUnseenFires();
  return unseen > 0 ? <span className="num ml-1 min-w-4 rounded-full bg-accent px-1 text-center text-[11px] leading-4 text-accent-foreground">{unseen > 99 ? '99+' : unseen}</span> : null;
}

function MainNav({ signedIn }: { signedIn: boolean }) {
  const link = 'relative inline-flex min-h-10 shrink-0 items-center whitespace-nowrap px-3 text-muted-foreground transition-colors md:min-h-12 md:px-2.5 hover:text-foreground';
  const active = { className: 'text-foreground after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:bg-link' };
  return <nav aria-label="Main navigation" className="order-last flex w-full items-center gap-0.5 overflow-x-auto border-t text-base [scrollbar-width:none] md:order-none md:w-auto md:border-t-0">
    <Link to="/" className={link} activeProps={active} activeOptions={{ exact: true }}>Home</Link>
    <Link to="/terminal" search={{ symbol: 'NSE:NIFTY', interval: '5' }} className={link} activeProps={active}>Terminal</Link>
    <Link to="/alerts" className={link} activeProps={active}>Alerts {signedIn && <UnseenBadge />}</Link>
    <Link to="/agent" search={{ symbol: 'NSE:NIFTY', interval: '5' }} className={link} activeProps={active}>Agent</Link>
    <Link to="/portfolio" className={link} activeProps={active}>Portfolio</Link>
    <Link to="/strategies" className={link} activeProps={active}>Strategies</Link>
    <Link to="/screener" className={link} activeProps={active}>Screener</Link>
    <Link to="/settings" className={link} activeProps={active}>Settings</Link>
    <Link to="/admin" search={{ tab: undefined, notice: undefined }} className={link} activeProps={active}>Admin</Link>
  </nav>;
}

/** Icon-only navigation for the terminal toolbar, where width belongs to the chart controls. */
export function CompactNav() {
  const item = 'grid size-7 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground';
  return <nav aria-label="Main navigation" className="flex items-center">
    <Tooltip><TooltipTrigger asChild><Link to="/" aria-label="Home" className={item}><House className="size-4" /></Link></TooltipTrigger><TooltipContent>Home</TooltipContent></Tooltip>
    <Tooltip><TooltipTrigger asChild><Link to="/admin" search={{ tab: undefined, notice: undefined }} aria-label="Admin" className={item}><Shield className="size-4" /></Link></TooltipTrigger><TooltipContent>Admin</TooltipContent></Tooltip>
  </nav>;
}

function Brand() {
  return <span data-testid="app-root"><Wordmark className="px-1" /></span>;
}

/** Pages that draw their own chrome: the terminal (toolbar), sign-in, and the public page for visitors. */
function useOwnChrome(): boolean {
  const path = useRouterState({ select: state => state.location.pathname });
  const session = useSession();
  if (path.startsWith('/terminal') || path.startsWith('/agent') || path.startsWith('/login')) return true;
  return path === '/' && session.isError;
}

export function AppShell() {
  const ownChrome = useOwnChrome();
  const session = useSession();
  // A failed background refetch keeps the user signed in; only a refusal signs them out.
  const signedIn = session.data !== undefined && !(session.error instanceof ApiError && session.error.status === 401);
  const navigate = useNavigate();
  const client = useQueryClient();
  const path = useRouterState({ select: state => state.location.pathname });
  // The socket needs the session cookie, so it opens only once signed in.
  useEffect(() => (signedIn ? startAlertPush(liveClient(), client) : undefined), [signedIn, client]);
  // Every fresh session check, after sign-in or a refresh, revives a socket that expired.
  useEffect(() => { if (signedIn) liveClient().sessionRestored(); }, [signedIn, session.dataUpdatedAt]);
  // An expired session on a page that needs one goes to sign-in and comes back here afterwards, instead of failing quietly.
  useEffect(() => {
    const expired = () => {
      void client.invalidateQueries({ queryKey: ['auth', 'session'] });
      if (path !== '/' && !path.startsWith('/login')) void navigate({ to: '/login', search: { redirect: window.location.pathname + window.location.search } });
    };
    window.addEventListener(SESSION_EXPIRED, expired);
    return () => { window.removeEventListener(SESSION_EXPIRED, expired); };
  }, [client, navigate, path]);
  return <div className="flex h-dvh flex-col">
    <NewVersionBar />
    {!ownChrome && <header className="flex shrink-0 flex-wrap items-center gap-x-2 border-b bg-panel px-3 md:h-12 md:flex-nowrap md:gap-x-4">
      <Link to="/" aria-label="AI Trader home" className="shrink-0"><Brand /></Link>
      <MainNav signedIn={signedIn} />
      <span className="ml-auto flex h-12 shrink-0 items-center gap-2">
        <DeskRunningPill enabled={signedIn} />
        <AiButton size="sm" onClick={() => { void navigate({ to: '/agent', search: { symbol: 'NSE:NIFTY', interval: '5' } }); }}>Open agent</AiButton>
        <ThemeToggle />
      </span>
    </header>}
    <main className="flex min-h-0 flex-1 flex-col"><Outlet /></main>
    <AlertToasts />
  </div>;
}
