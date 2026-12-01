import { describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDeps } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { startDiscordBot } from '../src/jarvis/discord-bot.js';

/** A stand-in for Discord: REST calls are recorded; the Gateway is a fake socket the test drives. */
function fakeDiscord() {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  const sockets: FakeWs[] = [];
  class FakeWs {
    sent: Array<{ op: number; d: unknown }> = [];
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onclose: ((e: { code: number }) => void) | null = null;
    constructor(public url: string) { sockets.push(this); }
    send(d: string) { this.sent.push(JSON.parse(d)); }
    close(code = 1000) { this.onclose?.({ code }); }
    push(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
  }
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const path = String(url).replace('https://discord.com/api/v10', '');
    calls.push({ method: String(init.method), path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (path === '/oauth2/applications/@me') return Response.json({ id: 'app1' });
    if (path === '/gateway/bot') return Response.json({ url: 'wss://fake.gateway' });
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  return { calls, sockets, fetchImpl, FakeWs };
}
const flush = () => new Promise((r) => setTimeout(r, 30));
const OWNER = '111111111111111111';

async function demoDeps() {
  const dir = await mkdtemp(join(tmpdir(), 'mawa-bot-'));
  return createDeps(loadConfig({ AGENT_MODE: 'demo', LLM_PROVIDER: 'scripted', TOKEN_STORE_PATH: join(dir, 't.json'), AUDIT_LOG_PATH: join(dir, 'a.jsonl'), JARVIS_STORE_PATH: join(dir, 'j.json') }));
}

describe('Discord bot (fake Discord)', () => {
  it('registers the commands, identifies with the token, answers only the owner, and buttons act on suggestions', async () => {
    const deps = await demoDeps();
    const d = fakeDiscord();
    const bot = startDiscordBot({ runs: deps.runs, store: deps.jarvis, config: deps.config }, { token: 'bot-token', ownerId: OWNER, guildId: '222222222222222222', fetchImpl: d.fetchImpl, WebSocketImpl: d.FakeWs, log: () => {} });
    await bot.ready;
    expect(d.calls.find((c) => c.method === 'PUT')?.path).toBe('/applications/app1/guilds/222222222222222222/commands');
    const ws = d.sockets[0]!;
    expect(ws.url).toBe('wss://fake.gateway/?v=10&encoding=json');
    ws.push({ op: 10, d: { heartbeat_interval: 60_000 }, s: null, t: null });
    expect(ws.sent[0]).toMatchObject({ op: 2, d: { token: 'bot-token', intents: 0 } });
    ws.push({ op: 0, t: 'READY', s: 1, d: { session_id: 'sess', resume_gateway_url: 'wss://resume.gateway' } });

    // Someone else: refused, nothing read.
    ws.push({ op: 0, t: 'INTERACTION_CREATE', s: 2, d: { id: 'i1', token: 'tok1', type: 2, member: { user: { id: '999999999999999999' } }, data: { name: '오늘' } } });
    await flush();
    expect(d.calls.at(-1)).toMatchObject({ path: '/interactions/i1/tok1/callback', body: { type: 4, data: { content: '이 봇은 주인만 쓸 수 있어요.', flags: 64 } } });

    // The owner: deferred (ephemeral), then the answer replaces it.
    ws.push({ op: 0, t: 'INTERACTION_CREATE', s: 3, d: { id: 'i2', token: 'tok2', type: 2, user: { id: OWNER }, data: { name: '마감', options: [{ name: '일수', value: 7 }] } } });
    await new Promise((r) => setTimeout(r, 1500));
    const deferred = d.calls.find((c) => c.path === '/interactions/i2/tok2/callback');
    expect(deferred?.body).toEqual({ type: 5, data: { flags: 64 } });
    const answer = d.calls.find((c) => c.path === '/webhooks/app1/tok2/messages/@original');
    expect((answer?.body as { content: string }).content).toMatch(/^\*\*7일 안 마감·일정 \d+개\*\*\n• D-\d+ .*운영체제 과제2/);

    // /제안 lists suggestions with buttons; pressing 추가 accepts one.
    await deps.jarvis.update((s) => { s.suggestions.push({ id: 'sug_x', kind: 'collab', title: '리노이즈', stage: '제안', dates: [], evidence: { sourceId: 'gmail:msg:x', subject: '[리노이즈] 광고 제안', from: 'mkt@renoise.example', date: '2026-10-01T00:00:00Z' }, why: '협업·광고 메일 (제안)' }); });
    ws.push({ op: 0, t: 'INTERACTION_CREATE', s: 4, d: { id: 'i3', token: 'tok3', type: 2, user: { id: OWNER }, data: { name: '제안' } } });
    await flush();
    const list = d.calls.find((c) => c.path === '/webhooks/app1/tok3/messages/@original')?.body as { content: string; components: Array<{ components: Array<{ custom_id: string; label: string }> }> };
    expect(list.content).toContain('[협업·광고] **리노이즈** · 제안');
    expect(list.components[0]!.components.map((b) => [b.custom_id, b.label])).toEqual([['sug:a:sug_x', '1 추가'], ['sug:d:sug_x', '1 무시']]);
    ws.push({ op: 0, t: 'INTERACTION_CREATE', s: 5, d: { id: 'i4', token: 'tok4', type: 3, user: { id: OWNER }, data: { custom_id: 'sug:a:sug_x' } } });
    await flush();
    expect(d.calls.find((c) => c.path === '/interactions/i4/tok4/callback')?.body).toEqual({ type: 6 });
    expect((d.calls.find((c) => c.path === '/webhooks/app1/tok4/messages/@original')?.body as { content: string }).content).toMatch(/^✓ 추가했어요: 리노이즈 · 제안/);
    expect(deps.jarvis.get().items.some((i) => i.title === '리노이즈' && i.kind === 'collab')).toBe(true);

    // Dropped connection: resumes on the resume URL with the session and last sequence.
    ws.close(1006);
    await new Promise((r) => setTimeout(r, 30));
    bot.stop();
    expect(JSON.stringify(d.calls)).not.toContain('bot-token'); // the token travels in a header, never in a body
  }, 20_000);

  it('reconnects with RESUME after a dropped connection; a bad token stops it', async () => {
    const deps = await demoDeps();
    const d = fakeDiscord();
    const bot = startDiscordBot({ runs: deps.runs, store: deps.jarvis, config: deps.config }, { token: 't', ownerId: OWNER, fetchImpl: d.fetchImpl, WebSocketImpl: d.FakeWs, log: () => {}, reconnectMs: 10 });
    await bot.ready;
    expect(d.calls.find((c) => c.method === 'PUT')?.path).toBe('/applications/app1/commands');
    const a = d.sockets[0]!;
    a.push({ op: 10, d: { heartbeat_interval: 60_000 }, s: null, t: null });
    a.push({ op: 0, t: 'READY', s: 7, d: { session_id: 'sess', resume_gateway_url: 'wss://resume.gateway' } });
    a.close(1006);
    await new Promise((r) => setTimeout(r, 50));
    const b = d.sockets[1]!;
    expect(b.url).toBe('wss://resume.gateway/?v=10&encoding=json');
    b.push({ op: 10, d: { heartbeat_interval: 60_000 }, s: null, t: null });
    expect(b.sent[0]).toEqual({ op: 6, d: { token: 't', session_id: 'sess', seq: 7 } });
    b.close(4004);
    await new Promise((r) => setTimeout(r, 50));
    expect(d.sockets).toHaveLength(2);
    bot.stop();
  });
});
