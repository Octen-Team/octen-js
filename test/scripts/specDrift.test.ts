import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';

// Runs scripts/spec-drift.ts against local files; exit codes: 0 no drift, 1 drift, 2 cannot run.
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SNAPSHOT = join(ROOT, 'testdata/openapi.json');
const TSX = join(ROOT, 'node_modules/.bin/tsx');
const dir = mkdtempSync(join(tmpdir(), 'octen-spec-drift-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Property = {
  enum?: string[];
  minItems?: number;
  maxItems?: number;
  items?: Record<string, unknown>;
  default?: number;
  minimum?: number;
  maximum?: number;
};
type Spec = { components: { schemas: Record<string, { properties: Record<string, Property> }> } };

function writeSpec(name: string, mutate: (s: Spec) => void): string {
  const spec = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as Spec;
  mutate(spec);
  const file = join(dir, name);
  writeFileSync(file, JSON.stringify(spec));
  return file;
}

function run(liveFile: string, nodeOptions = '', snapshotFile = SNAPSHOT) {
  const r = spawnSync(TSX, ['scripts/spec-drift.ts'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, SPEC_DRIFT_URL: liveFile, SPEC_DRIFT_SNAPSHOT: snapshotFile, NODE_OPTIONS: nodeOptions },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

describe('scripts/spec-drift.ts', { timeout: 30_000 }, () => {
  test('an identical spec exits 0', () => {
    const r = run(SNAPSHOT);
    expect(r.out).toMatch(/No drift/);
    expect(r.status).toBe(0);
  });

  test('a changed enum exits 1 and names the place', () => {
    const live = writeSpec('enum.json', (s) => {
      s.components.schemas.PulseSearchRequest!.properties.mode!.enum = ['lite', 'standard', 'deep'];
    });
    const r = run(live);
    expect(r.out).toMatch(/\/pulse-search request\.mode: enum/);
    expect(r.status).toBe(1);
  });

  test('a Monitor field change value narrowed to string exits 1', () => {
    const live = writeSpec('field-change.json', (s) => {
      (s.components.schemas.MonitorFieldChange!.properties.current as Record<string, unknown>).type = 'string';
    });
    const r = run(live);
    expect(r.out).toMatch(/changed\{\*\}\.current: scalar types \["boolean","number","string"\] -> none/);
    expect(r.status).toBe(1);
  });

  test('a new Monitor query parameter exits 1', () => {
    const live = writeSpec('monitor-query.json', (s) => {
      const op = (s as unknown as { paths: Record<string, Record<string, { parameters: unknown[] }>> }).paths['/monitors/{id}/runs']!.get!;
      op.parameters.push({ name: 'since', in: 'query', schema: { type: 'string' } });
    });
    const r = run(live);
    expect(r.out).toMatch(/GET \/monitors\/\{id\}\/runs query/);
    expect(r.out).toContain('since');
    expect(r.status).toBe(1);
  });

  test('a lowered Monitor limit maximum exits 1', () => {
    const live = writeSpec('monitor-limit.json', (s) => {
      const op = (s as unknown as { paths: Record<string, Record<string, { parameters: { name?: string; schema?: { maximum?: number } }[] }>> }).paths['/monitors/{id}/events']!.get!;
      op.parameters.find((p) => p.name === 'limit')!.schema!.maximum = 10;
    });
    const r = run(live);
    expect(r.out).toMatch(/GET \/monitors\/\{id\}\/events query/);
    expect(r.status).toBe(1);
  });

  test('a request body added to trigger exits 1', () => {
    const live = writeSpec('trigger-body.json', (s) => {
      const op = (s as unknown as { paths: Record<string, Record<string, Record<string, unknown>>> }).paths['/monitors/{id}/trigger']!.post!;
      op.requestBody = { content: { 'application/json': { schema: { $ref: '#/components/schemas/MonitorSchedule' } } } };
    });
    const r = run(live);
    expect(r.out).toMatch(/POST \/monitors\/\{id\}\/trigger request/);
    expect(r.status).toBe(1);
  });

  test('the webhook payload is followed from the webhook operation', () => {
    const live = writeSpec('webhook-ref.json', (s) => {
      const hooks = (s as unknown as { webhooks: Record<string, { post: { requestBody: { content: Record<string, { schema: { $ref: string } }> } } }> }).webhooks;
      hooks['monitor.run.completed']!.post.requestBody.content['application/json']!.schema.$ref = '#/components/schemas/MonitorEvent';
    });
    const r = run(live);
    expect(r.out).toMatch(/webhook payload/);
    expect(r.status).toBe(1);
  });

  test('a removed property exits 1 and names the place', () => {
    const live = writeSpec('removed.json', (s) => {
      delete s.components.schemas.PlaceUserLocation!.properties.city;
    });
    const r = run(live);
    expect(r.out).toMatch(/\/place-search request\.user_location\.city: removed from live spec/);
    expect(r.status).toBe(1);
  });

  test.each([
    ['ImageSearchRequest', 'count', '/image-search request.count'],
    ['VideoSearchResult', 'cover_url', '/video-search response.data.results[].cover_url'],
    ['DesignImageOptions', 'group_id', '/design-search request.images.group_id'],
  ])('a property removed from %s.%s is reported as %s', (schema, prop, place) => {
    const live = writeSpec(`removed-${schema}.json`, (s) => {
      delete s.components.schemas[schema]!.properties[prop];
    });
    const r = run(live);
    expect(r.out).toContain(`${place}: removed from live spec`);
    expect(r.status).toBe(1);
  });

  // The SDK checks locally that inputs holds exactly one item, so a change in its bounds must not pass silently.
  test.each([
    ['ImageSearchRequest', 'maxItems', 2, '/image-search request.inputs: maxItems 1 -> 2'],
    ['ImageSearchRequest', 'minItems', 0, '/image-search request.inputs: minItems 1 -> 0'],
    ['VideoSearchRequest', 'maxItems', 3, '/video-search request.inputs: maxItems 1 -> 3'],
    ['VideoSearchRequest', 'minItems', 1, '/video-search request.inputs: minItems none -> 1'],
  ] as const)('%s inputs %s changed to %d exits 1', (schema, key, value, expected) => {
    const live = writeSpec(`cardinality-${schema}-${key}.json`, (s) => {
      s.components.schemas[schema]!.properties.inputs![key] = value;
    });
    const r = run(live);
    expect(r.out).toContain(expected);
    expect(r.status).toBe(1);
  });

  // The SDK checks 1 to 20 VL contents locally; the bound sits on the nested VLEmbeddingInput.contents.
  test.each([
    ['maxItems', 30, '/vl-embedding request.input.contents: maxItems 20 -> 30'],
    ['minItems', 2, '/vl-embedding request.input.contents: minItems none -> 2'],
  ] as const)('VL contents %s changed to %d exits 1', (key, value, expected) => {
    const live = writeSpec(`cardinality-vl-contents-${key}.json`, (s) => {
      s.components.schemas.VLEmbeddingInput!.properties.contents![key] = value;
    });
    const r = run(live);
    expect(r.out).toContain(expected);
    expect(r.status).toBe(1);
  });

  // The SDK rejects a VL content item with zero or several modalities; the spec states that rule only in the
  // VLEmbeddingContent description.
  test('a changed VL content item description exits 1', () => {
    const live = writeSpec('vl-content-text.json', (s) => {
      const schemas = s.components.schemas as unknown as Record<string, { description: string }>;
      schemas.VLEmbeddingContent!.description = 'A single content element. Each object may combine text, image and video.';
    });
    const r = run(live);
    expect(r.out).toContain('/vl-embedding request.input.contents[]: description');
    expect(r.status).toBe(1);
  });

  // The SDK checks the urls limits locally; the spec states them only in the description, so a change there is drift.
  test('a changed urls description of /extract exits 1', () => {
    const live = writeSpec('extract-urls-text.json', (s) => {
      const urls = s.components.schemas.ExtractRequest!.properties.urls as Property & { description: string };
      urls.description = urls.description.replace('Maximum URLs per request: 20.', 'Maximum URLs per request: 50.');
    });
    const r = run(live);
    expect(r.out).toMatch(/\/extract request\.urls: description ".*20\..*" -> ".*50\..*"/);
    expect(r.status).toBe(1);
  });

  test('urls bounds added to /extract exit 1', () => {
    const live = writeSpec('extract-urls-bounds.json', (s) => {
      s.components.schemas.ExtractRequest!.properties.urls!.maxItems = 20;
    });
    const r = run(live);
    expect(r.out).toContain('/extract request.urls: maxItems none -> 20');
    expect(r.status).toBe(1);
  });

  // The SDK checks each URL against 2048 characters, so an item length bound in the spec must not change silently
  test('a urls item maxLength added to /extract exits 1, with nothing else changed', () => {
    const live = writeSpec('extract-urls-item-maxlength.json', (s) => {
      const urls = s.components.schemas.ExtractRequest!.properties.urls!;
      urls.items = { ...urls.items, maxLength: 4096 };
    });
    const r = run(live);
    expect(r.out).toContain('/extract request.urls[].maxLength: none -> 4096');
    expect(r.out).toMatch(/Spec drift in 1 place/);
    expect(r.status).toBe(1);
  });

  // The SDK and the tools reject an empty URL, so an item minLength added upstream must not go unnoticed
  test('a urls item minLength added to /extract exits 1, with nothing else changed', () => {
    const live = writeSpec('extract-urls-item-minlength.json', (s) => {
      const urls = s.components.schemas.ExtractRequest!.properties.urls!;
      urls.items = { ...urls.items, minLength: 1 };
    });
    const r = run(live);
    expect(r.out).toContain('/extract request.urls[].minLength: none -> 1');
    expect(r.out).toMatch(/Spec drift in 1 place/);
    expect(r.status).toBe(1);
  });

  // The default HTTP timeout of extract derives from the per-URL timeout's default and range
  test.each([
    ['default', 45, '/extract request.timeout.default: 30 -> 45'],
    ['minimum', 5, '/extract request.timeout.minimum: 1 -> 5'],
    ['maximum', 120, '/extract request.timeout.maximum: 60 -> 120'],
  ] as const)('a changed /extract timeout %s exits 1', (key, value, expected) => {
    const live = writeSpec(`extract-timeout-${key}.json`, (s) => {
      s.components.schemas.ExtractRequest!.properties.timeout![key] = value;
    });
    const r = run(live);
    expect(r.out).toContain(expected);
    expect(r.out).toMatch(/Spec drift in 1 place/);
    expect(r.status).toBe(1);
  });

  test('a property removed from ExtractResult is reported', () => {
    const live = writeSpec('extract-result.json', (s) => {
      delete s.components.schemas.ExtractResult!.properties.resolved_mode;
    });
    const r = run(live);
    expect(r.out).toContain('/extract response.data.results[].resolved_mode: removed from live spec');
    expect(r.status).toBe(1);
  });

  // Moves ImageSearchRequest.inputs into its own schema behind a $ref (inside allOf, or direct), optionally changing maxItems
  function refInputs(name: string, maxItems?: number, direct = false): string {
    return writeSpec(name, (s) => {
      const schemas = s.components.schemas as Record<string, unknown> & typeof s.components.schemas;
      const inputs = { ...s.components.schemas.ImageSearchRequest!.properties.inputs! };
      if (maxItems !== undefined) inputs.maxItems = maxItems;
      schemas.ImageSearchInputs = inputs as never;
      const ref = { $ref: '#/components/schemas/ImageSearchInputs' };
      s.components.schemas.ImageSearchRequest!.properties.inputs = (direct ? ref : { allOf: [ref] }) as never;
    });
  }

  test('a direct $ref inputs property: same bounds are not drift, changed bounds are', () => {
    const same = run(refInputs('ref-direct-same.json', undefined, true));
    expect(same.out).toMatch(/No drift/);
    expect(same.status).toBe(0);
    const changed = run(refInputs('ref-direct-changed.json', 3, true));
    expect(changed.out).toContain('/image-search request.inputs: maxItems 1 -> 3');
    expect(changed.status).toBe(1);
  });

  test('a missing inputs property cannot be compared: exit 2', () => {
    // Also dropped from required, so flattenSchema accepts the schema and only the bounds lookup fails
    const live = writeSpec('inputs-missing.json', (s) => {
      const video = s.components.schemas.VideoSearchRequest! as { properties: Record<string, unknown>; required?: string[] };
      delete video.properties.inputs;
      video.required = (video.required ?? []).filter((k) => k !== 'inputs');
    });
    const r = run(live);
    expect(r.out).toContain('/video-search: request property "inputs" not found');
    expect(r.status).toBe(2);
  });

  // A limit inside an unsupported part would read as removed ("30 -> none"), so a request schema that is not
  // compared is reported as that alone. The other schemas are still compared.
  type Schemas = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const range = { type: 'integer', default: 30, minimum: 1, maximum: 60 };
  const list = { type: 'array', minItems: 1, maxItems: 1, items: { type: 'string' } };
  const keyword = (k: string, where: string) => `unsupported keyword "${k}" in request schema at ${where}\n`;
  test.each<[string, string, string, (s: Schemas) => void]>([
    ['a missing $ref target', '/extract', '$ref target "Missing" not found at ExtractRequest.timeout\n', (s) => {
      s.ExtractRequest.properties.timeout = { $ref: '#/components/schemas/Missing' };
    }],
    ['a limit in anyOf', '/extract', keyword('anyOf', 'ExtractRequest.timeout'), (s) => {
      s.ExtractRequest.properties.timeout = { anyOf: [range] };
    }],
    ['a limit in anyOf behind a $ref', '/extract', keyword('anyOf', 'ExtractRequest.timeout(Wrapped)'), (s) => {
      s.Wrapped = { anyOf: [range] };
      s.ExtractRequest.properties.timeout = { $ref: '#/components/schemas/Wrapped' };
    }],
    ['a limit in anyOf of the whole request', '/extract', keyword('anyOf', 'ExtractRequest'), (s) => {
      s.ExtractRequest.anyOf = [{ properties: { timeout: range } }];
      s.ExtractRequest.properties.timeout = { type: 'integer' };
    }],
    ['item limits in oneOf', '/extract', keyword('oneOf', 'ExtractRequest.urls[]'), (s) => {
      s.ExtractRequest.properties.urls.items = { oneOf: [{ type: 'string', maxLength: 2048 }] };
    }],
    ['list limits in oneOf', '/image-search', keyword('oneOf', 'ImageSearchRequest.inputs'), (s) => {
      s.ImageSearchRequest.properties.inputs = { oneOf: [list] };
    }],
    ['a $ref cycle', '/image-search', '$ref cycle ImageSearchRequest -> LoopA -> LoopB -> LoopA at ImageSearchRequest.inputs(LoopA)', (s) => {
      s.LoopA = { allOf: [{ $ref: '#/components/schemas/LoopB' }] };
      s.LoopB = { allOf: [{ $ref: '#/components/schemas/LoopA' }] };
      s.ImageSearchRequest.properties.inputs = { $ref: '#/components/schemas/LoopA' };
    }],
    ['nested list limits in anyOf', '/vl-embedding', keyword('anyOf', 'VLEmbeddingRequest.input.contents'), (s) => {
      s.VLEmbeddingInput.properties.contents = { anyOf: [list] };
    }],
    ['an unsupported property next to a changed limit', '/extract', keyword('oneOf', 'ExtractRequest.probe'), (s) => {
      s.ExtractRequest.properties.probe = { oneOf: [{ type: 'string' }] };
      s.ExtractRequest.properties.timeout.default = 45;
    }],
  ])('limits of a request schema that is not compared are not reported: %s', (name, path, reason, mutate) => {
    const live = writeSpec(`not-compared-${name.replace(/\W+/g, '-')}.json`, (s) => {
      mutate(s.components.schemas);
      s.components.schemas.PulseSearchRequest!.properties.brand_new_field = { type: 'string' } as Property;
    });
    const r = run(live);
    expect(r.out).toContain(`${path} request: not compared`);
    expect(r.out).toContain(reason);
    expect(r.out).toContain('/pulse-search request.brand_new_field: added in live spec (string)');
    expect(r.out).toMatch(/Spec drift in 2 place/);
    expect(r.status).toBe(1);
  });

  test('a $ref-ed inputs array with the same bounds is not drift', () => {
    const r = run(refInputs('ref-same.json'));
    expect(r.out).toMatch(/No drift/);
    expect(r.status).toBe(0);
  });

  test('a $ref-ed inputs array with changed bounds is drift', () => {
    const r = run(refInputs('ref-changed.json', 4));
    expect(r.out).toContain('/image-search request.inputs: maxItems 1 -> 4');
    expect(r.status).toBe(1);
  });

  test('/search-premier is compared on its own: repointing it at another schema is drift', () => {
    type Post = { requestBody: { content: Record<string, { schema: { $ref: string } }> } };
    const live = writeSpec('premier.json', (s) => {
      const op = (s as unknown as { paths: Record<string, { post: Post }> }).paths['/search-premier']!.post;
      op.requestBody.content['application/json']!.schema.$ref = '#/components/schemas/PulseSearchRequest';
    });
    const r = run(live);
    expect(r.out).toMatch(/\/search-premier request\.mode: added in live spec/);
    expect(r.status).toBe(1);
  });

  test('Search Agent: a new message property, a repointed request and a relaxed schema rule are drift', () => {
    type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const cases: [string, (s: Loose) => void, RegExp][] = [
      ['agent-message.json', (s) => { s.components.schemas.SearchAgentMessage.properties.name = { type: 'string' }; }, /schema SearchAgentMessage/],
      ['agent-ref.json', (s) => {
        s.paths['/v1/agent'].post.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/SearchAgentResponse' };
      }, /POST \/v1\/agent refs/],
      ['agent-rule.json', (s) => {
        s.components.schemas.SearchAgentResponseFormat.properties.schema.description = 'The JSON Schema definition object.';
      }, /SearchAgentResponseFormat\.schema description/],
    ];
    for (const [file, mutate, want] of cases) {
      const r = run(writeSpec(file, (s) => mutate(s as unknown as Loose)));
      expect(r.out).toMatch(want);
      expect(r.status).toBe(1);
    }
  });

  test('Search Agent: a new field named description and a new GET parameter are drift, reordered properties are not', () => {
    type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const described = run(writeSpec('agent-description.json', (s) => {
      (s as unknown as Loose).components.schemas.SearchAgentMessage.properties.description = { type: 'string' };
    }));
    expect(described.out).toMatch(/schema SearchAgentMessage/);
    expect(described.status).toBe(1);
    const param = run(writeSpec('agent-param.json', (s) => {
      (s as unknown as Loose).paths['/v1/agent/{task_id}'].get.parameters.push({ name: 'fields', in: 'query', required: true, schema: { type: 'string' } });
    }));
    expect(param.out).toMatch(/GET \/v1\/agent\/\{task_id\} request/);
    expect(param.status).toBe(1);
    const reordered = run(writeSpec('agent-order.json', (s) => {
      const req = (s as unknown as Loose).components.schemas.SearchAgentRequest;
      req.properties = Object.fromEntries(Object.entries(req.properties as Loose).reverse());
    }));
    expect(reordered.out).toMatch(/No drift/);
    expect(reordered.status).toBe(0);
  });

  // An object without properties is legal in a request; before 0.7.3 it stopped the whole check.
  describe('a request object without properties is compared', () => {
    const bare = { type: 'object' };
    const typed = { type: 'object', properties: { a: { type: 'string' } } };
    const withProbe = (name: string, probe: object | undefined) =>
      writeSpec(name, (s) => {
        if (probe !== undefined) s.components.schemas.SearchRequest!.properties.probe = probe as Property;
      });
    test.each([
      ['added', undefined, bare, 1, '/search request.probe: added in live spec (object)'],
      ['removed', bare, undefined, 1, '/search request.probe: removed from live spec (was object)'],
      ['gains-fields', bare, typed, 1, '/search request.probe.a: added in live spec (string)'],
      ['loses-fields', typed, bare, 1, '/search request.probe.a: removed from live spec (was string)'],
      ['unchanged', bare, bare, 0, 'No drift'],
    ] as const)('%s', (name, before, after, status, expected) => {
      const r = run(withProbe(`probe-${name}-live.json`, after), '', withProbe(`probe-${name}-snapshot.json`, before));
      expect(r.out).toContain(expected);
      expect(r.status).toBe(status);
    });
  });

  const union = { oneOf: [{ type: 'string' }] } as Property;

  test('a live schema that cannot be flattened is reported and the others are still compared', () => {
    const live = writeSpec('unsupported.json', (s) => {
      s.components.schemas.SearchRequest!.properties.probe = union;
      s.components.schemas.ExtractResult!.properties.brand_new_field = { type: 'string' } as Property;
    });
    const r = run(live);
    expect(r.out).toMatch(/\/search request: not compared, extend test\/contract\/flatten\.ts .*"oneOf".*SearchRequest\.probe/);
    expect(r.out).toContain('/extract response.data.results[].brand_new_field: added in live spec (string)');
    expect(r.out).not.toContain('/search request: removed');
    expect(r.status).toBe(1);

    const asSnapshot = run(SNAPSHOT, '', live);
    expect(asSnapshot.out).toMatch(/cannot read the snapshot .*"oneOf"/);
    expect(asSnapshot.status).toBe(2);
  });

  // Ordinary endpoints, Monitor operations, the webhook and Search Agent are each flattened by their own call.
  test.each([
    ['SearchRequest', '/search request'],
    ['ExtractResult', '/extract response'],
    ['MonitorCreateRequest', 'POST /monitors request'],
    ['MonitorRunListData', 'GET /monitors/{id}/runs response'],
    ['MonitorWebhookPayload', 'webhook payload'],
    ['SearchAgentTask', 'GET /v1/agent/{task_id} response'],
    ['SearchAgentResponse', 'POST /v1/agent response'],
  ])('an unsupported %s is reported as "%s: not compared"', (schema, label) => {
    const live = writeSpec(`unsupported-${schema}.json`, (s) => {
      s.components.schemas[schema]!.properties.probe = union;
    });
    const r = run(live);
    expect(r.out).toContain(`${label}: not compared`);
    expect(r.status).toBe(1);
  });

  test('garbage instead of JSON exits 2', () => {
    const live = join(dir, 'garbage.json');
    writeFileSync(live, '<html>not json</html>');
    const r = run(live);
    expect(r.out).toMatch(/cannot read the live spec/);
    expect(r.status).toBe(2);
  });

  // An unexpected throw outside main's own try blocks must not look like drift (exit 1).
  test('an unexpected error exits 2', () => {
    const preload = join(dir, 'throwing-log.mjs');
    writeFileSync(preload, "console.log = () => { throw new Error('injected failure'); };\n");
    const r = run(SNAPSHOT, `--import=${pathToFileURL(preload).href}`);
    expect(r.out).toMatch(/injected failure/);
    expect(r.status).toBe(2);
  });
});
