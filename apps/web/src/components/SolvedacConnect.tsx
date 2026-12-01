import { useEffect, useState } from 'react';
import { Flame } from 'lucide-react';
import { IS_DEMO_BUILD, getClient } from '../lib/client.js';
import { friendlyError } from '../lib/friendly-error.js';
import { summaryKo } from '../lib/copy.js';
import type { SourceTest } from '../lib/types.js';

/**
 * 백준 (solved.ac): only the public handle is needed — no login. The assistant reads the profile and
 * daily solves; the evening brief warns before a streak breaks (solved.ac's day ends at 06:00).
 * solved.ac sits behind Cloudflare, which turns away cloud servers; run from your own PC.
 */
export function SolvedacConnect() {
  const j = getClient().jarvis;
  const [handle, setHandle] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [creds, setCreds] = useState<boolean | null>(null);
  const [note, setNote] = useState<{ bad?: boolean; text: string } | null>(null);
  const [test, setTest] = useState<SourceTest | 'running' | null>(null);
  useEffect(() => { void j.solvedac().then((x) => { setSaved(x.handle); setHandle(x.handle ?? ''); setCreds(x.credentials ?? null); }).catch(() => {}); }, [j]);
  const save = async (h: string) => {
    setNote(null);
    try { await j.saveSolvedac(h); setSaved(h || null); setNote({ text: h ? '저장했어요. 「테스트」로 읽히는지 확인하세요.' : '지웠어요.' }); } catch (e) { setNote({ bad: true, text: e instanceof Error && /백준|데모/.test(e.message) ? e.message : friendlyError(e instanceof Error ? e.message : String(e)).title }); }
  };
  const runTest = async () => {
    const c = getClient();
    if (!c.testSource) return;
    setTest('running');
    try { setTest(await c.testSource('solvedac')); } catch (e) { setNote({ bad: true, text: friendlyError(e instanceof Error ? e.message : String(e)).title }); setTest(null); }
  };
  return (
    <section aria-labelledby="solvedac-heading" className="surface mt-4 p-5">
      <h2 id="solvedac-heading" className="flex items-center gap-2 text-[15px] font-semibold"><Flame className="h-4 w-4" style={{ color: 'var(--color-solvedac)' }} aria-hidden />백준 (solved.ac)</h2>
      <p className="mt-1 text-[13px] text-text-3">백준 아이디(공개 프로필)로 티어·푼 문제·스트릭을 읽고, 밤 브리핑에서 「오늘 아직 0문제」면 스트릭이 끊기기 전에 알려 줘요. 백준 로그인은 필요 없어요.</p>
      {creds === false && !IS_DEMO_BUILD && <p className="mt-2 rounded-lg bg-caution/15 px-3 py-2 text-[13px] text-text-2">solved.ac API(v4)는 앱 등록이 필요해요(무료, 2분): <a href="https://backstage.solved.ac/ko/developer/apps" target="_blank" rel="noreferrer" className="text-accent hover:underline">backstage.solved.ac → 애플리케이션 → 새 앱</a> → 받은 값을 <code>.env</code> 의 <code>SOLVEDAC_CLIENT_ID</code>·<code>SOLVEDAC_CLIENT_SECRET</code> 에 넣고 서버를 다시 켜세요.</p>}
      {IS_DEMO_BUILD ? (
        <p className="mt-3 rounded-lg bg-surface-2 px-3 py-2.5 text-[13px] text-text-2">데모는 샘플 학생(Gold IV, 스트릭 12일)으로 보여 줍니다.</p>
      ) : (
        <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void save(handle.trim()); }}>
          <input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="백준 아이디" aria-label="백준 아이디" autoComplete="off" spellCheck={false} className="hairline min-h-9 w-44 rounded-lg bg-bg px-3 text-sm text-text" />
          <button type="submit" className="min-h-9 rounded-md bg-accent-strong px-3 text-[13px] font-semibold text-on-accent">저장</button>
          {saved && <button type="button" onClick={() => void runTest()} disabled={test === 'running'} className="hairline min-h-9 rounded-md px-3 text-[13px] text-text-2 hover:text-text disabled:opacity-60">{test === 'running' ? '읽는 중…' : '테스트'}</button>}
          {saved && <button type="button" onClick={() => { setHandle(''); void save(''); }} className="min-h-9 px-2 text-[13px] text-text-3 hover:text-danger">지우기</button>}
        </form>
      )}
      {note && <p role={note.bad ? 'alert' : 'status'} className={`mt-2 text-[13px] ${note.bad ? 'text-danger' : 'text-text-2'}`}>{note.text}</p>}
      {test && test !== 'running' && (
        <ul className="mt-2 space-y-1 text-[13px]">
          {test.reason && <li className="text-danger">{test.reason}</li>}
          {test.calls.map((c) => <li key={c.tool} className={c.ok ? 'text-text-2' : 'text-danger'}>{c.ok ? '✓' : '✗'} {c.tool} — {c.ok ? summaryKo(c.summary ?? '') : /Cloudflare/.test(c.error ?? '') ? 'solved.ac 가 접속을 막았어요 (Cloudflare 확인) — 내 PC에서 실행하면 보통 됩니다' : c.error}</li>)}
        </ul>
      )}
    </section>
  );
}
