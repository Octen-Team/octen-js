import { vi } from 'vitest';
import { HttpCore } from '../../src/core/http';

export const BASE = 'https://api.example.com';

export type Captured = { url: string; body: unknown };
export type CapturedRequest = Captured & { method: string };

export function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

/** Fake fetch: records each request's URL and parsed body, and returns the given response body. */
export function makeFetch(responseBody: unknown = { code: 0, request_id: 'req_1' }) {
  const calls: Captured[] = [];
  const requests: CapturedRequest[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const body = init?.body === undefined ? undefined : (JSON.parse(String(init.body)) as unknown);
    calls.push({ url: String(input), body });
    requests.push({ method: init?.method ?? 'GET', url: String(input), body });
    return jsonResponse(responseBody);
  }) as unknown as typeof fetch;
  const core = new HttpCore({
    apiKey: 'sk-test',
    baseURL: BASE,
    timeoutMs: 1000,
    maxRetries: 0,
    defaultHeaders: {},
    fetch: fetchImpl,
  });
  return { core, calls, requests, fetchImpl };
}
