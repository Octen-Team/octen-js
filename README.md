# @octen.ai/sdk

Official TypeScript SDK for the [Octen](https://docs.octen.ai) search and extract API. Zero runtime dependencies, ships ESM, CommonJS and type declarations.

It covers thirteen endpoints: Web Search, Web Search Premier, Broad Search, News Search, Business Search, Pulse Search, Place Search, Image Search, Video Search (invite-only beta), Design Search, Extract, Embedding and VL Embedding.

- [Install](#install)
- [Quick start](#quick-start)
- [The methods](#the-methods)
- [Request options](#request-options)
- [Client options](#client-options)
- [Errors](#errors)
- [Retries and timeouts](#retries-and-timeouts)
- [Runtimes and browsers](#runtimes-and-browsers)
- [Differences from the Python SDK](#differences-from-the-python-sdk)
- [Integrations](#integrations)
- [Development and releasing](#development-and-releasing)

## Install

```bash
npm install @octen.ai/sdk
```

Requires Node 20 or newer. Create an API key in your Octen account and either pass it as `apiKey` or set the `OCTEN_API_KEY` environment variable.

## Quick start

ESM / TypeScript:

```ts
import Octen from '@octen.ai/sdk'; // or: import { Octen } from '@octen.ai/sdk'

const client = new Octen(); // reads OCTEN_API_KEY; or: new Octen({ apiKey: 'sk-...' })

const res = await client.search.search({ query: 'latest advances in solid-state batteries', count: 5 });
for (const r of res.data?.results ?? []) {
  console.log(r.title, r.url);
}
```

CommonJS: `require()` returns the module object, not the class, so pick the class off it:

```js
const { Octen } = require('@octen.ai/sdk'); // `require('@octen.ai/sdk').default` is the same class

const client = new Octen(); // reads OCTEN_API_KEY
client.search.search({ query: 'hello' }).then((res) => console.log(res.request_id));
```

Responses are the parsed JSON bodies, so field names are snake_case exactly as in the [API reference](https://docs.octen.ai). Response fields are typed as optional (hence the `?.` above) except `request_id` and the `type` of each Business Search entity; the SDK does not check response structure at runtime, and unknown extra fields are passed through untouched.

## The methods

Every method takes the request body as an object and an optional [request options](#request-options) object as the second argument. `query` is required everywhere except Image and Video Search, which take `inputs`, Design Search, where it is optional for a group lookup, and Extract, which takes `urls`. Parameter names match the API reference; the SDK does not rename them.

```ts
// Web Search: POST /search
const web = await client.search.search({
  query: 'rust async runtimes',
  count: 10,
  include_domains: ['github.com'],
  time_range: 'month',
  highlight: { enable: true, max_tokens: 300 },
});
console.log(web.data?.results?.[0]?.highlight);

// result_type: 'standard' (the default) returns results as your parameters specify;
// 'dynamic' returns only relevant results, up to count, and adjusts highlight length per result
const dynamic = await client.search.search({ query: 'rust async runtimes', count: 5, result_type: 'dynamic' });
console.log(dynamic.meta?.result_type, dynamic.data?.results?.length);

// Broad Search: POST /broad-search (rewrites the question and runs several sub-queries)
const broad = await client.search.broadSearch({
  query: 'compare central bank rate decisions this quarter',
  max_queries: 5,
  search_options: { count: 5, language: ['en'], result_type: 'dynamic' }, // applies to every sub-query
});
console.log(broad.data?.queries);
for (const group of broad.data?.search_results ?? []) {
  console.log(group.query, group.results?.length);
}

// News Search: POST /news-search
const news = await client.search.newsSearch({
  query: 'Federal Reserve interest rate decision',
  count: 5,
  time_range: 'week',
  subjects: { enable: true, count: 3, max_sub_news: 5 },
});
console.log(news.data?.subjects?.map((s) => s.name));

// Business Search: POST /business-search (company and person entity cards, and records from SEC filings)
const biz = await client.search.businessSearch({
  query: 'Example Semiconductor quarterly results',
  count: 5,
  entities: { enable: true, count: 2, max_activities: 5, max_news: 5 },
  records: { enable: true, count: 3, sources: ['edgar'] }, // records are on by default (5 per call)
});
for (const r of biz.data?.records ?? []) console.log(r.title, r.url, r.facts?.form);
for (const entity of biz.data?.entities ?? []) {
  switch (entity.type) {
    case 'company':
      console.log('company', entity.name, entity.identifiers?.stock_ticker);
      break;
    case 'person':
      console.log('person', entity.name, entity.current_position);
      break;
    default:
      // the server may add new entity types; they are returned as-is at runtime
      console.log('other entity type', (entity as { type?: string }).type);
  }
}

// Pulse Search: POST /pulse-search (mode: 'lite' returns URL and title only)
const pulse = await client.search.pulseSearch({
  query: 'python list methods',
  mode: 'standard',
  count: 3,
  full_content: { enable: true, max_tokens: 1000 },
});
console.log(pulse.meta?.usage?.billed_mode);

// Place Search: POST /place-search (note: client.placeSearch, not client.search)
const places = await client.placeSearch.search({
  query: 'Korean restaurants',
  places: { count: 5, sort: 'distance' }, // nearest first
  latitude: 37.788,
  longitude: -122.4075,
  radius: 2000, // meters, needs latitude and longitude
});
for (const p of places.data?.places ?? []) {
  console.log(p.name, p.distance, p.rating);
}

// Web Search Premier: POST /search-premier (deeper retrieval and reranking; same body and response as search)
const premier = await client.search.searchPremier({
  query: 'latest guidance on EU AI Act compliance',
  result_type: 'dynamic', // only relevant results, up to count; default 'standard'
  count: 10,
  include_domains: ['europa.eu'],
});
console.log(premier.meta?.result_type, premier.data?.results?.length);

// Image Search: POST /image-search (exactly one input: a text query, or an image as a public URL or base64 data)
const images = await client.imageSearch.search({ inputs: [{ type: 'text', data: 'golden retriever puppy' }], count: 5 });
const similar = await client.imageSearch.search({ inputs: [{ type: 'image', url: 'https://example.com/photo.jpg' }] });
for (const img of images.data?.results ?? []) {
  console.log(img.url, img.source_page, img.width, img.height);
}

// Video Search: POST /video-search (invite-only beta; without beta access the API rejects the call)
const videos = await client.videoSearch.search({ inputs: [{ type: 'text', data: 'how to make fresh pasta' }], count: 5 });
for (const v of videos.data?.results ?? []) {
  console.log(v.title, v.url, v.duration_seconds);
}

// Design Search: POST /design-search (design references as image results, plus web results on the same query)
const design = await client.designSearch.search({
  query: 'SaaS pricing page with three tiers',
  images: { count: 5, snippet: { enable: true, max_tokens: 5000 } },
  web_search: { count: 3 },
});
for (const img of design.data?.images ?? []) {
  console.log(img.type, img.url, img.design_facts, img.snippet?.code?.length);
}
// Page sections and slides carry a group; fetch the whole page or deck in order (no query needed)
const groupId = design.data?.images?.find((img) => img.group)?.group?.group_id;
if (groupId) {
  const deck = await client.designSearch.search({ images: { group_id: groupId, count: 20 } });
  console.log(deck.data?.images?.map((img) => img.group?.position));
}

// Extract: POST /extract (clean page content for 1 to 20 URLs per call; note: client.extract)
const pages = await client.extract.extract({
  urls: ['https://octen.ai/', 'https://docs.octen.ai/api-reference/search'],
  format: 'markdown', // or 'text'
  include_images: true,
  include_links: { max_links: 20 }, // {} uses the server defaults
  include_html: { type: 'raw' }, // each page's HTML in item.html.content; or 'sanitized', without scripts
  include_brand: {}, // each page's brand information in item.brand
});
for (const item of pages.data?.results ?? []) {
  if (item.status === 'success') console.log(item.url, item.resolved_mode, item.title, item.full_content?.length);
  else console.log(item.url, 'failed:', item.error_message);
}
console.log(pages.meta?.usage?.successful_by_mode); // { standard_urls, advanced_urls }: what the call is billed for

// Embedding: POST /embedding (1 to 1000 texts per call)
const emb = await client.embedding.create({
  input: ['What is vector search?', 'Vector databases store embeddings.'],
  model: 'octen-embedding-4b', // or 'octen-embedding-0.6b' / 'octen-embedding-8b'
  dimension: 1024, // optional, up to the model's maximum
  input_type: 'query', // or 'document'
});
for (const r of emb.data?.results ?? []) console.log(r.index, r.embedding?.length);

// VL Embedding: POST /vl-embedding (text, images and a video; one vector per item, or one fused vector)
const vl = await client.vlEmbedding.create({
  model: 'octen-vl-embedding', // or 'octen-vl-embedding-large'
  input: { contents: [{ text: 'Outdoor tent, 3-4 person' }, { image: 'https://example.com/tent.jpg' }] },
  enable_fusion: true, // one vector for all items; false or unset gives one per item
});
console.log(vl.data?.results?.[0]?.type, vl.data?.results?.[0]?.embedding?.length); // 'fusion'
```

`searchPremier` takes the same body as `search` and returns the same response shape. `result_type` works the same on `search`, `searchPremier` and, inside `search_options`, on `broadSearch`; `'standard'` returns results as your parameters specify, while with `'dynamic'` only relevant results come back, so `count` is a maximum (fewer, possibly none, can come back) and `highlight.max_tokens` is a cap that Octen may adjust per result. `user_location`, the approximate location of the user (`type`, `city`, `region`, `country`, `timezone`, as in `placeSearch`), is taken by `search`, `searchPremier` and `imageSearch.search`, and inside `search_options` by `broadSearch`. In Place Search, `places.mode` is `standard` (the default) or `lite`, and `places.sort` is `relevance` (the default) or `distance`, which sorts from nearest to farthest and requires `latitude` and `longitude`. Video Search is an invite-only beta: contact Octen to request access. In Design Search, `images` options apply to the image results and `web_search` options to the web results only; turn off what you do not need with `images: { design_facts: false, snippet: { enable: false } }`, `images: { enable: false }` or `web_search: { enable: false }`. `design_facts` and `group.master` are free-form objects whose keys vary by image.

Extract notes: each URL gets its own result with a `status`, so a call can succeed while some URLs fail (`status: 'failed'` with an `error_message`); failed URLs are not billed. Match results to your input by `url` rather than by position. With `query`, each result carries `highlights` instead of `full_content`. `mode` is `standard` (the default), `advanced` (slower, more expensive, for pages that are hard to reach) or `auto` (picks one per URL); each result's `resolved_mode` is the mode that URL is billed at, and `meta.usage.successful_by_mode` counts them. The body's `timeout` (1 to 60 s, default 30) bounds each URL on the server; it is not the SDK's HTTP timeout, which Extract derives from it (see [Request options](#request-options)). `page_structure` and `category` can be `null` when the server cannot determine them. `include_html` returns each successful page's HTML in `html.content`. `type: 'raw'` (the default; `{}` means the same) returns the HTML as fetched; `'sanitized'` removes scripts and script-related content such as inline event handlers and keeps everything else. Up to 10 MiB is returned per URL, cut from the end beyond that, and a request returns at most 50 MiB of HTML, after which the remaining URLs come back without it; a result without HTML has no `html`, and `meta.warning` names the URL and the reason. `include_brand` takes `{}` and returns the brand information detected on each successful page in `brand`: name, color scheme, logo, colors, fonts and the detection confidence. Detection can take longer, so raise `timeout` accordingly. A successful result without a brand has no `brand`, and `meta.warning` names the URL. HTML and brand information are not billed separately. The response is read into memory whole, so a batch with HTML can be large.

Embedding notes: `data.results[i].index` is the position in `input`. `input_type: 'query'` adds a retrieval prompt (counted in `input_tokens`); use `'document'` or leave it out for the texts you index. Texts longer than 10,000 characters are cut by the server, which says so in `meta.warning`. VL Embedding: `image` takes a public URL or base64 data, `video` a public URL; the server must be able to fetch the URL, otherwise it answers with a 400 (`OctenBadRequestError`). A long video can take longer than the default 30 s timeout: pass a larger `timeout` for that call. Each result's `type` is `vl` or `fusion`.

`BusinessEntity` note: the TypeScript type lists the two variants that exist today, `company` and `person`, so `entity.type === 'company'` narrows the type. The server can add new `type` values at any time and the SDK returns them unchanged at runtime, so always keep a `default` branch like the one above.

### Monitor API

A monitor watches a **topic** (new results for a search query) or up to 10 **pages** (changes to their content) on a schedule, and records an event when something worth knowing changes. Events reach you by webhook, by email, or by reading them with `listEvents`. Each account can have up to 30 monitors.

```ts
const m = await client.monitors.create({
  type: 'topic',
  topic: { query: 'solid-state battery breakthroughs' },
  condition: 'a substantive new development',
  schedule: { interval: '1d' },
});
const id = m.data?.monitor_id as string;

const events = await client.monitors.listEvents(id, { limit: 20 });
for (const e of events.data?.events ?? []) console.log(e.change_status, e.title, e.url);

await client.monitors.update(id, { status: 'paused' }); // stop scheduled runs
await client.monitors.update(id, { status: 'active' }); // resume them
await client.monitors.delete(id); // can't be undone
```

A page monitor takes `page: { urls: [...], output_schema: [...] }` instead of `topic`.

| Method | Endpoint |
|---|---|
| `monitors.create(params)` | `POST /monitors` |
| `monitors.list(params?)` | `GET /monitors` |
| `monitors.get(monitorId)` | `GET /monitors/{id}` |
| `monitors.update(monitorId, params)` | `PATCH /monitors/{id}` |
| `monitors.delete(monitorId)` | `DELETE /monitors/{id}` |
| `monitors.trigger(monitorId)` | `POST /monitors/{id}/trigger` |
| `monitors.listRuns(monitorId, params?)` | `GET /monitors/{id}/runs` |
| `monitors.getRun(monitorId, runId)` | `GET /monitors/{id}/runs/{run_id}` |
| `monitors.listEvents(monitorId, params?)` | `GET /monitors/{id}/events` |

Every method also takes request options as its last argument. List methods return `data.next_cursor`; pass it as `cursor` for the next page.

**`update` sends only what you pass.** A key left out or `undefined` leaves the field unchanged; `null` removes `condition`, `webhook`, `email` or `metadata`, and resets a `topic` sub-field to its default, for example `topic: { include_domains: null }`. `name: null` or `name: ''` regenerates the name from the updated settings. `status`, `topic`, `page` and `schedule` can't be `null`. `webhook: { rotate_secret: true }` rotates the signing secret without changing the URL, and a replacement `schedule` needs `interval` or `cron`. `type` can't be changed: sending the current type has no effect, and a different type fails with code `400100`.

**`listRuns` filters.** `only_changed: true` returns only runs with changes (`items_changed` greater than 0); `only_notified: true` returns only runs that met the notify condition and generated events (`items_notified` greater than 0).

**Writes are not retried after they may have been sent.** `create`, `update`, `delete` and `trigger` are retried only on HTTP 429 or a network error before the request was sent: the API has no idempotency key, so a retried `create` could leave two monitors. After a timeout or a 5xx on one of them, check with `get` or `list` before trying again.

**Local checks** (`OctenValidationError` before sending, with `field` naming the path): `type` is `'topic'` or `'page'` and has its settings; `topic.query` is not blank and is at most 500 characters; `page.urls` has 1 to 10 http(s) URLs of at most 2048 bytes, each with a valid host and no control characters; `output_schema` has at most 20 fields; `name` is at most 256 and `condition` at most 1000 characters; `metadata` has at most 8 pairs, keys up to 16 and values up to 512 characters; `email.to` has 1 to 5 addresses; `webhook.url` is https; `schedule` has `interval` or `cron`, not both; `limit` is an integer from 1 to 100 (1 to 20 for events); `page_no` is an integer from 1 to 10000 and not combined with `cursor`; ids are not blank, `.` or `..`, and are URL-encoded in the path.

**Common error codes** (`OctenAPIError.code`): `409101` a run is still in progress (`trigger`), `409103` the monitor is paused (`trigger`; resume it first), `409102` a concurrent update conflicted (safe to retry yourself), `429101` less than 3 seconds since the last manual trigger, `404101` the monitor does not exist.

**Verifying webhooks.** With a webhook, `create` (or `update` adding one, or rotating the secret) returns `data.webhook.secret` once. Store it and verify each delivery against the **raw** request body:

```ts
import { verifyWebhook, OctenWebhookVerificationError } from '@octen.ai/sdk';

export default {
  async fetch(request: Request, env: { OCTEN_WEBHOOK_SECRET: string }) {
    const body = await request.text();
    try {
      await verifyWebhook({ body, headers: request.headers, secret: env.OCTEN_WEBHOOK_SECRET });
    } catch (err) {
      if (err instanceof OctenWebhookVerificationError) return new Response(null, { status: 401 });
      throw err;
    }
    const payload = JSON.parse(body); // one delivery per run: deduplicate on (monitor_id, run_id)
    return new Response(null, { status: 204 });
  },
};
```

`verifyWebhook` checks `X-Octen-Signature` (HMAC-SHA256) with Web Crypto, so it runs on Node 20+, Deno, Bun and Cloudflare Workers, and rejects an `X-Octen-Timestamp` more than 300 seconds from now (`toleranceSeconds` changes that). It needs no API key. `headers` can be a `Headers` object or a plain object such as Node's `req.headers`. The `MonitorWebhookPayload` type describes the body. In run items and events, the values of `changed` are typed `unknown`: each field's `previous` and `current` can be a string, number or boolean.

### Search Agent API

The Search Agent answers a question with cited sources, as Markdown or as JSON that matches your schema. `create` submits a task and returns its `task_id` right away; `get` reads the task until `status` is `succeeded`, `failed` or `cancelled`.

```ts
const task = await client.searchAgent.create({
  messages: [{ role: 'user', content: 'Who won the 2025 Nobel Prize in Physics?' }],
  tier: 'low',
});
let result = await client.searchAgent.get(task.task_id as string);
while (result.status === 'queued' || result.status === 'running') {
  await new Promise((r) => setTimeout(r, 3000));
  result = await client.searchAgent.get(task.task_id as string);
}
if (result.status === 'succeeded') {
  const message = result.choices?.[0]?.message;
  console.log(message?.content);
  for (const a of message?.annotations ?? []) console.log(a.url_citation?.url);
} else {
  console.log(result.status, result.error);
}
```

- `tier`: `auto` (the API default, billed by actual usage), `low`, `medium` or `high` (more search depth, cost and time in that order).
- `response_format: { type: 'json_schema', schema }` returns the answer as JSON text in `message.content`; `schema` must have a top-level `type: 'object'`.
- `previous_task_id: task.task_id` asks a follow-up in the same conversation.
- `create` is retried only on HTTP 429 or a connection error before the request was sent, since each call starts a new task. An unknown or expired `task_id` fails with `OctenAPIError` status 404.

| Method | Endpoint |
|---|---|
| `searchAgent.create(params)` | `POST /v1/agent` |
| `searchAgent.get(taskId)` | `GET /v1/agent/{task_id}` |

### Local validation

Before sending anything the SDK checks the required input and rejects keys it does not know, at every nesting level (`OctenValidationError`, with the offending path in `field`, for example `highlight.max_token`). It does not check value ranges (for example `count`); out-of-range values come back from the server as a 400 (`OctenBadRequestError`). Keys whose value is `undefined` are treated as not passed. Values that JSON would silently turn into `null` are rejected instead: `NaN` and `Infinity` anywhere, and `undefined` items inside arrays (`field` is then the item's path, for example `include_domains[1]`). `broadSearch`'s `search_options` takes the same keys as `search`, except `query`.

The required input, checked with `field` naming the offending path:

- `query` must be a non-empty string (not only whitespace) for every method except the three below.
- `imageSearch` and `videoSearch`: `inputs` must hold exactly one input (`inputs`), of a type the endpoint takes: `text` or `image` for Image Search, `text` for Video Search (`inputs[0].type`). A `text` input needs a non-empty `data` (`inputs[0].data`) and takes no `url` (`inputs[0].url`); an `image` input needs exactly one of `url` or `data` (base64), not both (`inputs[0]`).
- `designSearch`: `query` must be a non-empty string unless `images.group_id` is set; an empty or blank `group_id` counts as not set (`query`).
- `extract`: `urls` must be an array of 1 to 20 URLs (`urls`), each a non-empty string (not only whitespace) of at most 2048 characters (`urls[1]` names the offending item).
- `embedding.create`: `input` must be an array of 1 to 1000 strings (`input`), none empty or only whitespace (`input[2]` names the offending item). The server would accept a blank item and bill it.
- `vlEmbedding.create`: `model` must be a non-empty string (`model`; its value is checked by the server), and `input.contents` must hold 1 to 20 items (`input.contents`), each with exactly one of `text`, `image` or `video` set to a non-empty string (`input.contents[0]`), as the API reference says.
- `searchAgent.create`: `messages` must be a non-empty array (`messages`), each with a `role` of `system`, `user` or `assistant` (`messages[0].role`) and a `content` that is a string or an array of `{ type: 'text', text }` blocks (`messages[0].content`, `messages[0].content[0].type`); `tier`, if set, must be `auto`, `low`, `medium` or `high` (`tier`); with `response_format.type: 'json_schema'`, `schema` must be an object whose `type` is `'object'` (`response_format.schema`). Other keys inside `content` blocks and inside `schema` are not checked locally.

Other lengths are not checked locally: a `query` over the endpoint's limit (1000 characters for Search, Premier Search and Broad Search, 500 for the other endpoints that take one) comes back as a 400. For Embedding and VL Embedding, a `dimension` above the model's maximum, more than 5 images or more than 1 video, or an `fps` outside 0 to 1 comes back as a 400. For Extract, an out-of-range `include_links.max_links` or `query`, or an unknown `mode`, `format`, `scope` or `include_html.type`, comes back as a 400; the server adjusts an out-of-range `timeout` or `max_age_seconds` to the nearest bound instead. For Place Search, an unknown `places.mode` or `places.sort`, or `places.sort: 'distance'` without `latitude` and `longitude`, comes back as a 400. A `user_location` with an unrecognised `country`, a `timezone` that is not an IANA name, a `type` other than `approximate` or a `city`, `region` or `country` over 100 characters also comes back as a 400.

## Request options

Each method accepts an optional second argument:

| Option | Meaning |
|---|---|
| `timeout` | Milliseconds for each attempt of this call. Precedence: this option, then an explicitly set client `timeout`, then the endpoint default (120 s for Broad Search; for Extract, the body's per-URL `timeout` plus 90 s; 30 s otherwise) |
| `signal` | An `AbortSignal`; aborting rejects with `OctenAbortError` and stops retrying |
| `headers` | Extra headers for this call, as a plain object of strings. Setting `x-api-key` here throws `OctenValidationError`; the key only comes from `apiKey` |

```ts
const ac = new AbortController();
setTimeout(() => ac.abort(), 5_000);
await client.search.search({ query: 'hello' }, { signal: ac.signal, timeout: 10_000 });
```

## Client options

```ts
const client = new Octen({
  apiKey: 'sk-...',          // default: process.env.OCTEN_API_KEY; the constructor throws if neither is set
  baseURL: 'https://api.octen.ai',
  timeout: 60_000,           // ms per attempt; once set it applies to every endpoint, broadSearch and extract included
                             // (unset: 30 s, 120 s for broadSearch, 91 to 150 s for extract)
  maxRetries: 3,             // default 3 (at most 4 requests)
  defaultHeaders: {},        // plain object, sent with every request; must not contain x-api-key
  fetch: customFetch,        // default: the runtime's global fetch
  dangerouslyAllowBrowser: false,
});
```

- `timeout` counts each attempt and includes reading the response body. An explicit client `timeout` applies to every endpoint, Broad Search and Extract included; without one, Broad Search defaults to 120 s (it runs many sub-queries), Extract to its per-URL `timeout` plus 90 s, and every other endpoint to 30 s. A per-request `timeout` beats both.
- Extract's default: the body's `timeout` bounds each URL on the server, and a batch of up to 20 URLs needs headroom beyond it, so the SDK waits the per-URL value (clamped to 1 to 60 s like the server does, 30 s when unset) plus 90 s: 120 s by default, 150 s with `timeout: 60`. A client `timeout` shorter than that (for example 30 s set for the search endpoints) also applies to Extract and can abort it while the server is still working; pass a per-request `timeout` to Extract in that case.
- Only the `x-api-key` header carries credentials. Redirects are never followed (a redirect is reported as an error), so the key cannot be forwarded to another host.
- The `User-Agent` is `octen-js-sdk/<version>`.
- Every optional option accepts an explicit `undefined` and then behaves as if omitted, so `new Octen({ apiKey: process.env.OCTEN_API_KEY })` compiles under `exactOptionalPropertyTypes` and falls back to the environment variable.
- Invalid options (empty key, malformed `baseURL` or one with `user:password@`, a `timeout` that is not greater than 0 or is above 2147483647 ms, negative `maxRetries`, `defaultHeaders` that is not a plain object or sets `x-api-key`, and so on) throw `OctenValidationError` from the constructor, with `field` naming the option.

## Errors

Every error the SDK throws extends `OctenError`. API errors (`OctenAPIError` and its subclasses) are decided from the HTTP status:

| Situation | Class |
|---|---|
| 401 | `OctenAuthenticationError` |
| 403 (no permission, insufficient balance) | `OctenPermissionDeniedError` |
| 400, 422 | `OctenBadRequestError` |
| 429 (retries used up, or `Retry-After` above 60 s) | `OctenRateLimitError`, has `retryAfter` |
| 5xx (500/502/503/504 once retries are used up, or a 503 whose `Retry-After` is above 60 s; other 5xx at once) | `OctenServerError` |
| Any other non-2xx; a 2xx that is not a usable result (see below) | `OctenAPIError` |
| Client timeout (`timeout`) | `OctenTimeoutError` |
| Network error | `OctenConnectionError` (the message includes the cause, such as `ECONNREFUSED`; the original error is in `cause`) |
| Aborted through `signal` | `OctenAbortError` |
| Rejected by the SDK before sending | `OctenValidationError` (has `field`) |

A 2xx response counts as a failure when the body is not a non-empty JSON object (HTML, an array, `{}`, an empty body) or when it carries a numeric `code` other than 0.

```ts
import { OctenAPIError, OctenRateLimitError, isOctenError } from '@octen.ai/sdk';

try {
  await client.search.search({ query: 'hello' });
} catch (err) {
  if (err instanceof OctenRateLimitError) {
    console.log('slow down, retry after', err.retryAfter, 'seconds'); // number | null
  }
  if (err instanceof OctenAPIError) {
    // status: HTTP status; code: the body's numeric `code` or null;
    // requestId: x-request-id header, else the body's request_id (string | null);
    // body: the parsed JSON, or the raw text when it is not JSON
    console.error(err.status, err.code, err.requestId, err.message);
  } else if (isOctenError(err)) {
    console.error(err.name, err.message); // timeout, connection, abort or validation error
  } else {
    throw err;
  }
}
```

Prefer `isOctenError()` over `instanceof OctenError` when a process may load both the ESM and the CommonJS build of the package: with two copies of the classes `instanceof` fails, while the marker that `isOctenError` checks works across copies. `instanceof` against a subclass has the same limit, so in that situation branch on `err.name` instead.

The message is taken from the response body's `msg`, `message`, `detail` or `error` field (the first non-empty string, in that order; when `error` is an object, the same keys are searched inside it, recursively), else the first 500 characters of the body, else `HTTP <status>`. A redirect (3xx) instead gets a message saying that redirects are not followed and to check `baseURL`. Quote `requestId` when contacting support.

## Retries and timeouts

**Retried automatically** (up to `maxRetries` times, default 3):

- HTTP 408, 429, 500, 502, 503 and 504.
- Network errors that happen before the request is sent: on Node, errors whose `cause.code` is `ECONNREFUSED`, `ENOTFOUND` or `EAI_AGAIN`.

**Waiting between attempts:** `1 s * 2^(n-1)` before retry `n`, plus up to 25% random jitter, at most 60 s. A `Retry-After` header (seconds or an HTTP date) is honoured on 429 and 503 only; if it asks for more than 60 s the SDK stops and throws at once. Only `OctenRateLimitError` (429) has `retryAfter`, the requested wait in seconds (rounded up); a 503 that gives up this way throws `OctenServerError`, which has no `retryAfter`.

**Not retried:**

- A client timeout (`OctenTimeoutError`). The server may have finished and billed the request by then, so a blind retry could bill twice. The caller decides whether to resend.
- Aborts through `signal` (`OctenAbortError`): the SDK stops immediately.
- Network errors after the request was sent (a connection reset mid-response, an edge gateway recycling the connection) and any network error the SDK cannot classify as "before sending". On Bun, Deno and Cloudflare Workers `fetch` only throws a plain `TypeError`, so network errors are never retried there.
- Other 4xx statuses.
- For Monitor writes (`create`, `update`, `delete`, `trigger`), a 408 or 5xx: only a 429 or a network error before sending is retried. See [Monitor API](#monitor-api).

**Known residual risk of double billing.** There are no idempotency keys yet, so two situations can bill a request twice or bill a request that looked like it failed:

1. An edge gateway or load balancer returns 408, 502, 503 or 504 after the backend already succeeded; the retry then runs and is billed again. With the default `maxRetries: 3` this can happen on every retry, so one call can be billed up to 4 times.
2. The server records the billing event but fails while writing the response (for example the connection is recycled mid-response). You see a network error, the SDK does not retry it, but the call was billed.

Extract follows the same policy and is billed per successful URL, so in the first case each retry can bill again every URL that succeeded: with the default `maxRetries: 3`, up to 4 times per URL, so a batch of 20 URLs at the `advanced` rate can be billed up to 80 times. Pre-send network errors are also retried, but those requests never reached the server and are not billed.

For billing-sensitive jobs, set `maxRetries: 0` and handle retries yourself. Server-side idempotency keys are the proper fix and are not available yet.

## Runtimes and browsers

- **Node 20+** is the supported runtime, and the only one tested in CI (Node 20, 22 and 24).
- The SDK only needs a global `fetch` (or the `fetch` option), so it is expected to work on Bun, Deno, Vercel Edge and Cloudflare Workers, but these are **not tested** here. `OCTEN_API_KEY` is read only if `process.env` exists and is accessible, so on those runtimes pass `apiKey` explicitly.
- **Not for browsers.** An API key in front-end code is visible to everyone who opens the page. When the SDK detects a browser (both `window` and `document` exist) the constructor throws `OctenValidationError` unless you pass `dangerouslyAllowBrowser: true`. Call Octen from your server instead, and only use the flag if you accept the exposure (for example a throwaway key).

## Differences from the Python SDK

Compared with `octen-py` 0.13.1:

| Area | `octen-py` | `@octen.ai/sdk` |
|---|---|---|
| Parameter validation | Checks value ranges (such as `count`) locally | Checks only the required input (`query`, `inputs` or `urls`) and unknown keys; ranges are checked by the server (400) |
| Unknown keys in nested request objects | Top level rejected, nested `highlight` / `full_content` allowed | Rejected at every level |
| Client timeout | Retried by default; with `retry_after_send=False` raised at once, except connect and pool timeouts, which never reached the server and are always retried | Never retried (`OctenTimeoutError`) |
| `Retry-After` | 429 only | 429 and 503; above 60 s no retry |
| Network errors | Retried by default; with `retry_after_send=False` only errors before the request is sent (connect failures) are retried | Only errors before the request is sent (`ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`); a connection dropped after sending is never retried |
| Opting out of re-sending after send | Keyword-only client option `retry_after_send` (default `True`) | No option; never re-sends after a timeout, an abort or a connection dropped after sending |
| `request_sent` on errors | `OctenTimeoutError` and `OctenConnectionError` carry `request_sent` (`False`, `True` or `None`) | Not exposed |
| 2xx responses | Checks only the top-level fields each endpoint's model requires (always a `data` object); the contents of `data` are returned as plain dicts, not validated | Judged only by the rules under [Errors](#errors) |
| Error classes | Dedicated classes for 401 and 429 | Also 403, 400/422 and 5xx subclasses |
| Auth headers | `x-api-key` and `Authorization: Bearer` | `x-api-key` only |
| Deprecated `topic` parameter | Still present | Not exposed |
| Image Search input | `query=` or `image_url=` (or raw `inputs`); also the deprecated `topic` and `html_snippet` | Raw `inputs` only, as in the API reference; no `topic` or `html_snippet` |
| Video Search input | `query=` | Raw `inputs` |
| Broad Search timeout | 30 s like every endpoint | 120 s, separate default, unless a client `timeout` is set explicitly |
| Extract call | `client.extract.extract(urls=[...], ...)` with keyword arguments, plus `simple_extract(url)` | `client.extract.extract({ urls: [...], ... })` with the request body as in the API reference; no single-URL shortcut |
| Extract local checks | `urls` (1 to 20, each non-empty and at most 2048 characters), `query` length, `timeout` (1 to 60), `max_age_seconds` (not negative), `include_links.max_links` (1 to 1000) and the `mode`, `format` and `scope` values | `urls` only (1 to 20, each non-blank and at most 2048 characters); the rest is left to the server, which rejects or adjusts it as described above |
| Extract HTTP timeout | The client's timeout (30 s by default) unless `request_timeout=` is passed; the docs suggest raising it for `advanced` / `auto` | Derived from the per-URL `timeout`: 120 s by default, 150 s with `timeout: 60`, unless a client or per-request `timeout` is set |
| Extract response | `items` parses each result into a model (and raises on a malformed row); helpers such as `successful_by_mode`, `standard_urls`, `advanced_urls` | The parsed JSON body, typed; read `data.results` and `meta.usage` directly |
| Embedding call | `client.embedding.create(input=..., ...)` takes a single string or a list; also accepts `truncation`, which is not in the API reference and which the server ignores (sent only when passed); helpers `embed_query`, `embed_documents` and `get_embeddings()` | `client.embedding.create({ input: [...], ... })` with the request body as in the API reference; `input` is always an array; no helpers |
| Embedding local checks | Non-blank items, the `model` and `input_type` values, `dimension` at least 1 | `input` only (1 to 1000 non-blank items) |
| VL Embedding call | `client.vl_embedding.create(model=..., contents=[...], ...)`, with `contents` at the top level | `client.vlEmbedding.create({ model, input: { contents: [...] }, ... })` as in the API reference |
| VL Embedding local checks | One of text, image or video per item, 1 to 20 items, at most 5 images and 1 video, the `model` value, `dimension` against the model's maximum, `fps` 0 to 1 | A non-blank `model` and the items (1 to 20, each with exactly one non-blank text, image or video); the model name, counts and ranges are checked by the server |
| VL result `type` | `vl` or `fusion`; any other value fails validation | Returned as given |
| Search Agent call | `client.search_agent.create(messages, tier=..., response_format=..., previous_task_id=...)` with keyword arguments; `get(task_id)` returns a model | `client.searchAgent.create({ messages, tier, response_format, previous_task_id })` with the request body as in the API reference; `get(taskId)` returns the parsed JSON, typed |

## Integrations

- [`@octen.ai/ai-sdk-tools`](integrations/ai-sdk-tools): Octen search tools for the Vercel AI SDK (`generateText` and `streamText`), built on this SDK.
- [`@octen.ai/opencode-plugin`](integrations/opencode-plugin): Octen tools for OpenCode. It connects OpenCode to the hosted Octen MCP server and does not use this SDK.
- [`@octen.ai/pi-extension`](integrations/pi-extension): Octen tools for the Pi coding agent, connected the same way.
- [Devin plugin](integrations/devin-plugin): Octen tools for Devin, connected the same way. It is installed with `devin plugins install`, not from npm.
- [Kiro power](integrations/kiro-power): Octen tools for Kiro, connected the same way. It is installed as a Kiro power, not from npm.

## Development and releasing

```bash
npm ci
npm run typecheck && npm test && npm run build
npm run test:e2e     # builds dist, runs real-socket fault injection and a packed-tarball smoke test
OCTEN_LIVE=1 OCTEN_API_KEY=... npm run test:live   # real, billed calls
OCTEN_LIVE=1 OCTEN_LIVE_VIDEO=1 OCTEN_API_KEY=... npm run test:live   # also Video Search; the key needs beta access
npm run spec-drift   # compares the live OpenAPI spec with testdata/openapi.json
```

`testdata/openapi.json` is a snapshot of the public OpenAPI spec that the contract tests compare against; see `testdata/README.md`. A weekly workflow (`spec-drift.yml`) fails when the thirteen endpoints' schemas change upstream; it never rewrites the snapshot.

**Releasing.** The version lives in two places, `package.json` and `src/version.ts` (a smoke test fails if they differ), so a release bumps both. To release: bump both, add a `CHANGELOG.md` entry, merge to `main`, then push a `v<version>` tag. `release.yml` refuses prerelease versions (a `-` in the version) and tags that are not on `main`, checks that the tag equals both versions, type-checks, tests, builds, runs `test:e2e` and publishes with npm provenance through OIDC trusted publishing (no token stored). `prepublishOnly` also runs typecheck, tests and build before any `npm publish`.

**First publish (once, by hand).** Trusted publishing can only be configured on a package that already exists, so a maintainer of the `@octen.ai` npm organization publishes the first version:

1. Check out a clean copy of the `main` merge commit that carries the release (`git status` shows nothing).
2. `npm ci`
3. `npm run typecheck && npm test && npm run test:e2e`
4. `npm pack --dry-run` and inspect the list: only `dist/`, `README.md`, `LICENSE`, `CHANGELOG.md` and `package.json`.
5. `npm publish --access public`, logged in (`npm whoami`) as an organization member with publish rights.
6. On npmjs.com, in the package settings, add a trusted publisher: GitHub Actions, repository `Octen-Team/octen-js`, workflow `release.yml`. Every later version is released by pushing its tag. Pushing a tag for the hand-published version would make `release.yml` fail at publish, since that version already exists.

## License

MIT
