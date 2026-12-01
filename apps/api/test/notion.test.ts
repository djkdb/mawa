import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, createDeps, type AppDeps } from '../src/app.js';
import { loadConfig } from '../src/config.js';
// @ts-expect-error plain JS test helper
import { startFakeNotion } from '../../../e2e/fakes/fake-notion.mjs';

describe('Notion (OAuth + MCP, against a fake Notion)', () => {
  let fake: { url: string; calls: string[]; close: () => Promise<void> };
  let deps: AppDeps;
  let app: ReturnType<typeof createApp>;
  beforeAll(async () => {
    fake = await startFakeNotion();
    const dir = await mkdtemp(join(tmpdir(), 'mawa-nt-'));
    deps = await createDeps(loadConfig({ AGENT_MODE: 'real', LLM_PROVIDER: 'scripted', NOTION_MCP_URL: fake.url, TOKEN_STORE_PATH: join(dir, 't.json'), AUDIT_LOG_PATH: join(dir, 'a.jsonl'), JARVIS_STORE_PATH: join(dir, 'j.json') }));
    app = createApp(deps);
  });
  afterAll(() => fake.close());

  it('signs in with PKCE, then the tracker scan turns a dated note into a suggestion; only read tools are called', async () => {
    const start = await app.request('/auth/notion/start');
    const authorize = new URL(start.headers.get('location')!);
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    const consent = await fetch(authorize, { redirect: 'manual' });
    const back = new URL(consent.headers.get('location')!);
    const cb = await app.request(`${back.pathname}${back.search}`);
    expect(cb.headers.get('location')).toMatch(/connected=notion/);
    expect(deps.oauth.status('notion')).toBe('connected');

    const scan = (await (await app.request('/api/tracker/scan', { method: 'POST' })).json()) as { read: { notion: number } };
    expect(scan.read.notion).toBe(2);
    const t = (await (await app.request('/api/tracker')).json()) as { suggestions: Array<{ title: string; kind: string; evidence: { sourceId: string } }> };
    const fromNotion = t.suggestions.filter((s) => s.evidence.sourceId.startsWith('notion:'));
    expect(fromNotion.length).toBeGreaterThan(0);
    expect(fake.calls.every((c) => c === 'notion-search' || c === 'notion-fetch')).toBe(true);

    const test = (await (await app.request('/api/integrations/notion/test', { method: 'POST' })).json()) as { ok: boolean };
    expect(test.ok).toBe(true);
  }, 30_000);
});
