import { useEffect, useRef, useState } from 'react';
import { ActivityTimeline } from './components/ActivityTimeline.js';
import { DataUsePanel } from './components/DataUsePanel.js';
import { ReportView } from './components/ReportView.js';
import { PolicyCompare } from './components/PolicyCompare.js';
import { RealRunBanner } from './components/RealRunBanner.js';
import { ErrorNotice } from './components/ErrorNotice.js';
import { AuditPage } from './pages/AuditPage.js';
import { EvalPanel } from './components/EvalPanel.js';
import { Shell } from './components/Shell.js';
import { IS_DEMO_BUILD, getClient, type Status } from './lib/client.js';
import { getRecordedRun, recordedIdOf, recordedPersona } from './lib/demo-client.js';
import { PERSONAS, persona, setPersona, type PersonaId } from './lib/persona.js';
import { AdminHome } from './pages/AdminHome.js';
import { setApiToken } from './lib/http-client.js';
import { useAgentRun } from './lib/useAgentRun.js';
import { hrefFor, useHashRoute } from './lib/useHashRoute.js';
import { ConnectionsPage } from './pages/ConnectionsPage.js';
import { HomePage } from './pages/HomePage.js';
import { RunsPage } from './pages/RunsPage.js';
import { SettingsPage } from './pages/SettingsPage.js';
import { TodayPage } from './pages/TodayPage.js';
import { TrackerPage } from './pages/TrackerPage.js';

export default function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const { route, param, navigate } = useHashRoute();
  const { state, run, showRecorded, openRun, busy } = useAgentRun();
  const refresh = () => getClient().getStatus().then(setStatus).catch((e: Error) => setStatusError(e.message));
  const requested = useRef<string | null>(null);
  const [pid, setPid] = useState<PersonaId>(persona().id);
  const switchPersona = (id: PersonaId) => {
    if (id === pid) return;
    setPersona(id);
    setPid(id);
    navigate('home');
    if (IS_DEMO_BUILD) showRecorded(PERSONAS[id].defaultRun);
  };
  // Opening a recording of the other user's data (a shared link) switches to that user.
  useEffect(() => {
    const id = IS_DEMO_BUILD && state.runId ? recordedIdOf(state.runId) : null;
    const owner = id ? recordedPersona(id) : null;
    if (owner && owner !== persona().data) { setPersona(owner); setPid(owner); }
  }, [state.runId]);

  useEffect(() => {
    void refresh();
    // A deep link to a specific run wins over the default recorded run.
    if (IS_DEMO_BUILD && !(route === 'report' && param)) showRecorded();
    if (IS_DEMO_BUILD) return;
    const q = new URLSearchParams(window.location.search);
    const NAMES: Record<string, string> = { github: 'GitHub', google: 'Google', lms: 'eCampus', metricool: 'Metricool', notion: 'Notion' };
    const connected = q.get('connected');
    if (connected) setNotice(`${NAMES[connected] ?? connected} 연결됨. 홈에서 질문을 실행하세요.`);
    if (q.get('auth_error')) setNotice(`${NAMES[q.get('auth_error') ?? ''] ?? 'GitHub'} 연결에 실패했습니다. 자세한 원인은 API 서버 로그에 남습니다.`);
    if (q.has('connected') || q.has('auth_error')) window.history.replaceState({}, '', `/${window.location.hash}`);
  }, [showRecorded]);

  // #/report/<runId>: load that run once per requested id (ids may normalise, e.g. a reloaded replay → its recording).
  useEffect(() => {
    if (route !== 'report' || !param || param === state.runId || requested.current === param) return;
    requested.current = param;
    void openRun(param);
  }, [route, param, state.runId, openRun]);

  // Screen-reader announcements for run progress.
  const prevPhase = useRef(state.phase);
  useEffect(() => {
    const p = prevPhase.current;
    if (state.phase === 'starting' && p !== 'starting') setAnnounce('에이전트 실행을 시작했습니다.');
    if (state.phase === 'completed' && p !== 'completed' && p !== 'idle') {
      const calls = state.events.filter((e) => e.type === 'tool_call_completed').length;
      setAnnounce(`리포트가 완성되었습니다. 도구 ${calls}회 호출.`);
    }
    if (state.phase === 'error' && p !== 'error') setAnnounce(`실행에 실패했습니다. ${state.error ?? ''}`);
    prevPhase.current = state.phase;
  }, [state.phase, state.events, state.error]);

  const startRun: typeof run = (p, m) => { setNotice(null); if (route !== 'home') navigate('home'); return run(p, m); };
  const reportHref = hrefFor('report', state.runId);
  const recorded = IS_DEMO_BUILD;
  // Policy demo: the recording this run is compared against (same question, no policy).
  const recId = IS_DEMO_BUILD && state.runId ? recordedIdOf(state.runId) : null;
  const rec = recId ? getRecordedRun(recId) : null;
  // The weekly question is recorded under three policies; on any of them, show the comparison and a switcher.
  const POLICY_SET = PERSONAS[pid].policySet;
  const comparison = rec && POLICY_SET.some((p) => p.id === rec.id)
    ? { current: rec.id, columns: POLICY_SET.flatMap((p) => { const r = getRecordedRun(p.id); return r ? [{ ...p, events: r.events }] : []; }) }
    : null;

  return (
    <Shell route={route} reportHref={reportHref} navigate={(r) => navigate(r)} status={status} persona={pid} onPersona={switchPersona}>
      <div className="sr-only" aria-live="polite" role="status">{announce}</div>
      {statusError?.startsWith('401') && !IS_DEMO_BUILD && (
        <form className="surface mx-auto mb-4 flex max-w-5xl flex-wrap items-center gap-2 px-4 py-3 text-sm" onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get('token'); setApiToken(typeof v === 'string' && v ? v : null); setStatusError(null); void refresh(); }}>
          <label htmlFor="api-token" className="text-text-2">이 API 서버는 접근 토큰(API_ACCESS_TOKEN)을 요구합니다.</label>
          <input id="api-token" name="token" type="password" autoComplete="off" className="hairline min-h-9 flex-1 rounded-md bg-bg px-3 text-text" />
          <button type="submit" className="min-h-9 rounded-md bg-accent-strong px-3 font-medium text-on-accent">저장</button>
        </form>
      )}
      {statusError && !statusError.startsWith('401') && !IS_DEMO_BUILD && (
        <div className="mx-auto mb-4 max-w-5xl"><ErrorNotice message={`API server unreachable: ${statusError}`} /></div>
      )}
      {notice && <p role="status" className="surface mx-auto mb-4 max-w-5xl px-4 py-3 text-sm">{notice} <button type="button" className="ml-2 text-text-2 underline" onClick={() => setNotice(null)}>닫기</button></p>}

      {(route === 'home' || route === 'report') && <RealRunBanner events={state.events} />}
      {route === 'home' && (pid === 'admin' ? <AdminHome key={pid} /> : <HomePage key={pid} status={status} state={state} busy={busy} onRun={startRun} reportHref={reportHref} />)}
      {route === 'report' && (
        <div className="mx-auto flex max-w-5xl flex-col gap-5">
          {state.report ? (
            <>
              {comparison && comparison.columns.length > 1 && <PolicyCompare key={comparison.current} columns={comparison.columns} current={comparison.current} defaultOpen={!comparison.current.endsWith('weekly-progress') && comparison.current !== 'worker-weekly'} />}
              <ReportView key={state.runId ?? 'none'} report={state.report} warnings={state.warnings} recorded={recorded} prompt={state.prompt} onAnnounce={setAnnounce} events={state.events} note={state.note ?? null} runId={state.runId} />
              {IS_DEMO_BUILD && <EvalPanel recordedId={recId} />}
              <DataUsePanel events={state.events} runId={state.runId} />
              <ActivityTimeline events={state.events} phase={state.phase} recorded={recorded} runId={state.runId} />
            </>
          ) : state.phase === 'error' ? (
            <div className="surface p-6"><ErrorNotice message={state.error ?? ''} /><a href={hrefFor('runs')} className="mt-3 inline-block text-sm text-accent hover:underline">실행 기록 보기</a></div>
          ) : busy ? (
            <div className="surface p-8 text-center text-sm text-text-2">리포트를 만드는 중입니다. <a href={hrefFor('home')} className="text-accent hover:underline">홈에서 진행 상황 보기</a></div>
          ) : (
            <div className="surface p-8 text-center text-sm text-text-2">아직 리포트가 없습니다. <a href={hrefFor('home')} className="text-accent hover:underline">홈에서 질문을 골라 실행</a>하세요.</div>
          )}
        </div>
      )}
      {route === 'tracker' && <TrackerPage />}
      {route === 'today' && <TodayPage status={status} />}
      {route === 'runs' && <RunsPage key={pid} currentRunId={state.runId} refreshKey={state.events.length + (state.runId?.length ?? 0) + (state.phase === 'completed' ? 1 : 0)} />}
      {route === 'audit' && <AuditPage key={pid} />}
      {route === 'connections' && <ConnectionsPage status={status} events={state.events} onDisconnect={(p) => getClient().disconnect(p).then(refresh)} onConnected={() => { setNotice('eCampus 연결됨'); void refresh(); }} />}
      {route === 'settings' && <SettingsPage status={status} />}
    </Shell>
  );
}
