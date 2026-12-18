// Compile-time checks for the public option and result types; tsconfig.types.json type-checks this file.
import { Octen } from '@octen.ai/sdk';
import type { SearchParams } from '@octen.ai/sdk';
import {
  octenBroadSearch,
  octenBusinessSearch,
  octenDesignSearch,
  octenExtract,
  octenImageSearch,
  octenNewsSearch,
  octenPlaceSearch,
  octenSearchAgent,
  octenWebSearch,
  octenWebSearchPremier,
} from '@octen.ai/ai-sdk-tools';
import type {
  BusinessSearchToolResult,
  DesignSearchInput,
  DesignSearchToolResult,
  ExtractInput,
  ExtractToolResult,
  ImageSearchInput,
  ImageSearchToolResult,
  OctenDesignSearchOptions,
  OctenExtractOptions,
  OctenImageSearchOptions,
  OctenSearchAgentOptions,
  SearchAgentClient,
  SearchAgentInput,
  SearchAgentTaskInfo,
  SearchAgentToolResult,
  OctenToolOptions,
  ModelCompany,
  ModelEntity,
  ModelPerson,
  TimeRange,
  WebSearchPremierInput,
  WebSearchPremierToolResult,
} from '@octen.ai/ai-sdk-tools';

const client = new Octen({ apiKey: 'test-key' });

// A client from another SDK copy (an app on 0.3.x while the tools resolve 0.4.x): its resources carry a private
// member from a different declaration, which TypeScript treats as unrelated, and it lacks the newer resources.
declare class OtherCopy {
  private http: unknown;
}
type FromOtherCopy<R> = Omit<R, never> & OtherCopy;
declare const olderClient: {
  search: FromOtherCopy<Octen['search']>;
  imageSearch: FromOtherCopy<Octen['imageSearch']>;
  placeSearch: FromOtherCopy<Octen['placeSearch']>;
  designSearch: FromOtherCopy<Octen['designSearch']>;
  extract: FromOtherCopy<Octen['extract']>;
};
export function olderSdkClient(): void {
  octenWebSearch({ client: olderClient });
  octenExtract({ client: olderClient });
  octenDesignSearch({ client: olderClient });
}

// Options typed with the exported types keep the full Octen client, as before 0.3.2.
export function typedOptionsKeepOcten(
  web: OctenToolOptions<SearchParams>,
  extract: OctenExtractOptions,
  image: OctenImageSearchOptions,
  design: OctenDesignSearchOptions,
): void {
  void web.client?.videoSearch.search;
  void extract.client?.videoSearch.search;
  void image.client?.videoSearch.search;
  void design.client?.videoSearch.search;
  octenWebSearch(web);
  octenExtract(extract);
  octenImageSearch(image);
  octenDesignSearch(design);
}

export function clientConflicts(): void {
  // @ts-expect-error client already carries its own apiKey
  octenWebSearch({ client, apiKey: 'k' });
  // @ts-expect-error client already carries its own baseURL
  octenNewsSearch({ client, baseURL: 'https://example.com' });
  // @ts-expect-error client already carries its own timeout
  octenPlaceSearch({ client, timeout: 1000 });
  // @ts-expect-error client already carries its own maxRetries
  octenBusinessSearch({ client, maxRetries: 0 });
  // @ts-expect-error query always comes from the model
  octenWebSearch({ defaults: { query: 'x' } });
}

export function validOptions(): void {
  octenWebSearch();
  octenWebSearch({ client, description: 'd', defaults: { count: 3 } });
  octenWebSearch({ apiKey: 'k', baseURL: 'https://example.com', timeout: 1000, maxRetries: 0 });
}

export function timeRange(): TimeRange[] {
  const all: TimeRange[] = ['day', 'week', 'month', 'year'];
  // @ts-expect-error only the four long spellings are accepted
  const short: TimeRange = 'w';
  return [...all, short];
}

// The README's narrowing advice for entities: compare type, then check for a type-specific key.
export function entityFields(out: BusinessSearchToolResult): string[] {
  const fields: string[] = [];
  for (const e of out.entities) {
    if (e.type === 'company' && 'website' in e) fields.push(e.website ?? '');
    if (e.type === 'person' && 'linkedin_url' in e) fields.push(e.linkedin_url ?? '');
    const company = e as ModelCompany;
    const person = e as ModelPerson;
    fields.push(company.website ?? '', person.current_position ?? '');
  }
  const unknown: ModelEntity = { type: 'fund', name: 'X' };
  return [...fields, unknown.type];
}

// Developer settings for Web Search Premier are typed as the SDK's SearchPremierParams, so mistakes fail to compile.
export function premierOptions(): WebSearchPremierToolResult['results'] {
  octenWebSearchPremier({ client, defaults: { count: 3, result_type: 'dynamic', full_content: { enable: true }, format: 'markdown' } });
  // @ts-expect-error client already carries its own apiKey
  octenWebSearchPremier({ client, apiKey: 'k' });
  // @ts-expect-error query always comes from the model
  octenWebSearchPremier({ defaults: { query: 'x' } });
  // @ts-expect-error result_type is standard or dynamic
  octenWebSearchPremier({ client, defaults: { result_type: 'deep' } });
  // @ts-expect-error topic is not a /search-premier request field
  octenWebSearchPremier({ client, defaults: { topic: 'news' } });
  const input: WebSearchPremierInput = { query: 'q', time_range: null };
  return input.query === '' ? [] : [{ title: 't', url: 'u' }];
}

// Web Search and Broad Search take result_type from the developer: top level for Web, inside search_options for Broad.
export function resultTypeOptions(): void {
  octenWebSearch({ client, defaults: { result_type: 'dynamic' } });
  octenBroadSearch({ client, defaults: { search_options: { result_type: 'dynamic', highlight: { enable: true, max_tokens: 300 } } } });
  // @ts-expect-error result_type is standard or dynamic
  octenWebSearch({ client, defaults: { result_type: 'deep' } });
  // @ts-expect-error result_type is standard or dynamic
  octenBroadSearch({ client, defaults: { search_options: { result_type: 'deep' } } });
  // @ts-expect-error Broad Search takes result_type inside search_options
  octenBroadSearch({ client, defaults: { result_type: 'dynamic' } });
}

// Extract takes its own named options instead of `defaults`, so a misspelt or out-of-type option fails to compile.
export function extractOptions(out: ExtractToolResult): string[] {
  octenExtract();
  octenExtract({ client, maxUrls: 10, mode: 'auto', format: 'text', maxAgeSeconds: 3600, urlTimeout: 45 });
  octenExtract({ apiKey: 'k', timeout: 120_000, includeImages: true, includeVideos: false, includeAudio: true });
  octenExtract({ client, includeLinks: {} });
  octenExtract({ client, includeLinks: { scope: 'prefer_external', maxLinks: 50 } });
  // @ts-expect-error client already carries its own timeout
  octenExtract({ client, timeout: 1000 });
  // @ts-expect-error mode is standard, advanced or auto
  octenExtract({ client, mode: 'fast' });
  // @ts-expect-error options use camelCase names
  octenExtract({ client, max_age_seconds: 600 });
  // @ts-expect-error includeLinks takes maxLinks, not max_links
  octenExtract({ client, includeLinks: { max_links: 3 } });
  // @ts-expect-error Extract has no defaults option
  octenExtract({ client, defaults: { mode: 'advanced' } });
  const input: ExtractInput = { urls: ['https://example.com/'], query: null };
  const urls = out.results.map((r) => (r.status === 'failed' ? `${r.url}: ${r.error_message}` : (r.full_content ?? '')));
  return [...input.urls, ...urls, ...(out.results[0]?.links?.map((l) => l.url) ?? [])];
}

// Image Search takes named options; the model-facing input is query or image_url, never base64 data.
export function imageOptions(out: ImageSearchToolResult): string[] {
  octenImageSearch();
  octenImageSearch({ client, count: 10, safesearch: 'off', includeDomains: ['unsplash.com'], excludeDomains: ['pinterest.com'] });
  // @ts-expect-error client already carries its own apiKey
  octenImageSearch({ client, apiKey: 'k' });
  // @ts-expect-error safesearch is off or strict
  octenImageSearch({ client, safesearch: 'moderate' });
  // @ts-expect-error options use camelCase names
  octenImageSearch({ client, include_domains: ['a.com'] });
  // @ts-expect-error Image Search has no defaults option
  octenImageSearch({ client, defaults: { count: 3 } });
  octenImageSearch({ client, userLocation: { city: 'San Francisco', region: 'California', country: 'US', timezone: 'America/Los_Angeles' } });
  // @ts-expect-error the tool sets user_location.type itself
  octenImageSearch({ client, userLocation: { type: 'approximate', city: 'Paris' } });
  // @ts-expect-error userLocation takes city, region, country and timezone only
  octenImageSearch({ client, userLocation: { citty: 'Paris' } });
  const byText: ImageSearchInput = { query: 'q', image_url: null };
  const byUrl: ImageSearchInput = { image_url: 'https://example.com/a.png', include_domains: ['a.com'] };
  // @ts-expect-error the model input has no base64 field
  const byData: ImageSearchInput = { image_data: 'AAAA' };
  return [byText.query ?? '', byUrl.image_url ?? '', String(byData), ...out.results.map((r) => `${r.url} ${r.source_page} ${r.width}`)];
}

// Design Search takes images and webSearch sections whose keys are camelCase; group_id is the model's.
export function designOptions(out: DesignSearchToolResult): string[] {
  octenDesignSearch();
  octenDesignSearch({
    client,
    images: { enable: true, count: 20, designFacts: false, snippet: { enable: true, maxTokens: 1000 } },
    webSearch: { count: 3, highlight: { maxTokens: 300 }, fullContent: { enable: false }, language: ['en'], timeBasis: 'published', timeRange: 'month' },
  });
  octenDesignSearch({ apiKey: 'k', webSearch: { includeDomains: ['dribbble.com'], startTime: '2025-01-01T00:00:00Z', endTime: '2026-01-01T00:00:00Z' } });
  // @ts-expect-error group_id comes from the model, not from the developer
  octenDesignSearch({ client, images: { groupId: 'pg_1' } });
  // @ts-expect-error webSearch takes maxTokens, not max_tokens
  octenDesignSearch({ client, webSearch: { highlight: { max_tokens: 300 } } });
  // @ts-expect-error language takes the documented ISO 639-1 codes
  octenDesignSearch({ client, webSearch: { language: ['xx'] } });
  // @ts-expect-error timeRange takes the four long spellings
  octenDesignSearch({ client, webSearch: { timeRange: 'w' } });
  const followUp: DesignSearchInput = { group_id: out.images[0]?.group?.group_id ?? null, query: null };
  return [followUp.group_id ?? '', ...out.images.map((i) => `${i.url} ${i.snippet?.code ?? ''}`), ...out.results.map((r) => r.url ?? '')];
}

// Search Agent: the tier is the developer's, the model sends query, task_id or previous_task_id; no timeout option.
export function searchAgentOptions(out: SearchAgentToolResult): string[] {
  octenSearchAgent();
  octenSearchAgent({ client, tier: 'medium', maxWaitSeconds: 300, responseFormat: { type: 'json_schema', schema: { type: 'object' } } });
  octenSearchAgent({ apiKey: 'k', maxRetries: 1, onTaskCreated: async (taskId: string, info: SearchAgentTaskInfo) => void [taskId, info.toolCallId] });
  const options: OctenSearchAgentOptions = { tier: 'auto', responseFormat: { type: 'text' } };
  octenSearchAgent(options);
  // @ts-expect-error the tool sets each request's timeout itself
  octenSearchAgent({ apiKey: 'k', timeout: 1000 });
  // @ts-expect-error client already carries its own configuration
  octenSearchAgent({ client, timeout: 1000 });
  // @ts-expect-error tier is auto, low, medium or high
  octenSearchAgent({ client, tier: 'max' });
  // @ts-expect-error json_schema needs a schema
  octenSearchAgent({ client, responseFormat: { type: 'json_schema' } });
  // @ts-expect-error Search Agent has no defaults option
  octenSearchAgent({ client, defaults: { tier: 'low' } });
  const wait: SearchAgentInput = { task_id: 'agent-1', query: null, previous_task_id: null };
  const lines = [wait.task_id ?? ''];
  if (out.status === 'succeeded') lines.push(out.answer, ...out.sources.map((s) => s.url), out.note);
  else if (out.status === 'failed') lines.push(out.error.message ?? '', out.note);
  else if (out.status === 'unrecognized') lines.push(out.raw_status, out.next);
  else if (out.status === 'cancelled') lines.push(out.note);
  else lines.push(String(out.waited_seconds), out.next, out.last_error ?? '');
  return lines;
}

// A client from an older SDK copy, with no searchAgent, is refused at compile time.
export function searchAgentNeedsNewClient(): void {
  // @ts-expect-error the client must have searchAgent (SDK 0.7.0 or later)
  octenSearchAgent({ client: olderClient });
}

// Options built in one module from a client typed by the package, then passed to the tool elsewhere.
export function searchAgentOptionsFromSharedModule(client: SearchAgentClient): void {
  const options: OctenSearchAgentOptions = { client, tier: 'low' };
  octenSearchAgent(options);
}
