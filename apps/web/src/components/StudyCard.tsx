import { useEffect, useState } from 'react';
import { ExternalLink, Flame } from 'lucide-react';
import { weekSolved, type StudyView } from '@mawa/shared';
import { getClient } from '../lib/client.js';
import { hrefFor } from '../lib/useHashRoute.js';

/** 백준: tier, today, streak and the last 14 solved.ac days as bars. Hidden until a handle is saved. */
export function StudyCard() {
  const [v, setV] = useState<{ handle: string | null; study: StudyView | null } | null>(null);
  useEffect(() => { void getClient().jarvis.solvedac().then(setV).catch(() => setV(null)); }, []);
  if (!v) return null;
  const s = v.study;
  if (!v.handle || !s) {
    return <p className="text-[13px] text-text-3"><Flame className="mr-1 inline h-3.5 w-3.5" aria-hidden />백준 스트릭도 챙기려면 <a href={hrefFor('connections')} className="text-accent hover:underline">연결 화면에서 백준 아이디</a>를 넣으세요.</p>;
  }
  const p = s.profile;
  const days = [...s.days].reverse();
  const max = Math.max(1, ...days.map((d) => d.solved));
  return (
    <section aria-labelledby="study-heading" className="surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="study-heading" className="flex items-center gap-2 text-[15px] font-semibold"><Flame className="h-4 w-4" style={{ color: 'var(--color-solvedac)' }} aria-hidden />백준{p ? ` · ${p.handle}` : ''}</h3>
        {p && <a href={p.url.includes('example.invalid') ? undefined : p.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-text-3 hover:text-text">{p.tierName} · 레이팅 {p.rating} · {p.solvedCount.toLocaleString('ko-KR')}문제{!p.url.includes('example.invalid') && <ExternalLink className="h-3 w-3" aria-hidden />}</a>}
      </div>
      {s.error ? <p className="mt-1 text-[13px] text-danger">{s.error}</p> : (
        <>
          <p className="mt-1 text-sm">
            {s.solvedToday === null ? '오늘 기록 없음' : s.solvedToday > 0 ? <span className="text-ok">오늘 {s.solvedToday}문제 ✓</span> : <span className="font-semibold text-danger">오늘 아직 0문제</span>}
            {s.currentStreak !== null && <> · 스트릭 <b className="tnum">{s.currentStreak}</b>일</>} · 7일 {weekSolved(s.days)}문제
          </p>
          <ol aria-label="최근 14일 푼 문제 수" className="mt-2 flex h-12 items-end gap-1">
            {days.map((d) => (
              <li key={d.day} title={`${d.day} · ${d.frozen ? '프리즈' : `${d.solved}문제`}`} className="flex-1 rounded-sm" style={{ height: `${d.solved ? 20 + (80 * d.solved) / max : 8}%`, background: d.solved ? 'var(--color-solvedac)' : d.frozen ? 'var(--color-metricool)' : 'var(--color-line)', opacity: d.solved ? 0.85 : 0.5 }}>
                <span className="sr-only">{d.day} {d.solved}문제</span>
              </li>
            ))}
          </ol>
          <p className="mt-1 text-[11px] text-text-3">solved.ac 의 하루는 새벽 6시에 바뀌어요.</p>
        </>
      )}
    </section>
  );
}
