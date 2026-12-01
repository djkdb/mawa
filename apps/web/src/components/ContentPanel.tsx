import { useEffect, useState } from 'react';
import { Clapperboard, ExternalLink } from 'lucide-react';
import { DEMO_NOW, NETWORK_KO, SLOT_KIND_KO, contentTotals } from '@mawa/shared';
import { IS_DEMO_BUILD, getClient } from '../lib/client.js';
import { hrefFor } from '../lib/useHashRoute.js';
import { friendlyError } from '../lib/friendly-error.js';
import type { ContentView } from '../lib/types.js';

/**
 * 인스타 콘텐츠: what insta_auto plans to post this week and how the last posts did (its Metricool
 * snapshot). Read-only: posting stays in insta_auto (upload folder) and refreshing the numbers is
 * insta_auto's `auto.py week --sync`.
 */
const day = (iso: string) => new Date(iso).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short' });
const num = (v: number | null) => (v === null ? '–' : v.toLocaleString('ko-KR'));
const KIND_TONE: Record<string, string> = { make: 'bg-caution/20 text-warn', empty: 'bg-danger/15 text-danger', finish: 'bg-accent/15 text-accent', ready: 'bg-ok/15 text-ok' };

export function ContentPanel() {
  const [v, setV] = useState<ContentView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void getClient().jarvis.content().then(setV).catch((e: Error) => setErr(friendlyError(e.message).title)); }, []);
  if (err) return null;
  if (!v) return null;
  const now = IS_DEMO_BUILD ? new Date(DEMO_NOW) : new Date();
  const recent = v.posts.filter((p) => now.getTime() - Date.parse(p.date) < 7 * 86_400_000);
  const week = recent.filter((p) => !p.network || p.network === 'instagram');
  const others = recent.filter((p) => p.network && p.network !== 'instagram').sort((a, b) => (b.views ?? -1) - (a.views ?? -1));
  const t = contentTotals(week);
  const plan = v.plan.filter((s) => !s.done);
  const todayKst = new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  const todayBest = (v.bestTimes ?? []).filter((b) => b.day === todayKst).sort((a, b) => a.rank - b.rank);

  return (
    <section aria-labelledby="content-heading" className="surface p-4">
      <h3 id="content-heading" className="flex items-center gap-2 text-[15px] font-semibold"><Clapperboard className="h-4 w-4 text-accent" aria-hidden />인스타 콘텐츠</h3>
      {!v.configured ? (
        <p className="mt-1 text-[13px] text-text-2">연결 화면에서 <a href={hrefFor('connections')} className="text-accent hover:underline">Metricool 을 연결</a>하면 성과와 올리기 좋은 시각을, <code>.env</code> 에 <code>INSTA_AUTO_DIR=insta_auto 폴더</code> 를 넣으면 이번 주 올릴 계획을 여기와 브리핑에 보여 줘요. 둘 다 읽기만 하고, 올리는 건 insta_auto 가 합니다.</p>
      ) : (
        <>
          <p className="mt-0.5 text-[13px] text-text-3">
            {v.source === 'metricool' ? '성과는 Metricool 에서 방금 읽은 것' : v.ageDays === null ? '아직 받은 수치가 없어요 — Metricool 을 연결하거나 insta_auto 에서 auto.py week --sync' : `성과는 insta_auto 가 ${v.ageDays === 0 ? '오늘' : `${v.ageDays}일 전`} 받은 것${v.ageDays >= 2 ? ' — Metricool 을 연결하면 늘 최신이에요' : ''}`}
            {v.plannedFrom === 'insta_auto' ? ' · 계획은 insta_auto' : ''}
            {IS_DEMO_BUILD || /샘플/.test(v.posts[0]?.title ?? '') ? ' · 샘플 데이터' : ''}
          </p>
          <div className="mt-3 grid gap-4 lg:grid-cols-2">
            <div className="min-w-0">
              {todayBest.length > 0 && <p className="mb-2 text-[13px] text-text-2">오늘 올리기 좋은 시각 {todayBest.map((b) => <b key={b.hour} className="tnum ml-1 rounded px-1.5 py-0.5 text-xs font-semibold" style={{ background: 'color-mix(in srgb, var(--color-metricool) 18%, transparent)' }}>{b.hour}시</b>)}</p>}
              <h4 className="text-[13px] font-semibold text-text-2">올릴 계획 · 7일</h4>
              {plan.length ? (
                <ul className="mt-1.5 flex flex-col gap-1.5">
                  {plan.map((s) => (
                    <li key={s.sourceId} className="flex items-center gap-2 text-sm">
                      <span className="tnum w-24 shrink-0 text-xs text-text-3">{day(s.date)} {s.time}</span>
                      <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold ${KIND_TONE[s.kind] ?? 'bg-surface-2 text-text-2'}`}>{SLOT_KIND_KO[s.kind] ?? s.kind}</span>
                      <span className="min-w-0 truncate">{s.fmt}{s.title ? ` · ${s.title}` : ''}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-1.5 text-[13px] text-text-3">{v.plannedFrom ? '남은 계획이 없어요.' : '계획은 insta_auto 폴더(INSTA_AUTO_DIR)에서 읽어요.'}</p>}
            </div>
            <div className="min-w-0">
              <h4 className="text-[13px] font-semibold text-text-2">인스타 최근 7일 · {t.count}개 · 도달 {t.reach.toLocaleString('ko-KR')}{t.saveRate !== null ? ` · 저장률 ${t.saveRate}%` : ''}</h4>
              {week.length ? (
                <ul className="mt-1.5 flex flex-col gap-1.5">
                  {[...week].sort((a, b) => (b.saveRate ?? -1) - (a.saveRate ?? -1)).slice(0, 5).map((p) => (
                    <li key={p.sourceId} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                      <span className="min-w-0 basis-full truncate sm:flex-1 sm:basis-0"><span className="text-text-3">{p.fmt}</span> {p.title}</span>
                      <span className="tnum text-xs text-text-2">도달 {num(p.reach)} · 저장 {num(p.saved)}{p.saveRate !== null ? ` (${p.saveRate}%)` : ''}{p.ripe ? '' : ' · 집계 중'}</span>
                      {p.url && !p.url.includes('example.invalid') && <a href={p.url} target="_blank" rel="noreferrer" aria-label={`${p.title} 인스타에서 보기`} className="shrink-0 text-text-3 hover:text-text"><ExternalLink className="h-3.5 w-3.5" aria-hidden /></a>}
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-1.5 text-[13px] text-text-3">최근 7일에 올린 게시물이 없어요.</p>}
              {others.length > 0 && (
                <>
                  <h4 className="mt-3 text-[13px] font-semibold text-text-2">다른 채널 · 7일 (Metricool)</h4>
                  <ul className="mt-1.5 flex flex-col gap-1.5">
                    {others.slice(0, 5).map((p) => (
                      <li key={p.sourceId} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                        <span className="min-w-0 basis-full truncate sm:flex-1 sm:basis-0"><span className="text-text-3">{NETWORK_KO[p.network!]}</span> {p.title}</span>
                        <span className="tnum text-xs text-text-2">조회 {num(p.views)} · 좋아요 {num(p.likes)} · 댓글 {num(p.comments)}</span>
                        {p.url && !p.url.includes('example.invalid') && <a href={p.url} target="_blank" rel="noreferrer" aria-label={`${p.title} 원문 보기`} className="shrink-0 text-text-3 hover:text-text"><ExternalLink className="h-3.5 w-3.5" aria-hidden /></a>}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
