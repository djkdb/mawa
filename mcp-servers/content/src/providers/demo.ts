import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { rebaseDates } from '../rebase-dates.js';
import type { ContentProvider, PlanSlot, StatsResult } from '../types.js';

/** Demo: a labelled sample week of posts and plan, through the same tools (the web demo shows the same file). */
export class DemoContentProvider implements ContentProvider {
  private data: Promise<{ stats: StatsResult; plan: PlanSlot[] }>;
  constructor(path = createRequire(import.meta.url).resolve('@mawa/shared/demo/content-sample.json')) {
    this.data = readFile(path, 'utf8').then((raw) => rebaseDates(JSON.parse(raw)) as { stats: StatsResult; plan: PlanSlot[] });
  }
  async getStats({ since, limit }: { since: string; limit: number }): Promise<StatsResult> {
    const d = await this.data;
    // insta_auto keeps Instagram only; the sample's other networks belong to the Metricool demo.
    return { ...d.stats, posts: d.stats.posts.filter((p) => p.date >= since && !(p as { network?: string }).network).slice(0, limit) };
  }
  async getPlan({ from, to }: { from: string; to: string }): Promise<PlanSlot[]> {
    return (await this.data).plan.filter((s) => s.date >= from && s.date <= to);
  }
}
