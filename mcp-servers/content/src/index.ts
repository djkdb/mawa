#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { DemoContentProvider } from './providers/demo.js';
import { InstaAutoProvider } from './providers/insta-auto.js';
import { resolveMode } from './rebase-dates.js';
import { createContentMcpServer } from './server.js';

export { createContentMcpServer } from './server.js';
export { DemoContentProvider } from './providers/demo.js';
export { InstaAutoProvider } from './providers/insta-auto.js';
export * from './types.js';

async function main() {
  const mode = resolveMode();
  const provider = mode === 'demo' ? new DemoContentProvider() : new InstaAutoProvider();
  await createContentMcpServer(provider, mode).connect(new StdioServerTransport());
  console.error(`[mawa-content] MCP server ready (mode=${mode})`);
}

const isEntry = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isEntry) {
  main().catch((err) => {
    console.error('[mawa-content] fatal:', err);
    process.exit(1);
  });
}
