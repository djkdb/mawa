import { contentBriefLines, type BriefKind, type ContentPost, type ContentSlot } from '@mawa/shared';
import type { RunManager } from '../agent/run-manager.js';
import type { BriefContributor } from './brief.js';

export interface ContentView { posts: ContentPost[]; plan: ContentSlot[]; ageDays: number | null; summary: string }

/**
 * Reads the content MCP server (insta_auto's Metricool snapshot + weekly plan; read-only files).
 * null when it isn't available (INSTA_AUTO_DIR not set in real mode).
 */
export async function readContent(runs: RunManager, days: number, planDays: number): Promise<ContentView | null> {
  return runs.withSources(['content'], async (call, connected) => {
    if (!connected.includes('content')) return null;
    const stats = await call('content', 'get_content_stats', { days, limit: 20 });
    const plan = await call('content', 'get_content_plan', { days: planDays });
    // The executor passes summary + data only; the snapshot's age is in the summary ("fetched N days ago").
    const age = stats?.summary.match(/fetched (\d+) days ago/)?.[1];
    return { posts: (stats?.data ?? []) as ContentPost[], plan: (plan?.data ?? []) as ContentSlot[], ageDays: age === undefined ? null : Number(age), summary: stats?.summary ?? '' };
  });
}

/** 콘텐츠 성과 for the brief (wording lives in @mawa/shared contentBriefLines). */
export function contentContributor(runs: RunManager): BriefContributor {
  return async (kind: BriefKind, now: Date) => {
    const v = await readContent(runs, kind === 'weekly' ? 7 : 3, kind === 'weekly' ? 7 : 2);
    if (!v) return {};
    const lines = contentBriefLines(kind, now, v.posts, v.plan, v.ageDays);
    return lines.length ? { content: lines } : {};
  };
}
