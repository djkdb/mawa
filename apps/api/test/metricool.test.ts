import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, createDeps, type AppDeps } from '../src/app.js';
import { loadConfig } from '../src/config.js';
// @ts-expect-error plain JS test helper
import { startFakeMetricool } from '../../../e2e/fakes/fake-metricool.mjs';

type Fake = { base: string; url: string; calls: string[]; close: () => Promise<void> };

describe('Metricool (OAuth + MCP, against a fake Metricool)', () => {
  let fake: Fake;
  let deps: AppDeps;
  let app: ReturnType<typeof createApp>;
  beforeAll(async () => {
    fake = await startFakeMetricool();
    const dir = await mkdtemp(join(tmpdir(), 'mawa-mc-'));
    deps = await createDeps(loadConfig({ AGENT_MODE: 'real', LLM_PROVIDER: 'scripted', METRICOOL_MCP_URL: fake.url, TOKEN_STORE_PATH: join(dir, 't.json'), AUDIT_LOG_PATH: join(dir, 'a.jsonl'), JARVIS_STORE_PATH: join(dir, 'j.json') }));
    app = createApp(deps);
  });
  afterAll(() => fake.close());

  /** start → Metricool's consent (the fake approves) → our callback. */
  async function signIn(mutate?: (u: URL) => void) {
    const start = await app.request('/auth/metricool/start');
    expect(start.status).toBe(302);
    const authorize = new URL(start.headers.get('location')!);
    mutate?.(authorize);
    const consent = await fetch(authorize, { redirect: 'manual' });
    const back = new URL(consent.headers.get('location')!);
    return { authorize, callback: await app.request(`${back.pathname}${back.search}`) };
  }

  it('asks for read only (mcp:read) with PKCE, then reads posts and best times through the adapter', async () => {
    const { authorize, callback } = await signIn();
    expect(authorize.searchParams.get('scope')).toBe('mcp:read');
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(callback.headers.get('location')).toMatch(/connected=metricool/);

    const status = (await (await app.request('/api/status')).json()) as { integrations: { metricool: { status: string } }; realMode: { servers: string[] } };
    expect(status.integrations.metricool.status).toBe('connected');
    expect(status.realMode.servers).toContain('metricool');
    expect(JSON.stringify(status)).not.toContain('fake-access');

    const v = (await (await app.request('/api/jarvis/content')).json()) as { source: string; posts: Array<{ title: string; sourceId: string }>; bestTimes: Array<{ hour: number }> };
    expect(v.source).toBe('metricool');
    expect(v.posts.map((p) => p.title)).toContain('[가짜] USB 천천히 꽂으면 느려져요 🔌');
    expect(v.posts.every((p) => p.sourceId.startsWith('metricool:media:'))).toBe(true);
    expect(v.bestTimes.map((b) => b.hour).sort()).toEqual([17, 20, 21]);

    const test = (await (await app.request('/api/integrations/metricool/test', { method: 'POST' })).json()) as { ok: boolean };
    expect(test.ok).toBe(true);
    expect(fake.calls).not.toContain('createScheduledPost');
  }, 30_000);

  it('refreshes an expired access token with the registered client before reading', async () => {
    const t = deps.store.get('metricool')!;
    await deps.store.set({ ...t, expiresAt: Date.now() - 1000 });
    const fresh = await deps.oauth.freshMetricoolToken();
    expect(fresh!.accessToken).not.toBe(t.accessToken);
    expect(fresh!.expiresAt!).toBeGreaterThan(Date.now());
  });

  it('refuses a grant that includes write access (scheduling posts)', async () => {
    await app.request('/auth/metricool/disconnect', { method: 'POST' });
    const { callback } = await signIn((u) => u.searchParams.set('scope', 'mcp:read mcp:write'));
    expect(callback.headers.get('location')).toMatch(/auth_error=metricool/);
    expect(deps.store.get('metricool')).toBeNull();
  }, 30_000);
});
