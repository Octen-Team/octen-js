import { describe, expect, test } from 'vitest';
import { BroadSearchRequestDesc, BroadSearchResponseDesc } from '../../src/schema/broadSearch';
import { BusinessSearchRequestDesc, BusinessSearchResponseDesc } from '../../src/schema/businessSearch';
import { DesignSearchRequestDesc, DesignSearchResponseDesc } from '../../src/schema/designSearch';
import { EmbeddingRequestDesc, EmbeddingResponseDesc } from '../../src/schema/embedding';
import { ExtractRequestDesc, ExtractResponseDesc } from '../../src/schema/extract';
import { ImageSearchRequestDesc, ImageSearchResponseDesc } from '../../src/schema/imageSearch';
import { NewsSearchRequestDesc, NewsSearchResponseDesc } from '../../src/schema/newsSearch';
import { PlaceSearchRequestDesc, PlaceSearchResponseDesc } from '../../src/schema/placeSearch';
import { PulseSearchRequestDesc, PulseSearchResponseDesc } from '../../src/schema/pulseSearch';
import {
  SearchPremierRequestDesc,
  SearchPremierResponseDesc,
  SearchRequestDesc,
  SearchResponseDesc,
} from '../../src/schema/search';
import { VideoSearchRequestDesc, VideoSearchResponseDesc } from '../../src/schema/videoSearch';
import { VLEmbeddingRequestDesc, VLEmbeddingResponseDesc } from '../../src/schema/vlEmbedding';
import {
  MonitorCreateRequestDesc,
  MonitorCreateResponseDesc,
  MonitorDeleteResponseDesc,
  MonitorEventListResponseDesc,
  MonitorGetResponseDesc,
  MonitorListResponseDesc,
  MonitorRunListResponseDesc,
  MonitorRunResponseDesc,
  MonitorTriggerResponseDesc,
  MonitorUpdateRequestDesc,
  MonitorUpdateResponseDesc,
  MonitorWebhookPayloadDesc,
} from '../../src/schema/monitor';
import { MonitorsResource } from '../../src/resources/monitors';
import { SearchAgentResource } from '../../src/resources/searchAgent';
import {
  SEARCH_AGENT_ROLES,
  SEARCH_AGENT_TIERS,
  SearchAgentRequestDesc,
  SearchAgentResponseDesc,
  SearchAgentTaskDesc,
} from '../../src/schema/searchAgent';
import type { HttpCore } from '../../src/core/http';
import type { ObjectDesc } from '../../src/schema/descriptor';
import { DesignSearchResource } from '../../src/resources/designSearch';
import { EmbeddingResource } from '../../src/resources/embedding';
import { ExtractResource } from '../../src/resources/extract';
import { ImageSearchResource } from '../../src/resources/imageSearch';
import { PlaceSearchResource } from '../../src/resources/placeSearch';
import { SearchResource } from '../../src/resources/search';
import { VideoSearchResource } from '../../src/resources/videoSearch';
import { VLEmbeddingResource } from '../../src/resources/vlEmbedding';
import { BASE, makeFetch } from '../resources/helpers';
import { compareRequest, compareResponse, loadKnownDiffs } from './compare';
import { flattenSchema, loadSnapshot } from './flatten';

// The public OpenAPI snapshot (testdata/openapi.json) is the single source for every field.
const spec = loadSnapshot();
const knownDiffs = loadKnownDiffs();
const ref = (name: string) => `#/components/schemas/${name}`;

type Core = ReturnType<typeof makeFetch>['core'];
type Endpoint = {
  name: string;
  request: [string, ObjectDesc];
  response: [string, ObjectDesc];
  send: (core: Core) => Promise<unknown>;
};

const endpoints: Endpoint[] = [
  {
    name: 'search',
    request: ['SearchRequest', SearchRequestDesc],
    response: ['SearchResponse', SearchResponseDesc],
    send: (core) => new SearchResource(core).search({ query: 'q' }),
  },
  {
    name: 'broad-search',
    request: ['BroadSearchRequest', BroadSearchRequestDesc],
    response: ['BroadSearchResponse', BroadSearchResponseDesc],
    send: (core) => new SearchResource(core).broadSearch({ query: 'q' }),
  },
  {
    name: 'news-search',
    request: ['NewsSearchRequest', NewsSearchRequestDesc],
    response: ['NewsSearchResponse', NewsSearchResponseDesc],
    send: (core) => new SearchResource(core).newsSearch({ query: 'q' }),
  },
  {
    name: 'business-search',
    request: ['BusinessSearchRequest', BusinessSearchRequestDesc],
    response: ['BusinessSearchResponse', BusinessSearchResponseDesc],
    send: (core) => new SearchResource(core).businessSearch({ query: 'q' }),
  },
  {
    name: 'pulse-search',
    request: ['PulseSearchRequest', PulseSearchRequestDesc],
    response: ['PulseSearchResponse', PulseSearchResponseDesc],
    send: (core) => new SearchResource(core).pulseSearch({ query: 'q' }),
  },
  {
    name: 'place-search',
    request: ['PlaceSearchRequest', PlaceSearchRequestDesc],
    response: ['PlaceSearchResponse', PlaceSearchResponseDesc],
    send: (core) => new PlaceSearchResource(core).search({ query: 'q' }),
  },
  {
    // The spec points /search-premier at the /search schemas
    name: 'search-premier',
    request: ['SearchRequest', SearchPremierRequestDesc],
    response: ['SearchResponse', SearchPremierResponseDesc],
    send: (core) => new SearchResource(core).searchPremier({ query: 'q' }),
  },
  {
    name: 'image-search',
    request: ['ImageSearchRequest', ImageSearchRequestDesc],
    response: ['ImageSearchResponse', ImageSearchResponseDesc],
    send: (core) => new ImageSearchResource(core).search({ inputs: [{ type: 'text', data: 'q' }] }),
  },
  {
    name: 'video-search',
    request: ['VideoSearchRequest', VideoSearchRequestDesc],
    response: ['VideoSearchResponse', VideoSearchResponseDesc],
    send: (core) => new VideoSearchResource(core).search({ inputs: [{ type: 'text', data: 'q' }] }),
  },
  {
    name: 'design-search',
    request: ['DesignSearchRequest', DesignSearchRequestDesc],
    response: ['DesignSearchResponse', DesignSearchResponseDesc],
    send: (core) => new DesignSearchResource(core).search({ query: 'q' }),
  },
  {
    name: 'extract',
    request: ['ExtractRequest', ExtractRequestDesc],
    response: ['ExtractResponse', ExtractResponseDesc],
    send: (core) => new ExtractResource(core).extract({ urls: ['https://example.com'] }),
  },
  {
    name: 'embedding',
    request: ['EmbeddingRequest', EmbeddingRequestDesc],
    response: ['EmbeddingResponse', EmbeddingResponseDesc],
    send: (core) => new EmbeddingResource(core).create({ input: ['a'] }),
  },
  {
    name: 'vl-embedding',
    request: ['VLEmbeddingRequest', VLEmbeddingRequestDesc],
    response: ['VLEmbeddingResponse', VLEmbeddingResponseDesc],
    send: (core) =>
      new VLEmbeddingResource(core).create({ model: 'octen-vl-embedding', input: { contents: [{ text: 'a' }] } }),
  },
];

describe('OpenAPI contract', () => {
  for (const ep of endpoints) {
    const [reqName, reqDesc] = ep.request;
    const [resName, resDesc] = ep.response;
    test(`${reqName} matches the public spec`, () => {
      expect(compareRequest(reqDesc, flattenSchema(spec, ref(reqName)), knownDiffs, reqName)).toEqual([]);
    });
    test(`${resName} matches the public spec`, () => {
      expect(compareResponse(resDesc, flattenSchema(spec, ref(resName), 'response'), knownDiffs, resName)).toEqual([]);
    });
  }

  // Ties each compared schema pair to the path the SDK actually POSTs to, so a pair cannot drift to another endpoint.
  type Operation = {
    requestBody?: { content?: Record<string, { schema?: { $ref?: string } }> };
    responses?: Record<string, { content?: Record<string, { schema?: { $ref?: string } }> }>;
  };
  const paths = spec.paths as Record<string, { post?: Operation }>;
  for (const ep of endpoints) {
    test(`/${ep.name}: snapshot refs are ${ep.request[0]} / ${ep.response[0]} and the SDK posts there`, async () => {
      const op = paths[`/${ep.name}`]?.post;
      expect(op?.requestBody?.content?.['application/json']?.schema?.$ref).toBe(ref(ep.request[0]));
      expect(op?.responses?.['200']?.content?.['application/json']?.schema?.$ref).toBe(ref(ep.response[0]));
      const { core, calls } = makeFetch();
      await ep.send(core);
      expect(calls.map((c) => c.url)).toEqual([`${BASE}/${ep.name}`]);
    });
  }

  // An entry pointing at a schema that is not compared would never be checked, so stale entries would hide
  test('every known_diffs entry points at a schema this test compares', () => {
    const compared = new Set([
      ...endpoints.flatMap((ep) => [ep.request[0], ep.response[0]]),
      ...monitorOps.flatMap((op) => [...(op.request ? [op.request[0]] : []), op.response[0]]),
      'MonitorWebhookPayload',
      'SearchAgentResponse',
      'SearchAgentTask',
    ]);
    expect(knownDiffs.length).toBeGreaterThan(0);
    for (const d of knownDiffs) {
      expect(compared, `${d.path} root schema`).toContain(d.path.split('.')[0]);
    }
  });

  test('response descriptors only mark request_id as required', () => {
    for (const ep of endpoints) {
      const required = Object.entries(ep.response[1].fields)
        .filter(([, d]) => d.required === true)
        .map(([k]) => k);
      expect(required, ep.response[0]).toEqual(['request_id']);
    }
  });
});

// Monitor API: every operation, its schemas and the method and path the SDK sends.
type MonitorOp = {
  method: 'get' | 'post' | 'patch' | 'delete';
  path: string;
  request: [string, ObjectDesc] | null;
  response: [string, ObjectDesc];
  send: (core: HttpCore) => Promise<unknown>;
  url: string;
};

const monitorOps: MonitorOp[] = [
  {
    method: 'post', path: '/monitors', url: '/monitors',
    request: ['MonitorCreateRequest', MonitorCreateRequestDesc],
    response: ['MonitorCreateResponse', MonitorCreateResponseDesc],
    send: (core) => new MonitorsResource(core).create({ type: 'topic', topic: { query: 'q' } }),
  },
  {
    method: 'get', path: '/monitors', url: '/monitors', request: null,
    response: ['MonitorListResponse', MonitorListResponseDesc],
    send: (core) => new MonitorsResource(core).list(),
  },
  {
    method: 'get', path: '/monitors/{id}', url: '/monitors/mon_1', request: null,
    response: ['MonitorGetResponse', MonitorGetResponseDesc],
    send: (core) => new MonitorsResource(core).get('mon_1'),
  },
  {
    method: 'patch', path: '/monitors/{id}', url: '/monitors/mon_1',
    request: ['MonitorUpdateRequest', MonitorUpdateRequestDesc],
    response: ['MonitorUpdateResponse', MonitorUpdateResponseDesc],
    send: (core) => new MonitorsResource(core).update('mon_1', { status: 'paused' }),
  },
  {
    method: 'delete', path: '/monitors/{id}', url: '/monitors/mon_1', request: null,
    response: ['MonitorDeleteResponse', MonitorDeleteResponseDesc],
    send: (core) => new MonitorsResource(core).delete('mon_1'),
  },
  {
    method: 'post', path: '/monitors/{id}/trigger', url: '/monitors/mon_1/trigger', request: null,
    response: ['MonitorTriggerResponse', MonitorTriggerResponseDesc],
    send: (core) => new MonitorsResource(core).trigger('mon_1'),
  },
  {
    method: 'get', path: '/monitors/{id}/runs', url: '/monitors/mon_1/runs', request: null,
    response: ['MonitorRunListResponse', MonitorRunListResponseDesc],
    send: (core) => new MonitorsResource(core).listRuns('mon_1'),
  },
  {
    method: 'get', path: '/monitors/{id}/runs/{run_id}', url: '/monitors/mon_1/runs/run_1', request: null,
    response: ['MonitorRunResponse', MonitorRunResponseDesc],
    send: (core) => new MonitorsResource(core).getRun('mon_1', 'run_1'),
  },
  {
    method: 'get', path: '/monitors/{id}/events', url: '/monitors/mon_1/events', request: null,
    response: ['MonitorEventListResponse', MonitorEventListResponseDesc],
    send: (core) => new MonitorsResource(core).listEvents('mon_1'),
  },
];

describe('OpenAPI contract: Monitor API', () => {
  type Op = {
    requestBody?: { content?: Record<string, { schema?: { $ref?: string } }> };
    responses?: Record<string, { content?: Record<string, { schema?: { $ref?: string } }> }>;
  };
  const paths = spec.paths as Record<string, Record<string, Op>>;

  for (const op of monitorOps) {
    const label = `${op.method.toUpperCase()} ${op.path}`;
    if (op.request) {
      const [name, desc] = op.request;
      test(`${label}: ${name} matches the public spec`, () => {
        expect(compareRequest(desc, flattenSchema(spec, ref(name)), knownDiffs, name)).toEqual([]);
      });
    }
    test(`${label}: ${op.response[0]} matches the public spec`, () => {
      const [name, desc] = op.response;
      expect(compareResponse(desc, flattenSchema(spec, ref(name), 'response'), knownDiffs, name)).toEqual([]);
    });
    test(`${label}: snapshot refs match and the SDK sends there`, async () => {
      const specOp = paths[op.path]?.[op.method];
      expect(specOp, label).toBeDefined();
      if (op.request) expect(specOp?.requestBody?.content?.['application/json']?.schema?.$ref).toBe(ref(op.request[0]));
      else expect(specOp?.requestBody).toBeUndefined();
      expect(specOp?.responses?.['200']?.content?.['application/json']?.schema?.$ref).toBe(ref(op.response[0]));
      const { core, requests } = makeFetch({ code: 0, request_id: 'r', data: { monitor_id: 'mon_1', run_id: 'run_1' } });
      await op.send(core);
      expect(requests.map((c) => [c.method, c.url])).toEqual([[op.method.toUpperCase(), `${BASE}${op.url}`]]);
    });
  }

  // Each list call with every filter set sends exactly the query parameters the spec declares.
  test.each([
    ['/monitors', (core: HttpCore) => new MonitorsResource(core).list({ status: 'active', limit: 1, cursor: 'c', name: 'n' }), ['page_no']],
    ['/monitors', (core: HttpCore) => new MonitorsResource(core).list({ page_no: 1 }), ['status', 'limit', 'cursor', 'name']],
    [
      '/monitors/{id}/runs',
      (core: HttpCore) =>
        new MonitorsResource(core).listRuns('mon_1', {
          status: 'completed',
          order_by: 'time_asc',
          only_changed: true,
          only_notified: true,
          limit: 1,
          cursor: 'c',
        }),
      [],
    ],
    [
      '/monitors/{id}/events',
      (core: HttpCore) => new MonitorsResource(core).listEvents('mon_1', { run_id: 'r', order_by: 'time_asc', limit: 1, cursor: 'c' }),
      [],
    ],
  ] as const)('GET %s query parameters match the spec', async (path, call, notSent) => {
    type Param = { in?: string; name?: string; $ref?: string };
    const params = ((paths[path]?.get as { parameters?: Param[] } | undefined)?.parameters ?? [])
      .filter((p) => p.in === 'query')
      .map((p) => p.name as string)
      .filter((n) => !(notSent as readonly string[]).includes(n))
      .sort();
    const { core, requests } = makeFetch({ code: 0, request_id: 'r' });
    await call(core);
    const sent = [...new URL(requests[0]!.url).searchParams.keys()].sort();
    expect(sent).toEqual(params);
  });

  test('the webhook operation carries MonitorWebhookPayload', () => {
    const hooks = (spec as { webhooks?: Record<string, { post?: Op }> }).webhooks;
    expect(hooks?.['monitor.run.completed']?.post?.requestBody?.content?.['application/json']?.schema?.$ref).toBe(
      ref('MonitorWebhookPayload'),
    );
  });

  test('MonitorWebhookPayload matches the public spec', () => {
    expect(
      compareResponse(MonitorWebhookPayloadDesc, flattenSchema(spec, ref('MonitorWebhookPayload'), 'response'), knownDiffs, 'MonitorWebhookPayload'),
    ).toEqual([]);
  });

  test('Monitor response descriptors only mark request_id as required', () => {
    for (const op of monitorOps) {
      const required = Object.entries(op.response[1].fields)
        .filter(([, d]) => d.required === true)
        .map(([k]) => k);
      expect(required, op.response[0]).toEqual(['request_id']);
    }
  });
});


// Search Agent: the request has a oneOf (message content) and a free-form object (the JSON schema), which
// flattenSchema refuses in a request, so its top-level fields and enums are compared directly.
describe('OpenAPI contract: Search Agent API', () => {
  type Raw = Record<string, unknown> & { properties?: Record<string, Raw>; required?: string[]; enum?: string[] };
  const schemas = (spec.components?.schemas ?? {}) as Record<string, Raw>;
  const paths = spec.paths as Record<string, Record<string, Raw>>;
  const props = (name: string) => schemas[name]?.properties ?? {};

  test('SearchAgentRequest fields match the public spec, apart from stream', () => {
    const required = (f: Record<string, object>) =>
      Object.entries(f).filter(([, d]) => (d as { required?: true }).required === true).map(([k]) => k).sort();
    const fields = SearchAgentRequestDesc.fields;
    expect(Object.keys(fields).sort()).toEqual(Object.keys(props('SearchAgentRequest')).filter((k) => k !== 'stream').sort());
    expect(required(fields)).toEqual([...(schemas.SearchAgentRequest?.required ?? [])].sort());
    expect([...SEARCH_AGENT_TIERS]).toEqual(props('SearchAgentRequest').tier?.enum);
    const message = props('SearchAgentMessage');
    expect(Object.keys(fields.messages.items.fields).sort()).toEqual(Object.keys(message).sort());
    expect(required(fields.messages.items.fields)).toEqual([...(schemas.SearchAgentMessage?.required ?? [])].sort());
    expect([...SEARCH_AGENT_ROLES]).toEqual(message.role?.enum);
    // assertCreate accepts exactly these content shapes: a string, or blocks whose required type is "text".
    expect(message.content?.oneOf).toEqual([
      { type: 'string' },
      { type: 'array', items: { $ref: ref('SearchAgentTextContentBlock') } },
    ]);
    const block = schemas.SearchAgentTextContentBlock;
    expect([block?.required, block?.properties?.type?.enum, Object.keys(block?.properties ?? {}).sort()]).toEqual([
      ['type'],
      ['text'],
      ['text', 'type'],
    ]);
    const format = props('SearchAgentResponseFormat');
    expect(Object.keys(fields.response_format.fields).sort()).toEqual(Object.keys(format).sort());
    expect([...fields.response_format.fields.type.enum]).toEqual(format.type?.enum);
  });

  test.each([
    ['SearchAgentResponse', SearchAgentResponseDesc],
    ['SearchAgentTask', SearchAgentTaskDesc],
  ] as const)('%s matches the public spec', (name, desc) => {
    expect(compareResponse(desc, flattenSchema(spec, ref(name), 'response'), knownDiffs, name)).toEqual([]);
  });

  test('POST /v1/agent and GET /v1/agent/{task_id}: snapshot refs match and the SDK sends there', async () => {
    const post = paths['/v1/agent']?.post as Raw & {
      requestBody?: { content?: Record<string, { schema?: { $ref?: string } }> };
      responses?: Record<string, { content?: Record<string, { schema?: { oneOf?: Array<{ $ref?: string }> } }> }>;
    };
    expect(post?.requestBody?.content?.['application/json']?.schema?.$ref).toBe(ref('SearchAgentRequest'));
    const oneOf = post?.responses?.['200']?.content?.['application/json']?.schema?.oneOf ?? [];
    expect(oneOf.map((o) => o.$ref)).toContain(ref('SearchAgentResponse'));
    const get = paths['/v1/agent/{task_id}']?.get as Raw & {
      requestBody?: unknown;
      responses?: Record<string, { content?: Record<string, { schema?: { $ref?: string } }> }>;
    };
    expect(get?.requestBody).toBeUndefined();
    expect(get?.responses?.['200']?.content?.['application/json']?.schema?.$ref).toBe(ref('SearchAgentTask'));
    const { core, requests } = makeFetch({ request_id: 'r', task_id: 'agent-1', status: 'queued' });
    const agent = new SearchAgentResource(core);
    await agent.create({ messages: [{ role: 'user', content: 'q' }] });
    await agent.get('agent-1');
    expect(requests.map((c) => [c.method, c.url])).toEqual([
      ['POST', `${BASE}/v1/agent`],
      ['GET', `${BASE}/v1/agent/agent-1`],
    ]);
  });
});
