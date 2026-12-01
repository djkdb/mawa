import { clockNow } from '@mawa/shared';
import { parseGrass, parseProfile, solvedacToday } from '../parse.js';
import type { SolvedacProvider } from './web.js';

/** Demo: a labelled sample student — Gold IV, a 12-day streak, nothing solved yet today. */
export class DemoSolvedacProvider implements SolvedacProvider {
  async profile() { return { ...parseProfile({ handle: 'sample_student', tier: 12, rating: 1388, solvedCount: 412, class: 3, rank: 18234, maxStreak: 41 }), url: 'https://example.invalid/solvedac/sample' }; }
  async streak(days: number) {
    const today = solvedacToday(clockNow());
    const grass = Array.from({ length: 20 }, (_, i) => ({ date: new Date(Date.parse(`${today}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10), value: i === 0 ? 0 : i <= 12 ? (i % 4) + 1 : i === 13 ? 0 : 2 })).filter((g) => g.value !== 0 || g.date === today);
    return parseGrass({ grass, topic: 'default' }, clockNow(), days);
  }
}
