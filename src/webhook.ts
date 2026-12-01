import { OctenWebhookVerificationError } from './core/errors';

// Algorithm from https://docs.octen.ai/api-reference/monitor-webhooks (Verify the Signature):
// signature = "sha256=" + hex(HMAC-SHA256(key, timestamp + "." + raw body)); key = base32hex-decoded secret.
const PREFIX = 'octen_whsec_';
const B32HEX = '0123456789ABCDEFGHIJKLMNOPQRSTUV';
const SIGNATURE = /^sha256=[0-9a-f]{64}$/;
// Unix seconds have 10 digits until 2286; a longer value can't be inside the tolerance.
const TIMESTAMP = /^[0-9]{1,12}$/;

export type WebhookHeaders = Headers | Record<string, string | readonly string[] | undefined>;

export type VerifyWebhookInput = {
  /** The raw request body, exactly as received (don't re-serialize the JSON). */
  body: string | Uint8Array;
  /** The request headers; names are matched case-insensitively. */
  headers: WebhookHeaders;
  /** The monitor's webhook.secret (octen_whsec_...). */
  secret: string;
  /** Maximum age of X-Octen-Timestamp in seconds, either direction. Default 300. */
  toleranceSeconds?: number | undefined;
  /** Current time in milliseconds; defaults to Date.now. */
  now?: (() => number) | undefined;
};

function fail(message: string): never {
  throw new OctenWebhookVerificationError(message);
}

function decodeSecret(secret: unknown): Uint8Array {
  if (typeof secret !== 'string' || !secret.startsWith(PREFIX)) fail('The webhook secret must start with octen_whsec_.');
  const encoded = secret.slice(PREFIX.length);
  if (encoded.length !== 52) fail('The webhook secret is malformed.');
  const out = new Uint8Array(32);
  let bits = 0;
  let value = 0;
  let index = 0;
  for (const c of encoded) {
    const v = B32HEX.indexOf(c);
    if (v < 0) fail('The webhook secret is malformed.');
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      if (index < 32) out[index] = (value >> bits) & 0xff;
      index += 1;
    }
  }
  if (index !== 32) fail('The webhook secret is malformed.');
  return out;
}

function header(headers: WebhookHeaders, name: string): string {
  let value: string | readonly string[] | null | undefined;
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    value = headers.get(name);
  } else {
    for (const [key, v] of Object.entries(headers as Record<string, string | readonly string[] | undefined>)) {
      if (key.toLowerCase() === name) value = v;
    }
  }
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first !== 'string') fail(`Missing ${name} header.`);
  return first;
}

function hexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Verifies that a Monitor webhook request came from Octen. Rejects with OctenWebhookVerificationError when the
 * request must be refused (answer 401). Uses Web Crypto, so it also runs on Deno, Bun and Cloudflare Workers.
 */
export async function verifyWebhook(input: VerifyWebhookInput): Promise<void> {
  const { body, headers, secret } = input;
  if (typeof body !== 'string' && !(body instanceof Uint8Array)) {
    throw new TypeError('body must be the raw request body as a string or Uint8Array.');
  }
  const tolerance = input.toleranceSeconds ?? 300;
  // NaN or Infinity would make every timestamp look fresh.
  if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0) {
    fail('The tolerance must be a finite, non-negative number of seconds.');
  }
  const key = decodeSecret(secret);
  const signature = header(headers, 'x-octen-signature');
  const timestamp = header(headers, 'x-octen-timestamp');
  if (!TIMESTAMP.test(timestamp)) fail('The x-octen-timestamp header is not a Unix timestamp.');
  const current = (input.now ?? Date.now)();
  if (!Number.isFinite(current)) fail('The reference time is not a finite number.');
  if (Math.abs(current / 1000 - Number(timestamp)) > tolerance) fail('The x-octen-timestamp is outside the tolerance.');
  if (!SIGNATURE.test(signature)) fail('The signature does not match.');

  const encoder = new TextEncoder();
  const bodyBytes = typeof body === 'string' ? encoder.encode(body) : body;
  const prefix = encoder.encode(`${timestamp}.`);
  const signed = new Uint8Array(prefix.length + bodyBytes.length);
  signed.set(prefix);
  signed.set(bodyBytes, prefix.length);
  const cryptoKey = await globalThis.crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  // subtle.verify compares in constant time.
  const ok = await globalThis.crypto.subtle.verify('HMAC', cryptoKey, hexBytes(signature.slice(7)), signed);
  if (!ok) fail('The signature does not match.');
}
