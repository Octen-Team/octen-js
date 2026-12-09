import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { appendFileSync } from 'node:fs';
import { Octen } from '@octen.ai/sdk';
import { generateText, stepCountIs } from 'ai';
import type { LanguageModel } from 'ai';
import { describe, expect, it } from 'vitest';
import { octenSearchAgent } from '../../src/index.js';
import type { SearchAgentToolResult } from '../../src/index.js';

// Billed Search Agent tasks against production, about $0.6 plus the auto task per run; set OCTEN_LIVE_SEARCH_AGENT=1 to run them.
const enabled = process.env['OCTEN_LIVE_SEARCH_AGENT'] === '1';
const apiKey = process.env['OCTEN_API_KEY'];
const TIMEOUT = 300_000;
const QUESTION = 'Who won the 2025 Nobel Prize in Physics, and for what work? Cite your sources.';

// Counts each POST /v1/agent, so a green run proves how many billed tasks were started.
function countingClient(posts: string[]): Octen {
  const fetchAndCount: typeof fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if ((init?.method ?? 'GET') === 'POST') posts.push(new URL(url).pathname);
    return await fetch(input, init);
  };
  return new Octen({ apiKey, fetch: fetchAndCount });
}

async function run(t: { execute?: unknown }, input: unknown, abortSignal?: AbortSignal): Promise<SearchAgentToolResult> {
  const execute = t.execute as (input: unknown, options: unknown) => Promise<SearchAgentToolResult>;
  return await execute(input, { toolCallId: 'live-agent', messages: [], abortSignal, context: undefined });
}

// OCTEN_LIVE_RECORD names a file that gets one line per result, for the test record.
function report(label: string, out: SearchAgentToolResult, extra = '') {
  const billing = out.status === 'succeeded' ? ` billed_tier ${out.billed_tier} cost ${out.cost} stop ${out.stop_reason}` : '';
  const line = `${label}: task ${out.task_id} status ${out.status}${billing}${extra}`;
  console.log(line);
  const record = process.env['OCTEN_LIVE_RECORD'];
  if (record !== undefined) appendFileSync(record, `${new Date().toISOString()} ${line}\n`);
}

describe.skipIf(!enabled)('live: Search Agent against production', () => {
  let lowTaskId = '';

  it('low answers in one call, and onTaskCreated gets the same id', { timeout: TIMEOUT }, async () => {
    const posts: string[] = [];
    const created: string[] = [];
    const t = octenSearchAgent({ client: countingClient(posts), tier: 'low', onTaskCreated: (id) => void created.push(id) });
    const out = await run(t, { query: QUESTION });
    report('low', out);
    expect(out.status).toBe('succeeded');
    if (out.status !== 'succeeded') return;
    expect(out.answer.length).toBeGreaterThan(0);
    expect(out.sources.length).toBeGreaterThan(0);
    expect(out.billed_tier).toBe('low');
    expect(created).toEqual([out.task_id]);
    expect(posts).toEqual(['/v1/agent']);
    lowTaskId = out.task_id;
  });

  it('a follow-up with previous_task_id answers in one call', { timeout: TIMEOUT }, async () => {
    expect(lowTaskId).not.toBe('');
    const posts: string[] = [];
    const t = octenSearchAgent({ client: countingClient(posts), tier: 'low' });
    const out = await run(t, { query: 'Which universities were the laureates at when the work was done?', previous_task_id: lowTaskId });
    report('follow-up', out);
    expect(out.status).toBe('succeeded');
    expect(posts).toHaveLength(1);
  });

  it('medium answers within the default wait', { timeout: TIMEOUT }, async () => {
    const posts: string[] = [];
    const t = octenSearchAgent({ client: countingClient(posts), tier: 'medium' });
    const out = await run(t, { query: QUESTION });
    report('medium', out);
    expect(out.status).toBe('succeeded');
    if (out.status === 'succeeded') expect(out.billed_tier).toBe('medium');
    expect(posts).toHaveLength(1);
  });

  it('auto, the default tier, answers and reports what it billed', { timeout: 660_000 }, async () => {
    const posts: string[] = [];
    const t = octenSearchAgent({ client: countingClient(posts), maxWaitSeconds: 600 });
    const start = Date.now();
    const out = await run(t, { query: QUESTION });
    report('auto', out, ` seconds ${Math.round((Date.now() - start) / 1000)} sources ${out.status === 'succeeded' ? out.sources.length : 0}`);
    expect(out.status).toBe('succeeded');
    if (out.status === 'succeeded') expect(out.tier).toBe('auto');
    expect(posts).toHaveLength(1);
  });

  it('json_schema gives an answer that parses and matches the schema', { timeout: TIMEOUT }, async () => {
    const t = octenSearchAgent({
      tier: 'low',
      responseFormat: {
        type: 'json_schema',
        schema: {
          type: 'object',
          properties: { laureates: { type: 'array', items: { type: 'string' } } },
          required: ['laureates'],
        },
      },
    });
    const out = await run(t, { query: 'List the 2025 Nobel Prize in Physics laureates.' });
    report('json_schema', out);
    expect(out.status).toBe('succeeded');
    if (out.status !== 'succeeded') return;
    const parsed = JSON.parse(out.answer) as { laureates?: unknown };
    expect(Array.isArray(parsed.laureates) && parsed.laureates.length > 0).toBe(true);
  });

  it('an abort while waiting names the task, and task_id then gets the result without a new submit', { timeout: TIMEOUT }, async () => {
    const posts: string[] = [];
    const controller = new AbortController();
    // Abort only once the task exists, so a slow submit cannot turn this into a submit-phase abort.
    const t = octenSearchAgent({ client: countingClient(posts), tier: 'low', onTaskCreated: () => void setTimeout(() => controller.abort(), 2_000) });
    let taskId = '';
    try {
      await run(t, { query: QUESTION }, controller.signal);
      throw new Error('expected an abort');
    } catch (err) {
      expect((err as Error).name).toBe('OctenAbortError');
      taskId = /task (agent-[0-9a-f]+)/.exec((err as Error).message)?.[1] ?? '';
    }
    console.log(`abort: task ${taskId}`);
    expect(taskId).not.toBe('');
    const out = await run(t, { task_id: taskId });
    report('after abort', out);
    expect(out.status).toBe('succeeded');
    expect(posts).toHaveLength(1);
  });
});

// Models from two families through Octen's gateway. maxWaitSeconds 5 forces the model to continue with task_id.
// Two model families are enough to show that a model submits once and then continues with task_id.
const MODELS: [string, () => LanguageModel][] = [
  ['openai/gpt-5.4', () => createOpenAI({ baseURL: 'https://api.octen.ai/v1', apiKey: apiKey ?? '' }).chat('openai/gpt-5.4')],
  ['anthropic/claude-sonnet-5.5', () => createAnthropic({ baseURL: 'https://api.octen.ai/v1', apiKey: apiKey ?? '' })('anthropic/claude-sonnet-5.5')],
];

describe.skipIf(!enabled)('live: a model drives Search Agent', () => {
  for (const [name, model] of MODELS) {
    for (const round of [1, 2]) {
      it(`${name} run ${round} submits once and gets the answer by continuing`, { timeout: TIMEOUT }, async () => {
        const posts: string[] = [];
        const result = await generateText({
          model: model(),
          tools: { research: octenSearchAgent({ client: countingClient(posts), tier: 'low', maxWaitSeconds: 5 }) },
          stopWhen: stepCountIs(12),
          prompt: `Use the research tool to answer: ${QUESTION}`,
        });
        const outputs = result.steps.flatMap((s) => s.toolResults).map((r) => r.output as SearchAgentToolResult);
        for (const out of outputs) report(`${name} #${round}`, out);
        console.log(`${name} #${round}: ${result.steps.length} steps, ${outputs.length} tool results, ${posts.length} POST`);
        expect(posts).toHaveLength(1);
        expect(outputs.some((o) => o.status === 'succeeded')).toBe(true);
        expect(result.text.trim().length).toBeGreaterThan(0);
      });
    }
  }
});
