import { Agent, type ModelWithRetries } from '@mastra/core/agent';
import { RequestContext } from '@mastra/core/request-context';
import { createTool } from '@mastra/core/tools';
import { toAISdkStream } from '@mastra/ai-sdk';
import { createUIMessageStream, streamText, type LanguageModel, type UIMessage, type UIMessageStreamWriter } from 'ai';
import type { AgentRunner, RunDone, RunInput } from '../application/chat-service';
import type { GuardedTool, ToolContext } from '../application/guarded-tool';
import { SpecialTokenFilter } from './special-tokens';
import { FINAL_ANSWER_MS, TurnBudget } from '../domain/turn-budget';

type Model = Exclude<LanguageModel, string>;
const TOOL_CONTEXT = 'tool-context';
const SYSTEM = 'system-prompt';
const BUDGET = 'turn-budget';
/** What a tool answers once the turn is nearly spent, so the model answers instead of gathering more, whatever the provider does with tool choice. */
/** Tools that are the answer itself (a trade card, a view): they still run while wrapping up. */
const ANSWER_TOOLS = new Set(['presentTradePlan', 'showView', 'showCustomView']);
const WRAP_UP = { ok: false, reason: 'TIME_TO_ANSWER', detail: 'No more lookups this turn. Answer the user now from what you already have.' } as const;

const GATHERED_CHARS = 12_000;
const FINAL_INSTRUCTION = 'Your lookups for this turn are done; no more tools. Answer the request now from the results above: give the levels, '
  + 'the reasoning and what would change your view. If something you wanted is missing, say what and answer with what you have.';

const budgetText: Record<string, string> = {
  rounds: 'This answer needed more steps than one turn allows. Ask a narrower question or continue in a new message.',
  time: 'This answer took longer than one turn allows. Ask a narrower question or try again.',
  tokens: 'This answer used up the per-turn token budget. Ask a narrower question or continue in a new message.',
};

const isToolContext = (value: unknown): value is ToolContext =>
  typeof value === 'object' && value !== null && 'userId' in value && 'conversationId' in value && 'turnId' in value;
type MastraModel = ModelWithRetries['model'];
// Mastra bundles its own copy of the AI SDK provider types, which lag the installed ones; the runtime contract is the same (mastra-runner.spec.ts).
const toMastra = (model: Model): MastraModel => model as unknown as MastraModel;
const withFallback = (primary: Model, fallback: Model): ModelWithRetries[] => [{ model: toMastra(primary), maxRetries: 1 }, { model: toMastra(fallback), maxRetries: 1 }];

/** The Mastra adapter: any provider's model (with an optional fallback), the read tools, and the turn budget enforced per step. */
export class MastraRunner implements AgentRunner {
  readonly model: string;
  private readonly agent: Agent;
  private readonly primary: Model;
  private readonly activeTools: ((ctx: ToolContext) => string[]) | undefined;
  private readonly endTurn: ((ctx: ToolContext) => void) | undefined;

  constructor(opts: { name: string; primary: Model; fallback?: Model; tools: Array<GuardedTool<unknown, unknown>>;
    /** The tool names the model may see at this step; absent means all. */ activeTools?: (ctx: ToolContext) => string[]; endTurn?: (ctx: ToolContext) => void }) {
    this.model = opts.name;
    this.primary = opts.primary;
    this.activeTools = opts.activeTools;
    this.endTurn = opts.endTurn;
    const tools = Object.fromEntries(opts.tools.map(tool => [tool.name, createTool({
      id: tool.name, description: tool.description, inputSchema: tool.input,
      execute: async (input, context) => {
        const ctx: unknown = context.requestContext.get(TOOL_CONTEXT);
        if (!isToolContext(ctx)) return { ok: false, reason: 'UNAVAILABLE' };
        const budget: unknown = context.requestContext.get(BUDGET);
        if (budget instanceof TurnBudget && budget.nearlySpent() && !ANSWER_TOOLS.has(tool.name)) return WRAP_UP;
        return tool.call(ctx, input);
      },
    })]));
    this.agent = new Agent({
      id: 'trader', name: 'AI Trader assistant',
      instructions: ({ requestContext }) => String(requestContext.get(SYSTEM) ?? ''),
      model: opts.fallback ? withFallback(opts.primary, opts.fallback) : toMastra(opts.primary),
      tools,
    });
  }

  run(input: RunInput): { stream: ReadableStream<unknown>; done: Promise<RunDone> } {
    const abort = new AbortController();
    const onOuterAbort = () => { abort.abort(input.signal.reason); };
    input.signal.addEventListener('abort', onOuterAbort, { once: true });
    let tokens = 0;
    let exceeded: string | null = null;
    let settle!: (value: RunDone) => void;
    let fail!: (error: unknown) => void;
    const done = new Promise<RunDone>((resolve, reject) => { settle = resolve; fail = reject; });

    const requestContext = new RequestContext();
    requestContext.set(TOOL_CONTEXT, input.ctx);
    requestContext.set(SYSTEM, input.system);
    requestContext.set(BUDGET, input.budget);
    const original = input.messages as UIMessage[];
    // The budget is checked after each step; a lookup that hangs is stopped here, so the turn still has time to answer.
    const watchdog = setTimeout(() => { if (!exceeded) { exceeded = 'time'; abort.abort(new Error('budget:time')); } }, input.budget.remaining().ms);

    const stream = createUIMessageStream<UIMessage>({
      originalMessages: original,
      execute: async ({ writer }) => {
        const output = await this.agent.stream(original, {
          // Near any limit every tool answers "answer now" instead of running (WRAP_UP), so the turn ends with an answer from what was gathered.
          // Taking the tools away instead does not work: some models then call them anyway from the history, and each call fails into another step.
          requestContext, abortSignal: abort.signal,
          ...(this.activeTools ? { prepareStep: () => ({ activeTools: this.activeTools?.(input.ctx) ?? [] }) } : {}),
          maxSteps: input.budget.remaining().rounds + 2,
          onStepFinish: (step: { usage?: { totalTokens?: number | undefined; inputTokens?: number | undefined; outputTokens?: number | undefined } }) => {
            const used = step.usage?.totalTokens ?? (step.usage?.inputTokens ?? 0) + (step.usage?.outputTokens ?? 0);
            tokens += used;
            const verdict = input.budget.spend({ tokens: used });
            if (verdict !== 'ok') { exceeded = verdict.exceeded; abort.abort(new Error(`budget:${verdict.exceeded}`)); }
          },
        });
        const reader = toAISdkStream(output, { from: 'agent', version: 'v7' }).getReader();
        // The finish chunk closes the message, so a budget notice must go out before it.
        const filters = new Map<string, SpecialTokenFilter>();
        let finish: (typeof writer.write extends (chunk: infer C) => void ? C : never) | null = null;
        let answered = false;
        const gathered = new Map<string, { name: string; input: unknown; output: unknown }>();
        try {
          for (;;) {
            const next = await reader.read();
            if (next.done) break;
            const chunk = next.value;
            if (chunk.type === 'finish') finish = chunk;
            else if (chunk.type === 'tool-input-available' && ANSWER_TOOLS.has(chunk.toolName)) { answered = true; writer.write(chunk); }
            else if (chunk.type === 'tool-input-available') { gathered.set(chunk.toolCallId, { name: chunk.toolName, input: chunk.input, output: undefined }); writer.write(chunk); }
            else if (chunk.type === 'tool-output-available') { const call = gathered.get(chunk.toolCallId); if (call) call.output = chunk.output; writer.write(chunk); }
            else if (chunk.type === 'text-delta') {
              if (chunk.delta.trim()) answered = true;
              const delta = (filters.get(chunk.id) ?? filters.set(chunk.id, new SpecialTokenFilter()).get(chunk.id))?.push(chunk.delta) ?? chunk.delta;
              if (delta) writer.write({ ...chunk, delta });
            } else if (chunk.type === 'text-end') {
              const rest = filters.get(chunk.id)?.flush();
              if (rest) writer.write({ type: 'text-delta', id: chunk.id, delta: rest });
              writer.write(chunk);
            } else writer.write(chunk);
          }
        } catch (error) {
          if (!exceeded && !input.signal.aborted) throw error;
        }
        clearTimeout(watchdog);
        // A turn cut off before it answered still answers, from what it looked up, unless the user left.
        if (exceeded && !answered && !input.signal.aborted) answered = await this.finalAnswer(writer, original, input.system, [...gathered.values()], input.signal);
        // A turn that answered (text or a card) ends quietly; the notice is only for a turn that has nothing to show.
        if (exceeded && !answered) writer.write({ type: 'data-notice', data: { kind: 'budget', reason: exceeded, text: budgetText[exceeded] } } as never);
        if (finish) writer.write(finish);
      },
      onError: () => 'The assistant could not answer just now. Try again in a moment.',
      onEnd: ({ messages, isAborted }) => {
        clearTimeout(watchdog);
        input.signal.removeEventListener('abort', onOuterAbort);
        this.endTurn?.(input.ctx);
        const outcome = exceeded ? `budget:${exceeded}` : isAborted || input.signal.aborted ? 'aborted' : 'ok';
        settle({ outcome, tokens, messages });
      },
    });
    return { stream: stream.pipeThrough(new TransformStream({ flush: () => { fail(new Error('stream ended without finishing')); } })), done };
  }

  /** One more model call with no tools: the answer from the lookups the turn made before it ran out. Returns whether any text went out. */
  private async finalAnswer(writer: UIMessageStreamWriter, original: UIMessage[], system: string,
    gathered: Array<{ name: string; input: unknown; output: unknown }>, signal: AbortSignal): Promise<boolean> {
    const asked = [...original].reverse().find(m => m.role === 'user')?.parts.flatMap(p => (p.type === 'text' ? [p.text] : [])).join(' ') ?? '';
    let budget = GATHERED_CHARS;
    const lines: string[] = [];
    for (const call of gathered) {
      if (budget <= 0) break;
      const line = `${call.name}(${JSON.stringify(call.input).slice(0, 200)}) -> ${JSON.stringify(call.output ?? 'no result').slice(0, Math.min(1500, budget))}`;
      lines.push(line); budget -= line.length;
    }
    const id = 'final-answer';
    const filter = new SpecialTokenFilter();
    let wrote = false;
    try {
      const result = streamText({ model: this.primary, instructions: system, abortSignal: AbortSignal.any([signal, AbortSignal.timeout(FINAL_ANSWER_MS)]),
        messages: [{ role: 'user', content: `${asked}\n\nWhat your lookups found:\n${lines.join('\n') || 'nothing yet'}\n\n${FINAL_INSTRUCTION}` }] });
      for await (const delta of result.textStream) {
        const text = filter.push(delta);
        if (!text) continue;
        if (!wrote) { writer.write({ type: 'text-start', id }); wrote = true; }
        writer.write({ type: 'text-delta', id, delta: text });
      }
      const rest = filter.flush();
      if (rest && wrote) writer.write({ type: 'text-delta', id, delta: rest });
      if (wrote) writer.write({ type: 'text-end', id });
    } catch {
      if (wrote) writer.write({ type: 'text-end', id });
    }
    return wrote;
  }
}
