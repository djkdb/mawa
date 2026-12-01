import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { ContentProvider, PlanSlot, PostStat, StatsResult } from '../types.js';

type Row = { id?: string; timestamp?: string; permalink?: string; caption_head?: string; caption?: string; fmt?: string; media_product_type?: string; ripe?: boolean; insights?: Record<string, number | null>; rates?: Record<string, number>; ours?: { title?: string } };
type Snapshot = { fetched_at?: string; source?: string; account?: { followers_count?: number }; rows?: Row[] };
type WeekFile = { plan?: { slots?: Array<{ date: string; time?: string; fmt: string; kind?: string; title?: string; ref?: string }> }; done?: Record<string, string> };

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Reads what insta_auto already keeps on this PC, read-only: the newest Metricool / Graph API snapshot
 * in data/insights/ and the weekly plan in data/weekcal.json. It never logs in anywhere itself and
 * never writes; refreshing the numbers is insta_auto's job (`auto.py week --sync`).
 */
export class InstaAutoProvider implements ContentProvider {
  constructor(private readonly root = process.env['INSTA_AUTO_DIR'] ?? '') {
    if (!root) throw new Error('INSTA_AUTO_DIR is not set (the insta_auto folder on this PC)');
  }

  private async latestSnapshot(): Promise<Snapshot | null> {
    const dir = join(this.root, 'data', 'insights');
    let names: string[];
    try { names = await readdir(dir); } catch { return null; }
    const files = names.filter((n) => n.endsWith('.json') && !n.endsWith('.tmp.json') && !n.endsWith('.broken.json')).sort().reverse();
    for (const f of files) {
      try { return JSON.parse(await readFile(join(dir, f), 'utf8')) as Snapshot; } catch { /* half-written: try the previous one */ }
    }
    return null;
  }

  async getStats({ since, limit }: { since: string; limit: number }): Promise<StatsResult> {
    const s = await this.latestSnapshot();
    if (!s) return { fetchedAt: null, source: null, followers: null, posts: [] };
    const posts: PostStat[] = (s.rows ?? [])
      .filter((r) => (r.timestamp ?? '') >= since)
      .map((r) => {
        const ins = r.insights ?? {};
        const reach = num(ins['reach']), saved = num(ins['saved']);
        return {
          sourceId: `content:media:${String(r.id ?? r.permalink ?? r.timestamp).replace(/[^\w:.-]/g, '').slice(0, 60)}`,
          title: (r.ours?.title || r.caption_head || (r.caption ?? '').split('\n')[0] || '(제목 없음)').slice(0, 80),
          fmt: r.fmt ?? (r.media_product_type === 'REELS' ? '릴스' : '게시물'),
          date: new Date(r.timestamp ?? 0).toISOString(),
          url: r.permalink ?? '',
          reach, views: num(ins['views']), saved, shares: num(ins['shares']), comments: num(ins['comments']), likes: num(ins['likes']),
          saveRate: num(r.rates?.['save_rate']) ?? (reach && saved !== null ? Math.round((10000 * saved) / reach) / 100 : null),
          ripe: Boolean(r.ripe),
        };
      })
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, limit);
    return { fetchedAt: s.fetched_at ?? null, source: s.source ?? null, followers: num(s.account?.followers_count), posts };
  }

  async getPlan({ from, to }: { from: string; to: string }): Promise<PlanSlot[]> {
    let w: WeekFile;
    try { w = JSON.parse(await readFile(join(this.root, 'data', 'weekcal.json'), 'utf8')) as WeekFile; } catch { return []; }
    const done = w.done ?? {};
    return (w.plan?.slots ?? [])
      .filter((x) => x.date >= from.slice(0, 10) && x.date <= to.slice(0, 10))
      .map((x) => ({
        sourceId: `content:slot:${x.date}|${x.fmt}`,
        // The plan is in Korean wall-clock time; stored as UTC ISO like every other source.
        date: new Date(`${x.date}T${/^\d{2}:\d{2}$/.test(x.time ?? '') ? x.time : '19:00'}:00+09:00`).toISOString(),
        time: x.time ?? '',
        fmt: x.fmt,
        kind: x.kind ?? 'empty',
        title: x.kind === 'empty' ? '' : (x.title ?? ''),
        done: Boolean(x.ref && done[x.ref.split('/').pop() ?? '']),
      }));
  }

  /** For list/test: is this really an insta_auto folder? */
  static async looksRight(root: string): Promise<boolean> {
    try { return (await stat(join(root, 'auto.py'))).isFile(); } catch { return false; }
  }
}
