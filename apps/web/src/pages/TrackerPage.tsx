import { useCallback, useEffect, useMemo, useState } from 'react';
import { Briefcase, CalendarClock, Handshake, Check, ExternalLink, Mail, Plus, Search, Trash2, Trophy, X } from 'lucide-react';
import { ACTIVITY_CATEGORIES, CLOSED_STAGES, DEMO_NOW, dday, stagesOf, upcomingDates, type TrackerItem, type TrackerKind, type TrackerSuggestion } from '@mawa/shared';
import { IS_DEMO_BUILD, getClient } from '../lib/client.js';
import { friendlyError } from '../lib/friendly-error.js';
import type { TrackerState } from '../lib/types.js';
import { ContentPanel } from '../components/ContentPanel.js';
import { StudyCard } from '../components/StudyCard.js';

/**
 * 커리어·활동: internship applications and 공모전·대외활동 in one place. What the assistant found in
 * mail and calendar waits as a suggestion until the user adds it; stages move by hand or by a
 * confirmed suggestion; dates feed the D-day list (and the morning brief).
 */
const KIND_LABEL: Record<TrackerKind, string> = { job: '인턴·취업', activity: '공모전·대외활동', collab: '협업·광고' };
const fmt = (iso: string) => new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'short', day: 'numeric', weekday: 'short', ...(iso.includes('T23:59') || iso.includes('T09:00') ? {} : { hour: '2-digit', minute: '2-digit' }) });
const today = () => (IS_DEMO_BUILD ? new Date(DEMO_NOW) : new Date());

export function TrackerPage() {
  const tracker = getClient().tracker;
  const [state, setState] = useState<TrackerState | null>(null);
  const [kind, setKind] = useState<TrackerKind>('job');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => tracker.get().then(setState).catch((e: Error) => setMsg({ tone: 'bad', text: friendlyError(e.message).title })), [tracker]);
  useEffect(() => { void load(); }, [load]);

  const act = async (label: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(label); setMsg(null);
    try { await fn(); await load(); if (done) setMsg({ tone: 'ok', text: done }); } catch (e) { const f = friendlyError(e instanceof Error ? e.message : String(e)); setMsg({ tone: 'bad', text: `${f.title} — ${f.fix}` }); } finally { setBusy(null); }
  };
  const scan = () => act('scan', async () => {
    const r = await tracker.scan();
    setMsg({ tone: 'ok', text: r.sources.length ? `메일 ${r.read.gmail}통 · 일정 ${r.read.calendar}개${r.read.notices ? ` · 공지 ${r.read.notices}개` : ''}${r.read.notion ? ` · 노션 ${r.read.notion}쪽` : ''}을 읽고 새로 ${r.found}건 찾았어요.` : '연결된 메일·캘린더·노션이 없어요. 연결 화면에서 연결하거나 직접 추가하세요.' });
  });

  const items = useMemo(() => (state?.items ?? []).filter((i) => i.kind === kind), [state, kind]);
  const sugs = useMemo(() => (state?.suggestions ?? []).filter((s) => s.kind === kind), [state, kind]);
  const upcoming = useMemo(() => upcomingDates(state?.items ?? [], today(), 21), [state]);
  const stages = stagesOf(kind).filter((s) => !CLOSED_STAGES.has(s));
  const closed = items.filter((i) => CLOSED_STAGES.has(i.stage));

  if (!state) return <div className="mx-auto max-w-5xl"><p className="surface p-6 text-sm text-text-2">불러오는 중…</p>{msg && <p role="alert" className="mt-3 text-sm text-danger">{msg.text}</p>}</div>;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold">커리어·활동</h2>
          <p className="text-sm text-text-2">인턴 지원과 공모전·대외활동을 단계별로 모읍니다. 메일·캘린더에서 찾은 건 확인한 것만 들어갑니다.{IS_DEMO_BUILD ? ' 데모에서는 이 브라우저에만 저장됩니다.' : state.persistent ? '' : ' (SESSION_ENCRYPTION_KEY가 없어 서버를 끄면 사라집니다)'}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void scan()} disabled={busy !== null} className="hairline inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-sm text-text-2 hover:text-text disabled:opacity-60"><Search className="h-4 w-4" aria-hidden />{busy === 'scan' ? '찾는 중…' : '메일·캘린더에서 찾기'}</button>
          <button type="button" onClick={() => setAdding((v) => !v)} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-accent-strong px-3 text-sm font-semibold text-on-accent hover:brightness-110"><Plus className="h-4 w-4" aria-hidden />직접 추가</button>
        </div>
      </div>
      {msg && <p role={msg.tone === 'bad' ? 'alert' : 'status'} className={`rounded-lg px-4 py-2.5 text-sm ${msg.tone === 'bad' ? 'bg-danger/10 text-danger' : 'bg-ok/10 text-text'}`}>{msg.text}</p>}

      {upcoming.length > 0 && (
        <section aria-labelledby="upcoming-heading" className="surface p-4">
          <h3 id="upcoming-heading" className="flex items-center gap-2 text-[15px] font-semibold"><CalendarClock className="h-4 w-4 text-accent" aria-hidden />다가오는 일정 · 3주</h3>
          <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
            {upcoming.slice(0, 8).map((u) => (
              <li key={`${u.item.id}${u.date.label}${u.date.at}`} className="flex items-center gap-2 text-sm">
                <span className={`tnum inline-flex min-w-12 justify-center rounded px-1.5 py-0.5 text-xs font-semibold ${u.days <= 2 ? 'bg-danger/15 text-danger' : u.days <= 7 ? 'bg-caution/20 text-warn' : 'bg-surface-2 text-text-2'}`}>{dday(u.days)}</span>
                <span className="min-w-0 truncate"><b className="font-semibold">{u.item.title}</b> · {u.date.label}</span>
                <span className="ml-auto shrink-0 text-xs text-text-3">{fmt(u.date.at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div role="tablist" aria-label="종류" className="hairline flex w-fit rounded-lg p-0.5 text-sm">
        {(['job', 'activity', 'collab'] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => { setKind(k); setAdding(false); }} className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${kind === k ? 'bg-surface-2 text-text' : 'text-text-2 hover:text-text'}`}>
            {k === 'job' ? <Briefcase className="h-4 w-4" aria-hidden /> : k === 'collab' ? <Handshake className="h-4 w-4" aria-hidden /> : <Trophy className="h-4 w-4" aria-hidden />}{KIND_LABEL[k]} <span className="tnum text-text-3">{state.items.filter((i) => i.kind === k && !CLOSED_STAGES.has(i.stage)).length}</span>
          </button>
        ))}
      </div>

      {adding && <AddForm kind={kind} onCancel={() => setAdding(false)} onSave={(input) => act('add', () => tracker.create(input), `「${input.title}」을(를) 추가했어요.`).then(() => setAdding(false))} />}

      {sugs.length > 0 && (
        <section aria-labelledby="sug-heading" className="surface p-4">
          <h3 id="sug-heading" className="flex items-center gap-2 text-[15px] font-semibold"><Mail className="h-4 w-4 text-accent" aria-hidden />메일·캘린더에서 찾았어요 · 확인 필요 {sugs.length}</h3>
          <ul className="mt-2 divide-y divide-line/70">
            {sugs.map((s) => <SuggestionRow key={s.id} s={s} disabled={busy !== null} onAccept={() => act(`acc${s.id}`, () => tracker.accept(s.id), s.updates ? `「${s.title}」을(를) ${s.stage}(으)로 옮겼어요.` : `「${s.title}」을(를) 추가했어요.`)} onDismiss={() => act(`dis${s.id}`, () => tracker.dismiss(s.id))} />)}
          </ul>
        </section>
      )}

      <section aria-label={`${KIND_LABEL[kind]} 단계별`} className="-mx-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
        <div className="grid min-w-[960px] gap-3" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}>
          {stages.map((st) => {
            const col = items.filter((i) => i.stage === st);
            return (
              <div key={st} className="rounded-xl bg-surface-2/60 p-2.5">
                <h4 className="mb-2 flex items-center justify-between px-1 text-xs font-semibold text-text-2">{st}<span className="tnum text-text-3">{col.length}</span></h4>
                <ul className="flex flex-col gap-2">{col.map((i) => <Card key={i.id} item={i} onMove={(stage) => act(`mv${i.id}`, () => tracker.patch(i.id, { stage }))} onDelete={() => act(`del${i.id}`, () => tracker.remove(i.id))} />)}</ul>
              </div>
            );
          })}
        </div>
      </section>

      {closed.length > 0 && (
        <details className="surface p-4 text-sm">
          <summary className="cursor-pointer font-semibold">끝난 것 {closed.length}</summary>
          <ul className="mt-2 flex flex-col gap-2">{closed.map((i) => <Card key={i.id} item={i} onMove={(stage) => act(`mv${i.id}`, () => tracker.patch(i.id, { stage }))} onDelete={() => act(`del${i.id}`, () => tracker.remove(i.id))} />)}</ul>
        </details>
      )}
      {items.length === 0 && sugs.length === 0 && <p className="text-center text-sm text-text-3">아직 없어요. 「메일·캘린더에서 찾기」로 지원 메일을 찾거나 「직접 추가」로 넣어 보세요.</p>}
      <StudyCard />
      <ContentPanel />
    </div>
  );
}

function Card({ item, onMove, onDelete }: { item: TrackerItem; onMove: (stage: string) => void; onDelete: () => void }) {
  const next = upcomingDates([{ ...item, stage: CLOSED_STAGES.has(item.stage) ? '관심' : item.stage }], today(), 365)[0];
  return (
    <li className="rounded-lg bg-surface p-2.5 text-sm shadow-[0_0_0_1px_var(--color-line)]">
      <div className="flex items-start justify-between gap-1">
        <p className="min-w-0 font-semibold leading-snug">{item.title}</p>
        <button type="button" onClick={onDelete} aria-label={`${item.title} 삭제`} className="-m-1 rounded p-1 text-text-3 hover:text-danger"><Trash2 className="h-3.5 w-3.5" aria-hidden /></button>
      </div>
      {(item.role || item.category) && <p className="text-xs text-text-3">{item.role ?? item.category}</p>}
      {next && <p className="mt-1 text-xs"><span className={`tnum font-semibold ${next.days <= 2 ? 'text-danger' : next.days <= 7 ? 'text-warn' : 'text-text-2'}`}>{dday(next.days)}</span> <span className="text-text-2">{next.date.label} · {fmt(next.date.at)}</span></p>}
      <div className="mt-2 flex items-center gap-1.5">
        <label className="sr-only" htmlFor={`st-${item.id}`}>{item.title} 단계</label>
        <select id={`st-${item.id}`} value={item.stage} onChange={(e) => onMove(e.target.value)} className="hairline min-w-0 flex-1 rounded-md bg-bg px-1.5 py-1 text-xs text-text">
          {stagesOf(item.kind).map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        {item.url && <a href={item.url} target="_blank" rel="noreferrer" aria-label={`${item.title} 링크`} className="rounded p-1 text-text-3 hover:text-text"><ExternalLink className="h-3.5 w-3.5" aria-hidden /></a>}
      </div>
      {item.origin !== 'manual' && <p className="mt-1 text-[11px] text-text-3">{item.origin === 'gmail' ? '메일에서 확인함' : item.origin === 'calendar' ? '캘린더에서 확인함' : '공지에서 확인함'}</p>}
    </li>
  );
}

function SuggestionRow({ s, disabled, onAccept, onDismiss }: { s: TrackerSuggestion; disabled: boolean; onAccept: () => void; onDismiss: () => void }) {
  return (
    <li className="flex flex-wrap items-start gap-3 py-2.5 text-sm">
      <div className="min-w-0 flex-1">
        <p><b className="font-semibold">{s.title}</b> <span className="ml-1 rounded bg-accent-2 px-1.5 py-0.5 text-xs">{s.updates ? `→ ${s.stage}` : s.stage}</span>{s.category && <span className="ml-1 text-xs text-text-3">{s.category}</span>}</p>
        <p className="truncate text-xs text-text-3" title={s.evidence.subject}>{s.why} · 「{s.evidence.subject}」</p>
        {s.dates.length > 0 && <p className="text-xs text-text-2">{s.dates.map((d) => `${d.label} ${fmt(d.at)}`).join(' · ')}</p>}
      </div>
      <div className="flex shrink-0 gap-1.5">
        <button type="button" disabled={disabled} onClick={onAccept} className="inline-flex min-h-9 items-center gap-1 rounded-md bg-accent-strong px-2.5 text-xs font-semibold text-on-accent disabled:opacity-60"><Check className="h-3.5 w-3.5" aria-hidden />{s.updates ? '반영' : '추가'}</button>
        <button type="button" disabled={disabled} onClick={onDismiss} aria-label={`${s.title} 무시`} className="hairline inline-flex min-h-9 items-center gap-1 rounded-md px-2.5 text-xs text-text-2 disabled:opacity-60"><X className="h-3.5 w-3.5" aria-hidden />무시</button>
      </div>
    </li>
  );
}

function AddForm({ kind, onSave, onCancel }: { kind: TrackerKind; onSave: (input: Parameters<ReturnType<typeof getClient>['tracker']['create']>[0]) => void; onCancel: () => void }) {
  const [title, setTitle] = useState('');
  const [role, setRole] = useState('');
  const [category, setCategory] = useState<(typeof ACTIVITY_CATEGORIES)[number]>('공모전');
  const [stage, setStage] = useState(stagesOf(kind)[1] ?? '관심');
  const [dateLabel, setDateLabel] = useState(kind === 'job' ? '지원 마감' : kind === 'collab' ? '업로드' : '모집 마감');
  const [date, setDate] = useState('');
  const [url, setUrl] = useState('');
  const field = 'hairline mt-1 w-full rounded-md bg-bg px-2.5 py-2 text-sm text-text';
  return (
    <form className="surface grid gap-3 p-4 sm:grid-cols-3" aria-label="직접 추가" onSubmit={(e) => {
      e.preventDefault();
      if (!title.trim()) return;
      onSave({ kind, title: title.trim(), stage, dates: date ? [{ label: dateLabel.trim() || '마감', at: `${date}T23:59:00+09:00` }] : [], ...((kind === 'job' || kind === 'collab') && role.trim() ? { role: role.trim() } : {}), ...(kind === 'activity' ? { category } : {}), ...(url.trim() ? { url: url.trim() } : {}) });
    }}>
      <label className="text-sm text-text-2 sm:col-span-1">{kind === 'job' ? '회사' : kind === 'collab' ? '브랜드·업체' : '공모전·활동 이름'}<input required value={title} onChange={(e) => setTitle(e.target.value)} className={field} placeholder={kind === 'job' ? '예: QueryPie' : kind === 'collab' ? '예: 리노이즈' : '예: 공공데이터 활용 공모전'} /></label>
      {kind === 'job' || kind === 'collab'
        ? <label className="text-sm text-text-2">{kind === 'job' ? '직무' : '내용'}<input value={role} onChange={(e) => setRole(e.target.value)} className={field} placeholder={kind === 'job' ? '예: AX Engineer 인턴' : '예: 릴스 1편 · 블프 프로모션'} /></label>
        : <label className="text-sm text-text-2">분류<select value={category} onChange={(e) => setCategory(e.target.value as typeof category)} className={field}>{ACTIVITY_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>}
      <label className="text-sm text-text-2">단계<select value={stage} onChange={(e) => setStage(e.target.value)} className={field}>{stagesOf(kind).map((s) => <option key={s}>{s}</option>)}</select></label>
      <label className="text-sm text-text-2">날짜 이름<input value={dateLabel} onChange={(e) => setDateLabel(e.target.value)} className={field} /></label>
      <label className="text-sm text-text-2">날짜<input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} /></label>
      <label className="text-sm text-text-2">링크 (선택)<input type="url" value={url} onChange={(e) => setUrl(e.target.value)} className={field} placeholder="https://" /></label>
      <div className="flex gap-2 sm:col-span-3">
        <button type="submit" className="min-h-10 rounded-lg bg-accent-strong px-4 text-sm font-semibold text-on-accent">추가</button>
        <button type="button" onClick={onCancel} className="hairline min-h-10 rounded-lg px-4 text-sm text-text-2">취소</button>
      </div>
    </form>
  );
}
