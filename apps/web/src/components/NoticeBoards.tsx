import { useEffect, useState } from 'react';
import { Megaphone, Plus, Trash2 } from 'lucide-react';
import { IS_DEMO_BUILD, getClient } from '../lib/client.js';
import { friendlyError } from '../lib/friendly-error.js';
import { summaryKo } from '../lib/copy.js';
import type { NoticeBoards as Boards, SourceTest } from '../lib/types.js';

/**
 * 학교 공지: the boards the assistant reads (public list pages or RSS), the words that make a notice
 * worth a brief line, and a test that reads them now. Korean university sites often refuse requests
 * from abroad; run from your own PC in Korea.
 */
export function NoticeBoards() {
  const j = getClient().jarvis;
  const [b, setB] = useState<Boards | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [words, setWords] = useState('');
  const [note, setNote] = useState<{ bad?: boolean; text: string } | null>(null);
  const [test, setTest] = useState<SourceTest | 'running' | null>(null);
  useEffect(() => { void j.notices().then((x) => { setB(x); setWords(x.keywords.join(', ')); }).catch(() => {}); }, [j]);
  const save = async (next: Boards) => {
    setNote(null);
    try { await j.saveNotices(next); setB(next); setNote({ text: '저장했어요. 「테스트」로 읽히는지 확인하세요.' }); } catch (e) { const f = friendlyError(e instanceof Error ? e.message : String(e)); setNote({ bad: true, text: e instanceof Error && /게시판|데모/.test(e.message) ? e.message : `${f.title} — ${f.fix}` }); }
  };
  const runTest = async () => {
    const c = getClient();
    if (!c.testSource) return;
    setTest('running');
    try { setTest(await c.testSource('notices')); } catch (e) { setNote({ bad: true, text: friendlyError(e instanceof Error ? e.message : String(e)).title }); setTest(null); }
  };
  const field = 'hairline w-full rounded-md bg-bg px-2.5 py-1.5 text-sm text-text';
  return (
    <section aria-labelledby="notices-heading" className="surface mt-4 p-5">
      <h2 id="notices-heading" className="flex items-center gap-2 text-[15px] font-semibold"><Megaphone className="h-4 w-4" style={{ color: 'var(--color-notices)' }} aria-hidden />학교 공지</h2>
      <p className="mt-0.5 text-[13px] text-text-3">학사·장학·학과 게시판의 <b>목록 페이지 주소</b>(또는 RSS)를 넣으면 새 공지를 읽어 브리핑에 넣고, 공모전·인턴 모집 공지는 커리어·활동에 제안합니다. 학교 사이트는 해외 접속을 막는 경우가 많아 내 PC에서 실행해야 읽힙니다.</p>
      <ul className="mt-3 space-y-1.5">
        {(b?.sources ?? []).map((s, i) => (
          <li key={`${s.name}${i}`} className="flex items-center gap-2 text-sm">
            <span className="font-medium">{s.name}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-text-3" title={s.url}>{s.url}</span>
            {!IS_DEMO_BUILD && <button type="button" aria-label={`${s.name} 빼기`} onClick={() => b && void save({ ...b, sources: b.sources.filter((_, k) => k !== i) })} className="rounded p-1 text-text-3 hover:text-danger"><Trash2 className="h-3.5 w-3.5" aria-hidden /></button>}
          </li>
        ))}
        {b && !b.sources.length && <li className="text-[13px] text-text-3">아직 없어요. 예: 이름 「학사 공지」, 주소 = 학교 홈페이지 공지 목록 화면의 주소창 URL</li>}
      </ul>
      {!IS_DEMO_BUILD && (
        <form className="mt-3 grid gap-2 sm:grid-cols-[120px_1fr_auto]" onSubmit={(e) => { e.preventDefault(); if (!b || !name.trim() || !url.trim()) return; void save({ ...b, sources: [...b.sources, { name: name.trim(), url: url.trim() }] }).then(() => { setName(''); setUrl(''); }); }}>
          <label className="sr-only" htmlFor="nb-name">게시판 이름</label><input id="nb-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="학사 공지" className={field} />
          <label className="sr-only" htmlFor="nb-url">목록 페이지 주소</label><input id="nb-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…/공지 목록" className={field} />
          <button type="submit" className="inline-flex items-center justify-center gap-1 rounded-md bg-accent-strong px-3 py-1.5 text-sm font-semibold text-on-accent"><Plus className="h-3.5 w-3.5" aria-hidden />추가</button>
        </form>
      )}
      <label className="mt-3 block text-[13px] text-text-2">브리핑에 넣을 단어 (쉼표로 구분, 2주 안 마감은 항상 포함)
        <input value={words} onChange={(e) => setWords(e.target.value)} onBlur={() => b && !IS_DEMO_BUILD && void save({ ...b, keywords: words.split(',').map((w) => w.trim()).filter(Boolean) })} disabled={IS_DEMO_BUILD} className={`${field} mt-1`} />
      </label>
      {!IS_DEMO_BUILD && <button type="button" onClick={() => void runTest()} disabled={!b?.sources.length || test === 'running'} className="hairline mt-3 rounded-md px-3 py-1.5 text-[13px] text-text-2 hover:text-text disabled:opacity-50">{test === 'running' ? '읽는 중…' : '테스트 (지금 읽어 보기)'}</button>}
      {test && test !== 'running' && (
        <ul role="status" className="mt-2 space-y-0.5 rounded-md bg-surface-2 px-3 py-2 text-xs">
          {!test.calls.length && <li className="text-danger">{test.reason}</li>}
          {test.calls.map((c) => <li key={c.tool} className={c.ok ? 'text-text-2' : 'text-danger'}>{c.ok ? '✓' : '✗'} {c.tool === 'list_boards' ? '게시판' : '최근 2주 공지'}: {c.ok ? summaryKo(c.summary ?? '') : c.error}</li>)}
        </ul>
      )}
      {note && <p role="status" className={`mt-2 text-[13px] ${note.bad ? 'text-danger' : 'text-ok'}`}>{note.text}</p>}
    </section>
  );
}
