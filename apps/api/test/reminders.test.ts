import { describe, expect, it } from 'vitest';
import { checkReminders, dueReminders, reminderMessage, sentKeys, type Due } from '../src/jarvis/reminders.js';
import { JarvisStore } from '../src/jarvis/store.js';
import type { AppConfig } from '../src/config.js';
import type { RunManager } from '../src/agent/run-manager.js';

const kst = (s: string) => Date.parse(`${s}+09:00`);
const due = (key: string, at: string, title = key, label = '면접'): Due => ({ key, title, label, at: new Date(kst(at)).toISOString() });

describe('정시 리마인더', () => {
  it('24 h before → 내일, 3 h before → 곧; each once; a late-added item gets only 곧', () => {
    const list = [due('a', '2026-12-02T14:00:00'), due('b', '2026-12-01T16:00:00', 'B사', '코딩테스트'), due('c', '2026-12-05T10:00:00')];
    const now = kst('2026-12-01T14:30:00');
    const r = dueReminders(list, now, []);
    expect(r.map((x) => [x.due.key, x.when, x.text])).toEqual([
      ['b', 'soon', '2시간 뒤(16:00) · B사 · 코딩테스트'],
      ['a', 'day', '내일 14:00 · a · 면접'],
    ]);
    const sent = r.flatMap(sentKeys);
    expect(dueReminders(list, now + 60_000, sent)).toEqual([]);
    // Later, a's 3-hour mark still comes; b (already 'soon') never gets a 'day'.
    expect(dueReminders(list, kst('2026-12-02T11:30:00'), sent).map((x) => [x.due.key, x.when])).toEqual([['a', 'soon']]);
  });
  it('quiet 00:00–08:00 KST, then catches up at 08:00; past things are ignored', () => {
    const list = [due('exam', '2026-12-02T09:00:00', '운영체제 퀴즈', '퀴즈 응시'), due('gone', '2026-12-02T01:00:00')];
    expect(dueReminders(list, kst('2026-12-02T06:30:00'), [])).toEqual([]);
    expect(dueReminders(list, kst('2026-12-02T08:05:00'), []).map((x) => x.text)).toEqual(['1시간 뒤(09:00) · 운영체제 퀴즈 · 퀴즈 응시']);
  });
  it('one Discord message, 곧 first', () => {
    const r = dueReminders([due('a', '2026-12-02T14:00:00'), due('b', '2026-12-01T16:00:00', 'B사', '코딩테스트')], kst('2026-12-01T14:30:00'), []);
    expect(reminderMessage(r)).toBe('⏰ **곧**\n• 2시간 뒤(16:00) · B사 · 코딩테스트\n\n📅 **24시간 안**\n• 내일 14:00 · a · 면접');
  });
  it('tracker dates and eCampus deadlines are sent once; a failed delivery is retried', async () => {
    const now = new Date(kst('2026-12-01T20:00:00'));
    const store = new JarvisStore('/nonexistent/j.json');
    await store.update((s) => { s.items.push({ id: 'trk_1', kind: 'collab', title: '리노이즈', stage: '제작', dates: [{ label: '업로드', at: '2026-12-02T19:00:00+09:00' }], origin: 'manual', sources: [], createdAt: now.toISOString(), updatedAt: now.toISOString() }); });
    const runs = { withSources: async (_ids: string[], fn: (call: unknown, connected: string[]) => unknown) => fn(async () => ({ summary: '', data: [{ sourceId: 'lms:due:9', course: '운영체제', title: '과제2', due: '2026-12-01T22:59:00+09:00', action: '과제 제출', url: null }] }), ['lms']) } as unknown as RunManager;
    const config = { jarvis: { discordWebhook: 'https://discord.com/api/webhooks/1/x' } } as unknown as AppConfig;
    const bodies: string[] = [];
    let up = false;
    const fetchImpl = (async (_u: string, init: RequestInit) => { if (!up) return new Response('', { status: 500 }); bodies.push(JSON.parse(String(init.body)).content); return new Response(null, { status: 204 }); }) as typeof fetch;
    const quiet = () => {};
    await checkReminders({ runs, store, config, fetchImpl }, now, quiet);
    up = true;
    await checkReminders({ runs, store, config, fetchImpl }, now, quiet);
    await checkReminders({ runs, store, config, fetchImpl }, new Date(now.getTime() + 60_000), quiet);
    expect(bodies).toEqual(['⏰ **곧**\n• 3시간 뒤(22:59) · 운영체제 과제2 · 과제 제출\n\n📅 **24시간 안**\n• 내일 19:00 · 리노이즈 · 업로드']);
  });
});
