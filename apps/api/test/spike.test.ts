import { describe, expect, it } from 'vitest';
import type { ContentPost } from '@mawa/shared';
import { checkSpikes, detectSpikes, spikeMessage } from '../src/jarvis/spike.js';
import { JarvisStore } from '../src/jarvis/store.js';
import type { AppConfig } from '../src/config.js';
import type { RunManager } from '../src/agent/run-manager.js';

const NOW = Date.parse('2026-12-01T06:00:00Z');
const post = (id: string, hoursAgo: number, reach: number, extra: Partial<ContentPost> = {}): ContentPost => ({ sourceId: `metricool:media:${id}`, network: 'instagram', title: `릴스 ${id}`, fmt: '릴스', date: new Date(NOW - hoursAgo * 3_600_000).toISOString(), url: `https://www.instagram.com/reel/${id}/`, reach, views: reach, saved: 10, shares: 5, comments: 3, likes: 50, saveRate: 1, ripe: hoursAgo >= 72, ...extra });
const history = [post('a', 100, 2000), post('b', 120, 3000), post('c', 150, 2500), post('d', 200, 3500), post('e', 300, 2800)];

describe('rising posts (급상승 알림)', () => {
  it('a new post at 3× the usual reach (median of settled posts) is a spike; steps 3 → 10 → 30 each once', () => {
    const s = detectSpikes([...history, post('new', 5, 9000), post('flat', 6, 3000), post('old', 60, 90000)], NOW, {}, 3);
    expect(s.map((x) => [x.post.title, x.step, x.multiple, x.usual])).toEqual([['릴스 new', 3, 3.2, 2800]]);
    expect(detectSpikes([...history, post('new', 5, 9000)], NOW, { 'metricool:media:new': 3 }, 3)).toEqual([]);
    expect(detectSpikes([...history, post('new', 8, 40000)], NOW, { 'metricool:media:new': 3 }, 3)[0]!.step).toBe(10);
  });
  it('too little history, other networks and posts without reach are ignored', () => {
    expect(detectSpikes([post('a', 100, 2000), post('new', 2, 50000)], NOW, {}, 3)).toEqual([]);
    expect(detectSpikes([...history, post('yt', 2, 50000, { network: 'youtube' }), post('nr', 2, 0, { reach: null })], NOW, {}, 3)).toEqual([]);
  });
  it('the message says what, how much, since when, and links the post', () => {
    const m = spikeMessage(detectSpikes([...history, post('new', 5, 9000)], NOW, {}, 3)[0]!);
    expect(m).toContain('🚀 **릴스 「릴스 new」 이(가) 뜨고 있어요** — 올린 지 5시간');
    expect(m).toContain('도달 9,000 (평소 2,800의 3.2배)');
    expect(m).toContain('https://www.instagram.com/reel/new/');
  });
  it('checkSpikes posts once to Discord and remembers it; a failed delivery is retried', async () => {
    const fresh = post('live', 3, 12000, { date: new Date(Date.now() - 3 * 3_600_000).toISOString() });
    const hist = history.map((p, i) => ({ ...p, date: new Date(Date.now() - (100 + i * 30) * 3_600_000).toISOString() }));
    const runs = { withSources: async (_ids: string[], fn: (call: unknown, connected: string[]) => unknown) => fn(async () => ({ summary: '', data: [...hist, fresh] }), ['metricool']) } as unknown as RunManager;
    const store = new JarvisStore('/nonexistent/j.json');
    const config = { jarvis: { discordWebhook: 'https://discord.com/api/webhooks/1/x', spikeFactor: 3 } } as unknown as AppConfig;
    const sent: string[] = [];
    let up = false;
    const fetchImpl = (async (_u: string, init: RequestInit) => { if (!up) return new Response('', { status: 500 }); sent.push(JSON.parse(String(init.body)).content); return new Response(null, { status: 204 }); }) as typeof fetch;
    const quiet = () => {};
    await checkSpikes({ runs, store, config, fetchImpl }, quiet);
    expect(store.get().spikes?.['metricool:media:live']).toBeUndefined();
    up = true;
    await checkSpikes({ runs, store, config, fetchImpl }, quiet);
    await checkSpikes({ runs, store, config, fetchImpl }, quiet);
    expect(sent).toHaveLength(1);
    expect(store.get().spikes?.['metricool:media:live']).toBe(3);
  });
});
