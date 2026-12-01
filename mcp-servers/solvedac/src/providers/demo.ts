import { clockNow } from '@mawa/shared';
import { parseDays, parseProfile, solvedacToday } from '../parse.js';
import type { SolvedacProvider } from './web.js';

/** Demo: a labelled sample student — Gold IV, a 12-day streak, nothing solved yet today. */
export class DemoSolvedacProvider implements SolvedacProvider {
  async profile() { return { ...parseProfile({ handle: 'sample_student', tier: 12, rating: 1388, solvedCount: 412, class: 3, maxStreak: 41, currentStreak: 12, streakCountedToday: false }), url: 'https://example.invalid/solvedac/sample' }; }
  async streak(days: number) {
    const today = solvedacToday(clockNow());
    const list = Array.from({ length: 20 }, (_, i) => ({ day: new Date(Date.parse(`${today}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10), solvedCount: i === 0 || i === 13 ? 0 : (i % 4) + 1, freezeUsed: false }));
    return parseDays({ days: list, currentStreak: 12, maxStreak: 41, countedToday: false }, today, days);
  }
}
