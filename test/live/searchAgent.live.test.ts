import { beforeAll, describe, expect, it } from 'vitest';
import Octen, { OctenAPIError } from '../../src/index';

// Submits two billed low-tier tasks on production: runs only with OCTEN_LIVE=1, OCTEN_LIVE_SEARCH_AGENT=1 and
// OCTEN_API_KEY.
const apiKey = process.env.OCTEN_API_KEY ?? '';
const enabled = process.env.OCTEN_LIVE === '1' && process.env.OCTEN_LIVE_SEARCH_AGENT === '1' && apiKey !== '';
const MESSAGES = [{ role: 'user', content: 'Who won the 2025 Nobel Prize in Physics?' }] as const;

describe.skipIf(!enabled)('live: Search Agent API', () => {
  let client: Octen;
  beforeAll(() => {
    client = new Octen({ apiKey });
  });

  async function wait(taskId: string) {
    const deadline = Date.now() + 300_000;
    for (;;) {
      const task = await client.searchAgent.get(taskId);
      if ((task.status !== 'queued' && task.status !== 'running') || Date.now() > deadline) return task;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  it('answers with citations', { timeout: 360_000 }, async () => {
    const created = await client.searchAgent.create({ messages: MESSAGES, tier: 'low' });
    expect(created.status).toBe('queued');
    const task = await wait(created.task_id as string);
    expect(task.status).toBe('succeeded');
    expect(task.meta?.billed_tier).toBe('low');
    expect(task.choices?.[0]?.message?.content).toBeTruthy();
    expect(task.choices?.[0]?.message?.annotations?.length).toBeGreaterThan(0);
    const err = await client.searchAgent.get('agent-00000000000000000000000000000000').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OctenAPIError);
    expect((err as OctenAPIError).status).toBe(404);
  });

  it('answers as JSON matching the schema', { timeout: 360_000 }, async () => {
    const schema = {
      type: 'object',
      properties: { laureates: { type: 'array', items: { type: 'string' } } },
      required: ['laureates'],
    };
    const created = await client.searchAgent.create({
      messages: MESSAGES,
      tier: 'low',
      response_format: { type: 'json_schema', schema },
    });
    const task = await wait(created.task_id as string);
    expect(task.status).toBe('succeeded');
    expect(Array.isArray(JSON.parse(task.choices?.[0]?.message?.content as string).laureates)).toBe(true);
  });
});
