import type { ContentPost } from '@mawa/shared';
import type { BestTime } from '@mawa/shared';

export interface MetricoolProvider {
  /** The brand (Metricool account) the numbers belong to. */
  brand(): Promise<{ id: string; label: string; timezone: string; instagram: string | null }>;
  posts(input: { from: string; to: string }): Promise<ContentPost[]>;
  bestTimes(input: { fromDay: string; days: number }): Promise<BestTime[]>;
}
