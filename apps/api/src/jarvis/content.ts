import { contentBriefLines, type BestTime, type BriefKind, type ContentPost, type ContentSlot } from '@mawa/shared';
import type { RunManager } from '../agent/run-manager.js';
import type { BriefContributor } from './brief.js';

export interface ContentView { posts: ContentPost[]; plan: ContentSlot[]; bestTimes: BestTime[]; ageDays: number | null; summary: string; source: 'metricool' | 'insta_auto' | null; plannedFrom: 'insta_auto' | null }

/**
 * Instagram for the assistant. Numbers: straight from Metricool when it is connected (fresh, no
 * insta_auto needed), otherwise insta_auto's last Metricool snapshot. Posting plan: insta_auto's
 * weekly plan. Best hours: Metricool. null when neither source is available.
 */
export async function readContent(runs: RunManager, days: number, planDays: number): Promise<ContentView | null> {
  return runs.withSources(['content', 'metricool'], async (call, connected) => {
    if (!connected.length) return null;
    const mc = connected.includes('metricool') ? await call('metricool', 'get_posts', { days: Math.min(days, 30), limit: 40 }) : null;
    const stats = mc ?? (connected.includes('content') ? await call('content', 'get_content_stats', { days, limit: 20 }) : null);
    const plan = connected.includes('content') ? await call('content', 'get_content_plan', { days: planDays }) : null;
    const best = connected.includes('metricool') ? await call('metricool', 'get_best_times', { days: 2 }) : null;
    // The executor passes summary + data only; the numbers' age is in the summary ("fetched N days ago").
    const age = stats?.summary.match(/fetched (\d+) days ago/)?.[1];
    return {
      posts: (stats?.data ?? []) as ContentPost[],
      plan: (plan?.data ?? []) as ContentSlot[],
      bestTimes: (best?.data ?? []) as BestTime[],
      ageDays: age === undefined ? null : Number(age),
      summary: stats?.summary ?? '',
      source: mc ? 'metricool' : stats ? 'insta_auto' : null,
      plannedFrom: plan ? 'insta_auto' : null,
    };
  });
}

/** 콘텐츠 성과 for the brief (wording lives in @mawa/shared contentBriefLines). */
export function contentContributor(runs: RunManager): BriefContributor {
  return async (kind: BriefKind, now: Date) => {
    const v = await readContent(runs, kind === 'weekly' ? 7 : 3, kind === 'weekly' ? 7 : 2);
    if (!v) return {};
    const lines = contentBriefLines(kind, now, v.posts, v.plan, v.ageDays, v.bestTimes);
    const plannedPosts = v.plannedFrom ? v.plan.filter((x) => !x.done && x.kind !== 'empty').length : undefined;
    return { ...(lines.length ? { content: lines } : {}), ...(plannedPosts !== undefined ? { plannedPosts } : {}) };
  };
}
