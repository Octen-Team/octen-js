import { OctenAbortError } from '@octen.ai/sdk';
import type { Octen } from '@octen.ai/sdk';
import { tool } from 'ai';
import type { ModelMessage, Tool } from 'ai';
import { z } from 'zod';
import { intIn, invalid, objectWith, oneOf, rejectUnknown, snapshot } from '../options.js';
import { MAYBE_CREATED, abortedWhileRunning, isAborted, submitError } from '../searchAgent/errors.js';
import type { SearchAgentToolResult } from '../searchAgent/result.js';
import { waitForTask } from '../searchAgent/wait.js';
import { nonEmpty, requestOptions, resolveClient } from '../shared.js';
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

export type OctenSearchAgentOptions<C extends SearchAgentClient = SearchAgentClient> = {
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
  const tier = oneOf(options.tier, SEARCH_AGENT_TIERS, 'tier') ?? 'auto';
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

export type SearchAgentInput = {
  query?: string | null | undefined;
  task_id?: string | null | undefined;
  previous_task_id?: string | null | undefined;
};

// Strict-mode providers send null for an optional field; execute treats null and blank as not set.
const inputSchema = z.object({
  query: z.string().nullable().optional().describe('A new research question. For a follow-up, only the new question.'),
  task_id: z
    .string()
    .nullable()
    .optional()
    .describe('To keep waiting: the task_id from an earlier result that was still running, or from an error. Starts nothing new and is free.'),
  previous_task_id: z
    .string()
    .nullable()
    .optional()
    .describe('To ask a follow-up: the task_id of a succeeded task, together with the new `query`.'),
});

type Parsed =
  | { kind: 'continue'; taskId: string; ignored: ('query' | 'previous_task_id')[] }
  | { kind: 'submit'; query: string; previousTaskId?: string };

function optionalText(input: Record<string, unknown>, field: keyof SearchAgentInput): string | undefined {
  const value = input[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') invalid(field, `${field} must be a string. No request was made.`);
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  // Ids are trimmed: a stray newline would otherwise read as an unknown task and invite a resubmit.
  return field === 'query' ? value : trimmed;
}

// task_id wins: waiting is free and a submit is billed, so a stray query must not turn a wait into a resubmit.
export function parseInput(given: unknown): Parsed {
  const input = (typeof given === 'object' && given !== null ? given : {}) as Record<string, unknown>;
  const query = optionalText(input, 'query');
  const taskId = optionalText(input, 'task_id');
  const previousTaskId = optionalText(input, 'previous_task_id');
  if (taskId !== undefined) {
    const ignored: ('query' | 'previous_task_id')[] = [];
    if (query !== undefined) ignored.push('query');
    if (previousTaskId !== undefined) ignored.push('previous_task_id');
    return { kind: 'continue', taskId, ignored };
  }
  if (query === undefined) {
    invalid(
      previousTaskId === undefined ? 'query' : 'previous_task_id',
      'Pass `query` with a question, or `task_id` to keep waiting for an earlier task; `previous_task_id` needs a `query` too. No request was made.',
    );
  }
  return previousTaskId === undefined ? { kind: 'submit', query } : { kind: 'submit', query, previousTaskId };
}

// Fire and forget: the task is already billed, so a slow or failing callback must not hold up or fail the call.
function notify(options: ResolvedSearchAgentOptions, taskId: string, info: SearchAgentTaskInfo): void {
  const callback = options.onTaskCreated;
  if (callback === undefined) return;
  try {
    void Promise.resolve(callback(taskId, info)).catch(() => undefined);
  } catch {
    // Ignored for the same reason.
  }
}

// Creating a task can take a while and carries on if the client leaves, so the submit gets a long timeout.
const SUBMIT_TIMEOUT_MS = 90_000;

export function octenSearchAgent(given: OctenSearchAgentOptions<SearchAgentClient> = {}): Tool<SearchAgentInput, SearchAgentToolResult> {
  const options = resolveSearchAgentOptions(given);
  const { client } = options;
  return tool({
    description: options.description,
    inputSchema,
    execute: async (input: SearchAgentInput, { toolCallId, messages, abortSignal }): Promise<SearchAgentToolResult> => {
      const parsed = parseInput(input);
      const wait = { maxWaitMs: options.maxWaitMs, signal: abortSignal };
      if (parsed.kind === 'continue') return waitForTask(client, parsed.taskId, { ...wait, fresh: false, ignored: parsed.ignored });
      if (isAborted(abortSignal)) throw new OctenAbortError(undefined, { cause: abortSignal.reason });
      const res = await client.searchAgent
        .create(
          {
            messages: [{ role: 'user', content: parsed.query }],
            tier: options.tier,
            ...(options.responseFormat === undefined ? {} : { response_format: options.responseFormat }),
            ...(parsed.previousTaskId === undefined ? {} : { previous_task_id: parsed.previousTaskId }),
          },
          { timeout: SUBMIT_TIMEOUT_MS, ...requestOptions(abortSignal) },
        )
        .catch((err: unknown) => {
          throw submitError(err);
        });
      const taskId = nonEmpty(res.task_id);
      if (taskId === undefined) {
        throw new Error(`Search Agent replied without a task_id (request ${nonEmpty(res.request_id) ?? 'unknown'}). ${MAYBE_CREATED}`);
      }
      notify(options, taskId, {
        toolCallId,
        query: parsed.query,
        ...(parsed.previousTaskId === undefined ? {} : { previousTaskId: parsed.previousTaskId }),
        tier: options.tier,
        messages,
      });
      if (isAborted(abortSignal)) throw abortedWhileRunning(taskId, abortSignal);
      const submitted = { status: res.status === 'running' ? ('running' as const) : ('queued' as const), tier: nonEmpty(res.tier) ?? options.tier };
      return waitForTask(client, taskId, { ...wait, fresh: true, ignored: [], submitted });
    },
  });
}
