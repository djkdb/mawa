/**
 * solved.ac API v3 (public, no login). Shapes from the unofficial documentation (TypeSpec source):
 * /user/show → User {handle, solvedCount, tier 0–31, rating, class 0–10, rank, maxStreak, …};
 * /user/grass is undocumented — known only from an example: {grass: [{date, value}], currentStreak,
 * longestStreak, topic}, value a count or "frozen" (streak freeze). Parsed defensively.
 */
export interface Profile { sourceId: string; handle: string; tier: number; tierName: string; rating: number; solvedCount: number; class: number; rank: number | null; maxStreak: number | null; url: string }
export interface Day { sourceId: string; date: string; day: string; solved: number; frozen: boolean }
export interface Streak { currentStreak: number | null; longestStreak: number | null; today: string; solvedToday: number | null; days: Day[] }

const LEVELS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Ruby'];
const ROMAN = ['V', 'IV', 'III', 'II', 'I'];
export function tierName(t: number): string {
  if (t === 0) return 'Unrated';
  if (t === 31) return 'Master';
  if (!(t >= 1 && t <= 30)) return `tier ${t}`;
  return `${LEVELS[Math.floor((t - 1) / 5)]} ${ROMAN[(t - 1) % 5]}`;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null);

export function parseProfile(raw: unknown): Profile {
  const r = (raw ?? {}) as Record<string, unknown>;
  const handle = typeof r['handle'] === 'string' ? r['handle'] : '';
  if (!handle) throw new Error('solved.ac answered without a handle (wrong handle?)');
  const tier = num(r['tier']) ?? 0;
  return { sourceId: `solvedac:user:${handle}`, handle, tier, tierName: tierName(tier), rating: num(r['rating']) ?? 0, solvedCount: num(r['solvedCount']) ?? 0, class: num(r['class']) ?? 0, rank: num(r['rank']), maxStreak: num(r['maxStreak']), url: `https://solved.ac/profile/${encodeURIComponent(handle)}` };
}

/**
 * solved.ac's day changes at 06:00 KST (its streak counts 6 a.m. to 6 a.m.), so "today" is the
 * Korean date of now − 6 h. Assumption from how the site behaves; worth checking on a real account.
 */
export function solvedacToday(now: number): string {
  return new Date(now + 9 * 3_600_000 - 6 * 3_600_000).toISOString().slice(0, 10);
}

export function parseGrass(raw: unknown, now: number, keepDays = 14): Streak {
  const r = (raw ?? {}) as Record<string, unknown>;
  const info = (r['info'] ?? {}) as Record<string, unknown>;
  const list = Array.isArray(r['grass']) ? (r['grass'] as Array<Record<string, unknown>>) : [];
  const byDay = new Map<string, Day>();
  for (const g of list) {
    const day = String(g['date'] ?? g['timestamp'] ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const frozen = g['value'] === 'frozen';
    const solved = num(g['value']) ?? 0;
    byDay.set(day, { sourceId: `solvedac:day:${day}`, date: new Date(Date.parse(`${day}T06:00:00+09:00`)).toISOString(), day, solved, frozen });
  }
  const today = solvedacToday(now);
  // Counted from the record when the API doesn't say: today if solved, else from yesterday (today isn't over).
  let computed = 0;
  for (let i = byDay.get(today)?.solved ? 0 : 1; ; i++) {
    const d = byDay.get(new Date(Date.parse(`${today}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10));
    if (!d || (!d.solved && !d.frozen)) break;
    computed++;
  }
  const days = [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day)).filter((d) => d.day <= today).slice(0, keepDays);
  return {
    currentStreak: num(r['currentStreak']) ?? num(info['currentStreak']) ?? (list.length ? computed : null),
    longestStreak: num(r['longestStreak']) ?? num(info['longestStreak']),
    today,
    solvedToday: list.length ? (byDay.get(today)?.solved ?? 0) : null,
    days,
  };
}

/** Cloudflare's "Just a moment…" page instead of JSON: say what happened and what to do. */
export function blockedPage(body: string): boolean {
  return /<title>Just a moment|challenges\.cloudflare\.com|cf-chl/i.test(body.slice(0, 3000));
}
