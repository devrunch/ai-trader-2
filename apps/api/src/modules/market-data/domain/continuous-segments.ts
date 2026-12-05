/** A dated futures contract of a continuous series. */
export interface ChainContract { id: string; expiry: string }
/** The contract whose bars make up a continuous series between `from` and `to`; `next` stands in when the broker no longer serves `id`. */
export interface ContinuousSegment { id: string; next: string | null; from: number; to: number }

/** Indian futures expire during the IST session; the whole expiry day belongs to the expiring contract. */
const expiryEnd = (expiry: string): number => Date.parse(`${expiry}T23:59:59.999+05:30`);

/**
 * Splits [from, to] by contract roll: between one expiry and the next, rank 1 is the nearest unexpired contract and rank 2 the one after it.
 * Bars are stitched as traded, without back-adjusting for the roll gap.
 */
export function continuousSegments(chain: readonly ChainContract[], rank: number, from: number, to: number): ContinuousSegment[] {
  const sorted = [...chain].sort((a, b) => a.expiry.localeCompare(b.expiry));
  const out: ContinuousSegment[] = [];
  let start = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < sorted.length; i++) {
    const front = sorted[i];
    const contract = sorted[i + rank - 1];
    if (!front || !contract) break;
    const end = expiryEnd(front.expiry);
    const segFrom = Math.max(start, from); const segTo = Math.min(end, to);
    if (segFrom <= segTo) out.push({ id: contract.id, next: sorted[i + rank]?.id ?? null, from: segFrom, to: segTo });
    start = end + 1;
    if (start > to) break;
  }
  return out;
}
