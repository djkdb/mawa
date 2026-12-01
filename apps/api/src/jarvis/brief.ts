import { DEMO_NOW, briefToDiscord, briefToText, composeBrief, type Brief, type BriefKind, type WeeklyWorkReport } from '@mawa/shared';
import { maskEmails, maskPii } from '@mawa/agent-core';
import type { RunManager } from '../agent/run-manager.js';
import type { AppConfig } from '../config.js';
import type { JarvisStore } from './store.js';
import { scanTracker } from './tracker-routes.js';

/** What each brief asks the agent (the same agent, MCP servers and policy as a run from the UI). */
export const BRIEF_PROMPT: Record<BriefKind, string> = {
  morning: '오늘과 이번 주에 챙길 마감, 답장할 메일, 오늘 일정과 막힌 것을 정리해줘.',
  evening: '오늘 한 일과 내일 먼저 할 일, 아직 답하지 않은 요청을 정리해줘.',
  weekly: '이번 주 한 일, 놓친 것·막힌 것, 다음 주 마감과 일정을 정리해줘.',
};

export interface BriefResult { brief: Brief; text: string; sent: { discord: 'sent' | 'not_configured' | string }; runId: string | null }

/** Extra sections other parts of the assistant contribute (notices, content stats). */
export type BriefContributor = (kind: BriefKind, now: Date) => Promise<Partial<{ notices: NonNullable<Parameters<typeof composeBrief>[0]['notices']>; content: string[]; study: string[]; plannedPosts: number }>>;

/**
 * One brief: refresh the trackers from mail, run the agent for the brief's question (when a source is
 * connected), compose, mask identifiers, send. A failed run is said in the brief, not hidden.
 */
const SOURCE_KO: Partial<Record<string, string>> = { github: 'GitHub', gmail: 'Google (Gmail·캘린더)', calendar: 'Google (Gmail·캘린더)', lms: 'eCampus', notices: '학교 공지', content: 'insta_auto', metricool: 'Metricool', notion: 'Notion', solvedac: '백준(solved.ac)' };

export async function runBrief(kind: BriefKind, deps: { runs: RunManager; store: JarvisStore; config: AppConfig; contributors?: BriefContributor[]; send?: boolean; fetchImpl?: typeof fetch }): Promise<BriefResult> {
  const { runs, store, config } = deps;
  const now = runs.mode === 'demo' ? new Date(DEMO_NOW) : new Date();
  await scanTracker(runs, store, now).catch((err: unknown) => console.error('[brief] tracker scan failed:', (err as Error).message));

  let report: WeeklyWorkReport | null = null;
  let reportNote: string | undefined;
  let runId: string | null = null;
  const { servers } = await runs.availableServers(runs.mode);
  if (!servers.length) reportNote = '연결된 소스가 없어 리포트는 건너뛰었어요.';
  else {
    try {
      const rec = await runs.startAndWait({ prompt: BRIEF_PROMPT[kind], mode: runs.mode, policy: config.policy.base }, 6 * 60_000);
      runId = rec.runId;
      if (rec.status === 'success') report = rec.report;
      else reportNote = `리포트 실행 실패: ${(rec.error ?? '').slice(0, 160)}`;
    } catch (err) {
      reportNote = `리포트 실행 실패: ${(err as Error).message.slice(0, 160)}`;
    }
  }

  const extra: { notices?: NonNullable<Parameters<typeof composeBrief>[0]['notices']>; content?: string[]; study?: string[]; plannedPosts?: number } = {};
  for (const c of deps.contributors ?? []) {
    try { const x = await c(kind, now); if (x.notices) extra.notices = [...(extra.notices ?? []), ...x.notices]; if (x.content) extra.content = [...(extra.content ?? []), ...x.content]; if (x.study) extra.study = [...(extra.study ?? []), ...x.study]; if (x.plannedPosts !== undefined) extra.plannedPosts = x.plannedPosts; } catch (err) { console.error('[brief] contributor failed:', (err as Error).message); }
  }

  // After the reads above, so a token that failed during this brief is reported in it.
  const attention = [...new Set((await runs.brokenSources().catch(() => [])).map((b) => `${SOURCE_KO[b.id] ?? b.id} 연결이 끊겼어요 — 연결 화면에서 다시 연결하세요${/7 days|invalid_grant/i.test(b.reason) ? ' (Google 테스트 앱은 7일마다)' : ''}`))];
  const s = store.get();
  const brief = mask(composeBrief({ kind, now, mode: runs.mode, items: s.items, suggestions: s.suggestions, report, ...(attention.length ? { attention } : {}), ...(reportNote ? { reportNote } : {}), ...extra, ...(runId ? { link: `${config.webOrigin}/#/report/${runId}` } : {}) }));
  const text = briefToText(brief);

  let discord: BriefResult['sent']['discord'] = 'not_configured';
  if (deps.send !== false && config.jarvis.discordWebhook) {
    try {
      const res = await (deps.fetchImpl ?? fetch)(config.jarvis.discordWebhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(briefToDiscord(brief)) });
      discord = res.ok ? 'sent' : `Discord ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}`;
    } catch (err) {
      discord = `Discord 전송 실패: ${(err as Error).message}`;
    }
  }
  await store.update((st) => { st.lastBrief = { at: new Date().toISOString(), kind, text, discord }; });
  return { brief, text, sent: { discord }, runId };
}

/** The brief leaves this machine (Discord): mail addresses and personal identifiers are masked first. */
function mask(b: Brief): Brief {
  const m = (t: string) => maskPii(maskEmails(t).text).text;
  return { ...b, title: m(b.title), sections: b.sections.map((s) => ({ name: m(s.name), lines: s.lines.map(m) })) };
}

// ------------------------------------------------------------------ schedule

/** "HH:MM" slots in Asia/Seoul; the first of the day is the morning brief, later ones the evening one, Sunday's last the weekly. */
export function dueSlot(times: string[], now: Date, sent: string[], graceMinutes = 180): { slot: string; kind: BriefKind } | null {
  const kst = new Date(now.getTime() + 9 * 3600_000);
  const date = kst.toISOString().slice(0, 10);
  const minutes = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  const sorted = [...times].sort();
  for (let i = sorted.length - 1; i >= 0; i--) {
    const t = sorted[i]!;
    const [h, m] = t.split(':').map(Number) as [number, number];
    const at = h * 60 + m;
    if (minutes < at || minutes > at + graceMinutes) continue;
    const slot = `${date} ${t}`;
    if (sent.includes(slot)) return null;
    const sunday = kst.getUTCDay() === 0;
    const kind: BriefKind = i === 0 && sorted.length > 1 ? 'morning' : sunday && i === sorted.length - 1 ? 'weekly' : sorted.length === 1 ? 'morning' : 'evening';
    return { slot, kind };
  }
  return null;
}

/** Checks every 30 s while the API runs (npm run start:real). A slot missed while the PC slept is sent within 3 h, never twice. */
export function startScheduler(deps: Parameters<typeof runBrief>[1], log = console.log): () => void {
  const times = deps.config.jarvis.briefTimes;
  // Without a Discord webhook a scheduled brief would go nowhere, yet still cost a full agent run
  // (model usage with claude-cli) on every start; the settings page can still preview one on demand.
  if (!times.length || !deps.config.jarvis.discordWebhook) return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    const due = dueSlot(times, new Date(), deps.store.get().briefsSent);
    if (!due) return;
    running = true;
    await deps.store.update((s) => { s.briefsSent.push(due.slot); });
    try {
      const r = await runBrief(due.kind, deps);
      log(`[jarvis] ${due.kind} brief (${due.slot}) → discord: ${r.sent.discord}`);
    } catch (err) {
      log(`[jarvis] brief failed: ${(err as Error).message}`);
    } finally {
      running = false;
    }
  };
  const h = setInterval(() => void tick(), 30_000);
  void tick();
  return () => clearInterval(h);
}
