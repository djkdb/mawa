import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { clockNow } from '@mawa/shared';
import { reply } from './rebase-dates.js';
import type { MetricoolProvider } from './types.js';

export const SERVER_NAME = 'mawa-metricool';
export const SERVER_VERSION = '0.1.0';
const RO = { readOnlyHint: true, destructiveHint: false, openWorldHint: true } as const;

const PostSchema = z.object({ sourceId: z.string(), network: z.enum(['instagram', 'tiktok', 'youtube', 'threads']).optional(), title: z.string(), fmt: z.string(), date: z.string(), url: z.string(), reach: z.number().nullable(), views: z.number().nullable(), saved: z.number().nullable(), shares: z.number().nullable(), comments: z.number().nullable(), likes: z.number().nullable(), saveRate: z.number().nullable(), ripe: z.boolean() });
const BestSchema = z.object({ sourceId: z.string(), date: z.string(), day: z.string(), hour: z.number(), value: z.number(), rank: z.number() });

export function createMetricoolMcpServer(provider: MetricoolProvider, mode: 'demo' | 'real'): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  const tag = mode === 'demo' ? ' [DEMO DATA]' : '';
  server.registerTool(
    'get_posts',
    {
      title: 'Get social posts with performance (Metricool)',
      annotations: RO,
      description: `The user's posts from the last N days on Instagram (reels and posts), TikTok, YouTube and Threads — whichever are connected in Metricool — with reach, views, saves, shares, comments, likes and save rate. Numbers of posts younger than 72 hours are still growing (ripe=false). The summary says which networks are connected. Use for "인스타 성과", "릴스 반응", "저장률", "유튜브·틱톡 조회수", "이번 주 콘텐츠".${tag}`,
      inputSchema: z.object({ days: z.number().int().min(1).max(30).default(7), limit: z.number().int().min(1).max(60).default(30), network: z.enum(['all', 'instagram', 'tiktok', 'youtube', 'threads']).default('all') }),
      outputSchema: z.object({ summary: z.string(), data: z.array(PostSchema) }),
    },
    async (args) => {
      const now = clockNow();
      const iso = (t: number) => new Date(t).toISOString().replace(/\.\d{3}Z$/, '+00:00');
      const r = await provider.posts({ from: iso(now - args.days * 86_400_000), to: iso(now), networks: args.network === 'all' ? undefined : [args.network] });
      const posts = r.posts.sort((a, b) => b.date.localeCompare(a.date)).slice(0, args.limit);
      const best = posts.filter((p) => p.ripe && p.saveRate !== null).sort((a, b) => b.saveRate! - a.saveRate!)[0];
      const nets = Object.entries(r.status).map(([n, s]) => `${n} ${s === 'ok' ? posts.filter((p) => p.network === n).length : s}`).join('; ');
      // "fetched 0 days ago" keeps the summary readable by the same code as the insta_auto source.
      return reply(`${posts.length} posts, numbers fetched 0 days ago${best ? `, best save rate ${best.saveRate}% "${best.title}"` : ''} | networks: ${nets}`, posts);
    },
  );
  server.registerTool(
    'get_best_times',
    {
      title: 'Get best times to post on Instagram (Metricool)',
      annotations: RO,
      description: `Metricool's best hours to post on Instagram for the next N days (Korean time), the top 3 hours per day with a relative score. Use for "언제 올려", "올리기 좋은 시간".${tag}`,
      inputSchema: z.object({ days: z.number().int().min(1).max(7).default(2) }),
      outputSchema: z.object({ summary: z.string(), data: z.array(BestSchema) }),
    },
    async (args) => {
      const fromDay = new Date(clockNow() + 9 * 3_600_000).toISOString().slice(0, 10);
      const data = await provider.bestTimes({ fromDay, days: args.days });
      const today = data.filter((d) => d.day === fromDay).map((d) => `${d.hour}:00`);
      return reply(`${data.length} best hours over ${args.days} days${today.length ? `, today ${today.join(', ')}` : ''}`, data);
    },
  );
  return server;
}
