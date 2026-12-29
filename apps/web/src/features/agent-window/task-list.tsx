import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { AgentTaskSchema, type AgentTaskDto } from '@aitrader/contracts';
import { apiFetch } from '../../shared/api';
import { Button } from '../../shared/ui/button';
import { AutoTradeControl, describeTrigger } from '../chat';

const KEY = ['agent', 'tasks'];
const listSchema = z.array(AgentTaskSchema);
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const openable = (t: AgentTaskDto['trigger']): string | null => (t.kind === 'price' || t.kind === 'indicator' ? t.symbol : t.kind === 'news' ? t.symbols[0] ?? null : null);
const OUTCOME: Record<NonNullable<AgentTaskDto['lastOutcome']>, string> = {
  ran: 'ran', report: 'reported to you', silent: 'checked, nothing worth telling', notified: 'notified you', capped: 'skipped: daily limit', error: 'failed' };
const STATE_TONE: Record<AgentTaskDto['state'], string> = { active: 'text-up', paused: 'text-muted-foreground', done: 'text-muted-foreground', cancelled: 'text-muted-foreground', expired: 'text-muted-foreground' };

/** The assistant's tasks: what each one is doing, its state, and pause, resume or delete. */
export function TaskList({ onOpenSymbol }: { onOpenSymbol: (symbol: string) => void }) {
  const client = useQueryClient();
  const list = useQuery({ queryKey: KEY, refetchInterval: 30_000, queryFn: ({ signal }) => apiFetch('/v1/agent/tasks', { schema: listSchema, signal }) });
  const change = useMutation({
    mutationFn: ({ id, verb }: { id: string; verb: 'pause' | 'resume' | 'cancel' }) => apiFetch(`/v1/agent/tasks/${id}/${verb}`, { schema: AgentTaskSchema, method: 'POST' }),
    onSettled: () => client.invalidateQueries({ queryKey: KEY }) });
  const tasks = (list.data ?? []).filter(t => t.mode === 'agent');
  const live = tasks.filter(t => t.state === 'active' || t.state === 'paused');
  const past = tasks.filter(t => t.state !== 'active' && t.state !== 'paused').slice(0, 10);

  return <div className="min-h-0 flex-1 overflow-auto">
    {list.isPending ? <p className="p-3 text-muted-foreground">Loading tasks…</p>
      : list.isError ? <p role="alert" className="p-3 text-down">Your promises are unavailable right now.</p>
      : tasks.length === 0 ? <div className="space-y-1 p-3 text-muted-foreground">
        <p>Nothing is being watched yet.</p>
        <p>Ask the assistant, for example “watch INR news with high impact and tell me if it matters”. It wakes on a match and decides whether to tell you.</p></div>
      : <ul aria-label="Tasks">{[...live, ...past].map(a => <li key={a.id} className="space-y-1 border-b px-3 py-2">
        <div className="flex items-center gap-2">
          <button type="button" className="min-w-0 flex-1 truncate text-left font-semibold hover:underline" title={a.instruction || a.title}
            onClick={() => { const s = openable(a.trigger); if (s) onOpenSymbol(s); }}>{a.title}</button>
          <span className={STATE_TONE[a.state]}>{a.runState === 'running' ? 'waking now…' : a.runState === 'queued' ? 'queued' : a.state}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          {describeTrigger(a)}{a.desk ? ' · asks the trading desk' : ''}
          {a.maxRuns > 1 ? ` · fired ${String(a.runs)}` : a.runs > 0 ? ' · fired' : ''}
          {a.lastRunAt ? ` · last ${time.format(Date.parse(a.lastRunAt))}` : ''}
          {a.lastOutcome ? ` · ${OUTCOME[a.lastOutcome]}` : ''}
        </p>
        {a.lastError && <p className="text-xs text-down">Last run failed: {a.lastError}</p>}
        {a.state === 'active' && <AutoTradeControl task={a} />}
        {(a.state === 'active' || a.state === 'paused') && <div className="flex gap-1">
          <Button size="xs" variant="ghost" disabled={change.isPending} onClick={() => { change.mutate({ id: a.id, verb: a.state === 'active' ? 'pause' : 'resume' }); }}>
            {a.state === 'active' ? 'Pause' : 'Resume'}</Button>
          <Button size="xs" variant="ghost" aria-label={`Delete task ${a.title}`} disabled={change.isPending} onClick={() => { change.mutate({ id: a.id, verb: 'cancel' }); }}>Delete</Button>
        </div>}
      </li>)}</ul>}
  </div>;
}
