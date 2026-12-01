import { upcomingDates, type TrackerItem } from '@mawa/shared';
import type { RunManager } from '../agent/run-manager.js';
import type { AppConfig } from '../config.js';
import type { JarvisStore } from './store.js';

/**
 * 정시 리마인더: the brief comes twice a day, deadlines don't. Each dated thing gets a Discord nudge
 * 24 h before ("내일") and 3 h before ("곧"), once each; nothing goes out 00:00–08:00 KST (it waits for
 * 08:00 if still ahead). Sources: open tracker items' dates and eCampus deadlines not yet done.
 */
export interface Due { key: string; title: string; label: string; at: string; url?: string; /** tracker | lms */ from?: 'tracker' | 'lms' }
export interface Reminder { due: Due; when: 'day' | 'soon'; text: string }

const DAY = 24 * 3_600_000;
const SOON = 3 * 3_600_000;
const kstHour = (t: number) => (new Date(t).getUTCHours() + 9) % 24;
const kstDay = (t: number) => new Date(t + 9 * 3_600_000).toISOString().slice(0, 10);
const hm = (iso: string) => new Date(iso).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });

export function dueReminders(list: Due[], now: number, sent: string[]): Reminder[] {
  if (kstHour(now) < 8) return [];
  const done = new Set(sent);
  const out: Reminder[] = [];
  for (const d of list) {
    const left = Date.parse(d.at) - now;
    if (!(left > 0) || left > DAY) continue;
    const when: 'day' | 'soon' = left <= SOON ? 'soon' : 'day';
    if (done.has(`${d.key}|${d.at}|${when}`) || (when === 'day' && done.has(`${d.key}|${d.at}|soon`))) continue;
    const dayWord = kstDay(Date.parse(d.at)) === kstDay(now) ? '오늘' : '내일';
    const hours = Math.max(1, Math.round(left / 3_600_000));
    const text = when === 'soon' ? `${hours}시간 뒤(${hm(d.at)}) · ${d.title} · ${d.label}` : `${dayWord} ${hm(d.at)} · ${d.title} · ${d.label}`;
    out.push({ due: d, when, text });
  }
  return out.sort((a, b) => Date.parse(a.due.at) - Date.parse(b.due.at));
}

/** The keys to remember once sent: a "soon" also covers the "day" it made unnecessary. */
export const sentKeys = (r: Reminder) => (r.when === 'soon' ? [`${r.due.key}|${r.due.at}|soon`, `${r.due.key}|${r.due.at}|day`] : [`${r.due.key}|${r.due.at}|day`]);

export function reminderMessage(rs: Reminder[]): string {
  const soon = rs.filter((r) => r.when === 'soon');
  const day = rs.filter((r) => r.when === 'day');
  return [
    ...(soon.length ? ['⏰ **곧**', ...soon.map((r) => `• ${r.text}${r.due.url ? ` <${r.due.url}>` : ''}`)] : []),
    ...(day.length ? [`${soon.length ? '\n' : ''}📅 **24시간 안**`, ...day.map((r) => `• ${r.text}`)] : []),
  ].join('\n');
}

/** Tracker dates + eCampus deadlines, as reminder candidates. */
export async function collectDue(runs: RunManager, items: TrackerItem[], now: Date, days = 2): Promise<Due[]> {
  const fromTracker: Due[] = upcomingDates(items, now, days).map((u) => ({ key: `trk:${u.item.id}:${u.date.label}`, from: 'tracker' as const, title: u.item.title, label: u.date.label, at: u.date.at, ...(u.item.url ? { url: u.item.url } : {}) }));
  const fromLms = await runs.withSources(['lms'], async (call, connected) => {
    if (!connected.includes('lms')) return [];
    const r = await call('lms', 'get_upcoming_deadlines', { days });
    return ((r?.data ?? []) as Array<{ sourceId: string; course: string; title: string; due: string; action: string | null; url: string | null }>)
      .map((d) => ({ key: d.sourceId, from: 'lms' as const, title: `${d.course} ${d.title}`.trim(), label: d.action ?? '마감', at: d.due, ...(d.url ? { url: d.url } : {}) }));
  }).catch(() => [] as Due[]);
  return [...fromTracker, ...fromLms];
}

export async function checkReminders(deps: { runs: RunManager; store: JarvisStore; config: AppConfig; fetchImpl?: typeof fetch }, now = new Date(), log = console.log): Promise<Reminder[]> {
  const hook = deps.config.jarvis.discordWebhook;
  if (!hook) return [];
  const rs = dueReminders(await collectDue(deps.runs, deps.store.get().items, now), now.getTime(), deps.store.get().remindersSent ?? []);
  if (!rs.length) return [];
  const res = await (deps.fetchImpl ?? fetch)(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'mawa', content: reminderMessage(rs).slice(0, 1900) }) }).catch(() => null);
  // Remembered only once Discord took it, so a failed delivery is tried again on the next tick.
  if (res?.ok) await deps.store.update((s) => { s.remindersSent = [...(s.remindersSent ?? []), ...rs.flatMap(sentKeys)]; });
  log(`[jarvis] reminders ×${rs.length} → ${res?.ok ? 'sent' : 'not sent'}`);
  return rs;
}

/** Every 5 minutes while Discord is set (real mode). */
export function startReminders(deps: { runs: RunManager; store: JarvisStore; config: AppConfig }, log = console.log): () => void {
  if (!deps.config.jarvis.discordWebhook || deps.runs.mode !== 'real') return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await checkReminders(deps, new Date(), log); } catch (err) { log(`[jarvis] reminders failed: ${(err as Error).message}`); } finally { running = false; }
  };
  const h = setInterval(() => void tick(), 5 * 60_000);
  setTimeout(() => void tick(), 90_000);
  return () => clearInterval(h);
}
