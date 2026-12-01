import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OctenWebhookVerificationError } from '../src/core/errors';
import { verifyWebhook } from '../src/webhook';

// Test data from the Monitor Webhooks docs ("Test Data"); the body has no trailing newline.
const V = JSON.parse(readFileSync(new URL('./fixtures/webhook_vector.json', import.meta.url), 'utf8')) as {
  secret: string;
  timestamp: string;
  signature: string;
  body: string;
};
const TS = Number(V.timestamp) * 1000;
const now = () => TS;

function headers(over: Record<string, string | undefined> = {}): Record<string, string> {
  const h: Record<string, string | undefined> = { 'X-Octen-Signature': V.signature, 'X-Octen-Timestamp': V.timestamp, ...over };
  return Object.fromEntries(Object.entries(h).filter(([, v]) => v !== undefined)) as Record<string, string>;
}

async function rejects(p: Promise<void>, match?: RegExp): Promise<OctenWebhookVerificationError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(OctenWebhookVerificationError);
  if (match) expect((err as Error).message).toMatch(match);
  expect((err as Error).message).not.toContain(V.secret.slice('octen_whsec_'.length, 32));
  return err as OctenWebhookVerificationError;
}

describe('verifyWebhook', () => {
  it('W1 the docs vector passes, as a string or as bytes', async () => {
    await expect(verifyWebhook({ body: V.body, headers: headers(), secret: V.secret, now })).resolves.toBeUndefined();
    const bytes = new TextEncoder().encode(V.body);
    await expect(verifyWebhook({ body: bytes, headers: headers(), secret: V.secret, now })).resolves.toBeUndefined();
  });

  it('W2 a changed body fails', async () => {
    await rejects(verifyWebhook({ body: V.body.replace('849', '848'), headers: headers(), secret: V.secret, now }), /signature/);
  });

  it.each([301, -301])('W3 a timestamp %i s off fails', async (offset) => {
    await rejects(verifyWebhook({ body: V.body, headers: headers(), secret: V.secret, now: () => TS + offset * 1000 }), /timestamp/);
  });

  it('W3 the tolerance is adjustable', async () => {
    await expect(
      verifyWebhook({ body: V.body, headers: headers(), secret: V.secret, now: () => TS + 301_000, toleranceSeconds: 600 }),
    ).resolves.toBeUndefined();
  });

  it('W4 a signature without sha256= fails', async () => {
    await rejects(verifyWebhook({ body: V.body, headers: headers({ 'X-Octen-Signature': V.signature.slice(7) }), secret: V.secret, now }));
  });

  it('W5 a secret with the wrong prefix fails', async () => {
    await rejects(verifyWebhook({ body: V.body, headers: headers(), secret: V.secret.replace('octen_whsec_', 'whsec_'), now }), /secret/);
  });

  it.each([
    ['bad-char', `octen_whsec_${'W'.repeat(52)}`],
    ['bad-length', `octen_whsec_${'0'.repeat(51)}`],
    ['lowercase', `octen_whsec_${V.secret.slice('octen_whsec_'.length).toLowerCase()}`],
  ])('W6 a malformed secret fails (%s)', async (_id, secret) => {
    await rejects(verifyWebhook({ body: V.body, headers: headers(), secret, now }), /secret/);
  });

  it('W7 header names are case-insensitive, with a plain object or Headers', async () => {
    const lower = { 'x-octen-signature': V.signature, 'x-octen-timestamp': V.timestamp };
    await expect(verifyWebhook({ body: V.body, headers: lower, secret: V.secret, now })).resolves.toBeUndefined();
    await expect(verifyWebhook({ body: V.body, headers: new Headers(lower), secret: V.secret, now })).resolves.toBeUndefined();
  });

  it.each(['X-Octen-Signature', 'X-Octen-Timestamp'])('W7 a missing %s fails', async (name) => {
    await rejects(verifyWebhook({ body: V.body, headers: headers({ [name]: undefined }), secret: V.secret, now }), new RegExp(name, 'i'));
  });

  it('a header given as an array uses its first value (Node IncomingHttpHeaders)', async () => {
    const h = { 'x-octen-signature': [V.signature], 'x-octen-timestamp': V.timestamp };
    await expect(verifyWebhook({ body: V.body, headers: h, secret: V.secret, now })).resolves.toBeUndefined();
  });

  it.each([
    ['non-numeric', 'soon'],
    ['Arabic-Indic digits', [...V.timestamp].map((d) => String.fromCharCode(0x0660 + Number(d))).join('')],
    ['oversized', '9'.repeat(400)],
  ])('a %s timestamp fails', async (_id, ts) => {
    await rejects(verifyWebhook({ body: V.body, headers: headers({ 'X-Octen-Timestamp': ts }), secret: V.secret, now }), /timestamp/);
  });

  it('a non-ASCII signature fails cleanly', async () => {
    await rejects(verifyWebhook({ body: V.body, headers: headers({ 'X-Octen-Signature': 'sha256=é' }), secret: V.secret, now }));
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])('a non-finite clock (%s) fails closed', async (t) => {
    await rejects(verifyWebhook({ body: V.body, headers: headers(), secret: V.secret, now: () => t }), /time/);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])('an invalid tolerance (%s) fails closed', async (tolerance) => {
    await rejects(
      verifyWebhook({ body: V.body, headers: headers(), secret: V.secret, now, toleranceSeconds: tolerance }),
      /tolerance/,
    );
  });
});
