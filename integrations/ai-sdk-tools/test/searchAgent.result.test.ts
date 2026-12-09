import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { octenSearchAgent } from '../src/tools/searchAgent.js';
import { call, drive, fakeApi, respond, task } from './searchAgentApi.js';
// Recorded from production on 2026-12-08 (SDK repo test/fixtures/search_agent).
import succeeded from './fixtures/search-agent/get-succeeded.json';
import jsonAnswer from './fixtures/search-agent/get-json.json';

const RESUBMIT = 'Do not resubmit the same question.';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function resultFor(reply: () => Response, input: Record<string, unknown> = { task_id: 'agent-1' }) {
  const api = fakeApi({ get: reply });
  const t = octenSearchAgent({ client: api.client(), maxWaitSeconds: 5 });
  return (await drive(call(t, input))) as Record<string, unknown>;
}

describe('octenSearchAgent results', () => {
  it('a succeeded task gives the answer, deduplicated sources, billing and a follow-up note', async () => {
    const body = succeeded.body as { task_id: string; choices: { message: { content: string } }[] };
    const result = await resultFor(() => respond(succeeded), { task_id: body.task_id });
    expect(result).toMatchObject({
      status: 'succeeded',
      task_id: body.task_id,
      tier: 'low',
      billed_tier: 'low',
      cost: 0.05,
      answer: body.choices[0]!.message.content,
      request_id: '20261208112959892T009T34M7U',
    });
    // Two annotations in the fixture cite the same press release.
    expect(result['sources']).toEqual([
      { title: expect.any(String) as string, url: 'https://www.nobelprize.org/prizes/physics/2025/press-release/' },
    ]);
    expect(String(result['note'])).toContain(`previous_task_id "${body.task_id}"`);
    expect(String(result['note'])).not.toContain(RESUBMIT);
    expect(result['stop_reason']).toBe('schema_satisfied');
    expect(String(result['note'])).not.toContain('incomplete');
  });

  it('a json_schema answer stays a JSON string', async () => {
    const result = await resultFor(() => respond(jsonAnswer));
    expect(typeof result['answer']).toBe('string');
    expect(JSON.parse(String(result['answer']))).toHaveProperty('laureates');
    expect(result['sources']).toHaveLength(4);
  });

  it('an early stop adds a note that the answer may be incomplete', async () => {
    for (const stop of ['budget_reached', 'time_limit_reached']) {
      const result = await resultFor(() => task('succeeded', { stop_reason: stop, choices: [{ message: { content: 'x' } }] }));
      expect(result['stop_reason']).toBe(stop);
      expect(String(result['note'])).toContain('may be incomplete');
    }
  });

  it('a succeeded task without choices gives an empty answer and says so', async () => {
    const result = await resultFor(() => task('succeeded'));
    expect(result['answer']).toBe('');
    expect(result['sources']).toEqual([]);
    expect(String(result['note'])).toContain('returned no answer');
  });

  it('failed and cancelled tasks come back as results without the do-not-resubmit sentence', async () => {
    const failed = await resultFor(() => task('failed', { error: { code: 'agent_error', message: 'boom' } }));
    expect(failed).toMatchObject({ status: 'failed', error: { code: 'agent_error', message: 'boom' } });
    expect(String(failed['note'])).toContain('not billed');
    expect(String(failed['note'])).not.toContain(RESUBMIT);
    const cancelled = await resultFor(() => task('cancelled', { meta: { cost: 0.05 } }));
    expect(cancelled).toMatchObject({ status: 'cancelled', cost: 0.05 });
    expect(String(cancelled['note'])).toContain('billed');
    expect(String(cancelled['note'])).not.toContain(RESUBMIT);
  });

  it('an ignored query on a finished task says whose result it is', async () => {
    for (const reply of [() => respond(succeeded), () => task('failed', { error: { code: 'x', message: 'y' } }), () => task('cancelled')]) {
      const result = await resultFor(reply, { task_id: 'agent-1', query: 'A new question' });
      expect(result['ignored']).toEqual(['query']);
      const note = String(result['note']);
      expect(note).toContain('not an answer to the `query`');
      expect(note).toContain('only `query`');
      expect(note).toContain('`previous_task_id`');
    }
  });

  it('a long answer stays whole and repeated citations collapse in first-seen order', async () => {
    const content = 'x'.repeat(120_000);
    const urls = ['https://a.example/', 'https://b.example/', 'https://c.example/'];
    const annotations = Array.from({ length: 40 }, (_, i) => ({
      type: 'url_citation',
      url_citation: { url: urls[(i * 7) % 3]!, title: `T${(i * 7) % 3}`, start_index: 0, end_index: 1 },
    }));
    const result = await resultFor(() => task('succeeded', { choices: [{ message: { content, annotations } }] }));
    expect(result['answer']).toBe(content);
    expect(result['sources']).toEqual([
      { title: 'T0', url: 'https://a.example/' },
      { title: 'T1', url: 'https://b.example/' },
      { title: 'T2', url: 'https://c.example/' },
    ]);
  });

  it('sources keep first-seen order and the first title; a citation without a title gives only url, one without url is skipped', async () => {
    const cite = (url_citation: Record<string, unknown>) => ({ type: 'url_citation', url_citation });
    const annotations = [
      cite({ url: 'https://c.example/', title: 'C first' }),
      cite({ url: 'https://a.example/' }),
      cite({ url: 'https://c.example/', title: 'C later' }),
      cite({ title: 'No url' }),
      cite({ url: 'https://b.example/', title: 'B' }),
    ];
    const result = await resultFor(() => task('succeeded', { choices: [{ message: { content: 'x', annotations } }] }));
    expect(result['sources']).toEqual([
      { title: 'C first', url: 'https://c.example/' },
      { url: 'https://a.example/' },
      { title: 'B', url: 'https://b.example/' },
    ]);
  });
});
