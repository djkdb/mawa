import { createServer } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { briefToDiscord, composeBrief } from '@mawa/shared';
import { createApp, createDeps } from '../src/app.js';
import { discordUrl, loadConfig } from '../src/config.js';
import { dueSlot } from '../src/jarvis/brief.js';

describe('brief schedule', () => {
  const times = ['08:00', '22:00'];
  it('first slot of the day is the morning brief, a later one the evening, Sunday night the weekly; never twice', () => {
    expect(dueSlot(times, new Date('2026-11-30T23:10:00Z'), [])).toEqual({ slot: '2026-12-01 08:00', kind: 'morning' }); // Tue 08:10 KST
    expect(dueSlot(times, new Date('2026-12-01T13:05:00Z'), [])).toEqual({ slot: '2026-12-01 22:00', kind: 'evening' });
    expect(dueSlot(times, new Date('2026-12-06T13:05:00Z'), [])).toEqual({ slot: '2026-12-06 22:00', kind: 'weekly' }); // Sunday
    expect(dueSlot(times, new Date('2026-11-30T23:10:00Z'), ['2026-12-01 08:00'])).toBeNull();
    expect(dueSlot(times, new Date('2026-12-01T03:30:00Z'), [])).toBeNull(); // 12:30, 4.5 h late: skipped
  });
});

describe('brief content', () => {
  it('lists tracker D-days, pending suggestions and says why the report is missing; Discord limits hold', () => {
    const b = composeBrief({ kind: 'morning', now: new Date('2026-11-30T00:00:00Z'), mode: 'real', items: [{ id: 'a', kind: 'job', title: 'QueryPie', stage: '코딩테스트', dates: [{ label: '코딩테스트', at: '2026-12-02T14:00:00+09:00' }], origin: 'manual', sources: [], createdAt: '', updatedAt: '' }], suggestions: [{ id: 's', kind: 'activity', title: 'X', stage: '관심', dates: [], evidence: { sourceId: 'g', subject: '', from: '', date: '' }, why: '' }], reportNote: '연결된 소스가 없어 리포트는 건너뛰었어요.' });
    expect(b.sections.map((s) => s.name)).toEqual(['커리어·활동 일정 · 7일', '리포트', '확인 필요']);
    expect(b.sections[0]!.lines).toEqual(['D-2 QueryPie · 코딩테스트']);
    expect(b.footer).toBe('mawa · 실제 데이터');
    const d = briefToDiscord({ ...b, sections: Array.from({ length: 20 }, (_, i) => ({ name: `s${i}`, lines: ['x'.repeat(900)] })) });
    expect(JSON.stringify(d.embeds[0]).length).toBeLessThan(6500);
    expect((d.embeds[0]!['fields'] as unknown[]).length).toBeLessThan(20);
  });
});

describe('DISCORD_WEBHOOK_URL', () => {
  it('accepts discord.com webhooks and localhost tests only', () => {
    expect(discordUrl('https://discord.com/api/webhooks/1/abc')).toContain('discord.com/api/webhooks/');
    expect(() => discordUrl('https://evil.example/api/webhooks/1/abc')).toThrow(/discord\.com/);
  });
});

describe('POST /api/jarvis/brief', () => {
  it('runs the brief question in demo mode, masks identifiers and posts one embed to the webhook', async () => {
    const got: string[] = [];
    const srv = createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { got.push(b); res.writeHead(204); res.end(); }); });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const port = (srv.address() as { port: number }).port;
    const dir = await mkdtemp(join(tmpdir(), 'mawa-jarvis-'));
    const config = loadConfig({ AGENT_MODE: 'demo', LLM_PROVIDER: 'scripted', TOKEN_STORE_PATH: join(dir, 't.json'), AUDIT_LOG_PATH: join(dir, 'a.jsonl'), DISCORD_WEBHOOK_URL: `http://127.0.0.1:${port}/api/webhooks/1/x` });
    const app = createApp(await createDeps(config));
    const r = (await (await app.request('/api/jarvis/brief', { method: 'POST', body: JSON.stringify({ kind: 'morning' }), headers: { 'content-type': 'application/json' } })).json()) as { sent: { discord: string }; text: string; runId: string | null };
    srv.close();
    expect(r.sent.discord).toBe('sent');
    expect(r.runId).toMatch(/^run_/);
    expect(r.text).toContain('아침 브리핑');
    expect(r.text).toContain('mawa · 데모 · 샘플 데이터');
    expect(r.text).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/); // no mail addresses leave the machine
    const body = JSON.parse(got[0]!) as { embeds: Array<{ title: string; fields: unknown[] }> };
    expect(body.embeds[0]!.title).toContain('아침 브리핑');
    expect(body.embeds[0]!.fields.length).toBeGreaterThan(0);
    const status = (await (await app.request('/api/jarvis')).json()) as { discord: boolean; lastBrief: { discord: string } };
    expect(status).toMatchObject({ discord: true, lastBrief: { discord: 'sent' } });
    expect(JSON.stringify(status)).not.toContain(`127.0.0.1:${port}`);
  }, 60_000);
});
