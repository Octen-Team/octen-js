import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import Octen, { OctenAPIError } from '../../src/index';

// Creates billed, persistent monitors on production: runs only with OCTEN_LIVE=1, OCTEN_LIVE_MONITOR=1 and
// OCTEN_API_KEY. The account may be shared: names carry a unique stamp, at most two monitors exist at a time,
// and only the monitors created here are deleted.
const apiKey = process.env.OCTEN_API_KEY ?? '';
const enabled = process.env.OCTEN_LIVE === '1' && process.env.OCTEN_LIVE_MONITOR === '1' && apiKey !== '';
const STAMP = `${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-${randomUUID().slice(0, 8)}`;
const WEBHOOK = 'https://example.com/octen-sdk-live';

describe.skipIf(!enabled)('live: Monitor API', () => {
  // Built in beforeAll: the suite body still runs at collection time when skipped, and an empty key throws.
  let client: Octen;
  beforeAll(() => {
    client = new Octen({ apiKey });
  });

  async function total(): Promise<number> {
    let n = 0;
    let cursor: string | undefined;
    do {
      const page = await client.monitors.list({ limit: 100, cursor });
      n += page.data?.monitors?.length ?? 0;
      cursor = page.data?.next_cursor || undefined;
    } while (cursor);
    return n;
  }

  // Covers a create that ran but lost its response: delete only exact-name matches.
  async function deleteByName(name: string): Promise<void> {
    const page = await client.monitors.list({ name, limit: 100 });
    for (const m of page.data?.monitors ?? []) {
      if (m.name === name && m.monitor_id) await client.monitors.delete(m.monitor_id);
    }
  }

  it('runs the whole monitor lifecycle', { timeout: 420_000 }, async () => {
    const names = [`[sdk-live] typescript ${STAMP}`, `[sdk-live] typescript page ${STAMP}`];
    const created: string[] = [];
    const log: unknown[] = [];
    try {
      expect(await total(), 'too many monitors on the account; run cleanup.py first').toBeLessThan(28);

      const m = await client.monitors.create({
        type: 'topic',
        name: names[0],
        topic: { query: 'solid-state battery breakthroughs' },
        schedule: { interval: '30d' },
        metadata: { suite: 'sdk-live' },
      });
      const id = m.data?.monitor_id as string;
      created.push(id);
      log.push(['create', id, m.request_id]);

      const got = await client.monitors.get(id);
      expect(got.data?.name).toBe(names[0]);
      expect(got.data?.status).toBe('active');
      expect((await client.monitors.list({ name: STAMP, limit: 5 })).data?.monitors?.map((x) => x.monitor_id)).toEqual([id]);

      const deadline = Date.now() + 300_000;
      let run = await client.monitors.getRun(id, m.data?.first_run_id as string);
      while (!['completed', 'skipped', 'failed'].includes(run.data?.status ?? '') && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 5000));
        run = await client.monitors.getRun(id, m.data?.first_run_id as string);
      }
      expect(['completed', 'skipped', 'failed']).toContain(run.data?.status);
      log.push(['first run', run.data?.status, run.request_id]);
      expect((await client.monitors.listRuns(id, { limit: 5 })).data?.runs?.length).toBeGreaterThanOrEqual(1);
      await client.monitors.listEvents(id, { limit: 5 });

      const upd = await client.monitors.update(id, { condition: 'major new results', metadata: { suite: 'sdk-live', step: 'update' } });
      expect(upd.data?.condition).toBe('major new results');
      expect((await client.monitors.update(id, { status: 'paused' })).data?.status).toBe('paused');
      expect((await client.monitors.update(id, { status: 'active' })).data?.status).toBe('active');

      // Booleans only: a failed assertion must not print a real signing secret.
      const first = (await client.monitors.update(id, { webhook: { url: WEBHOOK } })).data?.webhook?.secret;
      expect(typeof first === 'string' && first.startsWith('octen_whsec_'), 'adding a webhook returns a secret').toBe(true);
      const rotated = (await client.monitors.update(id, { webhook: { rotate_secret: true } })).data?.webhook?.secret;
      expect(typeof rotated === 'string' && rotated !== first, 'rotation returns a new secret').toBe(true);
      const removed = await client.monitors.update(id, { webhook: null, condition: null });
      expect(removed.data?.webhook ?? null).toBeNull();
      expect(removed.data?.condition ?? null).toBeNull();

      try {
        const trig = await client.monitors.trigger(id);
        expect(trig.data?.run_id).toBeTruthy();
        log.push(['trigger', trig.data?.run_id, trig.request_id]);
      } catch (e) {
        expect(e instanceof OctenAPIError && e.code === 409101, String(e)).toBe(true);
        log.push(['trigger', 409101]);
      }

      const page = await client.monitors.create({
        type: 'page',
        name: names[1],
        page: { urls: ['https://example.com/'] },
        schedule: { interval: '30d' },
      });
      const pid = page.data?.monitor_id as string;
      created.push(pid);
      expect((await client.monitors.get(pid)).data?.type).toBe('page');
      expect((await client.monitors.delete(pid)).data?.status).toBe('deleted');
      created.splice(created.indexOf(pid), 1);

      expect((await client.monitors.delete(id)).data?.status).toBe('deleted');
      created.splice(created.indexOf(id), 1);
      const gone = await client.monitors.get(id).catch((e: unknown) => e);
      expect(gone instanceof OctenAPIError && gone.status === 404 && gone.code === 404101).toBe(true);
    } finally {
      const failed: unknown[] = [];
      for (const id of created) await client.monitors.delete(id).catch((e: unknown) => failed.push([id, String(e)]));
      for (const name of names) await deleteByName(name).catch((e: unknown) => failed.push([name, String(e)]));
      console.log('[live-monitors]', JSON.stringify(log), '| monitors after:', await total(), '| cleanup failures:', JSON.stringify(failed));
      expect(failed).toEqual([]);
    }
  });
});
