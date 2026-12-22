import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { flattenSchema, UnsupportedSchemaError, type FlatContext, type FlatSchema, type OpenAPI } from '../test/contract/flatten';

// Weekly diff of the live OpenAPI against testdata/openapi.json: only the request and response schemas of the SDK's endpoints, normalized via flattenSchema and compared item by item.
// Exits 1 on any difference or on a live schema flattenSchema does not support, 2 if it cannot run or a request property whose limits the SDK checks is missing; never rewrites the snapshot.
const LIVE_URL = process.env.SPEC_DRIFT_URL ?? 'https://docs.octen.ai/api-reference/openapi.json';
const SNAPSHOT_PATH =
  process.env.SPEC_DRIFT_SNAPSHOT ?? fileURLToPath(new URL('../testdata/openapi.json', import.meta.url));

const ENDPOINTS = [
  '/search',
  '/broad-search',
  '/news-search',
  '/business-search',
  '/pulse-search',
  '/place-search',
  '/search-premier',
  '/image-search',
  '/video-search',
  '/design-search',
  '/extract',
  '/embedding',
  '/vl-embedding',
];

// Monitor API operations: [method, path, has a request body]. Value limits the SDK checks locally (lengths, counts)
// are not compared here; the schemas' structure is.
const MONITOR_OPS = [
  ['post', '/monitors', true],
  ['get', '/monitors', false],
  ['get', '/monitors/{id}', false],
  ['patch', '/monitors/{id}', true],
  ['delete', '/monitors/{id}', false],
  ['post', '/monitors/{id}/trigger', false],
  ['get', '/monitors/{id}/runs', false],
  ['get', '/monitors/{id}/runs/{run_id}', false],
  ['get', '/monitors/{id}/events', false],
] as const;

// flattenSchema drops minItems/maxItems; these arrays are checked locally (exactly one input, 1-20 URLs, 1-1000 texts,
// 1-20 VL contents), so compare their bounds too
const CARDINALITY = [
  ['/image-search', 'inputs'],
  ['/video-search', 'inputs'],
  ['/extract', 'urls'],
  ['/embedding', 'input'],
  ['/vl-embedding', 'input.contents'],
] as const;

// The spec states the urls limits (20 URLs, 2048 characters each) and the VL contents limit (at most 20 items) only in
// descriptions, so compare them verbatim
const LIMIT_TEXT = [
  ['/extract', 'urls'],
  ['/vl-embedding', 'input'],
  // "Exactly one of text, image or video" per item is stated only on the item schema
  ['/vl-embedding', 'input.contents[]'],
] as const;

// Value bounds the SDK relies on: the per-URL length bounds it checks, and the timeout range and default its HTTP timeout derives from
const VALUE_BOUNDS = [
  ['/extract', 'urls', 'items', ['minLength', 'maxLength']],
  ['/extract', 'timeout', 'self', ['default', 'minimum', 'maximum']],
] as const;

type Raw = Record<string, unknown>;

function isRaw(v: unknown): v is Raw {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// Take each endpoint's request / response schema ref from paths, so renamed schemas are still followed
function schemaRef(spec: OpenAPI, path: string, side: 'request' | 'response', method = 'post'): string {
  const paths = spec.paths;
  const op = isRaw(paths) && isRaw(paths[path]) ? (paths[path] as Raw)[method] : undefined;
  if (!isRaw(op)) throw new Error(`${path}: ${method.toUpperCase()} operation not found`);
  const holder =
    side === 'request' ? op.requestBody : isRaw(op.responses) ? op.responses['200'] : undefined;
  const content = isRaw(holder) ? holder.content : undefined;
  const json = isRaw(content) ? content['application/json'] : undefined;
  const schema = isRaw(json) ? json.schema : undefined;
  const ref = isRaw(schema) ? schema.$ref : undefined;
  if (typeof ref !== 'string') throw new Error(`${path}: ${side} schema is not a bare $ref`);
  return ref;
}

// Search Agent: the request holds a oneOf (message content) that flattenSchema refuses, so its schemas are
// compared as JSON without descriptions and examples.
const SEARCH_AGENT_REQUEST_SCHEMAS = [
  'SearchAgentRequest',
  'SearchAgentMessage',
  'SearchAgentTextContentBlock',
  'SearchAgentResponseFormat',
];

// Drops annotations from schema nodes (keys under `properties` are field names and stay) and sorts keys.
function stripDocs(node: unknown, names = false): unknown {
  if (Array.isArray(node)) return node.map((n) => stripDocs(n));
  if (!isRaw(node)) return node;
  return Object.fromEntries(
    Object.entries(node)
      .filter(([k]) => names || (k !== 'description' && k !== 'example' && k !== 'examples'))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => [k, stripDocs(v, !names && k === 'properties')]),
  );
}

function searchAgentAll(spec: OpenAPI): Map<string, string> {
  const schemas = (spec.components?.schemas ?? {}) as Raw;
  const out = new Map<string, string>();
  for (const name of SEARCH_AGENT_REQUEST_SCHEMAS) out.set(`schema ${name}`, JSON.stringify(stripDocs(schemas[name]) ?? null));
  const paths = (spec.paths ?? {}) as Record<string, Record<string, Raw>>;
  const post = paths['/v1/agent']?.post;
  out.set('POST /v1/agent refs', JSON.stringify(stripDocs([
    (post?.requestBody as Raw | undefined)?.content,
    ((post?.responses as Raw | undefined)?.['200'] as Raw | undefined)?.content,
  ].map((c) => (isRaw(c) && isRaw(c['application/json']) ? (c['application/json'] as Raw).schema : null)))));
  const get = paths['/v1/agent/{task_id}']?.get;
  out.set('GET /v1/agent/{task_id} request', JSON.stringify(stripDocs({ parameters: get?.parameters ?? null, requestBody: get?.requestBody ?? null })));
  // The rule create() enforces locally (a json_schema schema must be an object) is stated only in prose.
  const format = schemas.SearchAgentResponseFormat as Raw | undefined;
  const schemaProp = ((format?.properties as Raw | undefined)?.schema as Raw | undefined)?.description;
  out.set('SearchAgentResponseFormat.schema description', JSON.stringify(schemaProp ?? null));
  return out;
}

function diffFlat(a: FlatSchema | undefined, b: FlatSchema | undefined, where: string, out: string[]): void {
  if (a === undefined && b === undefined) return;
  if (a === undefined) return void out.push(`${where}: added in live spec (${b?.type})`);
  if (b === undefined) return void out.push(`${where}: removed from live spec (was ${a.type})`);
  if (a.type !== b.type) return void out.push(`${where}: type ${a.type} -> ${b.type}`);
  if (a.nullable !== b.nullable) out.push(`${where}: nullable ${a.nullable} -> ${b.nullable}`);
  const scalarsA = 'scalars' in a ? a.scalars : undefined;
  const scalarsB = 'scalars' in b ? b.scalars : undefined;
  if (JSON.stringify(scalarsA) !== JSON.stringify(scalarsB)) {
    const show = (x: string[] | undefined) => (x ? JSON.stringify(x) : 'none');
    out.push(`${where}: scalar types ${show(scalarsA)} -> ${show(scalarsB)}`);
  }

  if (a.type === 'object' && b.type === 'object') {
    const keys = [...new Set([...Object.keys(a.properties), ...Object.keys(b.properties)])].sort();
    for (const k of keys) diffFlat(a.properties[k], b.properties[k], `${where}.${k}`, out);
    if (a.required.join(',') !== b.required.join(',')) {
      out.push(`${where}: required [${a.required}] -> [${b.required}]`);
    }
  } else if (a.type === 'array' && b.type === 'array') {
    diffFlat(a.items, b.items, `${where}[]`, out);
  } else if (a.type === 'map' && b.type === 'map') {
    diffFlat(a.values, b.values, `${where}{*}`, out);
  } else if (a.type === 'union' && b.type === 'union') {
    if (a.tag !== b.tag) out.push(`${where}: discriminator ${a.tag} -> ${b.tag}`);
    const tags = [...new Set([...Object.keys(a.variants), ...Object.keys(b.variants)])].sort();
    for (const t of tags) diffFlat(a.variants[t], b.variants[t], `${where}{${t}}`, out);
  } else if ('enum' in a || 'enum' in b) {
    const before = 'enum' in a ? a.enum : undefined;
    const after = 'enum' in b ? b.enum : undefined;
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      out.push(`${where}: enum ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
    }
  }
}

type Bounds = { minItems: string; maxItems: string };

// Whether the request schema of an endpoint is compared. Limits are read only then: expand() follows just $ref and allOf,
// so a limit inside an unsupported part would read as removed.
type Compared = (path: string) => boolean;

// A schema node plus every node it pulls in through $ref and allOf, as flattenSchema resolves them
function expand(spec: OpenAPI, node: unknown, stack: readonly string[] = []): Raw[] {
  if (!isRaw(node)) return [];
  const out: Raw[] = [node];
  if (typeof node.$ref === 'string') {
    const name = node.$ref.replace('#/components/schemas/', '');
    if (stack.includes(name)) throw new Error(`$ref cycle at ${[...stack, name].join(' -> ')}`);
    out.push(...expand(spec, spec.components?.schemas?.[name], [...stack, name]));
  }
  if (Array.isArray(node.allOf)) for (const member of node.allOf) out.push(...expand(spec, member, stack));
  return out;
}

// Every node defining a request property (dotted for nested objects), resolved through $ref and allOf
function propertyNodes(spec: OpenAPI, path: string, prop: string): Raw[] {
  let nodes = expand(spec, { $ref: schemaRef(spec, path, 'request') });
  for (const key of prop.split('.')) {
    const defs = nodes.map((n) => (isRaw(n.properties) ? n.properties[key] : undefined)).filter(isRaw);
    if (defs.length === 0) throw new Error(`${path}: request property "${prop}" not found`);
    nodes = defs.flatMap((d) => expand(spec, d));
  }
  return nodes;
}

// minItems / maxItems of a request property ("none" when absent)
function cardinality(spec: OpenAPI, path: string, prop: string): Bounds {
  const nodes = propertyNodes(spec, path, prop);
  const bound = (k: string) => {
    const values = [...new Set(nodes.map((n) => n[k]).filter((v) => typeof v === 'number'))];
    if (values.length > 1) throw new Error(`${path}: conflicting ${k} for "${prop}": ${values.join(', ')}`);
    return values.length === 1 ? String(values[0]) : 'none';
  };
  return { minItems: bound('minItems'), maxItems: bound('maxItems') };
}

function cardinalityAll(spec: OpenAPI, compared: Compared): Map<string, Bounds> {
  return new Map(CARDINALITY.filter(([path]) => compared(path)).map(([path, prop]) => [`${path} request.${prop}`, cardinality(spec, path, prop)]));
}

// The description text(s) of a request property, or of its items with a trailing "[]", joined; "none" when it has none
function limitText(spec: OpenAPI, path: string, prop: string): string {
  const items = prop.endsWith('[]');
  const own = propertyNodes(spec, path, items ? prop.slice(0, -2) : prop);
  const nodes = items ? own.flatMap((n) => expand(spec, n.items)) : own;
  if (items && nodes.length === 0) throw new Error(`${path}: request property "${prop}" has no items`);
  const texts = nodes
    .map((n) => n.description)
    .filter((d): d is string => typeof d === 'string');
  return texts.length === 0 ? 'none' : texts.join(' | ');
}

function limitTextAll(spec: OpenAPI, compared: Compared): Map<string, string> {
  return new Map(LIMIT_TEXT.filter(([path]) => compared(path)).map(([path, prop]) => [`${path} request.${prop}`, limitText(spec, path, prop)]));
}

// Each listed keyword of a request property (or of its items) as JSON, "none" when absent; conflicting values cannot be compared
function valueBoundsAll(spec: OpenAPI, compared: Compared): Map<string, string> {
  const out = new Map<string, string>();
  for (const [path, prop, on, keys] of VALUE_BOUNDS) {
    if (!compared(path)) continue;
    const own = propertyNodes(spec, path, prop);
    const nodes = on === 'items' ? own.flatMap((n) => expand(spec, n.items)) : own;
    if (on === 'items' && nodes.length === 0) throw new Error(`${path}: request property "${prop}" has no items`);
    for (const k of keys) {
      const values = [...new Set(nodes.map((n) => n[k]).filter((v) => v !== undefined).map((v) => JSON.stringify(v)))];
      if (values.length > 1) throw new Error(`${path}: conflicting ${k} for "${prop}": ${values.join(', ')}`);
      out.set(`${path} request.${prop}${on === 'items' ? '[]' : ''}.${k}`, values[0] ?? 'none');
    }
  }
  return out;
}

function diffCardinality(a: Bounds, b: Bounds, where: string, out: string[]): void {
  for (const k of ['minItems', 'maxItems'] as const) {
    if (a[k] !== b[k]) out.push(`${where}: ${k} ${a[k]} -> ${b[k]}`);
  }
}

// An unsupported schema keeps its error, so that it cannot hide drift in the others.
type Flattened = FlatSchema | UnsupportedSchemaError;

function flattenAll(spec: OpenAPI): Map<string, Flattened> {
  const flat = new Map<string, Flattened>();
  const add = (label: string, ref: string, context: FlatContext) => {
    try {
      flat.set(label, flattenSchema(spec, ref, context));
    } catch (err) {
      if (!(err instanceof UnsupportedSchemaError)) throw err;
      flat.set(label, err);
    }
  };
  for (const path of ENDPOINTS) {
    add(`${path} request`, schemaRef(spec, path, 'request'), 'request');
    add(`${path} response`, schemaRef(spec, path, 'response'), 'response');
  }
  for (const [method, path, hasRequest] of MONITOR_OPS) {
    const label = `${method.toUpperCase()} ${path}`;
    // A body added to an operation the SDK calls without one is drift too.
    const paths = spec.paths as Record<string, Record<string, { requestBody?: unknown }>> | undefined;
    if (hasRequest || paths?.[path]?.[method]?.requestBody !== undefined) {
      add(`${label} request`, schemaRef(spec, path, 'request', method), 'request');
    }
    add(`${label} response`, schemaRef(spec, path, 'response', method), 'response');
  }
  add('webhook payload', webhookPayloadRef(spec), 'response');
  // POST /v1/agent answers with a oneOf (task or stream chunk); the SDK reads the task branch only.
  add('POST /v1/agent response', '#/components/schemas/SearchAgentResponse', 'response');
  add('GET /v1/agent/{task_id} response', schemaRef(spec, '/v1/agent/{task_id}', 'response', 'get'), 'response');
  return flat;
}

function diffFlattened(a: FlatSchema | undefined, b: Flattened | undefined, name: string, out: string[]): void {
  if (b instanceof UnsupportedSchemaError) {
    out.push(`${name}: not compared, extend test/contract/flatten.ts before updating the snapshot: ${b.message}`);
  } else {
    diffFlat(a, b, name, out);
  }
}

// The payload schema as the webhook operation names it, so a repointed or removed webhook body is drift.
function webhookPayloadRef(spec: OpenAPI): string {
  const hooks = spec.webhooks as Record<string, { post?: { requestBody?: { content?: Record<string, { schema?: { $ref?: unknown } }> } } }> | undefined;
  const r = hooks?.['monitor.run.completed']?.post?.requestBody?.content?.['application/json']?.schema?.$ref;
  if (typeof r !== 'string') throw new Error('webhooks.monitor.run.completed has no JSON request body $ref');
  return r;
}

// The query parameters of each Monitor GET operation as JSON: names, types, enums, bounds and requiredness.
function monitorQueryAll(spec: OpenAPI): Map<string, string> {
  type Param = { $ref?: string; name?: string; in?: string; required?: boolean; schema?: Record<string, unknown> };
  const paths = spec.paths as Record<string, Record<string, { parameters?: Param[] }>>;
  const shared = (spec.components as { parameters?: Record<string, Param> } | undefined)?.parameters ?? {};
  const out = new Map<string, string>();
  for (const [method, path] of MONITOR_OPS) {
    if (method !== 'get') continue;
    const params = (paths[path]?.[method]?.parameters ?? [])
      .map((p) => (p.$ref ? shared[p.$ref.replace('#/components/parameters/', '')] ?? p : p))
      .filter((p) => p.in === 'query')
      .map((p) => {
        const { type, enum: values, minimum, maximum } = p.schema ?? {};
        return { name: p.name, required: p.required === true, type, enum: values, minimum, maximum };
      })
      .sort((x, y) => String(x.name).localeCompare(String(y.name)));
    out.set(`GET ${path} query`, JSON.stringify(params));
  }
  return out;
}

async function downloadLive(): Promise<OpenAPI> {
  const text = /^https?:\/\//i.test(LIVE_URL)
    ? await fetchText(LIVE_URL)
    : readFileSync(LIVE_URL, 'utf8');
  const parsed: unknown = JSON.parse(text);
  if (!isRaw(parsed)) throw new Error('live spec is not a JSON object');
  return parsed as OpenAPI;
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000), redirect: 'follow' });
  if (!res.ok) throw new Error(`GET ${url} returned HTTP ${res.status}`);
  return await res.text();
}

async function main(): Promise<number> {
  const snapshot = new Map<string, FlatSchema>();
  let live: Map<string, Flattened>;
  let snapshotBounds: Map<string, Bounds>;
  let liveBounds: Map<string, Bounds>;
  let snapshotLimits: Map<string, string>;
  let liveLimits: Map<string, string>;
  let snapshotValues: Map<string, string>;
  let liveValues: Map<string, string>;
  try {
    const spec = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8')) as OpenAPI;
    for (const [name, flat] of flattenAll(spec)) {
      if (flat instanceof UnsupportedSchemaError) throw flat;
      snapshot.set(name, flat);
    }
    snapshotBounds = cardinalityAll(spec, () => true);
    snapshotLimits = limitTextAll(spec, () => true);
    snapshotValues = new Map([...valueBoundsAll(spec, () => true), ...monitorQueryAll(spec), ...searchAgentAll(spec)]);
  } catch (err) {
    console.error(`cannot read the snapshot (${SNAPSHOT_PATH}): ${String(err)}`);
    return 2;
  }
  try {
    const spec = await downloadLive();
    live = flattenAll(spec);
    const compared: Compared = (path) => !(live.get(`${path} request`) instanceof UnsupportedSchemaError);
    liveBounds = cardinalityAll(spec, compared);
    liveLimits = limitTextAll(spec, compared);
    liveValues = new Map([...valueBoundsAll(spec, compared), ...monitorQueryAll(spec), ...searchAgentAll(spec)]);
  } catch (err) {
    console.error(`cannot read the live spec (${LIVE_URL}): ${String(err)}`);
    return 2;
  }

  const differences: string[] = [];
  for (const [name, snap] of snapshot) {
    diffFlattened(snap, live.get(name), name, differences);
  }
  for (const [name, added] of live) {
    if (!snapshot.has(name)) diffFlattened(undefined, added, name, differences);
  }
  // undefined: not read, because the request schema is not compared
  for (const [name, bounds] of snapshotBounds) {
    const after = liveBounds.get(name);
    if (after !== undefined) diffCardinality(bounds, after, name, differences);
  }
  for (const [name, text] of snapshotLimits) {
    const after = liveLimits.get(name);
    if (after !== undefined && text !== after) differences.push(`${name}: description ${JSON.stringify(text)} -> ${JSON.stringify(after)}`);
  }
  for (const [name, value] of snapshotValues) {
    const after = liveValues.get(name);
    if (after !== undefined && value !== after) differences.push(`${name}: ${value} -> ${after}`);
  }
  if (differences.length === 0) {
    console.log(`No drift: ${snapshot.size} request/response schemas match the snapshot.`);
    return 0;
  }
  console.error(`Spec drift in ${differences.length} place(s) (snapshot -> live):`);
  for (const d of differences) console.error(`  ${d}`);
  console.error(
    'Review the change, update testdata/openapi.json by hand, then fix src/schema/*.ts or testdata/known_diffs.json.',
  );
  return 1;
}

// Exit 1 means drift, so an unexpected throw must not fall through to Node's default exit code 1.
try {
  process.exitCode = await main();
} catch (err) {
  console.error(`spec-drift failed unexpectedly: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
  process.exitCode = 2;
}
