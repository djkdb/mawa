import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ChainedAuditLog, McpToolExecutor, MemoryRunStore, createLLMProvider, runAgent, type LLMProvider, type McpServerSpec, type RunRecord, type RunStore } from '@mawa/agent-core';
import { auditRows, type AgentEvent, type AgentMode, type AuditRow, type DataPolicy, type McpServerId } from '@mawa/shared';
import type { OAuthService } from '../auth/oauth.js';
import type { AppConfig } from '../config.js';

/** A source left out of a run, and whether it was set up and has stopped working (needs the user). */
export type Skipped = { id: McpServerId; reason: string; broken?: true };
/** Errors that mean "sign in again", not "try later". */
export const AUTH_FAILURE = /\b401\b|\b403\b|unauthori[sz]ed|invalid_grant|invalid[_ ]token|expired|revoked|forbidden|credentials|reconnect|토큰|만료/i;

const SERVER_ENTRY = (id: McpServerId) => fileURLToPath(new URL(`../../../../mcp-servers/${id}/dist/index.js`, import.meta.url));

export interface StartRunInput {
  prompt: string;
  mode: AgentMode;
  policy?: Partial<DataPolicy>;
  /** Demo mode only: whose synthetic week the servers serve. */
  persona?: 'student' | 'worker';
}

/**
 * Owns run lifecycle: resolves which MCP servers to spawn for the mode,
 * which LLM to use, runs the agent in the background and fans events out
 * to SSE subscribers. One MCP executor per run; servers exit with the run.
 */
export class RunManager {
  private emitter = new EventEmitter();
  private llm: LLMProvider;
  /** Notice boards from the assistant's store (set by createDeps). */
  noticeSources: () => Array<{ name: string; url: string }> = () => [];
  solvedacHandle: () => string | undefined = () => undefined;
  /** Append-only, hash-chained audit of every run; written by the server, not rebuilt for display. */
  readonly audit: ChainedAuditLog<AuditRow>;

  constructor(private readonly config: AppConfig, private readonly oauth: OAuthService, readonly store: RunStore = new MemoryRunStore(), audit?: ChainedAuditLog<AuditRow>) {
    this.llm = createLLMProvider(config.llm);
    this.audit = audit ?? new ChainedAuditLog<AuditRow>(config.auditLogPath);
  }

  /**
   * One tiny request to the configured model, so the UI can say "AI 준비됨" (or why not) before a run.
   * For claude-cli this proves the Claude Code login works; for API providers, the key.
   */
  async checkLlm(timeoutMs = 90_000): Promise<{ ok: boolean; provider: string; model: string; error?: string }> {
    if (this.llm.id === 'scripted') return { ok: true, ...this.llmInfo };
    try {
      await Promise.race([
        this.llm.complete({ system: 'Health check. Reply with the single word: ok', messages: [{ role: 'user', content: 'ok?' }] }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('LLM check timed out')), timeoutMs)),
      ]);
      return { ok: true, ...this.llmInfo };
    } catch (err) {
      return { ok: false, ...this.llmInfo, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * The last read from each source: failing (with why) or fine. A connection can look connected and
   * still fail every call (an expired or revoked token, a reset LMS key); the brief says so instead
   * of quietly leaving that source out.
   */
  readonly health = new Map<McpServerId, { error: string; at: string }>();
  private noteHealth(id: McpServerId, error: string | null) {
    if (error === null) this.health.delete(id);
    else this.health.set(id, { error: error.slice(0, 300), at: new Date().toISOString() });
  }

  /** Sources that need the user: refresh failures now, and auth-like failures on the last read. */
  async brokenSources(): Promise<Array<{ id: McpServerId; reason: string }>> {
    if (this.config.defaultMode === 'demo') return [];
    const { skipped } = await this.availableServers('real');
    const out = skipped.filter((s) => s.broken).map(({ id, reason }) => ({ id, reason }));
    for (const [id, h] of this.health) {
      if (!out.some((o) => o.id === id) && AUTH_FAILURE.test(h.error)) out.push({ id, reason: h.error });
    }
    return out;
  }

  /** The mode runs default to (AGENT_MODE). Demo servers live on the pinned demo clock. */
  get mode(): AgentMode { return this.config.defaultMode; }

  get llmInfo() {
    return { provider: this.llm.id, model: this.llm.model };
  }

  /** Which servers would run in each mode, and why some are unavailable. */
  async availableServers(mode: AgentMode, persona?: 'student' | 'worker'): Promise<{ servers: McpServerSpec[]; skipped: Skipped[] }> {
    const all: McpServerId[] = persona === 'worker' ? ['github', 'gmail', 'calendar'] : ['github', 'gmail', 'calendar', 'lms', 'notices'];
    if (mode === 'demo') return { servers: all.map((id) => ({ id, command: process.execPath, args: [SERVER_ENTRY(id)] })), skipped: [] };

    const servers: McpServerSpec[] = [];
    const skipped: Skipped[] = [];
    let gh = null;
    let ghReason = this.oauth.status('github') === 'not_configured' ? 'GitHub OAuth not configured' : 'GitHub not connected';
    if (this.oauth.status('github') === 'connected') {
      try {
        gh = await this.oauth.freshGithubToken();
      } catch (err) {
        ghReason = `GitHub token refresh failed (reconnect GitHub): ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    if (gh) servers.push({ id: 'github', command: process.execPath, args: [SERVER_ENTRY('github')], env: { GITHUB_TOKEN: gh.accessToken, ...(this.config.github.apiUrl !== 'https://api.github.com' ? { GITHUB_API_URL: this.config.github.apiUrl } : {}) } });
    else skipped.push({ id: 'github', reason: ghReason, ...(this.oauth.status('github') === 'connected' ? { broken: true } : {}) });

    // A Google app in testing mode drops its refresh token after 7 days: the refresh then throws. That
    // must not take every other source down with it, so it becomes a broken connection instead.
    let google = null;
    let googleBroken: string | null = null;
    if (this.oauth.status('google') === 'connected') {
      try { google = await this.oauth.freshGoogleToken(); } catch (err) { googleBroken = `Google token refresh failed — reconnect Google (${err instanceof Error ? err.message : String(err)})`; }
    }
    for (const id of ['gmail', 'calendar'] as const) {
      if (google) {
        servers.push({
          id,
          command: process.execPath,
          args: [SERVER_ENTRY(id)],
          // Only the short-lived access token: the API refreshed it just above (freshGoogleToken),
          // so the refresh token and client secret never leave this process.
          env: { GOOGLE_ACCESS_TOKEN: google.accessToken },
        });
      } else {
        skipped.push(googleBroken ? { id, reason: googleBroken, broken: true } : { id, reason: this.oauth.status('google') === 'not_configured' ? 'Google OAuth not configured' : 'Google not connected' });
      }
    }
    const lms = this.oauth.status('lms') === 'connected' ? this.oauth.token('lms') : null;
    if (lms) servers.push({ id: 'lms', command: process.execPath, args: [SERVER_ENTRY('lms')], env: { LMS_TOKEN: lms.accessToken, LMS_BASE_URL: this.config.lms.baseUrl } });
    else skipped.push({ id: 'lms', reason: 'eCampus not connected' });
    // School notice boards the user added in the app (public pages; no token).
    const boards = this.noticeSources();
    if (boards.length) servers.push({ id: 'notices', command: process.execPath, args: [SERVER_ENTRY('notices')], env: { NOTICE_SOURCES: JSON.stringify(boards) } });
    else skipped.push({ id: 'notices', reason: 'No notice boards added' });
    // Instagram stats and plan from the insta_auto folder on this PC (read-only files; no login here).
    if (persona !== 'worker') {
      if (this.config.jarvis.instaAutoDir) servers.push({ id: 'content', command: process.execPath, args: [SERVER_ENTRY('content')], env: { INSTA_AUTO_DIR: this.config.jarvis.instaAutoDir } });
      else skipped.push({ id: 'content', reason: 'INSTA_AUTO_DIR not set' });
      // Metricool: the user's own read-only grant (mcp:read). The child gets the access token only.
      let mc = null;
      let mcReason = 'Metricool not connected';
      if (this.oauth.status('metricool') === 'connected') {
        try { mc = await this.oauth.freshMetricoolToken(); } catch (err) { mcReason = `Metricool token refresh failed (reconnect Metricool): ${err instanceof Error ? err.message : String(err)}`; }
      }
      if (mc) servers.push({ id: 'metricool', command: process.execPath, args: [SERVER_ENTRY('metricool')], env: { METRICOOL_ACCESS_TOKEN: mc.accessToken, METRICOOL_MCP_URL: this.config.metricool.mcpUrl, ...(this.config.metricool.brandId ? { METRICOOL_BRAND_ID: this.config.metricool.brandId } : {}) } });
      else skipped.push({ id: 'metricool', reason: mcReason, ...(this.oauth.status('metricool') === 'connected' ? { broken: true } : {}) });
      // Notion: Notion's own MCP server; the adapter calls only search and fetch (its OAuth has no read-only scope).
      let nt = null;
      let ntReason = 'Notion not connected';
      if (this.oauth.status('notion') === 'connected') {
        try { nt = await this.oauth.freshMcpToken('notion'); } catch (err) { ntReason = `Notion token refresh failed (reconnect Notion): ${err instanceof Error ? err.message : String(err)}`; }
      }
      if (nt) servers.push({ id: 'notion', command: process.execPath, args: [SERVER_ENTRY('notion')], env: { NOTION_ACCESS_TOKEN: nt.accessToken, NOTION_MCP_URL: this.config.notion.mcpUrl } });
      else skipped.push({ id: 'notion', reason: ntReason, ...(this.oauth.status('notion') === 'connected' ? { broken: true } : {}) });
      // Baekjoon: a public profile on solved.ac; only the handle the user saved is sent.
      // solved.ac v4 also needs the user's own app credentials (sent only to solved.ac).
      const handle = this.solvedacHandle();
      const sv = this.config.solvedac;
      if (handle && sv.clientId && sv.clientSecret) servers.push({ id: 'solvedac', command: process.execPath, args: [SERVER_ENTRY('solvedac')], env: { SOLVEDAC_HANDLE: handle, SOLVEDAC_CLIENT_ID: sv.clientId, SOLVEDAC_CLIENT_SECRET: sv.clientSecret } });
      else skipped.push({ id: 'solvedac', reason: !handle ? 'No Baekjoon handle saved' : 'SOLVEDAC_CLIENT_ID / SOLVEDAC_CLIENT_SECRET not set (register an app at backstage.solved.ac)' });
    }
    return { servers, skipped };
  }

  /**
   * Read some sources directly (no model): start their MCP servers in the configured mode and hand
   * an executor to `fn`. Used by the tracker scan and the brief. Servers exit when `fn` returns.
   */
  async withSources<T>(ids: McpServerId[], fn: (call: (server: McpServerId, name: string, input: Record<string, unknown>) => Promise<{ summary: string; data: unknown } | null>, connected: McpServerId[]) => Promise<T>, mode: AgentMode = this.config.defaultMode): Promise<T> {
    const { servers } = await this.availableServers(mode);
    // The demo week's agent run leaves content out (the sample report stays as recorded), but the
    // assistant's own reads (brief, content page) get the labelled sample content.
    for (const extra of ['content', 'metricool', 'solvedac', 'notion'] as const) {
      if (mode === 'demo' && ids.includes(extra)) servers.push({ id: extra, command: process.execPath, args: [SERVER_ENTRY(extra)] });
    }
    const specs = servers.filter((s) => ids.includes(s.id));
    const executor = new McpToolExecutor({ servers: specs, mode, clientName: 'mawa-jarvis' });
    try {
      return await fn(async (server, name, input) => {
        if (!specs.some((s) => s.id === server)) return null;
        const r = await executor.callTool({ id: `jarvis_${name}`, server, name, input });
        this.noteHealth(server, r.status === 'ok' ? null : r.error.message);
        return r.status === 'ok' ? r.output : null;
      }, specs.map((s) => s.id));
    } finally {
      await executor.close().catch(() => {});
    }
  }

  /**
   * "Why is nothing coming from X?": start that one MCP server in real mode and make a few read calls,
   * so the UI can show what it returns (or the error) without running the whole agent or a model.
   */
  async testSource(id: McpServerId): Promise<{ id: McpServerId; ok: boolean; reason?: string; calls: Array<{ tool: string; ok: boolean; summary?: string; count?: number; error?: string }> }> {
    const { servers, skipped } = await this.availableServers('real');
    const spec = servers.find((s) => s.id === id);
    if (!spec) return { id, ok: false, reason: skipped.find((s) => s.id === id)?.reason ?? 'not connected', calls: [] };
    const PROBES: Record<McpServerId, Array<[string, Record<string, unknown>]>> = {
      github: [['get_repository_activity', {}], ['get_open_issues', { limit: 5 }]],
      gmail: [['search_emails', { query: 'in:inbox', limit: 5 }]],
      calendar: [['get_upcoming_events', { days: 14, limit: 10 }]],
      lms: [['get_courses', {}], ['get_upcoming_deadlines', { days: 30 }], ['get_assignments', { days: 30 }]],
      notices: [['list_boards', {}], ['get_notices', { days: 14 }]],
      content: [['get_content_stats', { days: 30 }], ['get_content_plan', { days: 7 }]],
      metricool: [['get_posts', { days: 7 }], ['get_best_times', { days: 1 }]],
      solvedac: [['get_solved_profile', {}], ['get_solved_streak', { days: 7 }]],
      notion: [['search_notes', { query: '마감 지원 공모전', limit: 5 }]],
    };
    const executor = new McpToolExecutor({ servers: [spec], mode: 'real', clientName: 'mawa-api-test' });
    const calls: Array<{ tool: string; ok: boolean; summary?: string; count?: number; error?: string }> = [];
    try {
      for (const [name, input] of PROBES[id]) {
        const r = await executor.callTool({ id: `test_${name}`, server: id, name, input });
        this.noteHealth(id, r.status === 'ok' ? null : r.error.message);
        if (r.status === 'ok') calls.push({ tool: name, ok: true, summary: r.output.summary, ...(Array.isArray(r.output.data) ? { count: r.output.data.length } : {}) });
        else calls.push({ tool: name, ok: false, error: r.error.message.slice(0, 300) });
      }
    } catch (err) {
      calls.push({ tool: 'connect', ok: false, error: err instanceof Error ? err.message : String(err) });
    } finally {
      await executor.close().catch(() => {});
    }
    return { id, ok: calls.length > 0 && calls.every((c) => c.ok), calls };
  }

  async start(input: StartRunInput): Promise<RunRecord> {
    const { servers, skipped } = await this.availableServers(input.mode, input.persona);
    if (input.mode === 'real' && servers.length === 0) {
      throw new Error(`Real mode needs at least one connected integration (${skipped.map((s) => s.reason).join('; ')}). Connect a service or run in demo mode.`);
    }
    const runId = `run_${randomUUID()}`;
    const record: RunRecord = {
      runId,
      mode: input.mode,
      prompt: input.prompt,
      status: 'running',
      createdAt: new Date().toISOString(),
      events: [],
      report: null,
      warnings: skipped.map((s) => `Skipped ${s.id}: ${s.reason}`),
      llm: this.llmInfo,
    };
    await this.store.create(record);

    const executor = new McpToolExecutor({ servers, mode: input.mode, clientName: 'mawa-api', ...(input.mode === 'demo' && input.persona && input.persona !== 'student' ? { persona: input.persona } : {}) });
    void runAgent({
      runId,
      prompt: input.prompt,
      mode: input.mode,
      llm: this.llm,
      executor,
      ...(input.policy ? { dataPolicy: input.policy } : {}),
      onEvent: (event) => {
        void this.store.appendEvent(runId, event);
        this.emitter.emit(runId, event);
      },
    })
      .then(async (result) => {
        await this.audit.append(auditRows(result.events));
        await this.store.update(runId, { status: result.error ? 'error' : 'success', report: result.report, warnings: [...record.warnings, ...result.warnings], ...(result.error ? { error: result.error } : {}) });
      })
      .catch(async (err: unknown) => {
        await this.store.update(runId, { status: 'error', error: err instanceof Error ? err.message : String(err) });
      })
      .finally(() => {
        void executor.close();
        this.emitter.emit(`${runId}:done`);
      });

    return record;
  }

  /** Start a run and resolve when it has finished (the brief waits for its report). */
  async startAndWait(input: StartRunInput, timeoutMs: number): Promise<RunRecord> {
    const rec = await this.start(input);
    const done = new Promise<void>((resolve) => this.emitter.once(`${rec.runId}:done`, () => resolve()));
    const timer = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), timeoutMs).unref());
    if ((await Promise.race([done, timer])) === 'timeout') throw new Error('리포트가 제시간에 끝나지 않았어요');
    // The store update follows the done event closely; give it a moment.
    for (let i = 0; i < 20; i++) { const r = await this.store.get(rec.runId); if (r && r.status !== 'running') return r; await new Promise((res) => setTimeout(res, 50)); }
    return (await this.store.get(rec.runId)) ?? rec;
  }

  subscribe(runId: string, onEvent: (e: AgentEvent) => void, onDone: () => void): () => void {
    this.emitter.on(runId, onEvent);
    this.emitter.once(`${runId}:done`, onDone);
    return () => {
      this.emitter.off(runId, onEvent);
      this.emitter.off(`${runId}:done`, onDone);
    };
  }
}
