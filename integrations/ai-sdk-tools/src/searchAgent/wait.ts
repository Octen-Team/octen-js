import { isOctenError } from '@octen.ai/sdk';
import type { OctenAPIError, SearchAgentTask } from '@octen.ai/sdk';
import type { SearchAgentClient } from '../tools/searchAgent.js';
import { isRecord, nonEmpty } from '../shared.js';
import { DO_NOT_RESUBMIT, abortedWhileRunning, apiStatus, isAborted, isEnvelope, withMessage } from './errors.js';
import { keepWaiting, shapeTask } from './result.js';
import type { SearchAgentToolResult } from './result.js';

export type WaitOptions = {
  // true right after a submit; false when the model passed task_id.
  fresh: boolean;
  maxWaitMs: number;
  signal: AbortSignal | undefined;
  ignored: string[];
  // What the submit reply said, used if no poll succeeds.
  submitted?: { status: 'queued' | 'running'; tier?: string };
};

// The API refreshes a task every 2 s for its first 30 s and every 5 s after (by task age); polls follow that.
const FIRST_POLL_MS = 3_000;
const FAST_POLL_MS = 3_000;
const SLOW_POLL_MS = 5_000;
const FAST_WINDOW_MS = 30_000;
const POLL_TIMEOUT_MS = 15_000;
// The last poll starts this long before the deadline, and none starts with less than MIN_REMAINING_MS left.
const FINAL_POLL_LEAD_MS = 1_500;
const MIN_REMAINING_MS = 500;

const DEADLINE = Symbol('search agent wait deadline');

// AbortSignal.any needs Node 20.3; engines allows any Node 20.
function deadlineSignal(ms: number, caller: AbortSignal | undefined) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(DEADLINE), ms);
  const onCaller = () => controller.abort(caller?.reason);
  if (caller?.aborted === true) onCaller();
  else caller?.addEventListener('abort', onCaller, { once: true });
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer);
      caller?.removeEventListener('abort', onCaller);
    },
  };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || ms <= 0) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

// Worth another poll: the network, a timeout, 408, 429, 5xx, or a 2xx the SDK could not read.
function isTransient(err: unknown): boolean {
  if (!isOctenError(err)) return false;
  if (err.name === 'OctenConnectionError' || err.name === 'OctenTimeoutError') return true;
  const status = apiStatus(err);
  return status !== undefined && ((status >= 200 && status < 300) || status === 408 || status === 429 || status >= 500);
}

function summary(err: unknown): string {
  const status = apiStatus(err);
  const text = err instanceof Error ? err.message : String(err);
  return (status === undefined ? text : `HTTP ${status}: ${text}`).slice(0, 300);
}

function fatal(err: unknown, taskId: string): Error {
  if (apiStatus(err) === 404 && isEnvelope((err as OctenAPIError).body)) {
    return withMessage(
      err,
      `Search Agent task ${taskId} does not exist or has expired (tasks are kept 7 days). Submit the question again if it is still needed.`,
    );
  }
  return withMessage(err, `The task_id is ${taskId}; the task may still be running and is billed as usual. ${DO_NOT_RESUBMIT}`);
}

export async function waitForTask(client: SearchAgentClient, taskId: string, opts: WaitOptions): Promise<SearchAgentToolResult> {
  const start = Date.now();
  const deadline = start + opts.maxWaitMs;
  const wait = deadlineSignal(opts.maxWaitMs, opts.signal);
  const ctx = { ignored: opts.ignored };
  let status: 'queued' | 'running' | 'unknown' = opts.submitted?.status ?? 'unknown';
  let tier = opts.submitted?.tier;
  let lastError: string | undefined;
  try {
    let at = opts.fresh ? start + FIRST_POLL_MS : start;
    for (;;) {
      const finalAt = deadline - FINAL_POLL_LEAD_MS;
      const last = at >= finalAt;
      await sleep((last ? Math.max(finalAt, Date.now()) : at) - Date.now(), wait.signal);
      if (isAborted(opts.signal)) throw abortedWhileRunning(taskId, opts.signal);
      if (wait.signal.aborted || deadline - Date.now() < MIN_REMAINING_MS) break;
      const pollStart = Date.now();
      let task: SearchAgentTask | undefined;
      try {
        task = await client.searchAgent.get(taskId, {
          signal: wait.signal,
          timeout: Math.min(POLL_TIMEOUT_MS, deadline - pollStart),
        });
      } catch (err) {
        if (isAborted(opts.signal)) throw abortedWhileRunning(taskId, opts.signal);
        if (wait.signal.aborted) {
          lastError ??= 'A status check was still in progress when the wait ended.';
          break;
        }
        if (!isTransient(err)) throw fatal(err, taskId);
        lastError = summary(err);
      }
      if (task !== undefined) {
        const raw: unknown = isRecord(task) ? task.status : undefined;
        if (typeof raw !== 'string') {
          lastError = 'The reply had no task status.';
        } else if (raw === 'queued' || raw === 'running') {
          status = raw;
          tier = nonEmpty(task.tier) ?? tier;
          lastError = undefined;
        } else {
          return shapeTask(task, taskId, raw, ctx);
        }
      }
      if (last) break;
      const interval = opts.fresh && pollStart - start < FAST_WINDOW_MS ? FAST_POLL_MS : SLOW_POLL_MS;
      at = pollStart + interval;
    }
  } finally {
    wait.dispose();
  }
  const pending = {
    status,
    task_id: taskId,
    ...(tier === undefined ? {} : { tier }),
    waited_seconds: Math.round((Date.now() - start) / 1000),
    ...(lastError === undefined ? {} : { last_error: lastError }),
    next: keepWaiting(taskId),
  };
  return opts.ignored.length === 0 ? pending : { ...pending, ignored: [...opts.ignored] };
}
