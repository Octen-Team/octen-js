import { OctenValidationError } from '@octen.ai/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { octenSearchAgent } from '../src/tools/searchAgent.js';
import type { OctenSearchAgentOptions } from '../src/tools/searchAgent.js';
import { modelJsonSchema } from './helpers.js';
import { after, call, drive, envelope, failure, fakeApi, hang, respond, task } from './searchAgentApi.js';
// Recorded from production on 2026-12-08 (SDK repo test/fixtures/search_agent).
import submitFixture from './fixtures/search-agent/submit.json';
import submit400 from './fixtures/search-agent/submit-400.json';
import succeeded from './fixtures/search-agent/get-succeeded.json';

const TASK_ID = 'agent-fc6032b5ab2fe15ba9416fec0647f732';
const MAYBE = 'may already have been created';
// Server text of the per-account in-flight limit (429).
const INFLIGHT = 'Too many agent tasks in progress for this account. Wait for running tasks to finish before submitting more.';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

type Handlers = Parameters<typeof fakeApi>[0];

function setup(handlers: Handlers = {}, options: Partial<OctenSearchAgentOptions> = {}, clientOptions = {}) {
  const api = fakeApi({ post: () => respond(submitFixture), get: () => respond(succeeded), ...handlers });
  const t = octenSearchAgent({ client: api.client(clientOptions), maxWaitSeconds: 5, ...options } as OctenSearchAgentOptions);
  return { api, t };
}

describe('octenSearchAgent model input', () => {
  it('has only query, task_id and previous_task_id, all nullable', async () => {
    const { t } = setup();
    const schema = await modelJsonSchema(t);
    expect(Object.keys(schema.properties ?? {}).sort()).toEqual(['previous_task_id', 'query', 'task_id']);
    expect(schema.required ?? []).toEqual([]);
  });

  it('task_id wins over query and nothing is submitted', async () => {
    const { api, t } = setup();
    const result = (await drive(call(t, { task_id: TASK_ID, query: 'Q', previous_task_id: 'agent-0' }))) as Record<string, unknown>;
    expect(api.posts()).toHaveLength(0);
    expect(api.gets()[0]?.url).toContain(`/v1/agent/${TASK_ID}`);
    expect(result['ignored']).toEqual(['query', 'previous_task_id']);
  });

  it('rejects a missing query and an orphan previous_task_id without sending', async () => {
    const { api, t } = setup();
    for (const input of [{}, { query: '  ' }, { query: null, task_id: '' }, { previous_task_id: 'agent-0' }]) {
      const err = await failure(call(t, input));
      expect(err).toBeInstanceOf(OctenValidationError);
    }
    expect(api.calls).toHaveLength(0);
  });

  it('treats null and blank as absent', async () => {
    const { api, t } = setup();
    await drive(call(t, { query: 'Q', task_id: null, previous_task_id: ' ' }));
    expect(api.posts()[0]?.body).toEqual({ messages: [{ role: 'user', content: 'Q' }], tier: 'low' });
  });
});

describe('octenSearchAgent submit', () => {
  it('sends tier, response_format and previous_task_id', async () => {
    const schema = { type: 'object', properties: { name: { type: 'string' } } };
    const { api, t } = setup({}, { tier: 'medium', responseFormat: { type: 'json_schema', schema } });
    await drive(call(t, { query: 'Q', previous_task_id: 'agent-0' }));
    expect(api.posts()[0]?.body).toEqual({
      messages: [{ role: 'user', content: 'Q' }],
      tier: 'medium',
      response_format: { type: 'json_schema', schema },
      previous_task_id: 'agent-0',
    });
  });

  it('waits up to 90 s for the submit whatever the client timeout', async () => {
    const { t } = setup({ post: () => after(30_000, () => respond(submitFixture)) }, {}, { timeout: 5_000 });
    const result = (await drive(call(t, { query: 'Q' }))) as Record<string, unknown>;
    expect(result['task_id']).toBe(TASK_ID);
  });

  it('a submit with no reply in 90 s may have created the task', async () => {
    const { t } = setup({ post: (_c, init) => hang(init) });
    const start = Date.now();
    const err = await failure(call(t, { query: 'Q' }));
    expect(err.name).toBe('OctenTimeoutError');
    expect(err.message).toContain(MAYBE);
    expect(Date.now() - start).toBeGreaterThanOrEqual(90_000);
    expect(Date.now() - start).toBeLessThan(91_000);
  });

  it('does not submit when the signal is already aborted', async () => {
    const { api, t } = setup();
    const controller = new AbortController();
    controller.abort();
    const err = await failure(call(t, { query: 'Q' }, { abortSignal: controller.signal }));
    expect(err.name).toBe('OctenAbortError');
    expect(err.message).not.toContain(MAYBE);
    expect(api.calls).toHaveLength(0);
  });
});

describe('octenSearchAgent submit errors', () => {
  async function submitError(post: NonNullable<Handlers['post']>, clientOptions = {}) {
    const { t } = setup({ post }, {}, clientOptions);
    return failure(call(t, { query: 'Q', previous_task_id: undefined }));
  }

  it('an enveloped HTTP error did not create a task', async () => {
    const cases: [() => Response, string][] = [
      [() => respond(submit400), 'OctenBadRequestError'],
      [() => envelope(401, 'Invalid API key.'), 'OctenAuthenticationError'],
      [() => envelope(403, 'Insufficient balance.'), 'OctenPermissionDeniedError'],
      [() => envelope(500, 'Internal error.'), 'OctenServerError'],
    ];
    for (const [post, name] of cases) {
      const err = await submitError(post);
      expect(err.name).toBe(name);
      expect(err.message).not.toContain(MAYBE);
    }
  });

  it('the in-flight 429 adds the per-account hint', async () => {
    const err = await submitError(() => envelope(429, INFLIGHT));
    expect(err.name).toBe('OctenRateLimitError');
    expect(err.message).toContain('shared by all users of this app');
    expect(err.message).not.toContain(MAYBE);
  });

  it('previous_task_id 400s get a hint keyed on the server text', async () => {
    const notSucceeded = await submitError(() => envelope(400, 'Invalid params. Param previous_task_id must refer to a succeeded task.'));
    expect(notSucceeded.message).toContain('call this tool with its task_id');
    const expired = await submitError(() => envelope(400, 'Invalid params. Param previous_task_id: task not found or expired.'));
    expect(expired.message).toContain('without previous_task_id');
    const other = await submitError(() => envelope(400, 'Invalid params. Param response_format.type must be text or json_schema.'));
    expect(other.message).not.toContain('previous_task_id');
  });

  it('a connection refused before sending, through the real HttpCore, did not create a task', async () => {
    const err = await submitError(() => {
      throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    });
    expect(err.name).toBe('OctenConnectionError');
    expect(err.message).not.toContain(MAYBE);
  });

  it('a custom fetch connection error may have created the task', async () => {
    const err = await submitError(() => {
      throw Object.assign(new Error('socket closed'), { code: 'ECONNREFUSED' });
    });
    expect(err.name).toBe('OctenConnectionError');
    expect(err.message).toContain(MAYBE);
  });

  it('an unreadable 2xx with x-request-id may have created the task', async () => {
    const err = await submitError(() => new Response('not json', { status: 200, headers: { 'x-request-id': 'req-x' } }));
    expect(err.name).toBe('OctenAPIError');
    expect(err.message).toContain(MAYBE);
  });

  it('a non-enveloped 502, a 200 without task_id and an abort during submit may have created the task', async () => {
    const bad = await submitError(() => new Response('<html>bad gateway</html>', { status: 502 }));
    expect(bad.message).toContain(MAYBE);
    const noId = await submitError(() => respond({ http_status: 200, body: { request_id: 'r', status: 'queued' } }));
    expect(noId.message).toContain(MAYBE);
    const controller = new AbortController();
    const { t } = setup({ post: (_c, init) => hang(init) });
    const pending = call(t, { query: 'Q' }, { abortSignal: controller.signal });
    setTimeout(() => controller.abort(), 1_000);
    const aborted = await failure(pending);
    expect(aborted.name).toBe('OctenAbortError');
    expect(aborted.message).toContain(MAYBE);
  });
});

describe('octenSearchAgent onTaskCreated', () => {
  it('is called once right after submit, before the first poll, with the task info', async () => {
    const seen: unknown[] = [];
    let getsAtCallback = -1;
    const { api, t } = setup({}, {
      onTaskCreated: (id, info) => {
        getsAtCallback = api.gets().length;
        seen.push([id, info]);
      },
    });
    await drive(call(t, { query: 'Q', previous_task_id: 'agent-0' }, { toolCallId: 'call-7', messages: [{ role: 'user', content: 'hi' }] }));
    expect(seen).toEqual([
      [TASK_ID, { toolCallId: 'call-7', query: 'Q', previousTaskId: 'agent-0', tier: 'low', messages: [{ role: 'user', content: 'hi' }] }],
    ]);
    expect(getsAtCallback).toBe(0);
  });

  it('a callback that never resolves does not hold up the result', async () => {
    const { t } = setup({}, { onTaskCreated: () => new Promise<void>(() => {}) });
    const result = (await drive(call(t, { query: 'Q' }))) as Record<string, unknown>;
    expect(result['status']).toBe('succeeded');
  });

  it('a callback that throws or rejects is ignored', async () => {
    for (const onTaskCreated of [
      () => {
        throw new Error('db down');
      },
      () => Promise.reject(new Error('db down')),
    ]) {
      const { t } = setup({}, { onTaskCreated });
      const result = (await drive(call(t, { query: 'Q' }))) as Record<string, unknown>;
      expect(result['status']).toBe('succeeded');
    }
  });

  it('is still called when the signal is already aborted as create returns, then the error names the task', async () => {
    const controller = new AbortController();
    const ids: string[] = [];
    const api = fakeApi({ post: () => respond(submitFixture), get: () => respond(succeeded) });
    const real = api.client();
    const client = Object.assign(Object.create(real) as typeof real, {
      searchAgent: {
        create: async (...args: Parameters<typeof real.searchAgent.create>) => {
          const res = await real.searchAgent.create(...args);
          controller.abort();
          return res;
        },
        get: real.searchAgent.get.bind(real.searchAgent),
      },
    });
    const t = octenSearchAgent({ client, onTaskCreated: (id) => void ids.push(id) });
    const err = await failure(call(t, { query: 'Q' }, { abortSignal: controller.signal }));
    expect(ids).toEqual([TASK_ID]);
    expect(err.name).toBe('OctenAbortError');
    expect(err.message).toContain(TASK_ID);
    expect(err.message).not.toContain(MAYBE);
    expect(api.gets()).toHaveLength(0);
  });

  it('is not called on continuation or on a failed submit', async () => {
    const cb = vi.fn();
    const { t } = setup({ post: () => respond(submit400) }, { onTaskCreated: cb });
    await drive(call(t, { task_id: TASK_ID }));
    await failure(call(t, { query: 'Q' }));
    expect(cb).not.toHaveBeenCalled();
  });
});
