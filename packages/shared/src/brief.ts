import type { AgentMode } from './mode.js';
import type { WeeklyWorkReport } from './report/report.js';
import { dday, upcomingDates, type TrackerItem, type TrackerSuggestion } from './tracker.js';

/**
 * The brief: what the assistant pushes to the user (Discord) at set times. Built from things it
 * already holds (the latest report, the trackers, notices, content stats); no new facts are made up
 * here. Plain text sections so any channel can render them.
 */
export type BriefKind = 'morning' | 'evening' | 'weekly';
export interface BriefSection { name: string; lines: string[] }
export interface Brief { kind: BriefKind; title: string; sections: BriefSection[]; footer: string; link?: string }

export interface BriefInput {
  kind: BriefKind;
  now: Date;
  mode: AgentMode;
  items: TrackerItem[];
  suggestions: TrackerSuggestion[];
  report?: WeeklyWorkReport | null;
  /** New notices since the last brief (cbnu-notices). */
  notices?: Array<{ title: string; board: string; due?: string; url?: string }>;
  /** One line per content stat (Metricool), already worded. */
  content?: string[];
  /** Algorithm study (solved.ac), already worded. */
  study?: string[];
  /** Connections that stopped working (expired token …): shown first, so a quiet gap is never mistaken for "nothing new". */
  attention?: string[];
  /** Posts planned in the next 7 days (insta_auto), for the busy-week check. */
  plannedPosts?: number;
  /** Where to read the full report. */
  link?: string;
  /** Why the report part is missing, said instead of silently leaving it out. */
  reportNote?: string;
}

const KIND_TITLE: Record<BriefKind, string> = { morning: '아침 브리핑', evening: '하루 정리', weekly: '주간 회고' };
const day = (d: Date) => d.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short' });

export function composeBrief(i: BriefInput): Brief {
  const sections: BriefSection[] = [];
  if (i.attention?.length) sections.push({ name: '⚠️ 연결 확인', lines: i.attention.slice(0, 5) });
  const horizon = i.kind === 'weekly' ? 14 : 7;
  const up = upcomingDates(i.items, i.now, horizon);
  if (up.length) sections.push({ name: `커리어·활동 일정 · ${horizon}일`, lines: up.slice(0, 8).map((u) => `${dday(u.days)} ${u.item.title} · ${u.date.label}`) });

  // Sponsored work: payment still pending three weeks after the last change is worth a nudge.
  const unpaid = i.items.filter((x) => x.kind === 'collab' && x.stage === '정산 대기' && i.now.getTime() - Date.parse(x.updatedAt) > 21 * 86_400_000);
  if (unpaid.length && i.kind !== 'morning') sections.push({ name: '정산 확인', lines: unpaid.slice(0, 5).map((x) => `${x.title} — 정산 대기 ${Math.floor((i.now.getTime() - Date.parse(x.updatedAt)) / 86_400_000)}일째, 입금 확인하고 단계 옮기기`) });

  const report = i.report;
  if (report) {
    const pick = (ids: string[], n: number) => report.sections.filter((s) => ids.includes(s.id)).flatMap((s) => s.items).sort((a, b) => rank(a.priority) - rank(b.priority)).slice(0, n).map((x) => `${x.priority === 'high' ? '🔴 ' : ''}${x.text}`);
    const todo = pick(['potential_risks', 'next_actions'], i.kind === 'evening' ? 3 : 5);
    if (todo.length) sections.push({ name: i.kind === 'evening' ? '내일 먼저' : '먼저 챙길 것', lines: todo });
    const sched = pick(['schedule'], 4);
    if (sched.length && i.kind !== 'evening') sections.push({ name: '일정', lines: sched });
    if (i.kind !== 'morning') {
      const done = pick(['major_activities', 'project_progress'], i.kind === 'weekly' ? 6 : 4);
      if (done.length) sections.push({ name: i.kind === 'weekly' ? '이번 주 한 일' : '오늘 한 일', lines: done });
    }
  } else if (i.reportNote) {
    sections.push({ name: '리포트', lines: [i.reportNote] });
  }

  if (i.notices?.length) sections.push({ name: `새 공지 ${i.notices.length}`, lines: i.notices.slice(0, 6).map((n) => `[${n.board}] ${n.title}${n.due ? ` · ${n.due}` : ''}`) });
  if (i.study?.length) sections.push({ name: '백준', lines: i.study.slice(0, 3) });
  if (i.content?.length) sections.push({ name: '콘텐츠 성과', lines: i.content.slice(0, 6) });
  const pending = i.suggestions.length;
  if (pending) sections.push({ name: '확인 필요', lines: [`메일에서 찾은 지원·활동 소식 ${pending}건 — 커리어·활동 화면에서 추가하거나 무시하세요.`] });
  const busy = busyWeek(i);
  if (busy) sections.push({ name: '이번 주 조절', lines: [busy] });
  if (!sections.length) sections.push({ name: '오늘', lines: ['챙길 마감·소식이 없어요.'] });

  return {
    kind: i.kind,
    title: `${KIND_TITLE[i.kind]} · ${day(i.now)}`,
    sections,
    footer: i.mode === 'real' ? 'mawa · 실제 데이터' : 'mawa · 데모 · 샘플 데이터',
    ...(i.link ? { link: i.link } : {}),
  };
}

/**
 * Sunday: many deadlines and many planned posts in the same 7 days → suggest moving some posts. A
 * nudge, not a rule: 4+ dated things (tracker dates + the report's schedule) and 3+ planned posts.
 */
export function busyWeek(i: Pick<BriefInput, 'kind' | 'now' | 'items' | 'report' | 'plannedPosts'>): string | null {
  if (i.kind !== 'weekly' || !i.plannedPosts) return null;
  const dated = upcomingDates(i.items, i.now, 7).length + (i.report?.sections.find((s) => s.id === 'schedule')?.items.length ?? 0);
  if (dated < 4 || i.plannedPosts < 3) return null;
  const keep = Math.max(1, Math.min(i.plannedPosts - 1, dated >= 7 ? 2 : 3));
  return `다음 7일에 마감·일정 ${dated}개, 올릴 계획 ${i.plannedPosts}개예요 — ${keep}개만 남기고 나머지는 다음 주로 미루는 건 어때요? (insta_auto 주간 계획에서)`;
}

const rank = (p?: string) => (p === 'high' ? 0 : p === 'medium' ? 1 : 2);

/** Discord webhook body: one embed, within Discord's limits (field 1024, total 6000 chars). */
export function briefToDiscord(b: Brief): { username: string; embeds: Array<Record<string, unknown>> } {
  let budget = 5600 - b.title.length - b.footer.length;
  const fields = b.sections.flatMap((s) => {
    let value = s.lines.map((l) => `• ${l}`).join('\n');
    if (value.length > 1000) value = `${value.slice(0, 999)}…`;
    if (budget - value.length - s.name.length < 0) return [];
    budget -= value.length + s.name.length;
    return [{ name: s.name.slice(0, 256), value }];
  });
  return {
    username: 'mawa',
    embeds: [{
      title: b.title.slice(0, 256),
      ...(b.link ? { url: b.link } : {}),
      color: b.kind === 'morning' ? 0x2563eb : b.kind === 'evening' ? 0x7c3aed : 0x0d9488,
      fields,
      footer: { text: b.footer },
    }],
  };
}

/** The same brief as plain text (logs, the settings preview, other channels). */
export function briefToText(b: Brief): string {
  return [b.title, ...b.sections.flatMap((s) => [``, `■ ${s.name}`, ...s.lines.map((l) => `• ${l}`)]), '', b.footer, ...(b.link ? [b.link] : [])].join('\n');
}
