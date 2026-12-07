import { describe, expect, it, vi } from 'vitest';
import { HttpCore } from '../../src/core/http';
import { OctenAPIError, OctenConnectionError, OctenTimeoutError } from '../../src/core/errors';

// Monitor writes have no idempotency key on the server, so they are retried only on 429 or a
// connection error before the request was sent (design spec §5.2).

type Outcome = Response | (() => never) | 'hang';

const OK = { code: 0, msg: 'success', request_id: 'r1', data: { monitor_id: 'mon_1' } };

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function refused(): never {
  throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
}

function makeCore(outcomes: Outcome[], timeoutMs = 1000) {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(input), init: init ?? {} });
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
    apiKey: 'sk-test',
    baseURL: 'https://api.example.com',
    timeoutMs,
    maxRetries: 3,
    defaultHeaders: {},
    fetch: fetchImpl,
    random: () => 0,
    sleep: async () => {},
  });
  return { core, seen };
}

const err500 = () => json(500, { code: 500, msg: 'boom', request_id: 'r' });
const err408 = () => json(408, { code: 408, msg: 'timeout', request_id: 'r' });
const err429 = () => json(429, { code: 429, msg: 'slow down', request_id: 'r' }, { 'retry-after': '0' });
const ok = () => json(200, OK);

describe('Monitor write retries (R1-R6)', () => {
  it.each([
    ['R1-create', 'POST', '/monitors'],
    ['R1-update', 'PATCH', '/monitors/mon_1'],
    ['R1-delete', 'DELETE', '/monitors/mon_1'],
    ['R1-trigger', 'POST', '/monitors/mon_1/trigger'],
  ] as const)('%s: a 500 is not retried', async (_id, method, path) => {
    const { core, seen } = makeCore([err500(), ok()]);
    await expect(core.request(method, path, { body: {}, idempotent: false })).rejects.toBeInstanceOf(OctenAPIError);
    expect(seen).toHaveLength(1);
  });

  it('R2: a 408 is not retried', async () => {
    const { core, seen } = makeCore([err408(), ok()]);
    await expect(core.request('POST', '/monitors', { body: {}, idempotent: false })).rejects.toBeInstanceOf(OctenAPIError);
    expect(seen).toHaveLength(1);
  });

  it('R3: a 429 is retried', async () => {
    const { core, seen } = makeCore([err429(), ok()]);
    await expect(core.request('POST', '/monitors', { body: {}, idempotent: false })).resolves.toEqual(OK);
    expect(seen).toHaveLength(2);
  });

  it('R4: a connection error before sending is retried', async () => {
    const { core, seen } = makeCore([refused, ok()]);
    await expect(core.request('POST', '/monitors', { body: {}, idempotent: false })).resolves.toEqual(OK);
    expect(seen).toHaveLength(2);
  });

  it('R5: a timeout after sending is not retried', async () => {
    const { core, seen } = makeCore(['hang', ok()], 20);
    await expect(core.request('POST', '/monitors', { body: {}, idempotent: false })).rejects.toBeInstanceOf(OctenTimeoutError);
    expect(seen).toHaveLength(1);
  });

  it('R5-dropped: a connection dropped mid-response is not retried', async () => {
    const dropped = () => {
      throw new TypeError('terminated', { cause: { code: 'ECONNRESET' } });
    };
    const { core, seen } = makeCore([dropped, ok()]);
    await expect(core.request('POST', '/monitors', { body: {}, idempotent: false })).rejects.toBeInstanceOf(OctenConnectionError);
    expect(seen).toHaveLength(1);
  });

  it('R6: a GET keeps the usual rule and retries a 500', async () => {
    const { core, seen } = makeCore([err500(), ok()]);
    await expect(core.request('GET', '/monitors/mon_1')).resolves.toEqual(OK);
    expect(seen).toHaveLength(2);
  });
});

describe('HttpCore.request shapes', () => {
  it('sends GET without a body or content-type, with the query string', async () => {
    const { core, seen } = makeCore([ok()]);
    await core.request('GET', '/monitors/mon_1/runs', {
      query: { status: 'completed', only_changed: true, limit: 10, cursor: undefined },
    });
    expect(seen[0]!.url).toBe('https://api.example.com/monitors/mon_1/runs?status=completed&only_changed=true&limit=10');
    expect(seen[0]!.init.method).toBe('GET');
    expect(seen[0]!.init.body).toBeUndefined();
    const headers = new Headers(seen[0]!.init.headers);
    expect(headers.get('content-type')).toBeNull();
    expect(headers.get('x-api-key')).toBe('sk-test');
  });

  it('sends DELETE without a body', async () => {
    const { core, seen } = makeCore([ok()]);
    await core.request('DELETE', '/monitors/mon_1', { idempotent: false });
    expect(seen[0]!.init.method).toBe('DELETE');
    expect(seen[0]!.init.body).toBeUndefined();
  });

  it('sends PATCH with a JSON body and keeps null values', async () => {
    const { core, seen } = makeCore([ok()]);
    await core.request('PATCH', '/monitors/mon_1', { body: { condition: null }, idempotent: false });
    expect(seen[0]!.init.method).toBe('PATCH');
    expect(seen[0]!.init.body).toBe('{"condition":null}');
    expect(new Headers(seen[0]!.init.headers).get('content-type')).toBe('application/json');
  });

  it('post() still sends a POST with a JSON body', async () => {
    const { core, seen } = makeCore([ok()]);
    await core.post('/search', { query: 'q' });
    expect(seen[0]!.init.method).toBe('POST');
    expect(seen[0]!.init.body).toBe('{"query":"q"}');
  });
});
