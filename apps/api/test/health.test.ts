import { describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, createDeps } from '../src/app.js';
import { loadConfig } from '../src/config.js';

async function realApp() {
  const dir = await mkdtemp(join(tmpdir(), 'mawa-health-'));
  const deps = await createDeps(loadConfig({ AGENT_MODE: 'real', LLM_PROVIDER: 'scripted', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', TOKEN_STORE_PATH: join(dir, 't.json'), AUDIT_LOG_PATH: join(dir, 'a.jsonl'), JARVIS_STORE_PATH: join(dir, 'j.json') }));
  return { deps, app: createApp(deps) };
}

describe('broken connections', () => {
  it("an expired Google grant (7-day testing app) doesn't take the server down: status works, Google is marked broken, the brief says so first", async () => {
    const { deps, app } = await realApp();
    await deps.store.set({ provider: 'google', accessToken: 'old', refreshToken: 'gone', expiresAt: Date.now() - 1000, connectedAt: new Date().toISOString() });
    deps.oauth.freshGoogleToken = async () => { throw new Error('invalid_grant: Token has been expired or revoked.'); };
    const res = await app.request('/api/status');
    expect(res.status).toBe(200);
    const s = (await res.json()) as { realMode: { skipped: Array<{ id: string; broken?: boolean }> } };
    expect(s.realMode.skipped.filter((x) => x.broken).map((x) => x.id)).toEqual(['gmail', 'calendar']);
    const b = (await (await app.request('/api/jarvis/brief', { method: 'POST', body: JSON.stringify({ kind: 'morning', send: false }), headers: { 'content-type': 'application/json' } })).json()) as { text: string };
    expect(b.text.split('\n').slice(1, 4).join('\n')).toBe('\n■ ⚠️ 연결 확인\n• Google (Gmail·캘린더) 연결이 끊겼어요 — 연결 화면에서 다시 연결하세요 (Google 테스트 앱은 7일마다)');
  }, 30_000);

  it('a source whose last read failed with an auth error is reported; a network hiccup is not', async () => {
    const { deps } = await realApp();
    deps.runs.health.set('metricool', { error: 'HTTP 401 unauthorized', at: new Date().toISOString() });
    deps.runs.health.set('notices', { error: 'fetch failed (ECONNRESET)', at: new Date().toISOString() });
    expect((await deps.runs.brokenSources()).map((b) => b.id)).toEqual(['metricool']);
  });
});
