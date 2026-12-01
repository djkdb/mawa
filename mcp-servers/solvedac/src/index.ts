#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { DemoSolvedacProvider } from './providers/demo.js';
import { WebSolvedacProvider } from './providers/web.js';
import { resolveMode } from './rebase-dates.js';
import { createSolvedacMcpServer } from './server.js';

export { createSolvedacMcpServer } from './server.js';
export { DemoSolvedacProvider } from './providers/demo.js';
export { WebSolvedacProvider } from './providers/web.js';
export * from './parse.js';

async function main() {
  const mode = resolveMode();
  const provider = mode === 'demo' ? new DemoSolvedacProvider() : new WebSolvedacProvider({ handle: process.env['SOLVEDAC_HANDLE'] ?? '', clientId: process.env['SOLVEDAC_CLIENT_ID'] ?? '', clientSecret: process.env['SOLVEDAC_CLIENT_SECRET'] ?? '' });
  await createSolvedacMcpServer(provider, mode).connect(new StdioServerTransport());
  console.error(`[mawa-solvedac] MCP server ready (mode=${mode})`);
}

const isEntry = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isEntry) {
  main().catch((err) => {
    console.error('[mawa-solvedac] fatal:', err);
    process.exit(1);
  });
}
