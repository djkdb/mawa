#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { DemoNotionProvider } from './providers/demo.js';
import { RemoteNotionProvider } from './providers/remote.js';
import { resolveMode } from './rebase-dates.js';
import { createNotionMcpServer } from './server.js';

export { createNotionMcpServer } from './server.js';
export { DemoNotionProvider } from './providers/demo.js';
export { RemoteNotionProvider, READ_TOOLS } from './providers/remote.js';
export * from './parse.js';

async function main() {
  const mode = resolveMode();
  const provider = mode === 'demo' ? new DemoNotionProvider() : new RemoteNotionProvider({ url: process.env['NOTION_MCP_URL'] ?? 'https://mcp.notion.com/mcp', token: process.env['NOTION_ACCESS_TOKEN'] ?? '' });
  await createNotionMcpServer(provider, mode).connect(new StdioServerTransport());
  console.error(`[mawa-notion] MCP server ready (mode=${mode})`);
}

const isEntry = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isEntry) {
  main().catch((err) => {
    console.error('[mawa-notion] fatal:', err);
    process.exit(1);
  });
}
