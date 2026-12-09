import { Octen, OctenValidationError } from '@octen.ai/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  octenBroadSearch,
  octenBusinessSearch,
  octenDesignSearch,
  octenExtract,
  octenImageSearch,
  octenNewsSearch,
  octenPlaceSearch,
  octenPulseSearch,
  octenSearchAgent,
  octenWebSearch,
  octenWebSearchPremier,
} from '../src/index.js';
import { clientFor, recordingFetch } from './helpers.js';

const FACTORIES = {
  octenWebSearch,
  octenWebSearchPremier,
  octenBroadSearch,
  octenNewsSearch,
  octenBusinessSearch,
  octenPlaceSearch,
  octenPulseSearch,
  octenExtract,
  octenImageSearch,
  octenDesignSearch,
  octenSearchAgent,
};

describe('public entry point', () => {
  it('exports exactly the eleven factories at runtime', async () => {
    const mod = await import('../src/index.js');
    expect(Object.keys(mod).sort()).toEqual(Object.keys(FACTORIES).sort());
  });

  it.each(Object.entries(FACTORIES))('%s returns a tool with description, inputSchema and execute', (_name, factory) => {
    const { fakeFetch } = recordingFetch(() => new Response('{}'));
    const t = factory({ client: clientFor(fakeFetch) });
    expect(typeof t.description).toBe('string');
    expect(t.inputSchema).toBeDefined();
    expect(typeof t.execute).toBe('function');
  });
});

// Misconfiguration must fail when the tool is built, not on the model's first call.
describe('factory-time validation', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(Object.entries(FACTORIES))('%s throws OctenValidationError for client plus apiKey', (_name, factory) => {
    // The factories' option types differ (Search Agent takes no timeout), so call through a plain signature.
    const build = factory as (options: unknown) => unknown;
    let err: unknown;
    try {
      build({ client: new Octen({ apiKey: 'k' }), apiKey: 'k' });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(OctenValidationError);
    expect((err as OctenValidationError).field).toBe('apiKey');
  });

  it.each(Object.entries(FACTORIES))('%s throws when no apiKey is passed and OCTEN_API_KEY is unset', (_name, factory) => {
    vi.stubEnv('OCTEN_API_KEY', '');
    let err: unknown;
    try {
      factory();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(OctenValidationError);
    expect((err as OctenValidationError).field).toBe('apiKey');
  });
});

