import { createRoute, useNavigate } from '@tanstack/react-router';
import { AlertsPage } from '../../features/alerts';
import { rootRoute } from './root-route';

function AlertsRoute() {
  const navigate = useNavigate();
  return <AlertsPage onOpen={(symbol, interval) => { void navigate({ to: '/terminal', search: { symbol, interval: interval ?? '5' } }); }} />;
}

export const alertsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/alerts', component: AlertsRoute });
