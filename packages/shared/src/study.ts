import type { BriefKind } from './brief.js';

/** Baekjoon study as the solved.ac MCP server reports it. */
export interface StudyProfile { handle: string; tier: number; tierName: string; rating: number; solvedCount: number; class: number; rank: number | null; maxStreak: number | null; url: string }
export interface StudyDay { sourceId: string; date: string; day: string; solved: number; frozen: boolean }
export interface StudyView { profile: StudyProfile | null; currentStreak: number | null; solvedToday: number | null; days: StudyDay[]; error?: string }

/** Solved in the 7 solved.ac days up to the newest one in the record. */
export function weekSolved(days: StudyDay[]): number {
  const newest = days[0]?.day;
  if (!newest) return 0;
  return days.filter((d) => Date.parse(`${newest}T00:00:00Z`) - Date.parse(`${d.day}T00:00:00Z`) < 7 * 86_400_000).reduce((a, d) => a + d.solved, 0);
}

/**
 * The brief's 「백준」 lines. Evening matters most: if nothing is solved yet, the streak ends at
 * 06:00 (solved.ac's day boundary), so it says so. Weekly: the week's count and where the profile stands.
 */
export function studyBriefLines(kind: BriefKind, v: StudyView): string[] {
  if (v.error) return kind === 'morning' ? [] : [`solved.ac 를 읽지 못했어요 — ${v.error}`];
  const streak = v.currentStreak;
  const s = streak !== null ? `스트릭 ${streak}일` : '';
  const today = v.solvedToday;
  if (kind === 'weekly') {
    const p = v.profile;
    return [`이번 주 ${weekSolved(v.days)}문제${s ? ` · ${s}` : ''}${p ? ` · ${p.tierName} · 레이팅 ${p.rating} · 총 ${p.solvedCount.toLocaleString('ko-KR')}문제` : ''}`];
  }
  if (today === null) return s ? [s] : [];
  if (today > 0) return [`오늘 ${today}문제 ✓${s ? ` · ${s}` : ''}`];
  return kind === 'evening'
    ? [`🔴 오늘 아직 0문제 — 새벽 6시 전에 한 문제 풀어야 ${streak ? `스트릭 ${streak}일이` : '스트릭이'} 이어져요`]
    : [`오늘 아직 0문제${s ? ` · ${s}` : ''}`];
}
