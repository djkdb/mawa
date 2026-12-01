import sample from '@mawa/shared/demo/content-sample.json';
import { DEMO_NOW, upcomingDates, briefToText, composeBrief, contentBriefLines, studyBriefLines, type StudyView, type BestTime, type ContentPost, type ContentSlot, detectSuggestions, stagesOf, type TrackerItem, type TrackerItemInput, type WeeklyWorkReport } from '@mawa/shared';
import demoRuns from '@mawa/shared/demo/demo-runs.json';
import { persona } from './persona.js';
import type { JarvisApi, TrackerApi, TrackerState } from './types.js';

/**
 * The tracker in the browser-only demo: kept in this browser (per persona), seeded with one sample
 * activity, and "메일에서 찾기" runs the same rules as the server over the mail and calendar data
 * the recorded demo runs fetched. Nothing leaves the page.
 */
type Rec = { id: string; persona?: string; report?: WeeklyWorkReport; events: Array<{ type: string; call?: { server: string }; result?: { output?: { data?: unknown } } }> };
const RUNS = (demoRuns as unknown as { runs: Rec[] }).runs;
const key = () => `mawa.demo.tracker.${persona().data}`;
const seed = (): TrackerState => ({
  items: persona().data === 'worker' ? [] : [{
    id: 'trk_demo1', kind: 'activity', title: '공공데이터 활용 아이디어 공모전 (샘플)', category: '공모전', stage: '지원 준비',
    dates: [{ label: '마감', at: '2026-10-12T23:59:00+09:00' }], origin: 'manual', sources: [], createdAt: DEMO_NOW, updatedAt: DEMO_NOW,
  }],
  suggestions: [], lastScanAt: null, persistent: false,
});
const read = (): TrackerState & { handled: string[] } => { try { const v = localStorage.getItem(key()); if (v) return JSON.parse(v) as TrackerState & { handled: string[] }; } catch { /* storage unavailable */ } return { ...seed(), handled: [] }; };
const write = (s: TrackerState & { handled: string[] }) => { try { localStorage.setItem(key(), JSON.stringify(s)); } catch { /* storage unavailable */ } };
const now = () => new Date().toISOString();
const id = () => `trk_${Math.random().toString(36).slice(2, 10)}`;

function recordedRows(server: string) {
  const rows = new Map<string, Record<string, unknown>>();
  for (const r of RUNS) {
    if ((r.persona ?? 'student') !== persona().data) continue;
    for (const e of r.events) {
      if (e.type !== 'tool_call_completed' || e.call?.server !== server) continue;
      const data = e.result?.output?.data;
      if (Array.isArray(data)) for (const row of data as Array<Record<string, unknown>>) if (typeof row['sourceId'] === 'string') rows.set(row['sourceId'], row);
    }
  }
  return [...rows.values()];
}

export const demoTracker: TrackerApi = {
  async get() { const { handled: _h, ...s } = read(); return s; },
  async create(input: TrackerItemInput) {
    const s = read();
    const item: TrackerItem = { ...input, id: id(), origin: 'manual', sources: [], createdAt: now(), updatedAt: now() };
    s.items.push(item); write(s); return item;
  },
  async patch(itemId, patch) {
    const s = read();
    let out: TrackerItem | undefined;
    s.items = s.items.map((i) => (i.id === itemId ? (out = { ...i, ...(patch as Partial<TrackerItem>), updatedAt: now() }) : i));
    if (!out) throw new Error('Not found');
    write(s); return out;
  },
  async remove(itemId) { const s = read(); s.items = s.items.filter((i) => i.id !== itemId); write(s); },
  async scan() {
    const s = read();
    const emails = recordedRows('gmail') as Parameters<typeof detectSuggestions>[0]['emails'];
    const events = recordedRows('calendar') as NonNullable<Parameters<typeof detectSuggestions>[0]['events']>;
    const found = detectSuggestions({ emails, events, items: s.items, handled: new Set(s.handled), now: new Date(DEMO_NOW) });
    const keep = new Map(s.suggestions.map((x) => [x.id, x]));
    for (const x of found) keep.set(x.id, x);
    s.suggestions = [...keep.values()]; s.lastScanAt = now(); write(s);
    return { found: found.length, read: { gmail: emails.length, calendar: events.length }, sources: ['gmail', 'calendar'] };
  },
  async accept(sugId, over) {
    const s = read();
    const sug = s.suggestions.find((x) => x.id === sugId);
    if (!sug) throw new Error('Not found');
    let item: TrackerItem;
    const target = sug.updates ? s.items.find((i) => i.id === sug.updates) : undefined;
    if (target) {
      const order = stagesOf(target.kind);
      item = { ...target, stage: order.indexOf(sug.stage) > order.indexOf(target.stage) ? sug.stage : target.stage, dates: [...target.dates, ...sug.dates], sources: [...target.sources, sug.evidence.sourceId], updatedAt: now() };
      s.items = s.items.map((i) => (i.id === target.id ? item : i));
    } else {
      item = { kind: sug.kind, title: over?.title ?? sug.title, stage: over?.stage ?? sug.stage, dates: sug.dates, ...(sug.category ? { category: sug.category } : {}), id: id(), origin: 'gmail', sources: [sug.evidence.sourceId], createdAt: now(), updatedAt: now() };
      s.items.push(item);
    }
    s.handled.push(sug.evidence.sourceId); s.suggestions = s.suggestions.filter((x) => x.id !== sugId); write(s);
    return item;
  },
  async dismiss(sugId) {
    const s = read();
    const sug = s.suggestions.find((x) => x.id === sugId);
    if (sug) s.handled.push(sug.evidence.sourceId);
    s.suggestions = s.suggestions.filter((x) => x.id !== sugId); write(s);
  },
};

/** Demo briefs: composed here from the persona's default recorded report and this browser's tracker; nothing is sent. */
export const demoJarvis: JarvisApi = {
  async status() { return { briefTimes: ['08:00', '22:00'], discord: false, persistent: false, lastBrief: null }; },
  async notices() { return { sources: [{ name: '학사 (샘플)', url: 'https://example.invalid/demo-board' }, { name: '장학 (샘플)', url: 'https://example.invalid/demo-board' }, { name: '소프트웨어학부 (샘플)', url: 'https://example.invalid/demo-board' }], keywords: ['장학', '수강', '신청', '마감', '모집', '인턴', '공모전'] }; },
  async saveNotices() { throw new Error('데모에서는 게시판을 바꿀 수 없어요'); },
  async solvedac() { return { handle: 'sample_student', credentials: true, study: demoStudy() }; },
  async saveSolvedac() { throw new Error('데모에서는 백준 아이디를 바꿀 수 없어요'); },
  async today() {
    const s = read();
    const now = new Date(DEMO_NOW);
    const due = upcomingDates(s.items, now, 7).map((u) => ({ key: `trk:${u.item.id}:${u.date.label}`, from: 'tracker' as const, title: u.item.title, label: u.date.label, at: u.date.at }));
    return { now: now.toISOString(), mode: 'demo' as const, due, suggestions: s.suggestions.length, broken: [], nextBrief: null, discord: false, lastBrief: null };
  },
  async content() { const c = demoContent(); return { configured: true, ...c, summary: '' }; },
  async brief(kind) {
    const s = read();
    const rec = RUNS.find((r) => r.id === persona().defaultRun) ?? RUNS[0];
    const text = briefToText(composeBrief({ kind, now: new Date(DEMO_NOW), mode: 'demo', items: s.items, suggestions: s.suggestions, report: rec?.report ?? null, content: demoContentLines(kind), study: studyBriefLines(kind, demoStudy()) }));
    return { text, sent: { discord: 'demo' }, runId: null };
  },
};

/** The labelled sample posts and plan (the same file the content MCP server serves in demo), placed around the demo clock. */
function rebase(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(rebase);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o['$daysAgo'] === 'number') {
      const at = new Date(Date.parse(DEMO_NOW) - o['$daysAgo'] * 86_400_000 + 9 * 3_600_000);
      const [hh, mm] = String(o['$time'] ?? '00:00').split(':').map(Number);
      return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(), (hh ?? 0) - 9, mm ?? 0)).toISOString();
    }
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, rebase(x)]));
  }
  return v;
}
function demoContent(): { posts: ContentPost[]; plan: ContentSlot[]; ageDays: number; bestTimes: BestTime[]; source: 'metricool'; plannedFrom: 'insta_auto' } {
  const c = rebase(sample) as { stats: { posts: ContentPost[] }; plan: ContentSlot[] };
  // Sample best hours for the demo day (Korean time), like Metricool's evening peak.
  const day = new Date(Date.parse(DEMO_NOW) + 9 * 3_600_000).toISOString().slice(0, 10);
  const bestTimes = [21, 20, 17].map((hour, i) => ({ sourceId: `metricool:besttime:${day}T${hour}`, date: new Date(Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00Z`) - 9 * 3_600_000).toISOString(), day, hour, value: 2000 - i * 40, rank: i + 1 }));
  return { posts: c.stats.posts, plan: c.plan, ageDays: 1, bestTimes, source: 'metricool', plannedFrom: 'insta_auto' };
}
function demoContentLines(kind: 'morning' | 'evening' | 'weekly'): string[] {
  const c = demoContent();
  return contentBriefLines(kind, new Date(DEMO_NOW), c.posts, c.plan, c.ageDays, c.bestTimes);
}

/** Sample Baekjoon week (labelled): Gold IV, a 12-day streak, nothing solved yet on the demo day. */
function demoStudy(): StudyView {
  const today = new Date(Date.parse(DEMO_NOW) + 3 * 3_600_000).toISOString().slice(0, 10); // KST − 6 h
  const days = Array.from({ length: 13 }, (_, i) => {
    const day = new Date(Date.parse(`${today}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10);
    return { sourceId: `solvedac:day:${day}`, date: new Date(Date.parse(`${day}T06:00:00+09:00`)).toISOString(), day, solved: i === 0 ? 0 : (i % 4) + 1, frozen: false };
  });
  return { profile: { handle: 'sample_student (샘플)', tier: 12, tierName: 'Gold IV', rating: 1388, solvedCount: 412, class: 3, rank: 18234, maxStreak: 41, url: 'https://example.invalid/solvedac/sample' }, currentStreak: 12, solvedToday: 0, days };
}
