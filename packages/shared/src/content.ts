import type { BriefKind } from './brief.js';

/** One Instagram post with its numbers, as the content MCP server returns it (from insta_auto's Metricool snapshot). */
export type SocialNetwork = 'instagram' | 'tiktok' | 'youtube' | 'threads';
export interface ContentPost { sourceId: string; /** Missing = Instagram (insta_auto snapshots). */ network?: SocialNetwork; title: string; fmt: string; date: string; url: string; reach: number | null; views: number | null; saved: number | null; shares: number | null; comments: number | null; likes: number | null; saveRate: number | null; ripe: boolean }
/** One of Metricool's best hours to post (date = that hour, UTC ISO; day/hour in Korean time). */
export interface BestTime { sourceId: string; date: string; day: string; hour: number; value: number; rank: number }
/** One slot of insta_auto's weekly posting plan. */
export interface ContentSlot { sourceId: string; date: string; time: string; fmt: string; kind: string; title: string; done: boolean }

export const NETWORK_KO: Record<SocialNetwork, string> = { instagram: '인스타', tiktok: '틱톡', youtube: '유튜브', threads: '스레드' };
export const SLOT_KIND_KO: Record<string, string> = { make: '만들기', finish: '마무리', ready: '올리기', empty: '주제 정하기' };
const kstDate = (d: Date | string) => new Date(d).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
const day = (iso: string) => new Date(iso).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short' });
const n = (v: number | null) => (v === null ? '–' : v.toLocaleString('ko-KR'));

export function slotLine(x: ContentSlot, now: Date): string {
  return `${kstDate(x.date) === kstDate(now) ? '오늘' : day(x.date)} ${x.time} ${x.fmt} · ${SLOT_KIND_KO[x.kind] ?? x.kind}${x.title ? ` — ${x.title}` : ''}`;
}
export function postLine(p: ContentPost): string {
  return `${p.fmt} 「${p.title}」 도달 ${n(p.reach)} · 저장 ${n(p.saved)}${p.saveRate !== null ? ` (${p.saveRate}%)` : ''} · 공유 ${n(p.shares)}${p.ripe ? '' : ' · 집계 중'}`;
}

/** Sums over the posts that have the number (missing numbers are left out, not counted as 0). */
export function contentTotals(posts: ContentPost[]): { count: number; reach: number; saved: number; saveRate: number | null } {
  const reach = posts.reduce((a, p) => a + (p.reach ?? 0), 0);
  const both = posts.filter((p) => p.reach !== null && p.saved !== null);
  const r = both.reduce((a, p) => a + (p.reach ?? 0), 0);
  const s = both.reduce((a, p) => a + (p.saved ?? 0), 0);
  return { count: posts.length, reach, saved: posts.reduce((a, p) => a + (p.saved ?? 0), 0), saveRate: r ? Math.round((10000 * s) / r) / 100 : null };
}

/**
 * The brief's 「콘텐츠 성과」 lines. Morning: what to post today. Evening: the best recent post and the
 * next planned one. Weekly: totals, the week's posts by save rate, and how many planned posts still
 * need making. Only numbers from the snapshot; an old snapshot is called out.
 */
export function contentBriefLines(kind: BriefKind, now: Date, posts: ContentPost[], plan: ContentSlot[], ageDays: number | null, best: BestTime[] = []): string[] {
  const open = plan.filter((x) => !x.done);
  const today = kstDate(now);
  const lines: string[] = [];
  if (kind === 'morning') {
    lines.push(...open.filter((x) => kstDate(x.date) === today).map((x) => slotLine(x, now)));
    const hours = best.filter((b) => b.day === today).sort((a, b) => a.rank - b.rank).map((b) => `${b.hour}시`);
    if (hours.length) lines.push(`오늘 올리기 좋은 시각 ${hours.join(' · ')} (Metricool)`);
  } else {
    const insta = posts.filter((p) => !p.network || p.network === 'instagram');
    const others = posts.filter((p) => p.network && p.network !== 'instagram');
    const best = [...insta].sort((a, b) => (b.saveRate ?? -1) - (a.saveRate ?? -1));
    if (kind === 'weekly' && insta.length) {
      const t = contentTotals(insta);
      lines.push(`이번 주 ${t.count}개 · 도달 합계 ${t.reach.toLocaleString('ko-KR')} · 저장 ${t.saved.toLocaleString('ko-KR')}${t.saveRate !== null ? ` (저장률 ${t.saveRate}%)` : ''}`);
    }
    lines.push(...best.slice(0, kind === 'weekly' ? 3 : 1).map(postLine));
    // Other networks (Metricool): one line each — count and views, the top video by views.
    for (const net of [...new Set(others.map((p) => p.network!))]) {
      const ps = others.filter((p) => p.network === net).sort((a, b) => (b.views ?? -1) - (a.views ?? -1));
      const views = ps.reduce((a, p) => a + (p.views ?? 0), 0);
      lines.push(`${NETWORK_KO[net]} ${ps.length}개 · 조회 ${views.toLocaleString('ko-KR')}${ps[0] ? ` · 최고 「${ps[0].title}」 ${n(ps[0].views)}` : ''}`);
    }
    if (kind === 'weekly') {
      if (open.length) lines.push(`다음 7일 계획 ${open.length}개 · 새로 만들 것 ${open.filter((x) => x.kind === 'make' || x.kind === 'empty').length}개`);
    } else {
      lines.push(...open.filter((x) => kstDate(x.date) > today).slice(0, 1).map((x) => `다음: ${slotLine(x, now)}`));
    }
    if (ageDays !== null && ageDays >= 2) lines.push(`수치는 ${ageDays}일 전 것 — insta_auto 에서 auto.py week --sync 로 새로 받으세요.`);
  }
  return lines;
}
