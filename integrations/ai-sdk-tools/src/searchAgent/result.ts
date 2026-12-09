import type { SearchAgentTask } from '@octen.ai/sdk';
import { isRecord, nonEmpty } from '../shared.js';
import { DO_NOT_RESUBMIT } from './errors.js';

export type SearchAgentSource = { title?: string; url: string };
type Common = { task_id: string; ignored?: string[] };

// Fields with no value are left out; `status` tells the shapes apart.
export type SearchAgentToolResult = Common &
  (
    | {
        status: 'succeeded';
        tier?: string;
        billed_tier?: string;
        cost?: number;
        answer: string;
        sources: SearchAgentSource[];
        stop_reason?: string;
        note: string;
        request_id?: string;
      }
    | { status: 'queued' | 'running' | 'unknown'; tier?: string; waited_seconds: number; last_error?: string; next: string }
    | { status: 'unrecognized'; raw_status: string; next: string }
    | { status: 'failed'; error: { code?: string; message?: string }; note: string }
    | { status: 'cancelled'; cost?: number; note: string }
  );

export type ResultContext = { ignored: string[] };

const EARLY_STOPS = new Set(['budget_reached', 'time_limit_reached']);

export function keepWaiting(taskId: string): string {
  return `The task is still running. Call this tool again with task_id "${taskId}" to keep waiting. ${DO_NOT_RESUBMIT}`;
}

function withIgnored<T extends object>(result: T, ctx: ResultContext): T & { ignored?: string[] } {
  return ctx.ignored.length === 0 ? result : { ...result, ignored: [...ctx.ignored] };
}

// The API returns no question with a task, so a model that mixed up task_id and previous_task_id is told plainly.
function ignoredQueryNote(taskId: string, ctx: ResultContext): string {
  if (!ctx.ignored.includes('query')) return '';
  return (
    ` This result is for the earlier task ${taskId}, not an answer to the \`query\` you sent, which was ignored because task_id was set.` +
    ' For a new question call this tool with only `query`; for a follow-up on a succeeded task pass its id as `previous_task_id` together with `query`.'
  );
}

// Annotation order is the order of the [^n] markers in the answer; the first title seen for a URL is kept.
function sourcesOf(annotations: unknown): SearchAgentSource[] {
  const seen = new Map<string, SearchAgentSource>();
  for (const item of Array.isArray(annotations) ? annotations : []) {
    const citation = isRecord(item) && isRecord(item['url_citation']) ? item['url_citation'] : undefined;
    const url = nonEmpty(citation?.['url']);
    if (url === undefined || seen.has(url)) continue;
    const title = nonEmpty(citation?.['title']);
    seen.set(url, title === undefined ? { url } : { title, url });
  }
  return [...seen.values()];
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function optional<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

// For a task whose status is final or not one this tool knows; queued and running are shaped by the wait loop.
export function shapeTask(task: SearchAgentTask, taskId: string, status: string, ctx: ResultContext): SearchAgentToolResult {
  const meta = isRecord(task.meta) ? task.meta : {};
  const cost = finiteNumber(meta['cost']);
  if (status === 'succeeded') {
    const message = Array.isArray(task.choices) && isRecord(task.choices[0]) ? task.choices[0]['message'] : undefined;
    const content = isRecord(message) && typeof message['content'] === 'string' ? message['content'] : '';
    const stopReason = nonEmpty(task.stop_reason);
    const notes = [
      content === '' ? 'The task succeeded but returned no answer.' : '',
      stopReason !== undefined && EARLY_STOPS.has(stopReason) ? `The agent stopped early (${stopReason}); the answer may be incomplete.` : '',
      `For a follow-up question call this tool with previous_task_id "${taskId}" and the new query.`,
    ];
    return withIgnored(
      {
        status: 'succeeded',
        task_id: taskId,
        ...optional('tier', nonEmpty(task.tier)),
        ...optional('billed_tier', nonEmpty(meta['billed_tier'])),
        ...optional('cost', cost),
        answer: content,
        sources: sourcesOf(isRecord(message) ? message['annotations'] : undefined),
        ...optional('stop_reason', stopReason),
        note: notes.filter((n) => n !== '').join(' ') + ignoredQueryNote(taskId, ctx),
        ...optional('request_id', nonEmpty(task.request_id)),
      },
      ctx,
    );
  }
  if (status === 'failed') {
    const error = isRecord(task.error) ? task.error : {};
    return withIgnored(
      {
        status: 'failed',
        task_id: taskId,
        error: { ...optional('code', nonEmpty(error['code'])), ...optional('message', nonEmpty(error['message'])) },
        note: 'Failed tasks are not billed. You may rephrase the question and submit it again.' + ignoredQueryNote(taskId, ctx),
      },
      ctx,
    );
  }
  if (status === 'cancelled') {
    return withIgnored(
      {
        status: 'cancelled',
        task_id: taskId,
        ...optional('cost', cost),
        note: "A task cancelled after it started is billed. Whether to submit it again is the user's decision." + ignoredQueryNote(taskId, ctx),
      },
      ctx,
    );
  }
  return withIgnored(
    {
      status: 'unrecognized',
      raw_status: status,
      task_id: taskId,
      next: `The task reported status "${status}", which this tool does not recognize. Tell the user the task_id and this status; do not call again right away. ${DO_NOT_RESUBMIT}`,
    },
    ctx,
  );
}
