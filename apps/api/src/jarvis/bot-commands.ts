import { dday, type BriefKind, type WeeklyWorkReport } from '@mawa/shared';
import { maskEmails, maskPii } from '@mawa/agent-core';
import type { RunManager } from '../agent/run-manager.js';
import type { AppConfig } from '../config.js';
import { runBrief, type BriefContributor } from './brief.js';
import type { JarvisStore } from './store.js';
import { readStudy } from './study.js';
import { readToday } from './today.js';
import { acceptSuggestion, dismissSuggestion } from './tracker-routes.js';

/**
 * The Discord bot's commands as plain functions (no Discord here, so they are testable): each returns
 * the text and buttons to send. Everything that leaves the PC is masked like the brief.
 */
export interface BotDeps { runs: RunManager; store: JarvisStore; config: AppConfig; contributors?: BriefContributor[] }
export interface BotButton { id: string; label: string; style: 'primary' | 'secondary' | 'success' | 'danger' }
export interface BotReply { content: string; rows?: BotButton[][] }

/** Slash commands as Discord registers them (names in Korean; Discord allows any lowercase letters). */
export const COMMANDS = [
  { name: '오늘', description: '오늘·이번 주 할 것, 확인할 제안, 끊긴 연결' },
  { name: '마감', description: '다가오는 마감·일정', options: [{ type: 4, name: '일수', description: '며칠 안 (기본 7)', min_value: 1, max_value: 14, required: false }] },
  { name: '백준', description: '오늘 푼 문제와 스트릭' },
  { name: '제안', description: '메일·노트·공지에서 찾은 지원·활동·협업 — 버튼으로 추가/무시' },
  { name: '브리핑', description: '브리핑을 지금 받아 보기 (보내지 않고 여기에만)', options: [{ type: 3, name: '종류', description: '아침 / 밤 / 주간', required: false, choices: [{ name: '아침', value: 'morning' }, { name: '밤', value: 'evening' }, { name: '주간', value: 'weekly' }] }] },
  { name: '물어봐', description: '내 데이터로 물어보기 (예: 이번 주 마감이랑 리뷰 대기 정리해줘)', options: [{ type: 3, name: '질문', description: '무엇이 궁금한지', required: true, max_length: 300 }] },
] as const;

const LIMIT = 1900; // Discord: 2000 characters per message
export const mask = (t: string) => maskPii(maskEmails(t).text).text;
const clip = (t: string) => (t.length > LIMIT ? `${t.slice(0, LIMIT - 1)}…` : t);
const time = (iso: string) => new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const dayIdx = (t: number) => Math.floor((t + 9 * 3_600_000) / 86_400_000);
const out = (content: string, rows?: BotButton[][]): BotReply => ({ content: clip(mask(content)), ...(rows?.length ? { rows } : {}) });

export async function handleCommand(name: string, opts: Record<string, string | number | undefined>, deps: BotDeps): Promise<BotReply> {
  switch (name) {
    case '오늘': return today(deps);
    case '마감': return deadlines(deps, Number(opts['일수'] ?? 7));
    case '백준': return study(deps);
    case '제안': return suggestions(deps);
    case '브리핑': return brief(deps, (['morning', 'evening', 'weekly'].includes(String(opts['종류'])) ? opts['종류'] : 'morning') as BriefKind);
    case '물어봐': return ask(deps, String(opts['질문'] ?? '').trim());
    default: return out(`모르는 명령이에요: /${name}`);
  }
}

/** Buttons: "sug:a:<id>" accept, "sug:d:<id>" dismiss. Returns the replacement message. */
export async function handleButton(customId: string, deps: BotDeps): Promise<BotReply> {
  const m = /^sug:([ad]):(.+)$/.exec(customId);
  if (!m) return out('이 버튼은 더 이상 쓰지 않아요.');
  const sug = deps.store.get().suggestions.find((s) => s.id === m[2]);
  const label = sug ? `「${sug.title}」 ${sug.stage}` : '그 제안';
  if (m[1] === 'a') {
    const item = await acceptSuggestion(deps.store, m[2]!);
    const head = item ? `✓ 추가했어요: ${item.title} · ${item.stage}` : `${label}은(는) 이미 처리됐어요.`;
    return withRest(deps, head);
  }
  const ok = await dismissSuggestion(deps.store, m[2]!);
  return withRest(deps, ok ? `무시했어요: ${label}` : `${label}은(는) 이미 처리됐어요.`);
}

async function withRest(deps: BotDeps, head: string): Promise<BotReply> {
  const rest = await suggestions(deps);
  return { content: clip(mask(`${head}\n\n${rest.content}`)), ...(rest.rows ? { rows: rest.rows } : {}) };
}

async function today(deps: BotDeps): Promise<BotReply> {
  const v = await readToday(deps);
  const now = Date.parse(v.now);
  const soon = v.due.filter((d) => dayIdx(Date.parse(d.at)) - dayIdx(now) <= 1);
  const later = v.due.filter((d) => dayIdx(Date.parse(d.at)) - dayIdx(now) > 1);
  const lines: string[] = [];
  if (v.broken.length) lines.push('⚠️ **연결이 끊김**: ' + [...new Set(v.broken.map((b) => b.id))].join(', ') + ' — 연결 화면에서 다시 연결', '');
  lines.push('**오늘·내일**', ...(soon.length ? soon.map((d) => `• ${time(d.at)} ${d.title} · ${d.label}`) : ['• 없음']));
  if (later.length) lines.push('', '**이번 주**', ...later.slice(0, 8).map((d) => `• ${dday(dayIdx(Date.parse(d.at)) - dayIdx(now))} ${d.title} · ${d.label}`));
  const s = await readStudy(deps.runs).catch(() => null);
  if (s && !s.error && s.currentStreak !== null) lines.push('', `**백준** 스트릭 ${s.currentStreak}일 · 오늘 ${s.solvedToday ?? '?'}문제`);
  if (v.suggestions) lines.push('', `확인할 제안 ${v.suggestions}건 — /제안`);
  if (v.mode === 'demo') lines.push('', '_데모 · 샘플 데이터_');
  return out(lines.join('\n'));
}

async function deadlines(deps: BotDeps, days: number): Promise<BotReply> {
  const v = await readToday(deps);
  const now = Date.parse(v.now);
  const list = v.due.filter((d) => Date.parse(d.at) - now <= days * 86_400_000);
  return out([`**${days}일 안 마감·일정 ${list.length}개**`, ...(list.length ? list.map((d) => `• ${dday(Math.max(0, dayIdx(Date.parse(d.at)) - dayIdx(now)))} ${time(d.at)} ${d.title} · ${d.label}${d.from === 'lms' ? ' (eCampus)' : ''}`) : ['• 없음'])].join('\n'));
}

async function study(deps: BotDeps): Promise<BotReply> {
  const s = await readStudy(deps.runs);
  if (!s) return out('백준 아이디가 없어요 — 앱의 연결 → 백준 에서 넣어 주세요.');
  if (s.error) return out(`solved.ac 를 읽지 못했어요 — ${s.error}`);
  const p = s.profile;
  const today = s.solvedToday === null ? '오늘 기록 없음' : s.solvedToday > 0 ? `오늘 ${s.solvedToday}문제 ✓` : '🔴 오늘 아직 0문제 (새벽 6시까지)';
  return out([`**백준${p ? ` · ${p.handle}` : ''}**`, today, ...(s.currentStreak !== null ? [`스트릭 ${s.currentStreak}일`] : []), ...(p ? [`${p.tierName} · 레이팅 ${p.rating} · ${p.solvedCount}문제`] : [])].join('\n'));
}

async function suggestions(deps: BotDeps): Promise<BotReply> {
  const list = deps.store.get().suggestions.slice(-5).reverse();
  if (!list.length) return out('확인할 제안이 없어요. (앱의 커리어·활동 → 「메일·캘린더에서 찾기」로 새로 찾을 수 있어요)');
  const KIND: Record<string, string> = { job: '인턴·취업', activity: '공모전·활동', collab: '협업·광고' };
  return out(
    [`**확인할 제안 ${deps.store.get().suggestions.length}건**${deps.store.get().suggestions.length > 5 ? ' (최근 5건)' : ''}`, ...list.map((s, i) => `${i + 1}. [${KIND[s.kind] ?? s.kind}] **${s.title}** · ${s.stage}${s.dates[0] ? ` · ${s.dates[0].label} ${time(s.dates[0].at)}` : ''}\n   ${s.why}`)].join('\n'),
    list.map((s, i) => [{ id: `sug:a:${s.id}`, label: `${i + 1} 추가`, style: 'success' as const }, { id: `sug:d:${s.id}`, label: `${i + 1} 무시`, style: 'secondary' as const }]),
  );
}

async function brief(deps: BotDeps, kind: BriefKind): Promise<BotReply> {
  const r = await runBrief(kind, { runs: deps.runs, store: deps.store, config: deps.config, ...(deps.contributors ? { contributors: deps.contributors } : {}), send: false });
  return out(r.text);
}

/** /물어봐: one agent run on the user's own data (same policy as the web), answered here briefly. */
async function ask(deps: BotDeps, question: string): Promise<BotReply> {
  if (!question) return out('무엇이 궁금한지 적어 주세요.');
  const rec = await deps.runs.startAndWait({ prompt: question, mode: deps.runs.mode, policy: deps.config.policy.base }, 6 * 60_000);
  if (rec.status !== 'success' || !rec.report) return out(`정리하지 못했어요: ${(rec.error ?? '알 수 없는 오류').slice(0, 300)}`);
  return out(`${reportText(rec.report)}\n\n전체 보기: ${deps.config.webOrigin}/#/report/${rec.runId}`);
}

export function reportText(r: WeeklyWorkReport): string {
  const rank = (p?: string) => (p === 'high' ? 0 : p === 'medium' ? 1 : 2);
  const pick = (ids: string[], n: number) => r.sections.filter((s) => ids.includes(s.id)).flatMap((s) => s.items).sort((a, b) => rank(a.priority) - rank(b.priority)).slice(0, n);
  const block = (title: string, items: Array<{ text: string; priority?: string | undefined }>) => (items.length ? [`**${title}**`, ...items.map((i) => `• ${i.priority === 'high' ? '🔴 ' : ''}${i.text}`), ''] : []);
  const lines = [...block('먼저 챙길 것', pick(['potential_risks', 'next_actions'], 5)), ...block('일정', pick(['schedule'], 4)), ...block('한 일', pick(['major_activities', 'project_progress'], 4))];
  return (lines.length ? lines : ['찾은 내용이 없어요.']).join('\n').trim() + (r.mode === 'demo' ? '\n_데모 · 샘플 데이터_' : '');
}

