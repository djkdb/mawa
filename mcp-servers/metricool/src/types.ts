import type { ContentPost } from '@mawa/shared';
import type { BestTime, SocialNetwork } from '@mawa/shared';

export interface MetricoolProvider {
  /** The brand (Metricool account) the numbers belong to. */
  brand(): Promise<{ id: string; label: string; timezone: string; instagram: string | null }>;
  posts(input: { from: string; to: string; networks?: SocialNetwork[] | undefined }): Promise<{ posts: ContentPost[]; status: Partial<Record<SocialNetwork, string>> }>;
  bestTimes(input: { fromDay: string; days: number }): Promise<BestTime[]>;
}
