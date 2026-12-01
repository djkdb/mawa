import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { ContentPost } from '@mawa/shared';
import { bestTimes, type BestTime } from '../parse.js';
import { rebaseDates } from '../rebase-dates.js';
import type { MetricoolProvider } from '../types.js';

/** Demo: the same labelled sample posts as the content server, plus a sample best-time curve. */
export class DemoMetricoolProvider implements MetricoolProvider {
  private data = readFile(createRequire(import.meta.url).resolve('@mawa/shared/demo/content-sample.json'), 'utf8').then((raw) => rebaseDates(JSON.parse(raw)) as { stats: { posts: ContentPost[] } });
  async brand() { return { id: 'demo', label: '샘플 계정', timezone: 'Asia/Seoul', instagram: 'sample_account' }; }
  async posts({ from, to }: { from: string; to: string }) {
    return (await this.data).stats.posts.filter((p) => p.date >= from && p.date <= to).map((p) => ({ ...p, sourceId: p.sourceId.replace(/^content:/, 'metricool:') }));
  }
  async bestTimes({ fromDay, days }: { fromDay: string; days: number }): Promise<BestTime[]> {
    // A plausible evening-peaking curve, labelled as a sample by the tool description.
    const curve = (h: number) => Math.round(1000 + 900 * Math.exp(-((h - 20.5) ** 2) / 10) + 300 * Math.exp(-((h - 12) ** 2) / 4));
    const start = Date.parse(`${fromDay}T00:00:00Z`);
    const data = Array.from({ length: days }, (_, i) => ({ dayOfWeek: new Date(start + i * 86_400_000).getUTCDay() || 7, bestTimesByHour: Array.from({ length: 24 }, (_, h) => ({ hourOfDay: h, value: curve(h) + i * 7 })) }));
    return bestTimes({ data }, fromDay);
  }
}
