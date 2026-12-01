import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { reply } from './rebase-dates.js';
import type { SolvedacProvider } from './providers/web.js';

export const SERVER_NAME = 'mawa-solvedac';
export const SERVER_VERSION = '0.1.0';
const RO = { readOnlyHint: true, destructiveHint: false, openWorldHint: true } as const;

export function createSolvedacMcpServer(provider: SolvedacProvider, mode: 'demo' | 'real'): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  const tag = mode === 'demo' ? ' [DEMO DATA]' : '';
  server.registerTool(
    'get_solved_profile',
    {
      title: 'Get Baekjoon (solved.ac) profile',
      annotations: RO,
      description: `The user's Baekjoon algorithm-study profile from solved.ac: tier (e.g. Gold IV), rating, problems solved, CLASS, rank, longest streak. Use for "백준", "알고리즘 공부", "코테 준비", "티어".${tag}`,
      inputSchema: z.object({}),
      outputSchema: z.object({ summary: z.string(), data: z.array(z.object({ sourceId: z.string(), handle: z.string(), tier: z.number(), tierName: z.string(), rating: z.number(), solvedCount: z.number(), class: z.number(), rank: z.number().nullable(), maxStreak: z.number().nullable(), currentStreak: z.number().nullable(), countedToday: z.boolean().nullable(), url: z.string() })) }),
    },
    async () => {
      const p = await provider.profile();
      return reply(`solved.ac ${p.handle}: ${p.tierName}, rating ${p.rating}, ${p.solvedCount} solved`, [p]);
    },
  );
  server.registerTool(
    'get_solved_streak',
    {
      title: 'Get Baekjoon daily solves and streak (solved.ac)',
      annotations: RO,
      description: `Problems solved per day for the last N days (solved.ac days change at 06:00 KST), whether today already counts for the streak, and the current and longest streak. Use for "오늘 백준 풀었나", "스트릭", "이번 주 몇 문제".${tag}`,
      inputSchema: z.object({ days: z.number().int().min(1).max(60).default(14) }),
      outputSchema: z.object({ summary: z.string(), data: z.array(z.object({ sourceId: z.string(), date: z.string(), day: z.string(), solved: z.number(), frozen: z.boolean() })), currentStreak: z.number().nullable(), longestStreak: z.number().nullable(), solvedToday: z.number().nullable(), countedToday: z.boolean().nullable(), today: z.string() }),
    },
    async (args) => {
      const s = await provider.streak(args.days);
      const week = s.days.filter((d) => Date.parse(`${s.today}T00:00:00Z`) - Date.parse(`${d.day}T00:00:00Z`) < 7 * 86_400_000).reduce((a, d) => a + d.solved, 0);
      const out = reply(`streak ${s.currentStreak ?? '?'} days, solved today ${s.solvedToday ?? '?'}, ${week} solved in 7 days`, s.days);
      return { ...out, structuredContent: { ...out.structuredContent, currentStreak: s.currentStreak, longestStreak: s.longestStreak, solvedToday: s.solvedToday, countedToday: s.countedToday, today: s.today } };
    },
  );
  return server;
}
