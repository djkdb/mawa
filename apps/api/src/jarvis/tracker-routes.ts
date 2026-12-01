import type { Hono } from 'hono';
import { z } from 'zod';
import { CLOSED_STAGES, DEMO_NOW, TrackerItemInputSchema, detectSuggestions, stagesOf, type TrackerItem } from '@mawa/shared';
import type { RunManager } from '../agent/run-manager.js';
import type { JarvisStore } from './store.js';

/** Mail search for the scan: hiring, 공모전·대외활동 and 협업·광고 words, last 60 days. */
export const TRACKER_QUERY = '인턴 OR 채용 OR 서류 OR 코딩테스트 OR 면접 OR 전형 OR 공모전 OR 대외활동 OR 서포터즈 OR 해커톤 OR 선발 OR 합격 OR 기자단 OR 협찬 OR "광고 제안" OR "광고 문의" OR 협업 OR 원고료 OR 브랜디드 OR 체험단 OR 정산';

type Mail = { sourceId: string; subject: string; from: string; date: string; snippet: string; url?: string };
type Ev = { sourceId: string; title: string; start: string; description?: string | null };
/** Notion search is by relevance, so one word per query; pages edited in the last 60 days. */
export const NOTION_TRACKER_WORDS = ['마감', '지원', '면접', '코딩테스트', '공모전', '대외활동'];

/** Read mail and calendar, run the rules, keep suggestions the user has not handled. */
export async function scanTracker(runs: RunManager, store: JarvisStore, now = runs.mode === 'demo' ? new Date(DEMO_NOW) : new Date()): Promise<{ found: number; read: { gmail: number; calendar: number; notices: number; notion: number }; sources: string[] }> {
  const { emails, events, sources } = await runs.withSources(['gmail', 'calendar', 'notices', 'notion'], async (call, connected) => {
    const mail = await call('gmail', 'search_emails', { query: TRACKER_QUERY, since: new Date(now.getTime() - 60 * 86_400_000).toISOString(), limit: 50 });
    const cal = await call('calendar', 'get_upcoming_events', { days: 30, limit: 50 });
    const nts = await call('notices', 'get_notices', { days: 30, limit: 50 });
    // A school notice reads like a mail from its board; the [말머리] is dropped so the title is the post's.
    const noticeRows = ((Array.isArray(nts?.data) ? nts.data : []) as Array<{ sourceId: string; board: string; title: string; date: string; url: string }>)
      .map((n) => ({ sourceId: n.sourceId, subject: n.title.replace(/^\s*\[[^\]]{1,10}\]\s*/, ''), from: `${n.board} 공지`, date: n.date, snippet: n.title, url: n.url }));
    // A Notion note reads like a mail to myself: its title and the matching snippet carry the dates.
    const notionRows = new Map<string, Mail>();
    if (connected.includes('notion')) {
      for (const w of NOTION_TRACKER_WORDS) {
        const r = await call('notion', 'search_notes', { query: w, limit: 8 });
        for (const p of (Array.isArray(r?.data) ? r.data : []) as Array<{ sourceId: string; title: string; snippet: string; date: string; url: string; path: string }>) {
          if (!p.date || now.getTime() - Date.parse(p.date) > 60 * 86_400_000) continue;
          notionRows.set(p.sourceId, { sourceId: p.sourceId, subject: p.title, from: 'Notion', date: p.date, snippet: p.snippet, ...(p.url ? { url: p.url } : {}) });
        }
      }
    }
    return { emails: [...((Array.isArray(mail?.data) ? mail.data : []) as Mail[]), ...noticeRows, ...notionRows.values()], events: (Array.isArray(cal?.data) ? cal.data : []) as Ev[], sources: connected };
  });
  const s = store.get();
  const suggestions = detectSuggestions({ emails, events, items: s.items, handled: new Set(s.handled), now })
    .map((x) => (x.evidence.sourceId.startsWith('notices:') && !x.updates ? { ...x, title: x.evidence.subject.replace(/\s*\(([^)]*까지|[^)]*마감)\)\s*$/, '').trim(), why: `학교 공지 (${x.evidence.from.replace(/ 공지$/, '')})` } : x));
  await store.update((st) => {
    const keep = new Map(st.suggestions.map((x) => [x.id, x]));
    for (const x of suggestions) keep.set(x.id, x);
    st.suggestions = [...keep.values()].filter((x) => !st.handled.includes(x.evidence.sourceId)).slice(-100);
    st.lastScanAt = now.toISOString();
  });
  const from = (p: string) => emails.filter((e) => e.sourceId.startsWith(p)).length;
  return { found: suggestions.length, read: { gmail: from('gmail:'), calendar: events.length, notices: from('notices:'), notion: from('notion:') }, sources };
}

const Patch = TrackerItemInputSchema.partial();
const Accept = z.object({ title: z.string().trim().min(1).max(120).optional(), stage: z.string().trim().min(1).max(20).optional() }).default({});

export function trackerRoutes(app: Hono, runs: RunManager, store: JarvisStore) {
  app.get('/api/tracker', (c) => {
    const s = store.get();
    return c.json({ items: s.items, suggestions: s.suggestions, lastScanAt: s.lastScanAt ?? null, persistent: store.persistent });
  });

  app.post('/api/tracker/items', async (c) => {
    const body = TrackerItemInputSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: 'Invalid item', issues: body.error.issues }, 400);
    if (!stagesOf(body.data.kind).includes(body.data.stage)) return c.json({ error: `Unknown stage "${body.data.stage}"` }, 400);
    const item = store.newItem(body.data, 'manual');
    await store.update((s) => { s.items.push(item); });
    return c.json(item, 201);
  });

  app.patch('/api/tracker/items/:id', async (c) => {
    const body = Patch.safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: 'Invalid patch', issues: body.error.issues }, 400);
    const cur = store.get().items.find((i) => i.id === c.req.param('id'));
    if (!cur) return c.json({ error: 'Not found' }, 404);
    if (body.data.stage && !stagesOf(body.data.kind ?? cur.kind).includes(body.data.stage)) return c.json({ error: `Unknown stage "${body.data.stage}"` }, 400);
    let updated: TrackerItem | undefined;
    const patch = Object.fromEntries(Object.entries(body.data).filter(([, v]) => v !== undefined)) as Partial<TrackerItem>;
    await store.update((s) => { s.items = s.items.map((i) => (i.id === cur.id ? (updated = { ...i, ...patch, updatedAt: new Date().toISOString() }) : i)); });
    return c.json(updated);
  });

  app.delete('/api/tracker/items/:id', async (c) => {
    const id = c.req.param('id');
    if (!store.get().items.some((i) => i.id === id)) return c.json({ error: 'Not found' }, 404);
    await store.update((s) => { s.items = s.items.filter((i) => i.id !== id); });
    return c.json({ ok: true });
  });

  app.post('/api/tracker/scan', async (c) => c.json(await scanTracker(runs, store)));

  app.post('/api/tracker/suggestions/:id/accept', async (c) => {
    const over = Accept.safeParse(await c.req.json().catch(() => ({})));
    const result = await acceptSuggestion(store, c.req.param('id'), over.success ? over.data : {});
    return result ? c.json(result) : c.json({ error: 'Not found' }, 404);
  });

  app.post('/api/tracker/suggestions/:id/dismiss', async (c) => (await dismissSuggestion(store, c.req.param('id')) ? c.json({ ok: true }) : c.json({ error: 'Not found' }, 404)));
}

/**
 * Accept a suggestion (web and Discord bot): a new item, or the existing one moved forward with the
 * dates merged (never dropped). The evidence is marked handled so it is not suggested again.
 */
export async function acceptSuggestion(store: JarvisStore, id: string, over: { title?: string | undefined; stage?: string | undefined } = {}): Promise<TrackerItem | null> {
  const sug = store.get().suggestions.find((x) => x.id === id);
  if (!sug) return null;
  const title = over.title || sug.title;
  const stage = over.stage || sug.stage;
  let result: TrackerItem | undefined;
  await store.update((s) => {
    const target = sug.updates ? s.items.find((i) => i.id === sug.updates) : undefined;
    if (target) {
      const order = stagesOf(target.kind);
      const nextStage = CLOSED_STAGES.has(stage) || order.indexOf(stage) > order.indexOf(target.stage) ? stage : target.stage;
      const dates = [...target.dates, ...sug.dates.filter((d) => !target.dates.some((x) => x.label === d.label && x.at === d.at))];
      result = { ...target, stage: nextStage, dates, sources: [...new Set([...target.sources, sug.evidence.sourceId])], updatedAt: new Date().toISOString() };
      s.items = s.items.map((i) => (i.id === target.id ? result! : i));
    } else {
      result = store.newItem({ kind: sug.kind, title, stage, dates: sug.dates, ...(sug.category ? { category: sug.category } : {}), ...(sug.evidence.url ? { url: sug.evidence.url } : {}) }, sug.evidence.sourceId.startsWith('notices:') ? 'notice' : sug.evidence.sourceId.startsWith('notion:') ? 'notion' : sug.evidence.from === '캘린더' ? 'calendar' : 'gmail', [sug.evidence.sourceId]);
      s.items.push(result);
    }
    s.handled.push(sug.evidence.sourceId);
    s.suggestions = s.suggestions.filter((x) => x.id !== sug.id);
  });
  return result ?? null;
}

export async function dismissSuggestion(store: JarvisStore, id: string): Promise<boolean> {
  const sug = store.get().suggestions.find((x) => x.id === id);
  if (!sug) return false;
  await store.update((s) => { s.handled.push(sug.evidence.sourceId); s.suggestions = s.suggestions.filter((x) => x.id !== sug.id); });
  return true;
}
