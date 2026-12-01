import { useState } from 'react';
import { Link2, NotebookText, Unlink } from 'lucide-react';
import { IS_DEMO_BUILD, getClient, type Status } from '../lib/client.js';
import { friendlyError } from '../lib/friendly-error.js';
import { summaryKo } from '../lib/copy.js';
import type { SourceTest } from '../lib/types.js';

/**
 * Notion: notes searched and read through Notion's own MCP server. Notion's sign-in has no read-only
 * scope, so read-only is the adapter's rule: it calls only notion-search and notion-fetch.
 */
export function NotionConnect({ status, onDisconnect }: { status: Status | null; onDisconnect: () => void }) {
  const m = status?.integrations.notion;
  const [test, setTest] = useState<SourceTest | 'running' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const connected = m?.status === 'connected';
  const runTest = async () => {
    const c = getClient();
    if (!c.testSource) return;
    setTest('running'); setErr(null);
    try { setTest(await c.testSource('notion')); } catch (e) { setErr(friendlyError(e instanceof Error ? e.message : String(e)).title); setTest(null); }
  };
  return (
    <section aria-labelledby="notion-heading" className="surface mt-4 p-5">
      <h2 id="notion-heading" className="flex items-center gap-2 text-[15px] font-semibold"><NotebookText className="h-4 w-4" aria-hidden />Notion (노트)</h2>
      <p className="mt-1 text-[13px] text-text-3">지원 기록·공모전 준비·공부 노트를 찾아 읽습니다. 「메일·캘린더에서 찾기」 가 노트에 적힌 마감·면접 날짜도 제안하고, 리포트를 만들 때 AI 가 노트를 찾아볼 수 있어요. Notion 로그인에는 읽기 전용 권한이 따로 없어서, <b className="font-medium text-text-2">mawa 가 검색·읽기 두 도구만 부르고 나머지는 막습니다</b>(쓰기·삭제 도구는 호출하지 않음). Notion 에서 허용할 페이지를 고를 수 있어요.</p>
      {IS_DEMO_BUILD || !m ? (
        <p className="mt-3 rounded-lg bg-surface-2 px-3 py-2.5 text-[13px] text-text-2">{IS_DEMO_BUILD ? '데모에서는 연결할 수 없어요. 샘플 노트 3개로 보여 줍니다.' : '이 API 서버는 Notion 연결을 모릅니다 — 최신 코드를 받고 서버를 다시 켜세요.'}</p>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {connected ? (
            <>
              <span className="text-sm text-ok">연결됨{m.account ? ` · ${m.account}` : ''}</span>
              <button type="button" onClick={() => void runTest()} disabled={test === 'running'} className="hairline min-h-9 rounded-md px-3 text-[13px] text-text-2 hover:text-text disabled:opacity-60">{test === 'running' ? '읽는 중…' : '테스트'}</button>
              <button type="button" onClick={onDisconnect} className="inline-flex min-h-9 items-center gap-1 rounded-md px-3 text-[13px] text-text-3 hover:text-danger"><Unlink className="h-3.5 w-3.5" aria-hidden />해제</button>
            </>
          ) : (
            <a href={m.connectUrl} className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-accent-strong px-3 text-[13px] font-semibold text-on-accent hover:brightness-110"><Link2 className="h-3.5 w-3.5" aria-hidden />Notion 로그인하고 연결</a>
          )}
        </div>
      )}
      {err && <p role="alert" className="mt-2 text-[13px] text-danger">{err}</p>}
      {test && test !== 'running' && (
        <ul className="mt-2 space-y-1 text-[13px]">
          {test.reason && <li className="text-danger">{test.reason}</li>}
          {test.calls.map((c) => <li key={c.tool} className={c.ok ? 'text-text-2' : 'text-danger'}>{c.ok ? '✓' : '✗'} {c.tool} — {c.ok ? summaryKo(c.summary ?? '') : c.error}</li>)}
        </ul>
      )}
    </section>
  );
}
