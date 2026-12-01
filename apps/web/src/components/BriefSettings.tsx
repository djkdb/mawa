import { useEffect, useState } from 'react';
import { BellRing, Loader2, Send } from 'lucide-react';
import { IS_DEMO_BUILD, getClient } from '../lib/client.js';
import { friendlyError } from '../lib/friendly-error.js';
import type { JarvisStatus } from '../lib/types.js';

/** 자비스 브리핑: when and where briefs go, a preview/send-now button, and the last brief. */
export function BriefSettings() {
  const j = getClient().jarvis;
  const [st, setSt] = useState<JarvisStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ text: string; note: string; bad?: boolean } | null>(null);
  useEffect(() => { void j.status().then(setSt).catch(() => {}); }, [j]);
  const run = async (kind: 'morning' | 'evening' | 'weekly', send: boolean) => {
    setBusy(true); setOut(null);
    try {
      const r = await j.brief(kind, send);
      const d = r.sent.discord;
      setOut({ text: r.text, note: d === 'sent' ? 'Discord로 보냈어요.' : d === 'demo' ? '데모: 미리보기만 (보내지 않음)' : d === 'not_configured' ? (send ? 'DISCORD_WEBHOOK_URL이 없어 미리보기만 했어요.' : '미리보기') : d, bad: d !== 'sent' && d !== 'demo' && d !== 'not_configured' });
      void j.status().then(setSt).catch(() => {});
    } catch (e) {
      const f = friendlyError(e instanceof Error ? e.message : String(e));
      setOut({ text: '', note: `${f.title} — ${f.fix}`, bad: true });
    } finally { setBusy(false); }
  };
  const btn = 'hairline inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 text-[13px] text-text-2 hover:text-text disabled:opacity-60';
  return (
    <section aria-labelledby="brief-heading" className="surface mt-4 p-5">
      <h2 id="brief-heading" className="flex items-center gap-2 text-[15px] font-semibold"><BellRing className="h-4 w-4 text-accent" aria-hidden />자비스 브리핑</h2>
      <p className="mt-1 text-[13px] text-text-2">
        {IS_DEMO_BUILD ? '실제 설치에서는 정해진 시각에 브리핑이 Discord로 옵니다. 데모에서는 미리보기만 됩니다.' : st
          ? <>{st.briefTimes.length ? `매일 ${st.briefTimes.join(' · ')} (일요일 마지막은 주간 회고)` : '예약 꺼짐 (JARVIS_BRIEF_TIMES=off)'} · 받는 곳: {st.discord ? 'Discord 웹훅' : <b className="text-warn">미설정 — 예약 브리핑 꺼짐 (.env에 DISCORD_WEBHOOK_URL)</b>} · 서버(npm run start:real)가 켜져 있을 때 보냅니다.</>
          : '불러오는 중…'}
      </p>
      <p className="mt-1 text-[12px] text-text-3">브리핑은 이 컴퓨터 밖(Discord)으로 나가므로 메일 주소·전화번호·학번 등은 가린 뒤 보냅니다.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void run('morning', false)} className={btn}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}아침 브리핑 미리보기</button>
        <button type="button" disabled={busy} onClick={() => void run('evening', false)} className={btn}>하루 정리 미리보기</button>
        {!IS_DEMO_BUILD && <button type="button" disabled={busy || !st?.discord} onClick={() => void run('morning', true)} className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-accent-strong px-3 text-[13px] font-semibold text-on-accent disabled:opacity-50"><Send className="h-3.5 w-3.5" aria-hidden />지금 Discord로 보내기</button>}
      </div>
      {busy && <p role="status" className="mt-2 text-[13px] text-text-3">메일·일정을 읽고 리포트를 만드는 중… (실제 모드 1~2분)</p>}
      {out && <div role="status" className="mt-3"><p className={`text-[13px] ${out.bad ? 'text-danger' : 'text-ok'}`}>{out.note}</p>{out.text && <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-md bg-surface-2 p-3 text-[12.5px] leading-relaxed text-text">{out.text}</pre>}</div>}
      {!out && st?.lastBrief && <p className="mt-3 text-[12px] text-text-3">마지막 브리핑: {new Date(st.lastBrief.at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} · {st.lastBrief.discord === 'sent' ? 'Discord 전송됨' : st.lastBrief.discord}</p>}
    </section>
  );
}
