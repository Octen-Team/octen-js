import { describe, expect, test } from 'vitest';
import type { ObjectDesc } from '../../src/schema/descriptor';
import { compareRequest, compareResponse, loadKnownDiffs, parseKnownDiffs, type KnownDiff } from './compare';
import { flattenSchema, type OpenAPI } from './flatten';

const reqSpec: OpenAPI = {
  components: {
    schemas: {
      Opts: {
        type: 'object',
        properties: {
          count: { type: 'integer' },
          mode: { type: 'string', enum: ['a', 'b'] },
          tags: { type: 'array', items: { type: 'object', required: ['k'], properties: { k: { type: 'string' } } } },
        },
      },
      Req: {
        type: 'object',
        required: ['query'],
        properties: { query: { type: 'string' }, opts: { $ref: '#/components/schemas/Opts' } },
      },
    },
  },
};
const reqFlat = flattenSchema(reqSpec, '#/components/schemas/Req');

const goodReq = {
  t: 'object',
  fields: {
    query: { t: 'string', required: true },
    opts: {
      t: 'object',
      fields: {
        count: { t: 'integer' },
        mode: { t: 'string', enum: ['b', 'a'] },
        tags: { t: 'array', items: { t: 'object', fields: { k: { t: 'string', required: true } } } },
      },
    },
  },
} as const satisfies ObjectDesc;

// Make a single-point change on goodReq so each kind of difference can be asserted
function mutate(f: (d: any) => void): ObjectDesc {
  const d = structuredClone(goodReq) as any;
  f(d);
  return d as ObjectDesc;
}

describe('compareRequest', () => {
  test('identical structure has no differences (enum order ignored)', () => {
    expect(compareRequest(goodReq, reqFlat, [], 'Req')).toEqual([]);
  });

  test('field in SDK but not in spec', () => {
    const d = mutate((x) => (x.fields.opts.fields.topic = { t: 'string' }));
    expect(compareRequest(d, reqFlat, [], 'Req')).toEqual([expect.stringContaining('Req.opts.topic')]);
  });

  test('field in spec but not in SDK', () => {
    const d = mutate((x) => delete x.fields.opts.fields.count);
    expect(compareRequest(d, reqFlat, [], 'Req')).toEqual([expect.stringContaining('Req.opts.count')]);
  });

  test('basic type mismatch', () => {
    const d = mutate((x) => (x.fields.opts.fields.count = { t: 'number' }));
    expect(compareRequest(d, reqFlat, [], 'Req')).toEqual([expect.stringMatching(/Req\.opts\.count.*type/)]);
  });

  test('enum mismatch', () => {
    const d = mutate((x) => (x.fields.opts.fields.mode.enum = ['a', 'c']));
    expect(compareRequest(d, reqFlat, [], 'Req')).toEqual([expect.stringMatching(/Req\.opts\.mode.*enum/)]);
    const noEnum = mutate((x) => delete x.fields.opts.fields.mode.enum);
    expect(compareRequest(noEnum, reqFlat, [], 'Req')).toEqual([expect.stringMatching(/Req\.opts\.mode.*enum/)]);
  });

  test('required mismatch, including inside array items', () => {
    const d = mutate((x) => delete x.fields.query.required);
    expect(compareRequest(d, reqFlat, [], 'Req')).toEqual([expect.stringMatching(/Req\.query.*required/)]);
    const d2 = mutate((x) => delete x.fields.opts.fields.tags.items.fields.k.required);
    expect(compareRequest(d2, reqFlat, [], 'Req')).toEqual([expect.stringMatching(/Req\.opts\.tags\[\]\.k.*required/)]);
  });

  test('nested field in array items missing from SDK', () => {
    const d = mutate((x) => (x.fields.opts.fields.tags.items.fields.v = { t: 'string' }));
    expect(compareRequest(d, reqFlat, [], 'Req')).toEqual([expect.stringContaining('Req.opts.tags[].v')]);
  });

  test('SDK-only field listed in known diffs is accepted', () => {
    const d = mutate((x) => (x.fields.opts.fields.extra_flag = { t: 'integer' }));
    const known: KnownDiff[] = [{ path: 'Req.opts.extra_flag', reason: 'documented elsewhere' }];
    expect(compareRequest(d, reqFlat, known, 'Req')).toEqual([]);
  });

  test('known diff for this root that no longer applies is reported', () => {
    const known: KnownDiff[] = [{ path: 'Req.opts.extra_flag', reason: 'documented elsewhere' }];
    expect(compareRequest(goodReq, reqFlat, known, 'Req')).toEqual([expect.stringMatching(/Req\.opts\.extra_flag.*known_diffs/)]);
    // Entries for other roots are not this comparison's concern
    expect(compareRequest(goodReq, reqFlat, [{ path: 'Other.x', reason: 'r' }], 'Req')).toEqual([]);
  });

  test('known diffs do not excuse fields missing from the SDK', () => {
    const d = mutate((x) => delete x.fields.opts.fields.count);
    const known: KnownDiff[] = [{ path: 'Req.opts.count', reason: 'r' }];
    expect(compareRequest(d, reqFlat, known, 'Req')).toContainEqual(expect.stringContaining('Req.opts.count'));
  });
});

const resSpec: OpenAPI = {
  components: {
    schemas: {
      Company: { type: 'object', required: ['type'], properties: { type: { type: 'string', enum: ['company'] }, name: { type: 'string' } } },
      Person: { type: 'object', required: ['type'], properties: { type: { type: 'string', enum: ['person'] }, title: { type: 'string' } } },
      BusinessEntity: {
        oneOf: [{ $ref: '#/components/schemas/Company' }, { $ref: '#/components/schemas/Person' }],
        discriminator: {
          propertyName: 'type',
          mapping: { company: '#/components/schemas/Company', person: '#/components/schemas/Person' },
        },
      },
      Res: {
        type: 'object',
        required: ['request_id'],
        properties: {
          request_id: { type: 'string' },
          data: {
            type: 'object',
            properties: {
              warning: { type: 'string', nullable: true },
              results: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' } } } },
              entities: { type: 'array', items: { $ref: '#/components/schemas/BusinessEntity' } },
            },
          },
        },
      },
    },
  },
};
const resFlat = flattenSchema(resSpec, '#/components/schemas/Res', 'response');

const goodRes = {
  t: 'object',
  fields: {
    request_id: { t: 'string', required: true },
    data: {
      t: 'object',
      fields: {
        warning: { t: 'string', nullable: true },
        results: { t: 'array', items: { t: 'object', fields: { title: { t: 'string' } } } },
        entities: {
          t: 'array',
          items: {
            t: 'union',
            tag: 'type',
            variants: {
              company: { t: 'object', fields: { type: { t: 'string', enum: ['company'], required: true }, name: { t: 'string' } } },
              person: { t: 'object', fields: { type: { t: 'string', enum: ['person'], required: true }, title: { t: 'string' } } },
            },
          },
        },
      },
    },
  },
} as const satisfies ObjectDesc;

function mutateRes(f: (d: any) => void): ObjectDesc {
  const d = structuredClone(goodRes) as any;
  f(d);
  return d as ObjectDesc;
}

describe('compareResponse', () => {
  test('identical structure has no differences', () => {
    expect(compareResponse(goodRes, resFlat, [], 'Res')).toEqual([]);
  });

  test('field in spec but not in SDK, inside array items', () => {
    const d = mutateRes((x) => delete x.fields.data.fields.results.items.fields.title);
    expect(compareResponse(d, resFlat, [], 'Res')).toEqual([expect.stringContaining('Res.data.results[].title')]);
  });

  test('field in SDK but not in spec needs a known diff', () => {
    const d = mutateRes((x) => (x.fields.msg = { t: 'string' }));
    expect(compareResponse(d, resFlat, [], 'Res')).toEqual([expect.stringContaining('Res.msg')]);
    expect(compareResponse(d, resFlat, [{ path: 'Res.msg', reason: 'server returns it' }], 'Res')).toEqual([]);
  });

  test('nullability mismatch', () => {
    const d = mutateRes((x) => delete x.fields.data.fields.warning.nullable);
    expect(compareResponse(d, resFlat, [], 'Res')).toEqual([expect.stringMatching(/Res\.data\.warning.*null/)]);
  });

  test('a known diff lets the SDK accept null where the spec does not, and must still apply', () => {
    const d = mutateRes((x) => (x.fields.data.fields.results.items.fields.title.nullable = true));
    const known: KnownDiff[] = [{ path: 'Res.data.results[].title', reason: 'documented null in prose' }];
    expect(compareResponse(d, resFlat, [], 'Res')).toEqual([expect.stringMatching(/Res\.data\.results\[\]\.title.*null/)]);
    expect(compareResponse(d, resFlat, known, 'Res')).toEqual([]);
    expect(compareResponse(goodRes, resFlat, known, 'Res')).toEqual([
      expect.stringContaining('Res.data.results[].title: listed in known_diffs.json'),
    ]);
  });

  test('a known diff never excuses the SDK dropping a nullable the spec has', () => {
    const d = mutateRes((x) => delete x.fields.data.fields.warning.nullable);
    const known: KnownDiff[] = [{ path: 'Res.data.warning', reason: 'r' }];
    expect(compareResponse(d, resFlat, known, 'Res')).toEqual(
      expect.arrayContaining([expect.stringMatching(/Res\.data\.warning: nullable mismatch/)]),
    );
  });

  test('union variants are compared field by field', () => {
    const d = mutateRes((x) => delete x.fields.data.fields.entities.items.variants.person.fields.title);
    expect(compareResponse(d, resFlat, [], 'Res')).toEqual([expect.stringContaining('Res.data.entities[]{person}.title')]);
    const d2 = mutateRes((x) => delete x.fields.data.fields.entities.items.variants.person);
    expect(compareResponse(d2, resFlat, [], 'Res')).toEqual([expect.stringContaining('Res.data.entities[]{person}')]);
  });

  test('structural kind mismatch is reported', () => {
    const d = mutateRes((x) => (x.fields.data.fields.results = { t: 'string' }));
    expect(compareResponse(d, resFlat, [], 'Res')).toEqual([expect.stringMatching(/Res\.data\.results/)]);
  });
});

describe('known_diffs.json', () => {
  test('snapshot file is valid and holds the seeded entries', () => {
    const diffs = loadKnownDiffs();
    expect(diffs.map((d) => d.path).sort()).toEqual([
      'BroadSearchRequest.search_options.user_location',
      'BroadSearchResponse.msg',
      'ExtractResponse.data.results[].category',
      'ExtractResponse.data.results[].page_structure',
      'ImageSearchRequest.user_location',
      'MonitorUpdateRequest.topic.exclude_domains',
      'MonitorUpdateRequest.topic.full_content',
      'MonitorUpdateRequest.topic.highlight',
      'MonitorUpdateRequest.topic.include_domains',
      'MonitorUpdateRequest.topic.include_images',
      'MonitorUpdateRequest.topic.output_schema',
      'MonitorUpdateRequest.webhook.url#required',
      'SearchAgentTask.stop_reason',
      'SearchRequest.user_location',
    ]);
    for (const d of diffs) expect(d.reason.trim()).not.toBe('');
  });

  test('entries without a reason, with a bad path, or duplicated are rejected', () => {
    expect(() => parseKnownDiffs([{ path: 'A.b', reason: ' ' }])).toThrow(/reason/);
    expect(() => parseKnownDiffs([{ path: 'A.b' }])).toThrow(/reason/);
    expect(() => parseKnownDiffs([{ path: 'nodot', reason: 'r' }])).toThrow(/path/);
    expect(() => parseKnownDiffs([{ path: 'A.b', reason: 'r' }, { path: 'A.b', reason: 'r' }])).toThrow(/duplicate/i);
    expect(() => parseKnownDiffs({})).toThrow(/array/);
  });
});

describe('maps', () => {
  const specMap = (values: unknown): OpenAPI => ({
    components: { schemas: { R: { type: 'object', properties: { m: { type: 'object', additionalProperties: values } } } } },
  });

  test('a map descriptor matches a spec map with the same value type', () => {
    const desc = { t: 'object', fields: { m: { t: 'map', values: { t: 'string' } } } } as const satisfies ObjectDesc;
    expect(compareRequest(desc, flattenSchema(specMap({ type: 'string' }), '#/components/schemas/R'), [], 'R')).toEqual([]);
  });

  test('a value type mismatch is reported', () => {
    const desc = { t: 'object', fields: { m: { t: 'map', values: { t: 'integer' } } } } as const satisfies ObjectDesc;
    expect(compareRequest(desc, flattenSchema(specMap({ type: 'string' }), '#/components/schemas/R'), [], 'R')).toEqual([
      'R.m{*}: type mismatch (sdk integer, spec string)',
    ]);
  });

  test('a map against a plain object is a type mismatch', () => {
    const desc = { t: 'object', fields: { m: { t: 'map', values: { t: 'string' } } } } as const satisfies ObjectDesc;
    const spec: OpenAPI = {
      components: { schemas: { R: { type: 'object', properties: { m: { type: 'object', properties: { a: { type: 'string' } } } } } } },
    };
    expect(compareRequest(desc, flattenSchema(spec, '#/components/schemas/R'), [], 'R')).toEqual([
      'R.m: type mismatch (sdk map, spec object)',
    ]);
  });
});

describe('required known diffs', () => {
  const spec: OpenAPI = {
    components: { schemas: { R: { type: 'object', properties: { w: { type: 'object', required: ['url'], properties: { url: { type: 'string' } } } } } } },
  };
  const optional = { t: 'object', fields: { w: { t: 'object', fields: { url: { t: 'string' } } } } } as const satisfies ObjectDesc;

  test('an SDK-optional field the spec requires is reported unless listed with #required', () => {
    const flat = flattenSchema(spec, '#/components/schemas/R');
    expect(compareRequest(optional, flat, [], 'R')).toEqual(['R.w.url: required mismatch (sdk false, spec true)']);
    expect(compareRequest(optional, flat, [{ path: 'R.w.url#required', reason: 'r' }], 'R')).toEqual([]);
  });

  test('the reverse (SDK requires what the spec does not) is always reported', () => {
    const specOptional: OpenAPI = {
      components: { schemas: { R: { type: 'object', properties: { w: { type: 'object', properties: { url: { type: 'string' } } } } } } },
    };
    const required = { t: 'object', fields: { w: { t: 'object', fields: { url: { t: 'string', required: true } } } } } as const satisfies ObjectDesc;
    const flat = flattenSchema(specOptional, '#/components/schemas/R');
    expect(compareRequest(required, flat, [{ path: 'R.w.url#required', reason: 'r' }], 'R')).toContain(
      'R.w.url: required mismatch (sdk true, spec false)',
    );
  });
});

