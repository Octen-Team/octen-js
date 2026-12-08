import { OctenValidationError } from '../core/errors';
import type { HttpCore, RequestOptions } from '../core/http';
import { isPlainObject } from '../schema/descriptor';
import {
  MonitorCreateRequestDesc,
  MonitorUpdateRequestDesc,
  type MonitorCreateParams,
  type MonitorCreateResponse,
  type MonitorDeleteResponse,
  type MonitorEventListResponse,
  type MonitorGetResponse,
  type MonitorListEventsParams,
  type MonitorListParams,
  type MonitorListResponse,
  type MonitorListRunsParams,
  type MonitorRunListResponse,
  type MonitorRunResponse,
  type MonitorTriggerResponse,
  type MonitorUpdateParams,
  type MonitorUpdateResponse,
} from '../schema/monitor';
import { prepareCheckedBody } from './request';

// Limits from the public OpenAPI spec (MonitorCreateRequest / MonitorUpdateRequest).
const MAX_URL_BYTES = 2048;
const NON_NULLABLE = ['status', 'topic', 'page', 'schedule'] as const;
const utf8 = new TextEncoder();

function fail(field: string, message: string): never {
  throw new OctenValidationError(field, message);
}

// JSON Schema maxLength counts code points, not UTF-16 units.
function length(value: string): number {
  return [...value].length;
}

function checkString(field: string, value: unknown, max: number): void {
  if (typeof value !== 'string') fail(field, `${field} must be a string.`);
  if (length(value) > max) fail(field, `${field} must be at most ${max} characters.`);
}

function checkUrl(field: string, value: unknown, httpsOnly: boolean): void {
  if (typeof value !== 'string') fail(field, `${field} must be a string.`);
  // new URL() drops tabs and line breaks, so check the string that would be sent.
  if ([...value].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f)) {
    fail(field, `${field} must not contain control characters.`);
  }
  const lower = value.toLowerCase();
  if (!(lower.startsWith('https://') || (!httpsOnly && lower.startsWith('http://')))) {
    fail(field, `${field} must be an ${httpsOnly ? 'https' : 'http or https'} URL.`);
  }
  if (utf8.encode(value).length > MAX_URL_BYTES) fail(field, `${field} must be at most ${MAX_URL_BYTES} bytes.`);
  // new URL() turns "https:///host" into "https://host"; the string sent must itself have a host.
  if (/^[/\\?#]/.test(value.slice(lower.indexOf('://') + 3))) fail(field, `${field} must include a host.`);
  let host = '';
  try {
    host = new URL(value).hostname;
  } catch {
    fail(field, `${field} must be a valid URL.`);
  }
  if (host === '') fail(field, `${field} must include a host.`);
}

function checkOutputSchema(field: string, value: unknown): void {
  if (value === undefined || value === null) return;
  if (!Array.isArray(value)) fail(field, `${field} must be an array.`);
  if (value.length > 20) fail(field, `${field} must have at most 20 fields.`);
  value.forEach((item: unknown, i) => {
    const p = `${field}[${i}]`;
    if (!isPlainObject(item)) fail(p, `${p} must be an object.`);
    checkString(`${p}.field_name`, item.field_name, 64);
    if (!['string', 'number', 'boolean'].includes(item.field_type as string)) {
      fail(`${p}.field_type`, `${p}.field_type must be "string", "number" or "boolean".`);
    }
    if (item.field_desc !== undefined) checkString(`${p}.field_desc`, item.field_desc, 500);
  });
}

function checkQuery(value: unknown): void {
  if (typeof value !== 'string' || value.trim() === '') fail('topic.query', 'topic.query must be a non-blank string.');
  checkString('topic.query', value, 500);
}

function checkUrls(value: unknown): void {
  if (!Array.isArray(value) || value.length < 1 || value.length > 10) fail('page.urls', 'page.urls must have 1 to 10 URLs.');
  value.forEach((url: unknown, i) => checkUrl(`page.urls[${i}]`, url, false));
}

function checkMetadata(value: unknown): void {
  if (value === undefined || value === null) return;
  if (!isPlainObject(value)) fail('metadata', 'metadata must be an object of string values.');
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  if (entries.length > 8) fail('metadata', 'metadata must have at most 8 pairs.');
  for (const [key, v] of entries) {
    if (length(key) > 16) fail('metadata', 'metadata keys must be at most 16 characters.');
    if (typeof v !== 'string' || length(v) > 512) fail('metadata', 'metadata values must be strings of at most 512 characters.');
  }
}

function checkEmail(value: unknown): void {
  if (value === undefined || value === null) return;
  const to = isPlainObject(value) ? value.to : undefined;
  if (!Array.isArray(to) || to.length < 1 || to.length > 5) fail('email.to', 'email.to must have 1 to 5 addresses.');
}

// PATCH accepts a null name (regenerate it); POST does not.
function checkCommon(params: Record<string, unknown>, nullableName = false): void {
  if (params.name !== undefined && !(nullableName && params.name === null)) checkString('name', params.name, 256);
  if (params.condition !== undefined && params.condition !== null) checkString('condition', params.condition, 1000);
  checkEmail(params.email);
  checkMetadata(params.metadata);
}

function assertCreate(params: unknown): void {
  if (!isPlainObject(params)) fail('params', 'params must be an object.');
  if (params.type !== 'topic' && params.type !== 'page') fail('type', 'type must be "topic" or "page".');
  const topic = params.topic;
  const page = params.page;
  if (params.type === 'topic' && !isPlainObject(topic)) fail('topic', 'topic is required when type is "topic".');
  if (params.type === 'page' && !isPlainObject(page)) fail('page', 'page is required when type is "page".');
  if (isPlainObject(topic)) {
    checkQuery(topic.query);
    checkOutputSchema('topic.output_schema', topic.output_schema);
  }
  if (isPlainObject(page)) {
    checkUrls(page.urls);
    checkOutputSchema('page.output_schema', page.output_schema);
  }
  const schedule = params.schedule;
  if (isPlainObject(schedule) && schedule.interval != null && schedule.cron != null) {
    fail('schedule', 'schedule takes either interval or cron, not both.');
  }
  if (params.webhook !== undefined) {
    checkUrl('webhook.url', isPlainObject(params.webhook) ? params.webhook.url : undefined, true);
  }
  checkCommon(params);
}

function assertUpdate(params: unknown): void {
  if (!isPlainObject(params)) fail('params', 'params must be an object.');
  for (const key of NON_NULLABLE) {
    if (params[key] === null) fail(key, `${key} can't be null; leave it out to keep it unchanged.`);
  }
  if (params.status !== undefined && params.status !== 'active' && params.status !== 'paused') {
    fail('status', 'status must be "active" or "paused".');
  }
  const topic = params.topic;
  if (isPlainObject(topic)) {
    if (topic.query === null) fail('topic.query', "topic.query can't be null.");
    if (topic.query !== undefined) checkQuery(topic.query);
    checkOutputSchema('topic.output_schema', topic.output_schema);
  }
  const page = params.page;
  if (isPlainObject(page)) {
    if (page.urls === null) fail('page.urls', "page.urls can't be null.");
    if (page.urls !== undefined) checkUrls(page.urls);
    checkOutputSchema('page.output_schema', page.output_schema);
  }
  const schedule = params.schedule;
  if (isPlainObject(schedule)) {
    const set = (v: unknown) => typeof v === 'string' && v.trim() !== '';
    if (schedule.interval != null && schedule.cron != null) fail('schedule', 'schedule takes either interval or cron, not both.');
    if (!set(schedule.interval) && !set(schedule.cron)) fail('schedule', 'schedule needs a non-blank interval or cron.');
  }
  const webhook = params.webhook;
  if (isPlainObject(webhook) && webhook.url !== undefined) checkUrl('webhook.url', webhook.url, true);
  checkCommon(params, true);
}

export function pathId(field: string, value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') fail(field, `${field} must be a non-blank string.`);
  // encodeURIComponent leaves these as-is and the URL parser would resolve them as path segments.
  if (value === '.' || value === '..') fail(field, `${field} must not be "." or "..".`);
  try {
    return encodeURIComponent(value);
  } catch {
    fail(field, `${field} must be valid Unicode text.`); // a lone surrogate, e.g. an emoji cut in half
  }
}

function checkInteger(field: string, value: unknown, low: number, high: number): void {
  if (value === undefined) return;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < low || value > high) {
    fail(field, `${field} must be an integer from ${low} to ${high}.`);
  }
}

function query(
  params: Record<string, unknown> | undefined,
  allowed: readonly string[],
): Record<string, string | number | boolean | undefined> {
  if (params === undefined) return {};
  if (!isPlainObject(params)) fail('params', 'params must be an object.');
  for (const key of Object.keys(params)) {
    if (params[key] !== undefined && !allowed.includes(key)) fail(key, `Unknown field "${key}".`);
  }
  return params as Record<string, string | number | boolean | undefined>;
}

/**
 * Monitor API: watch a topic or pages on a schedule and read what changed.
 *
 * `create`, `update`, `delete` and `trigger` are retried only on HTTP 429 or a connection error before
 * the request was sent: the API has no idempotency key, so a retried create could leave two monitors.
 * After a timeout or a 5xx on one of them, check with `get` or `list` before trying again.
 */
export class MonitorsResource {
  constructor(private readonly http: HttpCore) {}

  /** Creates a `topic` monitor (new results for a query) or a `page` monitor (changes to up to 10 URLs). */
  async create(params: MonitorCreateParams, options?: RequestOptions): Promise<MonitorCreateResponse> {
    const body = prepareCheckedBody(MonitorCreateRequestDesc, params, assertCreate);
    return this.http.request('POST', '/monitors', { body, idempotent: false }, options);
  }

  /** Lists monitors, newest first. Pass `data.next_cursor` as `cursor` for the next page. */
  async list(params?: MonitorListParams, options?: RequestOptions): Promise<MonitorListResponse> {
    const q = query(params, ['status', 'limit', 'cursor', 'name', 'page_no']);
    checkInteger('limit', q.limit, 1, 100);
    checkInteger('page_no', q.page_no, 1, 10000);
    if (q.page_no !== undefined && q.cursor !== undefined) fail('page_no', "page_no and cursor can't be used together.");
    return this.http.request('GET', '/monitors', { query: q }, options);
  }

  async get(monitorId: string, options?: RequestOptions): Promise<MonitorGetResponse> {
    return this.http.request('GET', `/monitors/${pathId('monitorId', monitorId)}`, {}, options);
  }

  /**
   * Updates a monitor; only the fields you pass are sent. `null` removes `condition`, `webhook`, `email` or
   * `metadata`, and resets a `topic` sub-field to its default. `name: null` or `''` regenerates the name.
   * `status: 'paused'` pauses, `'active'` resumes. `webhook: { rotate_secret: true }` returns a new signing secret.
   * `type` can't be changed: the current type has no effect, a different one fails with code 400100.
   */
  async update(monitorId: string, params: MonitorUpdateParams, options?: RequestOptions): Promise<MonitorUpdateResponse> {
    const path = `/monitors/${pathId('monitorId', monitorId)}`;
    const body = prepareCheckedBody(MonitorUpdateRequestDesc, params, assertUpdate);
    return this.http.request('PATCH', path, { body, idempotent: false }, options);
  }

  /** Deletes a monitor and stops its runs. This can't be undone; to stop it for a while, pause it. */
  async delete(monitorId: string, options?: RequestOptions): Promise<MonitorDeleteResponse> {
    return this.http.request('DELETE', `/monitors/${pathId('monitorId', monitorId)}`, { idempotent: false }, options);
  }

  /** Runs a monitor once, outside its schedule. Fails with code 409101 while a run is in progress. */
  async trigger(monitorId: string, options?: RequestOptions): Promise<MonitorTriggerResponse> {
    const path = `/monitors/${pathId('monitorId', monitorId)}/trigger`;
    return this.http.request('POST', path, { idempotent: false }, options);
  }

  /** Lists a monitor's runs, including runs that found no changes. */
  async listRuns(monitorId: string, params?: MonitorListRunsParams, options?: RequestOptions): Promise<MonitorRunListResponse> {
    const path = `/monitors/${pathId('monitorId', monitorId)}/runs`;
    const q = query(params, ['status', 'order_by', 'only_changed', 'only_notified', 'limit', 'cursor']);
    checkInteger('limit', q.limit, 1, 100);
    return this.http.request('GET', path, { query: q }, options);
  }

  /** Gets a run with every result or page it checked. */
  async getRun(monitorId: string, runId: string, options?: RequestOptions): Promise<MonitorRunResponse> {
    const path = `/monitors/${pathId('monitorId', monitorId)}/runs/${pathId('runId', runId)}`;
    return this.http.request('GET', path, {}, options);
  }

  /** Lists the events a monitor generated (a content preview; the full content is on the run). */
  async listEvents(monitorId: string, params?: MonitorListEventsParams, options?: RequestOptions): Promise<MonitorEventListResponse> {
    const path = `/monitors/${pathId('monitorId', monitorId)}/events`;
    const q = query(params, ['run_id', 'order_by', 'limit', 'cursor']);
    checkInteger('limit', q.limit, 1, 20);
    return this.http.request('GET', path, { query: q }, options);
  }
}
