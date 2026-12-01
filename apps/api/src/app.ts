import { timingSafeEqual } from 'node:crypto';
import { Hono, type Context, type Next } from 'hono';
import { cors } from 'hono/cors';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { AgentModeSchema, DEMO_NOW, DataPolicySchema, McpServerIdSchema, PROJECT, tightenPolicy, type AuditRow } from '@mawa/shared';
import { GOOGLE_SCOPES, OAuthService } from './auth/oauth.js';
import { TokenStore } from './auth/token-store.js';
import type { AppConfig } from './config.js';
import { ChainedAuditLog, MemoryRunStore, loadOrCreateSigner, type RunStore } from '@mawa/agent-core';
import { EncryptedRunStore } from './agent/encrypted-run-store.js';
import { RunManager } from './agent/run-manager.js';
import { JarvisStore } from './jarvis/store.js';
import { trackerRoutes } from './jarvis/tracker-routes.js';
import { dueSlot, runBrief, type BriefContributor } from './jarvis/brief.js';
import { DEFAULT_NOTICE_KEYWORDS, noticesContributor } from './jarvis/notices.js';
import { contentContributor, readContent } from './jarvis/content.js';
import { readStudy, studyContributor } from './jarvis/study.js';
import { collectDue } from './jarvis/reminders.js';

export interface AppDeps {
  config: AppConfig;
  jarvis: JarvisStore;
  /** Extra brief sections (notices, content); registered by those features. */
  briefContributors: BriefContributor[];
  oauth: OAuthService;
  runs: RunManager;
  store: TokenStore;
}

export async function createDeps(config: AppConfig): Promise<AppDeps> {
  const store = new TokenStore(config.tokenStorePath, config.encryptionKey);
  await store.load();
  const oauth = new OAuthService(config, store);
  await oauth.loadEnvAccount();
  // With an encryption key, run history persists (encrypted) so reports can be compared week to week.
  let runStore: RunStore = new MemoryRunStore();
  if (config.encryptionKey) {
    const encrypted = new EncryptedRunStore(config.runStorePath, config.encryptionKey);
    await encrypted.load();
    runStore = encrypted;
  }
  // Audit lines are signed with a key kept next to the token store (created on first start).
  const audit = new ChainedAuditLog<AuditRow>(config.auditLogPath, await loadOrCreateSigner(config.auditSigningKeyPath));
  const runs = new RunManager(config, oauth, runStore, audit);
  const jarvis = new JarvisStore(config.jarvis.storePath, config.encryptionKey);
  await jarvis.load();
  runs.noticeSources = () => jarvis.get().noticeSources ?? [];
  runs.solvedacHandle = () => jarvis.get().solvedacHandle;
  return { config, oauth, runs, store, jarvis, briefContributors: [noticesContributor(runs, jarvis), studyContributor(runs), contentContributor(runs)] };
}

const RunBody = z.object({ prompt: z.string().trim().min(1).max(2000), mode: AgentModeSchema.optional(), policy: DataPolicySchema.partial().optional(), /** Demo mode only: whose synthetic week (student | worker). */ persona: z.enum(['student', 'worker']).optional() });

export function createApp(deps: AppDeps) {
  const { config, oauth, runs } = deps;
  const app = new Hono();
  app.use('/api/*', cors({ origin: config.webOrigin }));

  // Cross-site requests may not change state or read run data: a browser on another origin
  // could otherwise POST a form (disconnect, start runs) or read SSE. Requests without an
  // Origin header (same-origin GET, curl on the loopback interface) are allowed.
  // While bound to loopback, local dev servers on any port (vite dev/preview proxies) are trusted too.
  const allowedOrigins = new Set([config.webOrigin, new URL(config.publicUrl).origin]);
  const loopback = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
  const allowed = (o: string) => allowedOrigins.has(o) || (config.host === '127.0.0.1' && loopback.test(o));
  app.use('*', async (c, next) => {
    const origin = c.req.header('origin');
    const site = c.req.header('sec-fetch-site');
    if ((origin && !allowed(origin)) || (site === 'cross-site' && !(origin && allowed(origin)))) {
      if (c.req.method !== 'GET' || c.req.path.startsWith('/api/agent/')) return c.json({ error: 'Cross-origin request refused' }, 403);
    }
    await next();
  });

  // Optional access token: required for everything that reads run data or changes state.
  if (config.accessToken) {
    const expected = Buffer.from(config.accessToken);
    const ok = (given: string | undefined) => {
      if (!given) return false;
      const b = Buffer.from(given);
      return b.length === expected.length && timingSafeEqual(b, expected);
    };
    const guard = async (c: Context, next: Next) => {
      if (c.req.path === '/api/health') return next();
      const bearer = c.req.header('authorization')?.replace(/^Bearer\s+/i, '');
      const query = c.req.method === 'GET' && c.req.path.endsWith('/events') ? c.req.query('access_token') : undefined;
      if (!ok(bearer) && !ok(query)) return c.json({ error: 'API access token required' }, 401);
      return next();
    };
    app.use('/api/*', guard);
    app.use('/auth/:provider/disconnect', guard);
    app.use('/auth/lms/connect', guard);
  }

  app.get('/api/health', (c) => c.json({ ok: true, name: PROJECT.name }));

  /** Honest capability report: what is configured, what is connected, what the LLM is. */
  app.get('/api/status', async (c) => {
    const real = await runs.availableServers('real');
    return c.json({
      defaultMode: config.defaultMode,
      llm: { ...runs.llmInfo, isModel: runs.llmInfo.provider !== 'scripted' },
      tokenStore: { persistent: deps.store.persistent },
      runStore: { persistent: deps.runs.store instanceof EncryptedRunStore },
      api: { host: config.host, tokenRequired: Boolean(config.accessToken) },
      integrations: {
        github: { status: oauth.status('github'), account: oauth.account('github') ?? null, connectUrl: '/auth/github/start', scopes: config.github.scopes, source: oauth.source('github') },
        lms: { status: oauth.status('lms'), account: oauth.account('lms') ?? null, connectUrl: '/auth/lms/connect', baseUrl: config.lms.baseUrl },
        notion: { status: oauth.status('notion'), account: oauth.account('notion') ?? null, connectUrl: '/auth/notion/start', readTools: ['notion-search', 'notion-fetch'] },
        metricool: { status: oauth.status('metricool'), account: oauth.account('metricool') ?? null, connectUrl: '/auth/metricool/start', scopes: ['mcp:read'] },
        google: { status: oauth.status('google'), account: oauth.account('google') ?? null, connectUrl: '/auth/google/start', services: ['gmail', 'calendar'], scopes: GOOGLE_SCOPES },
      },
      realMode: { available: real.servers.length > 0, servers: real.servers.map((s) => s.id), skipped: real.skipped },
      policy: { base: config.policy.base, source: config.policy.source === 'default' ? 'default' : 'file' },
    });
  });

  trackerRoutes(app, runs, deps.jarvis);

  /** The assistant: where briefs go, when, and the last one sent. Never returns the webhook URL. */
  app.get('/api/jarvis', (c) => c.json({ briefTimes: config.jarvis.briefTimes, discord: Boolean(config.jarvis.discordWebhook), content: Boolean(config.jarvis.instaAutoDir) || oauth.status('metricool') === 'connected', persistent: deps.jarvis.persistent, lastBrief: deps.jarvis.get().lastBrief ?? null }));
  const Boards = z.object({ sources: z.array(z.object({ name: z.string().trim().min(1).max(30), url: z.url().refine((u) => /^https?:\/\//.test(u), 'http(s) only') })).max(10), keywords: z.array(z.string().trim().min(1).max(20)).max(30).optional() });
  app.get('/api/jarvis/notices', (c) => c.json({ sources: deps.jarvis.get().noticeSources ?? [], keywords: deps.jarvis.get().noticeKeywords ?? DEFAULT_NOTICE_KEYWORDS }));
  app.put('/api/jarvis/notices', async (c) => {
    const body = Boards.safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: '게시판 이름과 http(s) 주소가 필요해요 (최대 10개)', issues: body.error.issues }, 400);
    await deps.jarvis.update((s) => { s.noticeSources = body.data.sources; if (body.data.keywords) s.noticeKeywords = body.data.keywords; });
    return c.json({ ok: true });
  });
  /** Instagram: recent posts' numbers and the posting plan, read from insta_auto's files on this PC. */
  app.get('/api/jarvis/content', async (c) => {
    const v = await readContent(runs, 30, 7);
    return c.json(v ? { configured: true, ...v } : { configured: false, posts: [], plan: [], bestTimes: [], ageDays: null, summary: '', source: null, plannedFrom: null });
  });
  /**
   * 오늘: what is due in the next 7 days (tracker + eCampus, soonest first), what waits for a yes/no,
   * what is broken, and when the next brief goes out. One call for the page; reads only.
   */
  app.get('/api/jarvis/today', async (c) => {
    const now = runs.mode === 'demo' ? new Date(DEMO_NOW) : new Date();
    const s = deps.jarvis.get();
    const [due, broken] = await Promise.all([collectDue(runs, s.items, now, 7), runs.brokenSources().catch(() => [])]);
    // The next brief: the first slot ahead today or tomorrow that would be due (same rule as the scheduler).
    let nextBrief: { at: string; kind: string } | null = null;
    for (let m = 1; m <= 48 * 60 && config.jarvis.discordWebhook && config.jarvis.briefTimes.length; m += 1) {
      const t = new Date(now.getTime() + m * 60_000);
      const d = dueSlot(config.jarvis.briefTimes, t, [], 0);
      if (d) { nextBrief = { at: t.toISOString(), kind: d.kind }; break; }
    }
    return c.json({
      now: now.toISOString(),
      mode: runs.mode,
      due: due.filter((d) => Date.parse(d.at) >= now.getTime()).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(0, 20),
      suggestions: s.suggestions.length,
      broken,
      nextBrief,
      discord: Boolean(config.jarvis.discordWebhook),
      lastBrief: s.lastBrief ?? null,
    });
  });

  /** Baekjoon: the handle (public solved.ac profile) and what it shows now. */
  app.get('/api/jarvis/solvedac', async (c) => c.json({ handle: deps.jarvis.get().solvedacHandle ?? null, credentials: Boolean(config.solvedac.clientId && config.solvedac.clientSecret), study: await readStudy(runs) }));
  app.put('/api/jarvis/solvedac', async (c) => {
    const body = z.object({ handle: z.string().trim().regex(/^[A-Za-z0-9_]{2,20}$/).or(z.literal('')) }).safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: '백준 아이디는 영문·숫자·_ 2~20자예요' }, 400);
    await deps.jarvis.update((s) => { if (body.data.handle) s.solvedacHandle = body.data.handle; else delete s.solvedacHandle; });
    return c.json({ ok: true });
  });
  const BriefBody = z.object({ kind: z.enum(['morning', 'evening', 'weekly']).default('morning'), send: z.boolean().default(true) });
  app.post('/api/jarvis/brief', async (c) => {
    const body = BriefBody.safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: 'Invalid body' }, 400);
    return c.json(await runBrief(body.data.kind, { runs, store: deps.jarvis, config, contributors: deps.briefContributors, send: body.data.send }));
  });

  /** One source, real mode, a few read calls: what does it return right now? */
  app.post('/api/integrations/:id/test', async (c) => {
    const id = McpServerIdSchema.safeParse(c.req.param('id'));
    if (!id.success) return c.json({ error: 'Unknown source' }, 404);
    return c.json(await runs.testSource(id.data));
  });

  /** Before the first real run: is the model reachable (Claude Code login, API key)? */
  app.post('/api/llm/check', async (c) => c.json(await runs.checkLlm()));

  app.post('/api/agent/run', async (c) => {
    const parsed = RunBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: 'Invalid body', issues: parsed.error.issues }, 400);
    try {
      // The server owns the policy; the request may only tighten it.
      const { policy, refused } = tightenPolicy(config.policy.base, parsed.data.policy ?? undefined);
      if (refused.length) return c.json({ error: 'The data policy can only be made stricter by a request.', refused }, 403);
      const record = await runs.start({ prompt: parsed.data.prompt, mode: parsed.data.mode ?? config.defaultMode, policy, ...(parsed.data.persona ? { persona: parsed.data.persona } : {}) });
      return c.json({ runId: record.runId, mode: record.mode, llm: record.llm, warnings: record.warnings }, 202);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.get('/api/agent/runs', async (c) => {
    const list = await runs.store.list(20);
    return c.json(list.map(({ events, report, ...rest }) => ({
      ...rest,
      toolCalls: events.filter((e) => e.type === 'tool_call_completed').length,
      sources: report?.sources.length ?? 0,
      servers: [...new Set(events.flatMap((e) => (e.type === 'tool_call_completed' ? [e.call.server] : [])))],
    })));
  });

  /** The server's hash-chained audit log (newest 500 lines) and the verification of the whole file. */
  app.get('/api/audit', async (c) => {
    const { entries, check } = await runs.audit.read();
    return c.json({ source: 'server', publicKey: runs.audit.publicKey, path: config.auditLogPath.replace(/^.*[\\/](\.tokens[\\/])/, '$1'), check, entries: entries.slice(-500) });
  });

  app.get('/api/agent/runs/:id', async (c) => {
    const record = await runs.store.get(c.req.param('id'));
    return record ? c.json(record) : c.json({ error: 'Run not found' }, 404);
  });

  /** Replays stored events, then streams live ones until the run finishes. */
  app.get('/api/agent/runs/:id/events', async (c) => {
    const runId = c.req.param('id');
    const record = await runs.store.get(runId);
    if (!record) return c.json({ error: 'Run not found' }, 404);
    return streamSSE(c, async (stream) => {
      let seq = 0;
      for (const e of record.events) await stream.writeSSE({ event: e.type, data: JSON.stringify(e), id: String(seq++) });
      if (record.status !== 'running') {
        await stream.writeSSE({ event: 'done', data: JSON.stringify({ status: record.status }) });
        return;
      }
      await new Promise<void>((resolve) => {
        const unsubscribe = runs.subscribe(
          runId,
          (e) => void stream.writeSSE({ event: e.type, data: JSON.stringify(e), id: String(seq++) }),
          () => {
            void runs.store.get(runId).then((r) => stream.writeSSE({ event: 'done', data: JSON.stringify({ status: r?.status ?? 'error' }) })).finally(resolve);
          },
        );
        stream.onAbort(() => {
          unsubscribe();
          resolve();
        });
      });
    });
  });

  // ---- OAuth ------------------------------------------------------------
  const ProviderParam = z.enum(['github', 'google', 'metricool', 'notion']);
  const AnyProvider = z.enum(['github', 'google', 'lms', 'metricool', 'notion']);

  app.get('/auth/:provider/start', async (c) => {
    const p = ProviderParam.safeParse(c.req.param('provider'));
    if (!p.success) return c.json({ error: 'Unknown provider' }, 404);
    try {
      return c.redirect(await oauth.startUrl(p.data));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.get('/auth/:provider/callback', async (c) => {
    const p = ProviderParam.safeParse(c.req.param('provider'));
    if (!p.success) return c.json({ error: 'Unknown provider' }, 404);
    try {
      await oauth.handleCallback(p.data, { code: c.req.query('code'), state: c.req.query('state'), error: c.req.query('error') });
      return c.redirect(`${config.webOrigin}/?connected=${p.data}`);
    } catch (err) {
      // Do not reflect provider/exception text into the URL; the detail goes to the server log.
      console.error(`[auth] ${p.data} callback failed: ${err instanceof Error ? err.message : String(err)}`);
      return c.redirect(`${config.webOrigin}/?auth_error=${p.data}`);
    }
  });

  // eCampus (Moodle): id/password → token, once. JSON only, so a cross-site form cannot post it.
  const LmsBody = z.object({ username: z.string().trim().min(1).max(100), password: z.string().min(1).max(200) });
  app.post('/auth/lms/connect', async (c) => {
    if (!(c.req.header('content-type') ?? '').includes('application/json')) return c.json({ error: 'JSON body required' }, 415);
    const body = LmsBody.safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: 'username and password are required' }, 400);
    try {
      await oauth.connectLms(body.data.username, body.data.password);
      return c.json({ ok: true, account: body.data.username });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/auth/:provider/disconnect', async (c) => {
    const p = AnyProvider.safeParse(c.req.param('provider'));
    if (!p.success) return c.json({ error: 'Unknown provider' }, 404);
    const { revoked } = await oauth.disconnect(p.data);
    return c.json({ ok: true, revoked });
  });

  return app;
}
