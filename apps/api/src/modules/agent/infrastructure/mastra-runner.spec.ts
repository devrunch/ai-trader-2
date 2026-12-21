import { convertArrayToReadableStream, MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { TurnBudget } from '../domain/turn-budget';
import { guardedTool } from '../application/guarded-tool';
import { MastraRunner } from './mastra-runner';

const usage = (total: number) => ({ inputTokens: { total, noCache: total, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 10, text: 10, reasoning: 0 } });
const finish = (unified: 'stop' | 'tool-calls', tokens: number) => ({ type: 'finish' as const, finishReason: { unified, raw: unified }, usage: usage(tokens) });
const toolCallStep = () => ({ stream: convertArrayToReadableStream([
  { type: 'stream-start' as const, warnings: [] },
  { type: 'tool-call' as const, toolCallId: 'c1', toolName: 'getQuote', input: JSON.stringify({ symbol: 'NSE:RELIANCE' }) },
  finish('tool-calls', 100),
]) });
const textStep = () => ({ stream: convertArrayToReadableStream([
  { type: 'stream-start' as const, warnings: [] },
  { type: 'text-start' as const, id: 't1' }, { type: 'text-delta' as const, id: 't1', delta: 'RELIANCE is at 1325.' }, { type: 'text-end' as const, id: 't1' },
  finish('stop', 150),
]) });

const ctx = { userId: 'u1', conversationId: 'c1', turnId: 't1' };
const user = [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Price of Reliance?' }] }];

function quoteTool(run = vi.fn().mockResolvedValue({ price: 1325 })) {
  return { run, tool: guardedTool({ name: 'getQuote', description: 'quote', input: z.strictObject({ symbol: z.string() }), run },
    { limiter: { take: () => Promise.resolve(true) }, audit: () => undefined }) };
}

async function drain(stream: ReadableStream<unknown>): Promise<unknown[]> {
  const chunks: unknown[] = [];
  for await (const chunk of stream as unknown as AsyncIterable<unknown>) chunks.push(chunk);
  return chunks;
}

describe('MastraRunner', () => {
  it('streams a tool-using turn as AI SDK UI chunks, with the caller context reaching the tool', async () => {
    const q = quoteTool();
    const runner = new MastraRunner({ name: 'mock/model', primary: new MockLanguageModelV4({ doStream: [toolCallStep(), textStep()] }), tools: [q.tool] });
    const { stream, done } = runner.run({ system: 'sys', messages: user, ctx, signal: new AbortController().signal,
      budget: new TurnBudget({ maxRounds: 5, maxMs: 60_000, maxTokens: 10_000 }) });
    const chunks = await drain(stream);
    expect(q.run).toHaveBeenCalledWith({ symbol: 'NSE:RELIANCE' }, ctx);
    expect(chunks).toContainEqual(expect.objectContaining({ type: 'text-delta', delta: 'RELIANCE is at 1325.' }));
    expect(chunks).toContainEqual(expect.objectContaining({ type: 'tool-output-available', toolCallId: 'c1' }));
    const result = await done;
    expect(result.outcome).toBe('ok');
    expect(result.tokens).toBe(270);
    expect(result.messages.length).toBe(2);
  });

  it('refuses lookups once the turn is nearly spent, even from a model that ignores tool choice', async () => {
    const q = quoteTool();
    let calls = 0;
    const model = new MockLanguageModelV4({ doStream: () => { calls++; return Promise.resolve(calls < 4 ? toolCallStep() : textStep()); } });
    const runner = new MastraRunner({ name: 'mock/model', primary: model, tools: [q.tool] });
    const { stream, done } = runner.run({ system: 'sys', messages: user, ctx, signal: new AbortController().signal,
      budget: new TurnBudget({ maxRounds: 4, maxMs: 60_000, maxTokens: 100_000 }) });
    const chunks = await drain(stream);
    expect(q.run.mock.calls.length).toBeLessThan(3);
    expect(chunks.some(c => (c as { type: string; output?: { reason?: string } }).type === 'tool-output-available' && (c as { output?: { reason?: string } }).output?.reason === 'TIME_TO_ANSWER')).toBe(true);
    expect((await done).outcome).toBe('ok');
  });

  it('still runs an answer tool (the trade card) while refusing lookups near the limit', async () => {
    const plan = vi.fn().mockResolvedValue({ shown: true });
    const card = guardedTool({ name: 'presentTradePlan', description: 'card', input: z.strictObject({ symbol: z.string() }), run: plan },
      { limiter: { take: () => Promise.resolve(true) }, audit: () => undefined });
    const cardStep = () => ({ stream: convertArrayToReadableStream([
      { type: 'stream-start' as const, warnings: [] },
      { type: 'tool-call' as const, toolCallId: 'c9', toolName: 'presentTradePlan', input: JSON.stringify({ symbol: 'NSE:RELIANCE' }) },
      finish('tool-calls', 100),
    ]) });
    let calls = 0;
    const model = new MockLanguageModelV4({ doStream: () => { calls++; return Promise.resolve(calls < 3 ? toolCallStep() : calls === 3 ? cardStep() : textStep()); } });
    const q = quoteTool();
    const runner = new MastraRunner({ name: 'mock/model', primary: model, tools: [q.tool, card] });
    const { stream, done } = runner.run({ system: 'sys', messages: user, ctx, signal: new AbortController().signal,
      budget: new TurnBudget({ maxRounds: 4, maxMs: 60_000, maxTokens: 100_000 }) });
    await drain(stream);
    expect(plan).toHaveBeenCalledWith({ symbol: 'NSE:RELIANCE' }, ctx);
    expect((await done).outcome).toBe('ok');
  });

  it('ends quietly when the answer is already out and the turn then runs over', async () => {
    const answerThenTool = () => ({ stream: convertArrayToReadableStream([
      { type: 'stream-start' as const, warnings: [] },
      { type: 'text-start' as const, id: 't2' }, { type: 'text-delta' as const, id: 't2', delta: 'RELIANCE looks strong.' }, { type: 'text-end' as const, id: 't2' },
      { type: 'tool-call' as const, toolCallId: 'c2', toolName: 'getQuote', input: JSON.stringify({ symbol: 'NSE:RELIANCE' }) },
      finish('tool-calls', 100),
    ]) });
    const q = quoteTool();
    const runner = new MastraRunner({ name: 'mock/model', primary: new MockLanguageModelV4({ doStream: () => Promise.resolve(answerThenTool()) }), tools: [q.tool] });
    const { stream, done } = runner.run({ system: 'sys', messages: user, ctx, signal: new AbortController().signal,
      budget: new TurnBudget({ maxRounds: 5, maxMs: 60_000, maxTokens: 150 }) });
    const chunks = await drain(stream);
    expect(chunks).toContainEqual(expect.objectContaining({ type: 'text-delta', delta: 'RELIANCE looks strong.' }));
    expect(chunks.find(c => (c as { type: string }).type === 'data-notice')).toBeUndefined();
    expect((await done).outcome).toBe('budget:tokens');
  });

  it('answers from what it already looked up when the budget runs out before the answer, instead of ending empty', async () => {
    const q = quoteTool();
    const model = new MockLanguageModelV4({ doStream: [toolCallStep(), textStep()] });
    const runner = new MastraRunner({ name: 'mock/model', primary: model, tools: [q.tool] });
    const { stream, done } = runner.run({ system: 'sys', messages: user, ctx, signal: new AbortController().signal,
      budget: new TurnBudget({ maxRounds: 5, maxMs: 60_000, maxTokens: 50 }) });
    const chunks = await drain(stream);
    expect(chunks).toContainEqual(expect.objectContaining({ type: 'text-delta', delta: 'RELIANCE is at 1325.' }));
    expect(chunks.some(c => (c as { type: string }).type === 'data-notice')).toBe(false);
    const finalPrompt = JSON.stringify(model.doStreamCalls.at(-1)?.prompt);
    expect(finalPrompt).toContain('Price of Reliance?');
    expect(finalPrompt).toContain('getQuote');
    expect(finalPrompt).toContain('1325');
    expect(model.doStreamCalls.at(-1)?.tools ?? []).toEqual([]);
    expect((await done).outcome).toBe('budget:tokens');
  });

  it('ends with a plain notice only when even the final answer fails', async () => {
    const q = quoteTool();
    let calls = 0;
    const model = new MockLanguageModelV4({ doStream: () => { calls++; return calls === 1 ? Promise.resolve(toolCallStep()) : Promise.reject(new Error('provider down')); } });
    const runner = new MastraRunner({ name: 'mock/model', primary: model, tools: [q.tool] });
    const { stream, done } = runner.run({ system: 'sys', messages: user, ctx, signal: new AbortController().signal,
      budget: new TurnBudget({ maxRounds: 5, maxMs: 60_000, maxTokens: 50 }) });
    const chunks = await drain(stream);
    expect(chunks.find(c => (c as { type: string }).type === 'data-notice')).toMatchObject({ data: { kind: 'budget', reason: 'tokens' } });
    expect((await done).outcome).toBe('budget:tokens');
  });

  it('stops a turn whose lookups outrun its time and still answers', async () => {
    const slow = quoteTool(vi.fn(() => new Promise(resolve => { setTimeout(() => { resolve({ price: 1325 }); }, 400); })));
    const model = new MockLanguageModelV4({ doStream: [toolCallStep(), textStep()] });
    const runner = new MastraRunner({ name: 'mock/model', primary: model, tools: [slow.tool] });
    const { stream, done } = runner.run({ system: 'sys', messages: user, ctx, signal: new AbortController().signal,
      budget: new TurnBudget({ maxRounds: 5, maxMs: 100, maxTokens: 100_000 }) });
    const chunks = await drain(stream);
    expect(chunks).toContainEqual(expect.objectContaining({ type: 'text-delta', delta: 'RELIANCE is at 1325.' }));
    expect((await done).outcome).toBe('budget:time');
  });

  it('falls back to the second model when the first one fails', async () => {
    const failing = new MockLanguageModelV4({ doStream: () => Promise.reject(new Error('provider down')) });
    const runner = new MastraRunner({ name: 'mock/model', primary: failing, fallback: new MockLanguageModelV4({ doStream: [textStep()] }), tools: [] });
    const { stream, done } = runner.run({ system: 'sys', messages: user, ctx, signal: new AbortController().signal,
      budget: new TurnBudget({ maxRounds: 5, maxMs: 60_000, maxTokens: 10_000 }) });
    const chunks = await drain(stream);
    expect(chunks.find(c => (c as { type: string }).type === 'text-delta')).toMatchObject({ delta: 'RELIANCE is at 1325.' });
    expect((await done).outcome).toBe('ok');
  });
});
