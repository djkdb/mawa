import { useState } from 'react';
import { BarChart3, Link2, Unlink } from 'lucide-react';
import { IS_DEMO_BUILD, getClient, type Status } from '../lib/client.js';
import { friendlyError } from '../lib/friendly-error.js';
import { summaryKo } from '../lib/copy.js';
import type { SourceTest } from '../lib/types.js';

/**
 * Metricool: Instagram numbers and best posting hours, read through Metricool's own MCP server.
 * Sign-in registers this install with Metricool and asks only for mcp:read (scheduling posts needs
 * mcp:write, which is never requested; a grant that includes it is refused).
 */
export function MetricoolConnect({ status, onDisconnect }: { status: Status | null; onDisconnect: () => void }) {
  const m = status?.integrations.metricool;
  const [test, setTest] = useState<SourceTest | 'running' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const connected = m?.status === 'connected';
  const runTest = async () => {
    const c = getClient();
    if (!c.testSource) return;
    setTest('running'); setErr(null);
    try { setTest(await c.testSource('metricool')); } catch (e) { setErr(friendlyError(e instanceof Error ? e.message : String(e)).title); setTest(null); }
  };
  return (
    <section aria-labelledby="metricool-heading" className="surface mt-4 p-5">
      <h2 id="metricool-heading" className="flex items-center gap-2 text-[15px] font-semibold"><BarChart3 className="h-4 w-4" style={{ color: 'var(--color-metricool)' }} aria-hidden />Metricool (인스타 성과)</h2>
      <p className="mt-1 text-[13px] text-text-3">릴스·게시물의 도달·저장·공유와 「올리기 좋은 시각」을 Metricool 에서 바로 읽어 브리핑과 커리어·활동 화면에 씁니다. 무료 요금제로 됩니다(분석 30일). <b className="font-medium text-text-2">읽기 권한(mcp:read)만</b> 요청하므로 예약 글을 만들 수 없습니다.</p>
      {IS_DEMO_BUILD || !m ? (
        <p className="mt-3 rounded-lg bg-surface-2 px-3 py-2.5 text-[13px] text-text-2">{IS_DEMO_BUILD ? '데모에서는 연결할 수 없어요. 샘플 성과로 보여 줍니다.' : '이 API 서버는 Metricool 연결을 모릅니다 — 최신 코드를 받고 서버를 다시 켜세요.'}</p>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {connected ? (
            <>
              <span className="text-sm text-ok">연결됨{m.account ? ` · ${m.account}` : ''}</span>
              <button type="button" onClick={() => void runTest()} disabled={test === 'running'} className="hairline min-h-9 rounded-md px-3 text-[13px] text-text-2 hover:text-text disabled:opacity-60">{test === 'running' ? '읽는 중…' : '테스트'}</button>
              <button type="button" onClick={onDisconnect} className="inline-flex min-h-9 items-center gap-1 rounded-md px-3 text-[13px] text-text-3 hover:text-danger"><Unlink className="h-3.5 w-3.5" aria-hidden />해제</button>
            </>
          ) : (
            <a href={m.connectUrl} className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-accent-strong px-3 text-[13px] font-semibold text-on-accent hover:brightness-110"><Link2 className="h-3.5 w-3.5" aria-hidden />Metricool 로그인하고 연결</a>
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
