import { OctenAuthenticationError, OctenServerError } from '@octen.ai/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { octenSearchAgent } from '../src/tools/searchAgent.js';
import type { OctenSearchAgentOptions, SearchAgentClient } from '../src/tools/searchAgent.js';
import { call, drive, envelope, failure, fakeApi, hang, respond, task } from './searchAgentApi.js';
import type { ApiCall } from './searchAgentApi.js';
// Recorded from production on 2026-12-08 (SDK repo test/fixtures/search_agent).
import submitFixture from './fixtures/search-agent/submit.json';
import succeeded from './fixtures/search-agent/get-succeeded.json';

const TASK_ID = 'agent-fc6032b5ab2fe15ba9416fec0647f732';
const MAYBE = 'may already have been created';
const RESUBMIT = 'Do not resubmit the same question.';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

type Handlers = Parameters<typeof fakeApi>[0];

function setup(handlers: Handlers, options: Partial<OctenSearchAgentOptions> = {}, clientOptions = {}) {
  const api = fakeApi({ post: () => respond(submitFixture), get: () => respond(succeeded), ...handlers });
  const t = octenSearchAgent({ client: api.client(clientOptions), maxWaitSeconds: 60, ...options } as OctenSearchAgentOptions);
  return { api, t };
}

const seconds = (calls: ApiCall[], start: number) => calls.map((c) => (c.at - start) / 1000);

describe('submit errors that may have created a task', () => {
  it('an enveloped 408 or 5xx may have created the task: the SDK does not retry these writes for that reason', async () => {
    for (const status of [408, 500, 503]) {
      const { api, t } = setup({ post: () => envelope(status, 'Internal error.') });
      const err = await failure(call(t, { query: 'Q' }));
      expect(err.message).toContain(MAYBE);
      expect(api.posts()).toHaveLength(1);
    }
  });

  it('only connection codes raised before sending count as nothing created', async () => {
    const cases: [string | undefined, boolean][] = [
      ['ECONNREFUSED', false],
      ['ENOTFOUND', false],
      ['EAI_AGAIN', false],
      ['ECONNRESET', true],
      ['ETIMEDOUT', true],
      ['UND_ERR_SOCKET', true],
      [undefined, true],
    ];
    for (const [code, maybe] of cases) {
      const { t } = setup({
        post: () => {
          throw new TypeError('fetch failed', code === undefined ? {} : { cause: { code } });
        },
      });
      const err = await failure(call(t, { query: 'Q' }));
      expect(err.name, String(code)).toBe('OctenConnectionError');
      expect(err.message.includes(MAYBE), String(code)).toBe(maybe);
    }
  });

  it('a rewritten error keeps the class, status, request id, body and the cause chain', async () => {
    const { t } = setup({ post: () => envelope(429, 'Too many agent tasks in progress for this account.') });
    const limited = (await failure(call(t, { query: 'Q' }))) as Error & Record<string, unknown>;
    expect(limited.name).toBe('OctenRateLimitError');
    expect(limited['status']).toBe(429);
    expect(limited['requestId']).toBe('req-429');
    expect(limited['body']).toMatchObject({ code: 429 });
    const { t: reset } = setup({
      post: () => {
        throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
      },
    });
    const err = (await failure(call(reset, { query: 'Q' }))) as Error & { cause?: { cause?: { code?: string } } };
    expect(err.message).toContain(MAYBE);
    expect(err.cause?.cause?.code).toBe('ECONNRESET');
  });
});

describe('ids from the model', () => {
  it('task_id and previous_task_id are trimmed, so a stray newline does not look like an expired task', async () => {
    const { api, t } = setup({});
    await drive(call(t, { task_id: ` ${TASK_ID}\n` }));
    expect(api.gets()[0]?.url.endsWith(`/v1/agent/${TASK_ID}`)).toBe(true);
    await drive(call(t, { query: ' Q ', previous_task_id: ` ${TASK_ID} ` }));
    expect(api.posts()[0]?.body).toMatchObject({ previous_task_id: TASK_ID, messages: [{ role: 'user', content: ' Q ' }] });
  });

  it('a task_id the SDK refuses is reported as invalid, without a request', async () => {
    const { api, t } = setup({});
    const err = await failure(call(t, { task_id: '..' }));
    expect(err.message).toContain('not a valid task_id');
    expect(err.message).not.toContain('still running');
    expect(api.calls).toHaveLength(0);
  });
});

describe('poll errors', () => {
  it('a 404 that is not the task-not-found reply keeps the task id and the do-not-resubmit advice', async () => {
    const { t } = setup({ get: () => envelope(404, 'Route not found.') });
    const err = await failure(call(t, { task_id: TASK_ID }));
    expect(err.message).toContain(TASK_ID);
    expect(err.message).toContain(RESUBMIT);
    expect(err.message).not.toContain('expired');
  });

  it('502, 503 and 504 are transient, and a later running poll clears last_error', async () => {
    for (const status of [502, 503, 504]) {
      const { api, t } = setup({ get: (_c, _i, n) => (n === 0 ? envelope(status, 'Bad gateway.') : task('running')) }, { maxWaitSeconds: 10 });
      const result = (await drive(call(t, { task_id: TASK_ID }))) as Record<string, unknown>;
      expect(result['status'], String(status)).toBe('running');
      expect(result['last_error'], String(status)).toBeUndefined();
      expect(api.gets().length).toBeGreaterThan(1);
    }
  });

  it('waits out Retry-After before the next status check', async () => {
    const limited = () => respond({ http_status: 429, body: { code: 429, msg: 'Too many requests.' } }, { 'retry-after': '20' });
    const { api, t } = setup({ get: (_c, _i, n) => (n === 0 ? limited() : task('succeeded')) });
    const start = Date.now();
    const result = (await drive(call(t, { task_id: TASK_ID }))) as Record<string, unknown>;
    expect(result['status']).toBe('succeeded');
    expect(seconds(api.gets(), start)[1]).toBeGreaterThanOrEqual(20);
  });

  it('a Retry-After past the wait sends no more checks and returns the task id when the wait ends', async () => {
    // Returning early would have the model continue at once and hit the same 429 again.
    const limited = () => respond({ http_status: 429, body: { code: 429, msg: 'Too many requests.' } }, { 'retry-after': '120' });
    const { api, t } = setup({ get: limited }, { maxWaitSeconds: 30 });
    const start = Date.now();
    const result = (await drive(call(t, { task_id: TASK_ID }))) as Record<string, unknown>;
    expect(result['task_id']).toBe(TASK_ID);
    expect(result['last_error']).toContain('429');
    expect(api.gets()).toHaveLength(1);
    expect(Date.now() - start).toBeGreaterThanOrEqual(30_000);
    expect(Date.now() - start).toBeLessThanOrEqual(30_250);
  });

  it('a Retry-After that ends after the usual last check but before the deadline still gets one more check', async () => {
    const limited = () => respond({ http_status: 429, body: { code: 429, msg: 'Too many requests.' } }, { 'retry-after': '9' });
    const { api, t } = setup({ get: (_c, _i, n) => (n === 0 ? limited() : task('succeeded')) }, { maxWaitSeconds: 10 });
    const start = Date.now();
    const result = (await drive(call(t, { task_id: TASK_ID }))) as Record<string, unknown>;
    expect(result['status']).toBe('succeeded');
    expect(seconds(api.gets(), start)).toEqual([0, 9]);
  });

  it('a real error that lands as the deadline fires is still reported', async () => {
    const client = {
      searchAgent: {
        create: () => Promise.reject(new Error('unused')),
        get: (_id: string, options?: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            options?.signal?.addEventListener('abort', () =>
              reject(new OctenAuthenticationError({ status: 401, code: 401, message: 'Invalid API key.', requestId: 'r', body: undefined })),
            );
          }),
      },
    } as unknown as SearchAgentClient;
    const t = octenSearchAgent({ client, maxWaitSeconds: 5 });
    const err = await failure(call(t, { task_id: TASK_ID }));
    expect(err.name).toBe('OctenAuthenticationError');
    expect(err.message).toContain(TASK_ID);
  });
});

describe('a client that ignores the abort signal', () => {
  const stuck = {
    searchAgent: { create: () => Promise.reject(new Error('unused')), get: () => new Promise(() => {}) },
  } as unknown as SearchAgentClient;

  it('still returns the task id at the deadline', async () => {
    const t = octenSearchAgent({ client: stuck, maxWaitSeconds: 5 });
    const start = Date.now();
    const result = (await drive(call(t, { task_id: TASK_ID }))) as Record<string, unknown>;
    expect(result['status']).toBe('unknown');
    expect(result['task_id']).toBe(TASK_ID);
    expect(Date.now() - start).toBeLessThanOrEqual(5_250);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('still ends at once when the caller aborts', async () => {
    const t = octenSearchAgent({ client: stuck, maxWaitSeconds: 60 });
    const controller = new AbortController();
    const pending = call(t, { task_id: TASK_ID }, { abortSignal: controller.signal });
    setTimeout(() => controller.abort(), 2_000);
    const start = Date.now();
    const err = await failure(pending);
    expect(err.name).toBe('OctenAbortError');
    expect(err.message).toContain(TASK_ID);
    expect(Date.now() - start).toBeLessThanOrEqual(2_250);
  });
});

describe('cleanup on every exit', () => {
  it('leaves no timer and no listener after an abort, a hung poll abort and a fatal error', async () => {
    const exits: [NonNullable<Handlers['get']>, (c: AbortController) => void][] = [
      [() => task('running'), (c) => setTimeout(() => c.abort(), 4_000)],
      [(_c, init) => hang(init), (c) => setTimeout(() => c.abort(), 1_000)],
      [() => envelope(401, 'Invalid API key.'), () => undefined],
    ];
    for (const [get, abort] of exits) {
      const controller = new AbortController();
      const added = vi.spyOn(controller.signal, 'addEventListener');
      const removed = vi.spyOn(controller.signal, 'removeEventListener');
      const count = (spy: typeof added | typeof removed) => spy.mock.calls.filter(([type]) => type === 'abort').length;
      const { t } = setup({ get }, { maxWaitSeconds: 1800 });
      const pending = call(t, { task_id: TASK_ID }, { abortSignal: controller.signal });
      abort(controller);
      await failure(pending);
      expect(vi.getTimerCount()).toBe(0);
      expect(count(added)).toBe(count(removed));
    }
  });

  it('a pending result lists the ignored fields', async () => {
    const { t } = setup({ get: () => task('running') }, { maxWaitSeconds: 5 });
    const result = (await drive(call(t, { task_id: TASK_ID, query: 'Q' }))) as Record<string, unknown>;
    expect(result['status']).toBe('running');
    expect(result['ignored']).toEqual(['query']);
  });
});

describe('final review', () => {
  // Recorded from production on 2026-12-08 (SDK repo test/fixtures/search_agent).
  const notFound = { http_status: 404, body: { code: 404, msg: 'Task not found or expired.', request_id: 'req-404' } };

  it('a 404 right after a submit is retried, never answered with "submit again"', async () => {
    const { api, t } = setup({ get: (_c, _i, n) => (n === 0 ? respond(notFound) : task('succeeded')) }, { maxWaitSeconds: 10 });
    const result = (await drive(call(t, { query: 'Q' }))) as Record<string, unknown>;
    expect(result['status']).toBe('succeeded');
    expect(api.posts()).toHaveLength(1);
    const { api: stuck, t: still } = setup({ get: () => respond(notFound) }, { maxWaitSeconds: 10 });
    const pending = (await drive(call(still, { query: 'Q' }))) as Record<string, unknown>;
    expect(pending['task_id']).toBe(TASK_ID);
    expect(String(pending['last_error'])).toContain('404');
    expect(JSON.stringify(pending)).not.toContain('Submit the question again');
    expect(stuck.posts()).toHaveLength(1);
  });

  it('a last check cut off by the deadline after good checks adds no last_error', async () => {
    const { t } = setup({ get: (_c, init, n) => (n === 0 ? task('running') : hang(init)) }, { maxWaitSeconds: 10 });
    const result = (await drive(call(t, { task_id: TASK_ID }))) as Record<string, unknown>;
    expect(result['status']).toBe('running');
    expect(result['last_error']).toBeUndefined();
  });

  function clientRejectingAtDeadline(error: () => unknown) {
    return {
      searchAgent: {
        create: () => Promise.reject(new Error('unused')),
        get: (_id: string, options?: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            options?.signal?.addEventListener('abort', () => reject(error()));
          }),
      },
    } as unknown as SearchAgentClient;
  }

  it('a transient error that lands as the deadline fires is reported as last_error', async () => {
    const t = octenSearchAgent({
      client: clientRejectingAtDeadline(
        () => new OctenServerError({ status: 502, code: 502, message: 'Bad gateway.', requestId: 'r', body: undefined }),
      ),
      maxWaitSeconds: 5,
    });
    const result = (await drive(call(t, { task_id: TASK_ID }))) as Record<string, unknown>;
    expect(String(result['last_error'])).toContain('502');
  });

  it('a non-SDK error that lands as the deadline fires is thrown with the task id', async () => {
    const t = octenSearchAgent({ client: clientRejectingAtDeadline(() => new TypeError('client bug')), maxWaitSeconds: 5 });
    const err = await failure(call(t, { task_id: TASK_ID }));
    expect(err.message).toContain('client bug');
    expect(err.message).toContain(TASK_ID);
  });

  it('keeps the advice when an error class cannot be rebuilt', async () => {
    class Odd extends Error {
      constructor(message: unknown) {
        if (typeof message !== 'string') throw new TypeError('unexpected constructor arguments');
        super(message);
      }
    }
    const odd = Object.assign(new Odd('boom'), { [Symbol.for('octen.error')]: true, status: 500 });
    const client = { searchAgent: { create: () => Promise.reject(odd), get: () => Promise.reject(new Error('unused')) } };
    const t = octenSearchAgent({ client: client as unknown as SearchAgentClient });
    const err = await failure(call(t, { query: 'Q' }));
    expect(err.message).toContain('boom');
    expect(err.message).toContain(MAYBE);
  });

  it('a submit reply without task_id or request_id does not print "undefined"', async () => {
    const { t } = setup({ post: () => respond({ http_status: 200, body: { status: 'queued' } }) });
    const err = await failure(call(t, { query: 'Q' }));
    expect(err.message).toContain(MAYBE);
    expect(err.message).not.toContain('undefined');
  });

  it('a 4xx that is not an Octen error body may have created the task', async () => {
    for (const status of [400, 404, 413, 429]) {
      const { t } = setup({ post: () => new Response('<html>x</html>', { status }) });
      const err = await failure(call(t, { query: 'Q' }));
      expect(err.message, String(status)).toContain(MAYBE);
    }
    for (const body of [{ code: 0, msg: 'ok' }, { code: 400, msg: 7 }]) {
      const { t } = setup({ post: () => respond({ http_status: 400, body }) });
      const err = await failure(call(t, { query: 'Q' }));
      expect(err.message, JSON.stringify(body)).toContain(MAYBE);
    }
  });

  it('the in-flight and previous_task_id hints are keyed on status and text', async () => {
    const { t } = setup({ post: () => envelope(429, 'Too many requests.') });
    const limited = await failure(call(t, { query: 'Q' }));
    expect(limited.message).not.toContain('shared by all users');
    const { t: other } = setup({ post: () => envelope(404, 'Param previous_task_id: task not found or expired.') });
    const notFoundHere = await failure(call(other, { query: 'Q', previous_task_id: TASK_ID }));
    expect(notFoundHere.message).not.toContain('without previous_task_id');
  });

  it('with no readable status check, a fresh task keeps the submit status and falls back to the configured tier', async () => {
    const running = { ...(submitFixture.body as Record<string, unknown>), status: 'running', tier: undefined };
    const { t } = setup({ post: () => respond({ http_status: 200, body: running }), get: () => envelope(500, 'Internal error.') }, { maxWaitSeconds: 5 });
    const result = (await drive(call(t, { query: 'Q' }))) as Record<string, unknown>;
    expect(result['status']).toBe('running');
    expect(result['tier']).toBe('auto');
  });
});
