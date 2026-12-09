import { Octen } from '@octen.ai/sdk';
import { vi } from 'vitest';

export type ApiCall = { method: string; url: string; body?: unknown; at: number; signal?: AbortSignal | null };
type Handler = (call: ApiCall, init: RequestInit | undefined, index: number) => Response | Promise<Response>;

// A fake Octen API that routes POST /v1/agent and GET /v1/agent/{id} to the given handlers and records each call.
export function fakeApi(handlers: { post?: Handler; get?: Handler }) {
  const calls: ApiCall[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const call: ApiCall = {
      method,
      url: String(input),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      at: Date.now(),
      signal: init?.signal ?? null,
    };
    const handler = method === 'POST' ? handlers.post : handlers.get;
    const index = calls.filter((c) => c.method === method).length;
    calls.push(call);
    if (handler === undefined) throw new Error(`unexpected ${method} ${call.url}`);
    return await handler(call, init, index);
  }) as typeof fetch;
  return {
    calls,
    posts: () => calls.filter((c) => c.method === 'POST'),
    gets: () => calls.filter((c) => c.method === 'GET'),
    fetch: fetchImpl,
    client: (options: { maxRetries?: number; timeout?: number } = {}) =>
      new Octen({ apiKey: 'test-key', fetch: fetchImpl, maxRetries: 0, ...options }),
  };
}

export type Fixture = { http_status: number; body: unknown };

export function respond(f: Fixture, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(f.body), { status: f.http_status, headers: { 'content-type': 'application/json', ...headers } });
}

export function envelope(status: number, msg: string, code = status): Response {
  return respond({ http_status: status, body: { code, msg, request_id: `req-${status}` } });
}

export function task(status: string, extra: Record<string, unknown> = {}): Response {
  return respond({
    http_status: 200,
    body: { request_id: 'req-get', task_id: 'agent-1', tier: 'low', status, created_at: 1, ...extra },
  });
}

// Rejects once the request's signal aborts, like a real fetch would.
export function hang(init: RequestInit | undefined): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    const fail = () => reject(signal?.reason ?? new DOMException('aborted', 'AbortError'));
    if (signal?.aborted === true) fail();
    else signal?.addEventListener('abort', fail, { once: true });
  });
}

export function after<T>(ms: number, value: () => T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value()), ms));
}

// Calls execute the way the AI SDK does.
export function call(
  t: { execute?: unknown },
  input: unknown,
  options: { abortSignal?: AbortSignal; toolCallId?: string; messages?: unknown[] } = {},
): Promise<unknown> {
  const execute = t.execute as (input: unknown, options: unknown) => Promise<unknown>;
  return execute(input, {
    toolCallId: options.toolCallId ?? 't1',
    messages: options.messages ?? [],
    abortSignal: options.abortSignal,
    context: undefined,
  });
}

// Advances fake timers until the promise settles; fails the test if it is still pending after maxMs.
export async function drive<T>(promise: Promise<T>, maxMs = 2_000_000, stepMs = 250): Promise<T> {
  const state: { done: boolean; ok?: boolean; value?: T; error?: unknown } = { done: false };
  promise.then(
    (value) => Object.assign(state, { done: true, ok: true, value }),
    (error: unknown) => Object.assign(state, { done: true, ok: false, error }),
  );
  for (let t = 0; t <= maxMs && !state.done; t += stepMs) await vi.advanceTimersByTimeAsync(stepMs);
  if (!state.done) throw new Error(`still pending after ${maxMs} ms`);
  if (state.ok !== true) throw state.error;
  return state.value as T;
}

export async function failure(promise: Promise<unknown>, maxMs?: number): Promise<Error> {
  try {
    await drive(promise, maxMs);
  } catch (e) {
    return e as Error;
  }
  throw new Error('expected a rejection');
}
