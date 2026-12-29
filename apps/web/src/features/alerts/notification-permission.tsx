import { useState } from 'react';
import { Button } from '../../shared/ui/button';

const current = (): NotificationPermission | null => (typeof Notification === 'undefined' ? null : Notification.permission);

export function NotificationPermissionButton() {
  const [permission, setPermission] = useState(current);
  if (permission === null || permission === 'granted') return null;
  return <Button size="sm" variant="outline" onClick={() => { void Notification.requestPermission().then(setPermission); }}>Allow desktop notifications</Button>;
}
