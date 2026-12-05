import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import { clientReturning } from '../../../../shared/sources/source-test-client.spec-helper';
import { LLM_SENTIMENT_DESCRIPTOR, LlmScorer } from './llm-sentiment.source';

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 10, text: 10, reasoning: undefined } };
const answer = (ids: string[]) => ({ content: [{ type: 'text' as const, text: JSON.stringify({ items: ids.map(id => ({ id, label: 'bullish', score: 0.5 })) }) }],
  finishReason: { unified: 'stop' as const, raw: undefined }, usage, warnings: [] });
const items = Array.from({ length: 30 }, (_, i) => ({ id: `h${String(i)}`, text: `headline ${String(i)}` }));

describe('LlmScorer', () => {
  it('keeps the batches it scored when a later batch times out; the rest fall to the next scorer', async () => {
    let calls = 0;
    const model = new MockLanguageModelV4({ doGenerate: () => { calls++; return calls === 1 ? Promise.resolve(answer(items.slice(0, 25).map(i => i.id))) : Promise.reject(new DOMException('slow', 'TimeoutError')); } });
    const out = await new LlmScorer(model, clientReturning([LLM_SENTIMENT_DESCRIPTOR], '').client).score(items, AbortSignal.timeout(5000));
    expect(out.size).toBe(25);
    expect(out.get('h0')).toEqual({ label: 'bullish', score: 0.5, by: 'llm' });
  });

  it('fails when no batch could be scored, so the caller records why', async () => {
    const model = new MockLanguageModelV4({ doGenerate: () => Promise.reject(new DOMException('slow', 'TimeoutError')) });
    await expect(new LlmScorer(model, clientReturning([LLM_SENTIMENT_DESCRIPTOR], '').client).score(items, AbortSignal.timeout(5000))).rejects.toThrow('slow');
  });
});
