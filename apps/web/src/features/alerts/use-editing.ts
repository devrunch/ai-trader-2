import { useState } from 'react';
import type { UserAlert } from '@aitrader/contracts';

/** The alert being edited; `key` remounts the form so its fields reload. */
export function useEditing() {
  const [editing, setEditing] = useState<UserAlert | null>(null);
  return { editing, edit: setEditing, done: () => { setEditing(null); }, key: editing?.id ?? 'new' };
}
