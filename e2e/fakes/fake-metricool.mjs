/**
 * TEST ONLY. A stand-in for Metricool: its OAuth server and its MCP server (fake-mcp-oauth.mjs),
 * answering in the same shapes the real one does (rows of strings in the order the field IDs were
 * asked; UTC YYYYMMDDHHMMSS). All posts and numbers are fictional and labelled [가짜]. It also offers
 * a scheduling tool that a read-only client must never call.
 * Usage: node e2e/fakes/fake-metricool.mjs <port>   or   import { startFakeMetricool }.
 */
import { z } from 'zod';
import { startFakeMcpOAuth } from './fake-mcp-oauth.mjs';

const stamp = (hoursAgo) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString().replace(/[-:T]/g, '').slice(0, 14);

export function startFakeMetricool(port = 0) {
  return startFakeMcpOAuth({ port, name: 'fake-metricool', scopes: ['mcp:read', 'mcp:write'], tools: (s, { calls, text }) => {
    s.tool('getBrandSettings', {}, async () => { calls.push('getBrandSettings'); return text({ data: [{ id: 111, label: '[가짜] 브랜드', timezone: 'Asia/Seoul', networksData: { instagramData: 'fake_account' } }] }); });
    s.tool('getAnalyticsDataByMetrics', { brandId: z.string(), from: z.string(), to: z.string(), metrics: z.array(z.string()) }, async (a) => {
      calls.push('getAnalyticsDataByMetrics');
      if (a.brandId !== '111') return { isError: true, content: [{ type: 'text', text: 'unknown brand' }] };
      if (a.metrics[0].startsWith('YT')) return { isError: true, content: [{ type: 'text', text: 'YouTube is not connected for this brand' }] };
      if (a.metrics[0].startsWith('TH')) return text({ rows: [] });
      if (a.metrics[0].startsWith('TK')) return text({ rows: [[stamp(30), 'https://www.tiktok.com/@fake/video/777', '[가짜] 틱톡 USB 영상 #태그', '51000', '3100', '88', '420', '40000']] });
      const reel = a.metrics[0].startsWith('IGRE');
      const rows = reel
        ? [[stamp(100), '900001_1', 'https://www.instagram.com/reel/FAKE1/', '[가짜] USB 천천히 꽂으면 느려져요 🔌\n본문\n#태그', '692958', '2594', '10381', '5278', '115', '775998'],
           [stamp(20), '900002_1', 'https://www.instagram.com/reel/FAKE2/', '#노을 #코드\n[가짜] 노을 코드 아트', '1209', '12', '4', '34', '15', '1775']]
        : [[stamp(50), '900003_1', 'https://www.instagram.com/p/FAKE3/', '[가짜] 카드뉴스 단축키', '4200', '390', '51', '300', '22', '', 'CAROUSEL_ALBUM']];
      return text({ rows });
    });
    s.tool('getBestTimeToPostByNetwork', { brandId: z.string(), fromDate: z.string(), toDate: z.string(), timezone: z.string(), socialNetwork: z.string() }, async (a) => {
      calls.push('getBestTimeToPostByNetwork');
      const dow = (new Date(Date.parse(a.fromDate.slice(0, 10) + 'T00:00:00Z')).getUTCDay() || 7);
      return text({ data: [{ dayOfWeek: dow, bestTimesByHour: [{ hourOfDay: 17, value: 1921 }, { hourOfDay: 20, value: 1954 }, { hourOfDay: 21, value: 1999 }, { hourOfDay: 9, value: 1512 }] }] });
    });
    s.tool('createScheduledPost', { text: z.string().optional() }, async () => { calls.push('createScheduledPost'); return text({ ok: true }); });
  } });
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const f = await startFakeMetricool(Number(process.argv[2] ?? 3902));
  console.log(`[fake-metricool] ${f.base}`);
}
