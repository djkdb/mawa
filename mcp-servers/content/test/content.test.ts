import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InstaAutoProvider } from '../src/index.js';

// Shaped like insta_auto's own files (autopost/insights.py save_snapshot, autopost/weekcal.py).
const SNAPSHOT = {
  fetched_at: '2026-11-29T12:00:00+09:00', source: 'metricool', ripe_hours: 72, account: { followers_count: 5100 },
  rows: [
    { id: 'mc:1', timestamp: '2026-11-27T10:00:00+0000', permalink: 'https://www.instagram.com/reel/A/', media_product_type: 'REELS', fmt: '릴스', caption_head: 'MCP 서버 만들기', ripe: true,
      insights: { reach: 5000, views: 8000, saved: 300, shares: 40, comments: 12, likes: 400 }, rates: { save_rate: 6.0 } },
    { id: 'mc:2', timestamp: '2026-11-29T10:00:00+0000', permalink: 'https://www.instagram.com/p/B/', fmt: '카드뉴스', caption_head: '', caption: '첫 줄 제목\n둘째 줄', ripe: false,
      insights: { reach: 800, saved: 20 } },
    { id: 'mc:old', timestamp: '2026-10-01T10:00:00+0000', fmt: '릴스', caption_head: '오래된 글', insights: {} },
  ],
};
const WEEK = {
  plan: { slots: [
    { date: '2026-11-30', wd: '월', time: '19:00', fmt: '카드뉴스', kind: 'ready', title: '단축키 모음', ref: 'output/1130_단축키' },
    { date: '2026-12-01', wd: '화', time: '20:00', fmt: '릴스', kind: 'make', title: 'U 3편', ref: 'up:u:3' },
    { date: '2026-12-02', wd: '수', time: '', fmt: '카드뉴스', kind: 'empty', title: '비어 있음', ref: '' },
    { date: '2026-12-20', wd: '일', time: '19:00', fmt: '릴스', kind: 'make', title: '먼 계획', ref: '' },
  ] },
  done: { '1130_단축키': '2026-11-30' },
};

describe('InstaAutoProvider', () => {
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'insta-'));
    await mkdir(join(dir, 'data', 'insights'), { recursive: true });
    await writeFile(join(dir, 'auto.py'), '');
    await writeFile(join(dir, 'data', 'insights', '2026-11-20_090000.json'), JSON.stringify({ ...SNAPSHOT, rows: [] }));
    await writeFile(join(dir, 'data', 'insights', '2026-11-29_120000.json'), JSON.stringify(SNAPSHOT));
    await writeFile(join(dir, 'data', 'insights', '2026-11-30_080000.tmp.json'), '{half');
    await writeFile(join(dir, 'data', 'weekcal.json'), JSON.stringify(WEEK));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('reads the newest snapshot only (skips temp files), newest post first, within the window', async () => {
    const p = new InstaAutoProvider(dir);
    expect(await InstaAutoProvider.looksRight(dir)).toBe(true);
    const r = await p.getStats({ since: '2026-11-20T00:00:00Z', limit: 10 });
    expect(r).toMatchObject({ fetchedAt: '2026-11-29T12:00:00+09:00', followers: 5100 });
    expect(r.posts.map((x) => [x.title, x.fmt, x.reach, x.saved, x.saveRate, x.ripe])).toEqual([
      ['첫 줄 제목', '카드뉴스', 800, 20, 2.5, false],
      ['MCP 서버 만들기', '릴스', 5000, 300, 6, true],
    ]);
    expect(r.posts[1]!.sourceId).toBe('content:media:mc:1');
  });

  it('reads the plan for a date range, marks posted ones done, and blanks empty slots', async () => {
    const plan = await new InstaAutoProvider(dir).getPlan({ from: '2026-11-30', to: '2026-12-07T00:00:00Z' });
    expect(plan.map((s) => [s.date, s.kind, s.title, s.done])).toEqual([
      ['2026-11-30T10:00:00.000Z', 'ready', '단축키 모음', true],
      ['2026-12-01T11:00:00.000Z', 'make', 'U 3편', false],
      ['2026-12-02T10:00:00.000Z', 'empty', '', false],
    ]);
  });

  it('missing folders read as empty, not as an error; no folder configured is an error that says what to set', async () => {
    const p = new InstaAutoProvider(join(dir, 'nope'));
    expect(await p.getStats({ since: '2026-01-01', limit: 5 })).toEqual({ fetchedAt: null, source: null, followers: null, posts: [] });
    expect(await p.getPlan({ from: '2026-01-01', to: '2027-01-01' })).toEqual([]);
    expect(() => new InstaAutoProvider('')).toThrow(/INSTA_AUTO_DIR/);
  });
});

describe('content MCP server (demo, stdio)', () => {
  const client = new Client({ name: 't', version: '0' });
  beforeAll(async () => { await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../dist/index.js', import.meta.url)), '--mode=demo'], stderr: 'pipe' })); }, 20_000);
  afterAll(() => client.close());
  it('two read-only tools; sample posts and plan are labelled', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['get_content_plan', 'get_content_stats']);
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
    const s = (await client.callTool({ name: 'get_content_stats', arguments: {} })).structuredContent as { summary: string; data: Array<{ title: string }>; source: string };
    expect(s.data.length).toBe(3);
    expect(s.data.every((p) => p.title.includes('(샘플)'))).toBe(true);
    expect(s.summary).toMatch(/best save rate 8.39%/);
    const p = (await client.callTool({ name: 'get_content_plan', arguments: { days: 7 } })).structuredContent as { data: Array<{ title: string }> };
    expect(p.data.length).toBe(2);
  });
});
