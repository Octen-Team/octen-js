import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OctenAPIError, OctenValidationError } from '../../src/core/errors';
import { HttpCore } from '../../src/core/http';
import { MonitorsResource } from '../../src/resources/monitors';
import Octen from '../../src/client';
import { BASE, makeFetch } from './helpers';

// Responses are trimmed production samples (test/fixtures/monitors/README.md).
function sample(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../fixtures/monitors/${name}.json`, import.meta.url), 'utf8'));
}

function setup(response: unknown = sample('get')) {
  const { core, requests, fetchImpl } = makeFetch(response);
  return { monitors: new MonitorsResource(core), calls: requests, fetchImpl };
}

describe('M: request shapes', () => {
  it('M1 create', async () => {
    const { monitors, calls } = setup(sample('create_topic'));
    const res = await monitors.create({ type: 'topic', topic: { query: 'solid-state battery' }, name: 'n' });
    expect(calls).toEqual([
      { method: 'POST', url: `${BASE}/monitors`, body: { type: 'topic', topic: { query: 'solid-state battery' }, name: 'n' } },
    ]);
    expect(res.data?.monitor_id).toBe('mon_01M8NP83R1SBH54JK9QNCSFBZW');
    expect(res.data?.first_run_id).toBe('run_01M8NP83R1SBH54JK9QNGPB9RR');
  });

  it('M2 list', async () => {
    const { monitors, calls } = setup(sample('list'));
    const res = await monitors.list({ status: 'active', limit: 5, name: 'bat' });
    expect(calls).toEqual([{ method: 'GET', url: `${BASE}/monitors?status=active&limit=5&name=bat`, body: undefined }]);
    expect(res.data?.monitors).toHaveLength(1);
  });

  it('M3 get', async () => {
    const { monitors, calls } = setup();
    await monitors.get('mon_1');
    expect(calls).toEqual([{ method: 'GET', url: `${BASE}/monitors/mon_1`, body: undefined }]);
  });

  it('M4 update', async () => {
    const { monitors, calls } = setup(sample('update_pause'));
    const res = await monitors.update('mon_1', { status: 'paused' });
    expect(calls).toEqual([{ method: 'PATCH', url: `${BASE}/monitors/mon_1`, body: { status: 'paused' } }]);
    expect(res.data?.status).toBe('paused');
  });

  it('M4b update response without a secret', async () => {
    const { monitors } = setup(sample('update_change_url'));
    const res = await monitors.update('mon_1', { webhook: { url: 'https://example.com/octen-sdk-live-2' } });
    expect(res.data?.webhook?.url).toBe('https://example.com/octen-sdk-live-2');
    expect(res.data?.webhook?.secret).toBeUndefined();
  });

  it('M5 delete', async () => {
    const { monitors, calls } = setup(sample('delete'));
    const res = await monitors.delete('mon_1');
    expect(calls).toEqual([{ method: 'DELETE', url: `${BASE}/monitors/mon_1`, body: undefined }]);
    expect(res.data?.status).toBe('deleted');
  });

  it('M6 trigger', async () => {
    const { monitors, calls } = setup(sample('trigger'));
    const res = await monitors.trigger('mon_1');
    // The spec defines no request body for trigger.
    expect(calls).toEqual([{ method: 'POST', url: `${BASE}/monitors/mon_1/trigger`, body: undefined }]);
    expect(res.data?.run_id).toBe('run_01M8NP8BM7A6CBZ82S4X3T56HJ');
  });

  it('M7 listRuns', async () => {
    const { monitors, calls } = setup(sample('list_runs'));
    await monitors.listRuns('mon_1', {
      status: 'completed',
      order_by: 'time_asc',
      only_changed: true,
      only_notified: false,
      limit: 10,
      cursor: 'c',
    });
    expect(calls[0]?.url).toBe(
      `${BASE}/monitors/mon_1/runs?status=completed&order_by=time_asc&only_changed=true&only_notified=false&limit=10&cursor=c`,
    );
  });

  // Removed in 0.6.0: the API reference replaced it with only_changed and only_notified
  it('M7 listRuns rejects only_changes', async () => {
    const { monitors, fetchImpl } = setup();
    const err = await monitors.listRuns('mon_1', { only_changes: true } as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OctenValidationError);
    expect((err as OctenValidationError).field).toBe('only_changes');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('M8 getRun', async () => {
    const { monitors, calls } = setup(sample('get_run'));
    const res = await monitors.getRun('mon_1', 'run_9');
    expect(calls[0]?.url).toBe(`${BASE}/monitors/mon_1/runs/run_9`);
    expect(res.data?.status).toBe('completed');
  });

  it('M9 listEvents', async () => {
    const { monitors, calls } = setup(sample('list_events'));
    const res = await monitors.listEvents('mon_1', { run_id: 'run_9', limit: 20 });
    expect(calls[0]?.url).toBe(`${BASE}/monitors/mon_1/events?run_id=run_9&limit=20`);
    expect(res.data?.events?.[0]?.event_id).toBeTruthy();
  });

  it('M10 unknown response fields are kept', async () => {
    const body = sample('get') as { data: Record<string, unknown> };
    body.data.future_field = 1;
    const { monitors } = setup(body);
    expect((await monitors.get('mon_1')).data?.future_field).toBe(1);
  });

  it('the client exposes monitors', () => {
    expect(new Octen({ apiKey: 'k' }).monitors).toBeInstanceOf(MonitorsResource);
  });
});

describe('T: PATCH tri-state', () => {
  it.each([
    ['T1', { name: 'x' }, { name: 'x' }],
    ['T2', { condition: null }, { condition: null }],
    ['T3', { webhook: null }, { webhook: null }],
    ['T4', { email: null }, { email: null }],
    ['T5', { metadata: null }, { metadata: null }],
    ['T6', { topic: { include_domains: null } }, { topic: { include_domains: null } }],
    ['T7', { webhook: { rotate_secret: true } }, { webhook: { rotate_secret: true } }],
    ['name null regenerates', { name: null }, { name: null }],
    ['name empty regenerates', { name: '' }, { name: '' }],
    ['type is sent as given', { type: 'topic' }, { type: 'topic' }],
    ['undefined is left out', { name: 'x', condition: undefined }, { name: 'x' }],
  ] as const)('%s', async (_id, params, body) => {
    const { monitors, calls } = setup();
    await monitors.update('m', params);
    expect(calls[0]?.body).toEqual(body);
  });
});

describe('V: local validation', () => {
  const topic = { query: 'q' };
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ['V1-missing', { topic }, 'type'],
    ['V1-enum', { type: 'feed', topic }, 'type'],
    ['V2', { type: 'topic' }, 'topic'],
    ['V3', { type: 'page' }, 'page'],
    ['V4-blank', { type: 'topic', topic: { query: '  ' } }, 'topic.query'],
    ['V4-long', { type: 'topic', topic: { query: 'x'.repeat(501) } }, 'topic.query'],
    ['V5-empty', { type: 'page', page: { urls: [] } }, 'page.urls'],
    ['V5-11', { type: 'page', page: { urls: Array.from({ length: 11 }, (_, i) => `https://a.com/${i}`) } }, 'page.urls'],
    ['V6-scheme', { type: 'page', page: { urls: ['ftp://a.com'] } }, 'page.urls[0]'],
    ['V6-bytes', { type: 'page', page: { urls: [`https://a.com/${'é'.repeat(1100)}`] } }, 'page.urls[0]'],
    ['V6-host', { type: 'page', page: { urls: ['https://'] } }, 'page.urls[0]'],
    // new URL() repairs an empty authority to example.com, but the raw string is what is sent.
    ['V6-empty-authority', { type: 'page', page: { urls: ['https:///example.com/x'] } }, 'page.urls[0]'],
    ['V12-empty-authority', { type: 'topic', topic, webhook: { url: 'https:///a.com/h' } }, 'webhook.url'],
    ['V6-backslash-authority', { type: 'page', page: { urls: ['https://\\example.com/x'] } }, 'page.urls[0]'],
    ['V6-port', { type: 'page', page: { urls: ['https://example.com:bad/x'] } }, 'page.urls[0]'],
    ['V6-control', { type: 'page', page: { urls: ['https://exa\tmple.com/x'] } }, 'page.urls[0]'],
    ['V7-items', { type: 'topic', topic: { query: 'q', output_schema: Array(21).fill({ field_name: 'f', field_type: 'string' }) } }, 'topic.output_schema'],
    ['V7-name', { type: 'page', page: { urls: ['https://a.com'], output_schema: [{ field_name: 'f'.repeat(65), field_type: 'string' }] } }, 'page.output_schema[0].field_name'],
    ['V7-type', { type: 'page', page: { urls: ['https://a.com'], output_schema: [{ field_name: 'f', field_type: 'date' }] } }, 'page.output_schema[0].field_type'],
    ['V8', { type: 'topic', topic, name: 'n'.repeat(257) }, 'name'],
    ['V8-null-on-create', { type: 'topic', topic, name: null }, 'name'],
    ['V9', { type: 'topic', topic, condition: 'c'.repeat(1001) }, 'condition'],
    ['V10-pairs', { type: 'topic', topic, metadata: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, 'v'])) }, 'metadata'],
    ['V10-key', { type: 'topic', topic, metadata: { ['k'.repeat(17)]: 'v' } }, 'metadata'],
    ['V10-value', { type: 'topic', topic, metadata: { k: 'v'.repeat(513) } }, 'metadata'],
    ['V11-empty', { type: 'topic', topic, email: { to: [] } }, 'email.to'],
    ['V11-6', { type: 'topic', topic, email: { to: Array(6).fill('a@b.co') } }, 'email.to'],
    ['V12', { type: 'topic', topic, webhook: { url: 'http://a.com/h' } }, 'webhook.url'],
    ['V13', { type: 'topic', topic, schedule: { interval: '1h', cron: '0 * * * *' } }, 'schedule'],
  ];

  it.each(cases)('%s', async (_id, params, field) => {
    const { monitors, fetchImpl } = setup();
    const err = await monitors.create(params as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OctenValidationError);
    expect((err as OctenValidationError).field).toBe(field);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ['V14-0', (m: MonitorsResource) => m.list({ limit: 0 }), 'limit'],
    ['V14-101', (m: MonitorsResource) => m.list({ limit: 101 }), 'limit'],
    ['V14-float', (m: MonitorsResource) => m.list({ limit: 1.5 }), 'limit'],
    ['V14-runs', (m: MonitorsResource) => m.listRuns('mon_1', { limit: 101 }), 'limit'],
    ['V14-events', (m: MonitorsResource) => m.listEvents('mon_1', { limit: 21 }), 'limit'],
    ['V15-both', (m: MonitorsResource) => m.list({ page_no: 2, cursor: 'c' }), 'page_no'],
    ['V15-0', (m: MonitorsResource) => m.list({ page_no: 0 }), 'page_no'],
    ['V15-10001', (m: MonitorsResource) => m.list({ page_no: 10001 }), 'page_no'],
    ['V16', (m: MonitorsResource) => m.update('mon_1', { webhook: { url: 'http://a.com/h' } }), 'webhook.url'],
    ['non-null status', (m: MonitorsResource) => m.update('mon_1', { status: null } as never), 'status'],
    ['update name too long', (m: MonitorsResource) => m.update('mon_1', { name: 'n'.repeat(257) }), 'name'],
    ['non-null topic', (m: MonitorsResource) => m.update('mon_1', { topic: null } as never), 'topic'],
    ['non-null page', (m: MonitorsResource) => m.update('mon_1', { page: null } as never), 'page'],
    ['non-null schedule', (m: MonitorsResource) => m.update('mon_1', { schedule: null } as never), 'schedule'],
    ['topic.query null', (m: MonitorsResource) => m.update('mon_1', { topic: { query: null } } as never), 'topic.query'],
    ['page.urls null', (m: MonitorsResource) => m.update('mon_1', { page: { urls: null } } as never), 'page.urls'],
    ['schedule without a mode', (m: MonitorsResource) => m.update('mon_1', { schedule: { timezone: 'UTC' } }), 'schedule'],
    ['schedule with a blank mode', (m: MonitorsResource) => m.update('mon_1', { schedule: { interval: ' ' } }), 'schedule'],
  ] as const)('%s', async (_id, call, field) => {
    const { monitors, fetchImpl } = setup();
    const err = await call(monitors).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OctenValidationError);
    expect((err as OctenValidationError).field).toBe(field);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('P: path parameters', () => {
  it.each([
    ['P1-empty', (m: MonitorsResource) => m.get(''), 'monitorId'],
    ['P1-blank', (m: MonitorsResource) => m.delete('  '), 'monitorId'],
    ['P1-run', (m: MonitorsResource) => m.getRun('mon_1', ''), 'runId'],
    ['dot', (m: MonitorsResource) => m.get('.'), 'monitorId'],
    ['dotdot', (m: MonitorsResource) => m.getRun('mon_1', '..'), 'runId'],
    // A lone surrogate (e.g. an emoji cut in half) makes encodeURIComponent throw URIError.
    ['lone surrogate', (m: MonitorsResource) => m.get('mon_\uD83D'), 'monitorId'],
    ['lone surrogate run', (m: MonitorsResource) => m.getRun('mon_1', '\uDE00run'), 'runId'],
  ] as const)('%s', async (_id, call, field) => {
    const { monitors, fetchImpl } = setup();
    const err = await call(monitors).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OctenValidationError);
    expect((err as OctenValidationError).field).toBe(field);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('P2 ids are escaped in the path', async () => {
    const { monitors, calls } = setup();
    await monitors.get('a/../b?x#y z');
    expect(calls[0]?.url).toBe(`${BASE}/monitors/a%2F..%2Fb%3Fx%23y%20z`);
  });
});

describe('E and writes', () => {
  it('E1 the error carries the numeric code', async () => {
    const body = sample('trigger_409');
    const fetchImpl = (async () =>
      new Response(JSON.stringify(body), { status: 409, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
    const core = new HttpCore({ apiKey: 'k', baseURL: BASE, timeoutMs: 1000, maxRetries: 3, defaultHeaders: {}, fetch: fetchImpl });
    const err = await new MonitorsResource(core).trigger('mon_1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OctenAPIError);
    expect((err as OctenAPIError).code).toBe(409101);
    expect((err as OctenAPIError).requestId).toBe('20261130073827906BRWE5WBQCB');
  });

  it.each([
    ['create', (m: MonitorsResource) => m.create({ type: 'topic', topic: { query: 'q' } })],
    ['update', (m: MonitorsResource) => m.update('mon_1', { status: 'paused' })],
    ['delete', (m: MonitorsResource) => m.delete('mon_1')],
    ['trigger', (m: MonitorsResource) => m.trigger('mon_1')],
  ] as const)('%s is not retried after a 500', async (_id, call) => {
    let n = 0;
    const fetchImpl = (async () => {
      n += 1;
      return new Response(JSON.stringify({ code: 500, msg: 'boom', request_id: 'r' }), { status: 500 });
    }) as unknown as typeof fetch;
    const core = new HttpCore({ apiKey: 'k', baseURL: BASE, timeoutMs: 1000, maxRetries: 3, defaultHeaders: {}, fetch: fetchImpl, sleep: async () => {} });
    await expect(call(new MonitorsResource(core))).rejects.toBeInstanceOf(OctenAPIError);
    expect(n).toBe(1);
  });
});

// Type level only; never executed. If an @ts-expect-error stops erroring, typecheck fails.
export function typeLevelChecks(m: MonitorsResource) {
  // @ts-expect-error a topic monitor needs topic
  void m.create({ type: 'topic' });
  // @ts-expect-error a page monitor needs page
  void m.create({ type: 'page', topic: { query: 'q' } });
  void m.create({ type: 'topic', topic: { query: 'q' }, schedule: { interval: '1d' } });
  void m.create({ type: 'page', page: { urls: ['https://example.com/'] } });
  void m.update('mon_1', { type: 'page', name: null });
  // @ts-expect-error renamed to only_changed / only_notified
  void m.listRuns('mon_1', { only_changes: true });
}

// A create or update response that is not a usable success still holds the new signing secret;
// the error must not carry it into logs.
describe('secrets in API errors', () => {
  const secret = (sample('update_add_webhook') as { data: { webhook: { secret: string } } }).data.webhook.secret;
  const tail = secret.slice('octen_whsec_'.length, 'octen_whsec_'.length + 16);

  it.each([
    ['non-zero code', 200, JSON.stringify({ code: 5001, msg: `failed for ${secret}`, data: { webhook: { secret } } })],
    ['truncated JSON', 200, `{"code":0,"data":{"webhook":{"secret":"${secret}"`],
    ['5xx text', 502, `upstream said ${secret}`],
  ])('%s', async (_id, status, text) => {
    const fetchImpl = (async () => new Response(text, { status, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
    const core = new HttpCore({ apiKey: 'k', baseURL: BASE, timeoutMs: 1000, maxRetries: 0, defaultHeaders: {}, fetch: fetchImpl });
    const err = await new MonitorsResource(core).update('mon_1', { status: 'paused' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OctenAPIError);
    const { inspect } = await import('node:util');
    for (const printed of [String(err), inspect(err, { depth: 10 }), JSON.stringify((err as OctenAPIError).body), (err as Error).message]) {
      expect(printed).not.toContain(tail);
    }
    expect(JSON.stringify((err as OctenAPIError).body) + (err as Error).message).toContain('octen_whsec_');
  });
});

// Masking must not turn a deeply nested error body into a RangeError that hides the API error.
it('a deeply nested error body still gives an OctenAPIError', async () => {
  const text = '['.repeat(20000) + ']'.repeat(20000);
  const fetchImpl = (async () => new Response(text, { status: 400, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
  const core = new HttpCore({ apiKey: 'k', baseURL: BASE, timeoutMs: 1000, maxRetries: 0, defaultHeaders: {}, fetch: fetchImpl });
  const err = await new MonitorsResource(core).get('mon_1').catch((e: unknown) => e);
  expect(err).toBeInstanceOf(OctenAPIError);
  expect((err as OctenAPIError).status).toBe(400);
});

describe('OctenAPIError body masking edge cases', () => {
  const init = (body: unknown) => ({ message: 'm', status: 400, code: null, requestId: null, body });

  it('a self-referential body does not loop', () => {
    const body: Record<string, unknown> = { a: 'octen_whsec_ABC' };
    body.self = body;
    const err = new OctenAPIError(init(body));
    expect((err.body as Record<string, unknown>).a).toBe('octen_whsec_***');
  });

  it('a secret used as a key is masked too', () => {
    const err = new OctenAPIError(init({ data: { octen_whsec_ABC: 1 } }));
    expect(JSON.stringify(err.body)).toBe('{"data":{"octen_whsec_***":1}}');
  });

  it('a literal __proto__ key stays an own property', () => {
    const body = JSON.parse('{"__proto__":{"x":"octen_whsec_ABC"},"y":1}') as unknown;
    const err = new OctenAPIError(init(body));
    expect(Object.prototype.hasOwnProperty.call(err.body, '__proto__')).toBe(true);
    expect(JSON.stringify(err.body)).toBe('{"__proto__":{"x":"octen_whsec_***"},"y":1}');
  });
});
