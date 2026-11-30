import { extractDates, type BriefKind } from '@mawa/shared';
import type { RunManager } from '../agent/run-manager.js';
import type { BriefContributor } from './brief.js';
import type { JarvisStore } from './store.js';

export const DEFAULT_NOTICE_KEYWORDS = ['장학', '수강', '신청', '등록', '마감', '모집', '인턴', '공모전', '채용', '졸업', '휴학', '복학', '설명회'];

type Notice = { sourceId: string; board: string; title: string; date: string; url: string; due: string | null };

/**
 * New notices for the brief: not seen before, and either matching the user's words or with a
 * deadline in the next two weeks. Marked seen once a brief included them, so each shows up once.
 */
export function noticesContributor(runs: RunManager, store: JarvisStore): BriefContributor {
  return async (_kind: BriefKind, now: Date) => {
    const rows = await runs.withSources(['notices'], async (call) => {
      const r = await call('notices', 'get_notices', { days: 7, limit: 50 });
      return (Array.isArray(r?.data) ? r.data : []) as Notice[];
    });
    const s = store.get();
    const seen = new Set(s.noticesSeen);
    const words = s.noticeKeywords ?? DEFAULT_NOTICE_KEYWORDS;
    const soon = (n: Notice) => { const d = n.due ?? extractDates(n.title, now)[0]?.at; return d ? Date.parse(d) - now.getTime() < 14 * 86_400_000 && Date.parse(d) >= now.getTime() : false; };
    const fresh = rows.filter((n) => !seen.has(n.sourceId) && (words.some((w) => n.title.includes(w)) || soon(n)));
    if (fresh.length) await store.update((st) => { st.noticesSeen.push(...fresh.map((n) => n.sourceId)); });
    const fmt = (iso: string) => new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short' });
    return { notices: fresh.map((n) => ({ title: n.title, board: n.board, url: n.url, ...(n.due ? { due: `마감 ${fmt(n.due)}` } : {}) })) };
  };
}
