/**
 * TEST ONLY. A stand-in for Metricool: its OAuth server (discovery, dynamic client registration,
 * PKCE code + refresh grants) and its MCP server over Streamable HTTP, answering in the same shapes
 * the real one does (rows of strings in the order the field IDs were asked; UTC YYYYMMDDHHMMSS).
 * All posts and numbers are fictional and labelled [가짜]. It also offers a scheduling tool that a
 * read-only client must never call; `calls` records every tool call so tests can check that.
 * Usage: node e2e/fakes/fake-metricool.mjs <port>   or   import { startFakeMetricool }.
 */
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const stamp = (hoursAgo) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString().replace(/[-:T]/g, '').slice(0, 14);

export async function startFakeMetricool(port = 0) {
  const calls = [];
  const codes = new Map();
  const tokens = new Set();
  let issued = 0;
  const text = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }] });

  function mcpServer() {
    const s = new McpServer({ name: 'fake-metricool', version: '0' });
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
    return s;
  }

  const server = createServer(async (req, res) => {
    const base = `http://localhost:${server.address().port}`;
    const url = new URL(req.url, base);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString();
    const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return json(200, { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ['mcp:read', 'mcp:write'] });
    if (url.pathname === '/.well-known/oauth-authorization-server') return json(200, { issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/oauth/token`, registration_endpoint: `${base}/oauth/register`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'], scopes_supported: ['mcp:read', 'mcp:write'] });
    if (url.pathname === '/oauth/register') { const b = JSON.parse(raw); return json(201, { ...b, client_id: `fake-client-${++issued}`, client_id_issued_at: 1 }); }
    if (url.pathname === '/oauth/authorize') {
      // The user "approves" at once: a code tied to the PKCE challenge and the scope asked for.
      const code = `code-${codes.size + 1}`;
      codes.set(code, { challenge: url.searchParams.get('code_challenge'), scope: url.searchParams.get('scope'), resource: url.searchParams.get('resource') });
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('code', code); back.searchParams.set('state', url.searchParams.get('state') ?? '');
      res.writeHead(302, { location: back.toString() }); return res.end();
    }
    if (url.pathname === '/oauth/token') {
      const p = new URLSearchParams(raw);
      if (p.get('grant_type') === 'authorization_code') {
        const c = codes.get(p.get('code'));
        const ok = c && createHash('sha256').update(p.get('code_verifier') ?? '').digest('base64url') === c.challenge;
        if (!ok) return json(400, { error: 'invalid_grant' });
        codes.delete(p.get('code'));
        const t = `fake-access-${tokens.size + 1}`; tokens.add(t);
        return json(200, { access_token: t, token_type: 'Bearer', expires_in: 3600, refresh_token: 'fake-refresh', scope: c.scope });
      }
      if (p.get('grant_type') === 'refresh_token' && p.get('refresh_token') === 'fake-refresh') { const t = `fake-access-${tokens.size + 1}`; tokens.add(t); return json(200, { access_token: t, token_type: 'Bearer', expires_in: 3600, refresh_token: 'fake-refresh', scope: 'mcp:read' }); }
      return json(400, { error: 'unsupported_grant_type' });
    }
    if (url.pathname === '/mcp') {
      const auth = (req.headers.authorization ?? '').replace(/^Bearer /, '');
      if (!tokens.has(auth)) { res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`, 'content-type': 'application/json' }); return res.end('{"error":"unauthorized"}'); }
      if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
      const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      await mcpServer().connect(t);
      return t.handleRequest(req, res, raw ? JSON.parse(raw) : undefined);
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const base = `http://localhost:${server.address().port}`;
  return { base, url: `${base}/mcp`, calls, addToken: (t) => tokens.add(t), close: () => new Promise((r) => server.close(r)) };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const f = await startFakeMetricool(Number(process.argv[2] ?? 3902));
  console.log(`[fake-metricool] ${f.base}`);
}
