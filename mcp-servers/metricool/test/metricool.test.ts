import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RemoteMetricoolProvider, SOURCES, bestTimes, captionTitle, metricoolTime, rowsToPosts } from '../src/index.js';
// @ts-expect-error plain JS test helper
import { startFakeMetricool } from '../../../e2e/fakes/fake-metricool.mjs';

describe('parse', () => {
  it('other connectors: ISO times are read too; YouTube rows map by its own field order', () => {
    const yt = SOURCES.find((s) => s.network === 'youtube')!;
    const [p] = rowsToPosts([['2026-11-30T10:00:00Z', 'abc', 'https://www.youtube.com/watch?v=abc', '1200', '30', '4', '2', '쇼츠 제목']], { ...yt, fields: { posted: 'YTVP02', id: 'YTVP04', url: 'YTVP05', views: 'YTVP06', likes: 'YTVP09', comments: 'YTVP11', shares: 'YTVP12', text: 'YTVP17' } }, Date.parse('2026-12-01T00:00:00Z'));
    expect(p).toMatchObject({ network: 'youtube', fmt: '유튜브', title: '쇼츠 제목', views: 1200, likes: 30, date: '2026-11-30T10:00:00.000Z' });
    expect(metricoolTime('2026-11-30T19:00:00+09:00')).toBe('2026-11-30T10:00:00.000Z');
  });
  it('rows in field order → cited posts; strings to numbers; UTC time; save rate; ripe after 72h', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    const p = rowsToPosts([
      ['20261127071044', '4039478683984396193_38691807741', 'https://www.instagram.com/reel/X/', '*USB 천천히 꽂으면 느려져요 🔌\n본문 #태그', '692958', '2594', '10381', '5278', '115', '775998'],
      ['20261130124701', 'id2', 'javascript:alert(1)', '#해시만\n\n두 번째 줄 제목', '717', '2', '0', '2', '6', ''],
      ['bad', 'id3'],
    ], 'reel', now);
    expect(p).toHaveLength(2);
    expect(p[0]).toMatchObject({ sourceId: 'metricool:media:4039478683984396193_38691807741', title: '*USB 천천히 꽂으면 느려져요 🔌', fmt: '릴스', date: '2026-11-27T07:10:44.000Z', reach: 692958, saved: 2594, shares: 10381, views: 775998, saveRate: 0.37, ripe: true });
    expect(p[1]).toMatchObject({ title: '두 번째 줄 제목', url: '', views: null, ripe: false });
    expect(metricoolTime('2026113')).toBeNull();
    expect(captionTitle('')).toBe('(캡션 없음)');
  });
  it('best times: weekday → date from the first day, top 3 per day, hours as Korean time', () => {
    const r = bestTimes({ data: [{ dayOfWeek: 2, bestTimesByHour: [{ hourOfDay: 21, value: 1999 }, { hourOfDay: 20, value: 1954 }, { hourOfDay: 8, value: 10 }, { hourOfDay: 17, value: 1921 }] }, { dayOfWeek: 3, bestTimesByHour: [{ hourOfDay: 0, value: 5 }] }] }, '2026-12-01');
    expect(r.map((x) => [x.day, x.hour, x.rank])).toEqual([['2026-12-01', 17, 3], ['2026-12-01', 20, 2], ['2026-12-01', 21, 1], ['2026-12-02', 0, 1]].sort((a, b) => `${a[0]}${String(a[1]).padStart(2, '0')}`.localeCompare(`${b[0]}${String(b[1]).padStart(2, '0')}`)));
    expect(r.find((x) => x.hour === 21)!.date).toBe('2026-12-01T12:00:00.000Z');
  });
});

describe('remote provider against a fake Metricool MCP (HTTP, bearer token)', () => {
  let fake: { url: string; calls: string[]; addToken: (t: string) => void; close: () => Promise<void> };
  beforeAll(async () => { fake = await startFakeMetricool(); fake.addToken('t-ok'); });
  afterAll(() => fake.close());

  it('reads brand, reels and posts, best times; only read tools are called', async () => {
    const p = new RemoteMetricoolProvider({ url: fake.url, token: 't-ok' });
    expect(await p.brand()).toMatchObject({ id: '111', timezone: 'Asia/Seoul', instagram: 'fake_account' });
    const { posts, status } = await p.posts({ from: '2026-01-01T00:00:00+00:00', to: '2027-01-01T00:00:00+00:00' });
    expect(posts.map((x) => [x.fmt, x.title])).toEqual([['릴스', '[가짜] USB 천천히 꽂으면 느려져요 🔌'], ['릴스', '[가짜] 노을 코드 아트'], ['카드뉴스', '[가짜] 카드뉴스 단축키'], ['틱톡', '[가짜] 틱톡 USB 영상']]);
    // A network that isn't connected in Metricool is reported, not fatal; an empty one is just empty.
    expect(status.instagram).toBe('ok');
    expect(status.tiktok).toBe('ok');
    expect(status.youtube).toMatch(/^not connected/);
    expect(status.threads).toBe('ok');
    const tk = posts.find((x) => x.network === 'tiktok')!;
    expect(tk).toMatchObject({ views: 51000, reach: 40000, likes: 3100, shares: 420, saved: null, url: 'https://www.tiktok.com/@fake/video/777' });
    expect(tk.sourceId).toMatch(/^metricool:media:tiktok-/);
    const bt = await p.bestTimes({ fromDay: '2026-12-01', days: 1 });
    expect(bt.map((x) => x.hour)).toEqual([17, 20, 21]);
    await expect(p.call('createScheduledPost', {})).rejects.toThrow(/not a read tool/);
    expect(fake.calls).not.toContain('createScheduledPost');
    await p.close();
  });

  it('a wrong token is an error, not an empty result', async () => {
    const p = new RemoteMetricoolProvider({ url: fake.url, token: 'expired' });
    await expect(p.brand()).rejects.toThrow();
  });
});

describe('metricool MCP server (demo, stdio)', () => {
  const client = new Client({ name: 't', version: '0' });
  beforeAll(async () => { await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../dist/index.js', import.meta.url)), '--mode=demo'], stderr: 'pipe' })); }, 20_000);
  afterAll(() => client.close());
  it('two read-only tools with labelled sample data', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['get_best_times', 'get_posts']);
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
    const r = (await client.callTool({ name: 'get_posts', arguments: { days: 7 } })).structuredContent as { summary: string; data: Array<{ title: string; sourceId: string; network: string }> };
    expect(r.data.length).toBe(4);
    expect(r.data.filter((p) => p.network === 'youtube')).toHaveLength(1);
    expect(r.summary).toMatch(/networks: instagram 3; youtube 1; tiktok not connected/);
    expect(r.data.every((p) => p.title.includes('(샘플)') && p.sourceId.startsWith('metricool:media:'))).toBe(true);
    const b = (await client.callTool({ name: 'get_best_times', arguments: { days: 2 } })).structuredContent as { summary: string; data: unknown[] };
    expect(b.data).toHaveLength(6);
    expect(b.summary).toMatch(/today/);
  });
});
