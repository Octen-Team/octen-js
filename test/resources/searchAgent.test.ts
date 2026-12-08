import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { OctenAPIError, OctenTimeoutError, OctenValidationError } from '../../src/core/errors';
import { HttpCore } from '../../src/core/http';
import { SearchAgentResource } from '../../src/resources/searchAgent';
import Octen from '../../src/client';
import { BASE, makeFetch } from './helpers';

// Production samples recorded 2026-12-08 (test/fixtures/search_agent): { http_status, body }.
function sample(name: string): { http_status: number; body: Record<string, unknown> } {
  return JSON.parse(readFileSync(new URL(`../fixtures/search_agent/${name}.json`, import.meta.url), 'utf8'));
}

const MESSAGES = [{ role: 'user', content: 'Who won the 2025 Nobel Prize in Physics?' }] as const;

function setup(name = 'submit') {
  const { core, requests } = makeFetch(sample(name).body);
  return { agent: new SearchAgentResource(core), requests };
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function scripted(outcomes: Array<Response | (() => never) | 'hang'>, timeoutMs = 1000) {
  const seen: string[] = [];
  const fetchImpl = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
    seen.push(init?.method ?? 'GET');
    const next = outcomes.shift();
    if (next === undefined) throw new Error('no more outcomes');
    if (next === 'hang') {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    }
    if (typeof next === 'function') next();
    return next as Response;
  }) as unknown as typeof fetch;
  const core = new HttpCore({
    apiKey: 'sk-test', baseURL: BASE, timeoutMs, maxRetries: 3, defaultHeaders: {},
    fetch: fetchImpl, random: () => 0, sleep: async () => {},
  });
  return { agent: new SearchAgentResource(core), seen };
}

describe('Search Agent requests', () => {
  it('create sends only messages when nothing else is set', async () => {
    const { agent, requests } = setup();
    const res = await agent.create({ messages: MESSAGES });
    expect(requests).toEqual([{ method: 'POST', url: `${BASE}/v1/agent`, body: { messages: MESSAGES } }]);
    expect(res.task_id).toBe('agent-fc6032b5ab2fe15ba9416fec0647f732');
    expect([res.tier, res.status, res.created_at]).toEqual(['low', 'queued', 1796729385]);
  });

  it('create sends every field that is set', async () => {
    const { agent, requests } = setup();
    const params = {
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      tier: 'high',
      response_format: { type: 'json_schema', schema: { type: 'object', properties: { a: { type: 'string' } } } },
      previous_task_id: 'agent-1',
    } as const;
    await agent.create(params);
    expect(requests[0]?.body).toEqual(params);
  });

  it.each([
    ['empty messages', { messages: [] }, 'messages'],
    ['unknown tier', { messages: MESSAGES, tier: 'max' }, 'tier'],
    ['unknown role', { messages: [{ role: 'tool', content: 'x' }] }, 'messages[0].role'],
    ['json_schema without schema', { messages: MESSAGES, response_format: { type: 'json_schema' } }, 'response_format.schema'],
    [
      'json_schema with an array schema',
      { messages: MESSAGES, response_format: { type: 'json_schema', schema: { type: 'array' } } },
      'response_format.schema',
    ],
    ['unknown field', { messages: MESSAGES, stream: true }, 'stream'],
    ['a message without content', { messages: [{ role: 'user' }] }, 'messages[0].content'],
    ['content that is neither a string nor blocks', { messages: [{ role: 'user', content: 5 }] }, 'messages[0].content'],
    ['a block that is not text', { messages: [{ role: 'user', content: [{ type: 'image' }] }] }, 'messages[0].content[0].type'],
  ])('create refuses %s before sending', async (_name, params, field) => {
    const { agent, requests } = setup();
    const err = await agent.create(params as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OctenValidationError);
    expect((err as OctenValidationError).field).toBe(field);
    expect(requests).toHaveLength(0);
  });

  it('get reads the task', async () => {
    const { agent, requests } = setup('get_running');
    const res = await agent.get('agent-fc6032b5ab2fe15ba9416fec0647f732');
    expect(requests).toEqual([
      { method: 'GET', url: `${BASE}/v1/agent/agent-fc6032b5ab2fe15ba9416fec0647f732`, body: undefined },
    ]);
    expect(res.status).toBe('queued');
    expect(res.choices).toBeUndefined();
  });

  it('get escapes the id', async () => {
    const { agent, requests } = setup('get_running');
    await agent.get('a/b c');
    expect(requests[0]?.url).toBe(`${BASE}/v1/agent/a%2Fb%20c`);
  });

  it.each(['', '  ', '.', '..'])('get refuses %j before sending', async (id) => {
    const { agent, requests } = setup('get_running');
    await expect(agent.get(id)).rejects.toBeInstanceOf(OctenValidationError);
    expect(requests).toHaveLength(0);
  });
});

describe('Search Agent retries', () => {
  const busy = () => json(503, { code: 503, msg: 'busy', request_id: 'r' });

  it('create is not retried after a 5xx', async () => {
    const { agent, seen } = scripted([busy(), json(200, sample('submit').body)]);
    await expect(agent.create({ messages: MESSAGES })).rejects.toBeInstanceOf(OctenAPIError);
    expect(seen).toEqual(['POST']);
  });

  it('create is not retried after a timeout once sent', async () => {
    const { agent, seen } = scripted(['hang', json(200, sample('submit').body)], 20);
    await expect(agent.create({ messages: MESSAGES })).rejects.toBeInstanceOf(OctenTimeoutError);
    expect(seen).toEqual(['POST']);
  });

  it('create is retried after a 429', async () => {
    const slow = json(429, { code: 429, msg: 'slow down', request_id: 'r' }, { 'retry-after': '0' });
    const { agent, seen } = scripted([slow, json(200, sample('submit').body)]);
    expect((await agent.create({ messages: MESSAGES })).status).toBe('queued');
    expect(seen).toEqual(['POST', 'POST']);
  });

  it('get is retried after a 5xx', async () => {
    const { agent, seen } = scripted([busy(), json(200, sample('get_running').body)]);
    expect((await agent.get('agent-1')).status).toBe('queued');
    expect(seen).toEqual(['GET', 'GET']);
  });
});

describe('Search Agent responses', () => {
  it('a succeeded task carries the answer, citations and billing', async () => {
    const { agent } = setup('get_succeeded');
    const res = await agent.get('agent-fc6032b5ab2fe15ba9416fec0647f732');
    expect([res.status, res.stop_reason, res.previous_task_id]).toEqual(['succeeded', 'schema_satisfied', null]);
    expect(res.meta).toEqual({ latency: 7682, billed_tier: 'low', cost: 0.05 });
    const message = res.choices?.[0]?.message;
    expect(message?.content?.startsWith('**The 2025 Nobel Prize in Physics')).toBe(true);
    const cite = message?.annotations?.[0];
    expect(cite?.type).toBe('url_citation');
    expect(cite?.url_citation?.url).toBe('https://www.nobelprize.org/prizes/physics/2025/press-release/');
    expect([cite?.url_citation?.start_index, cite?.url_citation?.end_index]).toEqual([216, 220]);
  });

  it('a JSON answer is the raw string', async () => {
    const raw = sample('get_json').body as { choices: Array<{ message: { content: string } }> };
    const { agent } = setup('get_json');
    const content = (await agent.get('agent-0304a34828693eb35d482277f3b814f3')).choices?.[0]?.message?.content;
    expect(content).toBe(raw.choices[0]?.message.content);
    expect(JSON.parse(content as string).laureates[0].name).toBe('John Clarke');
  });

  it('values the API reference does not list still come through', async () => {
    const body = { ...sample('get_running').body, status: 'paused', tier: 'ultra', error: { code: 'AGENT_NEW' } };
    const { core } = makeFetch(body);
    const res = await new SearchAgentResource(core).get('agent-1');
    expect([res.status, res.tier, res.error?.code]).toEqual(['paused', 'ultra', 'AGENT_NEW']);
  });

  it('an unknown task is a 404 API error with the API message', async () => {
    const s = sample('get_404');
    const { agent } = scripted([json(s.http_status, s.body)]);
    const err = await agent.get('agent-00000000000000000000000000000000').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OctenAPIError);
    expect((err as OctenAPIError).status).toBe(404);
    expect((err as OctenAPIError).message).toContain('Task not found or expired.');
  });

  it('the client exposes the resource', () => {
    expect(new Octen({ apiKey: 'k' }).searchAgent).toBeInstanceOf(SearchAgentResource);
  });
});
