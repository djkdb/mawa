import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { parseFetch, parseSearch, type NoteBody, type NotePage } from '../parse.js';

/**
 * The only Notion tools ever called. Notion's OAuth has a single "default" scope (it could write),
 * so read-only is enforced here: anything else is refused before it leaves this process.
 */
export const READ_TOOLS = new Set(['notion-search', 'notion-fetch']);

export interface NotionProvider { search(query: string, limit: number): Promise<NotePage[]>; fetch(id: string): Promise<NoteBody> }

export class RemoteNotionProvider implements NotionProvider {
  private client: Promise<Client> | null = null;
  constructor(private readonly opts: { url: string; token: string; fetch?: typeof fetch }) {
    if (!opts.token) throw new Error('NOTION_ACCESS_TOKEN is not set (connect Notion in the app)');
  }
  private connect(): Promise<Client> {
    this.client ??= (async () => {
      const c = new Client({ name: 'mawa-notion', version: '0.1.0' });
      const t = new StreamableHTTPClientTransport(new URL(this.opts.url), { requestInit: { headers: { authorization: `Bearer ${this.opts.token}` } }, ...(this.opts.fetch ? { fetch: this.opts.fetch } : {}) });
      await c.connect(t as unknown as Transport); // SDK types disagree under exactOptionalPropertyTypes
      return c;
    })();
    return this.client;
  }
  async call(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (!READ_TOOLS.has(name)) throw new Error(`refusing to call ${name}: not a read tool`);
    const r = await (await this.connect()).callTool({ name, arguments: args });
    const text = (r.content as Array<{ type: string; text?: string }> | undefined)?.filter((x) => x.type === 'text').map((x) => x.text ?? '').join('\n') ?? '';
    if (r.isError) throw new Error(`Notion ${name}: ${text.slice(0, 300)}`);
    if (r.structuredContent) return r.structuredContent;
    try { return JSON.parse(text); } catch { return text; }
  }
  async search(query: string, limit: number) { return parseSearch(await this.call('notion-search', { query, page_size: limit, max_highlight_length: 200 })); }
  async fetch(id: string) { return parseFetch(await this.call('notion-fetch', { id }), id); }
  async close() { if (this.client) await (await this.client).close().catch(() => {}); }
}
