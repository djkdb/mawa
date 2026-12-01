import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { clockNow } from '@mawa/shared';
import { reply } from './rebase-dates.js';
import type { MetricoolProvider } from './types.js';

export const SERVER_NAME = 'mawa-metricool';
export const SERVER_VERSION = '0.1.0';
const RO = { readOnlyHint: true, destructiveHint: false, openWorldHint: true } as const;

const PostSchema = z.object({ sourceId: z.string(), title: z.string(), fmt: z.string(), date: z.string(), url: z.string(), reach: z.number().nullable(), views: z.number().nullable(), saved: z.number().nullable(), shares: z.number().nullable(), comments: z.number().nullable(), likes: z.number().nullable(), saveRate: z.number().nullable(), ripe: z.boolean() });
const BestSchema = z.object({ sourceId: z.string(), date: z.string(), day: z.string(), hour: z.number(), value: z.number(), rank: z.number() });

export function createMetricoolMcpServer(provider: MetricoolProvider, mode: 'demo' | 'real'): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  const tag = mode === 'demo' ? ' [DEMO DATA]' : '';
  server.registerTool(
    'get_instagram_posts',
    {
      title: 'Get Instagram posts with performance (Metricool)',
      annotations: RO,
      description: `The user's Instagram reels and posts from the last N days with reach, views, saves, shares, comments, likes and save rate, straight from Metricool. Numbers of posts younger than 72 hours are still growing (ripe=false). Use for "인스타 성과", "릴스 반응", "저장률", "이번 주 콘텐츠".${tag}`,
      inputSchema: z.object({ days: z.number().int().min(1).max(30).default(7), limit: z.number().int().min(1).max(50).default(20) }),
      outputSchema: z.object({ summary: z.string(), data: z.array(PostSchema) }),
    },
    async (args) => {
      const now = clockNow();
      const posts = (await provider.posts({ from: new Date(now - args.days * 86_400_000).toISOString().replace(/\.\d{3}Z$/, '+00:00'), to: new Date(now).toISOString().replace(/\.\d{3}Z$/, '+00:00') }))
        .sort((a, b) => b.date.localeCompare(a.date)).slice(0, args.limit);
      const best = posts.filter((p) => p.ripe && p.saveRate !== null).sort((a, b) => b.saveRate! - a.saveRate!)[0];
      // "fetched 0 days ago" keeps the summary readable by the same code as the insta_auto source.
      return reply(`${posts.length} posts, numbers fetched 0 days ago${best ? `, best save rate ${best.saveRate}% "${best.title}"` : ''}`, posts);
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
