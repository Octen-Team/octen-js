import { Octen, OctenValidationError } from '@octen.ai/sdk';
import { describe, expect, it } from 'vitest';
import { octenSearchAgent, resolveSearchAgentOptions } from '../src/tools/searchAgent.js';
import type { OctenSearchAgentOptions } from '../src/tools/searchAgent.js';

const client = new Octen({ apiKey: 'test-key' });

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

function rejects(options: Record<string, unknown>, field: string) {
  const err = thrown(() => octenSearchAgent({ client, ...options } as OctenSearchAgentOptions));
  expect(err).toBeInstanceOf(OctenValidationError);
  expect((err as OctenValidationError).field).toBe(field);
}

describe('octenSearchAgent options', () => {
  it('rejects unknown options, including timeout', () => {
    rejects({ tiers: 'low' }, 'tiers');
    const err = thrown(() => octenSearchAgent({ apiKey: 'k', timeout: 1000 } as unknown as OctenSearchAgentOptions));
    expect(err).toBeInstanceOf(OctenValidationError);
    expect((err as OctenValidationError).field).toBe('timeout');
    expect((err as Error).message).toContain('maxWaitSeconds');
  });

  it('rejects an invalid tier and maxWaitSeconds', () => {
    rejects({ tier: 'max' }, 'tier');
    for (const value of [4, 1801, 10.5, '60']) rejects({ maxWaitSeconds: value }, 'maxWaitSeconds');
  });

  it('rejects onTaskCreated that is not a function', () => {
    rejects({ onTaskCreated: 'log' }, 'onTaskCreated');
  });

  // Each shape is one the API answers with 400 (agentapi request checks) or the SDK refuses before sending.
  it('rejects invalid responseFormat shapes', () => {
    const cases: [unknown, string][] = [
      [{}, 'responseFormat.type'],
      [{ type: 'json' }, 'responseFormat.type'],
      [{ type: 'json_schema' }, 'responseFormat.schema'],
      [{ type: 'text', schema: { type: 'object' } }, 'responseFormat.schema'],
      [{ type: 'json_schema', schema: { type: 'array' } }, 'responseFormat.schema'],
      [{ type: 'json_schema', schema: { type: 'object' }, foo: 1 }, 'responseFormat.foo'],
      [{ type: 'json_schema', schema: new Map() }, 'responseFormat.schema'],
      [{ type: 'json_schema', schema: { type: 'object', properties: { n: { type: 'number', minimum: NaN } } } }, 'responseFormat.schema.properties.n.minimum'],
      [{ type: 'json_schema', schema: { type: 'object', enum: [1, undefined, 3] } }, 'responseFormat.schema.enum[1]'],
      ['json', 'responseFormat'],
    ];
    for (const [responseFormat, field] of cases) rejects({ responseFormat }, field);
  });

  it('snapshots a valid schema so later changes to the original are not sent', () => {
    const schema = { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] };
    const resolved = resolveSearchAgentOptions({ client, responseFormat: { type: 'json_schema', schema } });
    expect(resolved.responseFormat).toEqual({ type: 'json_schema', schema });
    schema.required.push('other');
    expect(resolved.responseFormat).toEqual({
      type: 'json_schema',
      schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    });
  });

  it('rejects a client without searchAgent and names SDK 0.7.0', () => {
    const old = { search: {}, imageSearch: {}, placeSearch: {}, designSearch: {}, extract: {} };
    const err = thrown(() => octenSearchAgent({ client: old } as unknown as OctenSearchAgentOptions));
    expect(err).toBeInstanceOf(OctenValidationError);
    expect(String((err as Error).message)).toContain('0.7.0');
  });

  it('defaults to tier auto and a 180 s wait', () => {
    const resolved = resolveSearchAgentOptions({ client });
    expect(resolved.tier).toBe('auto');
    expect(resolved.maxWaitMs).toBe(180_000);
    expect(resolved.responseFormat).toBeUndefined();
  });

  it('builds a tool with the given description', () => {
    const t = octenSearchAgent({ client, description: 'custom' });
    expect(t.description).toBe('custom');
  });
});
