import { useEffect } from 'react';
import type { Interval } from '@aitrader/contracts';
import { Page, PageHeader } from '../../shared/ui/page';
import { AlertForm } from './alert-form';
import { AlertList } from './alert-list';
import { AlertLog } from './alert-log';
import { NotificationPermissionButton } from './notification-permission';
import { useEditing } from './use-editing';
import { useMarkFiresSeen, useUnseenFires } from './use-alerts';

/** Opening the page, or a fire arriving while it is open, counts as having seen the log. */
function useSeeFires(): void {
  const unseen = useUnseenFires();
  const { mutate } = useMarkFiresSeen();
  useEffect(() => { if (unseen > 0) mutate(); }, [unseen, mutate]);
}

export function AlertsPage({ onOpen }: { onOpen: (symbol: string, interval?: Interval) => void }) {
  useSeeFires();
  const { editing, edit, done, key } = useEditing();
  return <Page>
    <PageHeader title="Alerts" actions={<NotificationPermissionButton />} />
    <AlertForm key={key} symbol="NSE:NIFTY" interval="15" editing={editing} onDone={done} />
    <AlertList onEdit={edit} onOpen={onOpen} />
    <AlertLog onOpen={onOpen} />
  </Page>;
}
