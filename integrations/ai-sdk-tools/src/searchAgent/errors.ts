import { OctenAbortError, isOctenError } from '@octen.ai/sdk';
import type { OctenAPIError } from '@octen.ai/sdk';
import { isRecord } from '../shared.js';

export const MAYBE_CREATED =
  'The task may already have been created and billed, but no task_id came back. Do not retry automatically: tell the user that retrying may bill a second task.';
export const DO_NOT_RESUBMIT = 'Do not resubmit the same question.';
const INFLIGHT_HINT =
  'This account already has the maximum number of Search Agent tasks running; the limit is shared by all users of this app. Try again later.';
const PREVIOUS_NOT_SUCCEEDED =
  'previous_task_id must name a task that has succeeded. If that task is still running, call this tool with its task_id to wait for it first, then ask the follow-up.';
const PREVIOUS_NOT_FOUND = 'That previous_task_id does not exist or has expired. Ask the question again without previous_task_id.';

// Connection errors raised before the request left the machine (the SDK's retry check uses the same codes).
const PRE_SEND_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);

type APIErrorClass = new (init: ConstructorParameters<typeof OctenAPIError>[0] & { retryAfter: number | null }) => OctenAPIError;

// An Octen API error body: a non-zero numeric code and a message, as opposed to a proxy's HTML or an empty reply.
export function isEnvelope(body: unknown): body is { code: number; msg: string } {
  return isRecord(body) && typeof body['code'] === 'number' && body['code'] !== 0 && typeof body['msg'] === 'string';
}

export function apiStatus(err: unknown): number | undefined {
  return isOctenError(err) && 'status' in err && typeof err.status === 'number' ? err.status : undefined;
}

// The API's own message for an HTTP error, or '' when the body is not an Octen error body.
export function envelopeMessage(err: unknown): string {
  const body = apiStatus(err) === undefined ? undefined : (err as OctenAPIError).body;
  return isEnvelope(body) ? body.msg : '';
}

type Nested = { cause?: { cause?: { code?: unknown } | null } | null } | null | undefined;

// The SDK wraps fetch's TypeError, whose cause carries the system error code.
function preSendCode(err: unknown): unknown {
  return (err as Nested)?.cause?.cause?.code;
}

// isOctenError and name checks, not instanceof: the client may come from another copy of the SDK.
// 408 and 5xx may follow a write that ran, which is why the SDK does not retry them either.
export function submitCreatedNothing(err: unknown): boolean {
  if (!isOctenError(err)) return false;
  if (err.name === 'OctenValidationError') return true;
  const status = apiStatus(err);
  if (status !== undefined) return status >= 400 && status < 500 && status !== 408 && isEnvelope((err as OctenAPIError).body);
  return err.name === 'OctenConnectionError' && PRE_SEND_CODES.has(preSendCode(err) as string);
}

// Same class, status and request id as the SDK raised; only the message gains `suffix`.
// A class that cannot be rebuilt becomes a plain Error, so the advice is never lost.
export function withMessage(err: unknown, suffix: string): Error {
  const message = `${err instanceof Error ? err.message : String(err)} ${suffix}`;
  try {
    return rebuild(err, message);
  } catch {
    return new Error(message, { cause: err });
  }
}

function rebuild(err: unknown, message: string): Error {
  if (!isOctenError(err)) return new Error(message, { cause: err });
  if (apiStatus(err) !== undefined) {
    const api = err as OctenAPIError & { retryAfter?: number | null };
    const { status, code, requestId, body } = api;
    return new (api.constructor as APIErrorClass)({ status, code, requestId, body, message, retryAfter: api.retryAfter ?? null });
  }
  if (err.name === 'OctenValidationError') {
    const field = (err as Error & { field?: string }).field ?? 'input';
    return new (err.constructor as new (field: string, message: string) => Error)(field, message);
  }
  return new (err.constructor as new (message: string, options: { cause: unknown }) => Error)(message, { cause: (err as Error).cause });
}

export function submitError(err: unknown): unknown {
  if (!submitCreatedNothing(err)) return withMessage(err, MAYBE_CREATED);
  const status = apiStatus(err);
  const text = envelopeMessage(err);
  if (status === 429 && text.startsWith('Too many agent tasks in progress')) return withMessage(err, INFLIGHT_HINT);
  if (status === 400 && text.includes('previous_task_id')) {
    if (text.includes('must refer to a succeeded task')) return withMessage(err, PREVIOUS_NOT_SUCCEEDED);
    if (text.includes('not found or expired')) return withMessage(err, PREVIOUS_NOT_FOUND);
  }
  return err;
}

// A function, not an inline check: TypeScript keeps a narrowing from before an await.
export function isAborted(signal: AbortSignal | undefined): signal is AbortSignal {
  return signal?.aborted === true;
}

export function abortedWhileRunning(taskId: string, signal: AbortSignal): Error {
  return new OctenAbortError(
    `The call was aborted, but Search Agent task ${taskId} is still running and is billed as usual. Call this tool again with task_id "${taskId}" to get the result. ${DO_NOT_RESUBMIT}`,
    { cause: signal.reason },
  );
}
