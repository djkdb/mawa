/**
 * solved.ac API v4 (v3 answers 410 GONE since 2026). Shapes from the official OpenAPI document
 * (backstage.solved.ac → API 문서 → Download OpenAPI Document, 2026-12):
 *   GET /api/v4/users/{handle} → {handle, tier 0–31|null, rating, solvedCount, class, currentStreak,
 *     maxStreak, streakCountedToday, …}
 *   GET /api/v4/users/{handle}/activity/days?from&to (YYYY-MM-DD) → {days: [{day, solvedCount,
 *     freezeUsed, streakRepaired, …}], currentStreak, maxStreak, countedToday, …}
 * Every request carries the app's x-client-id and x-client-secret (registered at backstage.solved.ac).
 */
export interface Profile { sourceId: string; handle: string; tier: number; tierName: string; rating: number; solvedCount: number; class: number; rank: number | null; maxStreak: number | null; currentStreak: number | null; countedToday: boolean | null; url: string }
export interface Day { sourceId: string; date: string; day: string; solved: number; frozen: boolean }
export interface Streak { currentStreak: number | null; longestStreak: number | null; today: string; solvedToday: number | null; countedToday: boolean | null; days: Day[] }

const LEVELS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Ruby'];
const ROMAN = ['V', 'IV', 'III', 'II', 'I'];
export function tierName(t: number): string {
  if (t === 0) return 'Unrated';
  if (t === 31) return 'Master';
  if (!(t >= 1 && t <= 30)) return `tier ${t}`;
  return `${LEVELS[Math.floor((t - 1) / 5)]} ${ROMAN[(t - 1) % 5]}`;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

export function parseProfile(raw: unknown): Profile {
  const r = (raw ?? {}) as Record<string, unknown>;
  const handle = typeof r['handle'] === 'string' ? r['handle'] : '';
  if (!handle) throw new Error('solved.ac answered without a handle (wrong handle?)');
  const tier = num(r['tier']) ?? 0;
  return { sourceId: `solvedac:user:${handle}`, handle, tier, tierName: tierName(tier), rating: num(r['rating']) ?? 0, solvedCount: num(r['solvedCount']) ?? 0, class: num(r['class']) ?? 0, rank: num(r['rank']), maxStreak: num(r['maxStreak']), currentStreak: num(r['currentStreak']), countedToday: bool(r['streakCountedToday']), url: `https://solved.ac/profile/${encodeURIComponent(handle)}` };
}

/**
 * The Korean date to ask up to. solved.ac says itself whether today counted (countedToday), so this
 * only bounds the request; the day is taken to change at 06:00 KST, as on the site.
 */
export function solvedacToday(now: number): string {
  return new Date(now + 9 * 3_600_000 - 6 * 3_600_000).toISOString().slice(0, 10);
}

export function parseDays(raw: unknown, today: string, keepDays = 14): Streak {
  const r = (raw ?? {}) as Record<string, unknown>;
  const list = Array.isArray(r['days']) ? (r['days'] as Array<Record<string, unknown>>) : [];
  const days: Day[] = list.flatMap((g) => {
    const day = String(g['day'] ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) return [];
    return [{ sourceId: `solvedac:day:${day}`, date: new Date(Date.parse(`${day}T06:00:00+09:00`)).toISOString(), day, solved: num(g['solvedCount']) ?? 0, frozen: g['freezeUsed'] === true }];
  }).sort((a, b) => b.day.localeCompare(a.day)).slice(0, keepDays);
  const countedToday = bool(r['countedToday']);
  const todayRow = days.find((d) => d.day === today);
  return {
    currentStreak: num(r['currentStreak']),
    longestStreak: num(r['maxStreak']),
    today,
    // countedToday is solved.ac's own answer; the day's count gives the number when it is there.
    solvedToday: countedToday === false ? 0 : todayRow ? todayRow.solved : countedToday ? 1 : null,
    countedToday,
    days,
  };
}

/** Cloudflare's challenge page instead of JSON: say what happened and what to do. */
export function blockedPage(body: string): boolean {
  return /<title>(Just a moment|Attention Required)|challenges\.cloudflare\.com|cf-chl/i.test(body.slice(0, 3000));
}
