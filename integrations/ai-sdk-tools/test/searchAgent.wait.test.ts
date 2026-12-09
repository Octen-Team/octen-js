import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { octenSearchAgent } from '../src/tools/searchAgent.js';
import type { OctenSearchAgentOptions } from '../src/tools/searchAgent.js';
import { call, drive, envelope, failure, fakeApi, hang, respond, task } from './searchAgentApi.js';
import type { ApiCall } from './searchAgentApi.js';
// Recorded from production on 2026-12-08 (SDK repo test/fixtures/search_agent).
import submitFixture from './fixtures/search-agent/submit.json';
import notFound from './fixtures/search-agent/get-404.json';

const TASK_ID = 'agent-fc6032b5ab2fe15ba9416fec0647f732';
const RESUBMIT = 'Do not resubmit the same question.';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

type Get = (call: ApiCall, init: RequestInit | undefined, index: number) => Response | Promise<Response>;

function setup(get: Get, options: Partial<OctenSearchAgentOptions> = {}, clientOptions = {}) {
  const api = fakeApi({ post: () => respond(submitFixture), get });
  const t = octenSearchAgent({ client: api.client(clientOptions), ...options } as OctenSearchAgentOptions);
  return { api, t };
}

const seconds = (calls: ApiCall[], start: number) => calls.map((c) => (c.at - start) / 1000);

describe('octenSearchAgent polling', () => {
  it('polls a fresh task at 3 s, every 3 s for 30 s, then every 5 s', async () => {
    const { api, t } = setup((_c, _i, n) => (n < 11 ? task('running') : task('succeeded')), { maxWaitSeconds: 60 });
    const start = Date.now();
    const result = (await drive(call(t, { query: 'Q' }))) as Record<string, unknown>;
    expect(result['status']).toBe('succeeded');
    expect(seconds(api.gets(), start)).toEqual([3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 35, 40]);
  });

  it('continuation polls at once, then every 5 s', async () => {
    const { api, t } = setup((_c, _i, n) => (n < 3 ? task('running') : task('succeeded')), { maxWaitSeconds: 60 });
    const start = Date.now();
    await drive(call(t, { task_id: TASK_ID }));
    expect(seconds(api.gets(), start)).toEqual([0, 5, 10, 15]);
  });

  it('returns still-running with task_id and next at the deadline', async () => {
    const { api, t } = setup(() => task('running'), { maxWaitSeconds: 5 });
    const start = Date.now();
    const result = (await drive(call(t, { task_id: TASK_ID }))) as Record<string, unknown>;
    expect(result).toMatchObject({ status: 'running', task_id: TASK_ID, tier: 'low' });
    expect(result['waited_seconds']).toBe(Math.round((Date.now() - start) / 1000));
    expect(String(result['next'])).toContain(`task_id "${TASK_ID}"`);
    expect(String(result['next'])).toContain(RESUBMIT);
    expect(Date.now() - start).toBeLessThanOrEqual(5_000);
    // The last poll lands close to the deadline rather than a full interval early.
    expect(seconds(api.gets(), start).at(-1)).toBeGreaterThanOrEqual(3);
  });

  it('a fresh task with no successful poll keeps the submit status and tier', async () => {
    const { t } = setup(() => envelope(500, 'Internal error.'), { maxWaitSeconds: 5 });
    const result = (await drive(call(t, { query: 'Q' }))) as Record<string, unknown>;
    expect(result).toMatchObject({ status: 'queued', task_id: TASK_ID, tier: 'low' });
    expect(String(result['last_error'])).toContain('500');
  });

  it('continuation with no successful poll is unknown, without tier', async () => {
    const { t } = setup(() => envelope(500, 'Internal error.'), { maxWaitSeconds: 5 });
    const result = (await drive(call(t, { task_id: TASK_ID }))) as Record<string, unknown>;
    expect(result['status']).toBe('unknown');
    expect(result).not.toHaveProperty('tier');
  });

  it('holds the deadline through SDK retries and Retry-After', async () => {
    const get: Get = () => new Response(JSON.stringify({ code: 503, msg: 'busy' }), { status: 503, headers: { 'retry-after': '60' } });
    const { t } = setup(get, { maxWaitSeconds: 20 }, { maxRetries: 5 });
    const start = Date.now();
    const result = (await drive(call(t, { task_id: TASK_ID }))) as Record<string, unknown>;
    expect(Date.now() - start).toBeLessThanOrEqual(20_500);
    expect(Date.now() - start).toBeGreaterThanOrEqual(19_500);
    // The SDK was still retrying, so the 503 never reached the tool; the result says a check was cut off.
    expect(result['status']).toBe('unknown');
    expect(result['last_error']).toEqual(expect.any(String));
  });

  it('keeps waiting through transient errors and then succeeds', async () => {
    const replies: (() => Response)[] = [
      () => {
        throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
      },
      () => envelope(408, 'Timeout.'),
      () => envelope(429, 'Rate limited.'),
      () => envelope(500, 'Internal error.'),
      () => new Response('not json', { status: 200 }),
      () => respond({ http_status: 200, body: { request_id: 'r', task_id: TASK_ID } }),
      () => task('succeeded'),
    ];
    const { api, t } = setup((_c, _i, n) => replies[n]!(), { maxWaitSeconds: 60 });
    const result = (await drive(call(t, { task_id: TASK_ID }))) as Record<string, unknown>;
    expect(result['status']).toBe('succeeded');
    expect(api.gets()).toHaveLength(7);
  });

  it('a poll that hangs is cut at 15 s and counts as transient', async () => {
    const { api, t } = setup((_c, init, n) => (n === 0 ? hang(init) : task('succeeded')), { maxWaitSeconds: 60 });
    const start = Date.now();
    const result = (await drive(call(t, { task_id: TASK_ID }))) as Record<string, unknown>;
    expect(result['status']).toBe('succeeded');
    expect(seconds(api.gets(), start)[1]).toBeGreaterThanOrEqual(15);
  });
});

describe('octenSearchAgent fatal poll errors', () => {
  it('401, 403, 302, 400 and a non-enveloped 404 throw at once with task_id and do-not-resubmit', async () => {
    const replies: [() => Response, string][] = [
      [() => envelope(401, 'Invalid API key.'), 'OctenAuthenticationError'],
      [() => envelope(403, 'Forbidden.'), 'OctenPermissionDeniedError'],
      [() => new Response('', { status: 302, headers: { location: 'https://example.com/' } }), 'OctenAPIError'],
      [() => envelope(400, 'Invalid params.'), 'OctenBadRequestError'],
      [() => new Response('<html>404</html>', { status: 404 }), 'OctenAPIError'],
    ];
    for (const [reply, name] of replies) {
      const { api, t } = setup(reply, { maxWaitSeconds: 60 });
      const err = await failure(call(t, { task_id: TASK_ID }));
      expect(err.name).toBe(name);
      expect(err.message).toContain(TASK_ID);
      expect(err.message).toContain(RESUBMIT);
      expect(err.message).not.toContain('expired');
      expect(api.gets()).toHaveLength(1);
    }
  });

  it('an enveloped 404 says the task is gone and may be resubmitted', async () => {
    const { t } = setup(() => respond(notFound), { maxWaitSeconds: 60 });
    const err = await failure(call(t, { task_id: 'agent-made-up' }));
    expect(err.message).toContain('agent-made-up');
    expect(err.message).toContain('expired');
    expect(err.message).not.toContain(RESUBMIT);
  });
});

describe('octenSearchAgent statuses', () => {
  it('returns an unrecognized status at once', async () => {
    const { api, t } = setup(() => task('paused'), { maxWaitSeconds: 60 });
    const result = (await drive(call(t, { task_id: TASK_ID }))) as Record<string, unknown>;
    expect(result).toMatchObject({ status: 'unrecognized', raw_status: 'paused', task_id: TASK_ID });
    expect(String(result['next'])).toContain('do not call again right away');
    expect(api.gets()).toHaveLength(1);
  });
});

describe('octenSearchAgent abort', () => {
  it('an abort while waiting ends at once and names the task', async () => {
    const controller = new AbortController();
    const { t } = setup(() => task('running'), { maxWaitSeconds: 600 });
    const pending = call(t, { query: 'Q' }, { abortSignal: controller.signal });
    setTimeout(() => controller.abort(), 10_000);
    const start = Date.now();
    const err = await failure(pending);
    expect(Date.now() - start).toBeLessThanOrEqual(10_250);
    expect(err.name).toBe('OctenAbortError');
    expect(err.message).toContain(TASK_ID);
    expect(err.message).toContain(RESUBMIT);
  });

  it('an abort during a poll request ends at once', async () => {
    const controller = new AbortController();
    const { t } = setup((_c, init) => hang(init), { maxWaitSeconds: 600 });
    const pending = call(t, { task_id: TASK_ID }, { abortSignal: controller.signal });
    setTimeout(() => controller.abort(), 2_000);
    const err = await failure(pending);
    expect(err.name).toBe('OctenAbortError');
    expect(err.message).toContain(TASK_ID);
  });

  it('cleans up its timers and the listener on the caller signal', async () => {
    const controller = new AbortController();
    const added = vi.spyOn(controller.signal, 'addEventListener');
    const removed = vi.spyOn(controller.signal, 'removeEventListener');
    const count = (spy: typeof added | typeof removed) => spy.mock.calls.filter(([type]) => type === 'abort').length;
    const { t } = setup((_c, _i, n) => (n < 2 ? task('running') : task('succeeded')), { maxWaitSeconds: 1800 });
    await drive(call(t, { query: 'Q' }, { abortSignal: controller.signal }));
    expect(vi.getTimerCount()).toBe(0);
    expect(count(added)).toBeGreaterThan(0);
    expect(count(added)).toBe(count(removed));
    const { t: slow } = setup(() => task('running'), { maxWaitSeconds: 5 });
    await drive(call(slow, { task_id: TASK_ID }, { abortSignal: controller.signal }));
    expect(vi.getTimerCount()).toBe(0);
    expect(count(added)).toBeGreaterThan(0);
    expect(count(added)).toBe(count(removed));
  });

  it('concurrent executes do not share timers or results', async () => {
    const get: Get = (c, _i, n) => {
      const id = c.url.endsWith('agent-a') ? 'agent-a' : 'agent-b';
      if (id === 'agent-a' && n >= 2) return task('succeeded', { task_id: id, choices: [{ message: { content: 'A' } }] });
      return task('running', { task_id: id });
    };
    const { t } = setup(get, { maxWaitSeconds: 12 });
    const [a, b] = (await drive(Promise.all([call(t, { task_id: 'agent-a' }), call(t, { task_id: 'agent-b' })]))) as Record<string, unknown>[];
    expect(a).toMatchObject({ status: 'succeeded', task_id: 'agent-a', answer: 'A' });
    expect(b).toMatchObject({ status: 'running', task_id: 'agent-b' });
    expect(vi.getTimerCount()).toBe(0);
  });
});
