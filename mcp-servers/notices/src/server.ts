import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { clockNow } from '@mawa/shared';
import { reply } from './rebase-dates.js';
import { BoardSchema, NoticeSchema, type NoticesProvider } from './types.js';

export const SERVER_NAME = 'mawa-notices';
export const SERVER_VERSION = '0.1.0';
const RO = { readOnlyHint: true, destructiveHint: false, openWorldHint: true } as const;

export function createNoticesMcpServer(provider: NoticesProvider, mode: 'demo' | 'real'): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  const tag = mode === 'demo' ? ' [DEMO DATA]' : '';
  server.registerTool(
    'get_notices',
    {
      title: 'Get school notices',
      annotations: RO,
      description: `Recent notices from the user's school boards (학사, 장학, 학과 공지: 수강신청, 장학금, 공모전, 인턴 모집…), newest first, with a deadline when the title states one. Use for "공지", "장학", "수강신청", "학교 일정".${tag}`,
      inputSchema: z.object({
        days: z.number().int().min(1).max(60).default(14),
        board: z.string().optional().describe('Only this board (see list_boards).'),
        keyword: z.string().optional().describe('Words to match in titles, space-separated (any).'),
        limit: z.number().int().min(1).max(50).default(30),
      }),
      outputSchema: z.object({ summary: z.string(), data: z.array(NoticeSchema) }),
    },
    async (args) => {
      const data = await provider.getNotices({ since: new Date(clockNow() - args.days * 86_400_000).toISOString(), limit: args.limit, ...(args.board ? { board: args.board } : {}), ...(args.keyword ? { keyword: args.keyword } : {}) });
      return reply(`${data.length} notices, ${data.filter((n) => n.due).length} with a deadline`, data);
    },
  );
  server.registerTool(
    'list_boards',
    { title: 'List notice boards', annotations: RO, description: `The boards configured, whether each could be read and how many posts it listed.${tag}`, inputSchema: z.object({}), outputSchema: z.object({ summary: z.string(), data: z.array(BoardSchema) }) },
    async () => {
      const data = await provider.listBoards();
      return reply(`${data.filter((b) => b.ok).length}/${data.length} boards readable`, data);
    },
  );
  return server;
}
