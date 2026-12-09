import type { Octen } from '@octen.ai/sdk';
import { tool } from 'ai';
import type { ModelMessage } from 'ai';
import { z } from 'zod';
import { intIn, invalid, objectWith, oneOf, rejectUnknown, snapshot } from '../options.js';
import { resolveClient } from '../shared.js';
import type { OctenClient, OctenClientOptions } from '../shared.js';

export const SEARCH_AGENT_TIERS = ['auto', 'low', 'medium', 'high'] as const;
export type SearchAgentTier = (typeof SEARCH_AGENT_TIERS)[number];

export type SearchAgentResponseFormat = { type: 'text' } | { type: 'json_schema'; schema: Record<string, unknown> };

// The tools' OctenClient stays without searchAgent, so a client of an older SDK copy still works with the other tools.
export type SearchAgentClient = OctenClient & { searchAgent: Pick<Octen['searchAgent'], 'create' | 'get'> };

export type SearchAgentTaskInfo = {
  toolCallId: string;
  query: string;
  previousTaskId?: string;
  tier: SearchAgentTier;
  messages: ModelMessage[];
};

// No `timeout`: the tool sets the per-request timeout of every submit and poll itself.
type SearchAgentClientOptions<C extends SearchAgentClient> =
  | { client: C; apiKey?: never; baseURL?: never; maxRetries?: never; timeout?: never }
  | { client?: undefined; apiKey?: string; baseURL?: string; maxRetries?: number; timeout?: never };

export type OctenSearchAgentOptions<C extends SearchAgentClient = Octen> = {
  description?: string;
  tier?: SearchAgentTier;
  responseFormat?: SearchAgentResponseFormat;
  maxWaitSeconds?: number;
  onTaskCreated?: (taskId: string, info: SearchAgentTaskInfo) => void | Promise<void>;
} & SearchAgentClientOptions<C>;

export type ResolvedSearchAgentOptions = {
  client: SearchAgentClient;
  description: string;
  tier: SearchAgentTier;
  responseFormat?: SearchAgentResponseFormat;
  maxWaitMs: number;
  onTaskCreated?: (taskId: string, info: SearchAgentTaskInfo) => void | Promise<void>;
};

const DEFAULT_MAX_WAIT_SECONDS = 180;

const DESCRIPTION =
  'Research a question in depth: an agent runs several web searches, reads pages and returns a cited answer. ' +
  'Use it for questions that need many searches or reading sources; for a single lookup a search tool is faster and cheaper. ' +
  'Each call with only `query` (no `task_id`) starts a new billed task. ' +
  'If a result says the task is still running, or an error gives a `task_id`, call this tool again with that `task_id` to keep waiting; do not resubmit the same question. ' +
  'With `task_id` set the call only waits and `query` is ignored. ' +
  'To ask a follow-up on a succeeded task, pass its id as `previous_task_id` together with the new `query`.';

const OPTION_KEYS = [
  'description',
  'tier',
  'responseFormat',
  'maxWaitSeconds',
  'onTaskCreated',
  'client',
  'apiKey',
  'baseURL',
  'maxRetries',
] as const;

const FORMAT_EXAMPLE = "{ type: 'json_schema', schema: { type: 'object', properties: { ... } } }";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

// JSON.stringify turns NaN, Infinity and undefined array items into null, so check the original before the snapshot.
function assertJsonSafe(value: unknown, path: string, seen: Set<object>): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) invalid(path, `${path} must be a finite number, got ${String(value)}.`);
    return;
  }
  if (typeof value !== 'object') invalid(path, `${path} must be JSON data, got ${typeof value}.`);
  if (seen.has(value)) invalid(path, `${path} refers back to itself; the schema must be plain JSON.`);
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const at = `${path}[${i}]`;
      if (value[i] === undefined) invalid(at, `${at} is undefined; arrays cannot contain undefined items.`);
      assertJsonSafe(value[i], at, seen);
    }
  } else if (isPlainObject(value)) {
    // An undefined property is left out by JSON.stringify, as the SDK does.
    for (const [key, child] of Object.entries(value)) if (child !== undefined) assertJsonSafe(child, `${path}.${key}`, seen);
  } else {
    invalid(path, `${path} must be a plain object or array.`);
  }
  seen.delete(value);
}

// Covers what the API refuses with 400 for response_format, so a bad option fails here and not on every model call.
function checkResponseFormat(value: unknown): SearchAgentResponseFormat | undefined {
  const format = objectWith(value, 'responseFormat', ['type', 'schema'], FORMAT_EXAMPLE);
  if (format === undefined) return undefined;
  const type = oneOf(format['type'], ['text', 'json_schema'] as const, 'responseFormat.type');
  if (type === undefined) invalid('responseFormat.type', `responseFormat.type is required: text or json_schema, as in ${FORMAT_EXAMPLE}.`);
  if (type === 'text') {
    if (format['schema'] !== undefined) invalid('responseFormat.schema', 'responseFormat.schema is only for type json_schema.');
    return { type: 'text' };
  }
  const schema = format['schema'];
  if (!isPlainObject(schema) || schema['type'] !== 'object') {
    invalid('responseFormat.schema', "responseFormat.schema must be a JSON Schema object whose top-level type is 'object'.");
  }
  assertJsonSafe(schema, 'responseFormat.schema', new Set());
  return { type: 'json_schema', schema: JSON.parse(JSON.stringify(schema)) as Record<string, unknown> };
}

export function resolveSearchAgentOptions(given: OctenSearchAgentOptions<SearchAgentClient> = {}): ResolvedSearchAgentOptions {
  if ((given as Record<string, unknown>)['timeout'] !== undefined) {
    invalid('timeout', 'octenSearchAgent does not take timeout: it sets the timeout of each request itself. Use maxWaitSeconds to bound the wait.');
  }
  rejectUnknown(given, OPTION_KEYS);
  const options = snapshot(given, OPTION_KEYS);
  const onTaskCreated = options.onTaskCreated;
  if (onTaskCreated !== undefined && typeof onTaskCreated !== 'function') invalid('onTaskCreated', 'onTaskCreated must be a function.');
  const tier = oneOf(options.tier, SEARCH_AGENT_TIERS, 'tier') ?? 'low';
  const maxWaitMs = (intIn(options.maxWaitSeconds, 5, 1800, 'maxWaitSeconds') ?? DEFAULT_MAX_WAIT_SECONDS) * 1000;
  const responseFormat = checkResponseFormat(options.responseFormat);
  // A JS caller can pass a client of an SDK before 0.7.0, which has no searchAgent.
  const client = resolveClient(options as OctenClientOptions<OctenClient>) as Partial<SearchAgentClient>;
  if (typeof client.searchAgent?.create !== 'function' || typeof client.searchAgent.get !== 'function') {
    invalid('client', 'octenSearchAgent needs a client from @octen.ai/sdk 0.7.0 or later, which has searchAgent.');
  }
  return {
    client: client as SearchAgentClient,
    description: options.description ?? DESCRIPTION,
    tier,
    maxWaitMs,
    ...(responseFormat === undefined ? {} : { responseFormat }),
    ...(onTaskCreated === undefined ? {} : { onTaskCreated }),
  };
}

export function octenSearchAgent(given: OctenSearchAgentOptions<SearchAgentClient> = {}) {
  const options = resolveSearchAgentOptions(given);
  return tool({
    description: options.description,
    inputSchema: z.object({}),
    execute: async (): Promise<string> => {
      throw new Error('octenSearchAgent: not implemented yet');
    },
  });
}
