import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { clockNow, type ContentPost, type SocialNetwork } from '@mawa/shared';
import { SOURCES, bestTimes, metricsOf, rowsToPosts, type BestTime } from '../parse.js';
import type { MetricoolProvider } from '../types.js';

/** The only Metricool tools this adapter ever calls. Scheduling tools exist there and are never called. */
export const READ_TOOLS = new Set(['getBrandSettings', 'getAnalyticsDataByMetrics', 'getBestTimeToPostByNetwork']);

/**
 * Talks to Metricool's official MCP server (Streamable HTTP) with the user's OAuth access token
 * (scope mcp:read, minted by the mawa API; this process never sees the refresh token).
 */
export class RemoteMetricoolProvider implements MetricoolProvider {
  private client: Promise<Client> | null = null;
  private brandInfo: Promise<{ id: string; label: string; timezone: string; instagram: string | null }> | null = null;

  constructor(private readonly opts: { url: string; token: string; brandId?: string | undefined; fetch?: typeof fetch }) {
    if (!opts.token) throw new Error('METRICOOL_ACCESS_TOKEN is not set (connect Metricool in the app)');
  }

  private connect(): Promise<Client> {
    this.client ??= (async () => {
      const c = new Client({ name: 'mawa-metricool', version: '0.1.0' });
      const t = new StreamableHTTPClientTransport(new URL(this.opts.url), { requestInit: { headers: { authorization: `Bearer ${this.opts.token}` } }, ...(this.opts.fetch ? { fetch: this.opts.fetch } : {}) });
      // The SDK's own types disagree under exactOptionalPropertyTypes (sessionId?: string).
      await c.connect(t as unknown as Transport);
      return c;
    })();
    return this.client;
  }

  async call(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (!READ_TOOLS.has(name)) throw new Error(`refusing to call ${name}: not a read tool`);
    const r = await (await this.connect()).callTool({ name, arguments: args });
    const text = (r.content as Array<{ type: string; text?: string }> | undefined)?.find((x) => x.type === 'text')?.text ?? '';
    if (r.isError) throw new Error(`Metricool ${name}: ${text.slice(0, 300)}`);
    if (r.structuredContent) return r.structuredContent;
    try { return JSON.parse(text); } catch { throw new Error(`Metricool ${name} answered in an unexpected format: ${text.slice(0, 200)}`); }
  }

  brand() {
    this.brandInfo ??= (async () => {
      const r = (await this.call('getBrandSettings', {})) as { data?: Array<{ id: number | string; label?: string; timezone?: string; networksData?: { instagramData?: string } }> };
      const list = r.data ?? [];
      const b = (this.opts.brandId ? list.find((x) => String(x.id) === this.opts.brandId) : list.find((x) => x.networksData?.instagramData)) ?? list[0];
      if (!b) throw new Error('No Metricool brand found (connect Instagram in Metricool first)');
      return { id: String(b.id), label: b.label ?? '', timezone: b.timezone || 'Asia/Seoul', instagram: b.networksData?.instagramData ?? null };
    })();
    return this.brandInfo;
  }

  /**
   * Every network Metricool reads for this brand. Instagram must work (an error is thrown); another
   * network that isn't connected in Metricool answers with an error or nothing and is reported as such.
   */
  async posts({ from, to, networks }: { from: string; to: string; networks?: SocialNetwork[] | undefined }): Promise<{ posts: ContentPost[]; status: Partial<Record<SocialNetwork, string>> }> {
    const { id } = await this.brand();
    const now = clockNow();
    const status: Partial<Record<SocialNetwork, string>> = {};
    const lists = await Promise.all(SOURCES.filter((s) => !networks || networks.includes(s.network)).map(async (src) => {
      try {
        const r = (await this.call('getAnalyticsDataByMetrics', { brandId: id, from, to, metrics: metricsOf(src) })) as { rows?: unknown };
        const got = rowsToPosts(r.rows, src, now);
        if (status[src.network] !== 'ok') status[src.network] = got.length || Array.isArray(r.rows) ? 'ok' : 'no data';
        return got;
      } catch (err) {
        if (src.network === 'instagram') throw err;
        status[src.network] ??= `not connected (${(err as Error).message.slice(0, 80)})`;
        return [];
      }
    }));
    return { posts: lists.flat(), status };
  }

  async bestTimes({ fromDay, days }: { fromDay: string; days: number }): Promise<BestTime[]> {
    const { id, timezone } = await this.brand();
    const toDay = new Date(Date.parse(`${fromDay}T00:00:00Z`) + (days - 1) * 86_400_000).toISOString().slice(0, 10);
    // The app's day boundaries are Korean time (WORKSPACE_TZ); the hours come back in the brand's timezone.
    const r = await this.call('getBestTimeToPostByNetwork', { brandId: id, fromDate: `${fromDay}T00:00:00+09:00`, toDate: `${toDay}T23:59:59+09:00`, timezone, socialNetwork: 'instagram' });
    return bestTimes(r, fromDay);
  }

  async close() { if (this.client) await (await this.client).close().catch(() => {}); }
}
