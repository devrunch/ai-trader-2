import type { PaperOrderType } from '@aitrader/contracts';

export type FillReasonKind = 'stop' | 'target' | 'square-off' | 'assistant' | 'you';

/** Why an order filled: its own stop-loss or target, the MIS square-off, the assistant (with the reason it gave), or the user. */
export function fillReason(order: { clientOrderId: string; parentOrderId: string | null; type: PaperOrderType; note: string | null }): { kind: FillReasonKind; note: string | null } {
  if (order.parentOrderId !== null) return { kind: order.type === 'stop' ? 'stop' : 'target', note: null };
  if (order.clientOrderId.startsWith('squareoff#')) return { kind: 'square-off', note: null };
  if (order.clientOrderId.startsWith('agent-')) return { kind: 'assistant', note: order.note };
  return { kind: 'you', note: null };
}
