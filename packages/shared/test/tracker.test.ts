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
