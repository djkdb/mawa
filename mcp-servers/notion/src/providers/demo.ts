import { clockNow } from '@mawa/shared';
import type { NoteBody, NotePage } from '../parse.js';
import type { NotionProvider } from './remote.js';

const day = (daysAgo: number) => new Date(clockNow() - daysAgo * 86_400_000).toISOString();
/** Demo: a few labelled sample notes a student would keep (career, contest, study). */
const PAGES: Array<NotePage & { body: string }> = [
  { sourceId: 'notion:page:demo-0001', title: '공모전 준비 — 공공데이터 활용 (샘플)', url: '', kind: 'page', snippet: '제출 마감 12월 10일 · 팀 3명 · 주제 후보: 버스 혼잡도', date: day(2), path: '대외활동 (샘플)', body: '# 공모전 준비 — 공공데이터 활용 (샘플)\n\n- 제출 마감 12월 10일 23:59\n- 팀: 3명\n- 할 일: 데이터셋 고르기, 기획서 초안' },
  { sourceId: 'notion:page:demo-0002', title: 'A사 인턴 지원 기록 (샘플)', url: '', kind: 'page', snippet: '서류 합격 · 코딩테스트 10월 7일 19:00 · 그래프·최단경로 복습', date: day(5), path: '커리어 (샘플)', body: '# A사 인턴 지원 기록 (샘플)\n\n- 서류 합격\n- 코딩테스트 10월 7일 19:00\n- 준비: 그래프·최단경로' },
  { sourceId: 'notion:page:demo-0003', title: '운영체제 스터디 노트 (샘플)', url: '', kind: 'page', snippet: '스케줄러 비교 · 라운드 로빈 · 과제2 보고서 정리', date: day(1), path: '공부 (샘플)', body: '# 운영체제 스터디 노트 (샘플)\n\n라운드 로빈과 우선순위 스케줄러 비교.' },
];

export class DemoNotionProvider implements NotionProvider {
  async search(query: string, limit: number) {
    const words = query.split(/\s+/).filter(Boolean);
    return PAGES.filter((p) => !words.length || words.some((w) => `${p.title} ${p.snippet} ${p.body}`.includes(w))).slice(0, limit).map(({ body: _b, ...p }) => p);
  }
  async fetch(id: string): Promise<NoteBody> {
    const p = PAGES.find((x) => x.sourceId.endsWith(id) || x.sourceId === id);
    if (!p) throw new Error(`No sample page ${id}`);
    return { sourceId: p.sourceId, title: p.title, url: p.url, text: p.body, truncated: false };
  }
}
