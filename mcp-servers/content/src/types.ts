import { z } from 'zod';

export const PostStatSchema = z.object({
  sourceId: z.string(),
  title: z.string(),
  /** 릴스 / 카드뉴스 / 이미지 … as insta_auto labels it. */
  fmt: z.string(),
  date: z.string(),
  url: z.string(),
  reach: z.number().nullable(),
  views: z.number().nullable(),
  saved: z.number().nullable(),
  shares: z.number().nullable(),
  comments: z.number().nullable(),
  likes: z.number().nullable(),
  /** Saves per reach, %. */
  saveRate: z.number().nullable(),
  /** Old enough for the numbers to have settled (insta_auto's ripe_hours). */
  ripe: z.boolean(),
});
export type PostStat = z.infer<typeof PostStatSchema>;

export const PlanSlotSchema = z.object({
  sourceId: z.string(),
  date: z.string(),
  time: z.string(),
  fmt: z.string(),
  /** make = 새로 만들 것 · finish = 마무리할 것 · ready = 올릴 준비됨 · empty = 후보 없음 (insta_auto's words). */
  kind: z.string(),
  title: z.string(),
  done: z.boolean(),
});
export type PlanSlot = z.infer<typeof PlanSlotSchema>;

export interface StatsResult { fetchedAt: string | null; source: string | null; followers: number | null; posts: PostStat[] }

export interface ContentProvider {
  getStats(input: { since: string; limit: number }): Promise<StatsResult>;
  getPlan(input: { from: string; to: string }): Promise<PlanSlot[]>;
}
