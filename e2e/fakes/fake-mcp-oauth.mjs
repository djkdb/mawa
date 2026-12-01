/**
 * TEST ONLY. A generic stand-in for a remote MCP server that is also its own OAuth server (the shape
 * Metricool and Notion use): discovery, dynamic client registration, PKCE code + refresh grants, and
 * MCP over Streamable HTTP behind a bearer token. `tools(server, ctx)` registers the fake's tools;
 * `calls` records every tool call so tests can check that write tools are never used.
 */
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

export async function startFakeMcpOAuth({ port = 0, name = 'fake', scopes = ['default'], tools }) {
  const calls = [];
  const codes = new Map();
  const tokens = new Set();
  let issued = 0;
  const text = (o) => ({ content: [{ type: 'text', text: typeof o === 'string' ? o : JSON.stringify(o) }] });

  function mcpServer() {
    const s = new McpServer({ name, version: '0' });
    tools(s, { calls, text });
    return s;
  }

  const server = createServer(async (req, res) => {
    const base = `http://localhost:${server.address().port}`;
    const url = new URL(req.url, base);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString();
    const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return json(200, { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: scopes });
    if (url.pathname === '/.well-known/oauth-authorization-server') return json(200, { issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/oauth/token`, registration_endpoint: `${base}/oauth/register`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'], scopes_supported: scopes });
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
        return json(200, { access_token: t, token_type: 'Bearer', expires_in: 3600, refresh_token: 'fake-refresh', ...(c.scope ? { scope: c.scope } : {}) });
      }
      if (p.get('grant_type') === 'refresh_token' && p.get('refresh_token') === 'fake-refresh') { const t = `fake-access-${tokens.size + 1}`; tokens.add(t); return json(200, { access_token: t, token_type: 'Bearer', expires_in: 3600, refresh_token: 'fake-refresh', scope: scopes[0] }); }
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
