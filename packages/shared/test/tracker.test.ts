import { describe, expect, it } from 'vitest';
import { detectSuggestions, extractDates, orgOf, upcomingDates, type TrackerItem } from '../src/index.js';

const now = new Date('2026-11-30T03:00:00Z'); // Mon 12:00 KST
const mail = (sourceId: string, subject: string, from: string, snippet = '', date = '2026-11-29T01:00:00Z') => ({ sourceId, subject, from, snippet, date });
const item = (p: Partial<TrackerItem>): TrackerItem => ({ id: 'it1', kind: 'job', title: 'QueryPie', stage: '지원 완료', dates: [], origin: 'manual', sources: [], createdAt: '', updatedAt: '', ...p });

describe('extractDates', () => {
  it('reads Korean deadlines with weekday, time and context', () => {
    const d = extractDates('서류 마감: 12월 3일(목) 23:59까지, 코딩테스트 12월 7일 오후 2시 진행', now);
    expect(d).toEqual([{ label: '마감', at: '2026-12-03T23:59:00+09:00' }, { label: '코딩테스트', at: '2026-12-07T14:00:00+09:00' }]);
  });
  it('rolls an early month into next year and ignores ratios', () => {
    expect(extractDates('결과 발표 1월 9일', now)[0]).toEqual({ label: '결과 발표', at: '2027-01-09T09:00:00+09:00' });
    expect(extractDates('경쟁률 3.5 대 1', now)).toEqual([]);
  });
});

describe('orgOf', () => {
  it('prefers a subject bracket, then a human sender name, never the platform', () => {
    expect(orgOf('[QueryPie] 서류 전형 결과 안내', '그리팅 <noreply@greetinghr.com>')).toBe('QueryPie');
    expect(orgOf('코딩테스트 안내', '토스 채용팀 <recruit@toss.im>')).toBe('토스');
    expect(orgOf('지원이 완료되었습니다', 'noreply <no-reply@wanted.co.kr>')).toBe('지원이 완료되었습니다');
  });
});

describe('detectSuggestions', () => {
  it('turns hiring and contest mail into suggestions, updates an open item, skips ads and handled mail', () => {
    const s = detectSuggestions({
      emails: [
        mail('gmail:msg:1', '[QueryPie] 서류 전형 합격 및 코딩테스트 안내', '그리팅 <noreply@greetinghr.com>', '코딩테스트는 12월 7일 오후 2시에 진행됩니다.'),
        mail('gmail:msg:2', '[링커리어] 2026 SW 아이디어 공모전 접수 완료', '링커리어 <help@linkareer.com>', '결과 발표 12월 20일'),
        mail('gmail:msg:3', '(광고) 개발자 채용 박람회', 'ad@jobkorea.co.kr'),
        mail('gmail:msg:4', '[B사] 인턴 지원 완료', 'B사 채용 <hr@bcorp.kr>'),
        mail('gmail:msg:5', '점심 메뉴', 'friend@gmail.com'),
      ],
      events: [{ sourceId: 'calendar:event:9', title: 'QueryPie 면접', start: '2026-12-15T10:00:00+09:00' }],
      items: [item({})],
      handled: new Set(['gmail:msg:4']),
      now,
    });
    expect(s.map((x) => [x.kind, x.title, x.stage, x.updates ?? null])).toEqual([
      ['job', 'QueryPie', '면접', 'it1'],
      ['job', 'QueryPie', '코딩테스트', 'it1'],
      ['activity', '2026 SW 아이디어 공모전', '지원 완료', null],
    ]);
    expect(s[1]!.dates).toEqual([{ label: '코딩테스트', at: '2026-12-07T14:00:00+09:00' }]);
    expect(s[2]!.category).toBe('공모전');
  });
});

describe('upcomingDates', () => {
  it('lists open items from today on, soonest first, in whole KST days', () => {
    const items = [
      item({ id: 'a', dates: [{ label: '면접', at: '2026-12-02T10:00:00+09:00' }] }),
      item({ id: 'b', stage: '불합격', dates: [{ label: '마감', at: '2026-12-01T23:59:00+09:00' }] }),
      item({ id: 'c', dates: [{ label: '마감', at: '2026-11-30T23:59:00+09:00' }, { label: '지난 일', at: '2026-11-20T00:00:00+09:00' }] }),
    ];
    expect(upcomingDates(items, now).map((u) => [u.item.id, u.days])).toEqual([['c', 0], ['a', 2]]);
  });
});

describe('협업·광고 (collab)', () => {
  const now = new Date('2026-12-01T03:00:00Z');
  const mail = (id: string, subject: string, snippet = '', from = '"리노이즈 마케팅" <mkt@renoise.example>') => ({ sourceId: `gmail:msg:${id}`, subject, from, date: `2026-11-${20 + Number(id)}T01:00:00Z`, snippet });
  it('a brand offer becomes a collab suggestion; an ad mailed to me ("(광고)") does not; dates get 업로드 / 정산 labels', async () => {
    const { detectSuggestions } = await import('../src/tracker.js');
    const s = detectSuggestions({ now, items: [], handled: new Set(), emails: [
      mail('1', '[리노이즈] 릴스 광고 제안드립니다', '원고료 협의 가능 · 12월 5일 업로드 희망'),
      mail('2', '(광고) 블랙프라이데이 최대 79% 할인', '지금 구매하세요', '"쇼핑몰" <ad@shop.example>'),
      mail('3', '코드잇 스프린트 서포터즈 콘텐츠 협업 제안', '가이드 첨부드립니다. 필수 해시태그 확인 부탁드려요', '"코드잇" <team@codeit.example>'),
    ] });
    expect(s.map((x) => [x.kind, x.title, x.stage])).toEqual([['collab', '코드잇', '가이드 확인'], ['collab', '리노이즈', '제안']]);
    expect(s.find((x) => x.title === '리노이즈')!.dates).toEqual([{ label: '업로드', at: '2026-12-05T23:59:00+09:00' }]);
    expect(s[0]!.why).toBe('협업·광고 메일 (가이드 확인)');
  });
  it('a payment request on an open collab moves it to 정산 대기; the brief nudges after three weeks', async () => {
    const { detectSuggestions } = await import('../src/tracker.js');
    const { composeBrief } = await import('../src/brief.js');
    const item = { id: 'trk_1', kind: 'collab' as const, title: '리노이즈', stage: '업로드 완료', dates: [], origin: 'gmail' as const, sources: [], createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' };
    const s = detectSuggestions({ now, items: [item], handled: new Set(), emails: [mail('4', '[리노이즈] 광고 정산 안내', '세금계산서 발행을 위해 신분증 사본과 계좌 부탁드립니다. 12월 15일 입금 예정')] });
    expect(s[0]).toMatchObject({ kind: 'collab', stage: '정산 대기', updates: 'trk_1' });
    const b = composeBrief({ kind: 'evening', now, mode: 'real', items: [{ ...item, stage: '정산 대기' }], suggestions: [] });
    expect(b.sections.find((x) => x.name === '정산 확인')?.lines).toEqual(['리노이즈 — 정산 대기 30일째, 입금 확인하고 단계 옮기기']);
  });
});

describe('busy week (이번 주 조절)', () => {
  it('Sunday only, and only when both deadlines and planned posts pile up', async () => {
    const { busyWeek } = await import('../src/brief.js');
    const now = new Date('2026-12-06T13:00:00Z'); // Sunday 22:00 KST
    const at = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString();
    const item = (n: number) => ({ id: `t${n}`, kind: 'job' as const, title: `회사${n}`, stage: '지원 준비', dates: [{ label: '마감', at: at(n) }], origin: 'manual' as const, sources: [], createdAt: at(-1), updatedAt: at(-1) });
    const items = [1, 2, 3, 4, 5].map(item);
    expect(busyWeek({ kind: 'weekly', now, items, plannedPosts: 6 })).toBe('다음 7일에 마감·일정 5개, 올릴 계획 6개예요 — 3개만 남기고 나머지는 다음 주로 미루는 건 어때요? (insta_auto 주간 계획에서)');
    expect(busyWeek({ kind: 'weekly', now, items, plannedPosts: 2 })).toBeNull();
    expect(busyWeek({ kind: 'weekly', now, items: items.slice(0, 2), plannedPosts: 6 })).toBeNull();
    expect(busyWeek({ kind: 'evening', now, items, plannedPosts: 6 })).toBeNull();
  });
});
