#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { DemoMetricoolProvider } from './providers/demo.js';
import { RemoteMetricoolProvider } from './providers/remote.js';
import { resolveMode } from './rebase-dates.js';
import { createMetricoolMcpServer } from './server.js';

export { createMetricoolMcpServer } from './server.js';
export { DemoMetricoolProvider } from './providers/demo.js';
export { RemoteMetricoolProvider, READ_TOOLS } from './providers/remote.js';
export * from './parse.js';

async function main() {
  const mode = resolveMode();
  const provider = mode === 'demo'
    ? new DemoMetricoolProvider()
    : new RemoteMetricoolProvider({ url: process.env['METRICOOL_MCP_URL'] ?? 'https://ai.metricool.com/mcp', token: process.env['METRICOOL_ACCESS_TOKEN'] ?? '', brandId: process.env['METRICOOL_BRAND_ID'] });
  await createMetricoolMcpServer(provider, mode).connect(new StdioServerTransport());
  console.error(`[mawa-metricool] MCP server ready (mode=${mode})`);
}

const isEntry = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isEntry) {
  main().catch((err) => {
    console.error('[mawa-metricool] fatal:', err);
    process.exit(1);
  });
}
