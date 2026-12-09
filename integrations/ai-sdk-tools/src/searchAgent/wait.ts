import type { SearchAgentClient } from '../tools/searchAgent.js';

export type WaitOptions = {
  fresh: boolean;
  maxWaitMs: number;
  signal: AbortSignal | undefined;
  ignored: string[];
};

// Placeholder until the polling loop lands: one GET, 3 s after a fresh submit.
export async function waitForTask(client: SearchAgentClient, taskId: string, opts: WaitOptions): Promise<Record<string, unknown>> {
  if (opts.fresh) await new Promise((resolve) => setTimeout(resolve, 3_000));
  const res = await client.searchAgent.get(taskId);
  return { status: res.status, task_id: taskId, ...(opts.ignored.length > 0 ? { ignored: opts.ignored } : {}) };
}
