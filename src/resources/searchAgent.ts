import { OctenValidationError } from '../core/errors';
import type { HttpCore, RequestOptions } from '../core/http';
import { isPlainObject } from '../schema/descriptor';
import {
  SEARCH_AGENT_ROLES,
  SEARCH_AGENT_TIERS,
  SearchAgentRequestDesc,
  type SearchAgentCreateParams,
  type SearchAgentResponse,
  type SearchAgentTask,
} from '../schema/searchAgent';
import { pathId } from './monitors';
import { prepareCheckedBody } from './request';

function fail(field: string, message: string): never {
  throw new OctenValidationError(field, message);
}

// Only what the API reference states: messages, the role and tier enums, an object schema for json_schema.
function assertCreate(params: unknown): void {
  if (!isPlainObject(params)) fail('params', 'params must be an object.');
  const { messages, tier } = params;
  if (!Array.isArray(messages) || messages.length === 0) fail('messages', 'messages must be a non-empty array.');
  messages.forEach((m: unknown, i) => {
    const role = isPlainObject(m) ? m.role : undefined;
    if (!(SEARCH_AGENT_ROLES as readonly unknown[]).includes(role)) {
      fail(`messages[${i}].role`, `messages[${i}].role must be one of: ${SEARCH_AGENT_ROLES.join(', ')}.`);
    }
  });
  if (tier !== undefined && !(SEARCH_AGENT_TIERS as readonly unknown[]).includes(tier)) {
    fail('tier', `tier must be one of: ${SEARCH_AGENT_TIERS.join(', ')}.`);
  }
  const format = params.response_format;
  if (isPlainObject(format) && format.type === 'json_schema') {
    const schema = format.schema;
    if (!isPlainObject(schema) || schema.type !== 'object') {
      fail('response_format.schema', "json_schema needs a schema whose top-level type is 'object'.");
    }
  }
}

/**
 * Search Agent API: submit a research question, then read its cited answer by task id.
 *
 * `create` is retried only on HTTP 429 or a connection error before the request was sent, because each
 * call starts a new billed task.
 */
export class SearchAgentResource {
  constructor(private readonly http: HttpCore) {}

  /** Submits a task. Read it with `get(task_id)` until `status` is no longer `queued` or `running`. */
  async create(params: SearchAgentCreateParams, options?: RequestOptions): Promise<SearchAgentResponse> {
    const body = prepareCheckedBody(SearchAgentRequestDesc, params, assertCreate);
    return this.http.request('POST', '/v1/agent', { body, idempotent: false }, options);
  }

  /** Gets a task. An unknown or expired id fails with `OctenAPIError` status 404. */
  async get(taskId: string, options?: RequestOptions): Promise<SearchAgentTask> {
    return this.http.request('GET', `/v1/agent/${pathId('taskId', taskId)}`, {}, options);
  }
}
