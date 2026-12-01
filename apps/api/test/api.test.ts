import { describe, expect, it } from 'vitest';
import { createApp, createDeps } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { TokenStore } from '../src/auth/token-store.js';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function makeApp(env: Record<string, string> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'mawa-api-'));
  const config = loadConfig({ AGENT_MODE: 'demo', LLM_PROVIDER: 'anthropic', TOKEN_STORE_PATH: join(dir, 't.json'), AUDIT_LOG_PATH: join(dir, 'audit.jsonl'), ...env });
  return createApp(await createDeps(config));
}

describe('api', () => {
  it('status reports demo defaults, scripted llm and unconfigured integrations honestly', async () => {
    const app = await makeApp();
    const res = await app.request('/api/status');
    const body = await res.json();
    expect(body.defaultMode).toBe('demo');
    expect(body.llm.provider).toBe('scripted');
    expect(body.llm.isModel).toBe(false);
    expect(body.integrations.github.status).toBe('not_configured');
    expect(body.integrations.google.status).toBe('not_configured');
    expect(body.realMode.available).toBe(false);
    expect(body.tokenStore.persistent).toBe(false);
  });

  it('checks the model on request (scripted: ready without a model call; missing claude: a clear failure)', async () => {
    const scripted = await makeApp();
    expect(await (await scripted.request('/api/llm/check', { method: 'POST' })).json()).toMatchObject({ ok: true, provider: 'scripted' });
    // The CLI path comes from the process environment (as on a real machine).
    const before = process.env['CLAUDE_BIN'];
    process.env['CLAUDE_BIN'] = '/nonexistent/claude';
    const cli = await makeApp({ LLM_PROVIDER: 'claude-cli' });
    const r = (await (await cli.request('/api/llm/check', { method: 'POST' })).json()) as { ok: boolean; error?: string };
    if (before === undefined) delete process.env['CLAUDE_BIN']; else process.env['CLAUDE_BIN'] = before;
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/claude CLI not available/);
  });

  it('source test says why when the source is not connected', async () => {
    const app = await makeApp();
    expect(await (await app.request('/api/integrations/lms/test', { method: 'POST' })).json()).toMatchObject({ id: 'lms', ok: false, reason: 'eCampus not connected', calls: [] });
    expect((await app.request('/api/integrations/slack/test', { method: 'POST' })).status).toBe(404);
    // Every source the app knows can be tested (the notices board test once hit a 404 here).
    expect(await (await app.request('/api/integrations/notices/test', { method: 'POST' })).json()).toMatchObject({ id: 'notices', ok: false, reason: 'No notice boards added' });
    expect(await (await app.request('/api/integrations/content/test', { method: 'POST' })).json()).toMatchObject({ id: 'content', ok: false, reason: 'INSTA_AUTO_DIR not set' });
  });

  it('refuses real mode when nothing is connected', async () => {
    const app = await makeApp();
    const res = await app.request('/api/agent/run', { method: 'POST', body: JSON.stringify({ prompt: 'hi', mode: 'real' }), headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Real mode needs/);
  });

  it('runs a demo request and streams events over SSE until done', async () => {
    const app = await makeApp();
    const start = await app.request('/api/agent/run', { method: 'POST', body: JSON.stringify({ prompt: '이번 주 진행 상황 정리해줘' }), headers: { 'content-type': 'application/json' } });
    expect(start.status).toBe(202);
    const { runId, mode } = await start.json();
    expect(mode).toBe('demo');

    const sse = await app.request(`/api/agent/runs/${runId}/events`);
    expect(sse.headers.get('content-type')).toContain('text/event-stream');
    const text = await sse.text();
    const eventNames = [...text.matchAll(/^event: (.+)$/gm)].map((m) => m[1]);
    expect(eventNames[0]).toBe('agent_run_started');
    expect(eventNames).toContain('report_generated');
    expect(eventNames.at(-1)).toBe('done');
    expect(text).toContain('"mode":"demo"');

    const run = await (await app.request(`/api/agent/runs/${runId}`)).json();
    expect(run.status).toBe('success');
    expect(run.report.sections.length).toBe(7);
  }, 30_000);

  it('appends each finished run to a hash-chained audit file and serves it with the check', async () => {
    const app = await makeApp();
    const start = await app.request('/api/agent/run', { method: 'POST', body: JSON.stringify({ prompt: '이번 주 진행 상황 정리해줘' }), headers: { 'content-type': 'application/json' } });
    const { runId } = await start.json();
    await (await app.request(`/api/agent/runs/${runId}/events`)).text();
    const audit = await (await app.request('/api/audit')).json();
    expect(audit.source).toBe('server');
    expect(audit.check).toMatchObject({ ok: true, signature: 'valid' });
    expect(typeof audit.publicKey).toBe('string');
    expect(audit.entries.every((e: { sig?: string }) => typeof e.sig === 'string')).toBe(true);
    expect(audit.entries.length).toBeGreaterThan(3);
    expect(audit.entries.every((e: { runId: string }) => e.runId === runId)).toBe(true);
    expect(audit.entries.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(['read', 'llm']));
    expect(audit.entries[0].prev).toBe('0'.repeat(64));
  }, 30_000);

  it('owns the policy: a request may tighten it but not loosen it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mawa-pol-'));
    const policyPath = join(dir, 'policy.json');
    await writeFile(policyPath, JSON.stringify({ allowedTools: ['github__get_open_issues', 'gmail__search_project_emails'], exclude: ['엄마'], maskEmails: true, maskPii: true }));
    const app = await makeApp({ POLICY_PATH: policyPath });
    const status = await (await app.request('/api/status')).json();
    expect(status.policy).toMatchObject({ source: 'file', base: { exclude: ['엄마'], maskPii: true } });
    const post = (policy: unknown) => app.request('/api/agent/run', { method: 'POST', body: JSON.stringify({ prompt: 'x', policy }), headers: { 'content-type': 'application/json' } });
    const loosen = await post({ maskEmails: false, allowedTools: ['github__get_open_issues', 'gmail__get_email'] });
    expect(loosen.status).toBe(403);
    expect((await loosen.json()).refused).toEqual(['allowedTools: gmail__get_email', 'maskEmails']);
    const tighten = await post({ allowedTools: ['github__get_open_issues'], exclude: ['쿠폰'] });
    expect(tighten.status).toBe(202);
    const { runId } = await tighten.json();
    const sse = await (await app.request(`/api/agent/runs/${runId}/events`)).text();
    const applied = JSON.parse(sse.split('\n').find((l) => l.startsWith('data:') && l.includes('"policy_applied"'))!.slice(5));
    expect(applied.policy).toMatchObject({ allowedTools: ['github__get_open_issues'], exclude: ['엄마', '쿠폰'], maskEmails: true });
  }, 30_000);

  it('oauth start returns 400 when the provider is not configured', async () => {
    const app = await makeApp();
    const res = await app.request('/auth/github/start');
    expect(res.status).toBe(400);
  });
});

describe('TokenStore', () => {
  it('round-trips encrypted tokens through disk', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mawa-ts-'));
    const key = 'a'.repeat(64);
    const path = join(dir, 'tokens.json');
    const a = new TokenStore(path, key);
    await a.set({ provider: 'github', accessToken: 'secret-token', connectedAt: 'now' });
    const raw = await (await import('node:fs/promises')).readFile(path, 'utf8');
    expect(raw).not.toContain('secret-token');
    const b = new TokenStore(path, key);
    await b.load();
    expect(b.get('github')?.accessToken).toBe('secret-token');
  });

  it('rejects a malformed key', () => {
    expect(() => new TokenStore('/tmp/x', 'short')).toThrow(/64 hex/);
  });
});

describe('real mode integrity', () => {
  it('spawns only the connected server in --mode=real and never yields demo fixture ids', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mawa-real-'));
    const config = loadConfig({ AGENT_MODE: 'demo', LLM_PROVIDER: 'anthropic', TOKEN_STORE_PATH: join(dir, 't.json'), AUDIT_LOG_PATH: join(dir, 'audit.jsonl'), GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret' });
    const deps = await createDeps(config);
    // Simulate a completed OAuth connection with a token that cannot read anything.
    await deps.store.set({ provider: 'github', accessToken: 'invalid-token-for-test', connectedAt: 'now', account: 'tester' });
    const app = createApp(deps);

    const status = await (await app.request('/api/status')).json();
    expect(status.integrations.github.status).toBe('connected');
    expect(status.realMode.servers).toEqual(['github']);
    expect(status.realMode.skipped.map((s: { id: string }) => s.id)).toEqual(['gmail', 'calendar', 'lms', 'notices', 'content', 'metricool', 'notion', 'solvedac']);
    expect(JSON.stringify(status)).not.toContain('invalid-token-for-test');

    const start = await app.request('/api/agent/run', { method: 'POST', body: JSON.stringify({ prompt: 'x', mode: 'real' }), headers: { 'content-type': 'application/json' } });
    expect(start.status).toBe(202);
    const { runId } = await start.json();
    const text = await (await app.request(`/api/agent/runs/${runId}/events`)).text();
    expect(text).toContain('"mode":"real"');
    expect(text).not.toContain('"mode":"demo"');
    expect(text).not.toContain('demo-user');
    expect(text).not.toContain('invalid-token-for-test');
    const discoveryLine = text.split('\n').find((l) => l.startsWith('data: ') && l.includes('"tool_discovery_started"'))!;
    expect(JSON.parse(discoveryLine.slice(6)).servers).toEqual(['github']);
  }, 60_000);
});

describe('api hardening', () => {
  it('refuses cross-origin state changes and run reads, allows the web origin', async () => {
    const app = await makeApp();
    const evil = { origin: 'https://evil.example', 'content-type': 'application/json' };
    expect((await app.request('/auth/github/disconnect', { method: 'POST', headers: evil })).status).toBe(403);
    expect((await app.request('/api/agent/run', { method: 'POST', body: JSON.stringify({ prompt: 'x' }), headers: evil })).status).toBe(403);
    expect((await app.request('/api/agent/runs', { headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect((await app.request('/api/status', { headers: { origin: 'http://localhost:5173' } })).status).toBe(200);
  });

  it('binds to loopback by default and reports requested scopes', async () => {
    expect(loadConfig({}).host).toBe('127.0.0.1');
    const app = await makeApp();
    const body = await (await app.request('/api/status')).json();
    expect(body.integrations.github.scopes).toEqual(['read:user', 'repo']);
    expect(body.integrations.google.scopes).toContain('https://www.googleapis.com/auth/gmail.readonly');
  });
});

describe('oauth disconnect', () => {
  it('revokes the grant at the provider before deleting the local token', async () => {
    const { OAuthService } = await import('../src/auth/oauth.js');
    const dir = await mkdtemp(join(tmpdir(), 'mawa-oauth-'));
    const config = loadConfig({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', TOKEN_STORE_PATH: join(dir, 't.json') });
    const store = new TokenStore(config.tokenStorePath);
    await store.set({ provider: 'google', accessToken: 'at', refreshToken: 'rt', connectedAt: new Date().toISOString() } as never);
    const oauth = new OAuthService(config, store);
    const calls: string[] = [];
    const fakeFetch = (async (url: string, init?: RequestInit) => { calls.push(`${url} ${String(init?.body)}`); return new Response(null, { status: 200 }); }) as unknown as typeof fetch;
    expect(await oauth.disconnect('google', fakeFetch)).toEqual({ revoked: true });
    expect(calls[0]).toContain('https://oauth2.googleapis.com/revoke token=rt');
    expect(store.get('google')).toBeNull();
  });
});

describe('api access token', () => {
  it('requires the token on /api/* when API_ACCESS_TOKEN is set; health stays open', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mawa-tok-'));
    const config = loadConfig({ AGENT_MODE: 'demo', API_ACCESS_TOKEN: 'a-long-enough-secret', TOKEN_STORE_PATH: join(dir, 't.json'), AUDIT_LOG_PATH: join(dir, 'audit.jsonl') });
    const app = createApp(await createDeps(config));
    expect((await app.request('/api/health')).status).toBe(200);
    expect((await app.request('/api/status')).status).toBe(401);
    expect((await app.request('/api/status', { headers: { authorization: 'Bearer wrong-but-long-secret' } })).status).toBe(401);
    const ok = await app.request('/api/status', { headers: { authorization: 'Bearer a-long-enough-secret' } });
    expect(ok.status).toBe(200);
    expect((await ok.json()).api.tokenRequired).toBe(true);
    expect((await app.request('/auth/google/disconnect', { method: 'POST' })).status).toBe(401);
  });
});

describe('encrypted run history', () => {
  it('persists finished runs encrypted and reloads them after a restart', async () => {
    const { EncryptedRunStore } = await import('../src/agent/encrypted-run-store.js');
    const { readFile } = await import('node:fs/promises');
    const dir = await mkdtemp(join(tmpdir(), 'mawa-runs-'));
    const path = join(dir, 'runs.enc.json');
    const key = 'ab'.repeat(32);
    const a = new EncryptedRunStore(path, key);
    await a.create({ runId: 'run_1', mode: 'demo', prompt: 'p', status: 'running', createdAt: new Date().toISOString(), events: [], report: null, warnings: [], llm: { provider: 'scripted', model: 'x' } });
    await a.update('run_1', { status: 'success', warnings: ['secret-ish minji@example.com'] });
    expect(await readFile(path, 'utf8')).not.toContain('minji');
    const b = new EncryptedRunStore(path, key);
    await b.load();
    expect((await b.get('run_1'))?.warnings).toEqual(['secret-ish minji@example.com']);
  });
});

describe('eCampus (Moodle) connection', () => {
  it('exchanges id/password for a token once, stores only the token, and exposes the status', async () => {
    const { OAuthService } = await import('../src/auth/oauth.js');
    const dir = await mkdtemp(join(tmpdir(), 'mawa-lms-'));
    const config = loadConfig({ TOKEN_STORE_PATH: join(dir, 't.json') });
    const store = new TokenStore(config.tokenStorePath);
    const oauth = new OAuthService(config, store);
    expect(oauth.status('lms')).toBe('disconnected');
    const seen: string[] = [];
    const fake = (async (url: string, init?: RequestInit) => { seen.push(`${url} ${String(init?.body)}`); return new Response(JSON.stringify({ token: 'moodle-token' })); }) as unknown as typeof fetch;
    await oauth.connectLms('2021000000', 'pw-secret', fake);
    expect(seen[0]).toContain('https://lms.chungbuk.ac.kr/login/token.php');
    expect(seen[0]).toContain('service=moodle_mobile_app');
    expect(store.get('lms')).toMatchObject({ accessToken: 'moodle-token', account: '2021000000' });
    expect(JSON.stringify(store.get('lms'))).not.toContain('pw-secret');
    expect(oauth.status('lms')).toBe('connected');
    expect(await oauth.disconnect('lms', fake)).toEqual({ revoked: false });
    expect(oauth.status('lms')).toBe('disconnected');
  });

  it('refuses non-JSON connect requests (no cross-site form posts)', async () => {
    const app = await makeApp();
    const res = await app.request('/auth/lms/connect', { method: 'POST', body: 'username=a&password=b', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(res.status).toBe(415);
  });
});

describe('tracker', () => {
  it('scans demo mail into a suggestion, accepts it into an item, then moves the stage', async () => {
    const app = await makeApp();
    const scan = (await (await app.request('/api/tracker/scan', { method: 'POST' })).json()) as { found: number; read: { gmail: number } };
    expect(scan.read.gmail).toBeGreaterThan(0);
    const t = (await (await app.request('/api/tracker')).json()) as { suggestions: Array<{ id: string; kind: string; title: string; stage: string }> };
    const a = t.suggestions.find((s) => s.title === 'A사');
    expect(a).toMatchObject({ kind: 'job', stage: '코딩테스트' });
    const item = (await (await app.request(`/api/tracker/suggestions/${a!.id}/accept`, { method: 'POST' })).json()) as { id: string; stage: string; origin: string };
    expect(item).toMatchObject({ stage: '코딩테스트', origin: 'gmail' });
    // Accepted mail is never suggested again.
    await app.request('/api/tracker/scan', { method: 'POST' });
    const again = (await (await app.request('/api/tracker')).json()) as { suggestions: Array<{ title: string; stage: string }>; items: unknown[] };
    expect(again.suggestions.some((s) => s.title === 'A사' && s.stage === '코딩테스트')).toBe(false);
    expect(again.items).toHaveLength(1);
    const moved = await app.request(`/api/tracker/items/${item.id}`, { method: 'PATCH', body: JSON.stringify({ stage: '면접' }), headers: { 'content-type': 'application/json' } });
    expect(((await moved.json()) as { stage: string }).stage).toBe('면접');
    const bad = await app.request(`/api/tracker/items/${item.id}`, { method: 'PATCH', body: JSON.stringify({ stage: '우주정복' }), headers: { 'content-type': 'application/json' } });
    expect(bad.status).toBe(400);
  });

  it('adds a 공모전 by hand with a deadline', async () => {
    const app = await makeApp();
    const res = await app.request('/api/tracker/items', { method: 'POST', body: JSON.stringify({ kind: 'activity', title: '공공데이터 활용 공모전', category: '공모전', stage: '지원 준비', dates: [{ label: '마감', at: '2026-12-10T23:59:00+09:00' }] }), headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(201);
    expect(((await (await app.request('/api/tracker')).json()) as { items: unknown[] }).items).toHaveLength(1);
  });
});

describe('content (insta_auto)', () => {
  it('demo: serves the labelled sample plan and posts, and the weekly brief gets a 콘텐츠 성과 section', async () => {
    const app = await makeApp();
    const v = (await (await app.request('/api/jarvis/content')).json()) as { configured: boolean; posts: Array<{ title: string }>; plan: unknown[] };
    expect(v.configured).toBe(true);
    expect(v.posts.length).toBeGreaterThan(0);
    expect(v.posts.every((p) => p.title.includes('(샘플)'))).toBe(true);
    const b = (await (await app.request('/api/jarvis/brief', { method: 'POST', body: JSON.stringify({ kind: 'weekly', send: false }), headers: { 'content-type': 'application/json' } })).json()) as { text: string };
    expect(b.text).toMatch(/■ 콘텐츠 성과\n• 이번 주 \d+개 · 도달 합계/);
  }, 60_000);

  it('real: off until INSTA_AUTO_DIR is set, and says so', async () => {
    const app = await makeApp({ AGENT_MODE: 'real' });
    expect(await (await app.request('/api/jarvis/content')).json()).toMatchObject({ configured: false, posts: [], plan: [] });
    expect(((await (await app.request('/api/jarvis')).json()) as { content: boolean }).content).toBe(false);
  });
});

describe('백준 (solved.ac)', () => {
  it('demo: sample streak in the API and an evening warning when nothing is solved yet', async () => {
    const app = await makeApp();
    const v = (await (await app.request('/api/jarvis/solvedac')).json()) as { study: { currentStreak: number; solvedToday: number; profile: { tierName: string } } };
    expect(v.study).toMatchObject({ currentStreak: 12, solvedToday: 0, profile: { tierName: 'Gold IV' } });
    const b = (await (await app.request('/api/jarvis/brief', { method: 'POST', body: JSON.stringify({ kind: 'evening', send: false }), headers: { 'content-type': 'application/json' } })).json()) as { text: string };
    expect(b.text).toMatch(/■ 백준\n• 🔴 오늘 아직 0문제 — 새벽 6시 전에 한 문제 풀어야 스트릭 12일이 이어져요/);
  }, 60_000);

  it('real: off until a handle is saved; the handle is validated', async () => {
    const app = await makeApp({ AGENT_MODE: 'real' });
    expect(await (await app.request('/api/jarvis/solvedac')).json()).toEqual({ handle: null, credentials: false, study: null });
    const bad = await app.request('/api/jarvis/solvedac', { method: 'PUT', body: JSON.stringify({ handle: 'a b; rm' }), headers: { 'content-type': 'application/json' } });
    expect(bad.status).toBe(400);
    const ok = await app.request('/api/jarvis/solvedac', { method: 'PUT', body: JSON.stringify({ handle: 'zun_it' }), headers: { 'content-type': 'application/json' } });
    expect(ok.status).toBe(200);
    // A handle alone is not enough for API v4: the app credentials are needed too.
    const status = (await (await app.request('/api/status')).json()) as { realMode: { servers: string[]; skipped: Array<{ id: string; reason: string }> } };
    expect(status.realMode.skipped.find((s) => s.id === 'solvedac')?.reason).toMatch(/SOLVEDAC_CLIENT_ID/);
    const app2 = await makeApp({ AGENT_MODE: 'real', SOLVEDAC_CLIENT_ID: 'cid', SOLVEDAC_CLIENT_SECRET: 'not-a-real-secret' });
    await app2.request('/api/jarvis/solvedac', { method: 'PUT', body: JSON.stringify({ handle: 'zun_it' }), headers: { 'content-type': 'application/json' } });
    const s2 = (await (await app2.request('/api/status')).json()) as { realMode: { servers: string[] } };
    expect(s2.realMode.servers).toContain('solvedac');
    expect(JSON.stringify(s2)).not.toContain('not-a-real-secret');
  });
});

describe('오늘', () => {
  it('demo: dated things in the next 7 days, soonest first, eCampus included; no brief scheduled without Discord', async () => {
    const app = await makeApp();
    const v = (await (await app.request('/api/jarvis/today')).json()) as { due: Array<{ from: string; title: string; at: string }>; nextBrief: unknown; discord: boolean; broken: unknown[] };
    expect(v.due.length).toBeGreaterThan(0);
    expect(v.due.some((d) => d.from === 'lms')).toBe(true);
    expect([...v.due].sort((a, b) => a.at.localeCompare(b.at))).toEqual(v.due);
    expect(v).toMatchObject({ nextBrief: null, discord: false, broken: [] });
  }, 30_000);
});
