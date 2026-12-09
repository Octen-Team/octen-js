// Version-matrix scenarios. Runs inside a temp project that installed the packed tarball,
// @octen.ai/sdk, ai and zod (see scripts/matrix.sh).
// Usage: node run.mjs <search-fixture.json> <extract-fixture.json> <search-agent-fixture-dir>
import { readFileSync } from 'node:fs';
import * as ai from 'ai';
import * as aiTest from 'ai/test';
import { Octen, OctenAuthenticationError } from '@octen.ai/sdk';
import { octenDesignSearch, octenExtract, octenImageSearch, octenSearchAgent, octenWebSearch } from '@octen.ai/ai-sdk-tools';

const fixture = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const extractFixture = JSON.parse(readFileSync(process.argv[3], 'utf8'));
const agentFixture = (name) => JSON.parse(readFileSync(`${process.argv[4]}/${name}.json`, 'utf8')).body;
const installed = (name) =>
  JSON.parse(readFileSync(new URL(`./node_modules/${name}/package.json`, import.meta.url), 'utf8')).version;
const FINAL_TEXT = 'Answer based on the search results.';
const ERROR_REQUEST_ID = 'req-401-matrix';

// The newest MockLanguageModelV* in ai/test is the spec version that release is built around.
const mockName = Object.keys(aiTest)
  .filter((name) => /^MockLanguageModelV\d+$/.test(name))
  .sort((a, b) => Number(b.slice(18)) - Number(a.slice(18)))[0];
const Mock = aiTest[mockName];
const spec = new Mock().specificationVersion;
if (!['v2', 'v3', 'v4'].includes(spec)) throw new Error(`no result format known for ${mockName} (${spec})`);
const stepCount = ai.stepCountIs ?? ai.isStepCount;

// v2 uses a plain finish reason and flat token counts; v3 and v4 nest both.
const finishReason = (reason) => (spec === 'v2' ? reason : { unified: reason, raw: reason });
const usage = () =>
  spec === 'v2'
    ? { inputTokens: 10, outputTokens: 5, totalTokens: 15 }
    : {
        inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 5, text: 5, reasoning: undefined },
      };
const toolCall = { type: 'tool-call', toolCallId: 'call-1', toolName: 'webSearch', input: JSON.stringify({ query: 'x' }) };

function streamOf(parts) {
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}

// Step 1 calls the tool, every later step answers with text. prompts[i] is what call i received.
function mockModel() {
  const prompts = [];
  const model = new Mock({
    doGenerate: async (options) => {
      prompts.push(options.prompt);
      return prompts.length === 1
        ? { content: [toolCall], finishReason: finishReason('tool-calls'), usage: usage(), warnings: [] }
        : { content: [{ type: 'text', text: FINAL_TEXT }], finishReason: finishReason('stop'), usage: usage(), warnings: [] };
    },
    doStream: async (options) => {
      prompts.push(options.prompt);
      const parts =
        prompts.length === 1
          ? [{ type: 'stream-start', warnings: [] }, toolCall, { type: 'finish', finishReason: finishReason('tool-calls'), usage: usage() }]
          : [
              { type: 'stream-start', warnings: [] },
              { type: 'text-start', id: 't1' },
              { type: 'text-delta', id: 't1', delta: FINAL_TEXT },
              { type: 'text-end', id: 't1' },
              { type: 'finish', finishReason: finishReason('stop'), usage: usage() },
            ];
      return { stream: streamOf(parts) };
    },
  });
  return { model, prompts };
}

// kind: 200 replays the fixture, 401 replies with an auth error, conn throws like fetch does when
// the connection is refused, abort hangs until the request's signal aborts.
function fakeFetch(kind) {
  const calls = [];
  let markEntered;
  const entered = new Promise((resolve) => (markEntered = resolve));
  const fetch = async (url, init) => {
    calls.push(String(url));
    markEntered();
    if (kind === 'conn') {
      const cause = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:443'), { code: 'ECONNREFUSED' });
      throw new TypeError('fetch failed', { cause });
    }
    if (kind === 'abort') {
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (signal === undefined || signal === null) {
          setTimeout(() => reject(new Error('no signal reached fetch')), 2000);
          return;
        }
        const fail = () => reject(signal.reason ?? new DOMException('aborted', 'AbortError'));
        if (signal.aborted) fail();
        else signal.addEventListener('abort', fail, { once: true });
      });
    }
    const body = kind === 200 ? fixture : { code: 401, msg: 'invalid api key', request_id: ERROR_REQUEST_ID };
    return new Response(JSON.stringify(body), { status: kind, headers: { 'content-type': 'application/json' } });
  };
  return { fetch, calls, entered };
}

function setup(kind) {
  const { fetch, calls, entered } = fakeFetch(kind);
  // No retries for conn: the SDK would retry a refused connection with backoff, which only slows the run.
  const client = new Octen({ apiKey: 'test-key', fetch, ...(kind === 'conn' ? { maxRetries: 0 } : {}) });
  const webSearch = octenWebSearch({ client });
  // Records what the tool itself threw, which can differ from what generateText rejects with.
  const toolThrew = [];
  const execute = webSearch.execute;
  webSearch.execute = async (...args) => {
    try {
      return await execute(...args);
    } catch (err) {
      toolThrew.push(className(err));
      throw err;
    }
  };
  return { tools: { webSearch }, calls, entered, toolThrew, ...mockModel() };
}

function toolResultIn(prompt) {
  for (const message of prompt ?? []) {
    if (message.role !== 'tool') continue;
    for (const part of message.content) if (part.type === 'tool-result') return part;
  }
  return undefined;
}

function check(failures, ok, message) {
  if (!ok) failures.push(message);
}

function className(err) {
  const ctor = err?.constructor?.name ?? typeof err;
  return typeof err?.name === 'string' && err.name !== ctor ? `${ctor}(${err.name})` : ctor;
}

function describeErr(err) {
  const auth = err instanceof OctenAuthenticationError ? `, requestId=${err.requestId}` : '';
  const status = err?.status === undefined ? '' : `, status=${err.status}`;
  return `${className(err)}${status}${auth}`;
}

// How the error text the next model call received was built from the thrown error.
function textShape(err, fed) {
  const value = fed?.output?.value;
  if (value === err?.message) return 'message';
  if (value === `${err?.name}: ${err?.message}`) return 'name-message';
  return 'other-text';
}

function withTimeout(promise, ms, what) {
  // unref so a finished run does not wait for the timer.
  const timeout = new Promise((_r, reject) => setTimeout(() => reject(new Error(`${what} timed out`)), ms).unref());
  return Promise.race([promise, timeout]);
}

async function scenarioA() {
  const failures = [];
  const s = setup(200);
  const result = await ai.generateText({ model: s.model, tools: s.tools, stopWhen: stepCount(5), prompt: 'q' });
  const fed = toolResultIn(s.prompts[1]);
  check(failures, s.calls.length === 1, `fetch calls ${s.calls.length}, want 1`);
  check(failures, s.prompts.length === 2, `model calls ${s.prompts.length}, want 2`);
  check(failures, fed?.output?.type === 'json', `second call tool-result output type ${fed?.output?.type}, want json`);
  check(failures, fed?.output?.value?.request_id === fixture.request_id, 'second call did not receive the fixture request_id');
  check(failures, result.text === FINAL_TEXT, `final text ${JSON.stringify(result.text)}`);
  return failures;
}

async function scenarioB() {
  const failures = [];
  const s = setup(200);
  const result = ai.streamText({ model: s.model, tools: s.tools, stopWhen: stepCount(5), prompt: 'q' });
  const counts = {};
  const errors = [];
  for await (const part of result.fullStream) {
    counts[part.type] = (counts[part.type] ?? 0) + 1;
    if (part.type === 'error') errors.push(String(part.error));
  }
  const text = await result.text;
  const fed = toolResultIn(s.prompts[1]);
  check(failures, counts['tool-call'] === 1, `tool-call parts ${counts['tool-call'] ?? 0}, want 1`);
  check(failures, counts['tool-result'] === 1, `tool-result parts ${counts['tool-result'] ?? 0}, want 1`);
  check(failures, errors.length === 0, `error parts: ${errors.join('; ')}`);
  check(failures, s.calls.length === 1, `fetch calls ${s.calls.length}, want 1`);
  check(failures, fed?.output?.value?.request_id === fixture.request_id, 'second call did not receive the fixture request_id');
  check(failures, text === FINAL_TEXT, `final text ${JSON.stringify(text)}`);
  return failures;
}

// Observation only: how a failing search surfaces through generateText. The first token is
// `rejects/<class>`, `tool-error/<class>/<textShape>` or `other`; scripts/matrix.sh compares it.
async function scenarioC(kind) {
  const s = setup(kind);
  const controller = new AbortController();
  const pending = ai.generateText({
    model: s.model,
    tools: s.tools,
    stopWhen: stepCount(5),
    prompt: 'q',
    ...(kind === 'abort' ? { abortSignal: controller.signal } : {}),
  });
  pending.catch(() => {});
  if (kind === 'abort') {
    await withTimeout(s.entered, 5000, 'waiting for the search fetch');
    controller.abort();
  }
  let result;
  try {
    result = await withTimeout(pending, 10000, 'generateText');
  } catch (err) {
    return `rejects/${className(err)} (${describeErr(err)}; message ${JSON.stringify(err?.message)}; model calls ${s.prompts.length}, fetch calls ${s.calls.length}; tool threw ${s.toolThrew.join(',') || 'nothing'})`;
  }
  const part = result.steps[0]?.content?.find((p) => p.type === 'tool-error');
  const fed = toolResultIn(s.prompts[1]);
  if (part === undefined || fed === undefined) {
    return `other (no tool-error part or not fed back; model calls ${s.prompts.length})`;
  }
  const value = typeof fed.output?.value === 'string' ? fed.output.value : JSON.stringify(fed.output?.value);
  return `tool-error/${className(part.error)}/${textShape(part.error, fed)} (part.toolName ${part.toolName}, part.error ${describeErr(part.error)}; second call gets output ${fed.output?.type} ${JSON.stringify(value)}; model calls ${s.prompts.length}; tool threw ${s.toolThrew.join(',') || 'nothing'}; final text ${JSON.stringify(result.text)})`;
}

// Same for streamText. The first token joins what fullStream showed: `tool-error/<class>`,
// `error/<class>` and `abort` parts, `throws/<class>` if iterating threw, or `none`.
async function scenarioCStream(kind) {
  const s = setup(kind);
  const controller = new AbortController();
  const seen = [];
  const details = [];
  const consume = (async () => {
    const result = ai.streamText({
      model: s.model,
      tools: s.tools,
      stopWhen: stepCount(5),
      prompt: 'q',
      ...(kind === 'abort' ? { abortSignal: controller.signal } : {}),
    });
    for await (const part of result.fullStream) {
      if (part.type === 'tool-error' || part.type === 'error' || part.type === 'abort') seen.push(part);
      if (part.type === 'tool-error' || part.type === 'error') details.push(describeErr(part.error));
    }
  })();
  consume.catch(() => {});
  if (kind === 'abort') {
    await withTimeout(s.entered, 5000, 'waiting for the search fetch');
    controller.abort();
  }
  let threw;
  try {
    await withTimeout(consume, 10000, 'streamText');
  } catch (err) {
    threw = err;
    details.push(describeErr(err));
  }
  const fed = toolResultIn(s.prompts[1]);
  const tokens = [];
  for (const part of seen) {
    const token =
      part.type === 'tool-error' ? `tool-error/${className(part.error)}/${textShape(part.error, fed)}`
      : part.type === 'error' ? `error/${className(part.error)}`
      : 'abort';
    if (!tokens.includes(token)) tokens.push(token);
  }
  if (threw !== undefined) tokens.push(`throws/${className(threw)}`);
  return `${tokens.join('+') || 'none'} (${details.join('; ') || 'no error parts'}; tool threw ${s.toolThrew.join(',') || 'nothing'}; model calls ${s.prompts.length}; second call gets output ${fed?.output?.type ?? 'nothing'})`;
}

// What the model is shown: the JSON schema each tool hands to the model, and the AI SDK's own input check.
async function scenarioSchema() {
  const failures = [];
  const client = new Octen({ apiKey: 'test-key', fetch: fakeFetch(200).fetch });
  const tools = { webSearch: octenWebSearch({ client }), pinned: octenWebSearch({ client, defaults: { time_range: 'week' } }) };
  const seen = [];
  const model = new Mock({
    doGenerate: async (options) => {
      seen.push(options.tools ?? []);
      return { content: [{ type: 'text', text: FINAL_TEXT }], finishReason: finishReason('stop'), usage: usage(), warnings: [] };
    },
  });
  await ai.generateText({ model, tools, prompt: 'q' });
  const byName = Object.fromEntries((seen[0] ?? []).map((t) => [t.name, t.inputSchema]));
  const keys = (schema) => Object.keys(schema?.properties ?? {}).sort().join(',');
  const required = (schema) => JSON.stringify(schema?.required ?? []);
  check(failures, keys(byName.webSearch) === 'query,time_range', `webSearch properties ${keys(byName.webSearch)}`);
  check(failures, required(byName.webSearch) === '["query"]', `webSearch required ${required(byName.webSearch)}`);
  check(failures, keys(byName.pinned) === 'query', `pinned properties ${keys(byName.pinned)}`);
  check(failures, required(byName.pinned) === '["query"]', `pinned required ${required(byName.pinned)}`);
  const validate = async (value) => (await ai.asSchema(tools.webSearch.inputSchema).validate(value)).success;
  check(failures, (await validate({ query: 'q', time_range: null })) === true, 'time_range null rejected');
  check(failures, (await validate({ query: 'q' })) === true, 'missing time_range rejected');
  check(failures, (await validate({ query: 'q', time_range: 'w' })) === false, "time_range 'w' accepted");
  await extractInput(failures);
  await inputRules(failures);
  return { failures, timeRange: JSON.stringify(byName.webSearch?.properties?.time_range) };
}

// Extract's URL cap: in the JSON schema, in the AI SDK's input check, and in what the model gets back, with no request.
async function extractInput(failures) {
  const http = fakeFetch(200);
  const extract = octenExtract({ client: new Octen({ apiKey: 'test-key', fetch: http.fetch }), maxUrls: 2 });
  const urls = ['https://example.com/1', 'https://example.com/2', 'https://example.com/3'];
  const prompts = [];
  const call = { type: 'tool-call', toolCallId: 'call-x', toolName: 'extract', input: JSON.stringify({ urls }) };
  const model = new Mock({
    doGenerate: async (options) => {
      prompts.push(options);
      return prompts.length === 1
        ? { content: [call], finishReason: finishReason('tool-calls'), usage: usage(), warnings: [] }
        : { content: [{ type: 'text', text: FINAL_TEXT }], finishReason: finishReason('stop'), usage: usage(), warnings: [] };
    },
  });
  await ai.generateText({ model, tools: { extract }, stopWhen: stepCount(2), prompt: 'q' });
  const schema = (prompts[0]?.tools ?? [])[0]?.inputSchema;
  check(failures, Object.keys(schema?.properties ?? {}).sort().join(',') === 'query,urls', 'extract properties');
  check(failures, JSON.stringify(schema?.required) === '["urls"]', 'extract required');
  check(failures, schema?.properties?.urls?.maxItems === 2, `extract maxItems ${schema?.properties?.urls?.maxItems}`);
  const validate = async (value) => (await ai.asSchema(extract.inputSchema).validate(value)).success;
  check(failures, (await validate({ urls: urls.slice(0, 2), query: null })) === true, 'extract 2 URLs rejected');
  check(failures, (await validate({ urls })) === false, 'extract 3 URLs accepted');
  check(failures, (await validate({ urls: [] })) === false, 'extract empty list accepted');
  check(failures, JSON.stringify(prompts[1]?.prompt ?? '').includes('at most 2 URLs'), 'extract cap message not sent to the model');
  check(failures, http.calls.length === 0, `extract sent ${http.calls.length} requests over the cap`);
  // Lengths count code points, as the JSON schema says: an emoji is one character, not two UTF-16 units.
  const emojiUrl = (n) => `https://e.com/${'\u{1F600}'.repeat(n - 14)}`;
  check(failures, (await validate({ urls: [emojiUrl(2048)] })) === true, 'extract URL of 2048 code points rejected');
  check(failures, (await validate({ urls: [emojiUrl(2049)] })) === false, 'extract URL of 2049 code points accepted');
  check(failures, (await validate({ urls: ['u'], query: '\u{1F600}'.repeat(500) })) === true, 'extract query of 500 code points rejected');
  await extractCall(failures);
}

// Image Search takes exactly one of query or image_url, Design Search query or group_id: a call that breaks the rule
// sends no request, and the model gets the rule back in the tool error.
async function inputRules(failures) {
  const http = fakeFetch(200);
  const client = new Octen({ apiKey: 'test-key', fetch: http.fetch });
  const cases = [
    ['image', octenImageSearch({ client }), { query: 'q', image_url: 'https://example.com/a.png' }, 'not both', 'exclude_domains,image_url,include_domains,query'],
    ['image', octenImageSearch({ client }), { query: null }, 'Pass one of `query`', 'exclude_domains,image_url,include_domains,query'],
    ['design', octenDesignSearch({ client }), { query: null }, 'Pass `query` to search', 'group_id,query'],
  ];
  for (const [name, t, input, advice, properties] of cases) {
    // execute repeats the rule, so a spy proves the AI SDK's own input check refused the call first.
    let executed = 0;
    const spied = { ...t, execute: async (...args) => ((executed += 1), await t.execute(...args)) };
    const prompts = [];
    const call = { type: 'tool-call', toolCallId: 'call-r', toolName: name, input: JSON.stringify(input) };
    const model = new Mock({
      doGenerate: async (options) => {
        prompts.push(options);
        return prompts.length === 1
          ? { content: [call], finishReason: finishReason('tool-calls'), usage: usage(), warnings: [] }
          : { content: [{ type: 'text', text: FINAL_TEXT }], finishReason: finishReason('stop'), usage: usage(), warnings: [] };
      },
    });
    await ai.generateText({ model, tools: { [name]: spied }, stopWhen: stepCount(2), prompt: 'q' });
    check(failures, executed === 0, `${name} execute ran ${executed} times for ${JSON.stringify(input)}`);
    const schema = (prompts[0]?.tools ?? [])[0]?.inputSchema;
    check(failures, Object.keys(schema?.properties ?? {}).sort().join(',') === properties, `${name} properties`);
    check(failures, JSON.stringify(schema?.required ?? []) === '[]', `${name} required ${JSON.stringify(schema?.required)}`);
    check(failures, JSON.stringify(prompts[1]?.prompt ?? '').includes(advice), `${name} rule not sent to the model for ${JSON.stringify(input)}`);
  }
  check(failures, http.calls.length === 0, `input rules sent ${http.calls.length} requests`);
  const valid = async (t, value) => (await ai.asSchema(t.inputSchema).validate(value)).success;
  const image = cases[0][1];
  const design = cases[2][1];
  check(failures, (await valid(image, { image_url: 'https://example.com/a.png', query: null })) === true, 'image_url alone rejected');
  check(failures, (await valid(image, { query: '\u{1F600}'.repeat(500) })) === true, 'image query of 500 code points rejected');
  check(failures, (await valid(image, { image_url: 'data:image/png;base64,AAAA' })) === false, 'image data: URI accepted');
  check(failures, (await valid(design, { group_id: 'pg_1', query: null })) === true, 'design group_id alone rejected');
  // The AI SDK's own check rejects these before execute runs (execute repeats the rule for direct callers).
  check(failures, (await valid(image, cases[0][2])) === false, 'image with both inputs accepted');
  check(failures, (await valid(image, cases[1][2])) === false, 'image with no input accepted');
  check(failures, (await valid(design, cases[2][2])) === false, 'design with neither query nor group_id accepted');
}

// An in-cap Extract call: one request to /extract, and the trimmed results reach the next model turn.
async function extractCall(failures) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ path: new URL(String(url)).pathname, body: JSON.parse(String(init?.body ?? '{}')) });
    return new Response(JSON.stringify(extractFixture), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const extract = octenExtract({ client: new Octen({ apiKey: 'test-key', fetch, maxRetries: 0 }), maxUrls: 2 });
  const urls = extractFixture.data.results.map((r) => r.url);
  const prompts = [];
  const call = { type: 'tool-call', toolCallId: 'call-e', toolName: 'extract', input: JSON.stringify({ urls }) };
  const model = new Mock({
    doGenerate: async (options) => {
      prompts.push(options.prompt);
      return prompts.length === 1
        ? { content: [call], finishReason: finishReason('tool-calls'), usage: usage(), warnings: [] }
        : { content: [{ type: 'text', text: FINAL_TEXT }], finishReason: finishReason('stop'), usage: usage(), warnings: [] };
    },
  });
  await ai.generateText({ model, tools: { extract }, stopWhen: stepCount(2), prompt: 'q' });
  check(failures, calls.length === 1 && calls[0].path === '/extract', `extract requests ${JSON.stringify(calls.map((c) => c.path))}`);
  check(failures, JSON.stringify(calls[0]?.body) === JSON.stringify({ urls }), `extract body ${JSON.stringify(calls[0]?.body)}`);
  // The tool result the next model call receives (output type json in ai 5, 6 and 7).
  const part = (prompts[1] ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).find((c) => c.type === 'tool-result');
  const value = part?.output?.value ?? {};
  check(failures, value.request_id === extractFixture.request_id, `extract request_id fed ${value.request_id}`);
  const fed = (value.results ?? []).map((r) => `${r.url} ${r.status} ${r.error_message ?? ''}`.trim());
  const want = extractFixture.data.results.map((r) => `${r.url} ${r.status} ${r.error_message ?? ''}`.trim());
  check(failures, JSON.stringify(fed) === JSON.stringify(want), `extract results fed ${JSON.stringify(fed)}`);
  const page = extractFixture.data.results.find((r) => r.status === 'success');
  const fedPage = (value.results ?? []).find((r) => r.url === page.url);
  check(failures, fedPage?.full_content === page.full_content, `extract full_content fed ${JSON.stringify(fedPage?.full_content)}`);
}

// Search Agent: a fake API whose POST returns the recorded submit and whose GET returns `get` (a fixture body,
// or 'hang' to wait for the request's signal). Real timers: the first status check comes 3 s after the submit.
function agentApi(get) {
  const calls = [];
  let markPosted;
  const posted = new Promise((resolve) => (markPosted = resolve));
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const fetch = async (url, init) => {
    const method = init?.method ?? 'GET';
    calls.push(method);
    if (method === 'POST') {
      markPosted();
      return json(agentFixture('submit'));
    }
    if (get !== 'hang') return json(get);
    return new Promise((_resolve, reject) => {
      const signal = init?.signal;
      const fail = () => reject(signal?.reason ?? new DOMException('aborted', 'AbortError'));
      if (signal?.aborted) fail();
      else signal?.addEventListener('abort', fail, { once: true });
    });
  };
  return { client: new Octen({ apiKey: 'test-key', fetch, maxRetries: 0 }), calls, posted };
}

function agentModel(input) {
  const prompts = [];
  const call = { type: 'tool-call', toolCallId: 'call-a', toolName: 'research', input: JSON.stringify(input) };
  const model = new Mock({
    doGenerate: async (options) => {
      prompts.push(options);
      return prompts.length === 1
        ? { content: [call], finishReason: finishReason('tool-calls'), usage: usage(), warnings: [] }
        : { content: [{ type: 'text', text: FINAL_TEXT }], finishReason: finishReason('stop'), usage: usage(), warnings: [] };
    },
  });
  return { model, prompts };
}

// The all-nullable schema the model gets, a null-filled call through the AI SDK, and an abort while waiting.
async function scenarioAgent() {
  const failures = [];
  const done = agentFixture('get-succeeded');
  const api = agentApi(done);
  const created = [];
  const onTaskCreated = (taskId, info) => created.push({ taskId, info, callsSoFar: api.calls.length });
  const research = octenSearchAgent({ client: api.client, maxWaitSeconds: 30, onTaskCreated });
  const m = agentModel({ query: 'q', task_id: null, previous_task_id: null });
  await ai.generateText({ model: m.model, tools: { research }, stopWhen: stepCount(2), prompt: 'q' });
  const schema = (m.prompts[0]?.tools ?? [])[0]?.inputSchema;
  check(failures, Object.keys(schema?.properties ?? {}).sort().join(',') === 'previous_task_id,query,task_id', 'agent properties');
  check(failures, JSON.stringify(schema?.required ?? []) === '[]', `agent required ${JSON.stringify(schema?.required)}`);
  const valid = async (value) => (await ai.asSchema(research.inputSchema).validate(value)).success;
  check(failures, (await valid({ query: null, task_id: 'agent-1', previous_task_id: null })) === true, 'agent null fields rejected');
  check(failures, api.calls.filter((c) => c === 'POST').length === 1, `agent posts ${api.calls.join(',')}`);
  const fed = toolResultIn(m.prompts[1]?.prompt);
  check(failures, fed?.output?.value?.status === 'succeeded', `agent result fed ${JSON.stringify(fed?.output?.value?.status)}`);
  check(failures, fed?.output?.value?.answer === done.choices[0].message.content, 'agent answer not fed back');
  // What the AI SDK itself passes to execute reaches onTaskCreated, before the first status check.
  const info = created[0]?.info;
  check(failures, created.length === 1 && created[0].taskId === agentFixture('submit').task_id, `agent callbacks ${created.length}`);
  check(failures, info?.toolCallId === 'call-a', `agent toolCallId ${info?.toolCallId}`);
  check(failures, Array.isArray(info?.messages) && info.messages.length > 0, 'agent messages missing');
  check(failures, created[0]?.callsSoFar === 1, `agent callback after ${created[0]?.callsSoFar} calls`);

  // An abort while the tool sleeps before its first status check ends the call at once.
  const waiting = agentApi('hang');
  const controller = new AbortController();
  const m2 = agentModel({ query: 'q' });
  const started = Date.now();
  const pending = ai.generateText({
    model: m2.model,
    tools: { research: octenSearchAgent({ client: waiting.client }) },
    stopWhen: stepCount(2),
    abortSignal: controller.signal,
    prompt: 'q',
  });
  pending.catch(() => {});
  await withTimeout(waiting.posted, 5000, 'waiting for the agent submit');
  controller.abort();
  let rejected = false;
  try {
    await withTimeout(pending, 5000, 'agent generateText');
  } catch {
    rejected = true;
  }
  check(failures, rejected, 'agent abort did not reject generateText');
  check(failures, Date.now() - started < 2500, `agent abort took ${Date.now() - started} ms`);
  check(failures, waiting.calls.join(',') === 'POST', `agent calls after abort ${waiting.calls.join(',')}`);
  return failures;
}

// Observation only: ai 7's per-tool timeout stops the tool, and the model should get a tool error naming the task.
async function scenarioAgentToolTimeout() {
  if (Number(installed('ai').split('.')[0]) < 7) return 'n/a (timeout.toolMs is ai 7 only)';
  const api = agentApi(agentFixture('get-running'));
  const m = agentModel({ query: 'q' });
  const research = octenSearchAgent({ client: api.client, maxWaitSeconds: 60 });
  const result = await withTimeout(
    ai.generateText({ model: m.model, tools: { research }, stopWhen: stepCount(2), timeout: { toolMs: 1000 }, prompt: 'q' }),
    10000,
    'agent toolMs generateText',
  );
  const part = result.steps[0]?.content?.find((p) => p.type === 'tool-error');
  const fed = toolResultIn(m.prompts[1]?.prompt);
  const text = typeof fed?.output?.value === 'string' ? fed.output.value : JSON.stringify(fed?.output?.value);
  const taskId = agentFixture('submit').task_id;
  const posts = api.calls.filter((c) => c === 'POST').length;
  const token =
    part === undefined ? 'no-tool-error' : !text?.includes(taskId) ? 'tool-error/no-task_id' : posts !== 1 ? 'tool-error/resubmitted' : 'tool-error/task_id';
  return `${token} (part.error ${describeErr(part?.error)}; posts ${posts}; fed ${JSON.stringify(text)?.slice(0, 200)})`;
}

// Observation only: what generateText does after a tool-call step when stopWhen is not set.
async function scenarioD() {
  const s = setup(200);
  const result = await ai.generateText({ model: s.model, tools: s.tools, prompt: 'q' });
  const verdict = s.prompts.length === 1 ? 'stops-after-1' : 'continues';
  return `${verdict} (model calls ${s.prompts.length}, fetch calls ${s.calls.length}, toolResults ${result.toolResults.length}, text ${JSON.stringify(result.text)})`;
}

async function attempt(fn) {
  try {
    return await fn();
  } catch (err) {
    return [`threw ${describeErr(err)}: ${err?.message ?? err}`];
  }
}

console.log(`combo: ai@${installed('ai')} zod@${installed('zod')} node@${process.versions.node} mock=${mockName}(${spec})`);
const a = await attempt(scenarioA);
console.log(`A generateText: ${a.length === 0 ? 'PASS' : `FAIL ${a.join('; ')}`}`);
const b = await attempt(scenarioB);
console.log(`B streamText: ${b.length === 0 ? 'PASS' : `FAIL ${b.join('; ')}`}`);
let schemaFailures;
try {
  const { failures, timeRange } = await scenarioSchema();
  schemaFailures = failures;
  console.log(`schema: ${failures.length === 0 ? 'PASS' : `FAIL ${failures.join('; ')}`} (time_range ${timeRange})`);
} catch (err) {
  schemaFailures = [String(err)];
  console.log(`schema: FAIL threw ${describeErr(err)}: ${err?.message ?? err}`);
}
const observe = (promise) => promise.catch((err) => `observe-failed (${err?.message ?? err})`);
for (const [kind, label] of [[401, 'error-behavior'], ['conn', 'conn-error-behavior'], ['abort', 'abort-error-behavior']]) {
  console.log(`${label}: ${await observe(scenarioC(kind))}`);
  console.log(`stream-${label}: ${await observe(scenarioCStream(kind))}`);
}
console.log(`no-stopwhen: ${await observe(scenarioD())}`);
const agent = await attempt(scenarioAgent);
console.log(`agent: ${agent.length === 0 ? 'PASS' : `FAIL ${agent.join('; ')}`}`);
console.log(`agent-tool-timeout: ${await observe(scenarioAgentToolTimeout())}`);
process.exitCode = a.length === 0 && b.length === 0 && schemaFailures.length === 0 && agent.length === 0 ? 0 : 1;
