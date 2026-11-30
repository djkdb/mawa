#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { DemoNoticesProvider } from './providers/demo.js';
import { WebNoticesProvider } from './providers/web.js';
import { resolveMode } from './rebase-dates.js';
import { createNoticesMcpServer } from './server.js';

export { createNoticesMcpServer } from './server.js';
export { DemoNoticesProvider } from './providers/demo.js';
export { WebNoticesProvider, sourcesFromEnv, type NoticeSource } from './providers/web.js';
export { parseNotices, decodeBody } from './parse.js';
export * from './types.js';

async function main() {
  const mode = resolveMode();
  const provider = mode === 'demo' ? new DemoNoticesProvider() : new WebNoticesProvider();
  await createNoticesMcpServer(provider, mode).connect(new StdioServerTransport());
  console.error(`[mawa-notices] MCP server ready (mode=${mode})`);
}

const isEntry = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isEntry) {
  main().catch((err) => {
    console.error('[mawa-notices] fatal:', err);
    process.exit(1);
  });
}
