import { useEffect, useState } from 'react';
import { BellRing, CalendarClock, ExternalLink, GraduationCap, Inbox, Briefcase } from 'lucide-react';
import { dday } from '@mawa/shared';
import { IS_DEMO_BUILD, getClient, type Status } from '../lib/client.js';
import { friendlyError } from '../lib/friendly-error.js';
import { hrefFor } from '../lib/useHashRoute.js';
import type { TodayView } from '../lib/types.js';
import { BrokenConnections } from '../components/BrokenConnections.js';
import { StudyCard } from '../components/StudyCard.js';
import { ContentPanel } from '../components/ContentPanel.js';

/**
 * 오늘: the assistant's own page. What is due (tracker + eCampus), what waits for a yes/no, what is
 * broken, Baekjoon and content — the things the Discord brief says, in one place to act on.
 */
const KST = 'Asia/Seoul';
const dayIdx = (t: number) => Math.floor((t + 9 * 3_600_000) / 86_400_000);
const time = (iso: string) => new Date(iso).toLocaleTimeString('ko-KR', { timeZone: KST, hour: '2-digit', minute: '2-digit', hour12: false });
const date = (iso: string) => new Date(iso).toLocaleDateString('ko-KR', { timeZone: KST, month: 'long', day: 'numeric', weekday: 'short' });
const BRIEF_KO: Record<string, string> = { morning: '아침 브리핑', evening: '하루 정리', weekly: '주간 회고' };

export function TodayPage({ status }: { status: Status | null }) {
  const [v, setV] = useState<TodayView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void getClient().jarvis.today().then(setV).catch((e: Error) => setErr(friendlyError(e.message).title)); }, []);
  const now = v ? Date.parse(v.now) : Date.now();
  const hour = (new Date(now).getUTCHours() + 9) % 24;
  const hello = hour < 11 ? '좋은 아침이에요' : hour < 18 ? '오후도 힘내요' : '오늘 하루 정리할 시간이에요';
  const soon = (v?.due ?? []).filter((d) => dayIdx(Date.parse(d.at)) - dayIdx(now) <= 1);
  const later = (v?.due ?? []).filter((d) => dayIdx(Date.parse(d.at)) - dayIdx(now) > 1);

  const Row = ({ d }: { d: TodayView['due'][number] }) => {
    const days = dayIdx(Date.parse(d.at)) - dayIdx(now);
    const hoursLeft = (Date.parse(d.at) - now) / 3_600_000;
    return (
      <li className="flex items-center gap-2.5 py-2 text-sm">
        <span className={`tnum inline-flex min-w-14 justify-center rounded px-1.5 py-0.5 text-xs font-semibold ${hoursLeft <= 3 ? 'bg-danger/15 text-danger' : days <= 1 ? 'bg-caution/20 text-warn' : 'bg-surface-2 text-text-2'}`}>{hoursLeft <= 3 ? `${Math.max(1, Math.round(hoursLeft))}시간` : days === 0 ? '오늘' : days === 1 ? '내일' : dday(days)}</span>
        {d.from === 'lms' ? <GraduationCap className="h-3.5 w-3.5 shrink-0 text-lms" aria-label="eCampus" /> : <Briefcase className="h-3.5 w-3.5 shrink-0 text-text-3" aria-label="커리어·활동" />}
        <span className="min-w-0 flex-1 truncate"><b className="font-semibold">{d.title}</b> <span className="text-text-2">· {d.label}</span></span>
        <span className="tnum shrink-0 text-xs text-text-3">{days <= 1 ? time(d.at) : date(d.at)}</span>
        {d.url && <a href={d.url} target="_blank" rel="noreferrer" aria-label={`${d.title} 열기`} className="shrink-0 text-text-3 hover:text-text"><ExternalLink className="h-3.5 w-3.5" aria-hidden /></a>}
      </li>
    );
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <h2 className="text-2xl font-semibold">{v ? date(v.now) : '오늘'}</h2>
        <p className="text-sm text-text-2">
          {hello}.{' '}
          {v?.nextBrief ? `다음 ${BRIEF_KO[v.nextBrief.kind] ?? '브리핑'}은 ${time(v.nextBrief.at)}에 Discord로 가요.` : IS_DEMO_BUILD ? '데모 — 샘플 학생의 하루예요.' : v && !v.discord ? '브리핑은 아직 안 가요 — .env 에 DISCORD_WEBHOOK_URL 을 넣으면 매일 아침·밤에 와요.' : ''}
        </p>
      </div>
      <BrokenConnections status={status} />
      {err && <p role="alert" className="rounded-lg bg-danger/10 px-4 py-2.5 text-sm text-danger">{err}</p>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-labelledby="due-heading" className="surface p-4">
          <h3 id="due-heading" className="flex items-center gap-2 text-[15px] font-semibold"><BellRing className="h-4 w-4 text-accent" aria-hidden />오늘·내일</h3>
          {!v ? <p className="mt-2 text-sm text-text-3">불러오는 중…</p> : soon.length ? <ul className="mt-1 divide-y divide-line">{soon.map((d) => <Row key={`${d.key}${d.at}`} d={d} />)}</ul> : <p className="mt-2 text-sm text-text-3">오늘·내일 마감은 없어요.</p>}
          <p className="mt-2 text-[12px] text-text-3">24시간 전·3시간 전에 Discord 로도 알려 드려요{v?.discord ? '' : ' (웹후크를 넣으면)'}.</p>
        </section>
        <section aria-labelledby="week-heading" className="surface p-4">
          <h3 id="week-heading" className="flex items-center gap-2 text-[15px] font-semibold"><CalendarClock className="h-4 w-4 text-accent" aria-hidden />이번 주</h3>
          {!v ? <p className="mt-2 text-sm text-text-3">불러오는 중…</p> : later.length ? <ul className="mt-1 divide-y divide-line">{later.map((d) => <Row key={`${d.key}${d.at}`} d={d} />)}</ul> : <p className="mt-2 text-sm text-text-3">이번 주에 남은 일정이 없어요. <a href={hrefFor('tracker')} className="text-accent hover:underline">커리어·활동</a>에서 날짜를 넣으면 여기 모여요.</p>}
        </section>
      </div>

      {v && v.suggestions > 0 && (
        <a href={hrefFor('tracker')} className="surface flex items-center gap-3 p-4 hover:bg-surface-2">
          <Inbox className="h-5 w-5 text-accent" aria-hidden />
          <span className="flex-1 text-sm"><b>확인할 제안 {v.suggestions}건</b> — 메일·노트·공지에서 찾은 지원·활동·협업 소식이에요. 추가하거나 무시하세요.</span>
          <span className="text-sm text-accent">열기 →</span>
        </a>
      )}

      <StudyCard />
      <ContentPanel />

      {v?.lastBrief && (
        <details className="surface p-4 text-sm">
          <summary className="cursor-pointer font-semibold">마지막 브리핑 · {BRIEF_KO[v.lastBrief.kind] ?? v.lastBrief.kind} · {date(v.lastBrief.at)} {time(v.lastBrief.at)}</summary>
          <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-text-2">{v.lastBrief.text}</pre>
        </details>
      )}
    </div>
  );
}
