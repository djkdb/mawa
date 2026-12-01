import { DEMO_NOW } from '@mawa/shared';
import type { RunManager } from '../agent/run-manager.js';
import type { AppConfig } from '../config.js';
import { dueSlot } from './brief.js';
import { collectDue, type Due } from './reminders.js';
import type { JarvisStore } from './store.js';

export interface TodayView { now: string; mode: string; due: Due[]; suggestions: number; broken: Array<{ id: string; reason: string }>; nextBrief: { at: string; kind: string } | null; discord: boolean; lastBrief: { at: string; kind: string; text: string; discord: string } | null }

/**
 * 오늘 (the page and the bot's /오늘): what is due in the next 7 days (tracker + eCampus, soonest
 * first), what waits for a yes/no, what is broken, and when the next brief goes out. Reads only.
 */
export async function readToday(deps: { runs: RunManager; store: JarvisStore; config: AppConfig }): Promise<TodayView> {
  const { runs, config } = deps;
  const now = runs.mode === 'demo' ? new Date(DEMO_NOW) : new Date();
  const s = deps.store.get();
  const [due, broken] = await Promise.all([collectDue(runs, s.items, now, 7), runs.brokenSources().catch(() => [])]);
  // The next brief: the first minute ahead (48 h) at which the scheduler's own rule fires.
  let nextBrief: TodayView['nextBrief'] = null;
  for (let m = 1; m <= 48 * 60 && config.jarvis.discordWebhook && config.jarvis.briefTimes.length; m += 1) {
    const t = new Date(now.getTime() + m * 60_000);
    const d = dueSlot(config.jarvis.briefTimes, t, [], 0);
    if (d) { nextBrief = { at: t.toISOString(), kind: d.kind }; break; }
  }
  return {
    now: now.toISOString(),
    mode: runs.mode,
    due: due.filter((d) => Date.parse(d.at) >= now.getTime()).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(0, 20),
    suggestions: s.suggestions.length,
    broken,
    nextBrief,
    discord: Boolean(config.jarvis.discordWebhook),
    lastBrief: s.lastBrief ?? null,
  };
}
