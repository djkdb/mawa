import { studyBriefLines, type BriefKind, type StudyDay, type StudyProfile, type StudyView } from '@mawa/shared';
import type { RunManager } from '../agent/run-manager.js';
import type { BriefContributor } from './brief.js';

/** solved.ac through its MCP server; null when no handle is saved. Errors (e.g. Cloudflare) are reported, not thrown. */
export async function readStudy(runs: RunManager): Promise<StudyView | null> {
  return runs.withSources(['solvedac'], async (call, connected) => {
    if (!connected.includes('solvedac')) return null;
    const p = await call('solvedac', 'get_solved_profile', {});
    const s = await call('solvedac', 'get_solved_streak', { days: 14 });
    if (!p && !s) return { profile: null, currentStreak: null, solvedToday: null, days: [], error: 'solved.ac 에 접속하지 못했어요 (연결 → 백준 「테스트」로 원인 확인)' };
    // The executor passes summary + data only; streak and today's count are in the summary.
    const m = s?.summary.match(/streak (\d+|\?) days, solved today (\d+|\?)/);
    const n = (x: string | undefined) => (x && x !== '?' ? Number(x) : null);
    return { profile: ((p?.data as StudyProfile[] | undefined) ?? [])[0] ?? null, currentStreak: n(m?.[1]), solvedToday: n(m?.[2]), days: (s?.data ?? []) as StudyDay[] };
  });
}

export function studyContributor(runs: RunManager): BriefContributor {
  return async (kind: BriefKind) => {
    const v = await readStudy(runs);
    if (!v) return {};
    const lines = studyBriefLines(kind, v);
    return lines.length ? { study: lines } : {};
  };
}
