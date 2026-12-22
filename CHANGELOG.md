# Changelog

## Unreleased

## 0.7.3

Request and response types now follow the public API reference of 2026-12-22 (`testdata/openapi.json`).

### Added

- Extract `include_brand`: pass `{}` to get the brand information detected on each successful page in `results[].brand`: `name`, `color_scheme`, `logo`, `colors`, `fonts` and `confidence`. Detection can take longer, so raise `timeout` accordingly. A successful result without a brand has no `brand`, and `meta.warning` names the URL. `include_brand` accepts only `{}` at the type level, and unknown keys inside it are rejected before sending, as for `include_html`.
- Extract `include_html`: `type` accepts `'sanitized'`, the page's HTML without scripts and script-related content such as inline event handlers.
- Place Search `places.mode` (`'standard'` or `'lite'`) and `places.sort` (`'relevance'` or `'distance'`, nearest first, which requires `latitude` and `longitude`).

### Fixed

- `spec-drift` compares request objects that have no properties, and a live schema it does not support no longer stops it from comparing the others. It still stops when a request property whose limits the SDK checks, such as Extract `urls`, is missing.

## 0.7.2

### Added

- `user_location` (the approximate location of the user) on Web Search, Web Search Premier, Broad Search (`search_options`) and Image Search: `search.search`, `search.searchPremier`, `search.broadSearch` and `imageSearch.search` take the object `placeSearch` takes, with `type`, `city`, `region`, `country` (a two-letter ISO 3166-1 alpha-2 code or a country name) and `timezone`. `type` accepts only `'approximate'` at the type level, and unknown keys inside `user_location` are rejected before sending. Requests that leave it out are unchanged.

## 0.7.1

### Added

- Extract `include_html`: pass `{ type: 'raw' }` (or `{}`, which means the same) to get each successful page's full HTML as fetched in `results[].html.content`. Up to 10 MiB per URL is returned and a request returns at most 50 MiB; a page with no HTML has no `html` and the reason in `meta.warning`. `type` accepts only `'raw'` at the type level, and unknown keys inside `include_html` are rejected before sending, as for `include_links`.

## 0.7.0

### Added

- `searchAgent`, the Search Agent API: `create` (`POST /v1/agent`) submits a task with `messages`, `tier`, `response_format` and `previous_task_id`, and `get` (`GET /v1/agent/{task_id}`) reads it. `create` is retried only on HTTP 429 or a connection error before the request was sent. New types: `SearchAgentCreateParams`, `SearchAgentMessage`, `SearchAgentTextContentBlock`, `SearchAgentResponseFormat`, `SearchAgentResponse` and `SearchAgentTask`.

## 0.6.0

Request and response types now follow the public API reference (OpenAPI snapshot of 2026-12-07).

### Breaking

- `placeSearch.search`: `places.max_reviews` is removed; it is not part of the public API reference. Passing it fails type checking, and in JavaScript raises `OctenValidationError` (`Unknown field "places.max_reviews"`). Use `places.count` to control how many places are returned.
- `monitors.listRuns`: `only_changes` is removed and replaced by `only_changed` (runs with changes, `items_changed` greater than 0) and `only_notified` (runs that met the notify condition and generated events, `items_notified` greater than 0). Passing `only_changes` raises `OctenValidationError`. Until 2026-12-03 the server filtered `only_changes` the way `only_notified` does; since then it treats it as `only_changed`.
- Monitor field changes (`changed{*}.previous` and `.current` on run items, events and webhook payloads) are typed `string | null`: `previous` is `null` on the first run and `current` is `null` when the value couldn't be extracted.

### Added

- `search.businessSearch`: request option `records` (`enable`, default `true`; `count`, 1 to 20, default 5; `sources`, `'edgar'`) and response field `data.records`, passages from SEC filings with `source`, `title`, `url`, `highlight`, `full_content`, `time_published`, `entities` (`type`, `role`, `name`, `identifiers.sec_cik`, `identifiers.stock_ticker`) and `facts`. Records are on by default, so they were already in responses; they are now typed.
- `monitors.update`: `name` accepts `null` (or `''`) to regenerate the name from the updated settings; it is no longer rejected locally.
- `monitors.update`: `type`, which can't be changed. Sending the current type has no effect; a different type fails with code `400100`.
- `monitors.list`: `pause_reason` on each listed monitor.
- `monitors.getRun`: `rule.unknown` on run items, the reason a condition couldn't be evaluated.

## 0.5.0

- New: `monitors`, the Monitor API, with all nine endpoints: `create` (`POST /monitors`), `list` (`GET /monitors`), `get`, `update` (`PATCH`), `delete`, `trigger` (`POST /monitors/{id}/trigger`), `listRuns`, `getRun` and `listEvents`. Request and response types are checked against the public OpenAPI spec; seven differences where the server accepts more than the schema says are recorded in `testdata/known_diffs.json`.
- `MonitorCreateParams` requires `topic` when `type` is `'topic'` and `page` when it is `'page'`.
- `update` sends only the keys you pass: `undefined` leaves a field unchanged, `null` clears the fields the API lets you clear, and `null` for `status`, `name`, `topic`, `page` or `schedule` is rejected locally.
- Local checks for Monitor requests (topic and page settings, URL format and length, counts and lengths from the spec, integer `limit` and `page_no`, ids that are not blank, `.` or `..`) raise `OctenValidationError` before sending. Ids are URL-encoded in the path; an id that is not valid Unicode text (a lone surrogate) raises `OctenValidationError`.
- New: `verifyWebhook({ body, headers, secret })` verifies Monitor webhook signatures (HMAC-SHA256, 300-second timestamp tolerance) with Web Crypto, and throws the new `OctenWebhookVerificationError`. `MonitorWebhookPayload` types the payload.
- Monitor writes (`create`, `update`, `delete`, `trigger`) are retried only on HTTP 429 or a network error before sending, because the API has no idempotency key. The other endpoints keep their retry policy.
- GET and DELETE requests, and a POST without a body, are sent without a body or `content-type`.
- `OctenAPIError` masks webhook signing secrets (`octen_whsec_…`) in its `message` and `body` (values and keys), so an error built from a create or update response that could not be used does not carry the secret into logs.
- A URL with an empty host part, such as `https:///example.com` or `https://\example.com`, is rejected locally: `new URL()` would repair it, but the string sent is the one given.
- `spec-drift` now also covers the Monitor operations and the webhook payload (38 schemas).

## 0.4.0

- New methods: `embedding.create` (`POST /embedding`) and `vlEmbedding.create` (`POST /vl-embedding`), with request and response types checked against the public OpenAPI spec. The names match `octen-py`.
- Local checks: Embedding's `input` must hold 1 to 1000 non-blank strings; VL Embedding's `model` must be non-blank and its `input.contents` must hold 1 to 20 items, each with exactly one non-blank `text`, `image` or `video`. Image and video counts, `dimension` and `fps` are left to the server, as other ranges are.
- Both use the client's default timeout (30 s). A long video can take longer: pass a larger `timeout` for that call.
- `spec-drift` now also covers the two endpoints, including the `input` item limit, the VL contents limit and the one-value-per-item rule of VL content.

## 0.3.1

- No API change: `result_type` (`standard` or `dynamic`) was already accepted by `search.search` and, inside `search_options`, by `search.broadSearch`. This release adds tests that fix its request placement and check it against the live API, and README examples for both methods.
- Version bump only: nothing is sent differently when `result_type` is not set.

## 0.3.0

- New method: `extract.extract` (`POST /extract`), with request and response types checked against the public OpenAPI spec. Results are per URL (`status`, `error_message`, `resolved_mode`), and `meta.usage.successful_by_mode` gives what the call is billed for.
- Local checks for Extract: `urls` must hold 1 to 20 URLs, each a non-blank string of at most 2048 characters. Other ranges are left to the server, as for the other endpoints.
- Extract's default HTTP timeout is its per-URL `timeout` (clamped to 1 to 60 s, default 30) plus 90 s, so 120 s by default; an explicit client `timeout` or a per-request `timeout` takes precedence, as for `broadSearch`. Retries follow the existing policy; the README states what a retry can cost on a per-URL billed call.
- `spec-drift` now covers the eleven endpoints, including the `urls` limits and the per-URL `timeout` default and range of Extract, which the SDK's checks and default HTTP timeout rely on. `page_structure` and `category` are typed nullable, as the spec's descriptions say, and recorded in `testdata/known_diffs.json`.

## 0.2.0

- New methods: `search.searchPremier` (`POST /search-premier`), `imageSearch.search` (`POST /image-search`), `videoSearch.search` (`POST /video-search`, invite-only beta) and `designSearch.search` (`POST /design-search`), with request and response types checked against the public OpenAPI spec.
- Local checks for the new endpoints: Image and Video Search take exactly one input of a type the endpoint accepts (a text input needs `data` and takes no `url`; an image input exactly one of `url` or `data`); Design Search needs a `query` unless `images.group_id` is set.
- `testdata/openapi.json` refreshed (2026-11-21) and `spec-drift` now covers the ten endpoints. The existing six endpoints' schemas are unchanged, and their requests are sent exactly as before.

## 0.1.1

- Documentation: the README comparison with the Python SDK now covers `octen-py` 0.12.0, including its `retry_after_send` option and the `request_sent` field on timeout and connection errors. No code changes.

## 0.1.0

Initial release.

- `Octen` client with `search.search`, `search.broadSearch`, `search.newsSearch`, `search.businessSearch`, `search.pulseSearch` and `placeSearch.search`.
- Request and response types for the six endpoints, checked against the public OpenAPI spec by contract tests.
- Typed error classes (`OctenAPIError` and subclasses, `OctenTimeoutError`, `OctenConnectionError`, `OctenAbortError`, `OctenValidationError`) and `isOctenError()`.
- Automatic retries for 408, 429, 500, 502, 503 and 504, and for network errors that happen before the request is sent; client timeouts, aborts and post-send network errors are not retried.
- An explicit client `timeout` applies to every endpoint, including `broadSearch`; precedence is per-request `timeout`, explicit client `timeout`, then the endpoint default (120 s for `broadSearch`, 30 s otherwise).
- Optional `ClientOptions` and `RequestOptions` fields accept an explicit `undefined` (works with `exactOptionalPropertyTypes`).
- Local checks reject what would otherwise be sent silently rewritten: unknown keys, `NaN`/`Infinity` and `undefined` array items in request bodies, `x-api-key` in `defaultHeaders`/`headers`, timeouts above 2147483647 ms and a `baseURL` with credentials.
- Zero runtime dependencies; ESM, CommonJS and type declarations.
