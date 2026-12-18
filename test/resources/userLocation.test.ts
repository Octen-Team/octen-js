import { describe, expect, test } from 'vitest';
import { OctenValidationError } from '../../src/core/errors';
import { DesignSearchResource } from '../../src/resources/designSearch';
import { ImageSearchResource } from '../../src/resources/imageSearch';
import { SearchResource } from '../../src/resources/search';
import { VideoSearchResource } from '../../src/resources/videoSearch';
import { BASE, makeFetch } from './helpers';

// The API accepts user_location on /search, /search-premier, /broad-search (search_options) and
// /image-search (checked against production on 2026-12-17), in the shape PlaceUserLocation documents.
const loc = {
  type: 'approximate',
  city: 'San Francisco',
  region: 'California',
  country: 'US',
  timezone: 'America/Los_Angeles',
} as const;

describe('user_location', () => {
  test('search sends it top-level, unchanged', async () => {
    const { core, calls } = makeFetch();
    await new SearchResource(core).search({ query: 'q', user_location: loc });
    expect(calls).toEqual([{ url: `${BASE}/search`, body: { query: 'q', user_location: loc } }]);
  });

  test('searchPremier sends it top-level, unchanged', async () => {
    const { core, calls } = makeFetch();
    await new SearchResource(core).searchPremier({ query: 'q', user_location: { country: 'JP' } });
    expect(calls).toEqual([{ url: `${BASE}/search-premier`, body: { query: 'q', user_location: { country: 'JP' } } }]);
  });

  test('broadSearch sends it inside search_options', async () => {
    const { core, calls } = makeFetch();
    await new SearchResource(core).broadSearch({ query: 'q', search_options: { user_location: loc } });
    expect(calls).toEqual([{ url: `${BASE}/broad-search`, body: { query: 'q', search_options: { user_location: loc } } }]);
  });

  test('imageSearch sends it top-level, beside inputs', async () => {
    const { core, calls } = makeFetch();
    const params = { inputs: [{ type: 'text', data: 'coffee' }], user_location: loc } as const;
    await new ImageSearchResource(core).search(params);
    expect(calls).toEqual([{ url: `${BASE}/image-search`, body: params }]);
  });

  test('is absent from every body when unset', async () => {
    const { core, calls } = makeFetch();
    const res = new SearchResource(core);
    await res.search({ query: 'q' });
    await res.searchPremier({ query: 'q' });
    await res.broadSearch({ query: 'q', search_options: { count: 1 } });
    await new ImageSearchResource(core).search({ inputs: [{ type: 'text', data: 'q' }] });
    for (const c of calls) {
      expect(c.body).not.toHaveProperty('user_location');
      expect((c.body as { search_options?: object }).search_options ?? {}).not.toHaveProperty('user_location');
    }
  });

  // Enum values are checked at compile time only, as for result_type (see typeChecks below).
  test('an undocumented key is refused before sending', async () => {
    const { core, fetchImpl } = makeFetch();
    const err = await new SearchResource(core)
      .search({ query: 'q', user_location: { zip: '94103' } } as never)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OctenValidationError);
    expect((err as OctenValidationError).field).toBe('user_location.zip');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

// Compile-time checks: the type is accepted where the API takes it and nowhere else.
export function typeChecks(res: SearchResource, img: ImageSearchResource, video: VideoSearchResource, design: DesignSearchResource) {
  void res.search({ query: 'q', user_location: loc });
  void res.broadSearch({ query: 'q', search_options: { user_location: loc } });
  void img.search({ inputs: [{ type: 'text', data: 'q' }], user_location: loc });
  // @ts-expect-error type is approximate only
  void res.search({ query: 'q', user_location: { type: 'exact' } });
  // @ts-expect-error broad_search takes it inside search_options only
  void res.broadSearch({ query: 'q', user_location: loc });
  // @ts-expect-error news_search does not take it
  void res.newsSearch({ query: 'q', user_location: loc });
  // @ts-expect-error business_search does not take it
  void res.businessSearch({ query: 'q', user_location: loc });
  // @ts-expect-error pulse_search does not take it
  void res.pulseSearch({ query: 'q', user_location: loc });
  // @ts-expect-error video_search does not take it
  void video.search({ inputs: [{ type: 'text', data: 'q' }], user_location: loc });
  // @ts-expect-error design_search does not take it
  void design.search({ query: 'q', user_location: loc });
}
