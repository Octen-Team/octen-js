# Changelog

## 0.5.2

### Added

- `octenImageSearch`: the `userLocation` option, the approximate location of the user (`city`, `region`, `country`, `timezone`). It is sent as `user_location` with `type: 'approximate'`; blank fields are left out, the object is copied when the tool is built, and any other key, `type` included, throws `OctenValidationError`. The model never sees it.
- `octenImageSearch`: on a call by `image_url`, a 400 carrying the API's fixed user-location message keeps that message after the status and request id, instead of only the fixed text.
- README: how to set `user_location` in `defaults` for Web, Web Search Premier and Broad Search (inside `search_options`).

### Changed

- The dependency range for `@octen.ai/sdk` is now `^0.7.2`, the first SDK release that sends `user_location` on Web Search, Premier, Broad Search and Image Search. A `client` you pass must come from 0.7.2 or later for `user_location` to be sent.

## 0.5.1

### Changed

- `octenImageSearch`: the `count` option accepts 1 to 30 (was 1 to 10), matching the API reference. A value outside that range still throws `OctenValidationError` when the tool is built.

## 0.5.0

### Added

- `octenSearchAgent`: the Octen Search Agent as a tool. The model sends a research question as `query`; the tool submits a task, waits for it inside the same call (up to `maxWaitSeconds`, 180 by default) and returns the answer with its sources. A task still running at the end of the wait comes back with its `task_id`, and the model calls the tool again with `task_id` to keep waiting; a `task_id` in the input always means "keep waiting", so a repeated question does not start a second billed task. `previous_task_id` with `query` asks a follow-up. You choose `tier` (`auto` by default, as in the API, billed by actual usage; the model cannot change it) and `responseFormat`, and `onTaskCreated` gives you each task id as soon as it exists, so a result can be recovered after an abort. The tool does not take `timeout`, sets each request's timeout itself, and never resubmits a task on its own. See the README's Search Agent section.

### Breaking

- The dependency range for `@octen.ai/sdk` is now `^0.7.0`, the first SDK release with the Search Agent API. A project that resolved SDK 0.3.x to 0.5.x for the tools now runs all of them on 0.7.x, which includes the 0.6.0 change described under 0.4.0 below (`places.max_reviews` is gone). This is a minor release, not a patch, so `^0.4.x` installs do not pick it up on their own.
- If your app also depends on `@octen.ai/sdk` 0.3.x to 0.6.x directly, npm installs a second copy of the SDK for the tools. Errors from the tools then fail `instanceof OctenAPIError` or `instanceof OctenError` against your copy's classes, and a `client` built from your copy cannot be passed to `octenSearchAgent`. Upgrade your direct dependency to `^0.7.0`, or check errors with `isOctenError` and `name` or `status`; the README examples now do the latter.

## 0.4.1

- No tool or API change: the dependency range for `@octen.ai/sdk` now also accepts 0.7.x (`^0.3.0 || ^0.4.0 || ^0.5.0 || ^0.6.0 || ^0.7.0`), so installing it next to `@octen.ai/sdk` 0.7.0 shares one copy of the SDK. SDK 0.7.0 only adds the Search Agent API, which the tools do not use.

## 0.4.0

### Breaking

- The dependency range for `@octen.ai/sdk` now also accepts 0.6.x (`^0.3.0 || ^0.4.0 || ^0.5.0 || ^0.6.0`). `@octen.ai/sdk` 0.6.0 removes `places.max_reviews` because it is not part of the public API reference, so with SDK 0.6.x a `defaults` or tool input that sets it no longer type-checks and is rejected before sending. Remove it before upgrading; `places.count` is the place option to use. This is a minor release, not a patch, so `^0.3.x` installs do not pick up SDK 0.6.x on their own.

### Changed

- No tool change otherwise: the tools use the same SDK methods and send the same requests as before. The README example that set `places.max_reviews` is removed.

## 0.3.3

- No tool or API change: the dependency range for `@octen.ai/sdk` now also accepts 0.5.x (`^0.3.0 || ^0.4.0 || ^0.5.0`), so installing it next to `@octen.ai/sdk` 0.5.0 shares one copy of the SDK. The tools use the same SDK methods as before.

## 0.3.2

- No tool or API change: the dependency range for `@octen.ai/sdk` now also accepts 0.4.x (`^0.3.0 || ^0.4.0`), so installing it next to `@octen.ai/sdk` 0.4.0 shares one copy of the SDK. The tools use the same SDK methods as before.
- The tool factories accept any `client` that has the SDK methods they call, so a client from a different SDK version than the tools' own copy (for example an app on 0.3.x while the tools resolve 0.4.x) type-checks. The exported option types (`OctenToolOptions`, `OctenExtractOptions`, `OctenImageSearchOptions`, `OctenDesignSearchOptions`) take the client type as an optional last parameter that defaults to `Octen`, so existing annotations keep the full client; pass your own `Octen` type there when the app uses another SDK version.

## 0.3.1

- No tool or API change: `result_type` (`standard` or `dynamic`) was already accepted through `defaults` by `octenWebSearch` (top level) and `octenBroadSearch` (inside `search_options`). This release adds tests and type checks for it and documents it in the README. The model still never sees it.
- Version bump only: requests are the same as in 0.3.0 when `result_type` is not set. The dependency range for `@octen.ai/sdk` stays `^0.3.0`.

## 0.3.0

- New tool `octenImageSearch` for `POST /image-search`: finds images by a text query or by a reference image. The model passes exactly one of `query` (1 to 500 characters) or `image_url` (a public https URL with a domain name, not an IP address, as the API requires), and may pass `include_domains` and `exclude_domains` (up to 10 each). A call with both inputs or neither, or with an `image_url` that is not an https URL with a domain name (no IP address) written with `//` and a non-empty authority (ASCII-only userinfo; host ASCII limited to unreserved and sub-delim characters), well-formed percent escapes everywhere except the query and, in the host, only `%25` or non-ASCII bytes (internationalized host names are accepted; no backslash, quotes or angle brackets) or that contains ASCII whitespace or an ASCII control character, is refused without a request, and an accepted URL is sent exactly as given; base64 image data is not offered to the model. HTTP 413 and 415 come back as an `OctenAPIError` (same status and request id) on a call by `image_url`, whose message tells the model to try a smaller image or a supported format (a text-query call gets the error unchanged); on a call by `image_url`, every API error is rethrown as the same class with the same status, request id and `retryAfter`, but with a fixed message, a `null` body and no cause, so this package's own errors expose no copy of a signed URL (AI SDK telemetry or your own logging can still record the tool input); a connection error or client timeout on such a call is rethrown as the same class with a fixed message and no cause, and an abort is unchanged; errors on a text query are thrown unchanged. A direct `execute` call runs the same input check as the model's input schema. Named options set when the tool is built and checked then, with `OctenValidationError` for a value out of range: `count` (1 to 10), `safesearch` (`off` or `strict`), and `includeDomains` and `excludeDomains`, each of which pins that filter and removes it from the model's schema. Unknown options and lists with empty slots throw. Unset options are not sent. Results keep `title`, `url`, `source_page`, `description`, `width`, `height` and `thumbnail`. New public types `OctenImageSearchOptions`, `ImageSearchInput`, `ImageSearchToolResult` and `ModelImageResult`.
- New tool `octenDesignSearch` for `POST /design-search`: finds design references (screenshots of web pages, page sections, app screens and slides) with their design values and reusable HTML code, plus web results on the same query. The model passes `query` (1 to 500 characters), `group_id` (at most 127 characters; the `group.group_id` of an earlier image result, which returns up to `images.count` of that page's or deck's images, 5 by default, in group order) or both; a call with neither is refused without a request. Every other request field is a named option grouped as `images` (`enable`, `count`, `designFacts`, `snippet`) and `webSearch` (`enable`, `count`, `highlight`, `fullContent`, `includeDomains`, `excludeDomains`, `language`, `timeBasis`, `timeRange`, `startTime`, `endTime`), checked when the tool is built; unknown keys at any level and lists with empty slots are rejected, `webSearch.language: []` means no language filter and is not sent, `startTime` and `endTime` must be RFC 3339 date-times with every field in range and in order, turning off both images and web results is rejected, and unset options are not sent. The default description leaves out design values, code or web results when you turn them off; with images off it describes a web search, and `group_id` leaves the model's schema while `query` becomes required. Images keep their `group`, `design_facts` and `snippet`; web results are trimmed like those of the other tools. New public types `OctenDesignSearchOptions`, `DesignSearchInput`, `DesignSearchToolResult`, `ModelDesignImage` and `ModelDesignGroup`.
- Still requires `@octen.ai/sdk` `^0.3.0`; Image Search and Design Search have been in the SDK since 0.2.0.
- The eight existing tools send the same requests and return the same results as in 0.2.0.

## 0.2.0

- New tool `octenWebSearchPremier` for `POST /search-premier`: deeper retrieval and reranking than Web Search, with the same parameters and response. It is built like `octenWebSearch`: the model supplies `query` and an optional `time_range`, every other request field (`count`, `highlight`, `full_content`, `result_type`, domain and language filters and so on) is set through `defaults`, and pinning `time_range` removes it from the model's schema. The built-in defaults are `count: 5` and `highlight: { enable: true, max_tokens: 300 }`, and results are trimmed to the same web result fields. New public types `WebSearchPremierInput` and `WebSearchPremierToolResult`.
- New tool `octenExtract` for `POST /extract`: reads web pages by URL and returns their clean content. The model supplies `urls` (1 to `maxUrls` per call, each at most 2048 characters) and an optional `query` (1 to 500 characters), which returns ranked `highlights` instead of the full content. Everything else is a named option set when the tool is built and checked then, with `OctenValidationError` for a value out of range: `maxUrls` (1 to 20, default 5), `mode`, `format`, `maxAgeSeconds`, `urlTimeout` (the API's per-URL `timeout`), `includeImages`, `includeVideos`, `includeAudio` and `includeLinks`. Unset options are not sent. More URLs than `maxUrls`, or none, are refused without a request. Results keep one item per URL, failures included with their `error_message`, and the default description tells the model to match them to its URLs by `url`. Without a `timeout` or `client`, the SDK's Extract default HTTP timeout applies (the per-URL timeout plus 90 s). New public types `OctenExtractOptions`, `ExtractInput`, `ExtractToolResult`, `ModelExtractResult`, `ModelClassification` and `ModelLink`.
- Requires `@octen.ai/sdk` 0.3.0 or later (dependency range `^0.3.0`): 0.2.0 is the first SDK release with `searchPremier` and 0.3.0 the first with `extract`. If your project pins an older `@octen.ai/sdk`, upgrade it to 0.3.x so a single SDK copy is installed and a `client` you create still type-checks when passed to the tools.
- The six existing tools send the same requests and return the same results as in 0.1.2.

## 0.1.2

- Accepts `@octen.ai/sdk` 0.2.x as well as 0.1.x (dependency range `^0.1.0 || ^0.2.0`), so installing it next to `@octen.ai/sdk` 0.2.0 keeps a single SDK copy and a `client` you create type-checks when passed to the tools. No tool behavior changes.

## 0.1.1

- Documented the Node requirement for loading the package with `require()` (CommonJS) together with `ai` 7: Node 20.19 or later, or Node 22.12 or later. The ESM build still works on Node 20 and later.
- Added tests that type-check the published declarations against invalid options: `client` combined with a client option, and `query` in `defaults`.
- Documentation: a malformed list in a response (a list field that is neither missing nor an array) makes the tool throw an `Error` that names the field. This was already the behavior in 0.1.0.

## 0.1.0

Initial release.

- `octenWebSearch`, `octenBroadSearch`, `octenNewsSearch`, `octenBusinessSearch`, `octenPlaceSearch` and `octenPulseSearch`: one AI SDK tool for each Octen search endpoint, built on `@octen.ai/sdk`.
- The model only supplies `query` (plus `time_range` for Web and News). Request parameters you pin through `defaults` are removed from the model's input schema and take precedence over the tool's built-in defaults.
- Results are trimmed to the fields a model can use and carry the `request_id`, plus the API's `warning` when it is non-empty. Every list field is always present, Place `results` included. Full content is off unless you enable it.
- The model may send `time_range: null`, which means no time filter.
- SDK errors propagate unchanged, and the AI SDK `abortSignal` is passed to the SDK as `signal`.
- Public types: `OctenToolOptions` (passing `client` together with a client option is a type error), `ModelWebResult`, `ModelEntity` with its `ModelCompany` and `ModelPerson` members, `ModelPlace`, `TimeRange`, and the input and result type of each tool.
- Peer dependencies: `ai` `^5.0.0 || ^6.0.0 || ^7.0.0` and `zod` `^3.25.76 || ^4.1.8`; Node 20 or newer. Verified by the version matrix (`scripts/matrix.sh`): `ai` 5.0.291, 6.0.333 and 7.0.176, each with `zod` 3.25.76 and 4.1.8 on Node 24.18.0, plus `ai` 7.0.176 with `zod` 4.6.7 on Node 20.20.2 and 24.18.0.
