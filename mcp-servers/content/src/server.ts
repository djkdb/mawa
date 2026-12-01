import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { clockNow } from '@mawa/shared';
import { reply } from './rebase-dates.js';
import { PlanSlotSchema, PostStatSchema, type ContentProvider } from './types.js';

export const SERVER_NAME = 'mawa-content';
export const SERVER_VERSION = '0.1.0';
const RO = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;

export function createContentMcpServer(provider: ContentProvider, mode: 'demo' | 'real'): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  const tag = mode === 'demo' ? ' [DEMO DATA]' : '';
  server.registerTool(
    'get_content_stats',
    {
      title: 'Get Instagram content stats',
      annotations: RO,
      description: `The user's recent Instagram posts and reels with reach, views, saves, shares, comments, likes and save rate, from the latest Metricool snapshot kept by insta_auto (it says when the numbers were fetched). Use for "인스타 성과", "콘텐츠", "릴스 반응", "저장률".${tag}`,
      inputSchema: z.object({ days: z.number().int().min(1).max(60).default(14), limit: z.number().int().min(1).max(50).default(20) }),
      outputSchema: z.object({ summary: z.string(), data: z.array(PostStatSchema), fetchedAt: z.string().nullable(), source: z.string().nullable(), followers: z.number().nullable() }),
    },
    async (args) => {
      const r = await provider.getStats({ since: new Date(clockNow() - args.days * 86_400_000).toISOString(), limit: args.limit });
      const ages = r.fetchedAt ? Math.floor((clockNow() - Date.parse(r.fetchedAt)) / 86_400_000) : null;
      const best = [...r.posts].filter((p) => p.ripe && p.saveRate !== null).sort((a, b) => (b.saveRate ?? 0) - (a.saveRate ?? 0))[0];
      const summary = r.fetchedAt
        ? `${r.posts.length} posts, numbers fetched ${ages} days ago${best ? `, best save rate ${best.saveRate}% "${best.title}"` : ''}`
        : 'no snapshot yet (run insta_auto: auto.py week --sync)';
      const out = reply(summary, r.posts);
      return { ...out, structuredContent: { ...out.structuredContent, fetchedAt: r.fetchedAt, source: r.source, followers: r.followers } };
    },
  );
  server.registerTool(
    'get_content_plan',
    {
      title: 'Get content posting plan',
      annotations: RO,
      description: `The posting plan for the next N days from insta_auto's weekly calendar: date, time, format (릴스/카드뉴스), what to do (make = 새로 만들 것, finish = 마무리, empty = 후보 없음) and the title.${tag}`,
      inputSchema: z.object({ days: z.number().int().min(1).max(21).default(7) }),
      outputSchema: z.object({ summary: z.string(), data: z.array(PlanSlotSchema) }),
    },
    async (args) => {
      // From the start of today in Korea, so this evening's slot still shows in the morning brief.
      const todayKst = new Date(clockNow() + 9 * 3600_000).toISOString().slice(0, 10);
      const data = await provider.getPlan({ from: todayKst, to: new Date(clockNow() + args.days * 86_400_000).toISOString() });
      return reply(`${data.length} planned posts, ${data.filter((s) => s.kind === 'make').length} still to make`, data);
    },
  );
  return server;
}
