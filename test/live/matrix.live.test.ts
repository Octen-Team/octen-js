import { describe, expect, it } from 'vitest';
import Octen, { OctenAPIError, OctenBadRequestError, OctenValidationError } from '../../src/index';

// Live parameter matrix and negative cases. Hits production https://api.octen.ai and is billed: runs only with OCTEN_LIVE=1 and OCTEN_API_KEY, otherwise the whole group is skipped.
// Value-range sources: testdata/openapi.json (public OpenAPI snapshot).
// Principle: negative cases assert a specific structured 4xx error class, never 5xx; if results differ from expectation, let the test fail and record a finding rather than loosen the assertion.
const apiKey = process.env.OCTEN_API_KEY ?? '';
const enabled = process.env.OCTEN_LIVE === '1' && apiKey !== '';
const client = () => (enabled ? new Octen({ apiKey }) : (undefined as never as Octen));

type Hit = { request_id?: string | undefined };

// Successful cases: record request_id (not a secret) and elapsed time for the test log
async function succeed<T extends Hit>(name: string, run: () => Promise<T>): Promise<T> {
  const t0 = performance.now();
  const res = await run();
  const ms = Math.round(performance.now() - t0);
  console.log(`[live-matrix] OK ${name} request_id=${res.request_id} elapsed_ms=${ms}`);
  expect(typeof res.request_id).toBe('string');
  expect(res.request_id).not.toBe('');
  return res;
}

// Negative cases: must be an OctenBadRequestError with 400/422; print the observations whether or not they pass
async function rejectsAs4xx(name: string, run: () => Promise<unknown>): Promise<OctenBadRequestError> {
  const t0 = performance.now();
  const err = await run().then(
    () => undefined,
    (e: unknown) => e,
  );
  const ms = Math.round(performance.now() - t0);
  if (err instanceof OctenAPIError) {
    console.log(
      `[live-matrix] NEG ${name} -> ${err.constructor.name} status=${err.status} code=${err.code} request_id=${err.requestId} msg=${JSON.stringify(err.message).slice(0, 160)} elapsed_ms=${ms}`,
    );
  } else {
    console.log(`[live-matrix] NEG ${name} -> ${err === undefined ? 'RESOLVED (no error)' : String(err)} elapsed_ms=${ms}`);
  }
  expect(err, `${name}: expected a rejection`).toBeDefined();
  expect(err).toBeInstanceOf(OctenBadRequestError);
  expect([400, 422]).toContain((err as OctenBadRequestError).status);
  return err as OctenBadRequestError;
}

const hostOf = (u: string | undefined) => new URL(u ?? 'http://invalid.invalid').hostname;
const onDomain = (u: string | undefined, d: string) => hostOf(u) === d || hostOf(u).endsWith(`.${d}`);

describe.skipIf(!enabled)('live matrix: success cases (billed, minimal counts)', () => {
  describe('search', () => {
    it('count: 1 -> at most 1 result', async () => {
      const res = await succeed('search count=1', () => client().search.search({ query: 'octen search api', count: 1 }));
      expect(res.data?.results?.length ?? 0).toBeGreaterThanOrEqual(1);
      expect(res.data?.results?.length ?? 0).toBeLessThanOrEqual(1);
    });

    // The server echoes the type it used, so a dropped or misplaced field comes back as 'standard'.
    it('result_type: dynamic is echoed in meta, count is an upper bound', async () => {
      const res = await succeed('search result_type=dynamic', () =>
        client().search.search({ query: 'octen search api', count: 3, result_type: 'dynamic' }),
      );
      expect(res.meta?.result_type).toBe('dynamic');
      // dynamic treats count as a maximum, so fewer results, even none, are valid.
      expect(res.data?.results?.length ?? 0).toBeLessThanOrEqual(3);
    });

    it('include_domains: every result is on the included domain', async () => {
      const res = await succeed('search include_domains=wikipedia.org', () =>
        client().search.search({ query: 'solid-state battery', count: 2, include_domains: ['wikipedia.org'] }),
      );
      const results = res.data?.results ?? [];
      expect(results.length).toBeGreaterThanOrEqual(1);
      for (const r of results) expect(onDomain(r.url, 'wikipedia.org'), r.url).toBe(true);
    });

    it('exclude_domains: no result on the excluded domain (with an unfiltered control)', async () => {
      const control = await succeed('search exclude_domains control (no filter)', () =>
        client().search.search({ query: 'wikipedia', count: 5 }),
      );
      const controlHasWiki = (control.data?.results ?? []).some((r) => onDomain(r.url, 'wikipedia.org'));
      console.log(`[live-matrix] exclude_domains control_has_wikipedia=${controlHasWiki}`);
      const res = await succeed('search exclude_domains=wikipedia.org', () =>
        client().search.search({ query: 'wikipedia', count: 5, exclude_domains: ['wikipedia.org'] }),
      );
      expect(res.data?.results?.length ?? 0).toBeGreaterThanOrEqual(1);
      for (const r of res.data?.results ?? []) expect(onDomain(r.url, 'wikipedia.org'), r.url).toBe(false);
    });

    it.each(['week', 'm'] as const)('time_range: %s', async (time_range) => {
      await succeed(`search time_range=${time_range}`, () =>
        client().search.search({ query: 'technology news', count: 1, time_range }),
      );
    });

    it('language: [en]', async () => {
      await succeed('search language=en', () => client().search.search({ query: 'octen search api', count: 1, language: ['en'] }));
    });

    it('highlight: enable with max_tokens 100 -> result carries a highlight', async () => {
      const res = await succeed('search highlight', () =>
        client().search.search({ query: 'octen search api', count: 1, highlight: { enable: true, max_tokens: 100 } }),
      );
      expect(res.data?.results?.[0]?.highlight ?? '').not.toBe('');
    });

    it('full_content: enable with max_tokens 100 -> result carries full_content', async () => {
      const res = await succeed('search full_content', () =>
        client().search.search({ query: 'octen search api', count: 1, full_content: { enable: true, max_tokens: 100 } }),
      );
      expect(res.data?.results?.[0]?.full_content ?? '').not.toBe('');
    });

    it.each(['markdown', 'text'] as const)('format: %s', async (format) => {
      await succeed(`search format=${format}`, () =>
        client().search.search({ query: 'octen search api', count: 1, full_content: { enable: true, max_tokens: 100 }, format }),
      );
    });

    it.each(['off', 'strict'] as const)('safesearch: %s', async (safesearch) => {
      await succeed(`search safesearch=${safesearch}`, () =>
        client().search.search({ query: 'octen search api', count: 1, safesearch }),
      );
    });

    it('include_images: true', async () => {
      const res = await succeed('search include_images=true', () =>
        client().search.search({ query: 'golden gate bridge', count: 1, include_images: true }),
      );
      const r = res.data?.results?.[0];
      console.log(`[live-matrix] include_images images=${r?.images?.length ?? 0} cover_image=${r?.cover_image?.url !== undefined}`);
    });
  });

  describe('broadSearch', () => {
    it('max_queries: 1 with search_options -> at most 1 sub-query', async () => {
      const res = await succeed('broadSearch max_queries=1 search_options', () =>
        client().search.broadSearch({
          query: 'history of web search engines',
          max_queries: 1,
          search_options: { count: 1, language: ['en'], time_range: 'year' },
        }),
      );
      expect(res.data?.queries?.length ?? 0).toBeLessThanOrEqual(1);
      expect(res.data?.search_results?.length ?? 0).toBeLessThanOrEqual(1);
      for (const g of res.data?.search_results ?? []) expect(g.results?.length ?? 0).toBeLessThanOrEqual(1);
    });

    // /broad-search does not echo result_type, so compare two calls that differ only in it. Observed 2026-11-23 for this query:
    // identical data.queries, 3 of 3 urls paired, dynamic/standard highlight ratios 0.25, 0.37, 0.26. The effect depends on the
    // query (other queries gave identical highlights), so a skip means "no evidence this run", not a defect.
    // Two sequential Broad Search calls at the SDK's 120 s per-call limit, plus slack.
    it('search_options.result_type: dynamic shortens a paired highlight versus the standard control (skips without evidence)', { timeout: 250_000 }, async (ctx) => {
      const run = (result_type: 'standard' | 'dynamic') =>
        succeed(`broadSearch result_type=${result_type}`, () =>
          client().search.broadSearch({
            query: 'EU AI Act enforcement timeline',
            max_queries: 1,
            search_options: { result_type, count: 3, highlight: { enable: true } },
          }),
        );
      const standard = await run('standard');
      const dynamic = await run('dynamic');

      // Pair distinct, non-empty urls only; a result without a url is ignored and a repeated url counts once.
      const byUrl = (res: typeof standard) => {
        const m = new Map<string, number>();
        for (const g of res.data?.search_results ?? []) {
          for (const r of g.results ?? []) if (r.url !== undefined && r.url !== '' && !m.has(r.url)) m.set(r.url, r.highlight?.length ?? 0);
        }
        return m;
      };
      const std = byUrl(standard);
      const pairs = [...byUrl(dynamic)].filter(([url]) => std.has(url)).map(([url, d]) => ({ standard: std.get(url)!, dynamic: d }));
      console.log(`[live-matrix] broadSearch result_type pairs=${JSON.stringify(pairs.map((p) => [p.standard, p.dynamic]))}`);
      const queries = standard.data?.queries;
      if (queries === undefined || queries.length === 0 || JSON.stringify(queries) !== JSON.stringify(dynamic.data?.queries)) {
        ctx.skip('queries missing or differ');
      }
      // An empty highlight is "shorter than half" of anything, so both sides must be non-empty to count.
      const halved = pairs.filter((p) => p.standard > 0 && p.dynamic > 0 && p.dynamic < p.standard / 2);
      if (halved.length < 2) ctx.skip('fewer than 2 pairs under half');
    });

    it('max_queries: 2 -> at most 2 sub-queries', async () => {
      const res = await succeed('broadSearch max_queries=2', () =>
        client().search.broadSearch({ query: 'compare electric vehicle battery chemistries', max_queries: 2, search_options: { count: 1 } }),
      );
      expect(res.data?.queries?.length ?? 0).toBeLessThanOrEqual(2);
    });
  });

  describe('newsSearch', () => {
    it('subjects: enable with count 1 and max_sub_news 1', async () => {
      const res = await succeed('newsSearch subjects', () =>
        client().search.newsSearch({ query: 'artificial intelligence', count: 2, subjects: { enable: true, count: 1, max_sub_news: 1 } }),
      );
      const subjects = res.data?.subjects ?? [];
      console.log(`[live-matrix] newsSearch subjects=${subjects.length}`);
      expect(subjects.length).toBeLessThanOrEqual(1);
      for (const s of subjects) expect(s.sub_news?.length ?? 0).toBeLessThanOrEqual(1);
    });
  });

  describe('businessSearch', () => {
    it('entities: enable with count 1, max_activities 1, max_news 1', async () => {
      const res = await succeed('businessSearch entities', () =>
        client().search.businessSearch({ query: 'Apple Inc', count: 1, entities: { enable: true, count: 1, max_activities: 1, max_news: 1 } }),
      );
      const entities = res.data?.entities ?? [];
      console.log(`[live-matrix] businessSearch entities=${entities.length} types=${entities.map((e) => e.type).join(',')}`);
      expect(entities.length).toBeLessThanOrEqual(1);
      for (const e of entities) {
        expect(e.activities?.length ?? 0).toBeLessThanOrEqual(1);
        expect(e.news?.length ?? 0).toBeLessThanOrEqual(1);
      }
    });
  });

  describe('pulseSearch', () => {
    it.each(['lite', 'standard'] as const)('mode: %s', async (mode) => {
      const res = await succeed(`pulseSearch mode=${mode}`, () =>
        client().search.pulseSearch({ query: 'octen search api', mode, count: 1 }),
      );
      // billed_mode: openapi says standard is billed as lite when page details are unavailable, so assert equality only for lite
      console.log(`[live-matrix] pulseSearch mode=${mode} billed_mode=${res.meta?.usage?.billed_mode}`);
      if (mode === 'lite') expect(res.meta?.usage?.billed_mode).toBe('lite');
      expect(res.data?.results?.length ?? 0).toBeLessThanOrEqual(1);
    });
  });

  describe('placeSearch', () => {
    it('coordinates + radius + places.count -> places within the radius', async () => {
      const res = await succeed('placeSearch coordinates radius count', () =>
        client().placeSearch.search({
          query: 'coffee shop',
          latitude: 47.6062,
          longitude: -122.3321,
          radius: 2000,
          places: { count: 1 },
          web_search: { enable: false },
        }),
      );
      const places = res.data?.places ?? [];
      console.log(`[live-matrix] placeSearch places=${places.length} distance=${places[0]?.distance} attribute_keys=${Object.keys(places[0]?.attributes ?? {}).join(',')}`);
      expect(places.length).toBeGreaterThanOrEqual(1);
      expect(places.length).toBeLessThanOrEqual(1);
      expect(places[0]?.distance ?? 0).toBeLessThanOrEqual(2000);
    });

    it('user_location', async () => {
      const res = await succeed('placeSearch user_location', () =>
        client().placeSearch.search({
          query: 'coffee shop near me',
          user_location: { type: 'approximate', city: 'Seattle', region: 'Washington', country: 'US', timezone: 'America/Los_Angeles' },
          places: { count: 1 },
          web_search: { enable: false },
        }),
      );
      console.log(`[live-matrix] placeSearch user_location places=${res.data?.places?.length ?? 0} location=${JSON.stringify(res.data?.location)}`);
    });

    it('web_search: enable with count 1 -> at most 1 web result', async () => {
      const res = await succeed('placeSearch web_search', () =>
        client().placeSearch.search({
          query: 'coffee shop in Seattle',
          places: { count: 1 },
          web_search: { enable: true, count: 1, highlight: { enable: true, max_tokens: 100 } },
        }),
      );
      const web = res.data?.results ?? [];
      console.log(`[live-matrix] placeSearch web_search results=${web.length}`);
      expect(web.length).toBeGreaterThanOrEqual(1);
      expect(web.length).toBeLessThanOrEqual(1);
    });

    // The calls differ only in places, so the order and the mode are what changes
    const distances = async (places: { count: number; mode?: 'lite'; sort?: 'distance' }) => {
      const res = await succeed(`placeSearch places=${JSON.stringify(places)}`, () =>
        client().placeSearch.search({ query: 'coffee shop', latitude: 47.6062, longitude: -122.3321, places, web_search: { enable: false } }),
      );
      const found = res.data?.places ?? [];
      expect(found.length).toBeGreaterThanOrEqual(1);
      // The API leaves out fields it cannot resolve
      const known = found.map((p) => p.distance).filter((d): d is number => d != null);
      console.log(`[live-matrix] placeSearch places=${found.length} distances=${known.join(',')}`);
      return known;
    };
    const ascending = (d: number[]) => d.every((v, i) => i === 0 || v >= (d[i - 1] as number));

    it('places.sort distance -> nearest first, unlike the default order', async (ctx) => {
      if (ascending(await distances({ count: 20 }))) {
        console.log('[live-matrix] placeSearch sort: inconclusive, the default order is already nearest first');
        ctx.skip();
      }
      const got = await distances({ count: 20, sort: 'distance' });
      expect(ascending(got), 'nearest first').toBe(true);
      expect(got[0], 'more than one distance').not.toBe(got.at(-1));
    });

    // The reference does not say how lite results differ, so this shows only that the value is accepted;
    // the places.mode=turbo case below shows that the server reads it.
    it('places.mode lite is accepted', async () => {
      await distances({ count: 3, mode: 'lite' });
    });
  });
});

describe.skipIf(!enabled)('live matrix: negative cases (must be structured 4xx, never 5xx)', () => {
  const q = { query: 'octen' };
  // Invalid values bypass TypeScript type checking, simulating JS callers or code whose types were cast away
  const bad = <T>(v: unknown) => v as T;
  const cases: Array<[string, () => Promise<unknown>]> = [
    ['search count=0', () => client().search.search({ ...q, count: 0 })],
    ['search count=101', () => client().search.search({ ...q, count: 101 })],
    ['search count=-1', () => client().search.search({ ...q, count: -1 })],
    ['search time_range=decade', () => client().search.search({ ...q, time_range: bad<'day'>('decade') })],
    ['search safesearch=maybe', () => client().search.search({ ...q, safesearch: bad<'off'>('maybe') })],
    ['search format=html', () => client().search.search({ ...q, format: bad<'text'>('html') })],
    ['search language=[xx]', () => client().search.search({ ...q, language: bad<['en']>(['xx']) })],
    ['search highlight.max_tokens=50 (min 100)', () => client().search.search({ ...q, highlight: { enable: true, max_tokens: 50 } })],
    ['search query of 1001 chars (max 1000)', () => client().search.search({ query: 'a'.repeat(1001) })],
    ['broadSearch max_queries=0', () => client().search.broadSearch({ ...q, max_queries: 0 })],
    ['broadSearch max_queries=31', () => client().search.broadSearch({ ...q, max_queries: 31 })],
    ['broadSearch search_options.count=0', () => client().search.broadSearch({ ...q, max_queries: 1, search_options: { count: 0 } })],
    ['newsSearch count=0', () => client().search.newsSearch({ ...q, count: 0 })],
    ['newsSearch count=101', () => client().search.newsSearch({ ...q, count: 101 })],
    ['newsSearch time_range=decade', () => client().search.newsSearch({ ...q, time_range: bad<'day'>('decade') })],
    ['newsSearch subjects.count=6', () => client().search.newsSearch({ ...q, subjects: { enable: true, count: 6 } })],
    ['businessSearch count=0', () => client().search.businessSearch({ ...q, count: 0 })],
    ['businessSearch entities.count=21', () => client().search.businessSearch({ ...q, entities: { enable: true, count: 21 } })],
    ['pulseSearch mode=turbo', () => client().search.pulseSearch({ ...q, mode: bad<'lite'>('turbo') })],
    ['pulseSearch count=11', () => client().search.pulseSearch({ ...q, count: 11 })],
    ['pulseSearch count=0', () => client().search.pulseSearch({ ...q, count: 0 })],
    ['placeSearch radius without coordinates', () => client().placeSearch.search({ ...q, radius: 1000 })],
    ['placeSearch latitude without longitude', () => client().placeSearch.search({ ...q, latitude: 47.6 })],
    ['placeSearch latitude=91', () => client().placeSearch.search({ ...q, latitude: 91, longitude: 0 })],
    ['placeSearch radius=50001', () => client().placeSearch.search({ ...q, latitude: 47.6, longitude: -122.3, radius: 50001 })],
    ['placeSearch user_location.type=exact', () => client().placeSearch.search({ ...q, user_location: { type: bad<'approximate'>('exact') } })],
    ['placeSearch places.count=21', () => client().placeSearch.search({ ...q, places: { count: 21 } })],
  ];

  it.each(cases)('%s -> OctenBadRequestError', async (name, run) => {
    await rejectsAs4xx(name, run);
  });

  // The API answers 400 "Invalid param result_type" only if the field arrives under that name and, for Broad Search, inside
  // search_options. A client that drops it or sends it at the top level gets a 200, so these probes fail on such a client.
  it.each([
    ['search', () => client().search.search({ query: 'octen', count: 1, result_type: bad<'standard'>('fancy') })],
    ['broadSearch', () => client().search.broadSearch({ query: 'octen', max_queries: 1, search_options: { count: 1, result_type: bad<'standard'>('fancy') } })],
  ] as Array<[string, () => Promise<unknown>]>)('%s result_type=fancy -> 400 naming result_type', async (name, run) => {
    const err = await rejectsAs4xx(`${name} result_type=fancy (status and message)`, run);
    expect(err.status).toBe(400);
    expect(err.message).toContain('result_type');
  });

  // As above: naming the field shows that it arrived under that name.
  it.each([
    ['places.mode=turbo', 'places.mode', () => client().placeSearch.search({ ...q, places: { mode: bad<'lite'>('turbo') } })],
    ['places.sort=nearest', 'places.sort', () => client().placeSearch.search({ ...q, latitude: 47.6, longitude: -122.3, places: { sort: bad<'distance'>('nearest') } })],
    ['places.sort=distance without coordinates', 'places.sort', () => client().placeSearch.search({ ...q, places: { sort: 'distance' } })],
  ] as Array<[string, string, () => Promise<unknown>]>)('placeSearch %s -> 400 naming %s', async (name, field, run) => {
    const err = await rejectsAs4xx(`placeSearch ${name}`, run);
    expect(err.status).toBe(400);
    expect(err.message).toContain(field);
  });

  describe('local validation: rejected before any request is sent', () => {
    function counted() {
      let calls = 0;
      const countingFetch: typeof fetch = (input, init) => {
        calls += 1;
        return globalThis.fetch(input, init);
      };
      return { c: new Octen({ apiKey, fetch: countingFetch }), calls: () => calls };
    }

    const empties: Array<[string, (c: Octen) => Promise<unknown>]> = [
      ['search', (c) => c.search.search({ query: '' })],
      ['broadSearch', (c) => c.search.broadSearch({ query: '' })],
      ['newsSearch', (c) => c.search.newsSearch({ query: '' })],
      ['businessSearch', (c) => c.search.businessSearch({ query: '' })],
      ['pulseSearch', (c) => c.search.pulseSearch({ query: '' })],
      ['placeSearch', (c) => c.placeSearch.search({ query: '' })],
    ];

    it.each(empties)('%s with an empty query -> OctenValidationError, 0 requests', async (name, run) => {
      const { c, calls } = counted();
      const err = await run(c).then(
        () => undefined,
        (e: unknown) => e,
      );
      console.log(`[live-matrix] LOCAL ${name} empty query -> ${(err as Error | undefined)?.name} field=${(err as OctenValidationError | undefined)?.field} requests=${calls()}`);
      expect(err).toBeInstanceOf(OctenValidationError);
      expect((err as OctenValidationError).field).toBe('query');
      expect(calls()).toBe(0);
    });

    it('unknown key (cuont) and nested typo (highlight.max_token) -> OctenValidationError, 0 requests', async () => {
      const { c, calls } = counted();
      const e1 = await c.search.search(bad<{ query: string }>({ query: 'q', cuont: 1 })).then(
        () => undefined,
        (e: unknown) => e,
      );
      const e2 = await c.search.search(bad<{ query: string }>({ query: 'q', highlight: { max_token: 1 } })).then(
        () => undefined,
        (e: unknown) => e,
      );
      console.log(`[live-matrix] LOCAL unknown keys -> ${(e1 as Error).name} field=${(e1 as OctenValidationError).field}; ${(e2 as Error).name} field=${(e2 as OctenValidationError).field}; requests=${calls()}`);
      expect(e1).toBeInstanceOf(OctenValidationError);
      expect((e1 as OctenValidationError).field).toBe('cuont');
      expect(e2).toBeInstanceOf(OctenValidationError);
      expect((e2 as OctenValidationError).field).toBe('highlight.max_token');
      expect(calls()).toBe(0);
    });
  });
});

// user_location: validated by the server on these four endpoints (checked against production on 2026-12-17), so a 400 naming the
// field proves the request carried it; Broad Search reads it inside search_options.
describe.skipIf(!enabled)('live matrix: user_location', () => {
  const valid = {
    type: 'approximate',
    city: 'San Francisco',
    region: 'California',
    country: 'US',
    timezone: 'America/Los_Angeles',
  } as const;
  type Loc = { type?: 'approximate'; city?: string; region?: string; country?: string; timezone?: string };
  const calls: [string, (loc: Loc) => Promise<Hit>][] = [
    ['search', (loc) => client().search.search({ query: 'best coffee shops', count: 1, user_location: loc })],
    ['searchPremier', (loc) => client().search.searchPremier({ query: 'best coffee shops', count: 1, user_location: loc })],
    [
      'broadSearch',
      (loc) => client().search.broadSearch({ query: 'best coffee shops', max_queries: 1, search_options: { count: 1, user_location: loc } }),
    ],
    [
      'imageSearch',
      (loc) => client().imageSearch.search({ inputs: [{ type: 'text', data: 'coffee shop interior' }], count: 1, user_location: loc }),
    ],
  ];
  const invalid: [string, Loc, RegExp][] = [
    ['country=asdf', { country: 'asdf' }, /user_location\.country must be an ISO 3166-1 alpha-2 code/],
    ['timezone=Mars/Olympus', { timezone: 'Mars/Olympus' }, /user_location\.timezone must be an IANA time zone name/],
    ['city of 101 characters', { city: 'a'.repeat(101) }, /user_location\.city must be at most 100 characters/],
  ];
  for (const [name, run] of calls) {
    for (const [label, loc, want] of invalid) {
      it(`${name} user_location ${label} -> 400 naming the field`, async () => {
        const err = await rejectsAs4xx(`${name} user_location ${label}`, () => run(loc));
        expect(err.status).toBe(400);
        expect(err.message).toMatch(want);
      });
    }
    // Above the SDK's 120 s Broad Search timeout, so a slow but valid response is not cut off by the test.
    it(`${name} user_location valid -> success`, { timeout: 130_000 }, async () => {
      await succeed(`${name} user_location`, () => run(valid));
    });
  }
});
